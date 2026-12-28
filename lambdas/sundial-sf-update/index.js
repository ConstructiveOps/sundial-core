// sundial-sf-update — tenant-isolated WRITE Lambda (create + update).
//
// Handles:
//   PATCH /sf/{object}/{id}  -> update an existing record
//   POST  /sf/{object}       -> create a new record
//   DELETE /sf/{object}/{id}  -> NOT IMPLEMENTED in this build (returns 501)
//
// CORE ISOLATION GUARANTEE (D-025 / D-035): the tenant is derived ONLY from the
// verified token (resolveIdentity -> tenantId = the Salesforce Client record id
// held in Client__c). NO request input (path, query, body, header) can set or
// override the tenant. Concretely:
//   - UPDATE first proves the target record belongs to the caller's tenant with
//     a SELECT ... WHERE Id = '<id>' AND Client__c = '<tenantId>' pre-check; a
//     cross-tenant or missing id is indistinguishable -> 404 (never reveal it).
//   - CREATE force-stamps Client__c = '<tenantId>' server-side; Client__c can
//     never arrive from the body (it is blocklisted and rejected).
//
// FIELD-WRITE SAFETY is layered and fail-closed:
//   1. Salesforce describe is the authority — a field is writable only if its
//      describe entry is updateable (PATCH) / createable (POST). Non-writable
//      fields are REJECTED (400), never silently dropped.
//   2. An explicit blocklist rejects fields that are technically writable but
//      must never be set via this API (Client__c, OwnerId, RecordTypeId, Id).
//   3. The body must be JSON { fields: { "Api_Name__c": value, ... } }.
//
// Value-safety: never logs or returns tokens, secrets, key material, or the raw
// request body. Salesforce validation messages ARE surfaced to the caller (they
// are useful and business-level, not sensitive).
//
// See DECISIONS.md D-036 (verb-split routing) and docs/api-endpoints.md.

import {
  getSalesforceToken,
  sfQuery,
  soqlEscapeString,
} from "../../lib/salesforce.js";
import { resolveIdentity } from "../../lib/identity.js";
import { getSupabaseClient } from "../../lib/supabase.js";
import { writeThroughCache } from "../../lib/cache-write-through.js";
import { createNotifier } from "../../lib/notify.js";
import { alertAssigned, alertUnassignedCustomer, isServiceCustomer } from "../../lib/service-intake-alerts.js";
// 2026-10-22: the customer's feed gets the server's own intake / assignment lines (D-084),
// a new follow-up date ticks Follow-up needed, a report date makes the job Ready to Bill.
import { INTAKE_API_NAMES, commentOnCustomerWrite, userDisplayName } from "../../lib/intake-comment.js";
import { FOLLOW_UP_DATE_FIELD, applyFollowUpFlag } from "../../lib/follow-up.js";
import { REPORT_DATE_FIELDS, readyToBillFromReportDates } from "../../lib/job-status.js";

// --- Object allowlist (the security spine) ---------------------------------
// The {object} path param is one of these short keys. Anything else => 400.
// A caller can never reach a Salesforce object / cache table outside this map.
// Mirrors sundial-sf-query so reads and writes share one allowlist definition — except the
// purchase-order objects, which are readable there and never writable here (PO_OBJECT_KEYS).
const OBJECT_ALLOWLIST = {
  solar: { sfObject: "Sundial_Solar__c", cacheTable: "sundial_solar_cache" },
  customer: {
    sfObject: "Sundial_Customer__c",
    cacheTable: "sundial_customer_cache",
  },
  roofing: { sfObject: "Sundial_Roofing__c", cacheTable: "sundial_roofing_cache" },
  user: { sfObject: "Sundial_User__c", cacheTable: "sundial_user_cache" },
  // Phase 2 Service Operations (D-072 - the seven-object model; supersedes the
  // D-065 four). Inert until the objects exist in the org and the
  // sql/sundial_*_cache.sql tables are applied - a missing cache table is skipped
  // gracefully and a missing object 404s like any bad describe.
  estimate: {
    sfObject: "Sundial_Estimate__c",
    cacheTable: "sundial_estimate_cache",
  },
  job: {
    sfObject: "Sundial_Service_Job__c",
    cacheTable: "sundial_service_job_cache",
  },
  servicecall: {
    sfObject: "Sundial_Service_Call__c",
    cacheTable: "sundial_service_call_cache",
  },
  pricebookitem: {
    sfObject: "Sundial_Price_Book_Item__c",
    cacheTable: "sundial_price_book_item_cache",
  },
  serviceline: {
    sfObject: "Sundial_Service_Line__c",
    cacheTable: "sundial_service_line_cache",
  },
  serviceinvoice: {
    sfObject: "Sundial_Service_Invoice__c",
    cacheTable: "sundial_service_invoice_cache",
  },
  servicepayment: {
    sfObject: "Sundial_Service_Payment__c",
    cacheTable: "sundial_service_payment_cache",
  },
};

const SF_API_VERSION = "v60.0";

// --- ACCESS MODEL (D-064 §3.4) ---------------------------------------------
// The WRITE path's four gates, in order, each failing closed:
//   1. canReadObject   -> 403 MODULE_FORBIDDEN   (a module closed to this scope)
//   2. assertVisible   -> 404 RECORD_NOT_FOUND   (a record outside the row filter)
//   3. field authority -> 403 FIELD_FORBIDDEN    (a field the manifest does not grant)
//   4. protected list  -> 403 FIELD_FORBIDDEN    (ownership fields, whatever the sheet says)
//
// ⚠️ ONE FORBIDDEN FIELD REJECTS THE WHOLE PATCH (§3.4 step 3). Not "drop it and write
// the rest" — a body carrying a field the caller cannot edit is either a stale client or
// a probe, and silently writing the remainder would make the two indistinguishable and
// leave the caller believing the whole thing landed.
//
// ⚠️ Gate 3 runs only for a SALES role. Tenant scope keeps today's behaviour exactly:
// describe-updateable plus the existing blocklist, and nothing else. Phase 4 must not
// narrow what Harmon staff can write.
import { resolveMode, MODES } from "../sundial-sf-query/shadow.js";
import {
  canReadObject,
  canAction,
  rowFilter,
  OBJECT_ACCESS,
  DENY,
  escapeSoqlValue,
} from "../../lib/access.js";
// What a price-book item or a line COSTS is Admin / Executive only (2026-10-16).
import { costWriteGate, COSTING_WRITE } from "../../lib/cost-gate.js";
import { fieldsFor } from "../../lib/field-manifest/index.js";
// Service module activity tracker (D-072 amendment 2): a PATCH/POST on a service object
// through this generic route is logged like every write the estimate Lambda makes, so a
// field edited from the job's detail page shows up in the job's feed. Best-effort.
import {
  recordActivity,
  SERVICE_ACTIVITY_KEYS,
  EVENTS as ACTIVITY_EVENTS,
  diffFields,
} from "../../lib/service-activity.js";
// D-081: who pays a job — the type + the paying customer, the name derived.
import { resolveBillTo, billToCustomerLoader, keyOf } from "../../lib/bill-to.js";

/**
 * For a service object, read the CURRENT values of the fields about to change plus the
 * job/estimate references, so the activity row can carry old → new. One extra query per
 * service PATCH; null (and no activity) for every other object. Never throws.
 */
