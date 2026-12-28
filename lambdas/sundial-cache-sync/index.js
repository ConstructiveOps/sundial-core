// sundial-cache-sync — scheduled incremental cache refresh (SystemModstamp watermarks).
//
// TRUSTED SERVER-SIDE INFRASTRUCTURE. There is NO per-request user or token: this
// runs system-wide across ALL tenants (typically on an EventBridge schedule, or
// invoked manually). It keeps the Supabase cache current for records changed
// DIRECTLY in Salesforce — changes the read-time freshness path can't catch for
// records nobody happens to view.
//
// MODES:
//   - incremental (default): CHANGED and NEW records since the per-object
//     SystemModstamp watermark (bounded first-run lookback). Meant for the
//     EventBridge schedule.
//   - full resync: invoke with { "mode": "full" } (optionally + { "object": ... })
//     to ignore the watermark window and pull EVERY record for the object(s).
//     Use this to backfill after a bulk data load whose records fall outside the
//     incremental window, or whenever the cache count has drifted below Salesforce.
//     Idempotent (upsert on sf_id) — safe to re-run.
//
//   - reconcile: invoke with { "mode": "reconcile" } (optionally + { "object": ... },
//     { "dryRun": true }, { "force": true }) to DELETE cache rows whose Salesforce
//     record no longer exists. MANUAL INVOKE ONLY — not on any schedule. This is the
//     only destructive mode here; see reconcileObject for the safety rails.
//
// Both sync modes follow the Salesforce query locator to exhaustion (via sfQueryPages),
// so a single run captures the whole result set rather than one 2000-row page — and
// each page is upserted before the next is fetched, never all held at once (D-087 R0).
//
// DELETES DO NOT PROPAGATE ON THE SYNC PATH — by construction. Both incremental and
// full are UPSERT-ONLY, and a deleted record simply stops appearing in the SOQL
// result, which is indistinguishable from "unchanged" to an upsert. A record deleted
// in Salesforce therefore lingers in the cache as a GHOST: still listed, still in
// `total`, until someone opens it and the read path 404s. `mode: "reconcile"` is the
// bulk sweep that removes them.
//
// TENANT CORRECTNESS: the Salesforce query is intentionally CROSS-TENANT (no
// Client__c filter) BY DESIGN — the job refreshes every tenant. Each row is then
// written under the Client__c that CAME FROM Salesforce on that record; the tenant
// key is never blanked or cross-assigned. Records with a null Client__c are
// skipped (never write a tenant-less cache row).
//
// Value-safety: never logs or returns tokens, secrets, key material, or record
// field data — only object keys, counts, statuses, and watermarks.
//
// NOTE: the cache-mapping and column-introspection helpers below deliberately
// MIRROR sundial-sf-query/index.js (same logic, kept in sync by hand) so this new
// Lambda stays isolated from the proven read Lambda. If a third consumer appears,
// promote these to a shared lib/ module.

import { getSalesforceToken, sfQuery, sfQueryPages } from "../../lib/salesforce.js";
import { getSupabaseClient, getSupabaseConfig } from "../../lib/supabase.js";
import { parentModstampPaths, incrementalWhere, readPath } from "../../lib/formula-parents.js";
import { getAcumaticaEntity } from "../../lib/acumatica.js";
import { pullAcumaticaTax, syncTaxTables, logNewZones } from "../../lib/tax-zones.js";
import { pullAcumaticaVendors, syncVendorTable, vendorRefreshBlock } from "../../lib/acumatica-vendors.js";
import { primaryTenantSlug } from "../../lib/tenant-guard.js";

// --- Object allowlist / map (mirrors sundial-sf-query) ---------------------
export const OBJECT_ALLOWLIST = {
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
  // Service Club (D-073).
  serviceplan: {
    sfObject: "Sundial_Service_Plan__c",
    cacheTable: "sundial_service_plan_cache",
  },
  membership: {
    sfObject: "Sundial_Membership__c",
    cacheTable: "sundial_membership_cache",
  },
  // Dealers (D-064 / D-085). A REPORTS-ONLY cache (D-089, Reporting R1b): report types join
  // it; it is deliberately NOT in sundial-sf-query's allowlist (the roster is an admin
  // lookup, served by sundial-user-admin straight from Salesforce).
  dealer: {
    sfObject: "Sundial_Dealer__c",
    cacheTable: "sundial_dealer_cache",
  },
};

const SF_API_VERSION = "v60.0";

// Ordered list of Salesforce fields that populate each object's `created_date`
// cache column (the list-ordering key: newest first) — the FIRST non-empty value
// wins (a COALESCE). Most objects use the standard CreatedDate; Solar prefers
// Contract_Date__c and falls back to CreatedDate (3,025 of 4,545 solar rows have no
// Contract_Date__c). Only applied when the cache table has a `created_date` column.
const CREATED_DATE_SOURCE = {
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
  dealer: ["CreatedDate"],
};
const DEFAULT_CREATED_DATE_SOURCE = ["CreatedDate"];

// First non-empty source value for a record (the COALESCE), or null.
function resolveCreatedDate(record, sources) {
  for (const name of sources || []) {
    const v = record[name];
    if (v != null && v !== "") return v;
  }
  return null;
}

