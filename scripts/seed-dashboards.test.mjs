// Tests for scripts/seed-dashboards.mjs (D-094): the layouts are drawable, the plan is
// idempotent, and who gets what is exactly Tim's 2026-12-16 list.
// Run with: npm test

import test from "node:test";
import assert from "node:assert/strict";
import { DASHBOARDS, FALLBACKS, TENANTS, checkLayouts, planTenant, widgetRow } from "./seed-dashboards.mjs";

const EMPTY = { dashboards: [], widgets: [], assignments: [] };

/** The state an --apply leaves behind. */
function applied(tenant) {
  const dashboards = DASHBOARDS.map((d, i) => ({ id: `id${i}`, name: d.name, description: d.description, is_active: true }));
  const id = (name) => dashboards.find((d) => d.name === name).id;
  return {
    dashboards,
    widgets: DASHBOARDS.flatMap((d) => d.widgets.map((w) => ({ ...widgetRow(w), dashboard_id: id(d.name) }))),
    assignments: [...FALLBACKS, ...tenant.users.map((u) => ({ kind: "user", value: u.id, dashboard: u.dashboard }))]
      .map((a, i) => ({ id: `a${i}`, kind: a.kind, value: a.value, dashboard_id: id(a.dashboard) })),
  };
}

test("every layout is drawable: known metrics, the right widget types, inside the grid, no overlaps", () => {
  assert.deepEqual(checkLayouts(), []);
  assert.deepEqual(DASHBOARDS.map((d) => d.name), ["Executive overview", "Service", "Sales", "Residential"]);
  const bad = [{ name: "X", widgets: [{ x: 10, y: 0, w: 3, h: 2, type: "bar", title: "t", metric: "service.revenue" }, { x: 10, y: 1, w: 1, h: 1, type: "tile", title: "u", metric: "nope" }] }];
  assert.equal(checkLayouts(bad).length, 4); // outside, wrong type, unknown metric, overlap
});

test("who gets what: office levels → Executive overview; Service and Residential Solar departments; Sales by user only; the overrides on Harmon only", () => {
  assert.deepEqual(FALLBACKS.map((a) => `${a.kind}:${a.value}→${a.dashboard}`), [
    "access_level:Executive→Executive overview",
    "access_level:Admin→Executive overview",
    "access_level:Manager→Executive overview",
    "department:Service→Service",
    "department:Residential Solar→Residential",
  ]);
  assert.ok(!FALLBACKS.some((a) => a.dashboard === "Sales"));
  assert.deepEqual(TENANTS.harmon.users.map((u) => [u.who, u.id, u.dashboard]), [
    ["Dan King", "a1O7y00000sTY0nEAG", "Executive overview"],
    ["Paige King", "a1O7y00000sTY2PEAW", "Executive overview"],
    ["Ralph Romano", "a1O7y00000r889yEAA", "Sales"],
    ["Julie King", "a1O7y00000sduxhEAA", "Executive overview"],
    ["Beth Butts", "a1O7y00000ssNjhEAE", "Service"],
    ["ZZ Manager One (zz-manager)", "a1O7y00000tT2tBEAS", "Service"],
    ["ZZ Exec One (zz-exec)", "a1O7y00000sfFDhEAM", "Sales"],
  ]);
  assert.deepEqual(TENANTS["conops-demo"].users, []);
});

test("plan: an empty tenant gets everything; an applied one nothing; a moved assignment or an edited layout is put back", () => {
  const first = planTenant(TENANTS.harmon, EMPTY);
  assert.deepEqual(first.createDashboards, DASHBOARDS.map((d) => d.name));
  assert.deepEqual(first.replaceWidgets, DASHBOARDS.map((d) => d.name));
  assert.equal(first.upsertAssignments.length, 12);
  const done = applied(TENANTS.harmon);
  assert.deepEqual(planTenant(TENANTS.harmon, done), { createDashboards: [], updateDashboards: [], replaceWidgets: [], upsertAssignments: [], unchangedAssignments: 12 });
  // widget order in the database does not matter
  assert.equal(planTenant(TENANTS.harmon, { ...done, widgets: [...done.widgets].reverse() }).replaceWidgets.length, 0);
  // a widget moved by hand, an assignment pointed elsewhere, a deactivated dashboard
  const moved = structuredClone(done);
  moved.widgets[0].x = 1;
  moved.assignments.find((a) => a.value === "Manager").dashboard_id = moved.dashboards.find((d) => d.name === "Sales").id;
  moved.dashboards.find((d) => d.name === "Residential").is_active = false;
  const p = planTenant(TENANTS.harmon, moved);
  assert.deepEqual(p.replaceWidgets, ["Executive overview"]);
  assert.deepEqual(p.upsertAssignments.map((a) => [a.value, a.dashboard, a.from]), [["Manager", "Executive overview", "Sales"]]);
  assert.deepEqual(p.updateDashboards.map((u) => u.name), ["Residential"]);
  // an assignment the seed does not name is left alone
  const extra = structuredClone(done);
  extra.assignments.push({ id: "x", kind: "user", value: "a0USOMEONE", dashboard_id: extra.dashboards[2].id });
  assert.equal(planTenant(TENANTS.harmon, extra).upsertAssignments.length, 0);
  // conops-demo: the fallbacks only
  assert.equal(planTenant(TENANTS["conops-demo"], EMPTY).upsertAssignments.length, 5);
});