async function readBeforeForActivity(objectKey, entry, recordId, tenantId, fieldNames) {
  const spec = SERVICE_ACTIVITY_KEYS[objectKey];
  if (!spec) return null;
  const refs = [spec.jobField, spec.estimateField].filter((f) => f && f !== "Id");
  const select = [...new Set(["Id", "Name", ...fieldNames, ...refs])].join(", ");
  try {
    const rows = await sfQuery(
      `SELECT ${select} FROM ${entry.sfObject} WHERE Id = '${soqlEscapeString(recordId)}' ` +
        `AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
    );
    return rows?.[0] ?? null;
  } catch (e) {
    console.error("activity pre-read failed:", e?.message || String(e));
    return null;
  }
}

/**
 * D-081 — a job's Bill To on the generic write path (the job page's edits). Mutates `clean`:
 * Bill_To_Name__c is always removed (derived, logged once), and when the PATCH touches
 * Bill_To_Type__c or Bill_To_Customer__c the trio is replaced by lib/bill-to.js's answer,
 * judged against the job as it is now (`recordId` null on create = nothing yet).
 * Returns { ok: true } or resolveBillTo's refusal (400 BILL_TO_CUSTOMER_REQUIRED, …).
 */
async function deriveJobBillTo({ entry, clean, recordId, tenantId }) {
  const nameKey = keyOf(clean, "Bill_To_Name__c");
  if (nameKey) {
    delete clean[nameKey];
    console.warn(JSON.stringify({ ignoredField: "Bill_To_Name__c", reason: "derived from Bill_To_Customer__c (D-081)", recordId }));
  }
  const typeKey = keyOf(clean, "Bill_To_Type__c");
  const custKey = keyOf(clean, "Bill_To_Customer__c");
  if (!typeKey && !custKey) return { ok: true };
  let before = null;
  if (recordId) {
    const rows = await sfQuery(
      `SELECT Id, Bill_To_Type__c, Bill_To_Customer__c FROM ${entry.sfObject} WHERE Id = '${soqlEscapeString(recordId)}' ` +
        `AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
    );
    before = rows?.[0] ?? null;
  }
  const r = await resolveBillTo({
    type: typeKey ? clean[typeKey] ?? "" : undefined,
    customerId: custKey ? clean[custKey] ?? null : undefined,
    before,
    loadCustomer: billToCustomerLoader({ sfQuery, soqlEscapeString, tenantId }),
  });
  if (!r.ok) return r;
  if (typeKey) delete clean[typeKey];
  if (custKey) delete clean[custKey];
  Object.assign(clean, r.fields);
  return { ok: true };
}

/**
 * D-083 — a job's tax zone has ONE write path: POST /service/jobs/{id}/tax-zone in the
 * estimate Lambda, which checks the code against the Acumatica tables, derives the label and
 * re-taxes the estimate. A generic PATCH naming either field is refused, never half-applied.
 */
export const JOB_TAX_ZONE_FIELDS = ["Tax_Zone_Code__c", "Tax_Zone_Label__c"];
export function jobTaxZoneRefusal(clean) {
  const hit = JOB_TAX_ZONE_FIELDS.find((f) => keyOf(clean, f));
  if (!hit) return null;
  return { status: 400, body: { error: "tax_zone_read_only", code: "TAX_ZONE_READ_ONLY", field: hit, message: "The tax zone is set with POST /service/jobs/{id}/tax-zone (the job page's zone picker), which checks it against Acumatica." } };
}

function activityRefs(objectKey, record, recordId) {
  const spec = SERVICE_ACTIVITY_KEYS[objectKey];
  const get = (path) => {
    if (!path || !record) return null;
    if (path === "Id") return recordId;
    return path.split(".").reduce((o, k) => (o == null ? null : o[k.replace(/__r$/, "__r")]), record) ?? null;
  };
  return { recordType: spec.recordType, jobSfId: get(spec.jobField), estimateSfId: get(spec.estimateField), event: spec.event };
}

function activityActor(identity) {
  const u = identity?.user ?? {};
  return { id: u.id ?? null, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || null };
}

// --- The Service intake alerts (Harmon, 2026-10-02; lib/service-intake-alerts.js) ----------
// The customer page edits Assigned To and Archive / Unarchive through THIS route, so the two
// always-on alerts fire here as well as in the estimate Lambda: an assignment → the assignee;
// a Service customer un-archived (or created here) with nobody assigned → the Service managers.
let notifierCache = null;
function notifier() {
  if (!notifierCache) notifierCache = createNotifier({ getSupabaseClient, env: process.env });
  return notifierCache;
}
const INTAKE_ALERT_FIELDS = ["Assigned_To__c", "Archived__c"];
function touchesIntakeAlertFields(fields) {
  const keys = Object.keys(fields || {}).map((k) => k.toLowerCase());
  return INTAKE_ALERT_FIELDS.some((f) => keys.includes(f.toLowerCase()));
}
/**
 * The customer fields a PATCH needs the BEFORE value of (2026-10-22): the alert fields, the
 * intake answers it writes (for the feed's "Intake updated" line) and the follow-up date (a
 * new one ticks Follow-up needed). `needed` false = no pre-read at all; `fields` are the
 * extra canonical API names to SELECT beside the alert fields.
 */
export function customerBeforeFields(clean) {
  const keys = Object.keys(clean || {}).map((k) => k.toLowerCase());
  const fields = [...INTAKE_API_NAMES, FOLLOW_UP_DATE_FIELD].filter((f) => keys.includes(f.toLowerCase()));
  return { needed: fields.length > 0 || touchesIntakeAlertFields(clean), fields };
}

/**
 * D-072 amendment 4 (2026-10-22): a call's window and status have their own routes on the
 * dispatch board, which settle the job's status in ONE place (settleJobStatus). A generic
 * PATCH naming any of them would skip that, so it is refused, never half-applied.
 */
export const CALL_SCHEDULE_FIELDS = ["Scheduled_Start__c", "Scheduled_End__c", "Status__c"];
export function callScheduleRefusal(clean) {
  const hit = CALL_SCHEDULE_FIELDS.find((f) => keyOf(clean, f));
  if (!hit) return null;
  return {
    status: 400,
    body: {
      error: "call_schedule_read_only",
      code: "CALL_SCHEDULE_READ_ONLY",
      field: hit,
      message: "A service call's window and status are changed on the dispatch board: PATCH /service/calls/{id} (move / status), POST /service/calls/{id}/unschedule, POST /service/calls/{id}/cancel.",
    },
  };
}

/**
 * D-099 (2026-12-28): purchase orders are written only by their own routes. A PO mirrors a real
 * Acumatica order, and its status and amounts are a work order's cost, so the generic route
 * refuses the PO, its lines and its credits for everyone, whatever their level. They are also
 * absent from OBJECT_ALLOWLIST: nothing below could write one if this refusal were removed.
 */
export const PO_OBJECT_KEYS = Object.freeze(["po", "po_line", "po_credit"]);
export function poWriteRefusal(objectKey) {
  if (!PO_OBJECT_KEYS.includes(objectKey)) return null;
  return { status: 400, body: { error: "po_read_only", code: "PO_READ_ONLY", message: "Purchase orders, their lines and their credits cannot be changed through this route." } };
}
/** Which PO buys a service line's material decides what the work order costs: same rule. */
export function coveredByPoRefusal(clean) {
  if (!keyOf(clean, "Covered_By_PO__c")) return null;
  return { status: 400, body: { error: "po_read_only", code: "PO_READ_ONLY", field: "Covered_By_PO__c", message: "The PO that covers a line is set on the purchase order, not here." } };
}

/** Whether the object's describe has this field (any casing). */
function hasField(describe, name) {
  return (describe?.fields || []).some((f) => f.name.toLowerCase() === name.toLowerCase());
}

