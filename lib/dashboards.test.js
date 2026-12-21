// Tests for lib/dashboards.js (D-094): periods, comparisons, which dashboard a user gets.
// Run with: npm test

import test from "node:test";
import assert from "node:assert/strict";
import { resolvePeriod, comparisonRange, pickAssignment, rangeLabel, MAX_CUSTOM_DAYS } from "./dashboards.js";

// 2026-12-16 10:00 AM in Arizona (UTC-7, no daylight saving).
const NOW = new Date("2026-12-16T17:00:00Z");
const span = (r) => (r ? [r.from, r.to] : null);
const period = (q, now = NOW) => {
  const r = resolvePeriod(q, now);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.period;
};

test("periods: month to date by default; last month; quarter to date; year to date — Arizona dates", () => {
  assert.deepEqual(span(period({})), ["2026-12-01", "2026-12-16"]);
  assert.equal(period({}).key, "mtd");
  assert.deepEqual(span(period({ period: "last_month" })), ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(span(period({ period: "qtd" })), ["2026-10-01", "2026-12-16"]);
  assert.deepEqual(span(period({ period: "ytd" })), ["2026-01-01", "2026-12-16"]);
  // 11:30 PM Dec 31 in Phoenix is still Dec 31 (UTC is already January 1).
  assert.deepEqual(span(period({}, new Date("2027-01-01T06:30:00Z"))), ["2026-12-01", "2026-12-31"]);
});

test("custom: from ≤ to, real dates, at most three years; from / to only with custom", () => {
  assert.deepEqual(span(period({ period: "custom", from: "2026-03-01", to: "2026-03-31" })), ["2026-03-01", "2026-03-31"]);
  for (const q of [
    { period: "custom", from: "2026-03-01" },
    { period: "custom", from: "2026-02-30", to: "2026-03-01" },
    { period: "custom", from: "2026-03-02", to: "2026-03-01" },
    { period: "custom", from: "2023-01-01", to: "2026-03-01" },
    { period: "mtd", from: "2026-01-01" },
    { period: "week" },
  ]) {
    const r = resolvePeriod(q, NOW);
    assert.equal(r.ok, false, JSON.stringify(q));
    assert.equal(r.code, "BAD_PERIOD");
  }
  assert.equal(resolvePeriod({ period: "custom", from: "2024-01-01", to: "2026-12-31" }, NOW).ok, true); // 1,096 days
  assert.equal(MAX_CUSTOM_DAYS, 1096);
});

test("previous period: MTD = the same days of last month (Tim, decision 3), clamped to its end", () => {
  assert.deepEqual(span(comparisonRange(period({}))), ["2026-11-01", "2026-11-16"]);
  // March 31 → February has no 31st: the whole of February.
  const mar = period({}, new Date("2026-03-31T17:00:00Z"));
  assert.deepEqual(span(comparisonRange(mar)), ["2026-02-01", "2026-02-28"]);
  // January → December of last year.
  assert.deepEqual(span(comparisonRange(period({}, new Date("2027-01-05T17:00:00Z")))), ["2026-12-01", "2026-12-05"]);
});

test("previous period: last month → the month before; QTD → same days of last quarter; YTD → same days last year; custom → the span before", () => {
  assert.deepEqual(span(comparisonRange(period({ period: "last_month" }))), ["2026-10-01", "2026-10-31"]);
  // The same calendar day, three months back (clamped to that month's end).
  assert.deepEqual(span(comparisonRange(period({ period: "qtd" }))), ["2026-07-01", "2026-09-16"]);
  assert.deepEqual(span(comparisonRange(period({ period: "ytd" }))), ["2025-01-01", "2025-12-16"]);
  assert.deepEqual(span(comparisonRange(period({ period: "custom", from: "2026-03-01", to: "2026-03-10" }))), ["2026-02-19", "2026-02-28"]);
  // Q1 → Q4 of last year; a long quarter clamps to the end of the shorter one.
  assert.deepEqual(span(comparisonRange(period({ period: "qtd" }, new Date("2026-03-31T17:00:00Z")))), ["2025-10-01", "2025-12-31"]);
});

test("comparison kinds: last_month, same_period_last_year (Feb 29 → Feb 28), none", () => {
  const p = period({ period: "custom", from: "2028-02-10", to: "2028-02-29" });
  assert.deepEqual(span(comparisonRange(p, "last_month")), ["2028-01-01", "2028-01-31"]);
  assert.deepEqual(span(comparisonRange(p, "same_period_last_year")), ["2027-02-10", "2027-02-28"]);
  assert.equal(comparisonRange(p, "none"), null);
  // an unknown kind is the default
  assert.deepEqual(span(comparisonRange(period({}), "sideways")), ["2026-11-01", "2026-11-16"]);
});

test("labels", () => {
  assert.equal(rangeLabel("2026-12-01", "2026-12-16"), "Dec 1–16, 2026");
  assert.equal(rangeLabel("2026-11-01", "2026-11-30"), "November 2026");
  assert.equal(rangeLabel("2026-10-01", "2026-12-16"), "Oct 1 – Dec 16, 2026");
  assert.equal(rangeLabel("2025-12-20", "2026-01-04"), "Dec 20, 2025 – Jan 4, 2026");
  assert.equal(rangeLabel("2026-12-16", "2026-12-16"), "Dec 16, 2026");
});

test("resolution: user, then (an Executive's) level, then department, then access level, then nothing; an inactive dashboard is skipped", () => {
  const A = [
    { kind: "user", value: "U1", dashboard_id: "exec" },
    { kind: "department", value: "Service", dashboard_id: "service" },
    { kind: "department", value: "Residential Solar", dashboard_id: "res" },
    { kind: "access_level", value: "Executive", dashboard_id: "exec" },
    { kind: "access_level", value: "Manager", dashboard_id: "exec" },
  ];
  const active = ["exec", "service", "res"];
  const pick = (user, act = active) => pickAssignment(A, act, user);
  assert.deepEqual(pick({ id: "U1", defaultDepartment: "Residential Solar", accessLevel: "Executive" }), { dashboardId: "exec", resolvedBy: "user" });
  // D-094 am. 1: an Executive gets the Executive level's dashboard before their department's ...
  assert.deepEqual(pick({ id: "U2", defaultDepartment: "Residential Solar", accessLevel: "Executive" }), { dashboardId: "exec", resolvedBy: "access_level" });
  assert.deepEqual(pick({ id: "U2", defaultDepartment: "Service", accessLevel: "Executive" }), { dashboardId: "exec", resolvedBy: "access_level" });
  // ... unless that dashboard is inactive (then the department), and an override still wins
  assert.deepEqual(pick({ id: "U2", defaultDepartment: "Residential Solar", accessLevel: "Executive" }, ["service", "res"]), { dashboardId: "res", resolvedBy: "department" });
  assert.deepEqual(pickAssignment([...A, { kind: "user", value: "U7", dashboard_id: "service" }], active, { id: "U7", defaultDepartment: null, accessLevel: "Executive" }), { dashboardId: "service", resolvedBy: "user" });
  // Admins and Managers still go by department
  assert.deepEqual(pick({ id: "U8", defaultDepartment: "Residential Solar", accessLevel: "Admin" }), { dashboardId: "res", resolvedBy: "department" });
  assert.deepEqual(pick({ id: "U9", defaultDepartment: "Residential Solar", accessLevel: "Manager" }), { dashboardId: "res", resolvedBy: "department" });
  assert.deepEqual(pick({ id: "U3", defaultDepartment: "Roofing", accessLevel: "Manager" }), { dashboardId: "exec", resolvedBy: "access_level" });
  assert.deepEqual(pick({ id: "U4", defaultDepartment: null, accessLevel: "Manager" }), { dashboardId: "exec", resolvedBy: "access_level" });
  assert.equal(pick({ id: "U5", defaultDepartment: null, accessLevel: "Sales Rep" }), null);
  // the department's dashboard is inactive: fall through to the level
  assert.deepEqual(pick({ id: "U6", defaultDepartment: "Service", accessLevel: "Manager" }, ["exec", "res"]), { dashboardId: "exec", resolvedBy: "access_level" });
  // a value never crosses kinds: a user id "Service" is not the Service department
  assert.equal(pickAssignment([{ kind: "user", value: "Service", dashboard_id: "service" }], ["service"], { id: "X", defaultDepartment: "Service" }), null);
});
