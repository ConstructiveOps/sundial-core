#!/usr/bin/env node
// scripts/seed-dashboards.mjs — the office dashboards' layouts and who gets them (D-094, R2).
//
//   node scripts/seed-dashboards.mjs            dry run: prints what would change, writes nothing
//   node scripts/seed-dashboards.mjs --apply    writes it
//   node scripts/seed-dashboards.mjs --tenant harmon|conops-demo   one tenant only
//
// THIS FILE IS THE LAYOUT until the admin routes exist (Tim, decision 10): a change to a
// dashboard is a change here + a re-run. Writes SUPABASE ONLY (sundial_dashboards / _widgets /
// _assignments), never Salesforce. Idempotent: a dashboard is matched by (tenant, name); its
// widgets are replaced only when they differ from the layout here; an assignment is upserted on
// (tenant, kind, value). An assignment this file does not name is left alone.
//
// WHO GETS WHAT (Tim, 2026-12-16):
//   Executive / Admin / Manager (access level) → Executive overview
//   department Service → Service; department Residential Solar → Residential
//   Sales → no level or department; Ralph Romano as a user override (Harmon)
//   Harmon only: Dan King, Paige King and Julie King → Executive overview, Ralph Romano → Sales
//   (user overrides — they are Residential Solar, which would otherwise win)
// 2026-12-21 (D-094 am. 1): an EXECUTIVE gets the Executive overview before their department
// (lib/dashboards.js LEVELS_BEFORE_DEPARTMENT); Admins / Managers still go by department.
// Beth Butts (Executive, Service) → Service by user override; zz-manager → Service and
// zz-exec → Sales for the portal's test coverage (ZZ TEST users).
// conops-demo gets the same dashboards and fallbacks, no user overrides.

import { pathToFileURL } from "node:url";
import { metricFor, TYPES_FOR_SHAPE } from "../lib/dashboard-metrics.js";

export const ACTOR = "seed-dashboards";

export const TENANTS = Object.freeze({
  harmon: {
    clientSfId: "a1W7y000007AszBEAS",
    users: [
      { id: "a1O7y00000sTY0nEAG", who: "Dan King", dashboard: "Executive overview" },
      { id: "a1O7y00000sTY2PEAW", who: "Paige King", dashboard: "Executive overview" },
      // Tim, 2026-12-16: Ralph Romano gets Sales; Julie King the overview explicitly (both are
      // Executive / Residential Solar, so without these the department would give them Residential).
      { id: "a1O7y00000r889yEAA", who: "Ralph Romano", dashboard: "Sales" },
      { id: "a1O7y00000sduxhEAA", who: "Julie King", dashboard: "Executive overview" },
      // Tim, 2026-12-21: an Executive now gets the overview before their department (D-094
      // am. 1); Beth Butts (Executive, Service department) stays on Service by override.
      { id: "a1O7y00000ssNjhEAE", who: "Beth Butts", dashboard: "Service" },
      // Tim, 2026-12-17: the portal's test coverage. ZZ TEST users only (CLAUDE.md), so the
      // Dashboard page can be exercised on Service and Sales without a live user's login.
      // scripts/verify-dashboards.mjs relies on these and puts them back if it moves one.
      { id: "a1O7y00000tT2tBEAS", who: "ZZ Manager One (zz-manager)", dashboard: "Service" },
      { id: "a1O7y00000sfFDhEAM", who: "ZZ Exec One (zz-exec)", dashboard: "Sales" },
    ],
  },
  "conops-demo": { clientSfId: "a1W7y000008UvsHEAS", users: [] },
});

const tile = (x, y, title, metric, extra = {}) => ({ x, y, w: 3, h: 2, type: "tile", title, metric, ...extra });