/** The assignee's name for the feed's "Assigned to …" line — tenant-scoped, null when unknown. */
async function loadUserNameFor(tenantId, id) {
  const rows = await sfQuery(
    `SELECT Id, First_Name__c, Last_Name__c FROM Sundial_User__c WHERE Id = '${soqlEscapeString(id)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
  );
  return rows?.[0] ? userDisplayName(rows[0]) : null;
}
/** The customer as it was before the PATCH, for the alerts / comments / follow-up (null when unreadable). */
async function readCustomerForAlerts(entry, recordId, tenantId, extraFields = []) {
  try {
    const base = ["Id", "Name", "First_Name__c", "Last_Name__c", "Assigned_To__c", "Archived__c", "Customer_Type__c"];
    const select = [...new Set([...base, ...extraFields])].join(", ");
    const rows = await sfQuery(
      `SELECT ${select} FROM ${entry.sfObject} ` +
        `WHERE Id = '${soqlEscapeString(recordId)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`,
    );
    return rows?.[0] ?? null;
  } catch (e) {
    console.error("intake alert pre-read failed:", e?.message || String(e));
    return null;
  }
}
const pick = (obj, name) => {
  const k = Object.keys(obj || {}).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? obj[k] : undefined;
};
async function customerIntakeAlertsAfterUpdate({ before, clean, recordId, tenantId, identity }) {
  if (!before) return;
  const actor = activityActor(identity);
  const after = { ...before };
  const assignedTo = pick(clean, "Assigned_To__c");
  const archived = pick(clean, "Archived__c");
  if (assignedTo !== undefined) after.Assigned_To__c = assignedTo || null;
  if (archived !== undefined) after.Archived__c = archived === true;
  if (assignedTo && assignedTo !== before.Assigned_To__c) {
    await alertAssigned({ notifier: notifier(), tenantId, customer: after, assignedToSfId: assignedTo, actorUserSfId: actor.id, actorName: actor.name });
    return;
  }
  const unarchived = before.Archived__c === true && archived === false;
  if (unarchived && !after.Assigned_To__c && isServiceCustomer(after)) {
    await alertUnassignedCustomer({ notifier: notifier(), sfQuery, tenantId, customer: { ...after, Id: recordId }, reason: "unarchived", actorUserSfId: actor.id });
  }
}

/**
 * Fields a SALES role may never write, whatever the manifest says (§3.4 step 4).
 *
 * The generator already refuses to mark these `edit`, so this is the second of two
 * independent checks on the same rule. That duplication is deliberate: the generator
 * protects the sheet, this protects the request, and neither depends on the other having
 * run. A hand-edited manifest, a stale deploy, or a future generator bug all stop here.
 *
 * Lowercased, because the body's casing is the caller's choice.
 */
const SALES_PROTECTED_FIELDS = new Set([
  "sales_rep__c",
  "dealer__c",
  "client__c",
  "stage__c",
  "status__c",
]);

/** Objects a sales role may CREATE (§3.4 step 5). Customer, and nothing else. */
const SALES_CREATABLE = new Set(["customer"]);

// --- Field-write blocklist -------------------------------------------------
// Lowercased for case-insensitive matching. These are NEVER accepted from the
// request, even if the describe marks them updateable/createable:
//   - client__c    : the tenant anchor. Force-set server-side on create; never
//                    client-settable, or tenant isolation would be bypassable.
//   - ownerid      : record ownership is an admin/sharing concern, not a portal write.
//   - recordtypeid : record type drives layout/automation; not a portal write.
//   - id           : the record identity is addressed by the path, never the body.
const WRITE_BLOCKLIST = new Set(["id", "client__c", "ownerid", "recordtypeid"]);

// --- CORS (mirrors the other Lambdas; adds POST/PATCH) ---------------------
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
    if (
      u.protocol === "https:" &&
      (u.hostname === "vercel.app" || u.hostname.endsWith(".vercel.app"))
    ) {
      return true;
    }
  } catch {
    /* not parseable -> disallowed */
  }
  return false;
}

function corsHeaders(origin) {
  const allowOrigin = isAllowedOrigin(origin) ? origin : "http://localhost:5173";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    Vary: "Origin",
  };
}

function normalizeHeaders(rawHeaders) {
  const out = {};
  if (rawHeaders && typeof rawHeaders === "object") {
    for (const [k, v] of Object.entries(rawHeaders)) out[k.toLowerCase()] = v;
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

// Same identity-error -> HTTP mapping the read paths use.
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

// --- Routing ---------------------------------------------------------------
// Method comes from requestContext.http.method (HTTP API) or httpMethod (REST).
// Object/id come from pathParameters, with a path-parse fallback.
function extractRoute(event) {
  const pp = event?.pathParameters || {};
  if (pp.object) {
    return { objectKey: pp.object, id: pp.id || null };
  }
  const path = event?.rawPath || event?.path || "";
  const m = path.match(/\/sf\/([^/?]+)(?:\/([^/?]+))?\/?$/);
  if (m) {
    return {
      objectKey: decodeURIComponent(m[1]),
      id: m[2] ? decodeURIComponent(m[2]) : null,
    };
  }
  return { objectKey: null, id: null };
}

// --- Salesforce describe (module-scope cached per object, WITH TTL) --------
// Holds the FULL describe JSON so each field's updateable/createable flags are
// available. Cached across warm invocations but only for DESCRIBE_TTL_MS.
//
// WHY A TTL (D-045): the describe carries each field's per-integration-user FLS
// (updateable/createable). When an admin grants FLS or adds a field, a warm Lambda
// container that cached the OLD describe keeps seeing the field as non-writable —
// and validateWritableFields rejects the ENTIRE PATCH if ANY one field is
// non-writable. That produced intermittent, un-reproducible "save blocked" errors
// (the Utility_Password__c report) that only self-healed when the container
// recycled. A short TTL bounds that staleness to minutes without a redeploy. A 401
// still forces an immediate refresh (auth change), as before.
const DESCRIBE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const describeCache = new Map(); // sfObject -> { meta, at }

async function getRawDescribe(sfObject) {
  const cached = describeCache.get(sfObject);
  if (cached && Date.now() - cached.at < DESCRIBE_TTL_MS) return cached.meta;

  async function run(forceRefresh) {
    const { access_token, instance_url } = await getSalesforceToken({
      forceRefresh,
    });
    const url = `${instance_url}/services/data/${SF_API_VERSION}/sobjects/${sfObject}/describe`;
    return fetch(url, { headers: { Authorization: `Bearer ${access_token}` } });
  }

  let resp = await run(false);
  if (resp.status === 401) resp = await run(true);
  if (!resp.ok) {
    throw new Error(`describe ${sfObject} failed (${resp.status})`);
  }

  const meta = await resp.json();
  describeCache.set(sfObject, { meta, at: Date.now() });
  return meta;
}

// --- Request body parsing --------------------------------------------------
// Expects JSON { fields: { "Api_Name__c": value, ... } } with >= 1 field.
// Returns { ok:false } for anything missing/malformed/empty (the handler turns
// that into the INVALID_BODY response).
//
// NOTE: API Gateway may deliver the request body BASE64-ENCODED
// (event.isBase64Encoded === true) — e.g. when the API's binaryMediaTypes cover
// the request content type. We MUST decode to UTF-8 BEFORE JSON.parse, or a
// perfectly valid `{ "fields": {...} }` body is never recognized. This single
// parser is used by BOTH the POST (create) and PATCH (update) paths.
function parseBody(event) {
  let raw = event?.body;

  // Defensive: if the body already arrived as a parsed object (some invokers or
  // tests pass an object rather than a JSON string), use it directly — never
  // double-parse (JSON.parse on an object would coerce to "[object Object]").
  if (raw != null && typeof raw === "object") {
    return extractFields(raw);
  }

  if (raw == null) return { ok: false };

  // API Gateway may base64-encode the body; decode first when flagged.
  if (event?.isBase64Encoded) {
    try {
      raw = Buffer.from(raw, "base64").toString("utf8");
    } catch {
      return { ok: false };
    }
  }

  // Trim whitespace; an empty body after decoding is missing/malformed.
  raw = String(raw).trim();
  if (raw === "") return { ok: false };

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false };
  }
  return extractFields(parsed);
}

