// lib/brand.js — the tenant's identity on every customer document (2026-09-24).
//
// The estimate, the invoice and the job report (hosted page and PDF alike) print a brand
// block: the logo (else the company name), the tagline / address / phone / license line,
// and a footer with the terms-and-conditions link and the Service Club link, each with a
// line of copy. None of it is Harmon-specific in code (CLAUDE.md multi-client rule): it
// is read from Secrets Manager **`sundial/brand`**, keyed by tenant slug —
//
//   {
//     "default": { "accentColor": "#0f2140" },
//     "harmon":  { "companyName": "Harmon Service", "logoUrl": "https://…/HarmonService_Primary_Blue.png",
//                  "tagline": "…", "addressLine": "…", "phone": "…", "email": "…", "licenseLine": "ROC #…",
//                  "termsUrl": "https://…/terms", "termsBlurb": "…",
//                  "clubUrl": "https://…/", "clubBlurb": "…", "footerNote": "",
//                  "websiteUrl": "https://…", "paymentTerms": "Upon receipt" }
//
// companyName is printed in bold UNDER the logo on every document (D-081) — Harmon's
// should read "Harmon Electric".
//   }
//
// merged DEFAULT_BRAND ← default ← the tenant's block ← SERVICE_BRAND_NAME (the old env
// var, still honoured for companyName when the secret has none — for the PRIMARY tenant
// only, D-078: that env var is one value per Lambda and it is the primary tenant's name,
// so any other tenant with no companyName prints NO name rather than somebody else's).
// Cached in the Lambda for five minutes; the logo bytes (for the PDFs) are fetched once
// per URL and kept for a day.
//
// `jobNoun` (2026-12-18): what the tenant calls a service job in display text — documents,
// customer emails / texts, notifications, error messages. "Job" when blank; Harmon's is
// "Work Order". Read through lib/job-noun.js `jobWords(brand)`, never compared by hand.
//
// Two more keys per tenant (D-078), both optional, both https only:
//   portalUrl   the origin of the tenant's portal — what invite, password-reset and
//               @-mention emails link to
//   publicUrl   the origin of the tenant's customer-facing pages (hosted estimate, job
//               report, pay and Service Club links); defaults to portalUrl
// They are read from the TENANT'S OWN block only, never inherited from `default`: an
// address is one tenant's, and a shared default would send everybody to the same portal.
// The primary tenant does not need them — its addresses stay the Lambda env vars
// (PORTAL_BASE_URL, SERVICE_PUBLIC_BASE_URL); see lib/tenant-settings.js.
// A missing secret, a bad URL or a failed fetch never fails a document — the PDF prints
// the company name instead of the logo, the footer prints whatever links exist.

import { DEFAULT_BRAND } from "./estimate-document.js";
import { isPrimaryTenant } from "./tenant-guard.js";
import { cleanJobNoun } from "./job-noun.js";

export const BRAND_SECRET = "sundial/brand";
const CONFIG_TTL_MS = 5 * 60 * 1000;
const LOGO_TTL_MS = 24 * 60 * 60 * 1000;
const LOGO_MAX_BYTES = 2 * 1024 * 1024;

/** The keys a tenant's block may carry; anything else is dropped. */
export const BRAND_KEYS = Object.freeze([
  "companyName", "tagline", "addressLine", "phone", "email", "licenseLine",
  "logoUrl", "termsUrl", "termsBlurb", "clubUrl", "clubBlurb", "footerNote", "accentColor",
  "portalUrl", "publicUrl",
  // D-081 (2026-10-07): the website centred in every document's footer line (https only),
  // and the invoice's PAYMENT TERMS row — a tenant default, "Upon receipt" when blank.
  "websiteUrl", "paymentTerms",
  // 2026-12-18 (Harmon): what this tenant calls a service job in display text — "Job"
  // when blank (lib/job-noun.js). Harmon's is "Work Order".
  "jobNoun",
  // D-095 am. 1 (2026-12-18, Ralph at Harmon): the Wi-Fi form email. solarCompanyName is
  // the name the solar side signs with ("Harmon Solar"), companyName when blank;
  // wifiReplyTo is where homeowners' replies go, a comma-separated list of addresses,
  // the tenant's `email` when blank. solarLogoUrl (https) is the logo the Wi-Fi form page
  // shows, logoUrl when blank.
  "solarCompanyName", "wifiReplyTo", "solarLogoUrl",
]);
/** The per-tenant addresses: an https origin, stored without a trailing slash. */
const ORIGIN_KEYS = Object.freeze(["portalUrl", "publicUrl"]);

const str = (v) => (v == null ? "" : String(v).trim());