// --- Sync tuning -----------------------------------------------------------
const SYNC_STATE_TABLE = "sundial_sync_state";
// One row per object per run (D-079). sundial-sf-query reads the latest ok incremental
// row per object to decide whether the cache is authoritative. Kept RUNS_RETENTION_DAYS.
const SYNC_RUNS_TABLE = "cache_sync_runs";
const RUNS_RETENTION_DAYS = 14;
// First-run backstop when an object has no stored watermark: only look back this
// far, so the first run is bounded (not an unbounded full-history scan). Chosen
// value: 24h. Trade-off noted in the runbook — records changed longer ago than
// this that were never viewed are picked up on their next SF change, or via reads.
const FIRST_RUN_LOOKBACK_MS = 24 * 60 * 60 * 1000; // 24 hours
// Chunk sizes for Supabase round-trips (keep URLs/payloads sane).
const UPSERT_CHUNK = 500;
const VERSION_FETCH_CHUNK = 500;

// --- Salesforce describe (module-scope cached per object, WITH TTL) --------
// TTL per D-045, added here by D-090 (2026-11-04): this Lambda runs every 5 minutes, so
// its container stays warm for hours. Without a TTL a describe taken before a field was
// DELETED in Salesforce kept the field in every SELECT — INVALID_FIELD on every sync of
// that object until the container recycled. Every other describe cache already had one.
const DESCRIBE_TTL_MS = 5 * 60 * 1000;
const rawDescribeCache = new Map(); // sfObject -> { meta, at }
const describeCache = new Map(); // sfObject -> { fields } (derived; cleared on refresh)
const EXCLUDED_FIELD_TYPES = new Set(["address", "location", "base64"]);

async function getRawDescribe(sfObject) {
  const cached = rawDescribeCache.get(sfObject);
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
  rawDescribeCache.set(sfObject, { meta, at: Date.now() });
  describeCache.delete(sfObject); // rebuild the derived field list from the fresh describe
  return meta;
}

async function getQueryableFields(sfObject) {
  // Re-check the raw describe's age first, so a stale derived list is never served.
  const meta = await getRawDescribe(sfObject);
  if (describeCache.has(sfObject)) return describeCache.get(sfObject);

  const fields = (meta.fields || [])
    .filter((f) => !EXCLUDED_FIELD_TYPES.has(f.type))
    .map((f) => ({ name: f.name, type: f.type }));

  const result = { fields };
  describeCache.set(sfObject, result);
  return result;
}

// --- Cache column introspection (module-scope cached, WITH TTL) ------------
// Same TTL as the describe (2026-11-05, the two new Solar fields): this container stays
// warm for hours, and a column list read before a column was ADDED kept the new column
// out of every sync until the container recycled — silently, since a missing column is
// simply not written. The spec and the per-table lists expire together, and a failed
// fetch is never cached.
const CACHE_COLUMNS_TTL_MS = DESCRIBE_TTL_MS;
let openApiSpec = null; // { promise, at }
const cacheColumnsCache = new Map(); // table -> cols (derived from the current spec)
async function getOpenApiSpec() {
  if (!openApiSpec || Date.now() - openApiSpec.at >= CACHE_COLUMNS_TTL_MS) {
    const promise = (async () => {
      const cfg = await getSupabaseConfig();
      const resp = await fetch(`${cfg.url}/rest/v1/`, {
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
        },
      });
      if (!resp.ok) throw new Error(`OpenAPI fetch failed (${resp.status})`);
      return resp.json();
    })();
    const entry = { promise, at: Date.now() };
    openApiSpec = entry;
    cacheColumnsCache.clear(); // derived lists belong to the old spec
    promise.catch(() => {
      if (openApiSpec === entry) openApiSpec = null;
    });
  }
  return openApiSpec.promise;
}

async function getCacheColumns(table) {
  const spec = await getOpenApiSpec(); // re-checks the spec's age first
  if (cacheColumnsCache.has(table)) return cacheColumnsCache.get(table);
  const def = spec?.definitions?.[table] || spec?.components?.schemas?.[table];
  const cols = new Set(def?.properties ? Object.keys(def.properties) : []);
  cacheColumnsCache.set(table, cols);
  return cols;
}

// --- SF record -> cache row mapping (mirrors sundial-sf-query) --------------
// EXPORTED for lib/access.test.js, which asserts that the column names in
// lib/access.js OBJECT_ACCESS are exactly what this function derives. Nothing else
// imports it and the runtime behaviour is unchanged -- a column name that drifts from
// this derivation is not an error anywhere, it is a column of nulls and a row filter
// that matches nothing, so it needs an assertion rather than a careful reading.
export function sfFieldToColumn(field) {
  let base = field.name.replace(/__c$/i, "").toLowerCase();
  if (field.type === "reference") base += "_sf_id";
  return base;
}

