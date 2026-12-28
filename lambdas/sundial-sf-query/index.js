// sundial-sf-query — cache-first, tenant-isolated read Lambda.
//
// Handles:
//   GET /sf/{object}                        -> LIST read (tenant-scoped)
//   GET /sf/{object}/{id}                   -> SINGLE-RECORD read (tenant-scoped);
//                                              ?full=true bypasses the cache and
//                                              returns ALL queryable fields live
//                                              from Salesforce (detail view)
//   GET /sf/meta/{object}/picklist/{field}  -> PICKLIST metadata read (org-wide)
//
// ROW ACCESS (D-064): what a caller may see is decided by lib/access.js from the
// verified identity — the module gate, the row filter, and the §3.5 users union.
// Applied when ACCESS_MODEL_MODE=enforce, FIRST, with every caller filter (?q=,
// ?parentId=, ?field/value) ANDed after it. No request input can widen it.
//
// CORE ISOLATION GUARANTEE: the tenant is derived ONLY from the verified token
// (resolveIdentity -> tenantId = Salesforce Client record id). No request input
// (query string, path, body, header) can set or override the tenant. Every cache
// query filters client_sf_id = tenantId; every Salesforce record query filters
// Client__c = '<escaped tenantId>'.
//
// The picklist metadata route is the ONE deliberate exception to tenant scoping:
// a field's picklist definition is org-wide (part of the Salesforce describe),
// identical for every tenant, and carries no record data. It still requires a
// valid token; it simply has no Client__c filter to apply. See handlePicklistRead.
//
// Value-safety: never logs or returns tokens, secrets, or key material.
//
// See docs/api-endpoints.md (GET /sf/{object}, GET /sf/{object}/{id},
// GET /sf/meta/{object}/picklist/{field}).

import {
  sfQuery,
  soqlEscapeString,
} from "../../lib/salesforce.js";
// Shared with sundial-dealer (2026-10-23): the describe, the picklist decoder, the cache
// read helpers and the role-projected full read. One copy each.
import { getRawDescribe, getQueryableFields, decodeValidForIndices, buildPicklistEntry, EXCLUDED_FIELD_TYPES } from "../../lib/sf-describe.js";
import {
  sanitizeSearchTerm,
  phonePattern,
  searchWords,
  searchOrExpr,
  SEARCH_MAX_WORDS,
  applyEnforceToQuery,
  fetchCacheRange,
  POSTGREST_PAGE_SIZE,
  LIST_CONTROL_COLUMNS,
  buildListSelect,
  projectListRow,
  getCacheColumns,
  SEARCH_FIELDS,
} from "../../lib/cache-read.js";
import { readFullRecord } from "../../lib/full-read.js";
// Tests and other callers import these from here; they predate the move.
export { phonePattern, searchWords, searchOrExpr, SEARCH_MAX_WORDS, SEARCH_FIELDS, EXCLUDED_FIELD_TYPES };
import { resolveIdentity } from "../../lib/identity.js";
import { getSupabaseClient } from "../../lib/supabase.js";
import { newRequestStore, runWithRequest, inflightSnapshot, isUpstreamTimeout } from "../../lib/upstream.js";
// ACCESS MODEL SHADOW (D-064 Phase 2). Off by default: with ACCESS_MODEL_MODE unset,
// createShadow() returns a no-op whose methods do nothing, so every call site below is
// inert and this file behaves exactly as it did before Phase 2. See shadow.js for why it
// can never change a response and never throw.
import { createShadow, resolveMode, MODES } from "./shadow.js";
// READ-TIME FRESHNESS (D-079): the cache is authoritative while sundial-cache-sync is
// healthy for the object; otherwise the old 10-minute per-row TTL. See freshness.js.
import { resolveFreshness, isRowFresh, logFreshness } from "./freshness.js";
// f[] / not[] / sort on the list, and the pipeline's narrowing (D-080). See caller-filters.js
// for the two traps it guards: repeated keys (multiValueQueryStringParameters) and NULLs.
import {
  readMulti,
  parseCallerFilters,
  parseSort,
  applyCallerFiltersToQuery,
  callerFiltersToSoql,
  singleFilterLiteral,
  filtersToNarrow,
  PIPELINE_NARROW_COLUMNS,
  SOLAR_PIPELINE_NARROW_COLUMNS,
} from "./caller-filters.js";
// ACCESS MODEL ENFORCEMENT (D-064 Phase 3, §7.3). Under ACCESS_MODEL_MODE=enforce these
// decide what is SERVED. Under off/shadow they are not consulted by any serving line.
import {
  rowFilter,
  userFilter,
  rowVisible,
  canReadObject,
  canAction,
  OBJECT_ACCESS,
  DENY,
  TENANT_ACCESS_LEVELS,
} from "../../lib/access.js";
import { COST_FIELDS, COSTING_READ, COSTING_FORBIDDEN, isCostKey, stripCost } from "../../lib/cost-gate.js";
import { buildIdChunkQueries } from "../../lib/soql-budget.js";
// FIELD MANIFEST (D-064 Phase 4, §4.3/§4.4). Imported at module scope on purpose: the
// loader validates every manifest at import and THROWS, so a broken or missing manifest
// fails this Lambda at cold start rather than serving unfiltered data at request time.
import {
  fieldsFor,
  projectRow,
  listColumnsFor,
} from "../../lib/field-manifest/index.js";

// --- Object allowlist (the security spine) ---------------------------------
// The {object} path param is one of these short keys. Anything else => 400.
// A caller can never reach a Salesforce object / cache table outside this map.
const OBJECT_ALLOWLIST = {
  solar: { sfObject: "Sundial_Solar__c", cacheTable: "sundial_solar_cache" },
  customer: {
    sfObject: "Sundial_Customer__c",
    cacheTable: "sundial_customer_cache",
  },
  roofing: { sfObject: "Sundial_Roofing__c", cacheTable: "sundial_roofing_cache" },
  po: { sfObject: "Sundial_PO__c", cacheTable: "sundial_po_cache" },
  // D-099. Sundial_PO_Credit__c is not here: it has no Client__c, so it cannot be read by tenant.
  po_line: { sfObject: "Sundial_PO_Line__c", cacheTable: "sundial_po_line_cache" },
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
  // Service Club (D-073): the plan catalog (tenant-level, no parent) and memberships
  // (a customer's). Same inert-until-deployed behaviour as the D-072 objects.
  serviceplan: {
    sfObject: "Sundial_Service_Plan__c",
    cacheTable: "sundial_service_plan_cache",
  },
  membership: {
    sfObject: "Sundial_Membership__c",
    cacheTable: "sundial_membership_cache",
  },
};

// A Salesforce Id is 15 or 18 case-sensitive alphanumerics. Used to shape-check
// caller-supplied record ids (?parentId=) before they reach SOQL or PostgREST:
// anything else is a malformed request, not a zero-result query, so it is
// rejected rather than turned into a filter around garbage. The per-path
// escapers still run — this refuses absurd input outright.
const SF_ID_RE = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

// Ordered source fields that populate each object's `created_date` cache column —
// the list-ordering key (newest first). FIRST non-empty value wins (a COALESCE):
// Solar prefers Contract_Date__c, falling back to CreatedDate; others use the
// standard CreatedDate. Mirrors sundial-cache-sync. Only used when the cache table
// has a `created_date` column.
export const CREATED_DATE_SOURCE = {
  solar: ["Sunbase_Created_Date__c", "Contract_Date__c", "CreatedDate"],
  // CUSTOMER list/board orders by MOST-RECENTLY-UPDATED (Harmon's daily working
  // set at the top). Sunbase_Last_Updated__c is the migrated Sunbase mod-date;
  // falls back to the created date, then CreatedDate, for the ~266 rows without one.
  customer: ["Sunbase_Last_Updated__c", "Sunbase_Created_Date__c", "CreatedDate"],
  roofing: ["CreatedDate"],
  po: ["CreatedDate"],
  po_line: ["CreatedDate"],
  user: ["CreatedDate"],
  estimate: ["CreatedDate"],
  job: ["CreatedDate"],
  servicecall: ["CreatedDate"],
  pricebookitem: ["CreatedDate"],
  serviceline: ["CreatedDate"],
  serviceinvoice: ["CreatedDate"],
  servicepayment: ["CreatedDate"],
  serviceplan: ["CreatedDate"],
  membership: ["CreatedDate"],
};
const DEFAULT_CREATED_DATE_SOURCE = ["CreatedDate"];

// ===========================================================================
// THE TEMP SALES-REP HARD-RESTRICT IS GONE (D-064 §7.4, 2026-08-28).
//
// What stood here from 2026-08-03 until tonight: a caller whose Hierarchy_Level__c
// was the literal string "Sales Rep" had customer/solar reads filtered to the
// hardcoded NAME "Dennis Alessandro". It is worth recording what that cost, because
// the replacement is not merely tidier -- it fixes three defects that were baked in:
//
//   1. IT KEYED ON A NAME, NOT ON THE CALLER. Any user with that hierarchy value was
//      served DENNIS'S book rather than their own, and 404'd on their own records.
//      Measured on the ZZ fixtures tonight: four reps, every one of them.
//   2. ITS DEFAULT WAS OPEN. Any hierarchy value it did not recognize -- Technician,
//      blank, anything -- got NO restriction and saw all 31,653 customers.
//   3. IT BYPASSED THE CACHE, because the field it filtered on was not cached. That
//      forced live SOQL, and SOQL's OFFSET cap of 2000 made ~1,500 of Dennis's 3,536
//      customers unreachable on deep pages. Safe, but incomplete.
//
// All three are answered by an id equality on an indexed cache column, decided in
// lib/access.js. Dennis's 3,536 customers are now ONE cache request.
//
// ⚠️ Do not reintroduce a caller-identity special case here. If a role needs
// different row visibility, it belongs in SCOPE_BY_ACCESS_LEVEL and OBJECT_ACCESS,
// where it is one table, unit-tested, and shared by every Lambda -- which is the
// whole point of D-064.

// --- ACCESS MODEL ENFORCEMENT (D-064 §3.1, §3.2, §7.3) ----------------------
//
// `enforce` is null unless ACCESS_MODEL_MODE=enforce. When it is null NOTHING below
// changes a query, which is what keeps off/shadow byte-identical.
//
// When it is set it is the resolved filter for THIS object and THIS caller:
//   { deny: true, code }                      -> the module is closed to this scope
//   { deny: false, cache: [{column,value}],   -> AND-ed equalities for the cache query
//     cacheOr: string|null,                   -> the §3.5 union's OR group (`user` only)
//     soql: string }                          -> the same predicate as a SOQL fragment
//
// ⚠️ APPLIED FIRST, EVERY CALLER FILTER AND-ED AFTER IT (§1.3). No request input --
// ?q=, ?parentId=, ?field/value, ?limit -- can widen it, because none of them can reach
// inside a conjunction. That is not a convention here, it is the reason the composition
// is safe to reason about at all.
//
// ⚠️ THE TENANT CLAUSE IS DUPLICATED ON PURPOSE. Every query already filters
// client_sf_id / Client__c from the token, and rowFilter's first clause is the same
// equality. Applying it twice is a no-op to Postgres and to SOQL, and removing either
// copy would make one of them load-bearing. They are both load-bearing.
function resolveEnforceFilter(objectKey, access) {
  // `user` is a union, not an equality (§3.5) -- the object's own shape picks the filter
  // so no call site has to remember which function answers for it.
  return OBJECT_ACCESS[objectKey]?.unionFilter
    ? userFilter(access)
    : rowFilter(objectKey, access);
}

// applyEnforceToQuery (the row filter on a PostgREST builder) lives in lib/cache-read.js
// since 2026-10-23 — the dealer shell applies the same filter with the same function.

// --- Related-records parent filter (?parentId=) -----------------------------
// Powers a record's related lists: GET /sf/solar?parentId=<customerSfId> returns
// only that customer's solar projects. Registry-style so a future child object is
// ONE entry here and needs no other code change.
//
//   sfField     — the Salesforce parent lookup, used by the LIVE SOQL path.
//   cacheColumn — its cache column. Reference fields map as
//                 sfFieldToColumn(): name minus __c, lowercased, + "_sf_id"
//                 (Sundial_Customer__c -> sundial_customer_sf_id).
//
// An object absent from this map REJECTS ?parentId= with 400 rather than ignoring
// it. Silently dropping the filter would answer a related-list request with the
// tenant's ENTIRE table — the caller cannot tell the difference, so a typo would
// read as "this customer owns every project". Fail loudly instead.
//
// `customer` has no entry on purpose: it is the parent, not a child.
const PARENT_FILTER = {
  solar: { sfField: "Sundial_Customer__c", cacheColumn: "sundial_customer_sf_id" },
  roofing: { sfField: "Sundial_Customer__c", cacheColumn: "sundial_customer_sf_id" },
  // Service (D-072): a customer's estimates and jobs; an estimate's lines; a job's
  // calls, invoice, and payments. `pricebookitem` has no entry on purpose - it is a
  // tenant-level catalog with no parent (list it, filter is_active in the caller).
  estimate: { sfField: "Sundial_Customer__c", cacheColumn: "sundial_customer_sf_id" },
  job: { sfField: "Sundial_Customer__c", cacheColumn: "sundial_customer_sf_id" },
  servicecall: { sfField: "Sundial_Service_Job__c", cacheColumn: "sundial_service_job_sf_id" },
  serviceline: { sfField: "Estimate__c", cacheColumn: "estimate_sf_id" },
  po: { sfField: "Service_Job__c", cacheColumn: "service_job_sf_id" }, // D-099: a work order's POs
  po_line: { sfField: "Sundial_PO__c", cacheColumn: "sundial_po_sf_id" },
  serviceinvoice: { sfField: "Service_Job__c", cacheColumn: "service_job_sf_id" },
  servicepayment: { sfField: "Service_Job__c", cacheColumn: "service_job_sf_id" },
  membership: { sfField: "Sundial_Customer__c", cacheColumn: "sundial_customer_sf_id" }, // D-073
};

// ?parentId= is shape-validated with the existing SF_ID_RE (defined above for the
// single-record route): 15 or 18 chars of [A-Za-z0-9]. Validating the shape means
// the value is provably free of quote/metacharacters before it reaches SOQL or
// PostgREST — the escapers still run, this just refuses absurd input outright.

// --- Server-side search (?q=) ----------------------------------------------
// Case-insensitive substring across an object's name columns, tenant-scoped,
// capped at SEARCH_CAP results (the response still carries the FULL match total).
// cache[] = cache columns for the cache-path ILIKE; sf[] = the equivalent
// Salesforce fields for the Sales-Rep live path. Only allowlisted here; anything
// else (po/user) has no name search.
const SEARCH_CAP = 200;
// SEARCH_FIELDS (each object's searchable cache columns / SOQL fields) lives in
// lib/cache-read.js since 2026-10-23 — the dealer shell searches customers by the same
// columns. Re-exported below.

