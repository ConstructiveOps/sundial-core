// lib/change-requests.js — the rules of "Request a change" (D-098, 2026-12-21).
//
// Pure: who may do what, what a request may contain, what a picture is. The routes and
// every read / write live in lambdas/sundial-notify/requests.js; GET /auth/me asks the same
// changeRequestRights() so the portal's button and the server's refusal cannot disagree.
//
// The body and the statuses are the contract in docs/sundial-template/CHANGE-REQUESTS.md §4,
// shared with the Salesforce-free template. Nothing here knows about Salesforce or Supabase.
//
// The text, marks, context and pictures are UNTRUSTED INPUT: they are stored and shown to a
// person, never executed or followed.

export const REVIEWERS_ENV = "CHANGE_REQUEST_REVIEWERS";
export const STATUSES = Object.freeze(["new", "in_progress", "question", "done", "declined"]);
export const TOOLS = Object.freeze(["draw", "box", "arrow"]);
export const MAX_TEXT_CHARS = 4000;
export const MAX_MARKS = 50;
export const MAX_MARKS_BYTES = 256 * 1024; // 50 freehand strokes fit easily; a runaway one does not
export const MAX_CONTEXT_BYTES = 20 * 1024;
export const MAX_PATH_CHARS = 2000;
export const MAX_PICTURE_BYTES = 4 * 1024 * 1024;

/** The reviewers' login emails from the env var (comma / semicolon / space separated), lower-case. */
export function reviewerEmails(env = process.env) {
  const list = String(env?.[REVIEWERS_ENV] ?? "")
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[^@]+@[^@]+$/.test(s));
  return [...new Set(list)];
}

/**
 * THE access rule, in one place so it can be widened later.
 *   canCreate   a Super Admin (identity.user.superAdmin, strictly true) — whatever their
 *               access level; nobody else, however senior
 *   canReview   a login whose VERIFIED email (the token's claim, identity.authEmail — never the
 *               Salesforce Email__c field) is in CHANGE_REQUEST_REVIEWERS
 *   canRead     either. A reviewer reads every tenant's requests, a Super Admin their own tenant's.
 * No env var, no email, no flag → false.
 */
export function changeRequestRights(identity, env = process.env) {
  const canCreate = identity?.user?.superAdmin === true;
  const email = typeof identity?.authEmail === "string" ? identity.authEmail.trim().toLowerCase() : "";
  const canReview = email !== "" && reviewerEmails(env).includes(email);
  return { canCreate, canReview, canRead: canCreate || canReview };
}

const fail = (code, message) => ({ ok: false, code, message });
const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Postgres refuses U+0000 in text and jsonb: drop it everywhere rather than lose the request. */
function withoutNul(v) {
  if (typeof v === "string") return v.replaceAll("\u0000", "");
  if (Array.isArray(v)) return v.map(withoutNul);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [withoutNul(k), withoutNul(x)]));
  return v;
}
const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v), "utf8");
function short(v, max) {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, max) : null;
}

/** The words of a request or a message: 1–4,000 characters. */
export function normalizeText(value) {
  const text = typeof value === "string" ? withoutNul(value).trim() : "";
  if (!text) return fail("TEXT_REQUIRED", "Please describe what you want changed.");
  if (text.length > MAX_TEXT_CHARS) return fail("TEXT_TOO_LONG", `Please keep it under ${MAX_TEXT_CHARS.toLocaleString("en-US")} characters.`);
  return { ok: true, text };
}

/**
 * A page path: starts with one "/", so it never carries an origin. "//host" and "/\host" are
 * refused — a browser reads both as another site, and this path becomes a link.
 */
export function isPortalPath(p) {
  return typeof p === "string" && p.length <= MAX_PATH_CHARS && /^\/(?![\\/])/.test(p) && !/[\u0000-\u001f\u007f]/.test(p);
}

/** Validate a POST /requests body, pictures aside. → { ok, value } | { ok:false, code, message } */
export function normalizeRequest(body) {
  const text = normalizeText(body?.text);
  if (!text.ok) return text;

  const marks = body?.marks ?? [];
  if (!Array.isArray(marks) || !marks.every((m) => isPlainObject(m) && TOOLS.includes(m.tool) && Array.isArray(m.points))) {
    return fail("MARKS_INVALID", "The marks on the picture could not be read.");
  }
  if (marks.length > MAX_MARKS) return fail("TOO_MANY_MARKS", `Please use at most ${MAX_MARKS} marks.`);
  if (jsonBytes(marks) > MAX_MARKS_BYTES) return fail("MARKS_TOO_LARGE", "The drawing is too detailed to send. Undo some of it and try again.");

  const context = body?.context;
  if (!isPlainObject(context)) return fail("CONTEXT_INVALID", "The request is missing the page it is about.");
  if (jsonBytes(context) > MAX_CONTEXT_BYTES) return fail("CONTEXT_TOO_LARGE", "The page details sent with the request are too large.");
  if (!isPortalPath(context.path)) return fail("PATH_INVALID", "The page path must start with a single \"/\".");

  const ctx = withoutNul(context);
  return {
    ok: true,
    value: {
      text: text.text,
      path: ctx.path,
      route: short(ctx.route, 500),
      record_type: short(ctx.recordType, 100),
      record_id: short(ctx.recordId, 100),
      marks: withoutNul(marks),
      context: ctx,
    },
  };
}

/** What the bytes are — the data URL's own label is never trusted. */
export function sniffPicture(bytes) {
  if (bytes?.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes?.length >= 8 && png.every((b, i) => bytes[i] === b)) return "image/png";
  return null;
}

/**
 * A picture from a data URL. Absent (undefined / null / "") is allowed: { ok, picture: null }.
 * JPEG or PNG only, at most 4 MB of actual picture.
 */
export function decodePicture(value) {
  if (value === undefined || value === null || value === "") return { ok: true, picture: null };
  const invalid = fail("PICTURE_INVALID", "The picture must be a JPEG or a PNG.");
  if (typeof value !== "string") return invalid;
  const comma = value.indexOf(",");
  if (comma < 0 || comma > 100 || !/^data:image\/(jpeg|jpg|png);base64$/i.test(value.slice(0, comma))) return invalid;
  const bytes = Buffer.from(value.slice(comma + 1), "base64");
  if (bytes.length > MAX_PICTURE_BYTES) return fail("PICTURE_TOO_LARGE", "Each picture must be 4 MB or smaller.");
  const contentType = sniffPicture(bytes);
  return contentType ? { ok: true, picture: { bytes, contentType } } : invalid;
}
