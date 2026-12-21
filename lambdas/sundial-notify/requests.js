// sundial-notify / requests.js — "Request a change" (D-098, 2026-12-21; intake only).
//
//   POST  /requests                 a Super Admin sends a request (words, optional pictures)
//   GET   /requests                 ?status=&limit=&before=  a Super Admin: their tenant's;
//                                   a reviewer: every tenant's
//   GET   /requests/{id}            one request, its messages, 15-minute picture links
//   POST  /requests/{id}/messages   { body, image? }  anyone who can read it
//   PATCH /requests/{id}            { status }  reviewers only
//
// Lives in this Lambda because it already serves every signed-in person and owns the notifier.
// It does NOT use the notify.self action: who may do what is lib/change-requests.js
// changeRequestRights() alone (Super Admin / reviewer), whatever the access level.
//
// PICTURES. A photographed page can show anything the person could see: customers, margins,
// payroll. The bucket's policy lets anyone on the internet read its objects, so every picture is
// written with KMS encryption — S3 refuses an anonymous read of a KMS-encrypted object whatever
// the bucket policy says — and is handed out only as a signed link that lasts 15 minutes. Never
// drop ServerSideEncryption here and never return publicUrlForKey() for one of these keys.
//
// TELLING PEOPLE is best-effort, after the write: a failed email never fails the request.
//
// Value-safety: never logs the text, an address, a picture link or a key.

import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { S3_BUCKET, S3_PREFIX, S3_REGION } from "../../lib/file-access.js";
import { sendEmail as realSendEmail } from "../../lib/email.js";
import { jsonResponse } from "../../lib/http.js";
import { CATEGORIES, PROFILES_TABLE, recordPath } from "../../lib/notify.js";
import { soqlEscapeString } from "../../lib/salesforce.js";
import { STATUSES, changeRequestRights, decodePicture, normalizeRequest, normalizeText, reviewerEmails } from "../../lib/change-requests.js";

export const REQUESTS_TABLE = "sundial_change_requests";
export const MESSAGES_TABLE = "sundial_change_request_messages";
export const PICTURE_URL_SECONDS = 15 * 60;
export const LIST_DEFAULT = 100;
export const LIST_MAX = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_COLUMNS = "id, client_sf_id, requester_profile_id, requester_name, requester_level, text, status, path, route, record_type, record_id, image_key, created_at, updated_at";
const STATUS_WORDS = Object.freeze({ new: "New", in_progress: "In progress", question: "Question for you", done: "Done", declined: "Declined" });

const ROUTES = [
  ["POST", /^\/requests\/?$/, "create"],
  ["GET", /^\/requests\/?$/, "list"],
  ["GET", /^\/requests\/([^/]+)\/?$/, "read"],
  ["PATCH", /^\/requests\/([^/]+)\/?$/, "setStatus"],
  ["POST", /^\/requests\/([^/]+)\/messages\/?$/, "addMessage"],
];
export function matchRequestRoute(method, path) {
  const p = (path || "").replace(/^\/(?!requests(?:\/|$))[^/]+(?=\/requests(?:\/|$))/, "");
  for (const [m, re, name] of ROUTES) {
    const hit = m === method ? p.match(re) : null;
    if (hit) return { name, id: hit[1] ?? null };
  }
  return null;
}

/** Outside every record's own folder (like _cache), so no Files tab or XFiles record shows it. */
export function pictureKey(clientSfId, requestId, fileName) {
  return `${S3_PREFIX}/_requests/${clientSfId}/${requestId}/${fileName}`;
}

let s3 = null;
const s3Client = () => (s3 ??= new S3Client({ region: S3_REGION }));
/** The PutObject input. Exported so a test pins the encryption. */
export function pictureInput({ key, bytes, contentType }) {
  return { Bucket: S3_BUCKET, Key: key, Body: bytes, ContentType: contentType, ServerSideEncryption: "aws:kms" };
}
const realPutPicture = (p) => s3Client().send(new PutObjectCommand(pictureInput(p)));
const realSignPicture = (key) => getSignedUrl(s3Client(), new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), { expiresIn: PICTURE_URL_SECONDS });

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const oneLine = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const personName = (identity) => [identity?.user?.firstName, identity?.user?.lastName].filter(Boolean).join(" ").trim() || identity?.authEmail || "A Sundial user";

