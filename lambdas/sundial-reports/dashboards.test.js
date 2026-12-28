// Tests for lambdas/sundial-reports/dashboards.js (D-094): the routes, who may call them, which
// dashboard comes back, widget isolation (a slow or broken widget never sinks the page), and the
// marketing-spend grid's validation. Supabase is an in-memory stand-in; the engine is a stub —
// the metrics themselves run on the real engine in lib/dashboard-metrics.test.js.
// Run with: npm test

import test from "node:test";
import assert from "node:assert/strict";
import { resolveScope } from "../../lib/access.js";
import { handleDashboards, matchDashboardRoute, mapLimit } from "./dashboards.js";
import { CATALOG } from "../../lib/report-catalog/index.js";

const TENANT = "a1W000000000001AAA";
const OTHER = "a1W000000000002AAA";
const NOW = new Date("2026-12-16T17:00:00Z");
const cors = {};

const ids = { exec: "d0000000-0000-4000-8000-000000000001", service: "d0000000-0000-4000-8000-000000000002", res: "d0000000-0000-4000-8000-000000000003", off: "d0000000-0000-4000-8000-000000000004" };

function freshTables() {
  return {
    sundial_dashboards: [
      { id: ids.exec, client_sf_id: TENANT, name: "Executive overview", description: null, is_active: true },
      { id: ids.service, client_sf_id: TENANT, name: "Service", description: null, is_active: true },
      { id: ids.res, client_sf_id: TENANT, name: "Residential", description: null, is_active: true },
      { id: ids.off, client_sf_id: TENANT, name: "Retired", description: null, is_active: false },
      { id: "d0000000-0000-4000-8000-00000000000f", client_sf_id: OTHER, name: "Other tenant", is_active: true },
    ],
    sundial_dashboard_assignments: [
      { client_sf_id: TENANT, kind: "user", value: "a0UDAN", dashboard_id: ids.exec },
      { client_sf_id: TENANT, kind: "department", value: "Service", dashboard_id: ids.service },
      { client_sf_id: TENANT, kind: "department", value: "Residential Solar", dashboard_id: ids.res },
      { client_sf_id: TENANT, kind: "department", value: "Roofing", dashboard_id: ids.off },
      { client_sf_id: TENANT, kind: "access_level", value: "Executive", dashboard_id: ids.exec },
      { client_sf_id: TENANT, kind: "access_level", value: "Admin", dashboard_id: ids.exec },
      { client_sf_id: TENANT, kind: "access_level", value: "Manager", dashboard_id: ids.exec },
      // another tenant's row for the same user id must never be read
      { client_sf_id: OTHER, kind: "user", value: "a0UMGR", dashboard_id: "d0000000-0000-4000-8000-00000000000f" },
    ],
    sundial_dashboard_widgets: [
      { id: "w2", client_sf_id: TENANT, dashboard_id: ids.exec, x: 3, y: 0, w: 3, h: 2, type: "tile", title: "Margin", source: "metric", metric_key: "service.gross_margin", options: {} },
      { id: "w1", client_sf_id: TENANT, dashboard_id: ids.exec, x: 0, y: 0, w: 3, h: 2, type: "tile", title: "Revenue", source: "metric", metric_key: "service.revenue", options: {} },
      { id: "w3", client_sf_id: TENANT, dashboard_id: ids.exec, x: 0, y: 2, w: 3, h: 2, type: "tile", title: "Commercial", source: "metric", metric_key: "commercial.placeholder", options: {} },
      { id: "w4", client_sf_id: TENANT, dashboard_id: ids.exec, x: 3, y: 2, w: 3, h: 2, type: "bar", title: "Wrong shape", source: "metric", metric_key: "service.revenue", options: {} },
      { id: "w5", client_sf_id: TENANT, dashboard_id: ids.exec, x: 6, y: 2, w: 3, h: 2, type: "tile", title: "Gone", source: "report", metric_key: null, report_id: null, options: {} },
      { id: "w6", client_sf_id: TENANT, dashboard_id: ids.exec, x: 9, y: 2, w: 3, h: 2, type: "tile", title: "Year", source: "metric", metric_key: "service.revenue", default_period: "ytd", comparison: "none", options: {} },
      { id: "s1", client_sf_id: TENANT, dashboard_id: ids.service, x: 0, y: 0, w: 3, h: 2, type: "tile", title: "Revenue", source: "metric", metric_key: "service.revenue", options: {} },
    ],
    cache_sync_runs: ["serviceinvoice", "serviceline", "estimate", "job", "po"].map((object) => ({ object, ok: true, finished_at: `2026-12-16T16:5${object.length % 10}:00Z` })),
    sundial_marketing_spend: [
      { client_sf_id: TENANT, month: "2026-03-01", lead_source: "Retired Source", amount: "100.00", notes: null, updated_at: "2026-04-01T00:00:00Z" },
      { client_sf_id: OTHER, month: "2026-03-01", lead_source: "Theirs", amount: "5.00", notes: null },
    ],
    sundial_reports: [],
  };
}