export const DASHBOARDS = Object.freeze([
  {
    name: "Executive overview",
    description: "One row per department: Service, Sales, Residential, Commercial.",
    widgets: [
      tile(0, 0, "Service revenue", "service.revenue", { w: 2 }),
      tile(2, 0, "Average ticket", "service.average_ticket", { w: 2 }),
      tile(4, 0, "Gross margin (before discounts)", "service.gross_margin", { w: 3 }),
      tile(7, 0, "Service Club members", "service.club_members", { w: 3 }),
      tile(10, 0, "Hours per job", "service.hours_per_job", { w: 2 }),
      tile(0, 2, "Leads", "sales.leads"),
      tile(3, 2, "Lead to appointment", "sales.lead_to_appointment"),
      tile(6, 2, "Appointment to sale", "sales.appointment_to_sale"),
      tile(9, 2, "Sales $", "sales.sales_dollars"),
      tile(0, 4, "Cycle time (contract to install)", "residential.cycle_time", { w: 4 }),
      tile(4, 4, "Residential GP %", "residential.gp_percent", { w: 4 }),
      tile(8, 4, "Labor hours vs budget", "residential.labor_vs_budget", { w: 4 }),
      tile(0, 6, "Commercial", "commercial.placeholder", { w: 12 }),
    ],
  },
  {
    name: "Service",
    description: "Service revenue, margin, the Service Club, hours per job and jobs nobody has touched.",
    widgets: [
      tile(0, 0, "Revenue", "service.revenue"),
      tile(3, 0, "Average ticket", "service.average_ticket"),
      tile(6, 0, "Gross margin (before discounts)", "service.gross_margin"),
      tile(9, 0, "Service Club members", "service.club_members"),
      { x: 0, y: 2, w: 8, h: 4, type: "trend", title: "Revenue, last 12 months", metric: "service.revenue_trend", options: { months: 12 } },
      tile(8, 2, "Hours per job", "service.hours_per_job", { w: 4 }),
      { x: 0, y: 6, w: 12, h: 6, type: "table", title: "Revenue and labor hours per job", metric: "service.job_revenue_hours", options: { limit: 25 } },
      { x: 0, y: 12, w: 12, h: 6, type: "list", title: "Jobs untouched for two weeks", metric: "service.untouched_jobs", options: { limit: 50 } },
    ],
  },
  {
    name: "Sales",
    description: "Leads, the funnel, sales and what the leads cost.",
    widgets: [
      tile(0, 0, "Leads", "sales.leads"),
      tile(3, 0, "Lead to appointment", "sales.lead_to_appointment"),
      tile(6, 0, "Appointment to sale", "sales.appointment_to_sale"),
      tile(9, 0, "Sales $", "sales.sales_dollars"),
      { x: 0, y: 2, w: 6, h: 5, type: "bar", title: "Leads by source", metric: "sales.leads_by_source" },
      tile(6, 2, "Cost per lead", "sales.cost_per_lead"),
      tile(9, 2, "Cost per acquisition", "sales.cost_per_acquisition"),
    ],
  },
  {
    name: "Residential",
    description: "Residential solar: cycle time, budget gross profit, sales and installs, the open pipeline and projects nobody has touched.",
    // Tim, 2026-12-21 (D-094 am. 1): the fuller Residential dashboard.
    widgets: [
      tile(0, 0, "Cycle time (contract to install)", "residential.cycle_time"),
      tile(3, 0, "GP % (budget)", "residential.gp_percent"),
      tile(6, 0, "Projects sold", "residential.projects_sold"),
      tile(9, 0, "Installs completed", "residential.installs_completed"),
      { x: 0, y: 2, w: 6, h: 5, type: "bar", title: "Open projects by stage", metric: "residential.open_by_stage" },
      { x: 6, y: 2, w: 6, h: 5, type: "trend", title: "Installs per month, last 12 months", metric: "residential.installs_trend", options: { months: 12 } },
      { x: 0, y: 7, w: 12, h: 6, type: "list", title: "Open projects with no change in 14 days", metric: "residential.untouched_projects", options: { limit: 50 } },
      tile(0, 13, "Labor hours vs budget", "residential.labor_vs_budget", { w: 6 }),
      tile(6, 13, "GP per job a month after install", "residential.gp_after_install", { w: 6 }),
    ],
  },
]);

export const FALLBACKS = Object.freeze([
  { kind: "access_level", value: "Executive", dashboard: "Executive overview" },
  { kind: "access_level", value: "Admin", dashboard: "Executive overview" },
  { kind: "access_level", value: "Manager", dashboard: "Executive overview" },
  { kind: "department", value: "Service", dashboard: "Service" },
  { kind: "department", value: "Residential Solar", dashboard: "Residential" },
]);

/** A layout widget → the row it is stored as (the columns the comparison looks at). */
export function widgetRow(w) {
  return {
    x: w.x, y: w.y, w: w.w, h: w.h, type: w.type, title: w.title,
    source: "metric", metric_key: w.metric, report_id: null,
    default_period: w.defaultPeriod ?? null, comparison: w.comparison ?? "previous_period", options: w.options ?? {},
  };
}
const WIDGET_KEYS = ["x", "y", "w", "h", "type", "title", "source", "metric_key", "report_id", "default_period", "comparison", "options"];
const sameWidgets = (a, b) => {
  const norm = (rows) => rows.map((r) => JSON.stringify(WIDGET_KEYS.map((k) => (k === "options" ? sortKeys(r[k] ?? {}) : r[k] ?? null)))).sort();
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
};
const sortKeys = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

