// sundial-auth-proxy — GET /auth/me, POST /auth/forgot
//
// Verifies the caller's Supabase access token, resolves the matching
// Sundial_User__c record, and returns the user's identity + tenant scope.
// Identity resolution now lives in lib/identity.js (shared with future Lambdas);
// this handler only maps the resolved identity (or its typed errors) to HTTP.
//
// Value-safety: never logs or returns the token, secrets, or key material. Auth
// failures return 401; verification details are logged to CloudWatch only.
//
// See docs/api-endpoints.md (GET /auth/me).

import { resolveIdentity as realResolveIdentity } from "../../lib/identity.js";
import { profileScopeColumns } from "../../lib/access.js";
import { getSupabaseClient as realGetSupabaseClient } from "../../lib/supabase.js";
import { parseJsonBody } from "../../lib/http.js";
import { isEmailConfigured as realIsEmailConfigured } from "../../lib/email.js";
import { mintAndSend as realMintAndSend, portalBaseUrl, DEFAULT_PORTAL_BASE_URL } from "../../lib/auth-email.js";
import { sfQuery as realSfQuery, soqlEscapeString } from "../../lib/salesforce.js";
import { getSecret as realGetSecret } from "../../lib/secrets.js";
import { isPrimaryTenant } from "../../lib/tenant-guard.js";
import { createTenantSettings } from "../../lib/tenant-settings.js";
import { MANIFEST_VERSION } from "../../lib/field-manifest/index.js";
import { changeRequestRights } from "../../lib/change-requests.js";

// --- CORS ------------------------------------------------------------------

// localhost dev origin + the production portal domain are static; Vercel deploys
// (preview + prod, incl. the harmon-crm.vercel.app redirect) match by host.
const STATIC_ALLOWED_ORIGINS = new Set([
  "http://localhost:5173",
  "https://sundial.harmonelectric.net",
  // The Constructive Operations demo portal (tenant conops-demo, D-078).
  "https://sundial.constructiveoperations.com",
]);

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (STATIC_ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const u = new URL(origin);
    // Any https://*.vercel.app (covers production + preview deploys).
    if (
      u.protocol === "https:" &&
      (u.hostname === "vercel.app" || u.hostname.endsWith(".vercel.app"))
    ) {
      return true;
    }
  } catch {
    // Not a parseable origin — fall through to disallowed.
  }
  return false;
}

function corsHeaders(origin) {
  // Echo the caller's origin when allowed; otherwise fall back to localhost so
  // we never reflect an untrusted origin.
  const allowOrigin = isAllowedOrigin(origin)
    ? origin
    : "http://localhost:5173";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    Vary: "Origin",
  };
}

// --- helpers ---------------------------------------------------------------

// API Gateway header casing varies; normalize keys to lowercase for lookup.
function normalizeHeaders(rawHeaders) {
  const out = {};
  if (rawHeaders && typeof rawHeaders === "object") {
    for (const [k, v] of Object.entries(rawHeaders)) {
      out[k.toLowerCase()] = v;
    }
  }
  return out;
}

function jsonResponse(statusCode, cors, bodyObj) {
  return {
    statusCode,
    headers: { ...cors, "Content-Type": "application/json" },
    body: JSON.stringify(bodyObj),
  };
}

// Map a typed identity error code to the exact HTTP response /auth/me returns
// today. Returns null for an unrecognized error (handled as 500 by the caller).
function mapIdentityError(code) {
  switch (code) {
    case "AUTH_NO_TOKEN":
    case "AUTH_INVALID_TOKEN":
      return { status: 401, body: { error: "unauthorized", code } };
    case "NO_SUNDIAL_USER":
      return {
        status: 403,
        body: { error: "no_portal_user", code: "NO_SUNDIAL_USER" },
      };
    case "USER_INACTIVE":
      return {
        status: 403,
        body: { error: "inactive_user", code: "USER_INACTIVE" },
      };
    default:
      return null;
  }
}