/** An email as { text, html }: a heading line, the person's words, then labelled links. */
export function requestEmail({ heading, words, links }) {
  const shown = links.filter((l) => l.url);
  return {
    text: [heading, ...(words ? ["", words] : []), "", ...shown.map((l) => `${l.label}: ${l.url}`)].join("\n"),
    html:
      `<p>${esc(heading)}</p>` +
      (words ? `<blockquote style="margin:0 0 16px;padding-left:12px;border-left:3px solid #ccc;white-space:pre-wrap">${esc(words)}</blockquote>` : "") +
      shown.map((l) => `<p><a href="${esc(l.url)}">${esc(l.label)}</a></p>`).join(""),
  };
}

export function createRequestsHandler({ getSupabaseClient, sfQuery, notifier, tenantSettings, now, env, sendEmail = realSendEmail, putPicture = realPutPicture, signPicture = realSignPicture }) {
  const bad = (cors, r) => jsonResponse(400, cors, { error: "bad_request", code: r.code, message: r.message });
  const notFound = (cors) => jsonResponse(404, cors, { error: "not_found", code: "REQUEST_NOT_FOUND" });
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  // --- shapes ---------------------------------------------------------------------------
  const listItem = (r) => ({
    id: r.id,
    clientId: r.client_sf_id,
    requesterId: r.requester_profile_id,
    requesterName: r.requester_name,
    requesterLevel: r.requester_level,
    text: r.text,
    status: r.status,
    path: r.path,
    route: r.route,
    recordType: r.record_type,
    recordId: r.record_id,
    hasImage: !!r.image_key,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });
  const link = (key) => (key ? signPicture(key) : null);
  const messageItem = async (m) => ({ id: m.id, authorId: m.author_profile_id, authorName: m.author_name, body: m.body, imageUrl: await link(m.image_key), createdAt: m.created_at });
  async function detail(r, messages) {
    const [imageUrl, cleanImageUrl, items] = await Promise.all([link(r.image_key), link(r.clean_image_key), Promise.all(messages.map(messageItem))]);
    return { ...listItem(r), marks: r.marks, context: r.context, imageUrl, cleanImageUrl, messages: items };
  }

  /** The request, if this caller may read it. Another tenant's is null: the same 404 as a missing one. */
  async function readable(supabase, ctx, id) {
    if (!UUID_RE.test(id)) return null;
    const row = must(await supabase.from(REQUESTS_TABLE).select("*").eq("id", id.toLowerCase()).maybeSingle(), "request read");
    return row && (ctx.rights.canReview || row.client_sf_id === ctx.tenantId) ? row : null;
  }

  // --- telling people ---------------------------------------------------------------------
  /** The REQUESTER's tenant's portal address, or null. A reviewer may belong to another tenant. */
  async function portalFor(ctx, clientSfId) {
    let slug = ctx.tenantSlug;
    if (clientSfId !== ctx.tenantId) {
      const rows = await sfQuery(`SELECT Name FROM Sundial_Tenant__c WHERE Id = '${soqlEscapeString(clientSfId)}' LIMIT 1`);
      slug = rows?.[0]?.Name ?? null;
    }
    return { slug, base: await tenantSettings.portalUrlFor(slug, notifier.portalBase) };
  }

  /** Ring the bells and send the emails. `emails` are addresses, `profiles` { id, tenant_id, sundial_user_id }. */
  async function tell({ request, base, kind, title, body, subject, mail, dedupeKey, emails, profiles }) {
    const path = recordPath("changerequest", request.id);
    const [sent, rung] = await Promise.all([
      Promise.all(emails.map((to) => sendEmail({ to, subject, ...mail }))),
      Promise.all(
        profiles.map((p) =>
          notifier.toProfile({
            tenantId: p.tenant_id ?? request.client_sf_id,
            profileId: p.id,
            userSfId: p.sundial_user_id ?? null,
            category: CATEGORIES.REQUESTS,
            kind,
            title,
            body,
            // A reviewer from another tenant opens it in the requester's portal.
            url: p.tenant_id === request.client_sf_id || !base ? path : `${base}${path}`,
            recordType: "changerequest",
            recordSfId: request.id,
            dedupeKey,
          })
        )
      ),
    ]);
    const emailError = sent.find((r) => !r?.ok)?.error;
    if (emailError) console.error("change request: email not sent:", emailError); // EMAIL_FROM unset says so here
    console.log(`change request ${request.id}: ${kind} → ${sent.filter((r) => r?.ok).length} of ${emails.length} emails, ${rung.reduce((n, r) => n + (r?.inserted ?? 0), 0)} bells`);
  }

  /** The reviewers as addresses + the logins behind them, minus `exceptEmail` (the author). */
  async function reviewers(supabase, exceptEmail = null) {
    const emails = reviewerEmails(env).filter((e) => e !== exceptEmail);
    const found = await Promise.all(
      emails.map(async (e) => {
        // ilike for the case only: "_" is a wildcard there, so the exact match is made here.
        const { data, error } = await supabase.from(PROFILES_TABLE).select("id, tenant_id, sundial_user_id, email").ilike("email", e);
        if (error) console.error("change request: reviewer lookup failed:", error.message);
        return (data || []).filter((p) => String(p.email).trim().toLowerCase() === e);
      })
    );
    return { emails, profiles: found.flat() };
  }

  async function requester(supabase, request) {
    const { data, error } = await supabase.from(PROFILES_TABLE).select("id, tenant_id, sundial_user_id, email").eq("id", request.requester_profile_id).maybeSingle();
    if (error) console.error("change request: requester lookup failed:", error.message);
    return { emails: data?.email ? [data.email] : [], profiles: data ? [data] : [{ id: request.requester_profile_id, tenant_id: request.client_sf_id }] };
  }

  /** Nothing that happens while telling people may fail the write that already happened. */
  async function bestEffort(fn) {
    try {
      await fn();
    } catch (e) {
      console.error("change request: telling people failed:", e?.message || String(e));
    }
  }

  const openLink = (base, request) => ({ label: "Open the request", url: base ? `${base}${recordPath("changerequest", request.id)}` : null });

  const H = {
    // --- POST /requests ---------------------------------------------------------------------
    async create({ ctx, body }) {
      const { cors } = ctx;
      const v = normalizeRequest(body);
      if (!v.ok) return bad(cors, v);
      const marked = decodePicture(body.image);
      if (!marked.ok) return bad(cors, marked);
      const clean = decodePicture(body.cleanImage);
      if (!clean.ok) return bad(cors, clean);

      const id = randomUUID();
      const at = now().toISOString();
      const pictures = [
        [marked.picture, pictureKey(ctx.tenantId, id, "marked.jpg")],
        [clean.picture, pictureKey(ctx.tenantId, id, "clean.jpg")],
      ];
      // Pictures first: a request is never recorded pointing at a picture that is not there.
      const refused = await savePictures(cors, pictures);
      if (refused) return refused;
      const row = {
        id,
        client_sf_id: ctx.tenantId,
        requester_profile_id: ctx.profileId,
        requester_name: ctx.name,
        requester_level: ctx.level,
        ...v.value,
        status: "new",
        image_key: marked.picture ? pictures[0][1] : null,
        clean_image_key: clean.picture ? pictures[1][1] : null,
        created_at: at,
        updated_at: at,
      };
      const supabase = await getSupabaseClient();
      must(await supabase.from(REQUESTS_TABLE).insert(row).select(), "request insert");

      await bestEffort(async () => {
        const [{ slug, base }, who] = await Promise.all([portalFor(ctx, row.client_sf_id), reviewers(supabase)]);
        const heading = `${ctx.name}${slug ? ` (${slug})` : ""} asked for a change on ${row.path}`;
        await tell({
          request: row,
          base,
          kind: "new_request",
          title: `Change request from ${ctx.name}`,
          body: row.text,
          subject: `Change request from ${oneLine(ctx.name, 60)}: ${oneLine(row.text, 70)}`,
          mail: requestEmail({ heading, words: row.text, links: [openLink(base, row), { label: "The page it is about", url: base ? `${base}${row.path}` : null }] }),
          dedupeKey: `request:new:${id}`,
          ...who,
        });
      });
      return jsonResponse(201, cors, { success: true, request: await detail(row, []) });
    },

    // --- GET /requests ----------------------------------------------------------------------
    async list({ ctx, query }) {
      const { cors } = ctx;
      const status = query.status || null;
      if (status && !STATUSES.includes(status)) return bad(cors, { code: "STATUS_INVALID", message: `Status must be one of ${STATUSES.join(", ")}.` });
      const before = query.before || null;
      if (before && !Number.isFinite(Date.parse(before))) return bad(cors, { code: "BEFORE_INVALID", message: "before must be a date." });
      const limit = Math.min(Math.max(Math.trunc(Number(query.limit)) || LIST_DEFAULT, 1), LIST_MAX);
      const supabase = await getSupabaseClient();
      let q = supabase.from(REQUESTS_TABLE).select(LIST_COLUMNS);
      if (!ctx.rights.canReview) q = q.eq("client_sf_id", ctx.tenantId);
      if (status) q = q.eq("status", status);
      if (before) q = q.lt("created_at", before);
      const rows = must(await q.order("created_at", { ascending: false }).limit(limit + 1), "request list") || [];
      const page = rows.slice(0, limit);
      return jsonResponse(200, cors, { requests: page.map(listItem), nextBefore: rows.length > limit ? page.at(-1).created_at : null });
    },

    // --- GET /requests/{id} -----------------------------------------------------------------
    async read({ ctx, id }) {
      const supabase = await getSupabaseClient();
      const row = await readable(supabase, ctx, id);
      if (!row) return notFound(ctx.cors);
      const messages = must(await supabase.from(MESSAGES_TABLE).select("*").eq("request_id", row.id).order("created_at", { ascending: true }), "messages read") || [];
      return jsonResponse(200, ctx.cors, { request: await detail(row, messages) });
    },

    // --- POST /requests/{id}/messages ---------------------------------------------------------
    async addMessage({ ctx, id, body }) {
      const { cors } = ctx;
      const supabase = await getSupabaseClient();
      const row = await readable(supabase, ctx, id);
      if (!row) return notFound(cors);
      const words = normalizeText(body?.body);
      if (!words.ok) return bad(cors, { ...words, message: words.code === "TEXT_REQUIRED" ? "Please write a message." : words.message });
      const pic = decodePicture(body.image);
      if (!pic.ok) return bad(cors, pic);
      const messageId = randomUUID();
      const key = pictureKey(row.client_sf_id, row.id, `msg-${messageId}.jpg`);
      const refused = await savePictures(cors, [[pic.picture, key]]);
      if (refused) return refused;
      const at = now().toISOString();
      const message = { id: messageId, request_id: row.id, author_profile_id: ctx.profileId, author_name: ctx.name, body: words.text, image_key: pic.picture ? key : null, created_at: at };
      must(await supabase.from(MESSAGES_TABLE).insert(message).select(), "message insert");
      const { error } = await supabase.from(REQUESTS_TABLE).update({ updated_at: at }).eq("id", row.id);
      if (error) console.error("change request: updated_at stamp failed:", error.message);

      await bestEffort(async () => {
        // A reviewer writes to the requester; a Super Admin writes to the reviewers (Tim,
        // 2026-12-21). A reviewer's own request counts as the second. Never back to the author.
        const toRequester = ctx.rights.canReview && row.requester_profile_id !== ctx.profileId;
        const [{ base }, who] = await Promise.all([portalFor(ctx, row.client_sf_id), toRequester ? requester(supabase, row) : reviewers(supabase, ctx.email)]);
        await tell({
          request: row,
          base,
          kind: "request_message",
          title: `${ctx.name} replied on ${toRequester ? "your" : "a"} change request`,
          body: words.text,
          subject: `Re: change request: ${oneLine(row.text, 70)}`,
          mail: requestEmail({ heading: `${ctx.name} replied on the change request "${oneLine(row.text, 120)}"`, words: words.text, links: [openLink(base, row)] }),
          dedupeKey: `request:message:${messageId}`,
          ...who,
        });
      });
      return jsonResponse(201, cors, { success: true, message: await messageItem(message) });
    },

    // --- PATCH /requests/{id} -----------------------------------------------------------------
    async setStatus({ ctx, id, body }) {
      const { cors } = ctx;
      const status = body?.status;
      if (!STATUSES.includes(status)) return bad(cors, { code: "STATUS_INVALID", message: `Status must be one of ${STATUSES.join(", ")}.` });
      const supabase = await getSupabaseClient();
      const row = await readable(supabase, ctx, id);
      if (!row) return notFound(cors);
      if (row.status === status) return jsonResponse(200, cors, { success: true, changed: false, request: listItem(row) });
      const at = now().toISOString();
      must(await supabase.from(REQUESTS_TABLE).update({ status, updated_at: at }).eq("id", row.id).select(), "status update");
      const next = { ...row, status, updated_at: at };

      if (row.requester_profile_id !== ctx.profileId) {
        await bestEffort(async () => {
          const [{ base }, who] = await Promise.all([portalFor(ctx, row.client_sf_id), requester(supabase, row)]);
          await tell({
            request: next,
            base,
            kind: "request_status",
            title: `Your change request: ${STATUS_WORDS[status]}`,
            body: row.text,
            subject: `Change request: ${STATUS_WORDS[status]}: ${oneLine(row.text, 70)}`,
            mail: requestEmail({ heading: `Your change request is now: ${STATUS_WORDS[status]}`, words: row.text, links: [openLink(base, next)] }),
            dedupeKey: `request:status:${row.id}:${at}`,
            ...who,
          });
        });
      }
      return jsonResponse(200, cors, { success: true, changed: true, request: listItem(next) });
    },
  };

  /** Write the pictures that exist. A 502 response when one could not be saved, else null. */
  async function savePictures(cors, pictures) {
    try {
      await Promise.all(pictures.filter(([p]) => p).map(([p, key]) => putPicture({ key, ...p })));
      return null;
    } catch (e) {
      console.error("change request: picture write failed:", e?.name || e?.message || e);
      return jsonResponse(502, cors, { error: "upstream_error", code: "PICTURE_SAVE_FAILED", message: "The picture could not be saved, so nothing was sent. Please try again." });
    }
  }

  /** The caller is identified and has a tenant; everything else about access is decided here. */
  return async function handle({ route, identity, body, query, cors }) {
    const rights = changeRequestRights(identity, env);
    const allowed = route.name === "create" ? rights.canCreate : route.name === "setStatus" ? rights.canReview : rights.canRead;
    if (!allowed) {
      const code = route.name === "setStatus" && rights.canRead ? "NOT_REVIEWER" : "NOT_SUPER_ADMIN";
      return jsonResponse(403, cors, { error: "forbidden", code });
    }
    const ctx = {
      rights,
      cors,
      tenantId: identity.tenantId,
      tenantSlug: identity.tenantSlug ?? null,
      profileId: identity.authUserId,
      email: identity.authEmail ?? null,
      name: personName(identity),
      level: identity.user?.accessLevel ?? null,
    };
    return H[route.name]({ ctx, id: route.id, body: body && typeof body === "object" ? body : {}, query: query || {} });
  };
}