/** A tiny PostgREST stand-in: select / eq / in / gte / lt / not(is null) / order / limit / maybeSingle. */
function fakeSupabase(tables, { rpcs = {} } = {}) {
  const calls = { rpc: [], from: [] };
  const query = (name) => {
    const filters = [];
    let orders = [];
    let lim = null;
    const run = () => {
      let rows = (tables[name] ?? []).filter((r) => filters.every((f) => f(r)));
      for (const [col, asc] of [...orders].reverse()) rows = [...rows].sort((a, b) => (a[col] === b[col] ? 0 : (a[col] < b[col]) === asc ? -1 : 1));
      if (lim !== null) rows = rows.slice(0, lim);
      return { data: rows, error: null };
    };
    const q = {
      select: () => q,
      eq: (c, v) => (filters.push((r) => r[c] === v), q),
      in: (c, vs) => (filters.push((r) => vs.includes(r[c])), q),
      gte: (c, v) => (filters.push((r) => r[c] >= v), q),
      lt: (c, v) => (filters.push((r) => r[c] < v), q),
      not: (c, op, v) => (filters.push((r) => r[c] !== null && r[c] !== undefined), q),
      order: (c, o = {}) => (orders.push([c, o.ascending !== false]), q),
      limit: (n) => ((lim = n), q),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (res, rej) => Promise.resolve(run()).then(res, rej),
    };
    calls.from.push(name);
    return q;
  };
  return {
    calls,
    from: query,
    rpc: async (fn, args) => {
      calls.rpc.push({ fn, args });
      return rpcs[fn] ? rpcs[fn](args) : { data: null, error: { message: `no rpc ${fn}` } };
    },
  };
}

function identityFor(level, { id = `a0U${level.slice(0, 3).toUpperCase()}`, department = null } = {}) {
  const user = { id, accessLevel: level, defaultDepartment: department, dealer: level.startsWith("Sales") ? { id: "D1", active: true, isInternal: false } : null };
  return { user, tenantId: TENANT, authUserId: "e0000000-0000-4000-8000-0000000000aa", access: resolveScope(user, TENANT) };
}

/** The engine stub: one rpc answer per base table. */
function engineRpc(answers = {}) {
  const seen = [];
  const fn = async (wire) => {
    seen.push(wire);
    const a = answers[wire.base.table];
    if (typeof a === "function") return a(wire);
    return a ?? { rows: [], aggregates: { sum_invoice_total: 1234.5, count: 3 }, truncated: false, records: [] };
  };
  fn.seen = seen;
  return fn;
}

async function call(routePath, { method = "GET", identity, qs, body, tables = freshTables(), rpc = engineRpc(), deps = {}, supabase } = {}) {
  const sb = supabase ?? fakeSupabase(tables, deps.rpcs ? { rpcs: deps.rpcs } : {});
  const route = matchDashboardRoute(routePath);
  const res = await handleDashboards({
    route, method, event: { queryStringParameters: qs ?? null }, identity, access: identity.access, tenantId: identity.tenantId, body, cors,
    deps: { supabase: sb, rpc, now: NOW, catalog: CATALOG, ...deps },
  });
  return { status: res.statusCode, body: JSON.parse(res.body), sb, rpc };
}

test("routes: /dashboards/me and /dashboards/marketing-spend, a stage prefix tolerated; nothing else", () => {
  assert.deepEqual(matchDashboardRoute("/dashboards/me"), { name: "me", methods: ["GET"] });
  assert.deepEqual(matchDashboardRoute("/prod/dashboards/me/"), { name: "me", methods: ["GET"] });
  assert.deepEqual(matchDashboardRoute("/dashboards/marketing-spend"), { name: "spend", methods: ["GET", "PUT"] });
  assert.equal(matchDashboardRoute("/dashboards"), null);
  assert.equal(matchDashboardRoute("/reports/me"), null);
  assert.equal(matchDashboardRoute("/dashboards/me/x"), null);
});

