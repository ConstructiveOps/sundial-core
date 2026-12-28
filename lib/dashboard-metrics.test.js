// Tests for lib/dashboard-metrics.js (D-094) — every metric through the REAL engine: the
// generated catalog seed, sql/sundial_report_run.sql and lib/report-def.js on PGlite, the way
// sql/sundial_report_run.test.js runs it. So a metric's definitions are checked against the
// catalog and the function exactly as production runs them.
//
// Pinned (Tim's decisions, 2026-12-16):
//   - revenue = non-Void invoice totals by invoice date; a real 0 when there are none;
//   - average ticket = revenue ÷ distinct jobs invoiced; not available with no jobs;
//   - margin = lines of jobs whose newest non-Void invoice is in the period; cost missing =
//     blank or 0 on both costs; not available past 20% of line revenue without cost, and for a
//     viewer without service.costing.read (GATED) — never a number;
//   - hours = Complete calls start → end; a visit over 12 h left out and counted;
//   - untouched = open (not Invoiced / Paid / Closed, not archived) and nothing touched in 14 days
//     — job, estimate, call, invoice (void too) or comment;
//   - lead → appointment is a flow rate; appointment → sale counts Ran OR Completed, sold =
//     the customer's Sold Date; coverage under 20% is not available;
//   - CPL / CPA: spend prorated by day; gated dashboards.spend.read; no spend = not available;
//   - cycle time = the median; GP weighted by contract amount, split by D-085; labor vs budget
//     not available with no linked calls; the placeholders;
//   - a comparison that is not available leaves the period's value standing;
//   - the tenant: another tenant's rows never count.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { DASHBOARDS } from "../scripts/seed-dashboards.mjs";
import { makeEngine, METRICS, NotAvailable, median, hoursOf, salesSide } from "./dashboard-metrics.js";

const T = "a0Xdash00000001";
const OTHER = "a0Xother0000001";
const NOW = new Date("2026-12-16T17:00:00Z"); // 10 AM Dec 16 in Arizona
const DEC = { from: "2026-12-01", to: "2026-12-16" };
const NOV = { from: "2026-11-01", to: "2026-11-16" };
const ALL_GATES = ["service.costing.read", "dashboards.spend.read"];