// --- List projection (?fields=list) ----------------------------------------
// The cache columns a LIST SCREEN renders, per object (2026-10-05, D-079 Change 3).
// A Sales load was ~860 bytes/row for a table that shows ~10 columns; ?fields=list
// returns only these. Each list is the UNION of every harmon-crm screen that lists the
// object with ?fields=list (table, board, filters, sort, CSV, client-side helpers) —
// see LIST_PROJECTION_SOURCES in list-projection.test.js for the file evidence. A
// column a screen reads but this list omits renders BLANK, so widen it before a
// screen starts reading a new column.
//
// Applied AFTER the access projection (projectRow), so it can only NARROW. Without
// ?fields=list, or for an object not listed here, the response is unchanged.
//
// NOT LISTED ON PURPOSE: pricebookitem. PriceBookItemModal edits the LIST ROW without
// a refetch and PATCHes every field back, so a narrowed row would null fields on save
// (data loss, not a blank cell). Small table; it keeps the full row.
const LIST_META = ["sf_id", "created_date", "last_synced_at", "is_stale"];
export const LIST_PROJECTION = {
  // SalesPage + CustomersTable/Board + STATUS_EXTRA_COLUMNS (call_attempts), and
  // ServiceCustomersPage (service-customers.ts helpers).
  customer: [
    ...LIST_META,
    "name", "first_name", "last_name", "street", "city", "state", "postal_code", "primary_phone",
    "status", "stage", "customer_type", "requested_project_types", "lead_source", "call_attempts",
    "sales_rep_sf_id", "sales_rep_name",
    "service_stage", "service_request_type", "assigned_to_sf_id", "next_follow_up_date", "last_contact_date", "archived",
    // D-081: customerDisplayName (a company prints its company name) and the Bill To picker.
    "is_company", "company_name",
  ],
  // DashboardPage (sums, Recent sort on last_synced_at) + SolarProjectsPage table/board/filters.
  solar: [
    ...LIST_META,
    "stage", "project_name", "first_name", "last_name", "customer_name_at_creation", "address", "address_at_creation",
    "system_size", "system_size_kw", "contract_amount", "harmon_job_number", "contract_type",
    "authority_having_jurisdiction", "utility_company", "project_manager", "sales_rep_name",
  ],
  // RoofingProjectsPage. first/last name + the two amounts are not cache columns yet
  // (blank on the page before and after); listed so they flow once the columns exist.
  roofing: [
    ...LIST_META,
    "stage", "project_name", "first_name", "last_name", "customer_name_at_creation",
    "contract_presented_amount", "total_proposal_cost",
  ],
  // ServiceJobsPage + reportMarkerFor (report_sent_at, bill_to_type).
  job: [
    ...LIST_META,
    "name", "status", "archived", "customer_name_at_creation", "address_at_creation", "priority",
    "estimate_status", "estimate_total", "bill_to_type", "report_sent_at", "intake_date",
    "bill_to_customer_sf_id", // D-081: who pays, as a record
    "tax_zone_code", "tax_zone_label", // D-083: the "Tax zone needed" flag on the Jobs list
    "bill_to_name", // 2026-10-21: the payer's name on the Jobs list and the board's job cards
  ],
  // ServiceEstimatesPage (incl. the Templates view).
  estimate: [
    ...LIST_META,
    "name", "status", "archived", "is_template", "template_name", "customer_name_at_creation",
    "version", "total", "service_job_sf_id", "last_sent_at", "valid_until",
    "bill_to_type", "bill_to_customer_sf_id", "bill_to_name", // D-081 amendment 2: who pays the estimate
    // 2026-12-08: the Customer/Partner approvals column + filter (approval_method = Online;
    // lib/approval-methods.js), with when it was approved.
    "approval_method", "approved_at",
    // 2026-12-17 (D-072 am. 23): the board's First / Second Follow-Up columns and the
    // "Viewed" mark on a follow-up card.
    "reminder_1_sent_at", "reminder_2_sent_at", "last_viewed_at",
  ],
  // ServiceInvoicesPage (row click needs service_job_sf_id; CSV uses its own route).
  serviceinvoice: [
    ...LIST_META,
    "name", "status", "service_job_sf_id", "issued_at", "due_date", "acumatica_entered_at",
    "bill_to_type", "bill_to_name", "billing_reference", "total", "paid_amount", "balance",
    "bill_to_customer_sf_id", "bill_to_address", // D-081: the payer snapshot at issue
    "invoice_date", // 2026-11-02: the office's invoice date — the Invoices tab lists / sorts by it
  ],
};

/** ?fields=list for an object that has a projection -> its column list, else null. */
export function listProjectionFor(objectKey, qs) {
  if (String(qs?.fields ?? "").toLowerCase() !== "list") return null;
  return LIST_PROJECTION[objectKey] ?? null;
}

/**
 * The PostgREST select for a projected list: the projection's columns that exist in
 * the cache, plus the control columns the freshness partition reads. Narrowing the
 * SELECT (not just the response) keeps the unread columns in the database.
 */
export function buildProjectedSelect(columns, columnSet) {
  if (!columnSet || columnSet.size === 0) return "*";
  const cols = new Set();
  for (const c of [...columns, ...LIST_CONTROL_COLUMNS]) if (columnSet.has(c)) cols.add(c);
  return cols.size > 0 ? [...cols].join(",") : "*";
}

/** Narrow one already access-projected row to the list columns. */
export function applyListProjection(row, columns) {
  if (!columns) return row;
  const out = {};
  for (const c of columns) if (row[c] !== undefined) out[c] = row[c];
  return out;
}

// Search (sanitizeSearchTerm, phonePattern, searchWords, searchOrExpr) lives in
// lib/cache-read.js since 2026-10-23 — shared with sundial-dealer, re-exported below.

// First non-empty source value for a record (the COALESCE), or null.
function resolveCreatedDate(record, sources) {
  for (const name of sources || []) {
    const v = record[name];
    if (v != null && v !== "") return v;
  }
  return null;
}

// List pagination. The client sends ?limit= & ?offset= (both optional). limit is
// the PAGE SIZE (not a cap on the dataset) — real server-side paging returns a
// `total` so the frontend can render a pager / load-more. MAX_LIMIT bounds any
// single page so a caller can't ask for the whole 32k-row table in one request
// (that's what paging is for).
//
// WHY 5000 (G2): the old 500-row cap forced the frontend into 64 sequential round
// trips to sweep the 31.6k-row customer set. Under a paged burst that pushed the
// account past its Lambda concurrency ceiling and requests were throttled into
// 500s (see HARMON_PHASE1_PUNCHLIST.md G2). At 5000/page the same sweep is 7
// requests. 5000 rows of the customer cache is ~4.3 MB of JSON — inside Lambda's
// 6 MB response limit, which is the real ceiling on how far this can be raised.
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5000;

// The LIVE-Salesforce list path (listColdCacheFallback: cold cache, and the TEMP
// Sales-Rep restrict) keeps the ORIGINAL 500 cap. SOQL has its own paging limits
// (OFFSET is hard-capped at 2000) and that path writes every row it returns into
// the cache, so the raised cap is deliberately CACHE-PATH ONLY.
const SF_LIVE_MAX_LIMIT = 500;

// --- Read-time cache freshness ---------------------------------------------
// The rule lives in ./freshness.js (D-079): while the incremental sync is healthy for
// the object, a row is fresh iff is_stale is not true; otherwise the pre-D-079 rule
// (is_stale false AND last_synced_at within CACHE_TTL_MS, default 10 min, now an env
// var). A row that is not fresh is refreshed from Salesforce on read.
// Max record Ids per SOQL IN() when surgically re-fetching stale rows. The real chunk
// is usually smaller: lib/soql-budget.js sizes it from what is left of Salesforce's
// 16,384-byte URI once the SELECT list is in (after R0, solar's SELECT alone is ~14 KB).
const REFETCH_ID_CHUNK_SIZE = 200;
// Some Sundial objects have hundreds of fields (Sundial_Solar__c has ~270) —
// far more than any cache table stores. We do NOT select an arbitrary slice.
// An earlier build capped the SELECT at the first 100 describe-order fields,
// which silently dropped Stage__c (and every other field past that point) from
// the query, so the cache's `stage` column was never written -> null. Instead
// we now SELECT exactly the fields whose mapped cache column EXISTS (plus Id and
// Client__c). See buildCacheSelect. This tracks the cache schema, so nothing the
// cache can store is ever truncated, and it stays small regardless of object width.

// --- CORS (mirrors auth-proxy) ---------------------------------------------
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
    "Access-Control-Allow-Methods": "GET, OPTIONS",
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

// Same identity-error -> HTTP mapping auth-proxy uses.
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
// Returns a discriminated route:
//   { kind: "picklist",  objectKey, field } -> GET /sf/meta/{object}/picklist/{field}
//   { kind: "picklists", objectKey }        -> GET /sf/meta/{object}/picklists (batch)
//   { kind: "users" }                        -> GET /sf/users (tenant users lookup)
//   { kind: "pipeline",  objectKey }        -> GET /sf/{object}/pipeline (counts, D-080)
//   { kind: "single",    objectKey, id }    -> GET /sf/{object}/{id}
//   { kind: "list",      objectKey }        -> GET /sf/{object}
//   { kind: "none" }                         -> unrecognized
//
// The META picklist route is matched FIRST — before any generic /sf/{object}
// handling — so the literal "meta" path segment is never mistaken for an object
// key. (It also isn't in OBJECT_ALLOWLIST, so even a mis-parse can't resolve it
// to a Salesforce object; the first-match ordering here is the primary guard,
// the allowlist is the backstop.)
function extractRoute(event) {
  const pp = event?.pathParameters || {};
  const path = event?.rawPath || event?.path || "";

  // 1) META picklist: /sf/meta/{object}/picklist/{field}
  //    Distinguished by the dedicated {field} path param (API Gateway) or, as a
  //    fallback, by matching the full meta path. Matched before the generic
  //    object routes so "meta" cannot leak in as an objectKey.
  if (pp.field) {
    return { kind: "picklist", objectKey: pp.object || null, field: pp.field };
  }
  const metaMatch = path.match(/\/sf\/meta\/([^/?]+)\/picklist\/([^/?]+)\/?$/);
  if (metaMatch) {
    return {
      kind: "picklist",
      objectKey: decodeURIComponent(metaMatch[1]),
      field: decodeURIComponent(metaMatch[2]),
    };
  }

  // 1b) META batch picklists (plural, NO field): /sf/meta/{object}/picklists
  //     Matched BEFORE the generic /sf/{object} branch so the plural path is
  //     never mistaken for a list read, and so neither the "meta" segment nor the
  //     "picklists" literal is ever treated as an object or a field. The plural
  //     "picklists" cannot collide with the singular "/picklist/{field}" pattern
  //     above: that requires a trailing "/{field}" segment which this path lacks,
  //     and "picklists" is not "picklist/" — so the two meta routes are
  //     unambiguous. (pp.field is absent here, so the singular checks don't fire.)
  const metaAllMatch = path.match(/\/sf\/meta\/([^/?]+)\/picklists\/?$/);
  if (metaAllMatch) {
    return {
      kind: "picklists",
      objectKey: decodeURIComponent(metaAllMatch[1]),
    };
  }

  // 1c) Tenant users lookup: GET /sf/users (literal path). Matched BEFORE the
  //     generic /sf/{object} branch so "users" is never treated as
  //     {object}="users" (which isn't an allowlist key anyway). This is its own
  //     literal path, distinct from the allowlist object key "user" (/sf/user,
  //     which stays a normal list read) — note the trailing "s". The regex
  //     requires the path to END at "users", so /sf/user and /sf/user/{id} do
  //     NOT match it.
  if (/\/sf\/users\/?$/.test(path)) {
    return { kind: "users" };
  }

  // 1c') Global search: GET /sf/search?q= (2026-11-09). A literal path like /sf/users,
  //      matched before the generic branch so "search" is never read as an object key
  //      (it is not one). One request searches every object the header search shows.
  if (/\/sf\/search\/?$/.test(path)) {
    return { kind: "search" };
  }

  // 1d) Pipeline counts: GET /sf/{object}/pipeline (D-080). Its own API Gateway
  //     resource (scripts/wire-sales-pipeline-route.ps1); also recognised when it
  //     arrives through /sf/{object}/{id} with id "pipeline" — a Salesforce id is 15 or
  //     18 alphanumerics, so the literal can never be a record id.
  const pipelineMatch = path.match(/\/sf\/([^/?]+)\/pipeline\/?$/);
  if (pipelineMatch || pp.id === "pipeline") {
    return { kind: "pipeline", objectKey: pp.object || decodeURIComponent(pipelineMatch[1]) };
  }

  // 2) Generic object routes (existing behavior, unchanged).
  if (pp.object) {
    return {
      kind: pp.id ? "single" : "list",
      objectKey: pp.object,
      id: pp.id || null,
    };
  }
  // Fallback: parse the path if pathParameters weren't provided.
  const m = path.match(/\/sf\/([^/?]+)(?:\/([^/?]+))?\/?$/);
  if (m) {
    const objectKey = decodeURIComponent(m[1]);
    const id = m[2] ? decodeURIComponent(m[2]) : null;
    return { kind: id ? "single" : "list", objectKey, id };
  }
  return { kind: "none", objectKey: null, id: null };
}

// The Salesforce describe (getRawDescribe / getQueryableFields, 5-minute TTL) lives in
// lib/sf-describe.js, and getCacheColumns in lib/cache-read.js, since 2026-10-23 —
// shared with sundial-dealer.

// --- SF record -> cache row mapping ----------------------------------------
// Derive a cache column name from a Salesforce field. Reference (lookup) fields
// map to "<name>_sf_id"; others lowercase the API name minus the __c suffix.
// Only columns that actually exist in the cache table are written.
export function sfFieldToColumn(field) {
  let base = field.name.replace(/__c$/i, "").toLowerCase();
  if (field.type === "reference") base += "_sf_id";
  return base;
}

// Build the SOQL SELECT list from ONLY the fields whose mapped cache column
// actually exists in the cache table (plus Id and Client__c, always retained:
// Id is the record key -> sf_id, Client__c is the tenant control/filter field).
//
// This is the core fix for the silently-dropped-field bug. Selecting by cache
// column means:
//   - every field the cache CAN store is fetched and written (e.g. Stage__c ->
//     "stage", Address_at_Creation__c -> "address_at_creation"),
//   - fields with no cache column are skipped up front instead of being fetched
//     and then dropped, and
//   - the SELECT tracks the (narrow) cache schema, so an object's total field
//     count no longer matters — nothing is truncated by an arbitrary cap.
export function buildCacheSelect(fields, columnSet, createdDateSources) {
  const REQUIRED = new Set(["Id", "Client__c"]);
  const selectFields = fields.filter(
    (f) => REQUIRED.has(f.name) || columnSet.has(sfFieldToColumn(f))
  );
  // Belt-and-suspenders: ensure Id/Client__c are present even if absent above.
  for (const name of REQUIRED) {
    if (!selectFields.some((f) => f.name === name)) {
      const orig = fields.find((f) => f.name === name);
      if (orig) selectFields.push(orig);
    }
  }
  // When the cache has a `created_date` column, also select EVERY source field
  // (Contract_Date__c / CreatedDate) so the mapper can populate created_date — their
  // own sfFieldToColumn names aren't cache columns, so they aren't selected above.
  if (Array.isArray(createdDateSources) && columnSet.has("created_date")) {
    for (const srcName of createdDateSources) {
      const already = selectFields.some(
        (f) => f.name.toLowerCase() === srcName.toLowerCase()
      );
      if (already) continue;
      const src = fields.find(
        (f) => f.name.toLowerCase() === srcName.toLowerCase()
      );
      if (src) selectFields.push(src);
    }
  }
  return {
    selectFields,
    selectList: selectFields.map((f) => f.name).join(", "),
  };
}