test("who: the office (Executive / Admin / Manager) reads; a rep, a dealer and a tech are 403 before any read", async () => {
  for (const level of ["Sales Rep", "Sales Dealer", "Technician"]) {
    const r = await call("/dashboards/me", { identity: identityFor(level) });
    assert.equal(r.status, 403, level);
    assert.equal(r.body.code, "MODULE_FORBIDDEN");
    assert.deepEqual(r.sb.calls.from, [], `${level}: nothing read`);
    assert.equal(r.rpc.seen.length, 0);
  }
  for (const level of ["Executive", "Admin", "Manager"]) assert.equal((await call("/dashboards/me", { identity: identityFor(level) })).status, 200, level);
});

test("resolution: user override → (an Executive's) level → department → access level; an inactive dashboard falls through; nothing → the empty state", async () => {
  const dan = await call("/dashboards/me", { identity: identityFor("Executive", { id: "a0UDAN", department: "Residential Solar" }) });
  assert.deepEqual([dan.body.dashboard.name, dan.body.dashboard.resolvedBy], ["Executive overview", "user"]);
  // D-094 am. 1: an Executive gets the Executive overview before their department ...
  const exec = await call("/dashboards/me", { identity: identityFor("Executive", { department: "Residential Solar" }) });
  assert.deepEqual([exec.body.dashboard.name, exec.body.dashboard.resolvedBy], ["Executive overview", "access_level"]);
  // ... an Admin still goes by department
  const res = await call("/dashboards/me", { identity: identityFor("Admin", { department: "Residential Solar" }) });
  assert.deepEqual([res.body.dashboard.name, res.body.dashboard.resolvedBy], ["Residential", "department"]);
  const roof = await call("/dashboards/me", { identity: identityFor("Manager", { department: "Roofing" }) });
  assert.deepEqual([roof.body.dashboard.name, roof.body.dashboard.resolvedBy], ["Executive overview", "access_level"]);
  // the other tenant's user assignment for a0UMGR is never read
  const mgr = await call("/dashboards/me", { identity: identityFor("Manager", { id: "a0UMGR" }) });
  assert.equal(mgr.body.dashboard.resolvedBy, "access_level");
  const tables = freshTables();
  tables.sundial_dashboard_assignments = tables.sundial_dashboard_assignments.filter((a) => a.kind !== "access_level");
  const none = await call("/dashboards/me", { identity: identityFor("Admin"), tables });
  assert.deepEqual([none.status, none.body.dashboard, none.body.reason], [200, null, "NO_DASHBOARD_ASSIGNED"]);
  assert.equal(none.body.period.key, "mtd");
});

test("widgets: in grid order; MTD vs the same days of last month; not available with a reason — never a zero", async () => {
  const r = await call("/dashboards/me", { identity: identityFor("Manager") });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.period, { key: "mtd", from: "2026-12-01", to: "2026-12-16", label: "Dec 1–16, 2026" });
  const w = Object.fromEntries(r.body.widgets.map((x) => [x.id, x]));
  assert.deepEqual(r.body.widgets.map((x) => x.id), ["w1", "w2", "w3", "w4", "w5", "w6"]);
  assert.equal(w.w1.status, "ok");
  assert.equal(w.w1.data.value, 1234.5);
  assert.equal(w.w1.data.compareValue, 1234.5);
  assert.deepEqual([w.w1.comparison.from, w.w1.comparison.to], ["2026-11-01", "2026-11-16"]);
  assert.deepEqual(w.w1.position, { x: 0, y: 0, w: 3, h: 2 });
  // a Manager has no cost action: margin is not available, with the reason, and no data
  assert.deepEqual([w.w2.status, w.w2.code, w.w2.data], ["not_available", "GATED", undefined]);
  assert.match(w.w2.reason, /Admin and Executive/);
  assert.deepEqual([w.w3.status, w.w3.code], ["not_available", "PLACEHOLDER"]);
  assert.deepEqual([w.w4.status, w.w4.code], ["not_available", "WIDGET_MISCONFIGURED"]);
  assert.deepEqual([w.w5.status, w.w5.code], ["not_available", "REPORT_DELETED"]);
  // a widget's own default period applies when the page sends none; comparison none
  assert.deepEqual([w.w6.period.key, w.w6.period.from, w.w6.comparison], ["ytd", "2026-01-01", null]);
  assert.equal(w.w6.data.compareValue, undefined);
  assert.equal(r.body.asOf, "2026-12-16T16:51:00Z"); // the oldest source read (serviceline)
  // drill: the main report behind the number, filtered to the widget's period; for a Manager
  // the margin drill has no cost columns; a placeholder has none.
  assert.deepEqual(w.w1.drill.definition.filters[0], { field: "invoice.invoice_date", op: "between", value: ["2026-12-01", "2026-12-16"] });
  assert.equal(w.w1.drill.definition.type, "invoices_payments");
  assert.ok(w.w2.drill && !w.w2.drill.definition.columns.some((c) => c.includes("_cost")), "margin drill, stripped");
  assert.equal(w.w3.drill, undefined);
  assert.equal(w.w5.drill, undefined); // a saved-report widget: the report itself is the drill
  assert.deepEqual(w.w6.drill.definition.filters[0].value, ["2026-01-01", "2026-12-16"]); // its own ytd
});