// Select ONLY cache-backed fields (+ Id + Client__c, always retained). When the
// cache table has a `created_date` column, also force-include EVERY created-date
// source field (e.g. Contract_Date__c, CreatedDate) — their own sfFieldToColumn
// names aren't cache columns, so they wouldn't otherwise be selected, but the
// mapper reads them to populate created_date (first non-empty wins).
function buildCacheSelect(fields, columnSet, createdDateSources) {
  const REQUIRED = new Set(["Id", "Client__c"]);
  const selectFields = fields.filter(
    (f) => REQUIRED.has(f.name) || columnSet.has(sfFieldToColumn(f))
  );
  for (const name of REQUIRED) {
    if (!selectFields.some((f) => f.name === name)) {
      const orig = fields.find((f) => f.name === name);
      if (orig) selectFields.push(orig);
    }
  }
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
  // Control columns are authoritative. TENANT values come from the RECORD'S OWN
  // Client__c (ctx.tenantId), passed per-record by the caller — never a global.
  row.sf_id = record.Id;
  if (columnSet.has("tenant_id")) row.tenant_id = ctx.tenantSlug ?? null;
  row.client_sf_id = ctx.tenantId; // isolation key (per-record)
  // List-ordering key: created_date = first non-empty source value (COALESCE of
  // e.g. Contract_Date__c, CreatedDate). Always written when the column exists
  // (null when all sources empty) so a batch's column set is consistent and a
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

// Batch-fetch existing cache_version for a set of sf_ids (keyed on the globally
// unique sf_id; no tenant filter needed for a version lookup). Chunked.
async function getExistingCacheVersions(supabase, table, sfIds) {
  const map = new Map();
  for (let i = 0; i < sfIds.length; i += VERSION_FETCH_CHUNK) {
    const chunk = sfIds.slice(i, i + VERSION_FETCH_CHUNK);
    const { data, error } = await supabase
      .from(table)
      .select("sf_id, cache_version")
      .in("sf_id", chunk);
    if (error) {
      // Treat as all-new (version 0). Not fatal to the sync.
      console.error(`cache-sync version prefetch error (${table}):`, error.message);
      continue;
    }
    for (const r of data || []) map.set(r.sf_id, r.cache_version ?? 0);
  }
  return map;
}

// --- Reconcile (delete-detection) tuning -----------------------------------
// Ids per SOQL `Id IN (...)`. The REST query endpoint is a GET, so the whole SOQL
// travels in the URL and Salesforce caps that around 16 KB. URL-encoding inflates
// each id to ~24 bytes ('a1Q...' -> %27a1Q...%27%2C), so 400 ids is ~9.6 KB — a
// deliberate margin under the cap. Raising this risks a 414/malformed query, not a
// slow one.
const RECONCILE_ID_CHUNK_SIZE = 400;
// Cache ids read per PostgREST request (its "Max Rows" ceiling; it silently
// truncates past this, so never raise without raising the dashboard setting too).
const RECONCILE_CACHE_PAGE = 1000;
// Ghost ids per DELETE. `.in()` serializes every id into the request URL.
const RECONCILE_DELETE_CHUNK = 500;
// SAFETY RAIL. If more than this fraction of an object's cache looks absent from
// Salesforce, something systemic is wrong — the integration user lost read access,
// the wrong object was targeted, a permission set changed — and the honest response
// is to refuse rather than empty the cache. Override per-run with { force: true }
// once the count has been eyeballed. A genuine ghost set is a handful of rows.
const RECONCILE_MAX_GHOST_RATIO = 0.2;
// ...but the ratio ALONE is the wrong test on a small cache: one ghost out of two
// rows is 50% and perfectly ordinary, and the roofing cache currently holds a single
// row where any ghost is 100%. The rail exists to catch a MASS wipeout, so it only
// engages once the absolute count is big enough to be alarming. Below this, a purge
// proceeds regardless of ratio.
const RECONCILE_MIN_GHOSTS_FOR_RATIO_GUARD = 25;

// Salesforce ids come in 15-char (case-sensitive) and 18-char (case-insensitive,
// 3-char checksum suffix) forms, and BOTH are valid for the same record. The cache
// may hold either depending on what wrote the row, and Salesforce always returns
// 18. Comparing on the first 15 characters is the correct normalization: those 15
// are the unique, case-sensitive key and the suffix is derived from them. The
// comparison stays case-SENSITIVE on purpose — two distinct records can differ only
// by case in the 15-char form, which is the very reason the 18-char form exists.
function idKey(id) {
  return String(id).slice(0, 15);
}

// Read every sf_id in a cache table, paged under PostgREST's row ceiling.
// Returns the ids AS STORED, so deletes can target the exact stored value.
async function fetchAllCacheIds(supabase, table) {
  const ids = [];
  for (let from = 0; ; from += RECONCILE_CACHE_PAGE) {
    const { data, error } = await supabase
      .from(table)
      .select("sf_id")
      .range(from, from + RECONCILE_CACHE_PAGE - 1);
    if (error) throw new Error(`cache id read failed (${table}): ${error.message}`);
    const batch = data || [];
    for (const r of batch) if (r.sf_id) ids.push(r.sf_id);
    if (batch.length < RECONCILE_CACHE_PAGE) break; // short read -> end of table
  }
  return ids;
}

// --- RECONCILE: purge cache rows whose Salesforce record no longer exists ----
// THE BLIND SPOT THIS CLOSES: both sync modes are UPSERT-ONLY. A record deleted in
// Salesforce is never removed from the cache by them, so it lingers as a "ghost" —
// still listed in the portal, still counted in `total` — until someone opens it and
// the read path 404s. Reconcile is the sweep that removes them in bulk.
//
// DIRECTION OF THE CHECK MATTERS. We ask Salesforce "which of THESE cache ids still
// exist" in batches, rather than pulling every Id and diffing. It costs more API
// calls, but it FAILS SAFE: if a batch errors, those ids are simply left alone. The
// diff approach would treat an incomplete Salesforce result as "everything is a
// ghost" and delete a live cache — an unacceptable failure mode for a destructive
// job.
//
// A record present in Salesforce under a DIFFERENT tenant is NOT a ghost — existence
// is the only test here. Tenant moves are the upsert path's job.
//
// Deliberately does NOT touch the sync watermark: reconcile is orthogonal to the
// incremental cursor and must never cause a window to be skipped.
async function reconcileObject(supabase, objectKey, { dryRun = false, force = false } = {}) {
  const entry = OBJECT_ALLOWLIST[objectKey];

  const cacheIds = await fetchAllCacheIds(supabase, entry.cacheTable);
  if (cacheIds.length === 0) {
    return {
      mode: "reconcile", status: "ok", cacheRows: 0, checked: 0,
      liveInSalesforce: 0, ghosts: 0, deleted: 0, soqlQueries: 0, dryRun,
    };
  }

  // Ask Salesforce which of these ids still exist, in URL-safe batches.
  const liveKeys = new Set();
  const unverifiedKeys = new Set(); // ids in a batch that errored — never deleted
  let soqlQueries = 0;
  for (let i = 0; i < cacheIds.length; i += RECONCILE_ID_CHUNK_SIZE) {
    const chunk = cacheIds.slice(i, i + RECONCILE_ID_CHUNK_SIZE);
    const quoted = chunk.map((id) => `'${String(id).replace(/'/g, "\\'")}'`).join(", ");
    try {
      // Plain query (NOT queryAll): a soft-deleted record sitting in the Recycle Bin
      // is gone from every read path, so it should be treated as a ghost.
      const rows = await sfQuery(`SELECT Id FROM ${entry.sfObject} WHERE Id IN (${quoted})`);
      soqlQueries++;
      for (const r of rows || []) liveKeys.add(idKey(r.Id));
    } catch (e) {
      soqlQueries++;
      console.error(
        `cache-sync reconcile: ${objectKey} batch at offset ${i} failed, leaving those ${chunk.length} id(s) alone:`,
        e?.message || String(e)
      );
      for (const id of chunk) unverifiedKeys.add(idKey(id));
    }
  }

  // A ghost is a cache id Salesforce did NOT return, and whose batch succeeded.
  const ghosts = cacheIds.filter(
    (id) => !liveKeys.has(idKey(id)) && !unverifiedKeys.has(idKey(id))
  );
  const checked = cacheIds.length - unverifiedKeys.size;

  const base = {
    mode: "reconcile",
    cacheRows: cacheIds.length,
    checked,
    unverified: unverifiedKeys.size,
    liveInSalesforce: liveKeys.size,
    ghosts: ghosts.length,
    soqlQueries,
    dryRun,
  };

  // Safety rail — refuse a MASS purge unless explicitly forced. Both conditions
  // must hold: a high proportion AND enough rows for that proportion to mean
  // anything (see RECONCILE_MIN_GHOSTS_FOR_RATIO_GUARD).
  const ratio = checked > 0 ? ghosts.length / checked : 0;
  if (
    !force &&
    ghosts.length >= RECONCILE_MIN_GHOSTS_FOR_RATIO_GUARD &&
    ratio > RECONCILE_MAX_GHOST_RATIO
  ) {
    console.error(
      `cache-sync reconcile: ${objectKey} — ${ghosts.length}/${checked} rows ` +
        `(${(ratio * 100).toFixed(1)}%) look absent from Salesforce, above the ` +
        `${(RECONCILE_MAX_GHOST_RATIO * 100).toFixed(0)}% safety threshold. REFUSING to delete. ` +
        `Verify the object and the integration user's access, then re-run with { "force": true } if correct.`
    );
    return { ...base, deleted: 0, status: "refused_ghost_ratio", ghostRatio: Number(ratio.toFixed(4)) };
  }

  if (ghosts.length === 0) return { ...base, deleted: 0, status: "ok" };
  if (dryRun) return { ...base, deleted: 0, status: "ok_dry_run", sampleGhosts: ghosts.slice(0, 20) };

  // Delete by the EXACT stored id so both 15- and 18-char rows are removed.
  let deleted = 0;
  for (let i = 0; i < ghosts.length; i += RECONCILE_DELETE_CHUNK) {
    const chunk = ghosts.slice(i, i + RECONCILE_DELETE_CHUNK);
    const { data, error } = await supabase
      .from(entry.cacheTable)
      .delete()
      .in("sf_id", chunk)
      .select("sf_id");
    if (error) {
      console.error(`cache-sync reconcile delete error (${objectKey}):`, error.message);
      return { ...base, deleted, status: "error", error: error.message };
    }
    deleted += (data || []).length;
  }

  console.log(
    `cache-sync reconcile: ${objectKey} purged ${deleted} ghost row(s) of ${cacheIds.length} cached.`
  );
  return { ...base, deleted, status: "ok" };
}

// --- Watermark state -------------------------------------------------------
async function readWatermark(supabase, objectKey) {
  const { data, error } = await supabase
    .from(SYNC_STATE_TABLE)
    .select("last_synced_modstamp")
    .eq("object_key", objectKey)
    .maybeSingle();
  if (error) {
    console.error(`cache-sync watermark read error (${objectKey}):`, error.message);
    return null;
  }
  return data?.last_synced_modstamp ?? null;
}

// Upsert the per-object run state. last_synced_modstamp is ONLY written when a
// non-null modstamp is supplied — on error we update run metadata but leave the
// watermark untouched so the next run retries the same window.
async function writeSyncState(supabase, objectKey, { modstamp, status, count }) {
  const row = {
    object_key: objectKey,
    last_run_at: new Date().toISOString(),
    last_run_status: status,
    last_run_count: count ?? 0,
  };
  if (modstamp != null) row.last_synced_modstamp = modstamp;
  const { error } = await supabase
    .from(SYNC_STATE_TABLE)
    .upsert(row, { onConflict: "object_key" });
  if (error) throw new Error(`sync-state write failed (${objectKey}): ${error.message}`);
}

// --- Run log (cache_sync_runs) — best-effort, never fails a sync -------------
async function recordRun(supabase, row) {
  try {
    const { error } = await supabase.from(SYNC_RUNS_TABLE).insert(row);
    if (error) console.error(`cache-sync: ${SYNC_RUNS_TABLE} insert error (${row.object}):`, error.message);
  } catch (e) {
    console.error(`cache-sync: ${SYNC_RUNS_TABLE} insert threw (${row.object}):`, e?.message || String(e));
  }
}

async function pruneRuns(supabase) {
  try {
    const cutoff = new Date(Date.now() - RUNS_RETENTION_DAYS * 86400 * 1000).toISOString();
    const { error } = await supabase.from(SYNC_RUNS_TABLE).delete().lt("started_at", cutoff);
    if (error) console.error(`cache-sync: ${SYNC_RUNS_TABLE} prune error:`, error.message);
  } catch (e) {
    console.error(`cache-sync: ${SYNC_RUNS_TABLE} prune threw:`, e?.message || String(e));
  }
}

// --- Parent-modstamp paths (cross-object formula columns, D-079) -------------
// Derived once per warm container per object from the describe — see
// lib/formula-parents.js for why. An uncoverable column is logged every cold start
// (scripts/check-cache-formula-coverage.mjs is the loud version).
const parentPathsCache = new Map();
async function getParentPaths(objectKey, sfObject, columnSet) {
  if (parentPathsCache.has(objectKey)) return parentPathsCache.get(objectKey);
  const meta = await getRawDescribe(sfObject);
  const result = await parentModstampPaths({
    sfObject,
    fields: meta.fields || [],
    isCached: (f) => !EXCLUDED_FIELD_TYPES.has(f.type) && columnSet.has(sfFieldToColumn(f)),
    describe: getRawDescribe,
  });
  for (const u of result.uncoverable) {
    console.warn(`cache-sync: ${objectKey}.${u.field} cannot be kept fresh by the sync: ${u.reason}`);
  }
  parentPathsCache.set(objectKey, result.paths);
  return result.paths;
}

// --- Per-object sync -------------------------------------------------------
// full=false (default): incremental — only records changed since the watermark
//   (or the bounded first-run lookback).
// full=true: FULL RESYNC — ignores the incremental window entirely and pulls
//   EVERY record for the object. Use this to backfill after a bulk load whose
//   records fall outside the incremental window, or whenever the cache count has
//   drifted below Salesforce. Still cross-tenant; each row's own Client__c drives
//   its cache tenant. Idempotent (upsert on sf_id), so it's safe to re-run.
async function syncObject(supabase, objectKey, { full = false } = {}) {
  const entry = OBJECT_ALLOWLIST[objectKey];
  const columnSet = await getCacheColumns(entry.cacheTable);

  // Graceful skip: an unknown/malformed cache table, or one missing the tenant
  // isolation key, cannot be safely written. No error — just skip.
  if (columnSet.size === 0 || !columnSet.has("client_sf_id")) {
    console.warn(
      `cache-sync: ${objectKey} cache table ${entry.cacheTable} has no usable columns (or no client_sf_id) — skipping.`
    );
    const status = "skipped_no_columns";
    await writeSyncState(supabase, objectKey, { modstamp: null, status, count: 0 });
    return { processed: 0, newWatermark: null, status };
  }

  const createdDateSources =
    CREATED_DATE_SOURCE[objectKey] ?? DEFAULT_CREATED_DATE_SOURCE;
  const { fields } = await getQueryableFields(entry.sfObject);
  const { selectFields } = buildCacheSelect(fields, columnSet, createdDateSources);

  // Sync SELECT = cache-backed fields + SystemModstamp (watermark) + Client__r.Name
  // (tenant slug for the tenant_id column). Dedupe so nothing is selected twice.
  // Incremental only: the parents whose change can move a cached formula column
  // (D-079). Their SystemModstamp is selected too, so the watermark can include it.
  const parentPaths = full ? [] : await getParentPaths(objectKey, entry.sfObject, columnSet);
  const names = selectFields.map((f) => f.name);
  const seen = new Set(names.map((n) => n.toLowerCase()));
  for (const extra of ["SystemModstamp", "Client__r.Name", ...parentPaths.map((p) => `${p}.SystemModstamp`)]) {
    if (!seen.has(extra.toLowerCase())) {
      names.push(extra);
      seen.add(extra.toLowerCase());
    }
  }
  const syncSelectList = names.join(", ");

  // Watermark, or the bounded first-run backstop (now - 24h). Normalized to an
  // ISO-8601 Z string, which is a valid unquoted SOQL dateTime literal.
  const stored = await readWatermark(supabase, objectKey);
  const watermarkIso = stored
    ? new Date(stored).toISOString()
    : new Date(Date.now() - FIRST_RUN_LOOKBACK_MS).toISOString();

  // CROSS-TENANT system query — NO Client__c filter BY DESIGN. Each record still
  // carries its own Client__c, which drives its cache row's tenant below.
  //
  // NO SOQL LIMIT in either mode: sfQueryPages follows nextRecordsUrl to exhaustion, so
  // a single run covers the WHOLE result set (all ~40k on a full resync, or the entire
  // changed window on an incremental run). This removes the old 2000-per-run cap AND the
  // tie bug where >2000 records sharing one SystemModstamp could be split across a page
  // boundary and partially skipped by the "> watermark" cursor.
  //   - full:        every record for the object (ignores the window).
  //   - incremental: only records changed since the watermark / first-run lookback,
  //     OR whose formula-feeding parent changed (incrementalWhere, D-079).
  //
  // STREAMED, PAGE BY PAGE (D-087 R0, 2026-10-30): each Salesforce page (up to 2,000
  // records) is mapped and upserted before the next page is fetched, then let go. With
  // the reporting-grade cache (~470 columns on solar) holding a whole full resync in
  // memory first was hundreds of MB. The watermark still moves only once, at the end,
  // and only if EVERY page's upsert succeeded: a failed page stops the run, leaves the
  // watermark where it was, and the next run re-reads the window — the pages already
  // written are upserts, so writing them again is harmless.
  //
  // ZERO-CHANGE RUN = ONE SOQL AND NO CACHE WRITE (pinned by sync-runs.test.js): an
  // empty first page writes nothing — no version read, no upsert. That is what makes a
  // 5-minute schedule cheap (D-079 runbook: objects × runs/day SOQL, nothing else).
  const soql = full
    ? `SELECT ${syncSelectList} FROM ${entry.sfObject} ORDER BY SystemModstamp ASC`
    : `SELECT ${syncSelectList} FROM ${entry.sfObject} ` +
      `WHERE ${incrementalWhere(watermarkIso, parentPaths)} ORDER BY SystemModstamp ASC`;

  // Max SystemModstamp across ALL returned records (incl. skipped null-tenant ones) so
  // the watermark can't stall on a window of tenant-less records. The parents'
  // modstamps count too, and an incremental watermark never moves BACKWARDS: a run that
  // only found parent-changed rows (whose own modstamps are old) must not rewind the
  // cursor and re-pull the window next time.
  let maxMs = full ? 0 : Date.parse(watermarkIso) || 0;
  const bump = (v) => {
    const ms = Date.parse(v);
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  };

  const nowIso = new Date().toISOString();
  const hasVersion = columnSet.has("cache_version");
  let fetched = 0;
  let processed = 0;
  let skipped = 0;
  let pagesWritten = 0;
  let writeOk = true;

  // A failed upsert is thrown out of the page callback to stop the paging; anything
  // else (a Salesforce error) propagates to the handler as before.
  class CacheWriteFailed extends Error {}

  async function writePage(records) {
    if (records.length === 0) return;
    fetched += records.length;
    for (const rec of records) {
      bump(rec.SystemModstamp);
      for (const p of parentPaths) bump(readPath(rec, `${p}.SystemModstamp`));
    }

    // Skip records with a null Client__c — never write a tenant-less cache row.
    const valid = [];
    for (const rec of records) {
      if (!rec.Client__c) {
        skipped++;
        continue;
      }
      valid.push(rec);
    }
    if (valid.length === 0) return;

    const versionMap = hasVersion
      ? await getExistingCacheVersions(supabase, entry.cacheTable, valid.map((r) => r.Id))
      : new Map();
    const rows = valid.map((rec) =>
      mapSfRecordToCacheRow(rec, selectFields, columnSet, {
        tenantId: rec.Client__c, // per-record isolation key straight from Salesforce
        tenantSlug: rec.Client__r?.Name ?? null, // human label only
        now: nowIso,
        cacheVersion: hasVersion ? (versionMap.get(rec.Id) ?? 0) + 1 : null,
        createdDateSources,
      })
    );

    // Idempotent upsert keyed on sf_id (chunked). A re-run of the same window is
    // harmless because these are upserts, not inserts.
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const chunk = rows.slice(i, i + UPSERT_CHUNK);
      let error;
      try {
        ({ error } = await supabase.from(entry.cacheTable).upsert(chunk, { onConflict: "sf_id" }));
      } catch (e) {
        console.error(`cache-sync upsert threw (${objectKey}):`, e?.message || String(e));
        throw new CacheWriteFailed();
      }
      if (error) {
        console.error(`cache-sync upsert error (${objectKey}):`, error.message);
        throw new CacheWriteFailed();
      }
    }
    processed += valid.length;
    pagesWritten++;
  }

  try {
    await sfQueryPages(soql, writePage);
  } catch (e) {
    if (!(e instanceof CacheWriteFailed)) throw e;
    writeOk = false;
  }

  if (skipped > 0) {
    console.warn(`cache-sync: ${objectKey} skipped ${skipped} record(s) with null Client__c.`);
  }

  if (fetched === 0) {
    await writeSyncState(supabase, objectKey, { modstamp: null, status: "ok", count: 0 });
    return { processed: 0, skipped: 0, fetched: 0, newWatermark: watermarkIso, status: "ok", mode: full ? "full" : "incremental" };
  }

  // Advance the watermark ONLY when every page wrote cleanly, and only to the DATA's own
  // max SystemModstamp (never "now") so nothing between the last record and now is
  // skipped. On a write failure, leave the watermark so the next run retries.
  if (writeOk) {
    const newWatermark = new Date(maxMs).toISOString();
    await writeSyncState(supabase, objectKey, {
      modstamp: newWatermark,
      status: "ok",
      count: processed,
    });
    return {
      processed,
      skipped,
      fetched,
      newWatermark,
      status: "ok",
      mode: full ? "full" : "incremental",
    };
  }

  await writeSyncState(supabase, objectKey, { modstamp: null, status: "error", count: 0 });
  return {
    processed: 0,
    skipped,
    fetched,
    pagesWritten, // pages upserted before the failure (harmless: re-read next run)
    newWatermark: watermarkIso, // unchanged
    status: "error",
    error: "cache_upsert_failed",
  };
}

