#!/usr/bin/env node
// scripts/verify-dashboards.mjs — prove the deployed dashboards (D-094, R2) with the ZZ TEST
// users only (CLAUDE.md: never a live user). Passwords come from Secrets Manager
// `sundial/test-users`, never a file.
//
//   node scripts/verify-dashboards.mjs
//
// A. Access: zz-exec / zz-admin / zz-manager read their dashboard; zz-rep-a1 (Sales Rep),
//    zz-mgr-a (Sales Dealer) and zz-tech are 403. Marketing spend: Admin / Executive only.
// B. Resolution: zz-admin lands on the Executive overview by ACCESS LEVEL (no department);
//    zz-manager → Service and zz-exec → Sales by the USER overrides scripts/seed-dashboards.mjs
//    keeps for the portal's test coverage (2026-12-17).
// C. Field permissions: the Manager's gross margin and cost per lead are "not available"
//    (GATED); the Executive's / Admin's are never GATED.
// D. Periods: last month, QTD, YTD, custom; a bad custom period is 400.
// E. The numbers are the engine's: the Service dashboard's revenue equals a /reports/run of
//    the same definition; every Service widget's drill runs.
// R. Residential (zz-admin on a temporary override): the nine widgets answer, every drill runs,
//    projects sold / installs / open by stage / untouched equal their drills' counts.
// F. Marketing spend round trip in the year 2001 (no live period reads it), then emptied.
// G. Timing: the Executive overview (zz-admin), five runs — printed for PROGRESS.
//
// Writes: Supabase only — temporary sundial_dashboard_assignments rows for ZZ users
// (created_by "verify-dashboards", removed at the end, also on failure), a seeded ZZ override
// re-pointed for a moment (put back at the end; a re-seed also puts it back) and the 2001
// spend grid (emptied at the end). Never Salesforce. Never prints a value from a widget.

import { loadTestPasswords, loginAsTestUser } from "./portal-login.mjs";
import { getSupabaseClient } from "../lib/supabase.js";

const API = (process.env.API_BASE_URL || "https://5sktfwldh1.execute-api.us-west-1.amazonaws.com/prod").replace(/\/+$/, "");
const OFFICE = ["exec", "admin", "manager"];
const DENIED = ["rep-a1", "mgr-a", "tech"];
const ACTOR = "verify-dashboards";
const SPEND_YEAR = 2001;

