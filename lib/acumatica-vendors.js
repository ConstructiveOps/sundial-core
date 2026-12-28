// The vendor picker's daily copy of Acumatica's vendor list (D-099 am. 3).
//
// sundial_acumatica_vendors is FOR THE PICKER ONLY: the chosen vendor is read live in Acumatica
// before any push, and a wrong vendor is fixed in Acumatica, never here.
//
// THE LIST IS NEVER WIPED. No row is ever deleted. A failed, empty or unreadable read writes
// nothing. A vendor missing from a good read is only marked inactive, and not even that when
// the read holds under 90% of the active vendors we already have (a short read, not a purge).
//
// TWO REQUESTS A DAY: one sign-in and one Vendor read (an expired sign-in adds one of each).
// A 406 is Acumatica refusing more load, so it is never answered with another call: see
// vendorRefreshBlock.
//
// Never logged or returned: a vendor id, a name or a class. Counts only.

export const VENDOR_TABLE = "sundial_acumatica_vendors";
export const VENDOR_TIMEOUT_MS = 60_000;
export const MIN_ACTIVE_SHARE = 0.9;
export const REFUSED_WAIT_MS = 60 * 60 * 1000;
const PAGE = 1000; // PostgREST's own page size
const WRITE_CHUNK = 500;
const ID_CHUNK = 200; // ids travel in the URL

const v = (f) => (f && typeof f === "object" && "value" in f ? f.value : f ?? null);
const text = (f) => String(v(f) ?? "").trim();

/** The one read. Throws on anything but a list. */
export async function pullAcumaticaVendors(getAcumaticaEntity) {
  const res = await getAcumaticaEntity("Vendor", { $select: "VendorID,VendorName,VendorClass,Status" }, { timeoutMs: VENDOR_TIMEOUT_MS });
  if (!res?.ok || !Array.isArray(res.data)) throw new Error(`Acumatica Vendor read failed: ${res?.status ?? "no answer"}`);
  return res.data;
}

/** Acumatica's records -> table rows. A record with no id or no status cannot be judged: counted, not written. */
export function buildVendorRows(raw, { tenant, syncedAt }) {
  const rows = new Map();
  const unreadable = [];
  for (const r of raw || []) {
    const id = text(r?.VendorID);
    const status = text(r?.Status);
    if (!id || !status) {
      unreadable.push(id || null);
      continue;
    }
    rows.set(id, { tenant, vendor_id: id, vendor_name: text(r.VendorName) || null, vendor_class: text(r.VendorClass) || null, status, is_active: status.toLowerCase() === "active", synced_at: syncedAt });
  }
  return { rows: [...rows.values()], unreadable };
}

/** Copy one good read into the table for one tenant. Throws (nothing written) on an empty or unreadable one. */
export async function syncVendorTable({ supabase, tenant, raw, syncedAt = new Date().toISOString() }) {
  if (!tenant) throw new Error("syncVendorTable: tenant is required");
  const { rows, unreadable } = buildVendorRows(raw, { tenant, syncedAt });
  if (!rows.some((r) => r.is_active)) throw new Error("Acumatica returned no active vendor: nothing written");

  const held = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from(VENDOR_TABLE).select("vendor_id").eq("tenant", tenant).eq("is_active", true).order("vendor_id").range(from, from + PAGE - 1);
    if (error) throw new Error(`${VENDOR_TABLE} read: ${error.message}`);
    held.push(...(data || []).map((r) => r.vendor_id));
    if ((data || []).length < PAGE) break;
  }

  for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
    const { error } = await supabase.from(VENDOR_TABLE).upsert(rows.slice(i, i + WRITE_CHUNK), { onConflict: "tenant,vendor_id" });
    if (error) throw new Error(`${VENDOR_TABLE} upsert: ${error.message}`);
  }

  const seen = new Set([...rows.map((r) => r.vendor_id), ...unreadable.filter(Boolean)]);
  const missing = held.filter((id) => !seen.has(id));
  const shortRead = held.length > 0 && held.length - missing.length < held.length * MIN_ACTIVE_SHARE;
  let markedInactive = 0;
  if (!shortRead) {
    for (let i = 0; i < missing.length; i += ID_CHUNK) {
      const ids = missing.slice(i, i + ID_CHUNK);
      const { error } = await supabase.from(VENDOR_TABLE).update({ is_active: false }).eq("tenant", tenant).in("vendor_id", ids);
      if (error) throw new Error(`${VENDOR_TABLE} mark inactive: ${error.message}`);
      markedInactive += ids.length;
    }
  }
  return { vendors: rows.length, active: rows.filter((r) => r.is_active).length, unreadable: unreadable.length, missing: missing.length, markedInactive, shortRead };
}

// The three shapes our own Acumatica errors take ("… read failed: 406", "… failed (406)").
const wasRefused = (run) => run?.ok === false && /failed(?:: | \()406\b/.test(String(run.error ?? ""));
const arizonaDay = (ms) => new Date(ms - 7 * 3600 * 1000).toISOString().slice(0, 10); // no daylight saving

/**
 * Should this run stay away from Acumatica? null = go; else the reason.
 *   - today's latest tax refresh was refused (406) and this is the scheduled run: skip the day;
 *   - any refusal in the last hour, tax or vendors: wait it out.
 * { force: true } on a manual run overrides both; the schedule can never force.
 * @param {Array<{ object, ok, error, started_at }>} runs recent cache_sync_runs of both tasks
 */
export function vendorRefreshBlock({ runs, scheduled, force, now }) {
  if (force && !scheduled) return null;
  const at = (r) => Date.parse(r.started_at);
  if (scheduled) {
    const tax = (runs || []).filter((r) => r.object === "taxzones" && arizonaDay(at(r)) === arizonaDay(now)).sort((a, b) => at(b) - at(a))[0];
    if (wasRefused(tax)) return "skipped: Acumatica refused this morning's tax refresh";
  }
  if ((runs || []).some((r) => wasRefused(r) && now - at(r) < REFUSED_WAIT_MS)) return "skipped: Acumatica refused a call within the last hour";
  return null;
}