export function mapSfRecordToCacheRow(record, fields, columnSet, ctx) {
  const row = {};
  for (const f of fields) {
    if (f.name === "Id") continue; // -> sf_id (control column below)
    const val = record[f.name];
    // Salesforce is the source here, so every field it returned is written —
    // null INCLUDED. A field cleared in Salesforce comes back as null and must clear
    // the cache column; skipping it left the old value in the portal until a full
    // resync (2026-10-14, Harmon's Next_Follow_Up_Date__c / overdue flag).
    // The ONE exception: a field the SELECT did not fetch is absent (undefined), and
    // its column is left alone — "not fetched" is not "empty".
    if (val === undefined) continue;
    if (val !== null && typeof val === "object") continue; // nested relationship objects
    const col = sfFieldToColumn(f);
    if (columnSet.has(col)) row[col] = val;
  }
  // Control columns are authoritative. Tenant values come ONLY from identity.
  row.sf_id = record.Id;
  if (columnSet.has("tenant_id")) row.tenant_id = ctx.tenantSlug ?? null;
  row.client_sf_id = ctx.tenantId; // isolation key
  // List-ordering key: created_date = first non-empty source value (COALESCE of
  // e.g. Contract_Date__c, CreatedDate). Always written when the column exists so a
  // refresh upsert never clobbers a sibling row via an inconsistent column set.
  if (columnSet.has("created_date")) {
    row.created_date = resolveCreatedDate(record, ctx.createdDateSources);
  }
  if (columnSet.has("last_synced_at")) row.last_synced_at = ctx.now;
  if (columnSet.has("is_stale")) row.is_stale = false;
  if (ctx.cacheVersion != null && columnSet.has("cache_version")) {
    row.cache_version = ctx.cacheVersion;
  }
  return row;
}

async function getExistingCacheVersion(supabase, table, sfId, tenantId) {
  const { data } = await supabase
    .from(table)
    .select("cache_version")
    .eq("sf_id", sfId)
    .eq("client_sf_id", tenantId)
    .maybeSingle();
  return data?.cache_version ?? 0;
}

// The LIST/SEARCH response projection (buildListSelect / projectListRow, the 6 MB
// payload rules) and fetchCacheRange live in lib/cache-read.js since 2026-10-23 —
// shared with sundial-dealer.

// Upsert cache rows in bounded batches. A fully-stale 5000-row page would
// otherwise be one ~4 MB PostgREST request; chunking keeps each write ordinary.
// Best-effort by contract: a cache-write failure is logged, never fails the read.
async function upsertCacheRows(supabase, cacheTable, rows, label) {
  for (let i = 0; i < rows.length; i += POSTGREST_PAGE_SIZE) {
    const batch = rows.slice(i, i + POSTGREST_PAGE_SIZE);
    try {
      const { error } = await supabase
        .from(cacheTable)
        .upsert(batch, { onConflict: "sf_id" });
      if (error) console.error(`cache upsert error (${label}):`, error.message);
    } catch (e) {
      console.error(`cache upsert threw (${label}):`, e?.message || String(e));
    }
  }
}

// Re-fetch specific records by Id from Salesforce, using the cache-backed field
// SELECT. TENANT ISOLATION (defense in depth): Client__c is always in the WHERE
// even though we also constrain by Id — a cross-tenant Id can never be returned.
// The Id list is chunked so no query's URI passes 16,384 bytes: the chunk size comes
// from the URI budget left after this SELECT list (idChunkSize), capped at 200.
//
// Chunks run REFETCH_CONCURRENCY at a time. Strictly sequential chunks were fine
// at a 500-row page (3 chunks) but not at 5000 (25 chunks): at the ~1.5s per chunk
// measured against this org that is ~35s of Salesforce round trips, past the
// function's 30s timeout. Bounded waves keep a fully-stale max-size page inside the
// timeout without hammering the Salesforce API.
const REFETCH_CONCURRENCY = 5;
export function refetchQueries({ sfObject, selectList, tenantId, ids }) {
  const quoted = ids.map((id) => `'${soqlEscapeString(id)}'`);
  const build = (inList) =>
    `SELECT ${selectList} FROM ${sfObject} ` +
    `WHERE Client__c = '${soqlEscapeString(tenantId)}' ` +
    `AND Id IN (${inList})`;
  return buildIdChunkQueries(build, quoted, { max: REFETCH_ID_CHUNK_SIZE });
}

async function refetchByIds({ sfObject, selectList, tenantId, ids }) {
  const queries = refetchQueries({ sfObject, selectList, tenantId, ids });

  const records = [];
  for (let i = 0; i < queries.length; i += REFETCH_CONCURRENCY) {
    const wave = queries.slice(i, i + REFETCH_CONCURRENCY);
    const results = await Promise.all(wave.map((soql) => sfQuery(soql)));
    for (const recs of results) {
      if (recs && recs.length) records.push(...recs);
    }
  }
  return { records, queries: queries.length };
}

// --- SINGLE-RECORD read: FULL mode -----------------------------------------
// Detail-view read: return EVERY queryable field of one record, live from
// Salesforce. Reached only via ?full=true on GET /sf/{object}/{id}.
//
// Deliberately CACHE-FREE: no cache read and no cache write. The cache holds only
// a narrow ~15-column slice; the detail view needs all ~280 fields, and these
// reads are low-frequency, so round-tripping the cache would add nothing and the
// cache cannot represent the full record anyway.
//
// TENANT ISOLATION is identical to the cache-backed path: the SOQL still filters
// Id = '<id>' AND Client__c = '<tenantId>', with tenantId derived ONLY from the
// verified token. A record owned by another tenant returns 404, never data.
async function handleSingleReadFull(ctx) {
  const { sfObject, objectKey, id, tenantId, cors, enforce, access } = ctx;

  // §3.1: a module denial on a SINGLE read is 404, never 403. A record you may not see
  // must be indistinguishable from one that does not exist -- a 403 on a record id
  // confirms the record exists, which turns this endpoint into an enumeration oracle.
  if (enforce?.deny) {
    await ctx.shadow.single({ path: "single.full", served: false, id, cacheTable: ctx.cacheTable });
    return jsonResponse(404, cors, { error: "not_found", code: "RECORD_NOT_FOUND" });
  }

  // The role-projected read itself is lib/full-read.js (2026-10-23): the dealer shell
  // reads its customer and solar through the SAME function, so "which fields may this
  // role see" has one implementation. §4.3: the SELECT carries only the manifest's read
  // set; the row filter (the only restriction since §7.4) is ANDed after the tenant
  // clause, so a record outside it is 0 rows -> 404, identical to a cross-tenant miss.
  const result = await readFullRecord({
    objectKey,
    sfObject,
    id,
    tenantId,
    access,
    accessClause: enforce ? enforce.soql : null,
  });

  // Missing or cross-tenant -> 404.
  if (!result) {
    // SHADOW: nothing in hand to evaluate, so this is the one branch that probes the
    // cache — a record the TEMP guard hides but the new model would serve is a widening,
    // and 404-vs-404 is the only place it could hide.
    await ctx.shadow.single({
      path: "single.full",
      served: false,
      id,
      cacheTable: ctx.cacheTable,
      enforced: !!enforce,
    });
    return jsonResponse(404, cors, {
      error: "not_found",
      code: "RECORD_NOT_FOUND",
    });
  }

  // SHADOW: full mode selects the role's readable fields, which always include
  // Sales_Rep__c / Dealer__c / Client__c for the objects that carry them — the new
  // decision is an in-memory check with no second fetch of any kind.
  await ctx.shadow.single({ path: "single.full", served: true, record: result.record, enforced: !!enforce });
  return jsonResponse(200, cors, {
    source: "salesforce",
    full: true,
    record: result.record,
    // §4.3. `visible` is the set the client may RENDER; `editable` the subset it may
    // offer an input for. The client reflects both and decides neither. `null` on
    // either means tenant scope — no restriction, existing behaviour unchanged.
    access: result.access,
  });
}

// --- COST (2026-10-16, lib/cost-gate.js) ------------------------------------
// What a price-book item or a line COSTS is Admin / Executive only (service.costing.read).
// Applied to the finished response of EVERY read of those two objects — single (cache or
// ?full=true) and list / search — so no path can forget it. Unlike the field manifest it
// does NOT wait for ACCESS_MODEL_MODE=enforce: it is a level gate like payroll, always on.
// Selling prices stay. Keys are removed, not nulled ("absent" = the portal hides the input).
export function hideCost(objectKey, response, seesCost) {
  if (seesCost || !COST_FIELDS[objectKey] || response?.statusCode !== 200 || !response.body) return response;
  let body;
  try {
    body = JSON.parse(response.body);
  } catch {
    return response;
  }
  if (body && typeof body === "object") {
    if (body.record) body.record = stripCost(objectKey, body.record);
    if (Array.isArray(body.records)) body.records = body.records.map((r) => stripCost(objectKey, r));
  }
  return { ...response, body: JSON.stringify(body) };
}

/**
 * The cost column a list request filters or sorts by, or null (D-099). Hiding the column is
 * not enough: "?field=Total_Amount__c&value=450" answers yes or no, and a sort ranks the rows,
 * so a caller without service.costing.read may not use one at all.
 */
export function costFilterKey(objectKey, qs = {}, multi = {}) {
  const asked = [qs.field, String(qs.sort ?? "").trim().split(":")[0]];
  for (const k of [...Object.keys(qs), ...Object.keys(multi)]) {
    const m = /^(?:f|not)\[(.+)\]$/.exec(k);
    if (m) asked.push(m[1]);
  }
  return asked.find((k) => isCostKey(objectKey, k)) ?? null;
}

// --- SINGLE-RECORD read ----------------------------------------------------
async function handleSingleRead(ctx) {
  const { supabase, sfObject, cacheTable, columnSet, id, tenantId, tenantSlug, createdDateSources, cors, full, shadow, enforce, access, objectKey } =
    ctx;

  // ?full=true -> all-fields, cache-bypassing detail read (see handleSingleReadFull).
  if (full) return await handleSingleReadFull(ctx);

  // Module denial -> 404, not 403 (§3.1). See handleSingleReadFull for why.
  if (enforce?.deny) {
    await shadow.single({ path: "single.soql", served: false, id, cacheTable, enforced: !!enforce });
    return jsonResponse(404, cors, { error: "not_found", code: "RECORD_NOT_FOUND" });
  }

  // a. Cache-first. TENANT FILTER: .eq("client_sf_id", tenantId).
  //    Do NOT filter is_stale in the query — fetch the row and decide freshness
  //    in code (isRowFresh) so a stale OR time-aged row falls through to a
  //    Salesforce refresh below instead of being served outdated.
  //    THE CACHE SHORTCUT IS NOW OPEN TO EVERY ROLE (§7.4). The TEMP guard skipped
  //    it for a restricted rep because the field it filtered on was not cached; the
  //    filter columns ARE cached since Phase 1, so the row can prove its own
  //    ownership and a rep's detail read is a single indexed lookup like anyone's.
  {
    const { data: cached, error: cacheErr } = await supabase
      .from(cacheTable)
      .select("*")
      .eq("sf_id", id)
      .eq("client_sf_id", tenantId)
      .limit(1)
      .maybeSingle();
    if (cacheErr) console.error("cache read error (single):", cacheErr.message);
    // ENFORCE: the cache row carries the filter columns since Phase 1, so the shortcut
    // can check them on the row it already has. A row that does not match is NOT served
    // and is not treated as a miss to be papered over -- it falls through to the SOQL
    // path below, which carries the same clause and returns 0 rows -> 404. Two chances
    // to deny, none to leak.
    const visible = !enforce || rowVisible(objectKey, access, cached);
    const rule = cached ? await resolveFreshness(supabase, objectKey) : null;
    const fresh = !!cached && isRowFresh(cached, rule);
    if (rule) logFreshness(rule, { path: "single", stale: fresh ? 0 : 1 });
    if (cached && visible && fresh) {
      // SHADOW: the cache row already carries sales_rep_sf_id / dealer_sf_id (Phase 1),
      // which is exactly what the TEMP guard could not do and why it skipped this
      // shortcut. Evaluating the row in hand costs nothing.
      await shadow.single({ path: "single.cache", served: true, row: cached, enforced: !!enforce });
      // §4.3: the cache row shortcut is projected the same way a list row is.
      return jsonResponse(200, cors, {
        source: "cache",
        record: projectRow(objectKey, access, cached),
      });
    }
  }

  // b. Missing OR stale/aged OR outside the row filter -> read from Salesforce.
  //    TENANT FILTER: AND Client__c = '<escaped tenantId>', plus the row filter, so
  //    a record outside the caller's scope returns 0 rows -> 404.
  const { fields } = await getQueryableFields(sfObject);
  const { selectFields, selectList } = buildCacheSelect(fields, columnSet, createdDateSources);
  const accessClause = enforce ? ` AND ${enforce.soql}` : "";
  const soql =
    `SELECT ${selectList} FROM ${sfObject} ` +
    `WHERE Id = '${soqlEscapeString(id)}' ` +
    `AND Client__c = '${soqlEscapeString(tenantId)}'` +
    accessClause +
    ` LIMIT 1`;
  const records = await sfQuery(soql);

  // c. Missing or cross-tenant -> 404.
  if (!records || records.length === 0) {
    // SHADOW: see the same branch in handleSingleReadFull — one cache probe, only here.
    await shadow.single({ path: "single.soql", served: false, id, cacheTable, enforced: !!enforce });
    return jsonResponse(404, cors, {
      error: "not_found",
      code: "RECORD_NOT_FOUND",
    });
  }

  // d. Upsert into cache (bump version), then return. Cache failure != read failure.
  const sfRecord = records[0];
  // SHADOW: buildCacheSelect selects every field with a cache column, and Sales_Rep__c /
  // Dealer__c both have one since Phase 1 — so the filter fields are on this record and
  // no extra query is needed.
  await shadow.single({ path: "single.soql", served: true, record: sfRecord, enforced: !!enforce });
  const existingVersion = await getExistingCacheVersion(
    supabase,
    cacheTable,
    sfRecord.Id,
    tenantId
  );
  const mapped = mapSfRecordToCacheRow(sfRecord, selectFields, columnSet, {
    tenantId,
    tenantSlug,
    createdDateSources,
    now: new Date().toISOString(),
    cacheVersion: existingVersion + 1,
  });
  try {
    const { error: upErr } = await supabase
      .from(cacheTable)
      .upsert(mapped, { onConflict: "sf_id" });
    if (upErr) console.error("cache upsert error (single):", upErr.message);
  } catch (e) {
    console.error("cache upsert threw (single):", e?.message || String(e));
  }
  return jsonResponse(200, cors, {
    source: "salesforce",
    record: projectRow(objectKey, access, mapped),
  });
}

