// The vendor picker's daily copy (D-099 am. 3): two requests, never wiped, never retried after a
// 406. Every vendor here is invented; nothing reaches Acumatica or Supabase.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { buildVendorRows, syncVendorTable, vendorRefreshBlock, pullAcumaticaVendors, VENDOR_TABLE } from "./acumatica-vendors.js";

const AT = "2026-12-29T12:20:00.000Z";
const vendor = (id, status = "Active", extra = {}) => ({ VendorID: { value: id }, VendorName: { value: `Vendor ${id.trim()}` }, VendorClass: { value: "MATERIAL" }, Status: { value: status }, ...extra });
const many = (n) => Array.from({ length: n }, (_, i) => vendor(`V${String(i).padStart(4, "0")}`));

/** The vendors table: select pages at 1,000 like PostgREST; no delete exists, so none can happen. */
function fakeDb(rows = [], { failOn } = {}) {
  const db = { rows, writes: 0 };
  db.from = (table) => {
    assert.equal(table, VENDOR_TABLE);
    const filters = [];
    let op = "select", patch, range = [0, 999];
    const q = {
      select: () => q, order: () => q,
      range: (a, b) => ((range = [a, Math.min(b, a + 999)]), q),
      eq: (c, x) => (filters.push((r) => r[c] === x), q),
      in: (c, xs) => (assert.ok(xs.length <= 200), filters.push((r) => xs.includes(r[c])), q),
      update: (p) => ((op = "update"), (patch = p), q),
      upsert: (list, { onConflict }) => {
        assert.equal(onConflict, "tenant,vendor_id");
        op = "upsert"; patch = list;
        return q;
      },
      then: (res) => {
        if (failOn === op) return res({ data: null, error: { message: "down" } });
        const hit = db.rows.filter((r) => filters.every((f) => f(r)));
        if (op === "select") return res({ data: hit.sort((a, b) => (a.vendor_id < b.vendor_id ? -1 : 1)).slice(range[0], range[1] + 1), error: null });
        db.writes++;
        if (op === "update") hit.forEach((r) => Object.assign(r, patch));
        else for (const n of patch) {
          const cur = db.rows.find((r) => r.tenant === n.tenant && r.vendor_id === n.vendor_id);
          if (cur) Object.assign(cur, n); else db.rows.push({ ...n });
        }
        return res({ data: null, error: null });
      },
    };
    return q;
  };
  return db;
}
const active = (db, tenant = "harmon") => db.rows.filter((r) => r.tenant === tenant && r.is_active).map((r) => r.vendor_id);

test("rows: Acumatica's { value } shape, trimmed; only Active is offered; no id or no status is counted, not written", () => {
  const { rows, unreadable } = buildVendorRows([vendor(" V1 "), vendor("V2", "Inactive"), vendor("V3", "On Hold"), vendor("V4", ""), vendor(""), {}], { tenant: "harmon", syncedAt: AT });
  assert.deepEqual(rows.map((r) => [r.vendor_id, r.status, r.is_active]), [["V1", "Active", true], ["V2", "Inactive", false], ["V3", "On Hold", false]]);
  assert.deepEqual(rows[0], { tenant: "harmon", vendor_id: "V1", vendor_name: "Vendor V1", vendor_class: "MATERIAL", status: "Active", is_active: true, synced_at: AT });
  assert.deepEqual(unreadable, ["V4", null, null]);
});

test("a good read: new and changed vendors land; a missing one is marked inactive, never deleted; the demo's rows are not touched", async () => {
  const db = fakeDb([{ tenant: "conops-demo", vendor_id: "V0003", is_active: true }]);
  await syncVendorTable({ supabase: db, tenant: "harmon", raw: many(1500), syncedAt: AT });
  assert.equal(active(db).length, 1500);
  const raw = many(1500).filter((_, i) => i !== 3 && i !== 1200); // one on each page of the held list
  raw[0].VendorName.value = "Renamed";
  const r = await syncVendorTable({ supabase: db, tenant: "harmon", raw, syncedAt: AT });
  assert.deepEqual([r.vendors, r.missing, r.markedInactive, r.shortRead], [1498, 2, 2, false]);
  assert.equal(db.rows.length, 1501, "no row is ever deleted");
  assert.equal(active(db).length, 1498);
  assert.equal(db.rows.find((x) => x.vendor_id === "V0000").vendor_name, "Renamed");
  assert.deepEqual(active(db, "conops-demo"), ["V0003"]);
});

test("under 90% of the active vendors we hold: nothing is marked inactive; exactly 90% is a good read", async () => {
  const db = fakeDb();
  await syncVendorTable({ supabase: db, tenant: "harmon", raw: many(100) });
  const short = await syncVendorTable({ supabase: db, tenant: "harmon", raw: many(89) });
  assert.deepEqual([short.shortRead, short.missing, short.markedInactive], [true, 11, 0]);
  assert.equal(active(db).length, 100);
  const ok = await syncVendorTable({ supabase: db, tenant: "harmon", raw: many(90) });
  assert.deepEqual([ok.shortRead, ok.markedInactive], [false, 10]);
});