// Validate the parsed body shape and pull out the { fields } map. Shared by the
// string and already-an-object paths above so the shape check lives in one place.
function extractFields(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false };
  }
  const fields = parsed.fields;
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    return { ok: false };
  }
  if (Object.keys(fields).length === 0) return { ok: false };
  return { ok: true, fields };
}

// --- Field-write validation ------------------------------------------------
// mode "update" requires describe.updateable; mode "create" requires
// describe.createable. Blocklisted or unknown or non-writable fields are all
// collected into `rejected`. On success `clean` carries the CANONICAL SF field
// API names (from the describe) mapped to the caller's values, so casing is
// normalized before the write. Fail-closed: anything not provably writable is
// rejected.
function validateWritableFields(describe, fields, mode) {
  const describeFields = describe.fields || [];
  const byLower = new Map(
    describeFields.map((f) => [f.name.toLowerCase(), f])
  );

  const rejected = [];
  const clean = {};

  for (const [key, value] of Object.entries(fields)) {
    const lower = key.toLowerCase();

    // Layer 2: explicit blocklist (Client__c, OwnerId, RecordTypeId, Id).
    if (WRITE_BLOCKLIST.has(lower)) {
      rejected.push(key);
      continue;
    }

    // Layer 1: Salesforce describe is the authority.
    const def = byLower.get(lower);
    if (!def) {
      rejected.push(key); // unknown field -> not writable
      continue;
    }
    const writable =
      mode === "create" ? def.createable === true : def.updateable === true;
    if (!writable) {
      rejected.push(key);
      continue;
    }

    clean[def.name] = value; // canonical API name
  }

  return { rejected, clean };
}

// --- The access gate (D-064 §3.4) ------------------------------------------
//
// Returns null when the write may proceed, or a response to return instead. `access`
// is null unless ACCESS_MODEL_MODE=enforce, and a null access short-circuits every gate
// — the same switch that keeps sf-query's off/shadow modes byte-identical.
function accessGate({ objectKey, access, mode, cors, isCreate }) {
  if (!access) return null; // not enforcing

  // 1. Module gate. On a WRITE this is 403 even for a single record, unlike a read's
  //    404: the caller supplied the object, not a record id, so refusing the module
  //    leaks nothing about which records exist.
  if (!canReadObject(objectKey, access)) {
    return jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });
  }

  // 5. Create is narrower than read: a sales role may create a customer and nothing
  //    else (§3.4 step 5). Projects, users and POs are created by staff or by server
  //    automation, both of which run as tenant scope.
  if (isCreate && access.scope !== "tenant" && !SALES_CREATABLE.has(objectKey)) {
    return jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });
  }
  return null;
}

/**
 * Field authorization for a SALES role (§3.4 steps 3 and 4).
 *
 * Returns null to proceed, or the list of forbidden field names. The caller turns that
 * into one 403 naming them and LOGS IT: a hidden field in a PATCH body from a sales role
 * is an attack signal, not a validation slip, and the log line is how anyone would ever
 * know it happened.
 */
function forbiddenFields(objectKey, access, fields) {
  if (!access || access.scope === "tenant") return null; // tenant keeps describe rules
  const manifest = fieldsFor(objectKey, access);
  const bad = [];
  for (const key of Object.keys(fields)) {
    const lower = key.toLowerCase();
    // Protected first, so the message names the real reason even if the sheet is wrong.
    if (SALES_PROTECTED_FIELDS.has(lower)) {
      bad.push(key);
      continue;
    }
    // The manifest is keyed by canonical API name; the body's casing is the caller's.
    const canonical = manifest
      ? [...manifest.edit].find((f) => f.toLowerCase() === lower)
      : null;
    if (!canonical) bad.push(key);
  }
  return bad.length > 0 ? bad : null;
}

/**
 * §2.3 invariant 2 — REASSIGNMENT RE-STAMPS THE DEALER.
 *
 * When a PATCH changes `Sales_Rep__c`, `Dealer__c` is re-derived from the NEW rep and
 * written in the SAME Salesforce update. Not a follow-up write: a second call could fail
 * on its own and leave the record in exactly the broken state this exists to prevent.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS NOT OPTIONAL, AND WHY IT FAILS SILENTLY WITHOUT IT
 * ---------------------------------------------------------------------------
 * Stamping on CREATE alone leaves a reassigned deal pointing at the OLD rep's dealer.
 * Nothing about that looks wrong from any seat that would notice:
 *
 *   - the record itself looks fine;
 *   - the NEW rep can see it, because `own` scope matches on Sales_Rep__c, which moved;
 *   - the OLD rep correctly loses it, for the same reason;
 *   - and the only person who sees anything wrong is the LOSING dealer's manager, who
 *     still sees a deal their organization no longer sells — while the WINNING dealer's
 *     manager cannot see a deal their own rep now owns.
 *
 * That is a cross-dealer data leak and a support ticket, and neither party is positioned
 * to report it as one. A1 says the dealer is derived from the rep, always; this is the
 * half of A1 that lives on the write path.
 *
 * NULL IS A VALID ANSWER AND MUST BE WRITTEN. Clearing the rep, or assigning a rep who
 * has no dealer, sets `Dealer__c` to null. Leaving the old value would be the same leak
 * with extra steps — the deal would stay shared with an organization that has no rep on
 * it at all.
 *
 * @returns {{ ok: true, dealerId: string|null } | { ok: false, response: object }}
 */
async function dealerForNewRep({ repValue, tenantId, cors }) {
  const repId = typeof repValue === "string" ? repValue.trim() : repValue;

  // Clearing the rep clears the dealer. No lookup needed, and no reason to make one.
  if (repId === null || repId === undefined || repId === "") {
    return { ok: true, dealerId: null };
  }

  // The lookup is TENANT-SCOPED, which is a second thing it buys: a reassignment can
  // never point at a user outside the caller's tenant, whatever id was supplied.
  const rows = await sfQuery(
    `SELECT Id, Dealer__c FROM Sundial_User__c ` +
      `WHERE Id = '${soqlEscapeString(String(repId))}' ` +
      `AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
  );

  if (!rows || rows.length === 0) {
    // A successful query returning nothing means the id is not a user in this tenant.
    // Refuse with a clear error rather than letting Salesforce reject it later with a
    // cross-reference message nobody can act on — and rather than stamping a null
    // dealer onto a write that is about to fail anyway.
    return {
      ok: false,
      response: jsonResponse(400, cors, {
        error: "invalid_sales_rep",
        code: "INVALID_SALES_REP",
        message:
          "Sales_Rep__c must be an active Sundial_User__c in this tenant. " +
          "Dealer__c is derived from it and cannot be set independently.",
      }),
    };
  }

  // A rep with no dealer yields a null dealer. Explicitly, not by omission.
  return { ok: true, dealerId: rows[0].Dealer__c ?? null };
}

// --- Salesforce write (REST) with one 401 refresh/retry --------------------
async function sfWrite(method, path, bodyObj) {
  async function run(forceRefresh) {
    const { access_token, instance_url } = await getSalesforceToken({
      forceRefresh,
    });
    return fetch(`${instance_url}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(bodyObj),
    });
  }
  let resp = await run(false);
  if (resp.status === 401) resp = await run(true);
  return resp;
}