// --- Server-side cache search (non-rep callers) ----------------------------
// ILIKE '%term%' across the object's cache name columns, tenant-scoped, ordered
// like the normal list, capped at SEARCH_CAP. Searches the WHOLE tenant cache;
// count:"exact" returns the full match total even though only SEARCH_CAP rows come
// back. `term` is already sanitized (no wildcard/injection); each ILIKE value is
// double-quoted for PostgREST so name chars (space ' . & -) are treated literally.
async function handleCacheSearch({ supabase, cacheTable, columnSet, tenantId, searchCacheCols, searchPhoneCols, term, cors, parentColumn, parentId, shadow, objectKey, enforce, access, callerFilters = null }) {
  const cols = (searchCacheCols || []).filter((c) => columnSet.has(c));
  if (cols.length === 0) {
    // No searchable columns: the served answer is an empty set for everyone, so the new
    // model cannot differ. Logged anyway — a path that emits nothing is indistinguishable
    // from a path nobody exercised, and the §8 gate counts requests per path.
    await shadow.list({
      path: "search.cache",
      cacheTable,
      oldCount: 0,
      oldTotal: 0,
      filters: parentId && parentColumn ? [{ column: parentColumn, value: parentId }] : [],
    });
    return jsonResponse(200, cors, {
      source: "cache", count: 0, total: 0, limit: SEARCH_CAP, offset: 0, hasMore: false, records: [],
    });
  }
  const orExpr = searchOrExpr(cols, term, searchPhoneCols || []);
  // Explicit select (not "*") so long-text columns never enter a search response —
  // see buildListSelect / the 6 MB payload note.
  let cq = supabase
    .from(cacheTable)
    .select(buildListSelect(columnSet), { count: "exact" })
    .eq("client_sf_id", tenantId);
  // ENFORCE FIRST, then the caller's search group. Two .or() calls are AND-ed by
  // PostgREST, so the name search narrows WITHIN what the role may see and can never
  // reach outside it. Order is cosmetic here; the conjunction is what matters.
  cq = applyEnforceToQuery(cq, enforce);
  cq = cq.or(orExpr);
  // Related-list scope: search WITHIN one parent's children. ANDed with the tenant
  // filter and the name OR-group, so it can only narrow the result set.
  if (parentId && parentColumn && columnSet.has(parentColumn)) {
    cq = cq.eq(parentColumn, parentId);
  }
  // f[] / not[] (D-080): a search inside a status (and minus the Service-only
  // customers) stays server-side, so `total` is the true match count in that status.
  cq = applyCallerFiltersToQuery(cq, callerFilters);
  if (columnSet.has("created_date")) {
    cq = cq
      .order("created_date", { ascending: false, nullsFirst: false })
      .order("sf_id", { ascending: true });
  } else {
    cq = cq.order("sf_id", { ascending: true });
  }
  cq = cq.range(0, SEARCH_CAP - 1);
  const { data, count, error } = await cq;
  if (error) {
    console.error("cache search error:", error.message);
    if (isUpstreamTimeout(error)) throw error; // -> 503 + the deadline line (2026-11-30)
    return jsonResponse(500, cors, { error: "server_error" });
  }
  // Drop null-valued keys before responding (see projectListRow). SEARCH_CAP is
  // only 200 rows so this path was never the one blowing the payload cap, but the
  // shape stays identical to the list path so callers see one row shape.
  const records = (data || []).map((r) => projectRow(objectKey, access, projectListRow(r)));
  const total = count ?? records.length;
  // SHADOW: the same ILIKE or-group and the same parent filter are applied to the new
  // count, so what is compared is "this search under the old scope" vs "this search under
  // the new scope" — not "this search" vs "the whole object". Skipped under f[] / not[]:
  // the shadow count cannot replay them, and an uncomparable line is noise.
  if (!callerFilters?.active) {
    await shadow.list({
      path: "search.cache",
      cacheTable,
      oldCount: records.length,
      oldTotal: total,
      or: orExpr,
      filters: parentId && parentColumn ? [{ column: parentColumn, value: parentId }] : [],
    });
  }
  return jsonResponse(200, cors, {
    source: "cache",
    count: records.length,
    total,
    limit: SEARCH_CAP,
    offset: 0,
    hasMore: total > records.length,
    records,
  });
}

// --- Global search: GET /sf/search?q= (2026-11-09) ----------------------------------
// The header's "Search all records…" used to be FIVE requests per keystroke (customers,
// solar, roofing, jobs, estimates — `useServerSearch` once per object), and a burst of
// typing on a quiet morning was 40 cold starts at once (the sundial-sf-query-errors alarm,
// 2026-11-09 16:03 UTC: 36 timeouts in a minute, nothing logged). This route runs the
// same five cache searches inside ONE invocation, in parallel, and answers once.
//
// Same rules as the per-object search, per leg:
//   - tenant from the token; the access row filter (`enforce`) FIRST, the ILIKE group
//     AND-ed after it (a term can only narrow); the field manifest's projection on
//     every row; a module the caller may not read is `forbidden: true` with no query.
//   - CACHE ONLY — no cold-cache fallback to Salesforce. The fallback is the path that
//     has been failing ~30× a day; a tenant with no cache rows gets empty groups here
//     and still has every module's own list. `source` says so.
//   - a leg that fails answers `error: true` and the others still come back, which is
//     what the panel did when each leg was its own request.
// `objects=` picks the legs (the portal sends the modules the caller can read, so a rep
// never asks for solar); unknown names are ignored, none at all = every object below.
// `limit` is rows PER LEG (the panel shows 5 per group), capped; `total` is exact.
const GLOBAL_SEARCH_OBJECTS = ["customer", "solar", "roofing", "job", "estimate"];
const GLOBAL_SEARCH_DEFAULT_LIMIT = 5;
const GLOBAL_SEARCH_MAX_LIMIT = 20;
// The columns a hit renders (GlobalSearch.tsx: a name, a line under it, where to go).
// Its own list, not LIST_PROJECTION — that is the list screens' contract, and the
// roofing list has no address while a roofing hit shows one.
const GLOBAL_SEARCH_COLUMNS = {
  customer: ["sf_id", "name", "first_name", "last_name", "is_company", "company_name", "street", "city", "state", "postal_code", "primary_phone", "customer_type"],
  solar: ["sf_id", "project_name", "first_name", "last_name", "customer_name_at_creation", "address", "address_at_creation"],
  roofing: ["sf_id", "project_name", "first_name", "last_name", "customer_name_at_creation", "address", "address_at_creation"],
  job: ["sf_id", "name", "customer_name_at_creation", "address_at_creation", "status"],
  estimate: ["sf_id", "name", "customer_name_at_creation", "address_at_creation", "status"],
};

/** The objects a `objects=` value names, in canonical order; none named = all. */
export function globalSearchObjects(raw) {
  const asked = String(raw ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!asked.length) return [...GLOBAL_SEARCH_OBJECTS];
  return GLOBAL_SEARCH_OBJECTS.filter((o) => asked.includes(o));
}

/** Rows per leg: the default, or `limit` clamped to [1, GLOBAL_SEARCH_MAX_LIMIT]. */
export function globalSearchLimit(raw) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return GLOBAL_SEARCH_DEFAULT_LIMIT;
  return Math.min(n, GLOBAL_SEARCH_MAX_LIMIT);
}

async function globalSearchLeg({ supabase, objectKey, tenantId, access, enforcing, term, limit }) {
  const empty = { count: 0, total: 0, records: [] };
  // The module gate first, with no query behind it: a scope that may not read the
  // object (a rep and the Service module, a `none` scope and everything) is told so.
  if (enforcing && !canReadObject(objectKey, access)) return { ...empty, forbidden: true };
  const enforce = enforcing ? resolveEnforceFilter(objectKey, access) : null;
  if (enforce?.deny) return { ...empty, forbidden: true };
  const entry = OBJECT_ALLOWLIST[objectKey];
  const columnSet = await getCacheColumns(entry.cacheTable);
  const search = SEARCH_FIELDS[objectKey];
  const cols = (search?.cache || []).filter((c) => columnSet.has(c));
  if (!columnSet.size || !cols.length) return empty; // no cache table yet, or nothing searchable
  const select = GLOBAL_SEARCH_COLUMNS[objectKey].filter((c) => columnSet.has(c));
  let q = supabase
    .from(entry.cacheTable)
    .select(select.join(","), { count: "exact" })
    .eq("client_sf_id", tenantId);
  // ENFORCE FIRST, the search group AND-ed after it — the same composition as
  // handleCacheSearch, for the same reason: the term can never reach outside the scope.
  q = applyEnforceToQuery(q, enforce);
  q = q.or(searchOrExpr(cols, term, search.phone || []));
  if (columnSet.has("created_date")) {
    q = q.order("created_date", { ascending: false, nullsFirst: false }).order("sf_id", { ascending: true });
  } else {
    q = q.order("sf_id", { ascending: true });
  }
  q = q.range(0, limit - 1);
  const { data, count, error } = await q;
  if (error) throw new Error(`${objectKey}: ${error.message}`);
  const records = (data || []).map((r) => projectRow(objectKey, enforcing ? access : null, projectListRow(r)));
  return { count: records.length, total: count ?? records.length, records };
}

async function handleGlobalSearch({ supabase, tenantId, access, enforcing, qs, cors, timer, store }) {
  const term = sanitizeSearchTerm(qs.q);
  if (!term) {
    return jsonResponse(400, cors, { error: "search_term_required", code: "SEARCH_TERM_REQUIRED" });
  }
  const objects = globalSearchObjects(qs.objects);
  const limit = globalSearchLimit(qs.limit);
  // Every leg at once; one leg's failure is its own `error: true`, never the response's.
  let legTimedOut = false;
  const legs = await Promise.all(objects.map(async (objectKey) => {
    try {
      return [objectKey, await globalSearchLeg({ supabase, objectKey, tenantId, access, enforcing, term, limit })];
    } catch (e) {
      if (isUpstreamTimeout(e)) legTimedOut = true;
      console.error("global search leg failed:", e?.message || String(e));
      return [objectKey, { count: 0, total: 0, records: [], error: true }];
    }
  }));
  // ONE deadline line however many legs timed out (2026-11-30): the answer is still a 200,
  // so without it the alarm never sees these. Silent if the request was already cut off.
  if (legTimedOut && !store.settled) logUpstreamTimeout("call", timer, store);
  const groups = Object.fromEntries(legs);
  return jsonResponse(200, cors, {
    source: "cache",
    q: term,
    limit,
    total: legs.reduce((n, [, g]) => n + (g.total || 0), 0),
    groups,
  });
}

// --- LIST read (server-side paginated) -------------------------------------
// Cache-first, tenant-scoped, PAGED. Inputs: ?limit= (page size, bounded by
// MAX_LIMIT) & ?offset= (start row). Returns a page PLUS the exact `total` across
// all pages so the frontend can render a pager / load-more. Stable ORDER BY sf_id
// means paging never shifts rows as they are re-synced. Only the rows ON THE PAGE
// are freshness-checked and refreshed — we never scan the whole (e.g. 32k-row)
// table on a read. Generic across every allowlisted object (customer/solar/…).
// ?op=includes: the multi-select value may carry spaces, parentheses, commas, & and /
// (picklist values do) but never the PostgREST wildcard, a quote or a backslash.
const INCLUDES_VALUE_RE = /^[A-Za-z0-9 ,()&\/.'-]{1,80}$/;

/**
 * The PostgREST `or` expression for "multi-select column INCLUDES value" on a cache
 * column that holds Salesforce's "A;B;C" string: the value alone, first, last, or in the
 * middle. Quoted so commas and parentheses inside the value stay literal.
 */
export function includesOrExpr(column, value) {
  // Double-quoted PostgREST string: a `"` or `\` would need escaping and a `*` is the
  // wildcard — INCLUDES_VALUE_RE refuses all three before this is reached.
  const v = String(value);
  const q = (pattern) => `${column}.like."${pattern}"`;
  return [`${column}.eq."${v}"`, q(`${v};*`), q(`*;${v}`), q(`*;${v};*`)].join(",");
}

// --- GET /sf/{object}/pipeline (D-080; solar = amendment 1) ----------------------
// customer: the Sales page's status badges, stage columns and Rep / Source options.
// solar: the Solar page's stage columns and PM / Rep options AND the Dashboard's stats.
// One small answer each; the SQL function in the PIPELINE registry (below) does the
// GROUP BY. Two filters, kept apart:
//   p_filters  the ACCESS filter, from `enforce` (never request input). Customer's row
//              filter is equalities only (tenant + rep or dealer); anything this route
//              cannot express — a cacheOr, an unexpected column, a tenant mismatch — is a
//              403, not a wider count.
//   p_narrow   the caller's f[stage|sales_rep_name|lead_source] (any-of, '' = blank), so
//              the board's column counts follow the Rep / Source pickers.
// Not enforcing (ACCESS_MODEL_MODE off / shadow) = tenant only, exactly what the list
// serves in that mode. Counts come from the cache as it stands (D-079 keeps it current);
// no Salesforce call is ever made here.
// Field types SOQL refuses in ORDER BY (describe `sortable: false`). The cold-cache path
// falls back to the default order for them; the cache path sorts them as text.
const SOQL_UNSORTABLE_TYPES = new Set(["multipicklist", "textarea", "encryptedstring"]);

const PIPELINE_ACCESS_COLUMNS = new Set(["sales_rep_sf_id", "dealer_sf_id"]);

// The Dashboard's "Active Projects" rule (D-080 amendment 1, 2026-10-06; corrected D-092,
// 2026-11-10). Its ONE home is lib/stage-rules.js, re-exported here; sundial_solar_pipeline
// applies it; nothing else decides it. A stage is TERMINAL when it is EXACTLY one of
// SOLAR_TERMINAL_STAGES. (Until D-092 it was a substring match on five terms, which wrongly
// called "Inspection Completed" and "Go Back Items Complete" finished.)
import { SOLAR_TERMINAL_STAGES } from "../../lib/stage-rules.js";
export { SOLAR_TERMINAL_STAGES };

// One entry per object that has a pipeline. An object NOT here is 400
// PIPELINE_UNSUPPORTED. Each names its SQL function, the f[] columns it narrows on, any
// extra arguments, and the response it shapes (absent keys → empty, never undefined).
// The access filter, the 403s and the log line are shared by every entry.
export const PIPELINE = Object.freeze({
  customer: {
    rpc: "sundial_customer_pipeline",
    narrowColumns: PIPELINE_NARROW_COLUMNS,
    extraArgs: () => ({}),
    shape: (d) => ({
      by_status: d?.by_status ?? {},
      by_stage: d?.by_stage ?? {},
      reps: d?.reps ?? {},
      sources: d?.sources ?? {},
    }),
  },
  solar: {
    rpc: "sundial_solar_pipeline",
    narrowColumns: SOLAR_PIPELINE_NARROW_COLUMNS,
    extraArgs: () => ({ p_terminal_stages: [...SOLAR_TERMINAL_STAGES] }),
    shape: (d) => ({
      by_stage: d?.by_stage ?? {},
      pms: d?.pms ?? [],
      reps: d?.reps ?? [],
      stats: {
        total_projects: d?.stats?.total_projects ?? 0,
        in_progress: d?.stats?.in_progress ?? 0,
        contract_total: d?.stats?.contract_total ?? null,
        system_size_kw_total: d?.stats?.system_size_kw_total ?? null,
        recent: d?.stats?.recent ?? [],
      },
    }),
  },
});

async function handlePipelineRead({ supabase, objectKey, tenantId, enforce, multi, cors }) {
  const entry = Object.hasOwn(PIPELINE, objectKey) ? PIPELINE[objectKey] : null;
  if (!entry) {
    return jsonResponse(400, cors, { error: "pipeline_unsupported", code: "PIPELINE_UNSUPPORTED" });
  }
  // Same answer as the list for a closed module (§3.1: a LIST denial is 403).
  if (enforce?.deny) {
    return jsonResponse(403, cors, { error: "forbidden", code: enforce.code || DENY.MODULE_FORBIDDEN });
  }
  const eq = {};
  if (enforce) {
    if (enforce.cacheOr) {
      console.error("pipeline: access filter has an OR group this route cannot apply — refusing");
      return jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });
    }
    for (const { column, value } of enforce.cache || []) {
      if (column === "client_sf_id") {
        if (value !== tenantId) return jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });
        continue;
      }
      if (!PIPELINE_ACCESS_COLUMNS.has(column)) {
        console.error(`pipeline: access column ${column} not supported — refusing`);
        return jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });
      }
      eq[column] = value;
    }
  }

  const parsed = parseCallerFilters(multi || new Map(), null, { allowColumns: entry.narrowColumns, allowNot: false });
  if (!parsed.ok) return jsonResponse(parsed.status, cors, parsed.body);
  const narrow = filtersToNarrow(parsed.filters);

  const started = Date.now();
  const { data, error } = await supabase.rpc(entry.rpc, {
    p_client_sf_id: tenantId,
    p_filters: { eq },
    p_narrow: narrow,
    ...entry.extraArgs(),
  });
  if (error) {
    console.error("pipeline rpc error:", error.message);
    return jsonResponse(500, cors, { error: "server_error" });
  }
  const body = { ...entry.shape(data), narrowed: !!narrow };
  const res = jsonResponse(200, cors, body);
  console.log(JSON.stringify({
    pipeline: objectKey,
    ms: Date.now() - started,
    bytes: res.body.length,
    narrowed: !!narrow,
    scoped: Object.keys(eq),
  }));
  return res;
}

