// lib/dashboards.js — which dashboard a user gets, and what a period means (D-094, R2;
// docs/reporting-module.md §7). PURE: no I/O. The sundial-reports Lambda (dashboards.js)
// reads the rows and calls these.
//
// RESOLUTION (Tim, 2026-12-16): the user's own assignment, then their Default_Department__c,
// then their Access_Level__c, then nothing (the empty state). An assignment whose dashboard is
// inactive is skipped, so the next rule applies. One assignment per (tenant, kind, value) is a
// unique index, so each step finds at most one.
//
// PERIODS — Arizona dates (America/Phoenix, no daylight saving), both ends INCLUSIVE:
//   mtd         the 1st of this month → today            (the default)
//   last_month  the whole of last month
//   qtd         the 1st of this quarter → today
//   ytd         January 1 → today
//   custom      from → to, from ≤ to, at most MAX_CUSTOM_DAYS days
// COMPARISONS (a widget's `comparison`):
//   previous_period        (the default) mtd → the SAME DAYS of last month (Dec 1–16 vs Nov
//                          1–16; Tim's decision 3 — all of last month always looks like a
//                          drop); last_month → the month before; qtd → the same days of last
//                          quarter; ytd → the same days of last year; custom → the equal-length
//                          span just before it
//   last_month             the whole calendar month before the period's first day
//   same_period_last_year  both ends a year earlier (Feb 29 → Feb 28)
//   none                   no comparison

import { arizonaToday } from "./report-def.js";