// Turn a non-2xx Salesforce write response into a caller-facing result.
// Salesforce returns a JSON array of { message, errorCode, fields }. For any 4xx
// we surface those messages (they are useful and business-level) as a 400
// SF_VALIDATION_ERROR. For 5xx (or an unparseable body) we THROW so the handler
// returns a generic 500 and the real detail stays in CloudWatch.
async function sfErrorResponse(resp, cors) {
  const text = await resp.text();

  let sfErrors = null;
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      sfErrors = parsed.map((e) => ({
        message: e?.message ?? null,
        errorCode: e?.errorCode ?? null,
        fields: Array.isArray(e?.fields) ? e.fields : [],
      }));
    }
  } catch {
    /* not JSON — handled below */
  }

  if (resp.status >= 400 && resp.status < 500) {
    const messages = (sfErrors || [])
      .map((e) => e.message)
      .filter(Boolean);
    return jsonResponse(400, cors, {
      error: "salesforce_validation",
      code: "SF_VALIDATION_ERROR",
      messages:
        messages.length > 0
          ? messages
          : ["Salesforce rejected the write."],
      salesforceErrors: sfErrors || [],
    });
  }

  // 5xx / unexpected — log status only, surface generic 500 upstream.
  const err = new Error(`Salesforce write failed (${resp.status})`);
  err.sfStatus = resp.status;
  throw err;
}