/** A comma / semicolon list of email addresses: the well-formed ones, deduped, at most 10. */
export function emailList(v) {
  const out = [];
  for (const part of String(v ?? "").split(/[,;]/)) {
    const a = part.trim().toLowerCase();
    if (/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(a) && !out.includes(a)) out.push(a);
  }
  return out.slice(0, 10);
}
const httpsUrl = (v) => (/^https:\/\/[^\s"'<>]+$/i.test(str(v)) ? str(v) : "");

/** One tenant's block, sanitised: strings only, URLs https only, colour a hex. */
export function sanitizeBrand(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of BRAND_KEYS) {
    if (raw[k] == null) continue;
    if (k === "logoUrl" || k === "termsUrl" || k === "clubUrl" || k === "websiteUrl" || k === "solarLogoUrl") {
      const u = httpsUrl(raw[k]);
      if (u) out[k] = u;
    } else if (ORIGIN_KEYS.includes(k)) {
      const u = httpsUrl(raw[k]).replace(/\/+$/, "");
      if (u) out[k] = u;
    } else if (k === "jobNoun") {
      const n = cleanJobNoun(raw[k]);
      if (n) out[k] = n;
    } else if (k === "wifiReplyTo") {
      const list = emailList(raw[k]);
      if (list.length) out[k] = list.join(", ");
    } else if (k === "accentColor") {
      const c = str(raw[k]);
      if (/^#[0-9a-f]{6}$/i.test(c)) out[k] = c;
    } else {
      const s = str(raw[k]).slice(0, 500);
      if (s) out[k] = s;
    }
  }
  return out;
}

/**
 * DEFAULT_BRAND ← secret.default ← secret[slug] ← env fallback for the name.
 * The env fallback (SERVICE_BRAND_NAME) is the PRIMARY tenant's name and applies to the
 * primary tenant only; portalUrl / publicUrl come from the tenant's own block only (D-078).
 */
export function mergeBrand({ secret, tenantSlug, env = {} }) {
  const base = sanitizeBrand(secret?.default);
  for (const k of ORIGIN_KEYS) delete base[k];
  const mine = tenantSlug ? sanitizeBrand(secret?.[tenantSlug]) : {};
  const merged = { ...DEFAULT_BRAND, ...base, ...mine };
  if (!merged.companyName && isPrimaryTenant(tenantSlug, env)) merged.companyName = str(env.SERVICE_BRAND_NAME);
  return merged;
}

/** The tenant's portal origin from its brand, or "" when it has none. */
export function brandPortalUrl(brand) {
  return str(brand?.portalUrl);
}
/** The origin of the tenant's customer-facing pages: publicUrl, else portalUrl, else "". */
export function brandPublicUrl(brand) {
  return str(brand?.publicUrl) || str(brand?.portalUrl);
}

/** png | jpg from the bytes, or null — the PDF embeds nothing it cannot name. */
export function imageKind(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 7 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  return null;
}

/**
 * @param {object} deps  { getSecret, fetchUrl, env, now }
 * @returns {{ brandFor, cached, clear }}
 *   brandFor({ tenantSlug }, { withLogo }) → the merged brand (+ `logoBytes`, `logoKind` when asked and fetched)
 *   cached(tenantSlug) → the last merged brand for that slug (sync), or null
 */
export function createBrandLoader({ getSecret, fetchUrl = (u, i) => fetch(u, i), env = process.env, now = () => Date.now() } = {}) {
  let config = null; // { at, secret }
  const brands = new Map(); // slug → merged brand (with logo when fetched)
  const logos = new Map(); // url → { at, bytes, kind }

  async function loadSecret() {
    if (config && now() - config.at < CONFIG_TTL_MS) return config.secret;
    let secret = null;
    try {
      secret = getSecret ? await getSecret(BRAND_SECRET) : null;
    } catch (e) {
      if (!/ResourceNotFound/i.test(e?.name || e?.message || "")) console.error("brand secret:", e?.message || e);
      secret = null;
    }
    config = { at: now(), secret: secret && typeof secret === "object" ? secret : null };
    return config.secret;
  }

  async function loadLogo(url) {
    const hit = logos.get(url);
    if (hit && now() - hit.at < LOGO_TTL_MS) return hit;
    let entry = { at: now(), bytes: null, kind: null };
    try {
      const r = await fetchUrl(url);
      if (r && r.ok) {
        const buf = new Uint8Array(await r.arrayBuffer());
        const kind = imageKind(buf);
        if (kind && buf.byteLength <= LOGO_MAX_BYTES) entry = { at: now(), bytes: buf, kind };
        else console.error(`brand logo: not a PNG/JPG under ${LOGO_MAX_BYTES} bytes (${buf.byteLength})`);
      } else console.error(`brand logo: HTTP ${r?.status ?? "?"}`);
    } catch (e) {
      console.error("brand logo fetch:", e?.message || e);
    }
    logos.set(url, entry);
    return entry;
  }

  return {
    async brandFor({ tenantSlug = null } = {}, { withLogo = false } = {}) {
      const secret = await loadSecret();
      const brand = mergeBrand({ secret, tenantSlug, env });
      if (withLogo && brand.logoUrl) {
        const logo = await loadLogo(brand.logoUrl);
        if (logo.bytes) {
          brand.logoBytes = logo.bytes;
          brand.logoKind = logo.kind;
        }
      }
      brands.set(tenantSlug || "", brand);
      return brand;
    },
    cached(tenantSlug) {
      return brands.get(tenantSlug || "") ?? null;
    },
    clear() {
      config = null;
      brands.clear();
      logos.clear();
    },
  };
}