const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role;`);
await db.exec(await readFile(new URL("../sql/2026-11-03_report_catalog.sql", import.meta.url), "utf8"));
const { rows: catRows } = await db.query(`select table_name, column_name, data_type from public.sundial_report_catalog order by 1, 2`);
const byTable = new Map();
for (const r of catRows) {
  if (!byTable.has(r.table_name)) byTable.set(r.table_name, []);
  byTable.get(r.table_name).push(r);
}
for (const [table, cols] of byTable) {
  await db.exec(`create table public.${table} (${cols.map((c) => `${JSON.stringify(c.column_name)} ${c.data_type}`).join(", ")}, client_sf_id text)`);
}
await db.exec(await readFile(new URL("../sql/sundial_report_run.sql", import.meta.url), "utf8"));

let seq = 0;
async function ins(table, row, tenant = T) {
  const r = { sf_id: `X${++seq}`, client_sf_id: tenant, ...row };
  const keys = Object.keys(r);
  await db.query(`insert into public.${table} (${keys.map((k) => JSON.stringify(k)).join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")})`, keys.map((k) => r[k]));
  return r.sf_id;
}

// --- fixtures -----------------------------------------------------------------------------------
// Jobs J1 (two December invoices, one Void), J2 (November), J3 (open, untouched), J4 (open,
// touched by a comment), J5 (archived), J6 (Invoiced — not "open" for the untouched list).
const job = (sf_id, extra = {}) => ins("sundial_service_job_cache", { sf_id, name: sf_id, status: "Scheduled", archived: false, created_date: "2026-09-01T12:00:00Z", lastmodifieddate: "2026-09-01T12:00:00Z", ...extra });
await job("J1", { status: "Paid", lastmodifieddate: "2026-12-10T12:00:00Z" });
await job("J2", { status: "Paid" });
await job("J3", { status: "Scheduled" });
await job("J4", { status: "New" });
await job("J5", { status: "New", archived: true });
await job("J6", { status: "Invoiced" });
await job("J7", { status: "Triaging", lastmodifieddate: "2026-12-14T12:00:00Z" });
await ins("sundial_job_comment_activity", { job_sf_id: "J4", created_at: "2026-12-12T12:00:00Z" });
await ins("sundial_estimate_cache", { sf_id: "E1", name: "EST-1", service_job_sf_id: "J1", lastmodifieddate: "2026-09-01T12:00:00Z" });
await ins("sundial_estimate_cache", { sf_id: "E2", name: "EST-2", service_job_sf_id: "J2", lastmodifieddate: "2026-09-01T12:00:00Z" });
const inv = (job_id, total, invoice_date, status = "Paid", created = invoice_date) =>
  ins("sundial_service_invoice_cache", { name: `${job_id}-INV`, service_job_sf_id: job_id, total, invoice_date, status, created_date: `${created}T12:00:00Z`, lastmodifieddate: `${created}T12:00:00Z` });
await inv("J1", 1000, "2026-12-03");
await inv("J1", 500, "2026-12-05", "Void", "2026-12-06"); // the newest, but Void
await inv("J2", 300, "2026-11-10");
// Another tenant's invoice on the same job id: never counted.
await ins("sundial_service_invoice_cache", { name: "X-INV", service_job_sf_id: "J1", total: 99999, invoice_date: "2026-12-04", status: "Paid", created_date: "2026-12-04T12:00:00Z" }, OTHER);
// Calls on J1: 2 h and 3 h Complete, a 13 h Complete (left out), a Cancelled one.
const call = (jobId, start, end, status = "Complete", extra = {}) => ins("sundial_service_call_cache", { name: "SC", sundial_service_job_sf_id: jobId, actual_start: start, actual_end: end, status, lastmodifieddate: "2026-09-01T12:00:00Z", ...extra });
await call("J1", "2026-12-02T15:00:00Z", "2026-12-02T17:00:00Z");
await call("J1", "2026-12-03T15:00:00Z", "2026-12-03T18:00:00Z");
await call("J1", "2026-12-04T01:00:00Z", "2026-12-04T14:00:00Z");
await call("J1", "2026-12-05T15:00:00Z", "2026-12-05T23:00:00Z", "Cancelled");
await call("J2", "2026-11-09T15:00:00Z", "2026-11-09T16:00:00Z");
// Lines: J1 (December): $1,000 of revenue, $900 with cost (cost 400), $100 without.
const line = (est, total, qty, labor, material) => ins("sundial_service_line_cache", { name: "L", estimate_sf_id: est, line_total: total, quantity: qty, unit_labor_cost: labor, unit_material_cost: material, stage: "Approved" });
await line("E1", 900, 2, 150, 50);
await line("E1", 100, 1, null, 0);
// J2 (November): $300, all without cost → not available.
await line("E2", 300, 1, 0, null);
// Customers.
const cust = (row, tenant = T) => ins("sundial_customer_cache", { name: "C", ...row }, tenant);
await cust({ lead_date: "2026-12-02", lead_source: "Google" });
await cust({ lead_date: "2026-12-03", lead_source: "Google", appointment_set_date: "2026-12-05" });
await cust({ lead_date: "2026-12-04", lead_source: null });
await cust({ lead_date: "2026-12-05", lead_source: "Referral" });
await cust({ appointment_set_date: "2026-12-06" });
await cust({ lead_date: "2026-11-03", lead_source: "Google" });
await cust({ lead_date: "2026-12-03", lead_source: "Google" }, OTHER);
// Appointments in December: 5 held, 2 marked (Ran; Completed), 1 of them sold.
await cust({ appointment_datetime: "2026-12-03T17:00:00Z", appointment_ran: true, sold_date: "2026-12-10" });
await cust({ appointment_datetime: "2026-12-04T17:00:00Z", appointment_ran: false, appointment_status: "Completed" });
await cust({ appointment_datetime: "2026-12-05T17:00:00Z", appointment_ran: false, appointment_status: "Set" });
await cust({ appointment_datetime: "2026-12-06T17:00:00Z", appointment_ran: false, appointment_status: "No-Show" });
await cust({ appointment_datetime: "2026-12-07T17:00:00Z", appointment_ran: false });
// November: 10 appointments, 1 marked — 10% coverage, under 20%.
for (let i = 0; i < 10; i++) await cust({ appointment_datetime: `2026-11-0${(i % 9) + 1}T17:00:00Z`, appointment_ran: i === 0 });
// Dealers and solar.
await ins("sundial_dealer_cache", { sf_id: "DI", name: "Harmon In-House", is_internal: true });
await ins("sundial_dealer_cache", { sf_id: "DD", name: "Desert Dealer", is_internal: false });
const sc = await cust({ name: "Old Customer", createddate: "2026-05-01T12:00:00Z", lead_source: "Referral" });
const sc2 = await cust({ name: "New Customer", createddate: "2026-10-01T12:00:00Z", lead_source: "Google" });
const solar = (row) => ins("sundial_solar_cache", { project_name: "P", created_date: "2026-05-01T12:00:00Z", ...row });
await solar({ contract_date: "2026-12-02", contract_amount: 10000, gp_percent_no_comm: 30, gp_percent_with_comm: 20, dealer_sf_id: "DI", sundial_customer_sf_id: sc2 });
await solar({ contract_date: "2026-12-03", contract_amount: 30000, gp_percent_no_comm: 10, gp_percent_with_comm: 5, dealer_sf_id: "DD", sundial_customer_sf_id: sc2 });
await solar({ contract_date: "2026-12-04", contract_amount: 20000, gp_percent_no_comm: 20, gp_percent_with_comm: 15, sales_company_harmon_solar_or_third: "Harmon Solar", sundial_customer_sf_id: sc });
await solar({ contract_date: "2026-12-05", contract_amount: 5000, sundial_customer_sf_id: sc }); // no budget
await solar({ contract_date: "2026-12-06", contract_amount: 8000, gp_percent_no_comm: 40, gp_percent_with_comm: 30, sundial_customer_sf_id: sc2 }); // after the cutover, no dealer → unattributed
// Installs: 3 in December (spans 30, 50, 100 days) + one with no contract date.
await solar({ contract_date: "2026-11-01", install_complete: "2026-12-01" });
await solar({ contract_date: "2026-10-12", install_complete: "2026-12-01" });
await solar({ contract_date: "2026-08-31", install_complete: "2026-12-09" });
await solar({ contract_date: null, install_complete: "2026-12-10" });
// The open pipeline (no contract or install dates, so the figures above are untouched). Today
// is Dec 16 in Arizona, so "no change in 14 days" = last modified before Dec 2 (Arizona).
await solar({ project_name: "Audit job", stage: "Audit", lastmodifieddate: "2026-11-01T12:00:00Z", sundial_customer_sf_id: sc });
await solar({ project_name: "Permit job", stage: "Permit Submitted", lastmodifieddate: "2026-11-20T12:00:00Z" });
await solar({ project_name: "Edge in", stage: "Design Ordered", lastmodifieddate: "2026-12-02T06:00:00Z" }); // Dec 1, 11 PM Arizona
await solar({ project_name: "Edge out", stage: "Design Received", lastmodifieddate: "2026-12-02T08:00:00Z" }); // Dec 2, 1 AM Arizona
await solar({ project_name: "Busy job", stage: "Scheduling", lastmodifieddate: "2026-12-10T12:00:00Z" });
await solar({ project_name: "Billing job", stage: "Billing", lastmodifieddate: "2026-10-01T12:00:00Z" }); // open, but not "untouched"
await solar({ project_name: "Closeout job", stage: "Billing Complete - Pending Closeout", lastmodifieddate: "2026-10-01T12:00:00Z" });
await solar({ project_name: "Old stage job", stage: "Retired Stage", lastmodifieddate: "2026-12-12T12:00:00Z" });
await solar({ project_name: "Archived job", stage: "Archive", lastmodifieddate: "2026-01-01T12:00:00Z" });
await solar({ project_name: "Done job", stage: "PTO Approval Granted", lastmodifieddate: "2026-01-01T12:00:00Z" });
// Memberships: 2 active; one started and one cancelled in December.
await ins("sundial_membership_cache", { name: "M1", status: "Active", started_at: "2026-12-02T12:00:00Z" });
await ins("sundial_membership_cache", { name: "M2", status: "Active", started_at: "2026-05-02T12:00:00Z" });
await ins("sundial_membership_cache", { name: "M3", status: "Cancelled", started_at: "2026-03-02T12:00:00Z", cancelled_at: "2026-12-08T12:00:00Z" });
await ins("sundial_membership_cache", { name: "MX", status: "Active" }, OTHER);
// Spend: December $3,100 on Google, $620 on Referral; November $3,000 on Google.
await ins("sundial_marketing_spend", { month: "2026-12-01", lead_source: "Google", amount: 3100 });
await ins("sundial_marketing_spend", { month: "2026-12-01", lead_source: "Referral", amount: 620 });
await ins("sundial_marketing_spend", { month: "2026-11-01", lead_source: "Google", amount: 3000 });

// --- helpers --------------------------------------------------------------------------------------
const rpc = async (wire, tenant = T) => (await db.query(`select public.sundial_report_run($1, $2::jsonb) as r`, [tenant, JSON.stringify(wire)])).rows[0].r;
const countingPoExists = (tenant) => async () => (await db.query("select 1 from public.sundial_po_cache where client_sf_id = $1 and status in ('Synced','Received','Paid','Closed') limit 1", [tenant])).rows.length > 0;
const engine = (heldGates = ALL_GATES, tenant = T, extra = {}) => makeEngine({ rpc: (w) => rpc(w, tenant), heldGates, now: NOW, today: "2026-12-16", countingPoExists: countingPoExists(tenant), ...extra });
const compute = (key, { gates, compare = NOV, current = DEC, options = {}, tenant } = {}) =>
  METRICS[key].compute(engine(gates, tenant), { current, compare }, options);
async function notAvailable(key, code, opts) {
  await assert.rejects(compute(key, opts), (e) => {
    assert.ok(e instanceof NotAvailable, e?.message);
    assert.equal(e.code, code);
    assert.ok(e.reason.length > 0);
    return true;
  });
}

// --- service --------------------------------------------------------------------------------------
test("revenue: non-Void invoices by invoice date; compared; another tenant's never counts; a real 0", async () => {
  const r = await compute("service.revenue");
  assert.equal(r.value, 1000);
  assert.deepEqual(r.detail, { invoices: 1 });
  assert.equal(r.compareValue, 300);
  assert.equal(r.delta, 700);
  assert.equal(r.deltaPct, 233.3);
  const none = await compute("service.revenue", { current: { from: "2026-01-01", to: "2026-01-31" }, compare: null });
  assert.equal(none.value, 0);
  assert.equal(none.compareValue, undefined);
});

test("revenue trend: 12 months ending with the period's month, empty months 0", async () => {
  const r = await compute("service.revenue_trend");
  assert.equal(r.series.length, 12);
  assert.deepEqual(r.series[0], { period: "2026-01", from: "2026-01-01", value: 0 });
  assert.deepEqual(r.series.slice(-2).map((x) => x.value), [300, 1000]);
});

test("average ticket: revenue ÷ distinct jobs invoiced; none = not available", async () => {
  const r = await compute("service.average_ticket");
  assert.equal(r.value, 1000);
  assert.equal(r.compareValue, 300);
  await notAvailable("service.average_ticket", "NO_DENOMINATOR", { current: { from: "2026-01-01", to: "2026-01-31" }, compare: null });
});

test("gross margin: costed lines only, coverage shown; >20% revenue without cost is not available; GATED without the cost action", async () => {
  // December: 10% of revenue lacks cost (allowed). Costed: $900 revenue, 2 × (150 + 50) = $400 cost → 55.6%.
  const r = await compute("service.gross_margin");
  assert.equal(r.value, 55.6);
  assert.equal(r.coverage.ratio, 0.9);
  assert.match(r.coverage.label, /90% of line revenue has a cost \(1 of 2 lines\)/);
  // November: all of it lacks cost → the comparison is not available, the value stands.
  assert.equal(r.compareValue, null);
  assert.match(r.compareReason, /100% of this period's line revenue has no cost/);
  await notAvailable("service.gross_margin", "LOW_COVERAGE", { current: NOV, compare: null });
  await notAvailable("service.gross_margin", "GATED", { gates: [] });
  await assert.rejects(compute("service.gross_margin", { gates: [] }), /limited to Admin and Executive/);
});

test("gross margin with purchase orders, on the engine (D-099): only counting POs of jobs invoiced in the period; another tenant's never; the drill's second list is those POs", async () => {
  const before = await compute("service.gross_margin", { compare: null });
  assert.deepEqual([before.detail.poCount, before.detail.uncoveredPos], [0, 0]);
  const po = (sf_id, job_id, status, net_amount, tenant = T) => ins("sundial_po_cache", { sf_id, name: sf_id, service_job_sf_id: job_id, status, net_amount, vendor_name: "Example Supply" }, tenant);
  await po("PO1", "J1", "Synced", 90);
  await po("PO2", "J1", "Draft", 5000);
  await po("PO3", "J2", "Paid", 7000); // November's job
  await po("PO4", "J3", "Paid", 8000); // no invoice at all
  await po("PO5", "J1", "Paid", 9000, OTHER);
  await db.query("update public.sundial_service_line_cache set covered_by_po_sf_id = 'PO1' where estimate_sf_id = 'E1' and line_total = 100");
  try {
    const r = await compute("service.gross_margin", { compare: null });
    // Costed now: 900 + 100 = 1,000 revenue; 400 + 90 = 490 cost → 51%.
    assert.equal(r.value, 51);
    assert.equal(r.coverage.ratio, 1);
    assert.deepEqual([r.detail.poCount, r.detail.poCost, r.detail.uncoveredPos, r.detail.uncoveredPoCost], [1, 90, 0, 0]);
    const d = drillFor("service.gross_margin", DEC, { heldGates: ALL_GATES, now: NOW });
    assert.deepEqual(d.more.map((m) => [m.key, m.label]), [["purchase_orders", "Purchase orders"]]);
    const list = await rpc(normDef(d.more[0].definition, { heldGates: ALL_GATES, now: NOW }).wire);
    assert.deepEqual(list.rows.map((x) => x[0]), ["PO1"]);
    assert.equal(Number(list.aggregates.sum_po_net_amount), 90);
    const lines = await rpc(normDef(d.definition, { heldGates: ALL_GATES, now: NOW }).wire);
    assert.equal(lines.rows.length, 2, "the join never repeats a line");
    assert.ok(lines.rows.some((x) => x.includes("PO1") && x.includes("Synced")));
    // The tick forgotten: the same PO now covers nothing.
    await db.query("update public.sundial_service_line_cache set covered_by_po_sf_id = null");
    const f = await compute("service.gross_margin", { compare: null });
    assert.deepEqual([f.detail.uncoveredPos, f.detail.uncoveredPoCost], [1, 90]);
    assert.equal(f.value, 45.6); // (900 − 400 − 90) ÷ 900
    // A Manager's drill: both lists, no amounts.
    const m = drillFor("service.gross_margin", DEC, { heldGates: [], now: NOW });
    assert.ok(m.more[0].definition.columns.includes("po.status"));
    assert.ok(!JSON.stringify(m).includes("net_amount") && !JSON.stringify(m).includes("unit_material_cost"));
  } finally {
    await db.query("delete from public.sundial_po_cache");
    await db.query("update public.sundial_service_line_cache set covered_by_po_sf_id = null");
  }
});

test("load (D-099 am. 2): with no counting PO the Executive overview makes 27 engine reads and the margin's are the pre-D-099 ones; with one, 29, each PO read after its line read; the check is asked once", async () => {
  const overview = DASHBOARDS.find((d) => d.name === "Executive overview").widgets.map((w) => w.metric);
  const run = async (extra = {}) => {
    const log = [];
    let checks = 0;
    const e = engine(ALL_GATES, T, {
      rpc: async (w) => {
        const t = w.base.table;
        const period = JSON.stringify(w.filters.find((f) => f.column === "invoice_date")?.value ?? null);
        log.push(["start", t, period, w]);
        const out = await rpc(w);
        log.push(["end", t, period]);
        return out;
      },
      countingPoExists: async () => { checks++; return countingPoExists(T)(); },
      ...extra,
    });
    await Promise.all(overview.map((k) => METRICS[k].compute(e, { current: DEC, compare: NOV }, {}).catch((x) => { if (!(x instanceof NotAvailable)) throw x; })));
    return { log, checks, calls: e.calls() };
  };
  await ins("sundial_po_cache", { sf_id: "POD", name: "POD", service_job_sf_id: "J1", status: "Draft", net_amount: 5 });
  try {
    const none = await run();
    assert.deepEqual([none.calls, none.checks], [27, 1], "a draft does not count");
    assert.ok(!none.log.some((x) => x[1] === "sundial_po_cache"));
    const lineWires = none.log.filter((x) => x[0] === "start" && x[1] === "sundial_service_line_cache").map((x) => x[3]);
    assert.equal(lineWires.length, 2);
    for (const w of lineWires) {
      assert.deepEqual(w.columns.map((c) => c.column), ["line_total", "quantity", "unit_labor_cost", "unit_material_cost"]);
      assert.deepEqual(w.joins.map((j) => j.alias), ["estimate", "customer", "item", "job", "invoice"]);
      assert.deepEqual(w.records.map((j) => j.alias), ["line", "estimate", "customer", "item", "job", "invoice"]);
    }
    await db.query("update public.sundial_po_cache set status = 'Synced'");
    const some = await run();
    assert.deepEqual([some.calls, some.checks], [29, 1]);
    const at = (what, table, period) => some.log.findIndex((x) => x[0] === what && x[1] === table && x[2] === period);
    const poReads = some.log.filter((x) => x[0] === "start" && x[1] === "sundial_po_cache");
    assert.equal(poReads.length, 2);
    for (const p of poReads) assert.ok(at("start", "sundial_po_cache", p[2]) > at("end", "sundial_service_line_cache", p[2]), "after, not beside");
  } finally {
    await db.query("delete from public.sundial_po_cache");
  }
});

test("a PO check that fails or gives no answer: the margin is not available, never a margin without its POs", async () => {
  for (const bad of [async () => { throw new Error("down"); }, async () => undefined, undefined]) {
    const e = engine(ALL_GATES, T, { countingPoExists: bad });
    await assert.rejects(METRICS["service.gross_margin"].compute(e, { current: DEC, compare: null }, {}), (x) => x instanceof NotAvailable && x.code === "PO_CHECK_FAILED");
    assert.equal(e.calls(), 0);
  }
  // The check answers but the PO read itself fails: an error, not a number.
  const e = engine(ALL_GATES, T, { countingPoExists: async () => true, rpc: async (w) => { if (w.base.table === "sundial_po_cache") throw new Error("boom"); return rpc(w); } });
  await assert.rejects(METRICS["service.gross_margin"].compute(e, { current: DEC, compare: NOV }, {}), /boom/);
});

test("hours: Complete calls start → end; over 12 h left out and counted; per job and per hour", async () => {
  const t = await compute("service.job_revenue_hours", { compare: null });
  assert.equal(t.rows.length, 1);
  assert.deepEqual(
    { name: t.rows[0].name, revenue: t.rows[0].revenue, hours: t.rows[0].hours, revenuePerHour: t.rows[0].revenuePerHour, path: t.rows[0].path },
    { name: "J1", revenue: 1000, hours: 5, revenuePerHour: 200, path: "/service/jobs/J1" },
  );
  assert.equal(t.summary.visitsOver12h, 1);
  assert.equal(t.note, "1 visit over 12 h left out");
  const h = await compute("service.hours_per_job");
  assert.equal(h.value, 5);
  assert.equal(h.compareValue, 1);
  assert.equal(h.coverage.label, "1 of 1 invoiced jobs have clocked visits");
});

test("hoursOf: no times / end before start counted, never summed", () => {
  const h = hoursOf([
    { k: "a", "call.actual_start": "2026-12-01T10:00:00Z", "call.actual_end": "2026-12-01T11:30:00Z" },
    { k: "a", "call.actual_start": null, "call.actual_end": "2026-12-01T11:30:00Z" },
    { k: "a", "call.actual_start": "2026-12-01T12:00:00Z", "call.actual_end": "2026-12-01T11:00:00Z" },
    { k: "a", "call.actual_start": "2026-12-01T00:00:00Z", "call.actual_end": "2026-12-01T12:00:00Z" }, // exactly 12 h counts
  ], "k");
  assert.equal(h.byKey.get("a"), 13.5);
  assert.equal(h.noTimes, 2);
  assert.equal(h.overLimit, 0);
});

test("club members: active now (no comparison); new and cancelled in the period, compared", async () => {
  const r = await compute("service.club_members");
  assert.equal(r.value, 2);
  assert.equal(r.compareValue, null);
  assert.deepEqual(r.breakdown, [
    { key: "new", label: "New", value: 1, compareValue: 0 },
    { key: "cancelled", label: "Cancelled", value: 1, compareValue: 0 },
  ]);
});

test("untouched: open, not archived, nothing touched in 14 days — oldest first, linked", async () => {
  const r = await compute("service.untouched_jobs", { compare: null });
  // J1 / J2 Paid, J6 Invoiced, J5 archived → not open. J4 has a comment on Dec 12, J7 a change on
  // Dec 14 → touched. J3 is untouched since Sep 1.
  assert.equal(r.openJobs, 3);
  assert.equal(r.value, 1);
  assert.deepEqual(r.rows.map((x) => [x.name, x.status, x.path, x.daysUntouched]), [["J3", "Scheduled", "/service/jobs/J3", 106]]);
});

// --- sales ------------------------------------------------------------------------------------------
test("leads: count by lead date, by source with blanks as Not recorded; another tenant's never counts", async () => {
  const r = await compute("sales.leads");
  assert.equal(r.value, 4);
  assert.equal(r.compareValue, 1);
  const b = await compute("sales.leads_by_source", { compare: null });
  assert.deepEqual(b.rows, [{ label: "Google", value: 2 }, { label: "Not recorded", value: 1 }, { label: "Referral", value: 1 }]);
});

test("lead → appointment: a flow rate (appointments set ÷ leads, same period)", async () => {
  const r = await compute("sales.lead_to_appointment");
  assert.equal(r.value, 50); // 2 appointments set ÷ 4 leads
  assert.deepEqual(r.detail, { appointments: 2, leads: 4 });
  assert.equal(r.compareValue, 0);
});

test("appointment → sale: Ran OR Completed is the denominator, the customer's Sold Date the numerator; coverage under 20% is not available", async () => {
  const r = await compute("sales.appointment_to_sale");
  assert.equal(r.value, 50);
  assert.deepEqual(r.detail, { appointments: 2, sold: 1 });
  assert.equal(r.coverage.label, "2 of 5 appointments are marked Ran or Completed");
  assert.equal(r.compareValue, null);
  assert.match(r.compareReason, /Only 1 of 10 appointments/);
});

test("sales $: solar contract amount by contract date", async () => {
  const r = await compute("sales.sales_dollars", { compare: null });
  assert.equal(r.value, 73000);
  assert.deepEqual(r.detail, { contracts: 5 });
});

test("cost per lead / acquisition: spend prorated by day; by source; GATED without dashboards.spend.read; no spend = not available", async () => {
  // Dec 1–16 is 16 of 31 days: Google 3,100 × 16/31 = 1,600; Referral 620 × 16/31 = 320.
  const r = await compute("sales.cost_per_lead");
  assert.equal(r.detail.spend, 1920);
  assert.equal(r.value, 480); // 1,920 ÷ 4 leads
  assert.deepEqual(r.breakdown.map((x) => [x.label, x.spend, x.leads, x.value]), [["Google", 1600, 2, 800], ["Referral", 320, 1, 320]]);
  assert.equal(r.compareValue, 1600); // Nov 1-16: 3,000 x 16/30 = 1,600, over 1 lead
  const a = await compute("sales.cost_per_acquisition", { compare: null });
  assert.equal(a.value, 384); // 1,920 ÷ 5 contracts
  assert.deepEqual(a.breakdown.map((x) => [x.label, x.contracts, x.value]), [["Google", 3, 533.33], ["Referral", 2, 160]]);
  await notAvailable("sales.cost_per_lead", "GATED", { gates: ["service.costing.read"] });
  await assert.rejects(compute("sales.cost_per_acquisition", { gates: [] }), /Marketing spend is limited to Admin and Executive/);
  await notAvailable("sales.cost_per_lead", "NO_SPEND", { current: { from: "2026-01-01", to: "2026-01-31" }, compare: null });
});

// --- residential ------------------------------------------------------------------------------------
test("cycle time: the median of contract → install days; no contract date counted in the coverage", async () => {
  const r = await compute("residential.cycle_time", { compare: null });
  assert.equal(r.value, 50); // 30, 50, 100
  assert.equal(r.coverage.label, "3 of 4 installs have a contract date");
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

test("GP %: weighted by contract amount, both percents, split internal / dealer by D-085, unattributed in the coverage", async () => {
  const r = await compute("residential.gp_percent", { compare: null });
  // Budgeted: 10k@30/20 (internal dealer), 30k@10/5 (external dealer), 20k@20/15 (legacy Harmon Solar = internal), 8k@40/30 (no dealer, after the cutover).
  assert.equal(r.values[0].value, round1((10000 * 30 + 30000 * 10 + 20000 * 20 + 8000 * 40) / 68000));
  assert.equal(r.values[1].value, round1((10000 * 20 + 30000 * 5 + 20000 * 15 + 8000 * 30) / 68000));
  assert.equal(r.value, r.values[0].value);
  const side = Object.fromEntries(r.breakdown.map((b) => [b.key, [b.projects, b.values.map((v) => v.value)]]));
  assert.deepEqual(side.internal, [2, [round1((10000 * 30 + 20000 * 20) / 30000), round1((10000 * 20 + 20000 * 15) / 30000)]]);
  assert.deepEqual(side.dealer, [1, [10, 5]]);
  assert.equal(r.coverage.covered, 4);
  assert.equal(r.coverage.total, 5);
  assert.equal(r.coverage.unattributed, 1);
});

test("salesSide: a legacy record with a blank sales company is unattributed, never dealer", () => {
  const base = { "solar.created_date": "2026-05-01T00:00:00Z", "solar.sundial_customer_sf_id": "C", "customer.createddate": "2026-05-01T00:00:00Z" };
  assert.equal(salesSide({ ...base, "solar.sales_company_harmon_solar_or_third": "Harmon Solar" }), "internal");
  assert.equal(salesSide({ ...base, "solar.sales_company_harmon_solar_or_third": "Solar Co" }), "dealer");
  assert.equal(salesSide({ ...base, "solar.sales_company_harmon_solar_or_third": null }), "unattributed");
  assert.equal(salesSide({ ...base, "customer.createddate": "2026-10-01T00:00:00Z", "solar.sales_company_harmon_solar_or_third": "Harmon Solar" }), "unattributed");
  assert.equal(salesSide({ ...base, "solar.dealer_sf_id": "D", "dealer.name": "X", "dealer.is_internal": false }), "dealer");
});

test("projects sold: count and contract $ by Contract Signed Date — Sales $'s definition; compared; a real 0", async () => {
  const r = await compute("residential.projects_sold");
  assert.equal(r.value, 5);
  assert.deepEqual(r.values.map((v) => [v.key, v.unit, v.value, v.compareValue]), [["projects", "count", 5, 1], ["contract_amount", "currency", 73000, 0]]);
  assert.equal(r.compareValue, 1); // Nov 1–16: one contract (no amount)
  assert.equal(r.values[1].value, (await compute("sales.sales_dollars", { compare: null })).value);
  const none = await compute("residential.projects_sold", { current: { from: "2026-01-01", to: "2026-01-31" }, compare: null });
  assert.equal(none.value, 0);
});

test("installs completed: by Install Complete date; compared; none is a real 0", async () => {
  const r = await compute("residential.installs_completed");
  assert.equal(r.value, 4);
  assert.equal(r.compareValue, 0);
  assert.equal(r.deltaPct, null);
});

test("installs per month: 12 months ending with the period's month, empty months 0", async () => {
  const r = await compute("residential.installs_trend", { compare: null });
  assert.equal(r.series.length, 12);
  assert.equal(r.series[0].period, "2026-01");
  assert.equal(r.series[11].value, 4);
  assert.equal(r.series.slice(0, 11).every((x) => x.value === 0), true);
});

test("open projects by stage: not terminal, in the picklist's own order, an unlisted stage after, blanks last", async () => {
  const r = await compute("residential.open_by_stage", { compare: null });
  const named = r.rows.filter((x) => x.label !== "No stage");
  assert.deepEqual(named.map((x) => x.label), ["Audit", "Design Ordered", "Design Received", "Permit Submitted", "Scheduling", "Billing", "Billing Complete - Pending Closeout", "Retired Stage"]);
  assert.equal(r.rows[r.rows.length - 1].label, "No stage");
  assert.ok(!r.rows.some((x) => ["Archive", "PTO Approval Granted"].includes(x.label)));
  assert.equal(r.value, r.rows.reduce((a, x) => a + x.value, 0));
});

test("untouched projects: open, not billing, no change before today − 14 (Arizona) — oldest first, linked, with the note", async () => {
  const r = await compute("residential.untouched_projects", { compare: null });
  assert.deepEqual(r.rows.map((x) => x.name), ["Audit job", "Permit job", "Edge in"]);
  assert.equal(r.value, 3);
  assert.equal(r.rows[0].customer, "Old Customer");
  assert.equal(r.rows[0].stage, "Audit");
  assert.equal(r.rows[0].daysUntouched, 45);
  assert.match(r.rows[0].path, /^\/projects\/solar\/.+/);
  assert.match(r.note, /Billing and Billing Complete - Pending Closeout are left out/);
  const one = await compute("residential.untouched_projects", { compare: null, options: { limit: 1 } });
  assert.deepEqual([one.value, one.rows.length, one.truncatedTo], [3, 1, 1]);
});

test("labor vs budget: not available until calls are linked to solar projects; then hours ÷ budget", async () => {
  await notAvailable("residential.labor_vs_budget", "NO_LINKED_CALLS", { compare: null });
  const p = await solar({ project_name: "Linked", total_job_hours: 10 });
  await call(null, "2026-12-10T15:00:00Z", "2026-12-10T19:00:00Z", "Complete", { sundial_solar_sf_id: p });
  const r = await compute("residential.labor_vs_budget", { compare: null });
  assert.equal(r.value, 40);
  assert.deepEqual(r.detail, { hours: 4, budgetHours: 10, projects: 1, visitsOver12h: 0 });
});

test("placeholders are not available, with their reason", async () => {
  await notAvailable("residential.gp_after_install", "PLACEHOLDER");
  await notAvailable("commercial.placeholder", "PLACEHOLDER");
});

test("the engine: a fetch past its pages is TOO_MANY_RECORDS, never a partial number; runs are memoized", async () => {
  let calls = 0;
  const e = makeEngine({ rpc: async () => (calls++, { rows: [[1, 2]], truncated: true }), heldGates: ALL_GATES, now: NOW, today: "2026-12-16", maxPages: 2 });
  await assert.rejects(e.fetchRows({ type: "invoices_payments", columns: ["invoice.service_job_sf_id", "invoice.total"] }), (x) => x.code === "TOO_MANY_RECORDS");
  assert.equal(calls, 2);
  const m = engine();
  await Promise.all([METRICS["service.revenue"].compute(m, { current: DEC, compare: null }), METRICS["service.revenue"].compute(m, { current: DEC, compare: null })]);
  assert.equal(m.calls(), 1);
});

test("every metric names a shape, a unit and its sources", () => {
  for (const m of Object.values(METRICS)) {
    assert.ok(["value", "series", "breakdown", "table", "list"].includes(m.shape), m.key);
    assert.ok(["currency", "count", "percent", "days", "hours", "ratio"].includes(m.unit), m.key);
    assert.ok(Array.isArray(m.sources), m.key);
    assert.match(m.key, /^[a-z][a-z0-9_.]{1,79}$/);
  }
});

function round1(v) {
  return Math.round(v * 10) / 10;
}

// --- sql/2026-12-16_dashboard_indexes.sql ------------------------------------------------------
// Every period filter a metric sends on the big tables has its (client_sf_id, column) index,
// so a new metric on a new date column fails here until the index file names it too.
test("indexes: the file runs twice; every period filter on customer / solar / invoice is indexed", async () => {
  const sql = await readFile(new URL("../sql/2026-12-16_dashboard_indexes.sql", import.meta.url), "utf8");
  await db.exec(sql);
  await db.exec(sql);
  const indexed = new Set([...sql.matchAll(/on public\.(\w+) \(client_sf_id, (\w+)\)/g)].map((m) => `${m[1]}.${m[2]}`));
  const { rows } = await db.query(`select count(*)::int as n from pg_indexes where indexname like 'idx_%_cache_%' and indexdef like '%(client_sf_id, %'`);
  assert.equal(rows[0].n, indexed.size);
  assert.equal(indexed.size, 6);
  // Capture every wire every metric sends (current + comparison).
  const wires = [];
  const spy = makeEngine({ rpc: (w) => (wires.push(w), rpc(w)), heldGates: ALL_GATES, now: NOW, today: "2026-12-16" });
  for (const m of Object.values(METRICS)) await m.compute(spy, { current: DEC, compare: NOV }, {}).catch(() => null);
  const BIG = new Set(["sundial_customer_cache", "sundial_solar_cache", "sundial_service_invoice_cache"]);
  const needed = new Set();
  for (const w of wires) {
    if (!BIG.has(w.base.table)) continue;
    for (const f of w.filters) {
      if (f.alias === w.base.alias && ["between", "gte", "lt", "gt", "eq"].includes(f.op) && /date|_at$|datetime|install_complete/.test(f.column)) needed.add(`${w.base.table}.${f.column}`);
    }
  }
  assert.ok(needed.size >= 6, [...needed].join(", "));
  // Not a PERIOD filter: the untouched-projects cutoff (a moving "before today − 14", ANDed with
  // the open-stage filter over a few thousand projects). Tim, 2026-12-21: no index for it.
  const NOT_A_PERIOD = new Set(["sundial_solar_cache.lastmodifieddate"]);
  for (const n of needed) if (!NOT_A_PERIOD.has(n)) assert.ok(indexed.has(n), `${n} is filtered by a dashboard metric but has no index in 2026-12-16_dashboard_indexes.sql`);
});

// --- drill links -------------------------------------------------------------------------------
import { drillFor, DRILLS } from "./dashboard-metrics.js";
import { normalizeDefinition as normDef } from "./report-def.js";

test("drill: every metric but the placeholders has one; it runs on the engine, filtered to the period; the totals match the figure", async () => {
  const PLACEHOLDERS = ["residential.gp_after_install", "commercial.placeholder"];
  for (const key of Object.keys(METRICS)) {
    const d = drillFor(key, DEC, { heldGates: ALL_GATES, now: NOW });
    if (PLACEHOLDERS.includes(key)) {
      assert.equal(d, null, key);
      continue;
    }
    assert.ok(d?.definition, key);
    const n = normDef(d.definition, { heldGates: ALL_GATES, now: NOW });
    assert.equal(n.ok, true, `${key}: ${JSON.stringify(n.body)}`);
    assert.deepEqual(n.stripped, [], key);
    await rpc(n.wire); // runs
    // Period-based drills carry the period as typed dates.
    if (!["service.club_members", "service.untouched_jobs", "service.revenue_trend", "residential.installs_trend", "residential.open_by_stage", "residential.untouched_projects"].includes(key)) {
      assert.ok(d.definition.filters.some((f) => f.op === "between" && f.value[0] === DEC.from && f.value[1] === DEC.to), key);
    }
  }
  assert.deepEqual(Object.keys(DRILLS).sort(), Object.keys(METRICS).filter((k) => !["residential.gp_after_install", "commercial.placeholder"].includes(k)).sort());
  // The revenue drill's total is the revenue figure; the leads drill's count is the leads figure.
  const totals = async (key) => (await rpc(normDef(drillFor(key, DEC, { heldGates: ALL_GATES, now: NOW }).definition, { heldGates: ALL_GATES, now: NOW }).wire)).aggregates;
  assert.equal(Number((await totals("service.revenue")).sum_invoice_total), (await compute("service.revenue", { compare: null })).value);
  assert.equal(Number((await totals("sales.leads")).count), (await compute("sales.leads", { compare: null })).value);
  assert.equal(Number((await totals("sales.sales_dollars")).sum_solar_contract_amount), (await compute("sales.sales_dollars", { compare: null })).value);
  // The Residential drills: each total is its widget's figure.
  const sold = await compute("residential.projects_sold", { compare: null });
  assert.equal(Number((await totals("residential.projects_sold")).count), sold.value);
  assert.equal(Number((await totals("residential.projects_sold")).sum_solar_contract_amount), sold.values[1].value);
  assert.equal(Number((await totals("residential.installs_completed")).count), (await compute("residential.installs_completed", { compare: null })).value);
  assert.equal(Number((await totals("residential.untouched_projects")).count), (await compute("residential.untouched_projects", { compare: null })).value);
  assert.equal(Number((await totals("residential.open_by_stage")).count), (await compute("residential.open_by_stage", { compare: null })).value);
  const trend = await compute("residential.installs_trend", { compare: null });
  assert.equal(Number((await totals("residential.installs_trend")).count), trend.series.reduce((a, x) => a + x.value, 0));
});

test("drill: the trend covers its 12 months; a viewer without the cost action gets the lines without cost columns", () => {
  const t = drillFor("service.revenue_trend", DEC, { heldGates: [], now: NOW }).definition;
  assert.deepEqual(t.filters[0], { field: "invoice.invoice_date", op: "between", value: ["2026-01-01", "2026-12-16"] });
  const it = drillFor("residential.installs_trend", DEC, { heldGates: [], now: NOW }).definition;
  assert.deepEqual(it.filters[0], { field: "solar.install_complete", op: "between", value: ["2026-01-01", "2026-12-16"] });
  // The untouched drill is as of the viewer's Arizona today, whatever the period.
  const u = drillFor("residential.untouched_projects", { from: "2025-01-01", to: "2025-01-31" }, { heldGates: [], now: NOW }).definition;
  assert.deepEqual(u.filters[1], { field: "solar.lastmodifieddate", op: "before", value: "2026-12-02" });
  assert.ok(u.filters[0].value.includes("Billing") && u.filters[0].value.includes("Archive"));
  const s = drillFor("residential.open_by_stage", DEC, { heldGates: [], now: NOW }).definition;
  assert.deepEqual([s.groupBy, s.showDetails], [["solar.stage"], true]);
  const m = drillFor("service.gross_margin", DEC, { heldGates: [], now: NOW }).definition;
  assert.ok(!m.columns.some((c) => c.startsWith("line.unit_")), m.columns.join(","));
  assert.ok(m.columns.includes("line.line_total"));
  assert.equal(normDef(m, { heldGates: [], now: NOW }).stripped.length, 0);
});