test("a vendor whose status could not be read keeps the row it has", async () => {
  const db = fakeDb();
  await syncVendorTable({ supabase: db, tenant: "harmon", raw: many(20) });
  const raw = many(20);
  raw[5].Status = null;
  const r = await syncVendorTable({ supabase: db, tenant: "harmon", raw });
  assert.deepEqual([r.unreadable, r.missing, active(db).length], [1, 0, 20]);
});

test("empty, all-inactive or status-less reads, and a list we cannot read: nothing is written", async () => {
  for (const raw of [[], many(3).map((v) => ({ ...v, Status: { value: "Inactive" } })), many(3).map(({ Status, ...v }) => v)]) {
    const db = fakeDb([{ tenant: "harmon", vendor_id: "KEEP", is_active: true }]);
    await assert.rejects(syncVendorTable({ supabase: db, tenant: "harmon", raw }), /no active vendor/);
    assert.deepEqual([db.writes, active(db)], [0, ["KEEP"]]);
  }
  const down = fakeDb([], { failOn: "select" });
  await assert.rejects(syncVendorTable({ supabase: down, tenant: "harmon", raw: many(2) }), /read: down/);
  assert.equal(down.writes, 0);
  await assert.rejects(syncVendorTable({ supabase: fakeDb(), raw: many(2) }), /tenant is required/);
});

test("when to stay away: today's tax refresh refused, or any refusal within the hour; force is for a person only", () => {
  const now = Date.parse("2026-12-29T12:20:00Z"); // 5:20 AM Arizona
  const run = (object, minutesAgo, error = null) => ({ object, ok: !error, error, started_at: new Date(now - minutesAgo * 60000).toISOString() });
  const go = (runs, o = {}) => vendorRefreshBlock({ runs, scheduled: true, force: false, now, ...o });
  const TAX = "Acumatica TaxZone read failed: 406";
  assert.equal(go([]), null);
  assert.equal(go([run("taxzones", 20)]), null);
  assert.match(go([run("taxzones", 20, TAX)]), /tax refresh/);
  assert.match(go([run("taxzones", 20, "Acumatica token request failed (406)")]), /tax refresh/);
  assert.equal(go([run("taxzones", 20, "Acumatica TaxZone read failed: 503")]), null, "another failure is no reason");
  assert.equal(go([run("taxzones", 24 * 60, TAX)]), null, "yesterday's is over");
  assert.match(go([run("taxzones", 70, TAX)]), /tax refresh/, "the scheduled run skips the day");
  assert.equal(go([run("taxzones", 70, TAX), run("taxzones", 65)]), null, "refused, then run again and fine");
  const manual = { scheduled: false };
  assert.match(go([run("vendors", 59, "Acumatica Vendor read failed: 406")], manual), /last hour/);
  assert.equal(go([run("vendors", 61, "Acumatica Vendor read failed: 406")], manual), null);
  assert.equal(go([run("vendors", 5, "Acumatica Vendor read failed: 406")], { scheduled: false, force: true }), null);
  assert.match(go([run("vendors", 5, "Acumatica Vendor read failed: 406")], { force: true }), /last hour/, "the schedule cannot force");
  assert.equal(go([run("vendors", 5, "skipped: Acumatica refused a call within the last hour")], manual), null, "a skip is not itself a refusal");
});

test("the real client: one sign-in + one Vendor read, no paging, a time limit on both; a 406 is one read and an error", async () => {
  mock.module("./secrets.js", { namedExports: { getSecret: async () => ({ base_url: "https://acumatica.invalid", client_id: "c", client_secret: "s", username: "u", password: "p" }) } });
  const { getAcumaticaEntity } = await import("./acumatica.js");
  const real = globalThis.fetch;
  const calls = [];
  let status = 200;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init.method, limited: init.signal instanceof AbortSignal });
    if (String(url).endsWith("/token")) return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }));
    return new Response(status === 200 ? JSON.stringify([vendor("V1")]) : "busy", { status });
  };
  try {
    assert.equal((await pullAcumaticaVendors(getAcumaticaEntity)).length, 1);
    assert.deepEqual(calls.map((c) => [c.method, c.limited]), [["POST", true], ["GET", true]]);
    const u = new URL(calls[1].url);
    assert.ok(u.pathname.endsWith("/Vendor"));
    assert.deepEqual([...u.searchParams], [["$select", "VendorID,VendorName,VendorClass,Status"]]);
    calls.length = 0;
    status = 406;
    await assert.rejects(pullAcumaticaVendors(getAcumaticaEntity), /^Error: Acumatica Vendor read failed: 406$/);
    assert.equal(calls.length, 1, "no retry");
    status = 200;
    calls.length = 0;
    await getAcumaticaEntity("TaxZone");
    assert.equal(calls[0].limited, false, "every other caller is unchanged");
  } finally {
    globalThis.fetch = real;
  }
});

test("a hung answer is cut off by the limit", async () => {
  const { getAcumaticaEntity } = await import("./acumatica.js");
  const real = globalThis.fetch;
  globalThis.fetch = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
  const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout does not hold the process open
  try {
    await assert.rejects(getAcumaticaEntity("Vendor", {}, { timeoutMs: 30 }), { name: "TimeoutError" });
  } finally {
    clearTimeout(keepAlive);
    globalThis.fetch = real;
  }
});