test("the page's period wins over a widget's default; custom; a bad period is a 400 before any read", async () => {
  const r = await call("/dashboards/me", { identity: identityFor("Executive"), qs: { period: "custom", from: "2026-03-01", to: "2026-03-31" } });
  const w6 = r.body.widgets.find((x) => x.id === "w6");
  assert.deepEqual([w6.period.from, w6.period.to], ["2026-03-01", "2026-03-31"]);
  // an Executive holds the cost action: margin runs (and the stub has no lines → no denominator)
  assert.equal(r.body.widgets.find((x) => x.id === "w2").code, "NO_DENOMINATOR");
  const bad = await call("/dashboards/me", { identity: identityFor("Executive"), qs: { period: "custom", from: "2026-03-31", to: "2026-03-01" } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, "BAD_PERIOD");
  assert.deepEqual(bad.sb.calls.from, []);
});

test("a source with no successful sync on record is not available (NO_SYNC)", async () => {
  const tables = freshTables();
  tables.cache_sync_runs = tables.cache_sync_runs.filter((x) => x.object !== "serviceinvoice");
  const r = await call("/dashboards/me", { identity: identityFor("Executive"), tables });
  const w1 = r.body.widgets.find((x) => x.id === "w1");
  assert.deepEqual([w1.status, w1.code], ["not_available", "NO_SYNC"]);
});

test("margin (D-099 am. 2): the PO check is one tenant-scoped read; no counting PO → no PO engine run; a failed check → PO_CHECK_FAILED, the rest of the page fine", async () => {
  const id = { identity: identityFor("Executive") };
  const poRuns = (r) => r.rpc.seen.filter((w) => w.base.table === "sundial_po_cache").length;
  const tables = freshTables();
  tables.sundial_po_cache = [{ sf_id: "P1", client_sf_id: TENANT, status: "Draft" }, { sf_id: "P2", client_sf_id: OTHER, status: "Synced" }];
  const none = await call("/dashboards/me", { ...id, tables });
  assert.equal(none.sb.calls.from.filter((t) => t === "sundial_po_cache").length, 1);
  assert.equal(poRuns(none), 0, "a draft, or another tenant's PO, is not a reason to read");
  tables.sundial_po_cache.push({ sf_id: "P3", client_sf_id: TENANT, status: "Paid" });
  assert.equal(poRuns(await call("/dashboards/me", { ...id, tables })), 2, "the period and its comparison");
  const sb = fakeSupabase(freshTables());
  const from = sb.from;
  sb.from = (t) => { if (t !== "sundial_po_cache") return from(t); const q = { select: () => q, eq: () => q, in: () => q, limit: async () => ({ data: null, error: { message: "down" } }) }; return q; };
  const r = await call("/dashboards/me", { ...id, supabase: sb });
  const w = Object.fromEntries(r.body.widgets.map((x) => [x.id, x]));
  assert.deepEqual([w.w2.status, w.w2.code, w.w2.data], ["not_available", "PO_CHECK_FAILED", undefined]);
  assert.equal(w.w1.status, "ok");
});

test("one slow widget times out alone; one that throws is an error alone; the rest are ok", async () => {
  let n = 0;
  const rpc = engineRpc({
    sundial_service_invoice_cache: async (wire) => {
      n++;
      if (n === 1) return new Promise(() => {}); // never answers
      if (n === 2) throw new Error("boom");
      return { rows: [], aggregates: { sum_invoice_total: 5, count: 1 }, truncated: false };
    },
  });
  const tables = freshTables();
  tables.sundial_dashboard_widgets = ["a", "b", "c"].map((id, i) => ({ id, client_sf_id: TENANT, dashboard_id: ids.exec, x: i * 3, y: 0, w: 3, h: 2, type: "tile", title: id, source: "metric", metric_key: "service.revenue", comparison: "none", default_period: ["mtd", "qtd", "ytd"][i], options: {} }));
  const r = await call("/dashboards/me", { identity: identityFor("Executive"), tables, rpc, deps: { widgetTimeoutMs: 50 } });
  assert.deepEqual(r.body.widgets.map((x) => [x.id, x.status, x.code ?? null]), [["a", "not_available", "TIMED_OUT"], ["b", "not_available", "ERROR"], ["c", "ok", null]]);
});

test("mapLimit: never more than the limit at once, results in order", async () => {
  let live = 0;
  let peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3, 0, 6], 3, async (x) => {
    peak = Math.max(peak, ++live);
    await new Promise((r) => setTimeout(r, x * 3));
    live--;
    return x * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30, 0, 60]);
  assert.equal(peak, 3);
});