// --- profile upsert (additive side effect) ---------------------------------
// Keep the caller's public.profiles row current on every successful /auth/me so
// Supabase RLS (auth.uid() = profiles.id) can resolve the caller's tenant and SCOPE --
// which is no longer "upcoming": Phase 1b's comment policies read access_scope and
// dealer_sf_id from this row on every browser-direct query. Uses the SERVICE-ROLE client (only it may write
// profiles under RLS). This is a pure side effect — it never affects the HTTP
// response, and it NEVER throws: all errors are caught and logged so a profile
// write failure cannot break login. Value-safe: logs no tokens/secrets/PII bodies.
async function upsertProfile(identity, getSupabaseClient = realGetSupabaseClient) {
  try {
    const u = identity?.user || {};
    // id MUST be the auth.users UUID (the verified token sub) for RLS to match.
    const authUserId = identity?.authUserId;
    if (!authUserId) {
      console.error("profiles upsert skipped: missing verified auth user id.");
      return;
    }

    const fullName =
      [u.firstName, u.lastName].filter(Boolean).join(" ").trim() || null;

    // D-064 §5.2: the three SERVER-OWNED scope columns. This upsert is their ONLY
    // writer, and it runs under the service role. There is no client `update` grant on
    // profiles and none is added -- see sql/sundial_access_p1_profiles_revoke.sql for
    // why that matters more now than it did yesterday: RLS is row-level, so one
    // permissive update policy would let a session rewrite its own access_scope, which
    // is the column Phase 1b's record_visible() reads.
    //
    // Derived by lib/access.js from the identity, never taken from request input.
    const scopeColumns = profileScopeColumns(identity.access);

    const row = {
      id: authUserId, // = auth.users uuid (token sub) — the RLS key
      tenant_id: identity.tenantId ?? null, // Salesforce Client record id
      sundial_user_id: u.id ?? null, // Sundial_User__c Id
      // ⚠️ `role` IS DELIBERATELY NOT WRITTEN (D-064 Phase 7). It carried
      // Hierarchy_Level__c, which nothing reads any more: the TEMP guard that keyed on
      // it was deleted in Phase 3, and access_scope / access_level below are what
      // Phase 1b's record_visible() actually consults.
      //
      // Left un-written rather than merely ignored, because a stale column that LOOKS
      // like an authorization input is the hazard this whole rollout kept tripping over
      // -- portal_users, current_user_tenant_id(), the rail-id tab list. A row whose
      // `role` says "Sales Rep" while `access_scope` says "tenant" invites somebody to
      // "fix" the disagreement in the wrong direction.
      //
      // The COLUMN is left in place: dropping it is a schema change for Tim to apply,
      // and an unwritten column goes stale harmlessly where a dropped one would break
      // this upsert on the next deploy that forgot. Existing values simply stop moving.
      email: u.email ?? null,
      full_name: fullName,
      // access_scope | access_level | dealer_sf_id. Written on EVERY /auth/me, so a
      // user re-levelled in Salesforce carries the new scope from their next request
      // rather than from a scheduled job -- there is no cache to invalidate here.
      ...scopeColumns,
      updated_at: new Date().toISOString(),
    };

    const supabase = await getSupabaseClient();
    const { error } = await supabase
      .from("profiles")
      .upsert(row, { onConflict: "id" });
    if (error) {
      // Log the message only (no row/PII dump) and continue — do not fail login.
      console.error("profiles upsert error:", error.message);
    }
  } catch (e) {
    console.error("profiles upsert threw:", e?.message || String(e));
  }
}

// --- POST /auth/forgot — "Forgot password", sent by us (2026-09-22) ---------------
//
// The login page used to call supabase.auth.resetPasswordForEmail from the browser,
// which sends Supabase's own Reset Password email — and that email's link spends the
// one-time token on a GET unless the dashboard template is hand-edited (see
// lib/auth-email.js for the mail-scanner story). This route mints the recovery link
// server-side and emails it through SES with the token unspent; the page redeems it
// only on submit.
//
// PUBLIC (no JWT — the person cannot sign in, that is the point), so:
//   - ALWAYS 200 with the same body. Whether the address has an account is never
//     revealed (user enumeration); an unknown email simply sends nothing.
//   - Best-effort per-IP + per-email limiter (module scope, so per warm container —
//     a speed bump for a script, not a control; the same honest limit as the club
//     signup receiver). Ten per address per hour is more than any human needs.
//   - Nothing about the email is logged beyond a masked form.
// Without EMAIL_FROM on this Lambda it falls back to Supabase's own reset email (the
// dashboard's Reset Password template must then be the token_hash shape).
export const FORGOT_LIMIT = { perKey: 10, windowMs: 60 * 60 * 1000, maxTracked: 5000 };
const forgotHits = new Map(); // key → number[] (timestamps)
function forgotAllowed(key, now = Date.now()) {
  if (!key) return true;
  const list = (forgotHits.get(key) || []).filter((t) => now - t < FORGOT_LIMIT.windowMs);
  if (list.length >= FORGOT_LIMIT.perKey) {
    forgotHits.set(key, list);
    return false;
  }
  list.push(now);
  if (forgotHits.size > FORGOT_LIMIT.maxTracked) forgotHits.clear();
  forgotHits.set(key, list);
  return true;
}
const maskEmail = (e) => String(e).replace(/^(.).*(@.*)$/, "$1…$2");