async function handleListRead(ctx) {
  const { supabase, sfObject, cacheTable, columnSet, tenantId, tenantSlug, createdDateSources, searchFields, parentFilter, qs, multi, cors, shadow, objectKey, enforce, access } =
    ctx;

  // §3.1: a module closed to this scope is 403 MODULE_FORBIDDEN on a LIST (unlike a
  // single read's 404). "This module is closed to you" leaks nothing about any particular
  // record, so there is no enumeration oracle to protect against here -- and a 403 is the
  // answer the client can render honestly.
  if (enforce?.deny) {
    await shadow.list({
      path: "list.cache",
      cacheTable,
      oldCount: 0,
      oldTotal: 0,
      // What is actually being returned, so the watch does not read a correct denial
      // as a narrowing the model just found.
      oldOutcome: "forbidden",
    });
    return jsonResponse(403, cors, { error: "forbidden", code: enforce.code || DENY.MODULE_FORBIDDEN });
  }

  // Related-list parent filter (?parentId=). Validated before anything else so a
  // bad request never reaches Salesforce or the cache.
  let parentId = null;
  if (qs.parentId != null && String(qs.parentId).trim() !== "") {
    if (!parentFilter) {
      // This object has no parent lookup registered — see PARENT_FILTER.
      return jsonResponse(400, cors, {
        error: "parent_filter_unsupported",
        code: "PARENT_FILTER_UNSUPPORTED",
      });
    }
    const raw = String(qs.parentId).trim();
    if (!SF_ID_RE.test(raw)) {
      return jsonResponse(400, cors, {
        error: "invalid_parent_id",
        code: "INVALID_PARENT_ID",
      });
    }
    parentId = raw;
  }

  // Pagination inputs. limit = PAGE SIZE (not a dataset cap); offset = start row.
  let limit = parseInt(qs.limit, 10);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
  if (limit > MAX_LIMIT) limit = MAX_LIMIT;
  let offset = parseInt(qs.offset, 10);
  if (!Number.isFinite(offset) || offset < 0) offset = 0;
  // ?fields=list -> the screen's column list (LIST_PROJECTION), else null = unchanged.
  const listColumns = listProjectionFor(objectKey, qs);
  // f[] / not[] / sort (D-080, caller-filters.js). Validated before anything runs: an
  // unknown column is a 400 naming it; the tenant / access columns are dropped, never
  // honoured. ANDed AFTER the access filter below, so they can only narrow.
  const parsedFilters = parseCallerFilters(multi || new Map(), columnSet);
  if (!parsedFilters.ok) return jsonResponse(parsedFilters.status, cors, parsedFilters.body);
  const callerFilters = parsedFilters.filters;
  if (callerFilters.ignored.length) {
    console.warn(`list: ignored caller filter on access column(s) ${callerFilters.ignored.join(", ")}`);
  }
  const parsedSort = parseSort(qs, objectKey, columnSet);
  if (!parsedSort.ok) return jsonResponse(parsedSort.status, cors, parsedSort.body);
  const sort = parsedSort.sort;

  const { fields } = await getQueryableFields(sfObject);
  const { selectFields, selectList } = buildCacheSelect(fields, columnSet, createdDateSources);

  // Optional single-field filter. Validate against ALL real SF field names (not
  // just the cache-backed subset). A tenant/client filter from the caller is
  // never honored.
  let filterFieldName = null;
  let filterColumn = null;
  let filterValue = null;
  let filterSoql = null; // the typed SOQL literal for an equality filter
  // ?op=includes (2026-09-23, D-075): a multi-select picklist membership test instead of
  // equality — the Service module lists the customers whose Customer_Type__c INCLUDES
  // "Service" ("Solar;Service" must match). Anything but "includes" is equality, as before.
  const filterOp = String(qs.op || "").toLowerCase() === "includes" ? "includes" : "eq";
  if (filterOp === "includes" && qs.value != null && !INCLUDES_VALUE_RE.test(String(qs.value))) {
    return jsonResponse(400, cors, { error: "invalid_filter_value", code: "INVALID_FILTER_VALUE" });
  }
  if (qs.field && qs.value != null) {
    const match = fields.find(
      (f) => f.name.toLowerCase() === String(qs.field).toLowerCase()
    );
    if (!match) {
      return jsonResponse(400, cors, {
        error: "invalid_filter_field",
        code: "INVALID_FILTER_FIELD",
      });
    }
    // Ignore any client-related filter; tenant scoping is forced separately.
    if (match.name !== "Client__c") {
      filterFieldName = match.name; // canonical SF field name (safe to interpolate)
      filterColumn = sfFieldToColumn(match);
      filterValue = String(qs.value);
      // Typed from the describe (2026-11-25, lib/caller-filters.js singleFilterLiteral):
      // a checkbox / number / date goes to SOQL unquoted and a value that does not fit
      // the type is a 400 here — never a Salesforce 400 (Is_Template__c = 'true') or a
      // Postgres cast error that reaches the portal as a 500. INCLUDES stays quoted.
      if (filterOp === "eq") {
        const lit = singleFilterLiteral(match, filterValue, soqlEscapeString);
        if (!lit) return jsonResponse(400, cors, { error: "invalid_filter_value", code: "INVALID_FILTER_VALUE" });
        filterSoql = lit.soql;
        filterValue = lit.cacheValue;
      }
    }
  }

  // Server-side search term (?q=), sanitized; null when absent/too short/unsupported.
  const searchTerm = searchFields ? sanitizeSearchTerm(qs.q) : null;

  // THE LIVE-SOQL BYPASS FOR SALES REPS IS GONE (§7.4). It existed only because the
  // TEMP guard's field was not cached; the row filter is an id equality on an indexed
  // cache column, so a rep's list is served by the SAME cache path as everyone else.
  //
  // That is what removes the OFFSET clamp: SOQL caps OFFSET at 2000, so Dennis could
  // page the first ~2,000 of his 3,536 customers and the rest were simply unreachable.
  // The cache path has no such cap and the 5000-row page (D-050) covers his whole book
  // in ONE request.

  // The cache path can only enforce ?parentId= if the column actually exists. If it
  // does not (schema not rolled out yet), fall through to the LIVE path with the
  // parent clause in SOQL rather than serving an unfiltered page — the same
  // fail-loudly reasoning as PARENT_FILTER. Note this deliberately differs from the
  // generic ?field= filter above, which drops a non-cached column silently.
  const parentColumnMissing =
    parentId && !columnSet.has(parentFilter.cacheColumn);
  if (parentColumnMissing) {
    console.warn(
      `parent filter column ${parentFilter.cacheColumn} absent from ${cacheTable}; serving live`
    );
    return await listColdCacheFallback({
      supabase, sfObject, cacheTable, columnSet, tenantId, tenantSlug,
      createdDateSources, cors, selectFields, selectList,
      filterFieldName, filterValue, filterSoql, filterOp,
      limit: Math.min(limit, SF_LIVE_MAX_LIMIT),
      offset,
      parentSfField: parentFilter.sfField,
      parentId,
      searchTerm,
      searchSfFields: searchTerm ? searchFields.sf : null,
      shadow, objectKey, enforce, access, listColumns, callerFilters, sort, fields,
      shadowPath: searchTerm ? "search.live.parent_uncached" : "list.live.parent_uncached",
      // The parent COLUMN is missing from this cache table, which is why we are on the
      // live path at all — so the shadow count cannot apply it either. Without a way to
      // narrow to the parent, the new count would be the role's WHOLE object and would
      // read as a wild widening. Flag it as uncomparable instead of reporting a number
      // that means something else.
      shadowFilters: null,
    });
  }

  // Non-rep server-side search: ILIKE across the cache name columns, tenant-scoped,
  // capped at SEARCH_CAP (response still carries the full match total). Searches the
  // WHOLE tenant cache, not just a loaded page.
  // A ?parentId= narrows the search to that parent's children (search within a
  // related list), applied as an AND alongside the tenant scope.
  if (searchTerm) {
    return await handleCacheSearch({
      supabase, cacheTable, columnSet, tenantId,
      searchCacheCols: searchFields.cache, searchPhoneCols: searchFields.phone || [], term: searchTerm, cors,
      parentColumn: parentId ? parentFilter.cacheColumn : null,
      parentId,
      shadow, objectKey, enforce, access,
      // A search inside a status stays server-side: f[] / not[] narrow it (D-080).
      callerFilters,
    });
  }

  // b. Cache-first PAGED fetch WITH exact total. TENANT FILTER: client_sf_id.
  //    - count:"exact" returns the FULL matching total regardless of the range.
  //    - ORDER BY created_date DESC (newest first) with NULLS LAST, then sf_id as a
  //      stable tiebreaker. created_date doesn't change on re-sync, so a row can't
  //      jump between pages; the sf_id tiebreaker keeps rows with equal/NULL dates
  //      in a deterministic order (no dup/skip under pagination). Backed by the
  //      (client_sf_id, created_date DESC NULLS LAST, sf_id) index.
  //    - is_stale is NOT filtered: stale rows stay on the page and get refreshed.
  //    - The read goes through fetchCacheRange, which splits a page larger than
  //      PostgREST's "Max Rows" ceiling into consecutive sub-requests. The ordering
  //      is deterministic (created_date DESC, sf_id ASC), so consecutive ranges
  //      concatenate into exactly the page a single request would have returned.
  //
  //    makeCacheQuery returns a FRESH builder per sub-request (supabase-js builders
  //    are single-use) with identical filters + ordering; only the first asks for
  //    the exact count.
  //    The select is EXPLICIT rather than "*" so long-text columns never leave the
  //    database — see buildListSelect and the 6 MB payload note. The control
  //    columns the freshness partition below reads (is_stale, last_synced_at,
  //    cache_version, sf_id) are always included.
  //    ?fields=list narrows the SELECT itself to the screen's columns (+ control
  //    columns) — see LIST_PROJECTION.
  const listSelect = listColumns ? buildProjectedSelect(listColumns, columnSet) : buildListSelect(columnSet);
  const makeCacheQuery = (withCount, head = false) => {
    let q = supabase
      .from(cacheTable)
      .select(head ? "sf_id" : listSelect, head ? { count: "exact", head: true } : withCount ? { count: "exact" } : {})
      .eq("client_sf_id", tenantId);
    // ENFORCE FIRST. Applied before every caller filter below, and to the COUNT as well
    // as the page -- the same builder produces both, so `total` is scoped by
    // construction rather than by a second thing somebody has to remember.
    q = applyEnforceToQuery(q, enforce);
    // Related-list scope, ANDed with the tenant filter. Column existence was
    // checked above (parentColumnMissing), so this is always enforceable here.
    if (parentId) {
      q = q.eq(parentFilter.cacheColumn, parentId);
    }
    if (filterColumn && columnSet.has(filterColumn)) {
      q = filterOp === "includes" ? q.or(includesOrExpr(filterColumn, filterValue)) : q.eq(filterColumn, filterValue);
    }
    // f[] / not[] (D-080): after the access filter, on the COUNT and the page alike
    // (same builder), so `total` stays exact.
    q = applyCallerFiltersToQuery(q, callerFilters);
    // ?sort= (D-080): an allowlisted key — one column, or a composite like solar's
    // customer_name (first_name, last_name) — each NULLS LAST, sf_id as the stable
    // tie-breaker so paging never duplicates or skips a row.
    if (sort) {
      for (const col of sort.columns) q = q.order(col, { ascending: sort.ascending, nullsFirst: false });
      q = q.order("sf_id", { ascending: true });
      return q;
    }
    // Order newest-first by created_date WHEN the cache actually has that column;
    // otherwise fall back to the stable sf_id order. This keeps the endpoint healthy
    // and self-healing while the created_date column/backfill is rolled out — a
    // missing column would otherwise error the cache query and dump every list onto
    // the slow Salesforce cold path.
    if (columnSet.has("created_date")) {
      q = q
        .order("created_date", { ascending: false, nullsFirst: false })
        .order("sf_id", { ascending: true });
    } else {
      q = q.order("sf_id", { ascending: true });
    }
    return q;
  };

  const {
    rows: pageRows,
    total,
    error: cacheErr,
  } = await fetchCacheRange(makeCacheQuery, offset, limit);
  if (cacheErr) {
    // Offset past the end of the list (the rows shrank between pages): PostgREST answers
    // 416, which is an empty page, not a failure. Salesforce must not be asked — its OFFSET
    // is clamped to 2000, so it could answer with the wrong rows. The total is counted
    // again with the same filters.
    if (cacheErr.code === "PGRST103" && pageRows.length === 0) {
      const { count, error: countErr } = await makeCacheQuery(true, true);
      if (countErr) {
        console.error("cache count error (list, past the end):", countErr.message);
        if (isUpstreamTimeout(countErr)) throw countErr;
        return jsonResponse(500, cors, { error: "server_error" });
      }
      return jsonResponse(200, cors, { source: "cache", count: 0, total: count ?? 0, limit, offset, hasMore: false, records: [] });
    }
    console.error("cache read error (list):", cacheErr.message);
    // A timeout is never an empty list or a cold cache: 503 + the deadline line (2026-11-30).
    if (isUpstreamTimeout(cacheErr)) throw cacheErr;
    // A later chunk failed: the rows in hand are PART of the page, and the Salesforce
    // fallback (500 rows) cannot replace it.
    if (pageRows.length > 0) return jsonResponse(500, cors, { error: "server_error" });
  }

  // c. Cold cache for this tenant/object (nothing cached yet) -> page-aware SF
  //    fallback + populate. Rare now that cache-sync's full resync backfills, but
  //    kept so a brand-new tenant/object still returns data.
  //
  //    CAREFUL with ?parentId=: "zero rows" is the NORMAL answer for a customer with
  //    no projects, and it is indistinguishable here from a genuinely cold cache. The
  //    parent clause is therefore passed through, so the fallback re-asks Salesforce
  //    for THAT PARENT's children and correctly returns an empty list — instead of
  //    treating the empty related list as a cold cache and returning the tenant's
  //    entire table. Same reasoning for the rep clause, which cannot reach here.
  //
  //    With f[] / not[] an EMPTY result is ordinary (a board column with no cards, a
  //    rep with no Leads) and must not send every such request to Salesforce. So the
  //    cache counts as cold only if the TENANT has no rows for this object at all — one
  //    head-only probe, paid only on an empty filtered page.
  //
  //    The SINGLE filter too (2026-11-25): the estimate templates list
  //    (?field=Is_Template__c&value=true) on a tenant with no templates went to
  //    Salesforce on every open. Only when the filter column is cached — otherwise the
  //    cache query did not apply it and an empty page already means an empty tenant.
  //
  //    Only when the cache read SUCCEEDED (2026-11-30): a failed read has no rows either, and
  //    used to answer this 200 with zero records.
  const singleFilterApplied = !!(filterColumn && columnSet.has(filterColumn));
  if (!cacheErr && (total ?? 0) === 0 && (!pageRows || pageRows.length === 0) && (callerFilters.active || singleFilterApplied)) {
    const { count: tenantRows, error: probeErr } = await supabase
      .from(cacheTable)
      .select("sf_id", { count: "exact", head: true })
      .eq("client_sf_id", tenantId)
      .limit(1);
    if (isUpstreamTimeout(probeErr)) throw probeErr;
    if (!probeErr && (tenantRows ?? 0) > 0) {
      logFreshness({ mode: "n/a", objectKey }, { path: "list", rows: 0, offset, stale: 0, soql: 0, filters: callerFilters.any.length + callerFilters.not.length + (singleFilterApplied ? 1 : 0) });
      return jsonResponse(200, cors, { source: "cache", count: 0, total: 0, limit, offset, hasMore: false, records: [] });
    }
  }
  if ((total ?? 0) === 0 && (!pageRows || pageRows.length === 0)) {
    return await listColdCacheFallback({
      supabase, sfObject, cacheTable, columnSet, tenantId, tenantSlug, createdDateSources, cors,
      selectFields, selectList, filterFieldName, filterValue, filterSoql, filterOp,
      parentSfField: parentId ? parentFilter.sfField : null,
      parentId,
      // LIVE Salesforce path — original 500 cap, as above.
      limit: Math.min(limit, SF_LIVE_MAX_LIMIT), offset,
      shadow, objectKey, enforce, access, listColumns, callerFilters, sort, fields,
      shadowPath: "list.live.cold",
      // An INCLUDES filter or a caller f[] / not[] is not an equality list the shadow
      // count can replay — uncomparable.
      shadowFilters: filterOp === "includes" || callerFilters.active ? null : parentId ? [{ column: parentFilter.cacheColumn, value: parentId }] : [],
    });
  }

  // d. Partition ONLY THIS PAGE into fresh vs stale per the single freshness rule
  //    (freshness.js, D-079): authoritative cache while the sync is healthy for this
  //    object, the 10-minute row TTL when it is not.
  const nowMs = Date.now();
  const rule = await resolveFreshness(supabase, objectKey, nowMs);
  const freshBySfId = new Map();
  const staleRows = [];
  for (const row of pageRows) {
    if (isRowFresh(row, rule, nowMs)) freshBySfId.set(row.sf_id, row);
    else staleRows.push(row);
  }

  // e. Refresh ONLY this page's stale rows from Salesforce, by Id, tenant-scoped
  //    (chunked). A stale id NOT returned by Salesforce was deleted/moved tenant.
  const refreshedBySfId = new Map();
  const deletedIds = [];
  let refetchMs = 0;
  let refetchSoql = 0;
  if (staleRows.length > 0) {
    const staleIds = staleRows.map((r) => r.sf_id).filter(Boolean);
    const versionBySfId = new Map(
      staleRows.map((r) => [r.sf_id, r.cache_version ?? 0])
    );
    const nowIso = new Date().toISOString();

    const refetchStartMs = Date.now();
    const { records: refetched, queries: refetchCount } =
      await refetchByIds({ sfObject, selectList, tenantId, ids: staleIds });
    refetchSoql = refetchCount;
    refetchMs = Date.now() - refetchStartMs;
    const refetchedById = new Map(refetched.map((rec) => [rec.Id, rec]));

    const refreshedRows = [];
    for (const sfId of staleIds) {
      const rec = refetchedById.get(sfId);
      if (!rec) { deletedIds.push(sfId); continue; } // deleted in SF
      const mapped = mapSfRecordToCacheRow(rec, selectFields, columnSet, {
        tenantId, tenantSlug, createdDateSources, now: nowIso,
        cacheVersion: (versionBySfId.get(sfId) ?? 0) + 1,
      });
      refreshedRows.push(mapped);
      refreshedBySfId.set(sfId, mapped);
    }

    // Write refreshed rows back (best-effort — a cache-write failure != read fail),
    // batched so a full max-size page isn't one oversized PostgREST request.
    if (refreshedRows.length > 0) {
      await upsertCacheRows(supabase, cacheTable, refreshedRows, "list refresh");
    }

    // Delete-detection: orphaned cache rows (gone from SF), tenant-scoped, best-effort.
    // Chunked: .in() serializes every id into the request URL, so a large orphan set
    // on a max-size page would otherwise build a URL past PostgREST's length limit.
    for (let i = 0; i < deletedIds.length; i += POSTGREST_PAGE_SIZE) {
      const batch = deletedIds.slice(i, i + POSTGREST_PAGE_SIZE);
      try {
        const { error: delErr } = await supabase
          .from(cacheTable)
          .delete()
          .eq("client_sf_id", tenantId)
          .in("sf_id", batch);
        if (delErr) console.error("cache delete error (list refresh):", delErr.message);
      } catch (e) {
        console.error("cache delete threw (list refresh):", e?.message || String(e));
      }
    }
  }

  // f. Rebuild the page IN STABLE sf_id ORDER: fresh rows as-is, stale rows
  //    replaced by their refreshed version, deleted rows dropped. Order comes from
  //    the paged query (never reordered by refresh), so pages stay consistent.
  //
  //    projectListRow runs HERE — after the freshness partition has already read
  //    is_stale/last_synced_at/cache_version off the untouched rows, and after the
  //    FULL refreshed rows have been upserted to the cache. So the cache still
  //    stores `notes` for the detail view; only the response drops it. Refreshed
  //    rows especially need projecting: they come from Salesforce via
  //    mapSfRecordToCacheRow and would otherwise smuggle the long-text columns
  //    back into a list response.
  const deletedSet = new Set(deletedIds);
  const records = [];
  for (const row of pageRows) {
    if (deletedSet.has(row.sf_id)) continue;
    const chosen = refreshedBySfId.get(row.sf_id) || freshBySfId.get(row.sf_id) || row;
    // TWO projections, in this order, and they answer different questions.
    // projectListRow drops nulls and long text — a PAYLOAD concern (the 6 MB cap).
    // projectRow drops columns this role may not see — an ACCESS concern (§4.3).
    // Access last, so a column can never survive by being re-added by the other.
    // ?fields=list narrows LAST of all, so it can only remove what access allowed.
    records.push(applyListProjection(projectRow(objectKey, access, projectListRow(chosen)), listColumns));
  }

  const adjustedTotal = Math.max(0, (total ?? records.length) - deletedIds.length);
  const source = staleRows.length === 0 ? "cache" : "cache+salesforce";
  // ONE line per request naming the freshness rule and what it cost (D-079). This is
  // the "after" measurement: refetched rows / SOQL chunks / ms per page.
  logFreshness(rule, {
    path: "list",
    rows: records.length,
    offset,
    stale: staleRows.length,
    soql: refetchSoql,
    refetchMs,
    fields: listColumns ? "list" : "all",
    filters: callerFilters.any.length + callerFilters.not.length,
    sort: sort ? `${sort.column}:${sort.ascending ? "asc" : "desc"}` : null,
  });
  // SHADOW: the main path, and the cheap one — for tenant scope the new filter IS this
  // query's filter, so no second query is issued at all (see shadow.js). Every caller
  // filter this query applied is handed over so the comparison is like-for-like.
  // An ?op=includes filter is not an equality the shadow count can replay — skipped, the
  // same "uncomparable" rule the live paths apply with shadowFilters === null.
  if (filterOp !== "includes" && !callerFilters.active) {
    await shadow.list({
      path: "list.cache",
      cacheTable,
      oldCount: records.length,
      oldTotal: adjustedTotal,
      filters: [
        ...(parentId ? [{ column: parentFilter.cacheColumn, value: parentId }] : []),
        ...(filterColumn && columnSet.has(filterColumn)
          ? [{ column: filterColumn, value: filterValue }]
          : []),
      ],
    });
  }
  return jsonResponse(200, cors, {
    source,
    count: records.length, // rows in THIS page (backward compatible)
    total: adjustedTotal, // total matching rows across ALL pages (for the pager)
    limit,
    offset,
    hasMore: offset + records.length < adjustedTotal,
    records,
  });
}