// --- UPDATE (PATCH /sf/{object}/{id}) --------------------------------------
async function handleUpdate({ entry, id, tenantId, fields, describe, cors, objectKey, access, identity }) {
  if (!id) {
    return jsonResponse(400, cors, {
      error: "missing_id",
      code: "MISSING_ID",
      message: "PATCH requires a record id in the path.",
    });
  }

  // 1) Tenant-ownership pre-check FIRST. A record outside the caller's tenant is
  //    indistinguishable from one that does not exist -> 404 either way. This is
  //    the isolation gate: we never touch a record we can't prove the caller owns.
  //
  //    §3.4 step 2: the ROW FILTER is ANDed into this same existence check rather than
  //    added as a second query. One question, one answer, and no window between "may I
  //    see it" and "I am writing it".
  const rowClause = (() => {
    if (!access) return "";
    const f = rowFilter(objectKey, access);
    // A denial here cannot happen — the module gate ran first — but if it ever did,
    // an empty clause would mean "unfiltered", so refuse to build the query instead.
    if (f.deny) return null;
    return ` AND ${f.soql}`;
  })();
  if (rowClause === null) {
    return jsonResponse(404, cors, { error: "not_found", code: "RECORD_NOT_FOUND" });
  }
  const ownSoql =
    `SELECT Id FROM ${entry.sfObject} ` +
    `WHERE Id = '${soqlEscapeString(id)}' ` +
    `AND Client__c = '${soqlEscapeString(tenantId)}'` +
    rowClause +
    ` LIMIT 1`;
  const owned = await sfQuery(ownSoql);
  if (!owned || owned.length === 0) {
    return jsonResponse(404, cors, {
      error: "not_found",
      code: "RECORD_NOT_FOUND",
    });
  }
  // Use the canonical 18-char Id returned by Salesforce for the write URL, not
  // the raw path value — it is guaranteed a real, well-formed id in this tenant.
  const recordId = owned[0].Id;

  // 2) FIELD AUTHORIZATION for a sales role (§3.4 steps 3 + 4), BEFORE the describe
  //    check, so the answer to "may I write this field" is the access model's and not
  //    an accident of what Salesforce happens to consider updateable.
  const forbidden = forbiddenFields(objectKey, access, fields);
  if (forbidden) {
    // Logged with the caller: a hidden field in a PATCH body from a sales role is an
    // attack signal, not a validation slip (§3.4 step 3).
    console.warn(
      JSON.stringify({
        accessDenial: "FIELD_FORBIDDEN",
        user: identity?.user?.id ?? null,
        level: access?.level ?? null,
        scope: access?.scope ?? null,
        object: objectKey,
        recordId: id,
        fields: forbidden,
      })
    );
    return jsonResponse(403, cors, {
      error: "forbidden_field",
      code: DENY.FIELD_FORBIDDEN,
      fields: forbidden,
    });
  }

  // 3) Validate the requested fields against describe (updateable) + blocklist.
  const { rejected, clean } = validateWritableFields(describe, fields, "update");
  if (rejected.length > 0) {
    return jsonResponse(400, cors, {
      error: "unwritable_field",
      code: "FIELD_NOT_WRITABLE",
      fields: rejected,
    });
  }

  // 4) §2.3 INVARIANT 2. If this PATCH moves the rep, the dealer moves with it, in
  //    this same update. Tenant scope only by construction: a sales role cannot reach
  //    Sales_Rep__c at all (it is in SALES_PROTECTED_FIELDS and was refused above).
  //
  //    The derived value WINS over anything the body said about Dealer__c. A1 is that
  //    the dealer is derived from the rep and is never an independent input; honouring
  //    both would let one PATCH set a rep from one dealer and a dealer from another,
  //    which is the disagreement invariant 5 exists to make impossible.
  const repKey = Object.keys(clean).find((k) => k.toLowerCase() === "sales_rep__c");
  if (repKey) {
    const derived = await dealerForNewRep({
      repValue: clean[repKey],
      tenantId,
      cors,
    });
    if (!derived.ok) return derived.response;

    const dealerKey =
      Object.keys(clean).find((k) => k.toLowerCase() === "dealer__c") ?? "Dealer__c";
    if (
      dealerKey in clean &&
      (clean[dealerKey] ?? null) !== derived.dealerId
    ) {
      console.warn(
        JSON.stringify({
          accessNote: "DEALER_DERIVED_OVERRIDE",
          message:
            "Dealer__c in the request body was replaced by the value derived from " +
            "Sales_Rep__c (A1: the dealer is never an independent input).",
          object: objectKey,
          recordId: recordId,
          supplied: clean[dealerKey] ?? null,
          derived: derived.dealerId,
        })
      );
    }
    clean[dealerKey] = derived.dealerId;
  }

  // 4a) D-081: a job's Bill To. The type and the paying customer are checked together
  //     against what the job holds now, and Bill_To_Name__c is DERIVED — same shape as
  //     the dealer-follows-the-rep rule above: the derived value is never an input.
  if (objectKey === "job") {
    const zoneRefused = jobTaxZoneRefusal(clean);
    if (zoneRefused) return jsonResponse(zoneRefused.status, cors, zoneRefused.body);
    const billTo = await deriveJobBillTo({ entry, clean, recordId, tenantId });
    if (!billTo.ok) return jsonResponse(billTo.status, cors, { error: billTo.code.toLowerCase(), code: billTo.code, field: "Bill_To_Customer__c", message: billTo.message });
  }
  if (objectKey === "servicecall") {
    const refused = callScheduleRefusal(clean);
    if (refused) return jsonResponse(refused.status, cors, refused.body);
  }
  if (objectKey === "serviceline") {
    const refused = coveredByPoRefusal(clean);
    if (refused) return jsonResponse(refused.status, cors, refused.body);
  }

  // 4a') D-081 amendment 3 (2026-10-22): a report date set on a job that is still before
  //      Ready to Bill moves it there, in THIS update (lib/job-status.js). Never backwards;
  //      clearing a date does nothing.
  let reportDateMove = null;
  if (objectKey === "job" && REPORT_DATE_FIELDS.some((f) => keyOf(clean, f))) {
    const rows = await sfQuery(
      `SELECT Id, Status__c, Estimate__c, ${REPORT_DATE_FIELDS.join(", ")} FROM ${entry.sfObject} ` +
        `WHERE Id = '${soqlEscapeString(recordId)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
    );
    const job = rows?.[0] ?? null;
    const move = readyToBillFromReportDates(job, clean);
    if (move) {
      reportDateMove = { from: job.Status__c ?? null, to: move.to, dates: move.fields, estimateSfId: job.Estimate__c ?? null };
      clean.Status__c = move.to;
      clean.Status_Changed_At__c = new Date().toISOString();
    }
  }

  // 4b) Service objects: capture the values about to change, for the activity row.
  const before = await readBeforeForActivity(objectKey, entry, recordId, tenantId, Object.keys(clean));
  // 4b') A job's status that really changes stamps Status_Changed_At__c in the same write
  //      (2026-12-18): compared with the value read just above, so saving the same status again
  //      stamps nothing; a failed pre-read (null) stamps nothing rather than guess. The report-date
  //      move above stamps its own. The stamp stays out of the activity row's diff.
  let statusStamped = false;
  const statusKey = objectKey === "job" && !reportDateMove ? keyOf(clean, "Status__c") : null;
  if (statusKey && !keyOf(clean, "Status_Changed_At__c") && hasField(describe, "Status_Changed_At__c")) {
    if (!before) console.warn(JSON.stringify({ statusStamp: "skipped", reason: "pre-read failed", recordId }));
    else if ((before.Status__c ?? null) !== (clean[statusKey] === "" ? null : clean[statusKey] ?? null)) {
      clean.Status_Changed_At__c = new Date().toISOString();
      statusStamped = true;
    }
  }
  // 4c) A customer edit: what it was, for the intake alerts (2026-10-02), the feed's intake /
  //     assignment lines and the follow-up flag (2026-10-22).
  const customerPre = objectKey === "customer" ? customerBeforeFields(clean) : { needed: false, fields: [] };
  const customerBefore = customerPre.needed ? await readCustomerForAlerts(entry, recordId, tenantId, customerPre.fields) : null;
  // A new follow-up date ticks Follow-up needed in the same write (lib/follow-up.js) — only
  // when the org has the flag (describe), and never set false here.
  if (objectKey === "customer" && hasField(describe, "Follow_Up_Needed__c")) applyFollowUpFlag(customerBefore, clean);

  // 5) PATCH to Salesforce (success is 204 No Content).
  const resp = await sfWrite(
    "PATCH",
    `/services/data/${SF_API_VERSION}/sobjects/${entry.sfObject}/${encodeURIComponent(
      recordId
    )}`,
    clean
  );
  if (!resp.ok) return await sfErrorResponse(resp, cors);

  // 6) The cache row: the values just written + is_stale still true (2026-12-18,
  //    lib/cache-write-through.js — job / estimate / servicecall / customer; every other
  //    object just the flag). Best-effort: a cache failure must NEVER fail the write;
  //    refused values fall back to the flag alone. Tenant-scoped; a missing row is a no-op.
  await writeThroughCache({ getSupabaseClient, table: entry.cacheTable, objectKey, recordId, tenantId, fields: clean });

  // 6b) The intake alerts, after the write (best-effort; never fails the save).
  if (customerBefore) await customerIntakeAlertsAfterUpdate({ before: customerBefore, clean, recordId, tenantId, identity });
  // 6c) The feed's own lines (D-084): one "Intake updated …" for the answers this write
  //     changed, one "Assigned to …" for a new assignee. Best-effort, after the write. A
  //     failed pre-read (null) means we cannot tell what changed — say nothing rather than guess.
  if (customerBefore) {
    await commentOnCustomerWrite({
      getSupabaseClient,
      loadUserName: (id) => loadUserNameFor(tenantId, id),
      tenantId,
      customerId: recordId,
      before: customerBefore,
      written: clean,
      actor: { ...activityActor(identity), profileId: identity?.authUserId ?? null },
    });
  }

  // 7) Activity tracker (service objects only). Best-effort, after the write.
  if (SERVICE_ACTIVITY_KEYS[objectKey]) {
    const refs = activityRefs(objectKey, before, recordId);
    // The report-date status move is its own row (via: report_date), not part of the edit's diff.
    const diffed = reportDateMove
      ? Object.fromEntries(Object.entries(clean).filter(([k]) => !["Status__c", "Status_Changed_At__c"].includes(k)))
      : statusStamped ? Object.fromEntries(Object.entries(clean).filter(([k]) => k !== "Status_Changed_At__c")) : clean;
    if (reportDateMove) {
      await recordActivity(getSupabaseClient, {
        tenantId,
        tenantSlug: identity?.tenantSlug ?? null,
        event: ACTIVITY_EVENTS.JOB_UPDATED,
        recordType: "job",
        recordSfId: recordId,
        jobSfId: recordId,
        estimateSfId: reportDateMove.estimateSfId,
        actor: activityActor(identity),
        details: { via: "report_date", dates: reportDateMove.dates, fields: { Status__c: { from: reportDateMove.from, to: reportDateMove.to } } },
      });
    }
    await recordActivity(getSupabaseClient, {
      tenantId,
      tenantSlug: identity?.tenantSlug ?? null,
      event: refs.event,
      recordType: refs.recordType,
      recordSfId: recordId,
      jobSfId: refs.jobSfId,
      estimateSfId: refs.estimateSfId,
      actor: activityActor(identity),
      details: { via: "sf-update", name: before?.Name ?? null, fields: diffFields(before || {}, diffed) },
    });
  }

  return jsonResponse(200, cors, {
    success: true,
    id: recordId,
    source: "salesforce",
    ...(reportDateMove ? { jobStatusChanged: reportDateMove.to } : {}),
  });
}

// --- CREATE (POST /sf/{object}) --------------------------------------------
async function handleCreate({ entry, tenantId, fields, describe, cors, objectKey, access, identity }) {
  // FIELD AUTHORIZATION for a sales role, as on update. Note the ownership fields are
  // in SALES_PROTECTED_FIELDS, so a body naming Sales_Rep__c or Dealer__c on create is
  // REJECTED rather than silently overwritten by the stamp below — the caller learns
  // their input was refused instead of believing it was honoured.
  const forbidden = forbiddenFields(objectKey, access, fields);
  if (forbidden) {
    console.warn(
      JSON.stringify({
        accessDenial: "FIELD_FORBIDDEN",
        user: identity?.user?.id ?? null,
        level: access?.level ?? null,
        scope: access?.scope ?? null,
        object: objectKey,
        create: true,
        fields: forbidden,
      })
    );
    return jsonResponse(403, cors, {
      error: "forbidden_field",
      code: DENY.FIELD_FORBIDDEN,
      fields: forbidden,
    });
  }

  // Validate against describe (createable) + blocklist. Client__c in the body is
  // blocklisted and rejected here — it is NEVER accepted from input.
  const { rejected, clean } = validateWritableFields(describe, fields, "create");
  if (rejected.length > 0) {
    return jsonResponse(400, cors, {
      error: "unwritable_field",
      code: "FIELD_NOT_WRITABLE",
      fields: rejected,
    });
  }

  // FORCE tenant server-side: stamp Client__c = the caller's resolved tenantId,
  // regardless of input. This is the ONLY place Client__c is set, and its value
  // comes solely from the verified token — so a new record cannot be created in
  // another tenant. (Client__c can never arrive via the body; the blocklist
  // rejects it above, so this assignment is authoritative and un-overridable.)
  const payload = { ...clean, Client__c: tenantId };

  if (objectKey === "serviceline") {
    const refused = coveredByPoRefusal(payload);
    if (refused) return jsonResponse(refused.status, cors, refused.body);
  }

  // D-081: a job created through the generic route obeys the same Bill To rule as the
  // estimate Lambda's New Job (the portal does not create jobs here today; this keeps it so).
  if (objectKey === "job") {
    const zoneRefused = jobTaxZoneRefusal(payload);
    if (zoneRefused) return jsonResponse(zoneRefused.status, cors, zoneRefused.body);
    const billTo = await deriveJobBillTo({ entry, clean: payload, recordId: null, tenantId });
    if (!billTo.ok) return jsonResponse(billTo.status, cors, { error: billTo.code.toLowerCase(), code: billTo.code, field: "Bill_To_Customer__c", message: billTo.message });
    for (const k of Object.keys(payload)) if (payload[k] === null) delete payload[k];
  }

  // Customer_Type__c default (2026-09-19): a customer made from the Sales module's New
  // Customer popup is a Solar customer unless the body says otherwise. The Service module's
  // popups never come through here (the estimate Lambda creates theirs and tags Service).
  // Guarded by the describe so an org without the field is untouched.
  if (objectKey === "customer" && !Object.keys(payload).some((k) => k.toLowerCase() === "customer_type__c")) {
    const typeDef = (describe.fields || []).find((f) => f.name === "Customer_Type__c" && f.createable === true);
    const solar = typeDef?.picklistValues?.find((v) => v.active !== false && String(v.value).toLowerCase() === "solar");
    if (typeDef && solar) payload.Customer_Type__c = solar.value;
  }

  // §2.3 invariant 1: OWNERSHIP IS STAMPED SERVER-SIDE for a sales role, from the
  // AccessContext, exactly as Client__c is. The body cannot reach these — they are in
  // SALES_PROTECTED_FIELDS and were rejected above — so this assignment is the only
  // writer and cannot be overridden.
  //
  // `Dealer__c` is stamped from the caller's own dealer rather than derived from the
  // rep, which is the same value by construction here: the rep IS the caller. A1's
  // "derive the dealer from the rep" matters on REASSIGNMENT (invariant 2), which is
  // tenant-scope only and is not this path.
  //
  // Staff keep setting Sales_Rep__c from the body, which is how a coordinator creates a
  // customer on a rep's behalf — and the dealer is derived from it just below.
  if (access && access.scope !== "tenant") {
    payload.Sales_Rep__c = access.userId;
    payload.Dealer__c = access.dealerId;
  } else {
    // §2.3 invariant 1, THE TENANT-SCOPE HALF (added 2026-09-16, approved by Tim).
    //
    // ---------------------------------------------------------------------------
    // WHY THIS WAS MISSING, AND WHAT IT COST
    // ---------------------------------------------------------------------------
    // Invariant 2 re-derives the dealer on a PATCH that moves the rep, and its comment
    // calls that "the half that is easy to forget". It was the wrong half. CREATE has
    // the same hole and nobody wrote it down: the block above stamps ownership only for
    // a SALES role, on the reasoning that the rep IS the caller there. Harmon staff
    // create at TENANT scope and pass `Sales_Rep__c` in the body — including the
    // portal's Create Project button, whose field map copies the rep and not the dealer
    // (harmon-crm src/config/customer-to-solar-map.ts). So the record landed with a rep
    // and a NULL dealer, and A1 ("the deal's dealer comes from its rep, and from nothing
    // else") was violated on the create path exactly the way invariant 2 prevents it on
    // the update path.
    //
    // The failure is silent from every seat that could report it: the record looks fine,
    // the rep sees it (own scope matches Sales_Rep__c), and only the rep's own dealer
    // manager notices a deal missing from their book. Measured 2026-09-15: 8 Customers
    // and 6 Solar, every one created AFTER the 2026-08-27 backfill, newest the previous
    // day. It grew with use, because it is a write path and not a migration artifact.
    //
    // ---------------------------------------------------------------------------
    // THE THREE CONDITIONS, EACH LOAD-BEARING
    // ---------------------------------------------------------------------------
    // 1. ONLY WHEN THE BODY CARRIES A REP. No rep means A1 says nothing, and §2.3
    //    invariant 6 says a rep-less deal's dealer is set once and left alone — which is
    //    how Aurora dealer-originated deals (D-049) arrive: a dealer and no rep at all.
    //    Deriving unconditionally would CLEAR those, turning a fix into a data loss.
    // 2. ONLY WHEN THE OBJECT HAS A CREATEABLE `Dealer__c`. handleCreate serves every
    //    object; writing a field an object does not have makes Salesforce reject the
    //    whole create, so a customer-shaped fix would break PO creation.
    // 3. THE DERIVED VALUE WINS over a `Dealer__c` in the same body, and the override is
    //    logged — identical to the PATCH path. Honouring both would let one request name
    //    a rep from one dealer and a dealer from another, which is precisely the
    //    disagreement invariant 5 exists to make impossible.
    //
    // Null is a valid answer and is written explicitly: a rep with no dealer yields a
    // null dealer, not an absent key, so the record cannot inherit a stale value.
    const repKey = Object.keys(payload).find((k) => k.toLowerCase() === "sales_rep__c");
    const dealerDef = (describe.fields || []).find(
      (f) => f.name.toLowerCase() === "dealer__c" && f.createable === true
    );
    const repBlank = !repKey || payload[repKey] === null || String(payload[repKey]).trim() === "";
    const customerKey = Object.keys(payload).find((k) => k.toLowerCase() === "sundial_customer__c");

    // §2.3 INVARIANT 6 ACROSS CREATE PROJECT (D-085 am. 1, 2026-10-22). A Solar record
    // created from a Customer with NO rep in the body takes the CUSTOMER's dealer. Without
    // this a rep-less dealer deal (an Aurora dealer origination, D-049) lost its dealer at
    // Create Project — the portal's map copies the rep (blank) and not the dealer — and
    // from 2026-09-04 a Solar record with no dealer has no commercial terms: the budget
    // refuses DEALER_MISSING and no commission PO can be raised. One record was in that
    // state on 2026-10-22.
    //
    // A blank rep in the body counts as no rep: that is the shape the Create Project map
    // sends for a rep-less customer, and deriving "null dealer from null rep" below would
    // erase the very dealer this exists to keep. The Customer's dealer WINS over a
    // Dealer__c in the body (same rule as the rep path: the dealer is never an independent
    // input when there is a source for it), logged when they differ. A Customer with NO
    // dealer changes nothing — the body is left exactly as it was, so this can only add a
    // dealer, never clear one. The read is TENANT-SCOPED; a Customer outside the caller's
    // tenant yields nothing, and the body is again left as it was.
    if (objectKey === "solar" && repBlank && customerKey && payload[customerKey] && dealerDef) {
      const custRows = await sfQuery(
        `SELECT Id, Dealer__c FROM Sundial_Customer__c ` +
          `WHERE Id = '${soqlEscapeString(String(payload[customerKey]).trim())}' ` +
          `AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
      );
      const fromCustomer = custRows?.[0]?.Dealer__c ?? null;
      if (fromCustomer) {
        const dealerKey =
          Object.keys(payload).find((k) => k.toLowerCase() === "dealer__c") ?? dealerDef.name;
        const supplied = dealerKey in payload ? payload[dealerKey] ?? null : undefined;
        console.warn(
          JSON.stringify({
            accessNote: "DEALER_FROM_CUSTOMER",
            message:
              "Dealer__c on the new Solar record was taken from its Customer (no Sales_Rep__c " +
              "in the body; §2.3 invariant 6 across Create Project).",
            object: objectKey,
            create: true,
            customer: custRows[0].Id,
            supplied: supplied ?? null,
            derived: fromCustomer,
            overridden: supplied !== undefined && supplied !== fromCustomer,
          })
        );
        payload[dealerKey] = fromCustomer;
      }
    } else if (repKey && dealerDef) {
      const derived = await dealerForNewRep({
        repValue: payload[repKey],
        tenantId,
        cors,
      });
      if (!derived.ok) return derived.response;

      const dealerKey =
        Object.keys(payload).find((k) => k.toLowerCase() === "dealer__c") ?? dealerDef.name;
      if (dealerKey in payload && (payload[dealerKey] ?? null) !== derived.dealerId) {
        console.warn(
          JSON.stringify({
            accessNote: "DEALER_DERIVED_OVERRIDE",
            message:
              "Dealer__c in the create body was replaced by the value derived from " +
              "Sales_Rep__c (A1: the dealer is never an independent input).",
            object: objectKey,
            create: true,
            supplied: payload[dealerKey] ?? null,
            derived: derived.dealerId,
          })
        );
      }
      payload[dealerKey] = derived.dealerId;
    }
  }

  // A follow-up date on a new customer ticks Follow-up needed too (2026-10-22, lib/follow-up.js).
  if (objectKey === "customer" && hasField(describe, "Follow_Up_Needed__c")) applyFollowUpFlag(null, payload);

  const resp = await sfWrite(
    "POST",
    `/services/data/${SF_API_VERSION}/sobjects/${entry.sfObject}`,
    payload
  );
  if (!resp.ok) return await sfErrorResponse(resp, cors);

  // Success is 201 with { id, success, errors }.
  let created = null;
  try {
    created = await resp.json();
  } catch {
    /* fall through with null id */
  }
  const newId = created?.id ?? null;

  // A Service customer made through this generic route with nobody assigned (2026-10-02): the
  // Service managers hear it, exactly as from the Service popups.
  if (newId && objectKey === "customer" && isServiceCustomer(payload) && !pick(payload, "Assigned_To__c")) {
    const actor = activityActor(identity);
    await alertUnassignedCustomer({ notifier: notifier(), sfQuery, tenantId, customer: { ...payload, Id: newId, Assigned_To__c: null }, reason: "created", actorUserSfId: actor.id });
  }
  // The feed's own lines on a new customer created here with intake answers / an assignee (D-084).
  if (newId && objectKey === "customer") {
    await commentOnCustomerWrite({
      getSupabaseClient,
      loadUserName: (id) => loadUserNameFor(tenantId, id),
      tenantId,
      customerId: newId,
      before: {},
      written: payload,
      actor: { ...activityActor(identity), profileId: identity?.authUserId ?? null },
    });
  }

  // Activity tracker (service objects only). Best-effort, after the write.
  if (newId && SERVICE_ACTIVITY_KEYS[objectKey]) {
    const refs = activityRefs(objectKey, payload, newId);
    await recordActivity(getSupabaseClient, {
      tenantId,
      tenantSlug: identity?.tenantSlug ?? null,
      event: ACTIVITY_EVENTS.RECORD_CREATED,
      recordType: refs.recordType,
      recordSfId: newId,
      jobSfId: refs.jobSfId,
      estimateSfId: refs.estimateSfId,
      actor: activityActor(identity),
      details: { via: "sf-update", fields: Object.keys(payload).filter((k) => k !== "Client__c") },
    });
  }

  // KNOWN LIMITATION (intentional, not solved here): there is no cache row to
  // invalidate for a brand-new record. Because list reads are cache-first and may
  // serve a stale tenant list, this record might not appear in a list until that
  // tenant's list cache is refreshed / marked stale. Accepted for now.

  return jsonResponse(201, cors, {
    success: true,
    id: newId,
    source: "salesforce",
  });
}