// --- marketing spend ------------------------------------------------------------------------------
const LIVE = { ...CATALOG, customer: { ...CATALOG.customer, fields: CATALOG.customer.fields.map((f) => (f.column === "lead_source" ? { ...f, picklistValues: ["Google", "Referral"] } : f)) } };

test("spend: Admin / Executive only — a Manager is 403 to read and to write", async () => {
  for (const method of ["GET", "PUT"]) {
    const r = await call("/dashboards/marketing-spend", { method, identity: identityFor("Manager"), body: { year: 2026, rows: [] }, deps: { catalog: LIVE } });
    assert.equal(r.status, 403, method);
    assert.deepEqual(r.sb.calls.from, []);
  }
});

test("spend GET: the tenant's year and the live Lead Source values", async () => {
  const r = await call("/dashboards/marketing-spend", { identity: identityFor("Admin"), qs: { year: "2026" }, deps: { catalog: LIVE } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.leadSources, ["Google", "Referral"]);
  assert.deepEqual(r.body.rows, [{ month: "2026-03", leadSource: "Retired Source", amount: 100, notes: null, updatedAt: "2026-04-01T00:00:00Z" }]);
  assert.equal((await call("/dashboards/marketing-spend", { identity: identityFor("Admin"), qs: { year: "26" }, deps: { catalog: LIVE } })).status, 400);
});

test("spend PUT: validated before the write; a live value or one the year already holds; the grid goes to the function", async () => {
  const put = (rows, year = 2026) => call("/dashboards/marketing-spend", {
    method: "PUT", identity: identityFor("Executive"), body: { year, rows },
    deps: { catalog: LIVE, rpcs: { sundial_marketing_spend_put: (a) => ({ data: { upserted: a.p_rows.length, deleted: 0 }, error: null }) } },
  });
  for (const [rows, code] of [
    [[{ month: "2025-01", leadSource: "Google", amount: 1 }], "BAD_MONTH"],
    [[{ month: "2026-13", leadSource: "Google", amount: 1 }], "BAD_MONTH"],
    [[{ month: "2026-01", leadSource: "Bing", amount: 1 }], "UNKNOWN_LEAD_SOURCE"],
    [[{ month: "2026-01", leadSource: "Google", amount: -1 }], "BAD_AMOUNT"],
    [[{ month: "2026-01", leadSource: "Google", amount: "x" }], "BAD_AMOUNT"],
    [[{ month: "2026-01", leadSource: "Google", amount: 1, notes: "x".repeat(501) }], "BAD_NOTES"],
    [[{ month: "2026-01", leadSource: "Google", amount: 1 }, { month: "2026-01-01", leadSource: "Google", amount: 2 }], "DUPLICATE_ROW"],
  ]) {
    const r = await put(rows);
    assert.equal(r.status, 400, code);
    assert.equal(r.body.code, code);
    assert.equal(r.sb.calls.rpc.length, 0, code);
  }
  const ok = await put([{ month: "2026-01", leadSource: "Google", amount: "1500.5" }, { month: "2026-03-01", leadSource: "Retired Source", amount: 100, notes: "kept" }]);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { year: 2026, rows: 2, upserted: 2, deleted: 0 });
  const args = ok.sb.calls.rpc[0].args;
  assert.equal(args.p_client_sf_id, TENANT);
  assert.equal(args.p_year, 2026);
  assert.deepEqual(args.p_rows, [{ month: "2026-01-01", leadSource: "Google", amount: 1500.5, notes: null }, { month: "2026-03-01", leadSource: "Retired Source", amount: 100, notes: "kept" }]);
  // another tenant's stored source is not this tenant's history
  assert.equal((await put([{ month: "2026-03", leadSource: "Theirs", amount: 1 }])).body.code, "UNKNOWN_LEAD_SOURCE");
});