// Cold-cache list fallback: the tenant/object has nothing cached yet. Return the
// requested PAGE straight from Salesforce (page-aware) plus an exact COUNT() total,
// and populate the page's rows into the cache. Salesforce caps SOQL OFFSET at 2000,
// so a deep offset on a cold cache is clamped — the cache-sync full resync is the
// real fix for large sets, after which this path stops being hit.
async function listColdCacheFallback(ctx) {
  const {
    supabase, sfObject, cacheTable, columnSet, tenantId, tenantSlug, createdDateSources, cors,
    selectFields, selectList, filterFieldName, filterValue, filterSoql, filterOp, limit, offset,
    parentSfField, parentId, searchTerm, searchSfFields,
    shadow, objectKey, shadowPath, shadowFilters, enforce, access, listColumns = null,
    callerFilters = null, sort = null, fields = null,
  } = ctx;

  let where = `Client__c = '${soqlEscapeString(tenantId)}'`;
  // ENFORCE FIRST on the live path too, and on BOTH the COUNT and the paged SELECT below
  // (they share this `where`), so a cold cache cannot serve a wider set than a warm one.
  if (enforce && !enforce.deny) where += ` AND ${enforce.soql}`;
  // Related-list scope (?parentId=), ANDed AFTER the row filter so it can only
  // NARROW what the caller may see. parentSfField comes from the PARENT_FILTER
  // registry (never caller input) and parentId is shape-validated (SF_ID_RE) before
  // it gets here; escaped anyway.
  if (parentSfField && parentId) {
    where += ` AND ${parentSfField} = '${soqlEscapeString(parentId)}'`;
  }
  if (filterFieldName) {
    where += filterOp === "includes"
      ? ` AND ${filterFieldName} INCLUDES ('${soqlEscapeString(filterValue)}')`
      : ` AND ${filterFieldName} = ${filterSoql ?? `'${soqlEscapeString(filterValue)}'`}`;
  }
  // ?q= name search: OR of LIKE '%term%' across the object's SF name fields, ANDed
  // into the WHERE. Term is sanitized (no % _ ' injection) then SOQL-escaped.
  if (searchTerm && Array.isArray(searchSfFields) && searchSfFields.length) {
    // Every word in SOME field (2026-10-07, the same rule as the cache path), or the
    // whole term as a phone number on the phone fields.
    const wordGroups = searchWords(searchTerm).map((w) => `(${searchSfFields.map((f) => `${f} LIKE '%${soqlEscapeString(w)}%'`).join(" OR ")})`);
    const alts = [wordGroups.length > 1 ? `(${wordGroups.join(" AND ")})` : wordGroups[0]];
    const phone = phonePattern(searchTerm);
    if (phone) for (const f of searchSfFields) if (/Phone/.test(f)) alts.push(`${f} LIKE '${phone}'`);
    where += ` AND (${alts.join(" OR ")})`;
  }
  // f[] / not[] (D-080) as SOQL, ANDed after everything above. The cache column is
  // mapped back to its Salesforce field through the describe; values are typed per field
  // (a bad literal is a 400, never a SOQL error).
  const columnToField = (col) => (fields || []).find((f) => sfFieldToColumn(f) === col) || null;
  if (callerFilters?.active) {
    const soqlFilters = callerFiltersToSoql(callerFilters, columnToField, soqlEscapeString);
    if (!soqlFilters.ok) return jsonResponse(soqlFilters.status, cors, soqlFilters.body);
    for (const c of soqlFilters.clauses) where += ` AND ${c}`;
  }

  // Exact total for the pager (aggregate COUNT(Id) returns one row {c:N}).
  let total = 0;
  try {
    const cnt = await sfQuery(`SELECT COUNT(Id) c FROM ${sfObject} WHERE ${where}`);
    total = Number(cnt?.[0]?.c ?? cnt?.[0]?.expr0 ?? 0) || 0;
  } catch (e) {
    // A COUNT that ran out of budget means Salesforce is stalled: stop here (→ 503) rather
    // than spend a second budget on the SELECT (2026-11-25).
    if (isUpstreamTimeout(e)) throw e;
    console.error("cold-cache count error:", e?.message || String(e), e?.sfBody ? String(e.sfBody).slice(0, 400) : "", `object=${sfObject}`);
  }

  // Order newest-first. SOQL has no COALESCE, so this rare cold path orders by the
  // LAST source in the chain — always the standard CreatedDate, which is never null
  // — rather than the coalesced expression. Canonical SF field name (safe to
  // interpolate), Id as the stable tiebreaker. Rows are cached immediately after,
  // so subsequent reads use the coalesced created_date column ordering.
  const orderField =
    createdDateSources?.[createdDateSources.length - 1] || "CreatedDate";
  const sfOffset = Math.min(offset, 2000); // SOQL OFFSET hard cap
  // ?sort= (D-080): created_date is the coalesced column, so it keeps orderField; any
  // other allowlisted column is its own Salesforce field. Unmappable, or a type SOQL
  // cannot ORDER BY (a multi-select picklist like Requested_Project_Types__c, a long text
  // area) → the default order rather than a SOQL error. A composite key (solar's
  // customer_name) is all-or-nothing: one unsortable column → the default order.
  let orderBy = `${orderField} DESC NULLS LAST, Id ASC`;
  if (sort) {
    const dir = sort.ascending ? "ASC" : "DESC";
    const sortFields = sort.columns.map((col) => {
      if (col === "created_date") return orderField;
      const f = columnToField(col);
      return f && !SOQL_UNSORTABLE_TYPES.has(f.type) ? f.name : null;
    });
    if (sortFields.every(Boolean)) orderBy = `${sortFields.map((n) => `${n} ${dir} NULLS LAST`).join(", ")}, Id ASC`;
  }
  const soql =
    `SELECT ${selectList} FROM ${sfObject} WHERE ${where} ` +
    `ORDER BY ${orderBy} LIMIT ${limit} OFFSET ${sfOffset}`;
  const sfRecords = await sfQuery(soql);

  const now = new Date().toISOString();
  const mappedRows = (sfRecords || []).map((rec) =>
    mapSfRecordToCacheRow(rec, selectFields, columnSet, {
      tenantId, tenantSlug, createdDateSources, now, cacheVersion: 1,
    })
  );
  if (mappedRows.length > 0) {
    try {
      const { error: upErr } = await supabase
        .from(cacheTable)
        .upsert(mappedRows, { onConflict: "sf_id" });
      if (upErr) console.error("cache upsert error (list cold):", upErr.message);
    } catch (e) {
      console.error("cache upsert threw (list cold):", e?.message || String(e));
    }
  }

  // SHADOW: every live-Salesforce list path lands here — the TEMP rep restrict, the
  // cold cache, and the missing-parent-column fallback — so this is the one emission
  // point for all three. `liveOld` marks that the old total is a SOQL COUNT while the
  // new one is a cache count, which is a real source of small differences and must not
  // be read as a widening.
  //
  // shadowFilters === null means the served query applied a narrowing the cache count
  // cannot reproduce; skip rather than log a number that answers a different question.
  if (shadow && shadowFilters !== null) {
    await shadow.list({
      path: shadowPath || "list.live.cold",
      liveOld: true,
      cacheTable,
      oldCount: mappedRows.length,
      oldTotal: total,
      filters: shadowFilters || [],
    });
  }
  return jsonResponse(200, cors, {
    source: "salesforce",
    count: mappedRows.length,
    total,
    limit,
    offset,
    hasMore: offset + mappedRows.length < total,
    records: mappedRows.map((r) => applyListProjection(projectRow(objectKey, access, r), listColumns)),
  });
}