// --- Which portal the reset link opens (D-078) -----------------------------------
//
// This route is public and knows nothing about the person until Supabase has found
// their login, and the portal address used to be one value for everybody: the PRIMARY
// tenant's (PORTAL_BASE_URL / its in-code default). On shared Lambdas that would email
// every other tenant's users a link to the primary tenant's portal.
//
//   - A request that comes FROM the primary tenant's own portal (its Origin header is
//     that portal's address — see isPrimaryPortalOrigin) is handled exactly as before:
//     same link, no lookup, no secret read. That is the primary tenant's login page
//     asking, and it costs it nothing new.
//   - ANY other request (another portal, a preview deploy, no Origin at all) looks up
//     the person's tenant first — one Salesforce read of their Sundial_User__c by the
//     login's id — and a person POSITIVELY identified as another tenant's user is
//     linked to THAT tenant's portal (`portalUrl` in Secrets Manager `sundial/brand`),
//     or gets nothing when that tenant has no address configured.
//   - EVERYTHING ELSE falls back to the primary tenant's link, which is exactly what
//     this route sent before D-078: a primary-tenant user, a lookup that failed twice,
//     a login with no user record, a user record with no tenant. The primary tenant is
//     the paying, live one; a Salesforce hiccup or an Origin this code did not expect
//     must never be the reason its people cannot reset a password. The cost of that
//     choice is small and known: in those same failure cases another tenant's user
//     would get the primary portal's link, as they did before this rule existed.
//
// Either way the answer to the caller is the same 200: nothing here can be used to
// learn whether an address has an account, or which tenant it belongs to.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An Origin header, comparable: trimmed, no trailing slash, lower-case. */
const normOrigin = (v) => String(v ?? "").trim().replace(/\/+$/, "").toLowerCase();

/**
 * Is this request from the primary tenant's own portal? True when the Origin is
 * PORTAL_BASE_URL on this Lambda OR the in-code default portal address — both are the
 * primary tenant's. Accepting the in-code default as well means a PORTAL_BASE_URL that
 * is mistyped, or set to something else for a test, cannot push the primary tenant's
 * real login page onto the lookup path.
 */
function isPrimaryPortalOrigin(originHeader, primaryBase) {
  const origin = normOrigin(originHeader);
  return origin !== "" && (origin === normOrigin(primaryBase) || origin === normOrigin(DEFAULT_PORTAL_BASE_URL));
}

/**
 * The login's user record, read at most twice: one retry on an error, because a single
 * transient Salesforce failure should not decide which portal a person is sent to.
 * When several records point at one login (which D-078 refuses to create, but older
 * data may hold), an ACTIVE one wins, then the oldest — so the answer is the same on
 * every request instead of whichever row Salesforce happens to return first.
 * @returns {Promise<{ ok: true, row: object|null } | { ok: false, error: string }>}
 */
async function lookupLoginUser(d, authUserId) {
  const soql =
    `SELECT Id, Client__r.Name FROM Sundial_User__c WHERE Supabase_User_Id__c = '${soqlEscapeString(authUserId)}' ` +
    `ORDER BY Active__c DESC, CreatedDate ASC LIMIT 1`;
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rows = await d.sfQuery(soql);
      return { ok: true, row: rows?.[0] ?? null };
    } catch (e) {
      // Value-safety: a Salesforce error can quote the query back, and the query holds the login's id.
      lastError = String(e?.message || e).split(authUserId).join("<login id>");
      console.warn(`auth/forgot: tenant lookup attempt ${attempt} of 2 failed: ${lastError}`);
    }
  }
  return { ok: false, error: lastError };
}