// --- The tax tables (D-083) ------------------------------------------------
// Acumatica is a single-credential integration (D-078): the tables belong to the PRIMARY
// tenant. Injectable for the test (deps.pull / deps.sync / deps.today).
export async function runTaxZoneRefresh(supabase, event = {}, deps = {}) {
  const startedAt = new Date().toISOString();
  const tenant = primaryTenantSlug();
  const intervalMinutes = Number(event?.intervalMinutes);
  let result;
  try {
    const raw = await (deps.pull ?? (() => pullAcumaticaTax(getAcumaticaEntity)))();
    result = await (deps.sync ?? syncTaxTables)({ supabase, tenant, raw, today: deps.today ?? startedAt.slice(0, 10) });
    result.status = "ok";
  } catch (e) {
    result = { status: "error", error: e?.message || String(e) };
    console.error("cache-sync taxzones failed:", result.error);
  }
  await recordRun(supabase, {
    object: "taxzones",
    mode: "full",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    ok: result.status === "ok",
    rows_upserted: result.status === "ok" ? (result.zones || 0) + (result.taxes || 0) + (result.categories || 0) : 0,
    watermark: null,
    error: result.status === "ok" ? null : String(result.error).slice(0, 500),
    expected_interval_s: Number.isFinite(intervalMinutes) && intervalMinutes > 0 ? Math.round(intervalMinutes * 60) : null,
  });
  // Drift is a fact about Acumatica's setup (codes + descriptions only), logged every day so it stays visible.
  if (result.drift) console.log("cache-sync taxzones drift:", JSON.stringify(result.drift));
  // A retail city zone the city map has no entry for (San Tan Valley, …): info, so we notice.
  logNewZones(result.newZones);
  console.log("cache-sync taxzones:", JSON.stringify({ tenant, ...result, drift: undefined, newZones: undefined }));
  return { task: "taxzones", tenant, ...result };
}

