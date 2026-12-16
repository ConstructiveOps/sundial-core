#!/usr/bin/env node
// scripts/verify-dashboards.mjs — prove the deployed dashboards (D-094, R2) with the ZZ TEST
// users only (CLAUDE.md: never a live user). Passwords come from Secrets Manager
// `sundial/test-users`, never a file.
//
//   node scripts/verify-dashboards.mjs
//
// A. Access: zz-exec / zz-admin / zz-manager read their dashboard; zz-rep-a1 (Sales Rep),
//    zz-mgr-a (Sales Dealer) and zz-tech are 403. Marketing spend: Admin / Executive only.
// B. Resolution: the three office users land on the Executive overview by ACCESS LEVEL (they
//    have no department); a temporary USER override (a Supabase row this script adds and
//    removes) moves one to another dashboard.
// C. Field permissions: the Manager's gross margin and cost per lead are "not available"
//    (GATED); the Executive's are never GATED.
// D. Periods: last month, QTD, YTD, custom; a bad custom period is 400.
// E. The numbers are the engine's: the Executive overview's Service revenue equals a
//    /reports/run of the same definition.
// F. Marketing spend round trip in the year 2001 (no live period reads it), then emptied.
// G. Timing: the Executive overview, five runs — printed for PROGRESS.
//
// Writes: Supabase only — temporary sundial_dashboard_assignments rows for ZZ users
// (created_by "verify-dashboards", removed at the end, also on failure) and the 2001 spend
// grid (emptied at the end). Never Salesforce. Never prints a value from a widget.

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
const tempAssignments = [];
async function override(slug, dashboardName) {
  const { data: d, error } = await sb.from("sundial_dashboards").select("id").eq("client_sf_id", tenantId).eq("name", dashboardName).maybeSingle();
  if (error || !d) throw new Error(`no dashboard ${dashboardName} — run scripts/seed-dashboards.mjs --apply first`);
  const { data: existing } = await sb.from("sundial_dashboard_assignments").select("id, created_by").eq("client_sf_id", tenantId).eq("kind", "user").eq("value", userIds[slug]).maybeSingle();
  if (existing && existing.created_by !== ACTOR) throw new Error(`zz-${slug} already has a user assignment not made by this script — not touching it`);
  const { data, error: e2 } = await sb.from("sundial_dashboard_assignments").upsert(
    { client_sf_id: tenantId, kind: "user", value: userIds[slug], dashboard_id: d.id, created_by: ACTOR, updated_by: ACTOR },
    { onConflict: "client_sf_id,kind,value" },
  ).select("id").single();
  if (e2) throw new Error(e2.message);
  tempAssignments.push(data.id);
  overrides[slug] = data.id;
}
const overrides = {};
async function removeOverride(slug) {
  const { error } = await sb.from("sundial_dashboard_assignments").delete().eq("id", overrides[slug]).eq("created_by", ACTOR);
  if (error) throw new Error(error.message);
}
async function cleanUp() {
  if (tempAssignments.length) {
    const { error } = await sb.from("sundial_dashboard_assignments").delete().in("id", tempAssignments).eq("created_by", ACTOR);
    console.log(error ? `cleanup FAILED: ${error.message}` : `cleanup: removed ${tempAssignments.length} temporary assignment(s)`);
  }
  await api(tokens.admin, "PUT", "/dashboards/marketing-spend", { year: SPEND_YEAR, rows: [] });
}
const widget = (r, metric) => r.body?.widgets?.find((w) => w.metricKey === metric);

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
  for (const slug of OFFICE) {
    const r = await api(tokens[slug], "GET", "/dashboards/me");
    check(`zz-${slug} → Executive overview by access level`, r.body?.dashboard?.name === "Executive overview" && r.body?.dashboard?.resolvedBy === "access_level",
      `${r.body?.dashboard?.name ?? r.body?.reason} / ${r.body?.dashboard?.resolvedBy ?? "-"}`);
  }
  await override("manager", "Sales");
  await override("admin", "Sales");
  await override("exec", "Service");
  const mSales = await api(tokens.manager, "GET", "/dashboards/me");
  check("zz-manager with a user override → Sales (resolvedBy user)", mSales.body?.dashboard?.name === "Sales" && mSales.body?.dashboard?.resolvedBy === "user", mSales.body?.dashboard?.name);

  // --- C ------------------------------------------------------------------------------------
  console.log("\n== C. Field permissions ==");
  const cpl = widget(mSales, "sales.cost_per_lead");
  check("zz-manager: cost per lead is not available (GATED)", cpl?.status === "not_available" && cpl?.code === "GATED", `${cpl?.status} ${cpl?.code ?? ""}`);
  const aSales = await api(tokens.admin, "GET", "/dashboards/me");
  const acpl = widget(aSales, "sales.cost_per_lead");
  check("zz-admin: cost per lead is never GATED", acpl && acpl.code !== "GATED", `${acpl?.status} ${acpl?.code ?? ""}`);
  // Back to the overview (override removed) for the Manager's gross margin.
  await removeOverride("manager");
  const mgrMargin = widget(await api(tokens.manager, "GET", "/dashboards/me"), "service.gross_margin");
  check("zz-manager: gross margin is not available (GATED)", mgrMargin?.status === "not_available" && mgrMargin?.code === "GATED", `${mgrMargin?.status} ${mgrMargin?.code ?? ""}`);
  check("zz-manager: the margin drill carries no cost column", !!mgrMargin?.drill && !mgrMargin.drill.definition.columns.some((c) => c.includes("_cost")));
  const mCommercial = (await api(tokens.manager, "GET", "/dashboards/me")).body?.widgets?.find((w) => w.metricKey === "commercial.placeholder");
  check("a placeholder widget has no drill", mCommercial && mCommercial.drill === undefined);
  const eService = await api(tokens.exec, "GET", "/dashboards/me");
  check("zz-exec with a user override → Service", eService.body?.dashboard?.name === "Service", eService.body?.dashboard?.name);
  const em = widget(eService, "service.gross_margin");
  check("zz-exec: gross margin is never GATED", em && em.code !== "GATED", `${em?.status} ${em?.code ?? ""}`);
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
  const run = await api(tokens.exec, "POST", "/reports/run", {
    type: "invoices_payments",
    aggregates: [{ fn: "sum", field: "invoice.total" }],
    filters: [{ field: "invoice.invoice_date", op: "between", value: [rev.period.from, rev.period.to] }, { field: "invoice.status", op: "neq", value: "Void" }],
  });
  const ref = Math.round(Number(run.body?.aggregates?.[0]?.value ?? 0) * 100) / 100;
  check("Service revenue = /reports/run of the same definition", rev?.status === "ok" && rev.data.value === ref, rev?.status === "ok" ? (rev.data.value === ref ? "equal" : "differs") : rev?.code);
  // Drill links: every metric widget but a placeholder has one, and it runs as the viewer.
  const drillRun = await api(tokens.exec, "POST", "/reports/run", rev?.drill?.definition);
  const drillTotal = Math.round(Number(drillRun.body?.aggregates?.find((a) => a.field === "sum_invoice_total")?.value ?? NaN) * 100) / 100;
  check("the revenue widget's drill runs and its total is the figure", drillRun.status === 200 && drillTotal === rev?.data?.value, `${drillRun.status} ${drillTotal === rev?.data?.value ? "equal" : "differs"}`);
  for (const w of eService.body?.widgets ?? []) {
    const r = await api(tokens.exec, "POST", "/reports/run", w.drill?.definition);
    check(`drill ${w.metricKey} → /reports/run 200`, !!w.drill && r.status === 200, `${r.status} ${r.body?.code ?? ""}`);
  }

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
console.log("\n== G. Executive overview timing (zz-exec, MTD) ==");
const times = [];
let last;
for (let i = 0; i < 5; i++) {
  last = await api(tokens.exec, "GET", "/dashboards/me");
  times.push(last.ms);
}
check("zz-exec is back on the Executive overview", last.body?.dashboard?.name === "Executive overview", last.body?.dashboard?.name);
const sorted = [...times].sort((a, b) => a - b);
console.log(`  round trips (ms): ${times.join(", ")} — median ${sorted[2]}, first ${times[0]}`);
for (const w of last.body?.widgets ?? []) console.log(`      ${w.metricKey.padEnd(28)} ${w.status}${w.code ? ` ${w.code}` : ""} (${w.ms ?? "-"} ms)`);

console.log(`\n${failures ? `${failures} FAILED` : "ALL PASSED"}`);
process.exit(failures ? 1 : 0);