async function resetTargetForUser(d, user, primaryBase) {
  // What this route sent to everybody before D-078 — the fallback for every case below
  // in which the person is NOT positively known to belong to another tenant.
  const primaryTarget = { redirectTo: `${primaryBase}/reset-password` };
  const authUserId = String(user?.id ?? "");
  if (!UUID_RE.test(authUserId)) {
    console.warn("auth/forgot: the login has no usable id, so its tenant could not be looked up — sending the primary portal's link.");
    return primaryTarget;
  }
  const found = await lookupLoginUser(d, authUserId);
  if (!found.ok) {
    console.error("auth/forgot: tenant lookup failed twice — sending the primary portal's link.");
    return primaryTarget;
  }
  const slug = typeof found.row?.Client__r?.Name === "string" ? found.row.Client__r.Name.trim() : "";
  if (!slug) {
    console.warn(`auth/forgot: ${found.row ? "the user record has no tenant" : "the login has no user record"} — sending the primary portal's link.`);
    return primaryTarget;
  }
  if (isPrimaryTenant(slug)) return primaryTarget;
  // A known non-primary tenant: its own portal, or nothing. Never the primary tenant's.
  const base = await d.tenantSettings.portalUrlFor(slug, primaryBase);
  if (!base) return { reason: "no portal address is configured for this person's tenant (sundial/brand portalUrl); nothing was emailed." };
  return { redirectTo: `${base}/reset-password`, portalBase: base };
}