let failures = 0;
function check(label, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? `  — ${detail}` : ""}`);
  if (!cond) failures++;
}

async function api(token, method, path, body) {
  const started = Date.now();
  const resp = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: "http://localhost:5173" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: resp.status, body: json, text, ms: Date.now() - started };
}

const passwords = await loadTestPasswords();
const tokens = {};
const userIds = {};
for (const slug of [...OFFICE, ...DENIED]) {
  const { token, status } = await loginAsTestUser(slug, passwords);
  if (!token) throw new Error(`zz-${slug}: sign-in failed (${status}) — re-seed the fixtures.`);
  tokens[slug] = token;
}
for (const slug of OFFICE) {
  const me = await api(tokens[slug], "GET", "/auth/me");
  userIds[slug] = me.body?.user?.id ?? null;
  if (!userIds[slug]) throw new Error(`zz-${slug}: /auth/me gave no user id (${me.status}).`);
}
const tenantId = (await api(tokens.exec, "GET", "/auth/me")).body?.tenant?.clientId;

const sb = await getSupabaseClient();
const SEED_ACTOR = "seed-dashboards";
const tempAssignments = [];
const reseat = new Map(); // seeded ZZ override id → { dashboard_id, updated_by } to put back
const overrides = {};
async function override(slug, dashboardName) {
  const { data: d, error } = await sb.from("sundial_dashboards").select("id").eq("client_sf_id", tenantId).eq("name", dashboardName).maybeSingle();
  if (error || !d) throw new Error(`no dashboard ${dashboardName} — run scripts/seed-dashboards.mjs --apply first`);
  const { data: existing } = await sb.from("sundial_dashboard_assignments").select("id, created_by, updated_by, dashboard_id").eq("client_sf_id", tenantId).eq("kind", "user").eq("value", userIds[slug]).maybeSingle();
  if (existing && existing.created_by === SEED_ACTOR) {
    // The seed's own ZZ override (portal test coverage): re-point it for now, put it back at the end.
    if (!reseat.has(existing.id)) reseat.set(existing.id, { dashboard_id: existing.dashboard_id, updated_by: existing.updated_by });
    const { error: e1 } = await sb.from("sundial_dashboard_assignments").update({ dashboard_id: d.id, updated_by: ACTOR }).eq("id", existing.id).eq("created_by", SEED_ACTOR);
    if (e1) throw new Error(e1.message);
    overrides[slug] = { id: existing.id, seeded: true };
    return;
  }
  if (existing && existing.created_by !== ACTOR) throw new Error(`zz-${slug} already has a user assignment not made by this script or the seed — not touching it`);
  const { data, error: e2 } = await sb.from("sundial_dashboard_assignments").upsert(
    { client_sf_id: tenantId, kind: "user", value: userIds[slug], dashboard_id: d.id, created_by: ACTOR, updated_by: ACTOR },
    { onConflict: "client_sf_id,kind,value" },
  ).select("id").single();
  if (e2) throw new Error(e2.message);
  tempAssignments.push(data.id);
  overrides[slug] = { id: data.id, seeded: false };
}
async function putBack(id) {
  const { error } = await sb.from("sundial_dashboard_assignments").update(reseat.get(id)).eq("id", id).eq("created_by", SEED_ACTOR);
  if (error) throw new Error(error.message);
  reseat.delete(id);
}
async function removeOverride(slug) {
  const o = overrides[slug];
  if (o.seeded) return putBack(o.id);
  const { error } = await sb.from("sundial_dashboard_assignments").delete().eq("id", o.id).eq("created_by", ACTOR);
  if (error) throw new Error(error.message);
}
async function cleanUp() {
  for (const id of [...reseat.keys()]) {
    try {
      await putBack(id);
      console.log("cleanup: put a seeded ZZ override back");
    } catch (e) {
      console.log(`cleanup FAILED: ${e.message} — run scripts/seed-dashboards.mjs --apply to restore it`);
    }
  }
  if (tempAssignments.length) {
    const { error } = await sb.from("sundial_dashboard_assignments").delete().in("id", tempAssignments).eq("created_by", ACTOR);
    console.log(error ? `cleanup FAILED: ${error.message}` : `cleanup: removed ${tempAssignments.length} temporary assignment(s)`);
  }
  await api(tokens.admin, "PUT", "/dashboards/marketing-spend", { year: SPEND_YEAR, rows: [] });
}
const widget = (r, metric) => r.body?.widgets?.find((w) => w.metricKey === metric);
let untouchedCount = null;

try {
  // --- A ------------------------------------------------------------------------------------
  console.log("\n== A. Access ==");
  for (const slug of OFFICE) {
    const r = await api(tokens[slug], "GET", "/dashboards/me");
    check(`zz-${slug} GET /dashboards/me → 200`, r.status === 200, r.status === 200 ? "" : r.text.slice(0, 200));
  }
  for (const slug of DENIED) {
    const r = await api(tokens[slug], "GET", "/dashboards/me");
    check(`zz-${slug} GET /dashboards/me → 403 MODULE_FORBIDDEN`, r.status === 403 && r.body?.code === "MODULE_FORBIDDEN", `${r.status} ${r.body?.code ?? ""}`);
  }
  for (const [slug, want] of [["exec", 200], ["admin", 200], ["manager", 403], ["rep-a1", 403]]) {
    const r = await api(tokens[slug], "GET", "/dashboards/marketing-spend");
    check(`zz-${slug} GET /dashboards/marketing-spend → ${want}`, r.status === want, String(r.status));
  }
  const mput = await api(tokens.manager, "PUT", "/dashboards/marketing-spend", { year: SPEND_YEAR, rows: [] });
  check("zz-manager PUT /dashboards/marketing-spend → 403", mput.status === 403, String(mput.status));

  // --- B ------------------------------------------------------------------------------------
  console.log("\n== B. Resolution ==");
  const resolved = {};
  for (const [slug, name, by] of [["admin", "Executive overview", "access_level"], ["manager", "Service", "user"], ["exec", "Sales", "user"]]) {
    const r = await api(tokens[slug], "GET", "/dashboards/me");
    resolved[slug] = r;
    check(`zz-${slug} → ${name} by ${by === "user" ? "its seeded user override" : "access level"}`, r.body?.dashboard?.name === name && r.body?.dashboard?.resolvedBy === by,
      `${r.body?.dashboard?.name ?? r.body?.reason} / ${r.body?.dashboard?.resolvedBy ?? "-"}`);
  }

  // --- C ------------------------------------------------------------------------------------
  console.log("\n== C. Field permissions ==");
  // The Manager's own (seeded) Service dashboard: gross margin is gated, its drill has no cost.
  const mgrMargin = widget(resolved.manager, "service.gross_margin");
  check("zz-manager: gross margin is not available (GATED)", mgrMargin?.status === "not_available" && mgrMargin?.code === "GATED", `${mgrMargin?.status} ${mgrMargin?.code ?? ""}`);
  check("zz-manager: the margin drill carries no cost column", !!mgrMargin?.drill && !mgrMargin.drill.definition.columns.some((c) => c.includes("_cost")));
  // The Executive's own (seeded) Sales dashboard: cost per lead is never gated.
  const ecpl = widget(resolved.exec, "sales.cost_per_lead");
  check("zz-exec: cost per lead is never GATED", ecpl && ecpl.code !== "GATED", `${ecpl?.status} ${ecpl?.code ?? ""}`);
  const aCommercial = widget(resolved.admin, "commercial.placeholder");
  check("a placeholder widget has no drill", aCommercial && aCommercial.drill === undefined);
  // The Manager on Sales for a moment (its seeded override re-pointed, then put back).
  await override("manager", "Sales");
  const mSales = await api(tokens.manager, "GET", "/dashboards/me");
  check("zz-manager re-pointed → Sales (resolvedBy user)", mSales.body?.dashboard?.name === "Sales" && mSales.body?.dashboard?.resolvedBy === "user", mSales.body?.dashboard?.name);
  const cpl = widget(mSales, "sales.cost_per_lead");
  check("zz-manager: cost per lead is not available (GATED)", cpl?.status === "not_available" && cpl?.code === "GATED", `${cpl?.status} ${cpl?.code ?? ""}`);
  await removeOverride("manager");
  const mBack = await api(tokens.manager, "GET", "/dashboards/me");
  check("zz-manager is back on Service", mBack.body?.dashboard?.name === "Service", mBack.body?.dashboard?.name);
  // The Admin on Service for the rest of the run (a temporary override, removed at the end).
  await override("admin", "Service");
  const eService = await api(tokens.admin, "GET", "/dashboards/me");
  check("zz-admin with a temporary user override → Service", eService.body?.dashboard?.name === "Service", eService.body?.dashboard?.name);
  const em = widget(eService, "service.gross_margin");
  check("zz-admin: gross margin is never GATED", em && em.code !== "GATED", `${em?.status} ${em?.code ?? ""}`);
  for (const w of eService.body?.widgets ?? []) console.log(`      ${w.metricKey.padEnd(28)} ${w.status}${w.code ? ` ${w.code}` : ""} (${w.ms ?? "-"} ms)`);
  check("Service: every widget answered ok or not available — none errored", (eService.body?.widgets ?? []).every((w) => w.status === "ok" || (w.code && w.code !== "ERROR" && w.code !== "TIMED_OUT")));

  // --- D ------------------------------------------------------------------------------------
  console.log("\n== D. Periods ==");
  for (const q of ["period=last_month", "period=qtd", "period=ytd", "period=custom&from=2026-06-01&to=2026-06-30"]) {
    const r = await api(tokens.admin, "GET", `/dashboards/me?${q}`);
    check(`zz-admin ?${q} → 200`, r.status === 200 && r.body?.period?.from, `${r.status} ${r.body?.period?.label ?? ""}`);
  }
  const badP = await api(tokens.admin, "GET", "/dashboards/me?period=custom&from=2026-06-30&to=2026-06-01");
  check("a custom period that runs backwards → 400 BAD_PERIOD", badP.status === 400 && badP.body?.code === "BAD_PERIOD", `${badP.status} ${badP.body?.code}`);

  // --- E ------------------------------------------------------------------------------------
  console.log("\n== E. The engine's numbers ==");
  const rev = widget(eService, "service.revenue");
  const run = await api(tokens.admin, "POST", "/reports/run", {
    type: "invoices_payments",
    aggregates: [{ fn: "sum", field: "invoice.total" }],
    filters: [{ field: "invoice.invoice_date", op: "between", value: [rev.period.from, rev.period.to] }, { field: "invoice.status", op: "neq", value: "Void" }],
  });
  const ref = Math.round(Number(run.body?.aggregates?.[0]?.value ?? 0) * 100) / 100;
  check("Service revenue = /reports/run of the same definition", rev?.status === "ok" && rev.data.value === ref, rev?.status === "ok" ? (rev.data.value === ref ? "equal" : "differs") : rev?.code);
  // Drill links: every metric widget but a placeholder has one, and it runs as the viewer.
  const drillRun = await api(tokens.admin, "POST", "/reports/run", rev?.drill?.definition);
  const drillTotal = Math.round(Number(drillRun.body?.aggregates?.find((a) => a.field === "sum_invoice_total")?.value ?? NaN) * 100) / 100;
  check("the revenue widget's drill runs and its total is the figure", drillRun.status === 200 && drillTotal === rev?.data?.value, `${drillRun.status} ${drillTotal === rev?.data?.value ? "equal" : "differs"}`);
  for (const w of eService.body?.widgets ?? []) {
    const r = await api(tokens.admin, "POST", "/reports/run", w.drill?.definition);
    check(`drill ${w.metricKey} → /reports/run 200`, !!w.drill && r.status === 200, `${r.status} ${r.body?.code ?? ""}`);
  }

  // --- R ------------------------------------------------------------------------------------
  console.log("\n== R. Residential (zz-admin, a temporary override) ==");
  await override("admin", "Residential");
  const res = await api(tokens.admin, "GET", "/dashboards/me");
  check("zz-admin with a temporary user override → Residential", res.body?.dashboard?.name === "Residential", res.body?.dashboard?.name);
  const RES_KEYS = ["residential.cycle_time", "residential.gp_percent", "residential.projects_sold", "residential.installs_completed", "residential.open_by_stage",
    "residential.installs_trend", "residential.untouched_projects", "residential.labor_vs_budget", "residential.gp_after_install"];
  check("Residential: the nine widgets, in grid order", JSON.stringify((res.body?.widgets ?? []).map((w) => w.metricKey)) === JSON.stringify(RES_KEYS), (res.body?.widgets ?? []).map((w) => w.metricKey).join(","));
  for (const w of res.body?.widgets ?? []) console.log(`      ${w.metricKey.padEnd(32)} ${w.type.padEnd(6)} ${w.status}${w.code ? ` ${w.code}` : ""} (${w.ms ?? "-"} ms)`);
  check("Residential: every widget answered ok or not available — none errored", (res.body?.widgets ?? []).every((w) => w.status === "ok" || (w.code && w.code !== "ERROR" && w.code !== "TIMED_OUT")));
  for (const k of ["residential.projects_sold", "residential.installs_completed", "residential.open_by_stage", "residential.installs_trend", "residential.untouched_projects"]) {
    check(`${k} is ok`, widget(res, k)?.status === "ok", `${widget(res, k)?.status} ${widget(res, k)?.code ?? ""}`);
  }
  const drillCount = async (w) => {
    const r = await api(tokens.admin, "POST", "/reports/run", w?.drill?.definition);
    return { status: r.status, count: Number(r.body?.aggregates?.find((a) => a.fn === "count" || a.field === "count")?.value ?? r.body?.totalRows ?? NaN), body: r.body };
  };
  for (const w of res.body?.widgets ?? []) {
    if (w.metricKey === "residential.gp_after_install") {
      check("the Residential placeholder has no drill", w.drill === undefined);
      continue;
    }
    const r = await api(tokens.admin, "POST", "/reports/run", w.drill?.definition);
    check(`drill ${w.metricKey} → /reports/run 200`, !!w.drill && r.status === 200, `${r.status} ${r.body?.code ?? ""}`);
  }
  const sold = widget(res, "residential.projects_sold");
  const salesDollars = widget(resolved.exec, "sales.sales_dollars"); // zz-exec's own Sales dashboard, same period
  check("projects sold's contract $ = the Sales dashboard's Sales $", sold?.data?.values?.[1]?.value === salesDollars?.data?.value, sold?.data?.values?.[1]?.value === salesDollars?.data?.value ? "equal" : "differs");
  const soldDrill = await drillCount(sold);
  check("the projects-sold drill's count is the figure", soldDrill.count === sold?.data?.value, soldDrill.count === sold?.data?.value ? "equal" : `${soldDrill.status} differs`);
  const inst = widget(res, "residential.installs_completed");
  const instDrill = await drillCount(inst);
  check("the installs drill's count is the figure", instDrill.count === inst?.data?.value, instDrill.count === inst?.data?.value ? "equal" : `${instDrill.status} differs`);
  const bar = widget(res, "residential.open_by_stage");
  const barDrill = await drillCount(bar);
  check("the open-by-stage bars add up to the drill's open projects", barDrill.count === bar?.data?.value && bar?.data?.rows?.reduce((a, x) => a + x.value, 0) === bar?.data?.value, `${barDrill.status}`);
  const stale = widget(res, "residential.untouched_projects");
  const staleDrill = await drillCount(stale);
  check("the untouched list's count is its drill's", staleDrill.count === stale?.data?.value, staleDrill.count === stale?.data?.value ? "equal" : `${staleDrill.status} differs`);
  check("the untouched list leaves billing stages out", !(stale?.data?.rows ?? []).some((x) => ["Billing", "Billing Complete - Pending Closeout"].includes(x.stage)));
  check("the untouched list is oldest first and links to projects", (stale?.data?.rows ?? []).every((x, i, a) => (i === 0 || a[i - 1].lastTouched <= x.lastTouched) && /^\/projects\/solar\//.test(x.path ?? "")));
  check("the untouched list says billing is left out", /Billing and Billing Complete - Pending Closeout are left out/.test(stale?.data?.note ?? ""));
  console.log(`  untouched projects: ${stale?.data?.value}`);
  untouchedCount = stale?.data?.value;

  // --- F ------------------------------------------------------------------------------------
  console.log("\n== F. Marketing spend ==");
  const g = await api(tokens.admin, "GET", `/dashboards/marketing-spend?year=${SPEND_YEAR}`);
  const src = g.body?.leadSources?.[0];
  check("the grid offers the live Lead Source values", Array.isArray(g.body?.leadSources) && g.body.leadSources.length > 0, `${g.body?.leadSources?.length ?? 0} values`);
  const bad = await api(tokens.admin, "PUT", "/dashboards/marketing-spend", { year: SPEND_YEAR, rows: [{ month: `${SPEND_YEAR}-01`, leadSource: "ZZ not a lead source", amount: 1 }] });
  check("an unknown lead source → 400 UNKNOWN_LEAD_SOURCE", bad.status === 400 && bad.body?.code === "UNKNOWN_LEAD_SOURCE", `${bad.status} ${bad.body?.code}`);
  const put = await api(tokens.exec, "PUT", "/dashboards/marketing-spend", { year: SPEND_YEAR, rows: [{ month: `${SPEND_YEAR}-01`, leadSource: src, amount: 123.45, notes: "ZZ verify" }] });
  check(`zz-exec PUT ${SPEND_YEAR} → 200, one row written`, put.status === 200 && put.body?.upserted === 1, `${put.status} ${JSON.stringify(put.body)}`);
  const back = await api(tokens.admin, "GET", `/dashboards/marketing-spend?year=${SPEND_YEAR}`);
  check("read back", back.body?.rows?.length === 1 && back.body.rows[0].amount === 123.45);
  const again = await api(tokens.exec, "PUT", "/dashboards/marketing-spend", { year: SPEND_YEAR, rows: [{ month: `${SPEND_YEAR}-01`, leadSource: src, amount: 123.45, notes: "ZZ verify" }] });
  check("the same grid again changes nothing", again.body?.upserted === 0 && again.body?.deleted === 0, JSON.stringify(again.body));
  const empty = await api(tokens.exec, "PUT", "/dashboards/marketing-spend", { year: SPEND_YEAR, rows: [] });
  check("an empty grid deletes the year", empty.body?.deleted === 1, JSON.stringify(empty.body));
} finally {
  await cleanUp();
}

// --- G ------------------------------------------------------------------------------------
console.log("\n== G. Executive overview timing (zz-admin, MTD) ==");
const times = [];
let last;
for (let i = 0; i < 5; i++) {
  last = await api(tokens.admin, "GET", "/dashboards/me");
  times.push(last.ms);
}
check("zz-admin is back on the Executive overview", last.body?.dashboard?.name === "Executive overview", last.body?.dashboard?.name);
for (const [slug, name] of [["manager", "Service"], ["exec", "Sales"]]) {
  const r = await api(tokens[slug], "GET", "/dashboards/me");
  check(`zz-${slug} is still on ${name} (seeded override intact)`, r.body?.dashboard?.name === name, r.body?.dashboard?.name);
}
const sorted = [...times].sort((a, b) => a - b);
console.log(`  round trips (ms): ${times.join(", ")} — median ${sorted[2]}, first ${times[0]}`);
for (const w of last.body?.widgets ?? []) console.log(`      ${w.metricKey.padEnd(28)} ${w.status}${w.code ? ` ${w.code}` : ""} (${w.ms ?? "-"} ms)`);

console.log(`\n${failures ? `${failures} FAILED` : "ALL PASSED"}`);
process.exit(failures ? 1 : 0);