// --- The vendor list (D-099) -----------------------------------------------
// The PO form's vendor picker. Primary tenant only (D-078), whatever the event says. One try:
// a failure is logged and tomorrow's run tries again. A manual run passes no intervalMinutes.
export async function runVendorRefresh(supabase, event = {}, deps = {}) {
  const started = deps.now ?? Date.now();
  const tenant = primaryTenantSlug();
  const intervalMinutes = Number(event?.intervalMinutes);
  const scheduled = Number.isFinite(intervalMinutes) && intervalMinutes > 0;
  let result;
  try {
    // Unreadable log = we cannot tell whether Acumatica just refused us, so we do not call it.
    const { data: runs, error } = await supabase.from(SYNC_RUNS_TABLE).select("object, ok, error, started_at")
      .in("object", ["taxzones", "vendors"]).order("started_at", { ascending: false }).limit(50);
    if (error) throw new Error(`run log read: ${error.message}`);
    const blocked = vendorRefreshBlock({ runs, scheduled, force: event?.force === true, now: started });
    if (blocked) result = { status: "skipped", error: blocked };
    else {
      const raw = await (deps.pull ?? (() => pullAcumaticaVendors(getAcumaticaEntity)))();
      result = { status: "ok", ...(await syncVendorTable({ supabase, tenant, raw })) };
    }
  } catch (e) {
    result = { status: "error", error: e?.message || String(e) };
  }
  if (result.status !== "ok") console.error(`cache-sync vendors ${result.status}:`, result.error);
  if (result.shortRead) console.warn("cache-sync vendors: the read held under 90% of the active vendors we have; none marked inactive.");
  await recordRun(supabase, {
    object: "vendors",
    mode: "full",
    started_at: new Date(started).toISOString(),
    finished_at: new Date().toISOString(),
    ok: result.status === "ok",
    rows_upserted: result.vendors ?? 0,
    watermark: null,
    error: result.status === "ok" ? null : String(result.error).slice(0, 500),
    expected_interval_s: scheduled ? Math.round(intervalMinutes * 60) : null,
  });
  console.log("cache-sync vendors:", JSON.stringify({ tenant, ...result }));
  return { task: "vendors", tenant, ...result };
}