/** Every layout is drawable: a known metric, a widget type that can show it, inside the grid. */
export function checkLayouts(dashboards = DASHBOARDS) {
  const problems = [];
  for (const d of dashboards) {
    for (const w of d.widgets) {
      const m = metricFor(w.metric);
      if (!m) problems.push(`${d.name} / ${w.title}: unknown metric ${w.metric}`);
      else if (!TYPES_FOR_SHAPE[m.shape].includes(w.type)) problems.push(`${d.name} / ${w.title}: a ${w.type} cannot show ${m.shape}`);
      if (w.x < 0 || w.x + w.w > 12 || w.w < 1 || w.h < 1 || w.h > 12) problems.push(`${d.name} / ${w.title}: outside the 12-column grid`);
    }
    // no two widgets overlap
    const cells = new Set();
    for (const w of d.widgets) {
      for (let x = w.x; x < w.x + w.w; x++) for (let y = w.y; y < w.y + w.h; y++) {
        const k = `${x},${y}`;
        if (cells.has(k)) problems.push(`${d.name} / ${w.title}: overlaps another widget at ${k}`);
        cells.add(k);
      }
    }
  }
  return problems;
}

/**
 * What to change for one tenant. PURE.
 * @param existing { dashboards: [{id,name,description,is_active}], widgets: [{dashboard_id,...}], assignments: [{id,kind,value,dashboard_id}] }
 * @returns { createDashboards: [name], updateDashboards: [{id,name}], replaceWidgets: [name], upsertAssignments: [{kind,value,dashboard}], unchanged: [...] }
 */
export function planTenant(tenant, existing, dashboards = DASHBOARDS, fallbacks = FALLBACKS) {
  const byName = new Map(existing.dashboards.map((d) => [d.name, d]));
  const plan = { createDashboards: [], updateDashboards: [], replaceWidgets: [], upsertAssignments: [], unchangedAssignments: 0 };
  for (const d of dashboards) {
    const cur = byName.get(d.name);
    if (!cur) {
      plan.createDashboards.push(d.name);
      plan.replaceWidgets.push(d.name);
      continue;
    }
    if ((cur.description ?? null) !== (d.description ?? null) || cur.is_active !== true) plan.updateDashboards.push({ id: cur.id, name: d.name });
    const have = existing.widgets.filter((w) => w.dashboard_id === cur.id);
    if (!sameWidgets(have, d.widgets.map(widgetRow))) plan.replaceWidgets.push(d.name);
  }
  const wanted = [...fallbacks, ...tenant.users.map((u) => ({ kind: "user", value: u.id, dashboard: u.dashboard, who: u.who }))];
  for (const a of wanted) {
    const cur = existing.assignments.find((x) => x.kind === a.kind && x.value === a.value);
    const curName = cur ? existing.dashboards.find((d) => d.id === cur.dashboard_id)?.name : null;
    if (cur && curName === a.dashboard) plan.unchangedAssignments++;
    else plan.upsertAssignments.push({ ...a, from: curName ?? null });
  }
  return plan;
}

async function loadTenant(sb, clientSfId) {
  const [d, w, a] = await Promise.all([
    sb.from("sundial_dashboards").select("id, name, description, is_active").eq("client_sf_id", clientSfId),
    sb.from("sundial_dashboard_widgets").select("id, dashboard_id, x, y, w, h, type, title, source, metric_key, report_id, default_period, comparison, options").eq("client_sf_id", clientSfId),
    sb.from("sundial_dashboard_assignments").select("id, kind, value, dashboard_id").eq("client_sf_id", clientSfId),
  ]);
  for (const r of [d, w, a]) if (r.error) throw new Error(r.error.message);
  return { dashboards: d.data, widgets: w.data, assignments: a.data };
}

const must = (r, what) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