// --- handler ---------------------------------------------------------------
export const handler = async (event) => {
  const method =
    event?.requestContext?.http?.method || event?.httpMethod || "";
  const headers = normalizeHeaders(event?.headers);
  const cors = corsHeaders(headers["origin"]);

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: cors, body: "" };
  }

  // DELETE is intentionally NOT implemented in this build (see D-036 scope).
  if (method === "DELETE") {
    return jsonResponse(501, cors, {
      error: "not_implemented",
      code: "DELETE_NOT_IMPLEMENTED",
      message: "Delete is not implemented by sundial-sf-update in this build.",
    });
  }

  if (method !== "POST" && method !== "PATCH") {
    return jsonResponse(405, cors, {
      error: "method_not_allowed",
      code: "METHOD_NOT_ALLOWED",
    });
  }

  try {
    const { objectKey, id } = extractRoute(event);

    // Allowlist gate — caller can never reach an object outside this map.
    // A PO key passes only to reach its own refusal, after sign-in and the module gate.
    const entry = objectKey ? OBJECT_ALLOWLIST[objectKey] : null;
    const poRefused = poWriteRefusal(objectKey);
    if (!entry && !poRefused) {
      return jsonResponse(400, cors, {
        error: "unsupported_object",
        code: "OBJECT_NOT_ALLOWED",
      });
    }

    // Auth on every write. Tenant is derived ONLY from the verified token.
    let identity;
    try {
      identity = await resolveIdentity(headers["authorization"]);
    } catch (err) {
      const mapped = mapIdentityError(err?.code);
      if (mapped) return jsonResponse(mapped.status, cors, mapped.body);
      throw err; // unexpected -> 500 below
    }

    const tenantId = identity.tenantId;
    // Without a resolved tenant we cannot scope safely — refuse the write.
    if (!tenantId) {
      return jsonResponse(403, cors, { error: "no_tenant", code: "NO_TENANT" });
    }

    // Body must be present and well-formed for both POST and PATCH.
    const body = parseBody(event);
    if (!body.ok) {
      return jsonResponse(400, cors, {
        error: "invalid_body",
        code: "INVALID_BODY",
        message:
          'Expected JSON { "fields": { "Api_Name__c": value, ... } } with at least one field.',
      });
    }

    // ACCESS MODEL (D-064 §3.4). Null unless ACCESS_MODEL_MODE=enforce, and every gate
    // treats null as "not enforcing" — so this Lambda's behaviour is bound to the same
    // switch as sf-query's, and rolls back the same way.
    const enforcing = resolveMode() === MODES.ENFORCE;
    const access = enforcing ? identity.access : null;

    const gated = accessGate({
      objectKey,
      access,
      cors,
      isCreate: method === "POST",
    });
    if (gated) return gated;
    if (poRefused) return jsonResponse(poRefused.status, cors, poRefused.body);

    // COST (2026-10-16, lib/cost-gate.js): Labor_Cost__c / Material_Cost__c on an item and
    // Unit_Labor_Cost__c / Unit_Material_Cost__c on a line, from someone without
    // service.costing.write — blank = not sent (dropped, the stored cost untouched), a
    // value = 403 COSTING_FORBIDDEN. Always on, whatever ACCESS_MODEL_MODE says: it is a
    // level gate like payroll, decided on the caller's real access.
    const costGate = costWriteGate(objectKey, body.fields, canAction(COSTING_WRITE, identity.access ?? null));
    if (!costGate.ok) {
      return jsonResponse(403, cors, { error: "forbidden", code: costGate.code, message: costGate.message, fields: costGate.fields });
    }
    if (costGate.dropped.length && !Object.keys(costGate.fields).length) {
      // Only blank cost keys arrived: nothing to write, and nothing was refused.
      return jsonResponse(200, cors, { success: true, id: id ?? null, unchanged: true, ignoredFields: costGate.dropped });
    }
    body.fields = costGate.fields;

    // Describe is the authority for field-write safety (cached per object).
    const describe = await getRawDescribe(entry.sfObject);

    if (method === "PATCH") {
      return await handleUpdate({
        entry,
        id,
        tenantId,
        fields: body.fields,
        describe,
        cors,
        objectKey,
        access,
        identity,
      });
    }
    // POST
    return await handleCreate({
      entry,
      tenantId,
      fields: body.fields,
      describe,
      cors,
      objectKey,
      access,
      identity,
    });
  } catch (err) {
    console.error("sf-update unexpected error:", err?.message || String(err));
    return jsonResponse(500, cors, { error: "server_error" });
  }
};