// decodeValidForIndices and buildPicklistEntry live in lib/sf-describe.js since
// 2026-10-23 — the dealer shell decodes the same picklists with the same functions.

// --- PICKLIST metadata read ------------------------------------------------
// Returns the ordered picklist values for an allowlisted object's field, sourced
// from the Salesforce describe. When the field is a DEPENDENT picklist (its
// describe carries a controllerName pointing at another picklist), the response
// additionally exposes the controlling field and a controlling-value ->
// dependent-values mapping decoded from each entry's validFor bitmap.
//
// DELIBERATELY NOT TENANT-SCOPED: a field's picklist definition is org-wide
// metadata (identical for every Client__c) and contains no record data, so there
// is no Client__c / tenant filter here — that absence is intentional, not an
// oversight. A valid token is still required (enforced by the caller).
async function handlePicklistRead(ctx) {
  const { sfObject, objectKey, field, cors, shadow, enforceMeta, access } = ctx;

  // §3.1's meta row: a sales scope reaches picklists only for objects it can read. The
  // VALUES stay org-wide (§4.4's deliberate exception); this is the module gate only.
  // §4.4's field-level narrowing arrives with the Phase 4 manifest.
  if (enforceMeta === false) {
    return jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });
  }

  const meta = await getRawDescribe(sfObject);

  // Case-insensitive match on the SF field API name.
  const fieldDef = (meta.fields || []).find(
    (f) => f.name.toLowerCase() === String(field).toLowerCase()
  );
  if (!fieldDef) {
    return jsonResponse(404, cors, {
      error: "field_not_found",
      code: "FIELD_NOT_FOUND",
    });
  }
  if (fieldDef.type !== "picklist" && fieldDef.type !== "multipicklist") {
    return jsonResponse(400, cors, {
      error: "not_a_picklist",
      code: "NOT_A_PICKLIST",
    });
  }

  // §4.4: a sales role gets picklist metadata only for fields in its read ∪ edit set.
  // A field it cannot see must be indistinguishable from a field that does not exist,
  // so this is the SAME 404 an unknown field name gets — not a 403, which would confirm
  // the field exists and turn the describe into an enumeration oracle.
  const visibleFields = fieldsFor(objectKey, access);
  if (visibleFields && !visibleFields.read.has(fieldDef.name)) {
    return jsonResponse(404, cors, { error: "field_not_found", code: "FIELD_NOT_FOUND" });
  }

  // Preserve Salesforce's defined order exactly — do NOT sort. Inactive values
  // are included but flagged active:false so the frontend can show or hide them.
  const values = (fieldDef.picklistValues || []).map((pv) => ({
    label: pv.label,
    value: pv.value,
    active: pv.active === true,
    defaultValue: pv.defaultValue === true,
  }));

  // Existing flat shape — unchanged and always present (backward compatible).
  const body = {
    object: objectKey, // the short allowlist key the caller used (e.g. "solar")
    field: fieldDef.name, // canonical SF field API name
    values,
  };

  // --- Dependent-picklist enhancement --------------------------------------
  // A field is dependent when its describe names a controllerName. If that
  // controller resolves to a picklist field in the same describe, we build the
  // full controlling-value -> dependent-values mapping. Non-dependent fields
  // (e.g. Solar Stage__c) skip this entirely and keep the flat shape above, with
  // NO controllingField/dependencies keys — so existing callers are unaffected.
  const controllerName = fieldDef.controllerName || null;
  if (controllerName) {
    const controllingField = (meta.fields || []).find(
      (f) => f.name.toLowerCase() === controllerName.toLowerCase()
    );
    const controllerIsPicklist =
      !!controllingField &&
      (controllingField.type === "picklist" ||
        controllingField.type === "multipicklist");

    if (controllerIsPicklist) {
      // The controlling field's picklistValues define the index order the
      // validFor bitmaps refer to. Index i == controllingValues[i].
      const controllingValues = (controllingField.picklistValues || []).map(
        (pv) => pv.value
      );

      // Seed one ordered group per controlling value (SF order). A controlling
      // value with no valid dependents stays an empty array.
      const dependencies = {};
      for (const cv of controllingValues) dependencies[cv] = [];

      // Walk dependent values in SF-defined order so each group preserves that
      // order. An entry with missing/empty validFor decodes to [] -> it appears
      // in no group (valid for nothing), which is the intended treatment.
      for (const pv of fieldDef.picklistValues || []) {
        for (const i of decodeValidForIndices(pv.validFor)) {
          const cv = controllingValues[i];
          if (cv === undefined) continue; // bit past controlling range -> ignore
          dependencies[cv].push({ label: pv.label, value: pv.value });
        }
      }

      body.controllingField = controllingField.name; // canonical API name
      body.dependencies = dependencies;
    } else {
      // Controller exists but isn't a picklist (e.g. a checkbox). We can't build
      // a value->values map, so expose the controller name (so the frontend
      // knows the field is dependent) and keep only the flat values list.
      body.controllingField = controllingField
        ? controllingField.name
        : controllerName;
    }
  }

  // SHADOW: the MODULE gate only (§3.1's meta row). §4.4's field-level narrowing needs
  // the Phase 4 field manifest, which does not exist yet — the line says so rather than
  // implying this route is settled.
  await shadow.meta({ path: "meta.picklist" });
  return jsonResponse(200, cors, body);
}

// --- BATCH PICKLIST metadata read ------------------------------------------
// Returns ALL picklist/multipicklist fields and their options for an allowlisted
// object in ONE call (GET /sf/meta/{object}/picklists), so the edit UI can
// populate every dropdown from a single request.
//
// EFFICIENCY: a single (module-scope cached) describe fetch serves the whole
// batch — Salesforce is NOT called once per field.
//
// DELIBERATELY NOT TENANT-SCOPED: picklist definitions are org-wide describe
// metadata (identical for every Client__c) and carry no record data, so there is
// no Client__c / tenant filter here — that absence is intentional, not an
// oversight. A valid token is still required (enforced by the caller).
async function handlePicklistsRead(ctx) {
  const { sfObject, objectKey, cors, shadow, enforceMeta, access } = ctx;

  // Module gate -- see handlePicklistRead.
  if (enforceMeta === false) {
    return jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });
  }

  // One describe fetch for the whole object (cached across warm invocations).
  const meta = await getRawDescribe(sfObject);

  // Iterate ALL fields once; include every picklist/multipicklist. Keys are the
  // field API names; each entry is decoded from the same describe (no per-field
  // Salesforce call).
  // §4.4: for a sales role, only the fields in its read ∪ edit set. The VALUES stay
  // org-wide (the one deliberate exception to tenant scoping); what narrows is which
  // FIELDS appear at all, so an edit form cannot populate a dropdown for a field the
  // role is not allowed to see.
  const visibleFields = fieldsFor(objectKey, access);
  const picklists = {};
  for (const fieldDef of meta.fields || []) {
    if (fieldDef.type !== "picklist" && fieldDef.type !== "multipicklist") {
      continue;
    }
    if (visibleFields && !visibleFields.read.has(fieldDef.name)) continue;
    picklists[fieldDef.name] = buildPicklistEntry(fieldDef, meta);
  }

  // SHADOW: module gate only — see handlePicklistRead.
  await shadow.meta({ path: "meta.picklists" });
  return jsonResponse(200, cors, {
    object: objectKey, // the short allowlist key the caller used (e.g. "solar")
    picklists,
  });
}

// --- TENANT USERS lookup (GET /sf/users) -----------------------------------
// Returns the caller's tenant's ACTIVE Sundial_User__c records as a compact
// { id, name } list for populating lookup dropdowns (e.g. Sales Rep) in the
// frontend.
//
// TENANT ISOLATION IS MANDATORY: the query always filters Client__c = '<tenantId>'
// with tenantId derived ONLY from the verified token, so a caller can never see
// another tenant's users. The Client__c value is bound through soqlEscapeString.
//
// Direct tenant-scoped Salesforce read (NOT cache-first). This endpoint is
// low-frequency (only when opening a create/edit form) and returns a tiny
// {id,name} projection; a direct query keeps tenant correctness self-evident with
// no cache-mapping to reason about. (The sundial_user_cache is columnar per the
// object's fields; a bespoke display-name projection isn't worth a cache round-trip
// here.)

// The levels the portal labels as staff on a comment's author (harmon-crm
// isStaffAuthor): the tenant-scope levels plus Technician, whose scope is `tech` but
// who is Harmon staff all the same. Derived from TENANT_ACCESS_LEVELS so a level added
// to the scope table is staff here too, with no second list to drift.
export const STAFF_ACCESS_LEVELS = Object.freeze([...TENANT_ACCESS_LEVELS, "Technician"]);

/**
 * One Sundial_User__c record -> one GET /sf/users row. Name falls back to Email, then
 * Id, when the name fields are empty. supabaseUserId is null for a user with no
 * Supabase id set yet (the user is still returned).
 *
 * `staff` is a boolean on purpose: sales roles call this route (the @-mention list),
 * and the level NAME would tell a rep who the Admins are. Access_Level__c is read only
 * to compute it and is never returned. No other (sensitive) fields are returned.
 */
export function toUserRow(r) {
  const name =
    [r.First_Name__c, r.Last_Name__c].filter(Boolean).join(" ").trim() ||
    r.Email__c ||
    r.Id;
  return {
    id: r.Id,
    name,
    supabaseUserId: r.Supabase_User_Id__c ?? null,
    staff: STAFF_ACCESS_LEVELS.includes(r.Access_Level__c),
  };
}

async function handleUsersRead(ctx) {
  const { tenantId, cors, shadow, enforce } = ctx;
  const sfObject = OBJECT_ALLOWLIST.user.sfObject; // "Sundial_User__c"

  // §3.5. `none` is 403; a sales scope gets the union, not the tenant.
  if (enforce?.deny) {
    return jsonResponse(403, cors, { error: "forbidden", code: enforce.code || DENY.MODULE_FORBIDDEN });
  }

  // REQUIRED tenant filter: Client__c = '<esc tenantId>'. Active users only.
  // Supabase_User_Id__c is the field identity resolution maps a login to a
  // Sundial_User__c on (see lib/identity.js) — the caller needs it to @-mention
  // users against the Supabase-auth-id-keyed comment_mentions feed.
  // ENFORCE: the §3.5 union AND-ed into the existing tenant + active clauses. For
  // tenant scope userFilter returns the tenant clause alone, so this is a no-op there and
  // the query is character-for-character what it was.
  const accessClause = enforce ? ` AND (${enforce.soql})` : "";
  const soql =
    `SELECT Id, First_Name__c, Last_Name__c, Email__c, Supabase_User_Id__c, Access_Level__c FROM ${sfObject} ` +
    `WHERE Client__c = '${soqlEscapeString(tenantId)}' ` +
    `AND Active__c = true` +
    accessClause +
    ` ORDER BY Last_Name__c, First_Name__c`;
  const records = await sfQuery(soql);

  const users = (records || []).map(toUserRow);

  // SHADOW: the §3.5 union. The served SOQL is left EXACTLY as it was — the new count
  // comes from sundial_user_cache (which carries dealer_sf_id and access_level since
  // Phase 1) rather than from widening this query, so not one byte of the Salesforce
  // request changes.
  await shadow.users({ oldCount: users.length });
  return jsonResponse(200, cors, { users });
}