async function applyTenant(sb, clientSfId, plan) {
  const now = new Date().toISOString();
  for (const name of plan.createDashboards) {
    const d = DASHBOARDS.find((x) => x.name === name);
    must(await sb.from("sundial_dashboards").insert({ client_sf_id: clientSfId, name, description: d.description, is_active: true, created_by: ACTOR, updated_by: ACTOR }), `create ${name}`);
  }
  for (const u of plan.updateDashboards) {
    const d = DASHBOARDS.find((x) => x.name === u.name);
    must(await sb.from("sundial_dashboards").update({ description: d.description, is_active: true, updated_at: now, updated_by: ACTOR }).eq("id", u.id).eq("client_sf_id", clientSfId), `update ${u.name}`);
  }
  const ids = new Map(must(await sb.from("sundial_dashboards").select("id, name").eq("client_sf_id", clientSfId), "reload").map((d) => [d.name, d.id]));
  for (const name of plan.replaceWidgets) {
    const id = ids.get(name);
    must(await sb.from("sundial_dashboard_widgets").delete().eq("dashboard_id", id).eq("client_sf_id", clientSfId), `clear ${name}`);
    const rows = DASHBOARDS.find((x) => x.name === name).widgets.map((w) => ({ ...widgetRow(w), client_sf_id: clientSfId, dashboard_id: id, created_by: ACTOR, updated_by: ACTOR }));
    must(await sb.from("sundial_dashboard_widgets").insert(rows), `widgets ${name}`);
  }
  for (const a of plan.upsertAssignments) {
    must(await sb.from("sundial_dashboard_assignments").upsert(
      { client_sf_id: clientSfId, kind: a.kind, value: a.value, dashboard_id: ids.get(a.dashboard), updated_at: now, created_by: ACTOR, updated_by: ACTOR },
      { onConflict: "client_sf_id,kind,value" },
    ), `assign ${a.kind}`);
  }
}

async function main() {
  const apply = process.argv.includes("--apply");
  const tIdx = process.argv.indexOf("--tenant");
  const only = tIdx > 0 ? process.argv[tIdx + 1] : null;
  if (only && !TENANTS[only]) throw new Error(`--tenant: one of ${Object.keys(TENANTS).join(", ")}`);
  const problems = checkLayouts();
  if (problems.length) throw new Error(`the layouts are not drawable:\n  ${problems.join("\n  ")}`);

  const { getSupabaseClient } = await import("../lib/supabase.js");
  const sb = await getSupabaseClient();
  console.log(apply ? "APPLY — writing Supabase." : "DRY RUN — nothing is written (add --apply).");
  for (const [slug, tenant] of Object.entries(TENANTS)) {
    if (only && only !== slug) continue;
    // The override users must be this tenant's (never a name, never logged beyond who the seed means).
    if (tenant.users.length) {
      const found = must(await sb.from("sundial_user_cache").select("sf_id, active").eq("client_sf_id", tenant.clientSfId).in("sf_id", tenant.users.map((u) => u.id)), "users");
      const missing = tenant.users.filter((u) => !found.some((f) => f.sf_id === u.id && f.active === true));
      if (missing.length) throw new Error(`${slug}: override user(s) not active in this tenant: ${missing.map((u) => u.id).join(", ")}`);
    }
    const plan = planTenant(tenant, await loadTenant(sb, tenant.clientSfId));
    console.log(`\n${slug} (${tenant.clientSfId})`);
    console.log(`  create dashboards:   ${plan.createDashboards.join(", ") || "none"}`);
    console.log(`  update dashboards:   ${plan.updateDashboards.map((u) => u.name).join(", ") || "none"}`);
    console.log(`  replace widgets of:  ${plan.replaceWidgets.map((n) => `${n} (${DASHBOARDS.find((d) => d.name === n).widgets.length})`).join(", ") || "none"}`);
    console.log(`  assignments:         ${plan.upsertAssignments.length} to write, ${plan.unchangedAssignments} already right`);
    for (const a of plan.upsertAssignments) console.log(`    ${a.kind} ${a.kind === "user" ? `${a.value} (${a.who})` : a.value} → ${a.dashboard}${a.from ? ` (was ${a.from})` : ""}`);
    if (apply) {
      await applyTenant(sb, tenant.clientSfId, plan);
      const again = planTenant(tenant, await loadTenant(sb, tenant.clientSfId));
      const left = again.createDashboards.length + again.updateDashboards.length + again.replaceWidgets.length + again.upsertAssignments.length;
      if (left) throw new Error(`${slug}: after --apply the plan still has ${left} change(s)`);
      console.log("  applied; a re-plan finds nothing left to change.");
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => {
    console.error(`seed-dashboards: ${e.message}`);
    process.exit(1);
  });
}