async function handleForgot(d, event, headers, cors) {
  const done = () => jsonResponse(200, cors, { ok: true, message: "If that address has a Sundial account, a reset link is on its way." });
  const parsed = parseJsonBody(event);
  const email = String(parsed.ok ? parsed.data?.email ?? "" : "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return done();
  const ip = String(headers["x-forwarded-for"] || event?.requestContext?.identity?.sourceIp || "").split(",")[0].trim();
  if (!forgotAllowed(`ip:${ip}`) || !forgotAllowed(`email:${email}`)) {
    console.warn(`auth/forgot: rate limit hit for ${maskEmail(email)}`);
    return done();
  }
  const primaryBase = portalBaseUrl();
  const redirectTo = `${primaryBase}/reset-password`;
  // D-078 (see resetTargetForUser above): a request from the primary tenant's own portal
  // keeps the one-address behaviour with no lookup; everything else looks the tenant up.
  const fromPrimaryPortal = isPrimaryPortalOrigin(headers["origin"], primaryBase);
  try {
    const supabase = await d.getSupabaseClient();
    if (!d.isEmailConfigured()) {
      // DEGRADED MODE, the same for every Origin, exactly as before D-078: without
      // EMAIL_FROM this Lambda cannot send its own email, so Supabase sends its reset
      // email with the primary portal's redirect. That email CANNOT carry a per-tenant
      // link — Supabase sends it before we learn whose login it is — so in this mode
      // another tenant's user is pointed at the primary portal too. Sending nothing
      // instead would also leave the primary tenant's people without a reset whenever
      // their Origin was not the one expected. SES (`EMAIL_FROM` on this Lambda) is
      // what gives other tenants their own link.
      console.warn("auth/forgot: EMAIL_FROM not set — using Supabase's own reset email (its Reset Password template MUST be the token_hash shape).");
      const r = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
      if (r.error) console.warn(`auth/forgot: Supabase reset for ${maskEmail(email)}: ${r.error.message}`);
      return done();
    }
    const r = await d.mintAndSend(supabase, {
      type: "recovery",
      email,
      redirectTo,
      ...(fromPrimaryPortal ? {} : { resolveTarget: (user) => resetTargetForUser(d, user, primaryBase) }),
    });
    if (!r.ok) console.log(`auth/forgot: no link for ${maskEmail(email)} (${r.error?.message || "refused"})`); // unknown address, most likely
    else if (!r.sent) console.error(`auth/forgot: ${maskEmail(email)}: ${r.reason}`);
    else console.log(`auth/forgot: reset link sent to ${maskEmail(email)}`);
  } catch (err) {
    console.error("auth/forgot error:", err?.message || String(err));
  }
  return done();
}

// --- handler ---------------------------------------------------------------

/** Dependencies are injectable so forgot.test.js can drive the real router without module mocks. */
export function createHandler(deps = {}) {
  const d = {
    resolveIdentity: realResolveIdentity,
    getSupabaseClient: realGetSupabaseClient,
    isEmailConfigured: realIsEmailConfigured,
    mintAndSend: realMintAndSend,
    sfQuery: realSfQuery,
    getSecret: realGetSecret,
    env: process.env,
    ...deps,
  };
  // Per-tenant portal addresses (D-078). Built once per warm container; it reads the
  // brand secret only when a NON-primary tenant's address is actually asked for.
  if (!d.tenantSettings) d.tenantSettings = createTenantSettings({ getSecret: d.getSecret });
  return async (event) => {
  // Support both REST (v1, httpMethod) and HTTP API (v2, requestContext.http).
  const method =
    event?.requestContext?.http?.method || event?.httpMethod || "GET";
  const headers = normalizeHeaders(event?.headers);
  const cors = corsHeaders(headers["origin"]);

  // CORS preflight.
  if (method === "OPTIONS") {
    return { statusCode: 204, headers: cors, body: "" };
  }

  // The one public route on this Lambda: no token, no identity, always 200.
  const path = event?.rawPath || event?.path || "";
  if (method === "POST" && /\/auth\/forgot\/?$/.test(path)) {
    return await handleForgot(d, event, headers, cors);
  }

  try {
    // Resolve identity (verify token + load Sundial_User__c + tenant).
    let identity;
    try {
      identity = await d.resolveIdentity(headers["authorization"]);
    } catch (err) {
      const mapped = mapIdentityError(err?.code);
      if (mapped) return jsonResponse(mapped.status, cors, mapped.body);
      throw err; // unexpected -> 500 below
    }

    // Additive side effect (does NOT change the response): keep the caller's
    // public.profiles row current for Supabase RLS. Awaited so the write finishes
    // before the Lambda returns/freezes; upsertProfile swallows all errors so a
    // profile-write failure can never break login.
    await upsertProfile(identity, d.getSupabaseClient);

    // Success. ADDITIVE: the existing `user` and `tenant` keys are byte-identical to
    // what this endpoint returned before, so an un-updated client is unaffected.
    //
    // `user.access` (D-064 §1.3) is new. The client REFLECTS it -- hides navigation
    // and buttons the server would refuse anyway -- and never DECIDES from it. That
    // asymmetry is what makes shipping it before the enforcement safe in both
    // directions: a client that ignores it renders what it always did and the server
    // has not started refusing anything yet; a client that honours it renders a subset
    // of what the server already agreed to send.
    //
    // `tenant.slug` (D-078) is new and additive in the same way: the tenant's slug
    // (Sundial_Tenant__c.Name, already on the resolved identity — no extra read), so a
    // portal build can tell that the person who just signed in belongs to ITS tenant
    // and sign them out if not. A label, never an isolation key.
    //
    // `access.manifestVersion` (access-model §1.3 / §4.5) is the field manifest bundled
    // into this Lambda, so the client can compare it with its own generated configs.
    // It was documented from the start but never sent until 2026-10-27 (found by
    // scripts/verify-dealer-module.mjs, check E). Added here, not in resolveIdentity,
    // because the identity is shared by every Lambda and only this endpoint reports it.
    const access = identity.access ? { ...identity.access, manifestVersion: MANIFEST_VERSION } : identity.access;
    // `changeRequests` (D-098): may this person send a change request, and are they one of the
    // reviewers. The same function sundial-notify enforces — so CHANGE_REQUEST_REVIEWERS must be
    // set on BOTH Lambdas; missing here only hides the reviewer's controls.
    const { canCreate, canReview } = changeRequestRights(identity, d.env);
    return jsonResponse(200, cors, {
      user: { ...identity.user, access },
      tenant: { clientId: identity.tenantId, slug: identity.tenantSlug ?? null },
      changeRequests: { canCreate, canReview },
    });
  } catch (err) {
    // Real error to CloudWatch only; generic body to the caller.
    console.error("auth/me unexpected error:", err?.message || String(err));
    return jsonResponse(500, cors, { error: "server_error" });
  }
};
}

export const handler = createHandler();