// --- handler ---------------------------------------------------------------
/**
 * Request timing (2026-11-09, the sundial-sf-query-errors alarm): one line as a request
 * starts — its route, so a request Lambda kills at 30 s is at least identified — and one
 * line when it ends with the time spent in each phase (identity = token verify + the
 * user read; the rest), logged only when a phase ran long (`SLOW_REQUEST_MS`) so a normal
 * day adds one short line per request. The 43 requests that tripped the alarm logged
 * nothing at all, which is what made them impossible to place.
 */
const SLOW_REQUEST_MS = 5000;
function requestTimer(event, store) {
  const t0 = Date.now();
  const marks = {};
  let last = t0;
  // The path with record ids blanked: a Salesforce id is a 15- or 18-character segment, and
  // the log carries routes, never records (the log-hygiene rule in shadow.test.js).
  const path = String(event?.rawPath || event?.path || "").split("/").map((s) => (/^[A-Za-z0-9]{15}([A-Za-z0-9]{3})?$/.test(s) ? "{id}" : s)).join("/");
  const route = `${event?.requestContext?.http?.method || event?.httpMethod || "GET"} ${path}`;
  console.log(JSON.stringify({ req: "start", route, cold: !globalThis.__sfQueryWarm }));
  globalThis.__sfQueryWarm = true;
  return {
    route,
    t0,
    // The phase now RUNNING (2026-11-25) — what the deadline line names. `mark` closes the
    // phase that just ended (its time goes in `phases`) and opens `next`.
    mark(name, next = null) {
      const now = Date.now();
      marks[name] = now - last;
      last = now;
      if (store && next) store.phase = next;
    },
    done(status) {
      const total = Date.now() - t0;
      if (total >= SLOW_REQUEST_MS) console.log(JSON.stringify({ req: "slow", route, status, totalMs: total, phases: marks }));
    },
  };
}

/**
 * The request deadline (2026-11-25, the second sundial-sf-query-errors alarm). For ~3.5
 * minutes a shared upstream stalled and 60 requests died at Lambda's 30 s with nothing
 * logged. Now a request gets at most REQUEST_DEADLINE_MS, and never later than
 * DEADLINE_MARGIN_MS before Lambda would kill it; then it stops waiting, logs ONE line and
 * answers 503 UPSTREAM_TIMEOUT. 26 s is under API Gateway's 29 s, so the 503 reaches the
 * browser. Per-call budgets (sf-query: SF_FETCH_TIMEOUT_MS 15000, SUPABASE_FETCH_TIMEOUT_MS
 * 10000) fit inside it, so a single stalled call usually fails first, by name.
 */
export const REQUEST_DEADLINE_MS = 26_000;
export const DEADLINE_MARGIN_MS = 2_500;
export function requestDeadlineMs(context) {
  const remaining = typeof context?.getRemainingTimeInMillis === "function" ? Number(context.getRemainingTimeInMillis()) : NaN;
  if (!Number.isFinite(remaining)) return REQUEST_DEADLINE_MS;
  return Math.max(0, Math.min(REQUEST_DEADLINE_MS, remaining - DEADLINE_MARGIN_MS));
}

/**
 * The ONE line an upstream timeout writes, whether the whole request ran out of time
 * (`cause: "deadline"`) or a single call ran out of its budget (`cause: "call"`) — so one
 * CloudWatch metric filter, `{ $.req = "deadline" }`, counts both. Route ids blanked; the
 * in-flight list is labels only (lib/upstream.js), never a URL or a record.
 */
function logUpstreamTimeout(cause, timer, store) {
  console.log(JSON.stringify({
    req: "deadline",
    cause,
    route: timer.route,
    phase: store.phase,
    elapsedMs: Date.now() - timer.t0,
    inflight: inflightSnapshot(store),
    timedOut: [...store.timedOut],
  }));
}

function upstreamTimeoutResponse(cors) {
  return jsonResponse(503, cors, { error: "upstream_timeout", code: "UPSTREAM_TIMEOUT" });
}

const DEADLINE = Symbol("deadline");

export const handler = async (event, context) => {
  const method =
    event?.requestContext?.http?.method || event?.httpMethod || "GET";
  const headers = normalizeHeaders(event?.headers);
  const cors = corsHeaders(headers["origin"]);

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: cors, body: "" };
  }
  // A FRESH store per request: the in-flight list and the timeouts are this request's
  // alone. Work a deadline cut off keeps its own (old) store, so when it resumes during a
  // later request its calls, finishes and errors never reach that request's line.
  const store = newRequestStore();
  return runWithRequest(store, async () => {
    const timer = requestTimer(event, store);
    store.phase = "identity";
    let deadlineTimer;
    const deadline = new Promise((resolve) => {
      deadlineTimer = setTimeout(() => resolve(DEADLINE), requestDeadlineMs(context));
    });
    const work = handleRequest({ event, method, headers, cors, timer, store });
    const res = await Promise.race([work, deadline]);
    clearTimeout(deadlineTimer);
    store.settled = true;
    if (res === DEADLINE) {
      logUpstreamTimeout("deadline", timer, store);
      timer.mark(store.phase);
      timer.done(503);
      return upstreamTimeoutResponse(cors);
    }
    // A route that caught the failure itself and answered 500 (the pipeline RPC, a cache
    // read it could not fall back from) after a call on THIS request ran out of budget:
    // the same 503 and the same line as a thrown timeout.
    if (res?.statusCode === 500 && store.timedOut.length > 0) {
      logUpstreamTimeout("call", timer, store);
      timer.mark("respond");
      timer.done(503);
      return upstreamTimeoutResponse(cors);
    }
    timer.mark("respond");
    timer.done(res?.statusCode ?? null);
    return res;
  });
};

async function handleRequest({ event, method, headers, cors, timer, store }) {
  if (method !== "GET") {
    return jsonResponse(405, cors, {
      error: "method_not_allowed",
      code: "METHOD_NOT_ALLOWED",
    });
  }

  try {
    const route = extractRoute(event);
    const { objectKey } = route;

    // Allowlist gate — caller can never reach an object outside this map. Applies
    // to every object-addressed route, including the meta picklist routes. "meta"
    // is a path segment, never an object, and is absent from OBJECT_ALLOWLIST, so
    // it can never resolve to a Salesforce object here. The /sf/users lookup is a
    // fixed literal route with no {object}, so it is exempt from this gate (it
    // targets Sundial_User__c directly and is still tenant-scoped below).
    const entry = objectKey ? OBJECT_ALLOWLIST[objectKey] : null;
    if (!entry && route.kind !== "users" && route.kind !== "search") {
      return jsonResponse(400, cors, {
        error: "unsupported_object",
        code: "OBJECT_NOT_ALLOWED",
      });
    }

    // Auth on every call (all routes). Tenant is derived ONLY from the verified
    // token. Identity errors map the same way for every read path.
    let identity;
    try {
      identity = await resolveIdentity(headers["authorization"]);
    } catch (err) {
      const mapped = mapIdentityError(err?.code);
      if (mapped) return jsonResponse(mapped.status, cors, mapped.body);
      throw err; // unexpected -> 500 below
    }
    timer.mark("identity", "prepare");

    const tenantId = identity.tenantId;
    const tenantSlug = identity.tenantSlug;
    // Without a resolved tenant we cannot scope safely — refuse rather than
    // run an unscoped record query. (Applies to the record read paths; the
    // picklist route below carries no tenant filter by design, but we still
    // require the token to resolve to a real, tenant-bearing portal user.)
    if (!tenantId) {
      return jsonResponse(403, cors, { error: "no_tenant", code: "NO_TENANT" });
    }

    // ACCESS MODEL SHADOW (D-064 Phase 2). Built once per request, AFTER identity is
    // resolved (it needs the AccessContext) and BEFORE the routes run. With
    // ACCESS_MODEL_MODE unset this is a frozen no-op object: no computation, no query,
    // no log line, and every call site below is inert.
    //
    // The Supabase client is passed as a FACTORY, not a client: the picklist and
    // /sf/users routes below return before the handler builds one, and shadow must not
    // be the reason a metadata request opens a database connection.
    // ACCESS MODEL ENFORCEMENT. `enforce` is null unless the mode is enforce, and every
    // site above treats null as "changed nothing" -- which is what keeps off and shadow
    // byte-identical to Phase 2.
    const accessMode = resolveMode();
    const enforcing = accessMode === MODES.ENFORCE;
    const access = identity.access;
    const enforce = enforcing
      ? objectKey
        ? resolveEnforceFilter(objectKey, access)
        : userFilter(access) // the literal /sf/users route carries no {object}
      : null;
    // The meta routes take the module gate only, not a row filter -- picklist metadata
    // has no rows. `undefined` (not false) when not enforcing, so the handlers can tell
    // "denied" from "not asked".
    const enforceMeta = enforcing && objectKey ? canReadObject(objectKey, access) : undefined;
    // ⚠️ NULL UNLESS ENFORCING, for the same reason `shared.access` is. The meta routes
    // return before `shared` is built, so they need their own copy of this rule — and
    // without it §4.4's field filter would narrow picklists under ACCESS_MODEL_MODE=shadow,
    // which is precisely the "shadow changes nothing" contract.
    const metaAccess = enforcing ? access : null;

    const shadow = createShadow({
      identity,
      objectKey,
      qs: event.queryStringParameters || {},
      supabase: getSupabaseClient,
    });
    // From here on the request is in its route (what the deadline line names as the phase;
    // the in-flight list says which upstream it was waiting on).
    timer.mark("prepare", `route:${route.kind}`);

    // META picklist route: org-wide metadata, NOT tenant-scoped (see
    // handlePicklistRead). Handled before Supabase/cache setup since it needs
    // neither the cache client nor the cache column set.
    if (route.kind === "picklist") {
      return await handlePicklistRead({
        sfObject: entry.sfObject,
        objectKey,
        field: route.field,
        cors,
        shadow,
        enforceMeta,
        access: metaAccess,
      });
    }

    // META batch picklists route: org-wide metadata, NOT tenant-scoped (see
    // handlePicklistsRead). Like the single-field route, handled before Supabase/
    // cache setup since it needs neither the cache client nor the column set.
    if (route.kind === "picklists") {
      return await handlePicklistsRead({
        sfObject: entry.sfObject,
        objectKey,
        cors,
        shadow,
        enforceMeta,
        access: metaAccess,
      });
    }

    // Tenant users lookup: /sf/users. Tenant-scoped (tenantId from the token,
    // already NO_TENANT-checked above). Needs no cache client / column set.
    if (route.kind === "users") {
      return await handleUsersRead({ tenantId, cors, shadow, enforce });
    }

    // Global search (2026-11-09): every object the header search shows, in ONE request.
    if (route.kind === "search") {
      return await handleGlobalSearch({
        supabase: await getSupabaseClient(),
        tenantId,
        access,
        enforcing,
        qs: event.queryStringParameters || {},
        cors,
        timer,
        store,
      });
    }

    // Pipeline counts (D-080): the same identity and the same `enforce` as the list, so
    // a scope the list would 403 is 403 here too.
    if (route.kind === "pipeline") {
      return await handlePipelineRead({
        supabase: await getSupabaseClient(),
        objectKey,
        tenantId,
        enforce,
        multi: readMulti(event, event.queryStringParameters || {}),
        cors,
      });
    }

    const supabase = await getSupabaseClient();
    const columnSet = await getCacheColumns(entry.cacheTable);

    const shared = {
      supabase,
      shadow,
      enforce,
      // ⚠️ NULL UNLESS ENFORCING. Every field-manifest helper treats a null/absent
      // access as "tenant scope, unrestricted", so with ACCESS_MODEL_MODE off or shadow
      // the projections are no-ops and Phase 4 changes nothing — the same property that
      // let Phase 2 and Phase 3 ship their code inert before the flip.
      access: enforcing ? access : null,
      // The short allowlist key, carried through so the shadow lines and lib/access agree
      // on what "object" means (both use the key, never the Salesforce object name).
      objectKey,
      sfObject: entry.sfObject,
      cacheTable: entry.cacheTable,
      columnSet,
      tenantId,
      tenantSlug,
      createdDateSources:
        CREATED_DATE_SOURCE[objectKey] ?? DEFAULT_CREATED_DATE_SOURCE,
      // Name columns + SF fields this object supports for ?q= search (null if none).
      searchFields: SEARCH_FIELDS[objectKey] ?? null,
      // Parent lookup backing ?parentId= related-list reads (null if this object
      // is not a child of anything — ?parentId= is then a 400, not ignored).
      parentFilter: PARENT_FILTER[objectKey] ?? null,
      cors,
    };

    const qs = event.queryStringParameters || {};
    // Cost columns (lib/cost-gate.js): always the caller's real access, whatever the mode.
    // Asked only for the two objects that carry cost, and a lib/access failure HIDES cost
    // (the safe side) instead of failing the read.
    let seesCost = true;
    if (COST_FIELDS[objectKey]) {
      try {
        seesCost = canAction(COSTING_READ, access) === true;
      } catch (e) {
        console.error("sf-query: cost gate failed, hiding cost:", e?.message || e);
        seesCost = false;
      }
    }

    if (route.kind === "single") {
      // ?full=true (exact, case-insensitive) opts into the all-fields, cache-
      // bypassing detail read. Any other value keeps existing cache-first behavior.
      const full = String(qs.full).toLowerCase() === "true";
      return hideCost(objectKey, await handleSingleRead({ ...shared, id: route.id, full }), seesCost);
    }
    // Repeated keys (f[stage]=A&f[stage]=B) survive ONLY in the multi-value map —
    // see caller-filters.js readMulti.
    const multi = readMulti(event, qs);
    const costKey = seesCost ? null : costFilterKey(objectKey, qs, event.multiValueQueryStringParameters || {});
    if (costKey) {
      return jsonResponse(403, cors, { error: "forbidden", code: COSTING_FORBIDDEN, field: costKey, message: "Only an Admin or Executive can filter or sort by a cost." });
    }
    return hideCost(objectKey, await handleListRead({ ...shared, qs, multi }), seesCost);
  } catch (err) {
    // Cut off by the deadline already: the browser has its 503 and the line is written.
    // This is old work finishing late (possibly during a later request) — say nothing.
    if (store.settled) return null;
    // A call that ran out of its budget (2026-11-25) — thrown with its own code, or a
    // Supabase {error} a route rethrew, or any error after a timeout on THIS request —
    // is a 503 with the same line as the overall deadline (cause "call").
    if (isUpstreamTimeout(err) || store.timedOut.length > 0) {
      logUpstreamTimeout("call", timer, store);
      return upstreamTimeoutResponse(cors);
    }
    // Salesforce's own words (sfBody) are what say WHICH query was bad (2026-11-09: two
    // weeks of "Salesforce query failed (400)" with no way to tell what was asked).
    console.error("sf-query unexpected error:", err?.message || String(err), err?.sfBody ? String(err.sfBody).slice(0, 400) : "");
    return jsonResponse(500, cors, { error: "server_error" });
  }
}