export const PERIOD_KEYS = Object.freeze(["mtd", "last_month", "qtd", "ytd", "custom"]);
export const DEFAULT_PERIOD = "mtd";
export const COMPARISONS = Object.freeze(["previous_period", "last_month", "same_period_last_year", "none"]);
export const DEFAULT_COMPARISON = "previous_period";
export const MAX_CUSTOM_DAYS = 1096; // three years, a leap day included
export const ASSIGNMENT_KINDS = Object.freeze(["user", "department", "access_level"]);
// Access levels whose level assignment is tried BEFORE the department (D-094 am. 1, Tim
// 2026-12-21): nearly every office user carries Default_Department__c = Residential Solar, so
// Executives were landing on Residential. Admins and Managers still go by department.
export const LEVELS_BEFORE_DEPARTMENT = Object.freeze(["Executive"]);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// --- date arithmetic on "YYYY-MM-DD" (UTC midnight stands in for an Arizona date) ----------
const toUtc = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const fromUtc = (dt) => dt.toISOString().slice(0, 10);
export const addDays = (ymd, n) => {
  const dt = toUtc(ymd);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fromUtc(dt);
};
const parts = (ymd) => ymd.split("-").map(Number);
/** The first of the month holding `ymd`, shifted by `delta` months. */
export const monthStartOf = (ymd, delta = 0) => {
  const [y, m] = parts(ymd);
  return fromUtc(new Date(Date.UTC(y, m - 1 + delta, 1)));
};
/** The last day of the month holding `ymd`. */
export const monthEndOf = (ymd) => {
  const [y, m] = parts(ymd);
  return fromUtc(new Date(Date.UTC(y, m, 0)));
};
const quarterStartOf = (ymd, delta = 0) => {
  const [y, m] = parts(ymd);
  return fromUtc(new Date(Date.UTC(y, Math.floor((m - 1) / 3) * 3 + 3 * delta, 1)));
};
/** Days from a to b, b − a (both dates). */
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
export const daysInMonth = (ymd) => Number(monthEndOf(ymd).slice(8));
const minDate = (a, b) => (a < b ? a : b);
/** The same day `n` months earlier, clamped to that month's last day. */
const monthsEarlier = (ymd, n) => {
  const s = monthStartOf(ymd, -n);
  return `${s.slice(0, 8)}${String(Math.min(parts(ymd)[2], daysInMonth(s))).padStart(2, "0")}`;
};
/** One year earlier; Feb 29 becomes Feb 28. */
const yearEarlier = (ymd) => {
  const [y, m, d] = parts(ymd);
  const last = Number(monthEndOf(`${y - 1}-${String(m).padStart(2, "0")}-01`).slice(8));
  return `${y - 1}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
};

export function isDate(v) {
  return typeof v === "string" && DATE_RE.test(v) && fromUtc(toUtc(v)) === v;
}

/** "Dec 1–16, 2026", "November 2026", "Nov 3, 2026", "Dec 20, 2025 – Jan 4, 2026". */
export function rangeLabel(from, to) {
  const [fy, fm, fd] = parts(from);
  const [ty, tm, td] = parts(to);
  if (from === to) return `${MONTHS[fm - 1]} ${fd}, ${fy}`;
  if (fd === 1 && to === monthEndOf(to) && fy === ty && fm === tm) return `${MONTHS_LONG[fm - 1]} ${fy}`;
  if (fy === ty && fm === tm) return `${MONTHS[fm - 1]} ${fd}–${td}, ${fy}`;
  if (fy === ty) return `${MONTHS[fm - 1]} ${fd} – ${MONTHS[tm - 1]} ${td}, ${fy}`;
  return `${MONTHS[fm - 1]} ${fd}, ${fy} – ${MONTHS[tm - 1]} ${td}, ${ty}`;
}

const range = (key, from, to) => ({ key, from, to, label: rangeLabel(from, to) });

/**
 * The page's period. `q` is the query string ({ period, from, to }); a missing period is the
 * default (mtd). Returns { ok: true, period } or { ok: false, code, field, message }.
 */
export function resolvePeriod(q = {}, now = new Date()) {
  const today = arizonaToday(now);
  const key = q.period === undefined || q.period === null || q.period === "" ? DEFAULT_PERIOD : q.period;
  const bad = (code, field, message) => ({ ok: false, code, field, message });
  if (!PERIOD_KEYS.includes(key)) return bad("BAD_PERIOD", "period", `period: one of ${PERIOD_KEYS.join(", ")}.`);
  if (key !== "custom" && ((q.from ?? "") !== "" || (q.to ?? "") !== "")) {
    return bad("BAD_PERIOD", "from", "from / to go with period=custom only.");
  }
  switch (key) {
    case "mtd":
      return { ok: true, period: range(key, monthStartOf(today), today) };
    case "last_month": {
      const s = monthStartOf(today, -1);
      return { ok: true, period: range(key, s, monthEndOf(s)) };
    }
    case "qtd":
      return { ok: true, period: range(key, quarterStartOf(today), today) };
    case "ytd":
      return { ok: true, period: range(key, `${today.slice(0, 4)}-01-01`, today) };
    default: {
      if (!isDate(q.from)) return bad("BAD_PERIOD", "from", "from: a date, YYYY-MM-DD.");
      if (!isDate(q.to)) return bad("BAD_PERIOD", "to", "to: a date, YYYY-MM-DD.");
      if (q.from > q.to) return bad("BAD_PERIOD", "to", "to: on or after from.");
      if (daysBetween(q.from, q.to) + 1 > MAX_CUSTOM_DAYS) return bad("BAD_PERIOD", "to", `A custom period is at most ${MAX_CUSTOM_DAYS} days (three years).`);
      return { ok: true, period: range(key, q.from, q.to) };
    }
  }
}

/** The span a widget compares its period with, or null (comparison "none"). */
export function comparisonRange(period, comparison = DEFAULT_COMPARISON) {
  const c = COMPARISONS.includes(comparison) ? comparison : DEFAULT_COMPARISON;
  if (c === "none") return null;
  if (c === "last_month") {
    const s = monthStartOf(period.from, -1);
    return range("compare", s, monthEndOf(s));
  }
  if (c === "same_period_last_year") return range("compare", yearEarlier(period.from), yearEarlier(period.to));
  // previous_period
  switch (period.key) {
    case "mtd": {
      const s = monthStartOf(period.from, -1);
      return range("compare", s, minDate(addDays(s, daysBetween(period.from, period.to)), monthEndOf(s)));
    }
    case "last_month": {
      const s = monthStartOf(period.from, -1);
      return range("compare", s, monthEndOf(s));
    }
    case "qtd":
      // The same calendar day three months back (Dec 16 → Sep 16; Mar 31 → Dec 31).
      return range("compare", quarterStartOf(period.from, -1), monthsEarlier(period.to, 3));
    case "ytd":
      return range("compare", yearEarlier(period.from), yearEarlier(period.to));
    default: {
      const n = daysBetween(period.from, period.to) + 1;
      return range("compare", addDays(period.from, -n), addDays(period.from, -1));
    }
  }
}

/**
 * Which dashboard: the first of user → (an Executive's) access level → department → access
 * level whose dashboard is active (LEVELS_BEFORE_DEPARTMENT).
 * @param {Array<{kind, value, dashboard_id}>} assignments  the tenant's rows for this user's three keys
 * @param {Set<string>|string[]} activeIds  ids of the tenant's ACTIVE dashboards
 * @param {{ id, defaultDepartment, accessLevel }} user
 * @returns {{ dashboardId, resolvedBy } | null}
 */
export function pickAssignment(assignments, activeIds, user) {
  const active = activeIds instanceof Set ? activeIds : new Set(activeIds);
  const keys = { user: user?.id ?? null, department: user?.defaultDepartment ?? null, access_level: user?.accessLevel ?? null };
  const order = LEVELS_BEFORE_DEPARTMENT.includes(keys.access_level) ? ["user", "access_level", "department"] : ASSIGNMENT_KINDS;
  for (const kind of order) {
    if (!keys[kind]) continue;
    const a = (assignments || []).find((x) => x.kind === kind && x.value === keys[kind] && active.has(x.dashboard_id));
    if (a) return { dashboardId: a.dashboard_id, resolvedBy: kind };
  }
  return null;
}
