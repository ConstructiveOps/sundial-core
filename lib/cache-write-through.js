// lib/cache-write-through.js — after a successful Salesforce PATCH, put the values just written
// into the cache row too (2026-12-18, Paige's "Service Bug Fixes" brief).
//
// WHY. sundial-sf-update used to flag the row `is_stale = true` and nothing else. sf-query reads
// honour the flag, but the dashboards and reports (sundial_report_run) read the cache columns as
// they are — so a work order closed in the portal stayed on "Work Orders untouched for two
// weeks" until the next 5-minute sync (SVC-00006, Dec 17). Writing the saved values fixes that.
//
// RULES.
//   - Only columns the generated report catalog maps from the saved sfFields (the catalog is the
//     list of real cache columns). Unknown fields are left to the sync.
//   - Blank ("" / undefined) becomes null — Salesforce stores a blank as null.
//   - A 15-character id is skipped: the cache holds 18-character ids, the sync puts it right.
//   - `is_stale` stays TRUE: the sync still re-reads the whole row (formulas, roll-ups,
//     LastModifiedDate). This is a head start, never the authority.
//   - job / estimate / servicecall also get `lastmodifieddate` = the save time, because the
//     untouched widget reads it ("touched" = the job's / estimate's last-modified).
//   - The customer's SALES stage (Stage__c → `stage`) is never written here: a change of that
//     column fires the dealer / rep push trigger (sql/sundial_stage_notify.sql), and a sync in
//     flight could flip it back and ring twice. Service_Stage__c is fine (no trigger). Solar is
//     not covered for the same reason (its stage trigger + created trigger).
//   - Best-effort: if Supabase refuses the values it retries with { is_stale: true } alone (the
//     old behaviour is the floor); nothing here throws or fails the save. Never logs a value.

import job from "./report-catalog/job.json" with { type: "json" };
import estimate from "./report-catalog/estimate.json" with { type: "json" };
import servicecall from "./report-catalog/servicecall.json" with { type: "json" };
import customer from "./report-catalog/customer.json" with { type: "json" };

const CATALOGS = { job, estimate, servicecall, customer };
/** The objects covered. Anything else gets the plain stale flag. */
export const WRITE_THROUGH_OBJECTS = Object.freeze(Object.keys(CATALOGS));
/** Salesforce fields never written through, per object (see RULES). */
export const WRITE_THROUGH_EXCLUDED = Object.freeze({ customer: Object.freeze(["Stage__c"]) });
/** Objects whose `lastmodifieddate` column is set to the save time. */
export const STAMP_MODIFIED_OBJECTS = Object.freeze(["job", "estimate", "servicecall"]);
// Control columns are never taken from a caller's field list, whatever the catalog says.
const CONTROL_COLUMNS = new Set(["sf_id", "client_sf_id", "tenant_id", "is_stale", "last_synced_at", "cache_version", "created_date", "display_name_sort", "lastmodifieddate"]);

const byObject = new Map();
function fieldMap(objectKey) {
  if (byObject.has(objectKey)) return byObject.get(objectKey);
  const cat = CATALOGS[objectKey];
  const m = new Map();
  for (const f of cat?.fields || []) if (f.sfField && f.column) m.set(f.sfField.toLowerCase(), f);
  byObject.set(objectKey, m);
  return m;
}

/** Whether the catalog has this column for the object (tests pin every mapping to it). */
export function catalogHasColumn(objectKey, column) {
  return (CATALOGS[objectKey]?.fields || []).some((f) => f.column === column);
}

function cellValue(f, v) {
  if (v === undefined || v === "") return { ok: true, value: null };
  if (v === null) return { ok: true, value: null };
  if (typeof v === "object") return { ok: false };
  if (f.type === "reference") {
    const id = String(v);
    return id.length === 18 ? { ok: true, value: id } : { ok: false }; // 15-char (or odd) ids: the sync
  }
  if (f.type === "number") {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? { ok: true, value: n } : { ok: false };
  }
  if (f.type === "boolean") {
    if (typeof v === "boolean") return { ok: true, value: v };
    if (v === "true" || v === "false") return { ok: true, value: v === "true" };
    return { ok: false };
  }
  return { ok: true, value: v };
}

/**
 * The cache patch for the fields a PATCH just wrote: { patch, columns, skipped } — or null when
 * the object is not covered. `patch` always carries is_stale: true.
 */
export function writeThroughPatch(objectKey, fields, { now = new Date() } = {}) {
  if (!CATALOGS[objectKey]) return null;
  const map = fieldMap(objectKey);
  const excluded = new Set((WRITE_THROUGH_EXCLUDED[objectKey] || []).map((x) => x.toLowerCase()));
  const patch = {};
  const skipped = [];
  for (const [name, v] of Object.entries(fields || {})) {
    const f = map.get(String(name).toLowerCase());
    if (!f || excluded.has(String(name).toLowerCase()) || CONTROL_COLUMNS.has(f.column)) {
      skipped.push(name);
      continue;
    }
    const c = cellValue(f, v);
    if (!c.ok) {
      skipped.push(name);
      continue;
    }
    patch[f.column] = c.value;
  }
  if (STAMP_MODIFIED_OBJECTS.includes(objectKey) && catalogHasColumn(objectKey, "lastmodifieddate")) {
    patch.lastmodifieddate = new Date(now).toISOString();
  }
  const columns = Object.keys(patch);
  patch.is_stale = true;
  return { patch, columns, skipped };
}

/**
 * Write the saved values into the cache row (tenant-scoped), falling back to the stale flag.
 * Returns { mode: "values" | "flag" | "failed", columns } and never throws.
 */
export async function writeThroughCache({ getSupabaseClient, table, objectKey, recordId, tenantId, fields, now = new Date(), log = console }) {
  const built = writeThroughPatch(objectKey, fields, { now });
  const patch = built && built.columns.length ? built.patch : { is_stale: true };
  let supabase;
  try {
    supabase = await getSupabaseClient();
  } catch (e) {
    log.error("cache write-through: no client:", e?.message || String(e));
    return { mode: "failed", columns: [] };
  }
  const run = async (p) => {
    try {
      const { error } = await supabase.from(table).update(p).eq("sf_id", recordId).eq("client_sf_id", tenantId);
      return error ? error.message || "error" : null;
    } catch (e) {
      return e?.message || String(e);
    }
  };
  const first = await run(patch);
  if (!first) return { mode: patch === built?.patch ? "values" : "flag", columns: patch === built?.patch ? built.columns : [] };
  if (patch !== built?.patch) {
    log.error("cache stale-flag error (update):", first);
    return { mode: "failed", columns: [] };
  }
  // Values refused (a type the column will not take, a column gone): today's behaviour.
  log.error(JSON.stringify({ cacheWriteThrough: "refused", table, columns: built.columns, error: first }));
  const second = await run({ is_stale: true });
  if (second) {
    log.error("cache stale-flag error (update):", second);
    return { mode: "failed", columns: [] };
  }
  return { mode: "flag", columns: [] };
}