// --- handler ---------------------------------------------------------------
// Suitable for an empty/scheduled EventBridge event (no input required). The two
// D-079 rules pass { "objects": [...], "intervalMinutes": 5 | 30 }. For manual
// testing, pass { "object": "solar" } to sync a single object; with neither, every
// allowlisted object is synced. One object's failure never aborts the others.
export const handler = async (event) => {
  const summary = { startedAt: new Date().toISOString(), objects: {} };

  let supabase;
  try {
    supabase = await getSupabaseClient();
  } catch (e) {
    console.error("cache-sync: failed to init Supabase client:", e?.message || String(e));
    return { ok: false, error: "SUPABASE_INIT_FAILED" };
  }

  // Preflight: the watermark state table MUST exist. We do NOT create it from
  // the Lambda — fail with a clear, actionable log instead.
  const probe = await supabase
    .from(SYNC_STATE_TABLE)
    .select("object_key")
    .limit(1);
  if (probe.error) {
    console.error(
      `cache-sync: '${SYNC_STATE_TABLE}' is unavailable — create it in Supabase before running ` +
        `(see the CREATE TABLE SQL in the sundial-cache-sync runbook). Detail: ${probe.error.message}`
    );
    return {
      ok: false,
      error: "SYNC_STATE_TABLE_MISSING",
      message: `Create the '${SYNC_STATE_TABLE}' table in Supabase before running this job.`,
      detail: probe.error.message,
    };
  }

  // THE TAX TABLES (D-083): { "task": "taxzones" } — its own EventBridge rule, once a day.
  // Not a Salesforce object: Acumatica's tax zones / rates / categories are copied into the
  // sundial_tax_* tables exactly as Acumatica holds them, so the rates the Service module
  // charges can never drift from the ones Harmon remits. One cache_sync_runs row per run
  // (object 'taxzones'); the drift report goes to the log, never record data.
  if (event?.task === "taxzones") return runTaxZoneRefresh(supabase, event);
  // THE VENDOR LIST (D-099): { "task": "vendors" }, daily, 20 minutes after the tax tables.
  if (event?.task === "vendors") return runVendorRefresh(supabase, event);

  // Which objects to sync? { "object": "customer" } for one, { "objects": [...] } for a
  // list (the two EventBridge rules pass their tier's list — D-079), else all.
  const requested = Array.isArray(event?.objects) ? event.objects : event?.object ? [event.object] : null;
  let objectKeys;
  if (requested) {
    const bad = requested.find((k) => !OBJECT_ALLOWLIST[k]);
    if (bad) {
      return { ok: false, error: "OBJECT_NOT_ALLOWED", object: bad };
    }
    objectKeys = requested;
  } else {
    objectKeys = Object.keys(OBJECT_ALLOWLIST);
  }

  // The schedule interval of the rule that invoked us (5 for the hot tier, 30 for the
  // rest). Recorded on each run row so sundial-sf-query judges an object by ITS OWN
  // schedule (healthy = finished within 3 × interval). Absent on a manual invoke.
  const intervalMinutes = Number(event?.intervalMinutes);
  const expectedIntervalS = Number.isFinite(intervalMinutes) && intervalMinutes > 0 ? Math.round(intervalMinutes * 60) : null;

  // FULL RESYNC toggle: { "mode": "full" } (or { "full": true }) ignores the
  // incremental watermark window and pulls EVERY record for each selected object.
  // Combine with { "object": "customer" } to full-resync one object. Safe to
  // re-run (idempotent upserts). Absent this flag, runs are incremental as before.
  const full = event?.mode === "full" || event?.full === true;

  // RECONCILE (delete-detection): { "mode": "reconcile" }, optionally with
  // { "object": ... }, { "dryRun": true } to report without deleting, and
  // { "force": true } to override the mass-purge safety rail.
  //
  // MANUAL INVOKE ONLY — deliberately NOT on any EventBridge schedule. It is the
  // only destructive path in this Lambda, and its API cost scales with cache size
  // (one SOQL per 400 cached rows: ~79 queries for the 31.6k customer cache, ~12
  // for solar). Adding it to a schedule is a decision to be made explicitly, not a
  // side effect of it existing.
  if (event?.mode === "reconcile") {
    summary.mode = "reconcile";
    summary.dryRun = event?.dryRun === true;
    for (const objectKey of objectKeys) {
      const startedAt = new Date().toISOString();
      try {
        summary.objects[objectKey] = await reconcileObject(supabase, objectKey, {
          dryRun: event?.dryRun === true,
          force: event?.force === true,
        });
      } catch (e) {
        const msg = e?.message || String(e);
        console.error(`cache-sync reconcile: object ${objectKey} failed:`, msg);
        summary.objects[objectKey] = { mode: "reconcile", deleted: 0, status: "error", error: msg };
      }
      const r = summary.objects[objectKey];
      await recordRun(supabase, {
        object: objectKey, mode: "reconcile", started_at: startedAt, finished_at: new Date().toISOString(),
        ok: String(r.status).startsWith("ok"), rows_upserted: 0, watermark: null,
        error: String(r.status).startsWith("ok") ? null : r.error || r.status, expected_interval_s: null,
      });
    }
    summary.finishedAt = new Date().toISOString();
    console.log("cache-sync reconcile summary:", JSON.stringify(summary));
    return summary;
  }

  summary.mode = full ? "full" : "incremental";

  // Per-object try/catch so one object's failure doesn't abort the rest.
  for (const objectKey of objectKeys) {
    const startedAt = new Date().toISOString();
    try {
      summary.objects[objectKey] = await syncObject(supabase, objectKey, { full });
    } catch (e) {
      const msg = e?.message || String(e);
      console.error(`cache-sync: object ${objectKey} failed:`, msg);
      summary.objects[objectKey] = { processed: 0, status: "error", error: msg };
      // Best-effort: record the error run without touching the watermark.
      try {
        await writeSyncState(supabase, objectKey, { modstamp: null, status: "error", count: 0 });
      } catch (stateErr) {
        console.error(
          `cache-sync: also failed to record error state for ${objectKey}:`,
          stateErr?.message || String(stateErr)
        );
      }
    }
    // One cache_sync_runs row per object per run, ok or not (D-079). A skipped object
    // (no cache table yet) is NOT ok: its cache cannot be authoritative.
    const r = summary.objects[objectKey];
    await recordRun(supabase, {
      object: objectKey,
      mode: full ? "full" : "incremental",
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      ok: r.status === "ok",
      rows_upserted: r.processed ?? 0,
      watermark: r.status === "ok" ? r.newWatermark ?? null : null,
      error: r.status === "ok" ? null : String(r.error || r.status).slice(0, 500),
      expected_interval_s: expectedIntervalS,
    });
  }
  await pruneRuns(supabase);

  summary.finishedAt = new Date().toISOString();
  console.log("cache-sync summary:", JSON.stringify(summary));
  return summary;
};
