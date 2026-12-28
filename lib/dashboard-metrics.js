// lib/dashboard-metrics.js — the dashboard metrics (D-094, R2; docs/reporting-module.md §7).
//
// EVERY NUMBER HERE COMES FROM THE REPORT ENGINE. A metric is a few ordinary report
// definitions (lib/report-types.js), each validated by normalizeDefinition with the VIEWER's
// gates and run by public.sundial_report_run over the Supabase cache — never Salesforce, never
// a hand-written query, never a column name the catalog does not offer. JS only does what the
// engine cannot: medians, clock hours with the 12-hour rule, margin from unit costs, GP weighted
// by contract amount, the D-085 dealer split, prorated spend, coverage.
//
// "NOT AVAILABLE", NEVER A ZERO (Tim, decision 4). A metric throws NotAvailable(code, reason):
//   GATED             the viewer's gates strip a column it needs (cost, marketing spend)
//   NO_SYNC           a source object has no successful sync on record (checked by the caller)
//   LOW_COVERAGE      the fields it needs are filled on under COVERAGE_MIN of the records
//   NO_DENOMINATOR    a ratio / median / average over nothing
//   TOO_MANY_RECORDS  a row fetch passed MAX_FETCH_PAGES pages — never a partial number
//   NO_SPEND / NO_LINKED_CALLS   the input that does not exist yet
//   PLACEHOLDER       not built
// A plain count or sum over a synced source is a real 0 ("$0 revenue, 0 invoices").
//
// A metric: { key, label, shape, unit, sources, compute(ctx, ranges, options) }
//   shape    value (a tile) | series (a trend) | breakdown (a bar) | table | list
//   unit     currency | count | percent | days | hours | ratio
//   sources  the cache objects it reads (cache_sync_runs keys) — the caller checks their sync
//   compute  → the widget's `data` (see each), or throws NotAvailable
// ranges = { current: { from, to }, compare: { from, to } | null }.
// ctx = makeEngine(...): aggregate(def) / grouped(def) / fetchRows(def), plus ctx.today and
// ctx.now. Runs are memoized per request, so the Executive overview's shared reads run once.

import { normalizeDefinition } from "./report-def.js";
import { CATALOG } from "./report-catalog/index.js";
import { reportType, fieldsOf } from "./report-types.js";
import { stripDefinition } from "./saved-reports.js";
import { resolveDealerTerms } from "./dealer-terms.js";
import { SOLAR_TERMINAL_STAGES } from "./stage-rules.js";
import { arizonaToday } from "./report-def.js";
import { materialRule, PO_COUNTING_STATUSES } from "./service-material.js";
import { addDays, daysBetween, daysInMonth, monthStartOf, monthEndOf } from "./dashboards.js";

export const COVERAGE_MIN = 0.2; // Tim, decision 5: always shown; not available only below 20%
export const MISSING_COST_MAX = 0.2; // decision 6: margin not available past 20% of revenue without cost
export const MAX_CALL_HOURS = 12; // a visit over 12 h is left out and counted
export const UNTOUCHED_DAYS = 14;
// Left out of the untouched-projects list (Tim, 2026-12-21): they wait on money, not work.
export const UNTOUCHED_SOLAR_EXCLUDED_STAGES = Object.freeze(["Billing", "Billing Complete - Pending Closeout"]);
export const MAX_FETCH_PAGES = 4; // 4 × 5,000 rows
export const PAGE_ROWS = 5000;

export class NotAvailable extends Error {
  constructor(code, reason) {
    super(reason);
    this.code = code;
    this.reason = reason;
  }
}
const na = (code, reason) => {
  throw new NotAvailable(code, reason);
};

// What a stripped gate means, in the words a viewer sees.
const GATE_REASONS = {
  "service.costing.read": "Cost figures are limited to Admin and Executive.",
  "dashboards.spend.read": "Marketing spend is limited to Admin and Executive.",
};

/**
 * The engine, for one viewer, one tenant, one request.
 * @param {{ rpc: (wire) => Promise<object>, heldGates: string[], now?: Date, today: string, catalog?: object }} o
 *   rpc runs public.sundial_report_run for the viewer's tenant and returns its jsonb.
 *   countingPoExists: () => Promise<boolean>, one indexed row read: does any PO of this tenant
 *   count as cost (D-099)? A failed or absent check is never read as "no".
 */
export function makeEngine({ rpc, heldGates, now = new Date(), today, catalog, maxPages = MAX_FETCH_PAGES, countingPoExists }) {
  const memo = new Map();
  let poCheck = null;
  const normalize = (def) => {
    const n = normalizeDefinition(def, { heldGates, now, ...(catalog ? { catalog } : {}) });
    // A refused definition is a bug in this file, not the viewer's problem.
    if (!n.ok) throw new Error(`dashboard definition refused: ${n.body.code} ${n.body.field} — ${n.body.message}`);
    if (n.stripped.length) {
      const gate = gateOf(def, n.stripped[0], catalog ?? CATALOG);
      na("GATED", GATE_REASONS[gate] ?? "This figure needs a permission you do not have.");
    }
    return n;
  };
  const call = (wire) => {
    const k = JSON.stringify(wire);
    if (!memo.has(k)) memo.set(k, rpc(wire));
    return memo.get(k);
  };
  return {
    now,
    today,
    calls: () => memo.size,
    /** Does any PO count for this tenant? Asked once per request. Unknown = not available. */
    async anyCountingPo() {
      poCheck ??= (async () => countingPoExists())();
      let known;
      try {
        known = await poCheck;
      } catch (e) {
        console.error("dashboards: purchase order check failed:", e?.message || String(e));
      }
      if (typeof known !== "boolean") na("PO_CHECK_FAILED", "Purchase orders could not be checked, so this figure might leave out their cost. Reload to try again.");
      return known;
    },
    /** Grand totals only: { name: number }. */
    async aggregate(def) {
      const n = normalize({ ...def, limit: 1 });
      const data = await call(n.wire);
      const out = {};
      for (const t of n.totals) out[t.field] = num(data?.aggregates?.[t.field]);
      return out;
    },
    /** A grouped run: [{ key, <aggregate name>: number }]. */
    async grouped(def) {
      const n = normalize(def);
      const data = await call({ ...n.wire, totals: false });
      if (data?.truncated) na("TOO_MANY_RECORDS", "Too many groups for this period.");
      return (data?.rows ?? []).map((r) => {
        const o = { key: r[0] };
        n.output.slice(1).forEach((c, i) => (o[c.field] = num(r[i + 1])));
        return o;
      });
    },
    /**
     * Every matching row, paged, as objects keyed by "<alias>.<column>" (+ `_records`, each
     * record alias's { sfId, name }). More than maxPages pages = TOO_MANY_RECORDS.
     * `without`: joins of the type this read does not use, left out of the query.
     */
    async fetchRows(def, { without = [] } = {}) {
      const n = normalize({ ...def, limit: PAGE_ROWS });
      if (without.length) {
        const keep = (x) => !without.includes(x.alias);
        n.wire = { ...n.wire, joins: n.wire.joins.filter(keep), records: n.wire.records.filter(keep) };
      }
      const out = [];
      for (let page = 0; page < maxPages; page++) {
        const data = await call({ ...n.wire, offset: page * PAGE_ROWS, totals: false });
        const rows = data?.rows ?? [];
        rows.forEach((r, i) => {
          const o = { _records: data?.records?.[i] ?? {} };
          n.output.forEach((c, j) => (o[c.field] = r[j]));
          out.push(o);
        });
        if (!data?.truncated) return out;
      }
      return na("TOO_MANY_RECORDS", "Too many records in this period to work this figure out.");
    },
  };
}

/** The gate of a stripped "<alias>.<column>", resolved through the type (for the wording only). */
function gateOf(def, ref, catalog = CATALOG) {
  const t = reportType(def.type);
  const [alias, column] = ref.split(".");
  return (t && fieldsOf(t, alias, catalog)?.find((f) => f.column === column)?.gate) ?? null;
}

const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
const between = (field, r) => ({ field, op: "between", value: [r.from, r.to] });
const NOT_VOID = { field: "invoice.status", op: "neq", value: "Void" };
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const round = (v, d = 2) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const pct = (a, b) => (b ? (a / b) * 100 : null);
const coverage = (covered, total, noun) => ({ covered, total, ratio: total ? round(covered / total, 4) : null, label: `${covered} of ${total} ${noun}` });
/** Below COVERAGE_MIN (decision 5) → not available; the reason names the coverage. */
const needCoverage = (cov, what) => {
  if (cov.total > 0 && cov.covered / cov.total < COVERAGE_MIN) {
    na("LOW_COVERAGE", `Only ${cov.label} ${what} — under ${COVERAGE_MIN * 100}%.`);
  }
};

/** A value metric: the same compute for the period and (if any) the comparison span. */
function comparable(fn) {
  return async (ctx, ranges, options) => {
    const [cur, cmp] = await Promise.all([
      fn(ctx, ranges.current, options),
      ranges.compare ? fn(ctx, ranges.compare, options).catch((e) => (e instanceof NotAvailable ? { notAvailable: e } : Promise.reject(e))) : null,
    ]);
    const out = { ...cur };
    if (ranges.compare) {
      const cv = cmp?.notAvailable ? null : cmp?.value ?? null;
      out.compareValue = cv;
      if (cmp?.notAvailable) out.compareReason = cmp.notAvailable.reason;
      out.delta = cur.value !== null && cv !== null ? round(cur.value - cv) : null;
      out.deltaPct = cur.value !== null && cv ? round(((cur.value - cv) / Math.abs(cv)) * 100, 1) : null;
      if (cur.values && cmp?.values) {
        out.values = cur.values.map((v) => ({ ...v, compareValue: cmp.values.find((x) => x.key === v.key)?.value ?? null }));
      }
    }
    return out;
  };
}

// --- shared reads ---------------------------------------------------------------------------

/** Non-Void invoices dated in r: [{ jobId, total, jobName, customer }]. */
async function invoicesIn(ctx, r) {
  const rows = await ctx.fetchRows({
    type: "invoices_payments",
    columns: ["invoice.service_job_sf_id", "invoice.total"],
    filters: [between("invoice.invoice_date", r), NOT_VOID],
  });
  return rows.map((x) => ({
    jobId: x["invoice.service_job_sf_id"] ?? null,
    total: num(x["invoice.total"]) ?? 0,
    jobName: x._records?.job?.name ?? null,
    customer: x._records?.customer?.name ?? null,
  }));
}

/**
 * Complete calls' clock hours by job, for jobs whose newest non-Void invoice is dated in r
 * (actual start → end; over MAX_CALL_HOURS left out and counted; no times / negative counted).
 */
async function callHoursByJob(ctx, r) {
  const rows = await ctx.fetchRows({
    type: "service_calls",
    columns: ["call.sundial_service_job_sf_id", "call.actual_start", "call.actual_end"],
    filters: [between("invoice.invoice_date", r), { field: "call.status", op: "eq", value: "Complete" }],
  });
  return hoursOf(rows, "call.sundial_service_job_sf_id");
}

/** Sum clock hours per key, with the 12-hour rule. */
export function hoursOf(rows, keyField) {
  const byKey = new Map();
  let overLimit = 0;
  let noTimes = 0;
  for (const x of rows) {
    const s = Date.parse(x["call.actual_start"] ?? "");
    const e = Date.parse(x["call.actual_end"] ?? "");
    if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) {
      noTimes++;
      continue;
    }
    const h = (e - s) / 3_600_000;
    if (h > MAX_CALL_HOURS) {
      overLimit++;
      continue;
    }
    const k = x[keyField];
    byKey.set(k, (byKey.get(k) ?? 0) + h);
  }
  return { byKey, overLimit, noTimes, calls: rows.length };
}

/** Prorated marketing spend in r: { total, bySource: Map, rows }. Gated dashboards.spend.read. */
async function spendIn(ctx, r) {
  const rows = await ctx.fetchRows({
    type: "marketing_spend",
    columns: ["spend.month", "spend.lead_source", "spend.amount"],
    filters: [between("spend.month", { from: monthStartOf(r.from), to: r.to })],
  });
  const bySource = new Map();
  for (const x of rows) {
    const m = x["spend.month"];
    const amount = num(x["spend.amount"]) ?? 0;
    const from = m > r.from ? m : r.from;
    const end = monthEndOf(m);
    const to = end < r.to ? end : r.to;
    if (to < from) continue;
    const share = (daysBetween(from, to) + 1) / daysInMonth(m); // Tim, decision 9: prorated by day
    const src = x["spend.lead_source"];
    bySource.set(src, (bySource.get(src) ?? 0) + amount * share);
  }
  return { total: sum([...bySource.values()]), bySource, rows: rows.length };
}

const NOT_RECORDED = "Not recorded";
const leadsBySource = async (ctx, r) => {
  const g = await ctx.grouped({ type: "customers", groupBy: ["customer.lead_source"], aggregates: [{ fn: "count" }], filters: [between("customer.lead_date", r)] });
  return new Map(g.map((x) => [x.key ?? NOT_RECORDED, x.count ?? 0]));
};

// --- the metrics ------------------------------------------------------------------------------

const M = {};
const metric = (key, def) => (M[key] = Object.freeze({ key, ...def }));

// SERVICE ---------------------------------------------------------------------------------------

metric("service.revenue", {
  label: "Revenue", shape: "value", unit: "currency", sources: ["serviceinvoice"],
  // Revenue = Total__c of non-Void invoices by Invoice_Date__c (the brief's definition).
  compute: comparable(async (ctx, r) => {
    const a = await ctx.aggregate({ type: "invoices_payments", aggregates: [{ fn: "sum", field: "invoice.total" }, { fn: "count" }], filters: [between("invoice.invoice_date", r), NOT_VOID] });
    return { value: round(a.sum_invoice_total ?? 0), detail: { invoices: a.count ?? 0 } };
  }),
});

/** A trend's month count: options.months, 2–36, default 12. */
const trendMonths = (options) => Math.min(Math.max(Number(options?.months) || 12, 2), 36);

metric("service.revenue_trend", {
  label: "Revenue, last 12 months", shape: "series", unit: "currency", sources: ["serviceinvoice"],
  // The 12 calendar months ending with the period's last month; a month with no invoice is 0.
  async compute(ctx, ranges, options) {
    const months = trendMonths(options);
    const first = monthStartOf(ranges.current.to, -(months - 1));
    const g = await ctx.grouped({
      type: "invoices_payments",
      groupBy: [{ field: "invoice.invoice_date", dateTrunc: "month" }],
      aggregates: [{ fn: "sum", field: "invoice.total" }],
      filters: [between("invoice.invoice_date", { from: first, to: ranges.current.to }), NOT_VOID],
    });
    const by = new Map(g.map((x) => [String(x.key).slice(0, 10), x.sum_invoice_total ?? 0]));
    const series = Array.from({ length: months }, (_, i) => {
      const m = monthStartOf(first, i);
      return { period: m.slice(0, 7), from: m, value: round(by.get(m) ?? 0) };
    });
    return { series, value: series[series.length - 1].value };
  },
});

metric("service.average_ticket", {
  label: "Average ticket", shape: "value", unit: "currency", sources: ["serviceinvoice"],
  // Revenue ÷ the distinct jobs with a non-Void invoice dated in the period.
  compute: comparable(async (ctx, r) => {
    const inv = await invoicesIn(ctx, r);
    const jobs = new Set(inv.map((x) => x.jobId).filter(Boolean));
    if (!jobs.size) na("NO_DENOMINATOR", "No jobs were invoiced in this period.");
    const revenue = sum(inv.map((x) => x.total));
    return { value: round(revenue / jobs.size), detail: { revenue: round(revenue), jobs: jobs.size } };
  }),
});

metric("service.gross_margin", {
  label: "Gross margin (before discounts)", shape: "value", unit: "percent", sources: ["serviceline", "estimate", "job", "serviceinvoice", "po"],
  // Decisions 6–7: lines of jobs whose newest non-Void invoice is dated in the period;
  // price = line_total (before the estimate's discount); cost = qty × (unit labor + unit
  // material). "Cost missing" = blank or 0 on both — a Time / Labor line with no unit cost
  // included. Not available while more than 20% of the line revenue lacks cost; the margin is
  // worked on the lines that HAVE cost, so a missing cost never reads as 100% margin.
  // Purchase orders (D-099, lib/service-material.js): a PO joins the period exactly as a line
  // does (its job's newest non-Void invoice). A counting PO's net is a cost; the lines it covers
  // have their material replaced by it and count as costed. A PO covering no line is a cost with
  // no costed revenue beside it, so it LOWERS the margin — detail.uncoveredPos says how many and
  // how much, because the usual cause is a forgotten tick.
  // LOAD (am. 2): while no PO of the tenant counts, the reads are exactly the pre-D-099 ones;
  // once one does, the POs are read AFTER the lines, never beside them.
  compute: comparable(async (ctx, r) => {
    const withPos = await ctx.anyCountingPo();
    const rows = await ctx.fetchRows({
      type: "estimate_lines",
      columns: ["line.line_total", "line.quantity", "line.unit_labor_cost", "line.unit_material_cost", ...(withPos ? ["line.covered_by_po_sf_id"] : [])],
      filters: [between("invoice.invoice_date", r), { field: "line.stage", op: "neq", value: "Removed" }],
    }, { without: ["covered_by"] });
    const poRows = withPos
      ? await ctx.fetchRows({
          type: "service_pos",
          columns: ["po.status", "po.net_amount"],
          filters: [between("invoice.invoice_date", r), { field: "po.status", op: "in", value: [...PO_COUNTING_STATUSES] }],
        })
      : [];
    const rule = materialRule(poRows.map((x) => ({ id: x._records?.po?.sfId ?? null, status: x["po.status"], net: num(x["po.net_amount"]) })));
    let revenue = 0;
    let costedRevenue = 0;
    let cost = 0;
    let costedLines = 0;
    for (const x of rows) {
      const total = num(x["line.line_total"]) ?? 0;
      const labor = num(x["line.unit_labor_cost"]) ?? 0;
      const poId = x["line.covered_by_po_sf_id"];
      const material = rule.unitMaterial(poId, num(x["line.unit_material_cost"]));
      revenue += total;
      if (labor === 0 && material === 0 && !rule.covers(poId)) continue;
      costedLines++;
      costedRevenue += total;
      cost += (num(x["line.quantity"]) ?? 1) * (labor + material);
    }
    cost += rule.poCost;
    const uncovered = rule.uncovered(rows.map((x) => x["line.covered_by_po_sf_id"]));
    if (revenue <= 0) na("NO_DENOMINATOR", "No invoiced line revenue in this period.");
    const missingShare = (revenue - costedRevenue) / revenue;
    const cov = { covered: costedLines, total: rows.length, ratio: round(costedRevenue / revenue, 4), label: `${Math.round((costedRevenue / revenue) * 100)}% of line revenue has a cost (${costedLines} of ${rows.length} lines)` };
    if (missingShare > MISSING_COST_MAX) {
      na("LOW_COVERAGE", `${Math.round(missingShare * 100)}% of this period's line revenue has no cost recorded (the limit is ${MISSING_COST_MAX * 100}%).`);
    }
    return { value: round(pct(costedRevenue - cost, costedRevenue), 1), coverage: cov, detail: { lineRevenue: round(revenue), costedRevenue: round(costedRevenue), cost: round(cost), poCount: rule.counting.length, poCost: rule.poCost, uncoveredPos: uncovered.count, uncoveredPoCost: uncovered.cost } };
  }),
});

metric("service.club_members", {
  label: "Service Club members", shape: "value", unit: "count", sources: ["membership"],
  // Active = Status Active NOW (no status history exists, so no comparison); new = Started At
  // in the period; cancelled = Cancelled At in the period — those two are compared.
  async compute(ctx, ranges) {
    const count = async (filters) => (await ctx.aggregate({ type: "memberships", aggregates: [{ fn: "count" }], filters })).count ?? 0;
    const flows = (r) => Promise.all([count([between("membership.started_at", r)]), count([between("membership.cancelled_at", r)])]);
    const [active, cur, cmp] = await Promise.all([
      count([{ field: "membership.status", op: "eq", value: "Active" }]),
      flows(ranges.current),
      ranges.compare ? flows(ranges.compare) : null,
    ]);
    return {
      value: active,
      compareValue: null,
      breakdown: [
        { key: "new", label: "New", value: cur[0], compareValue: cmp ? cmp[0] : null },
        { key: "cancelled", label: "Cancelled", value: cur[1], compareValue: cmp ? cmp[1] : null },
      ],
    };
  },
});

/** One row per job invoiced in r: revenue, clock hours, revenue per hour. */
async function jobRevenueHours(ctx, r) {
  const [inv, hours] = await Promise.all([invoicesIn(ctx, r), callHoursByJob(ctx, r)]);
  const jobs = new Map();
  for (const x of inv) {
    if (!x.jobId) continue;
    const j = jobs.get(x.jobId) ?? { id: x.jobId, name: x.jobName, customer: x.customer, revenue: 0 };
    j.revenue += x.total;
    jobs.set(x.jobId, j);
  }
  const rows = [...jobs.values()].map((j) => {
    const h = hours.byKey.get(j.id) ?? null;
    return { ...j, revenue: round(j.revenue), hours: h === null ? null : round(h), revenuePerHour: h ? round(j.revenue / h) : null, path: `/service/jobs/${j.id}` };
  });
  return { rows, hours };
}

metric("service.job_revenue_hours", {
  label: "Revenue and labor hours per job", shape: "table", unit: "currency", sources: ["serviceinvoice", "servicecall", "job"],
  // Jobs with a non-Void invoice dated in the period; hours = their Complete calls (any date)
  // when the job's newest non-Void invoice is in the period. Averages over the jobs WITH hours.
  async compute(ctx, ranges, options) {
    const { rows, hours } = await jobRevenueHours(ctx, ranges.current);
    if (!rows.length) na("NO_DENOMINATOR", "No jobs were invoiced in this period.");
    const withHours = rows.filter((x) => x.hours);
    const limit = Math.min(Math.max(Number(options?.limit) || 25, 1), 200);
    const totalRevenue = sum(rows.map((x) => x.revenue));
    const hoursRevenue = sum(withHours.map((x) => x.revenue));
    const totalHours = sum(withHours.map((x) => x.hours));
    return {
      columns: [
        { key: "name", label: "Job" }, { key: "customer", label: "Customer" },
        { key: "revenue", label: "Revenue", unit: "currency" }, { key: "hours", label: "Hours", unit: "hours" },
        { key: "revenuePerHour", label: "Revenue / hour", unit: "currency" },
      ],
      summary: {
        jobs: rows.length,
        jobsWithHours: withHours.length,
        averageRevenue: round(totalRevenue / rows.length),
        averageHours: withHours.length ? round(totalHours / withHours.length) : null,
        revenuePerHour: totalHours ? round(hoursRevenue / totalHours) : null,
        visitsOver12h: hours.overLimit,
        visitsWithoutTimes: hours.noTimes,
      },
      note: hours.overLimit ? `${hours.overLimit} visit${hours.overLimit === 1 ? "" : "s"} over ${MAX_CALL_HOURS} h left out` : null,
      rows: rows.sort((a, b) => b.revenue - a.revenue).slice(0, limit),
      truncatedTo: rows.length > limit ? limit : null,
    };
  },
});

metric("service.hours_per_job", {
  label: "Labor hours per job", shape: "value", unit: "hours", sources: ["serviceinvoice", "servicecall", "job"],
  compute: comparable(async (ctx, r) => {
    const { rows, hours } = await jobRevenueHours(ctx, r);
    const withHours = rows.filter((x) => x.hours);
    if (!withHours.length) na("NO_DENOMINATOR", "No completed visits with clock times on the jobs invoiced in this period.");
    return {
      value: round(sum(withHours.map((x) => x.hours)) / withHours.length),
      coverage: coverage(withHours.length, rows.length, "invoiced jobs have clocked visits"),
      detail: { visitsOver12h: hours.overLimit },
      note: hours.overLimit ? `${hours.overLimit} visit${hours.overLimit === 1 ? "" : "s"} over ${MAX_CALL_HOURS} h left out` : null,
    };
  }),
});

metric("service.untouched_jobs", {
  label: "Jobs untouched for two weeks", shape: "list", unit: "count", sources: ["job", "servicecall", "estimate", "serviceinvoice"],
  // Open = status not Invoiced / Paid / Closed (Tim: an invoiced job waits on payment, not
  // work) and not archived. Touched = the latest change to the job, its estimate, any of its
  // calls, any of its invoices (Void too), or a comment on it. Not period-based: as of now.
  async compute(ctx, ranges, options) {
    const touchCols = ["job.lastmodifieddate", "estimate.lastmodifieddate", "calls.last_call_modified", "invoices_all.last_invoice_modified", "comments.last_comment_at"];
    const rows = await ctx.fetchRows({
      type: "service_jobs",
      columns: ["job.name", "job.status", "customer.name", "job.created_date", ...touchCols],
      filters: [{ field: "job.status", op: "not_in", value: ["Invoiced", "Paid", "Closed"] }, { field: "job.archived", op: "eq", value: false }],
    });
    const cutoff = ctx.now.getTime() - UNTOUCHED_DAYS * 86_400_000;
    const list = [];
    for (const x of rows) {
      const stamps = [...touchCols, "job.created_date"].map((c) => Date.parse(x[c] ?? "")).filter(Number.isFinite);
      const last = stamps.length ? Math.max(...stamps) : null;
      if (last === null || last >= cutoff) continue;
      const id = x._records?.job?.sfId ?? null;
      list.push({
        id, name: x["job.name"], customer: x["customer.name"] ?? null, status: x["job.status"],
        lastTouched: new Date(last).toISOString(), daysUntouched: Math.floor((ctx.now.getTime() - last) / 86_400_000),
        path: id ? `/service/jobs/${id}` : null,
      });
    }
    list.sort((a, b) => (a.lastTouched < b.lastTouched ? -1 : 1));
    const limit = Math.min(Math.max(Number(options?.limit) || 50, 1), 200);
    return { value: list.length, openJobs: rows.length, rows: list.slice(0, limit), truncatedTo: list.length > limit ? limit : null };
  },
});

// SALES -----------------------------------------------------------------------------------------

metric("sales.leads", {
  label: "Leads", shape: "value", unit: "count", sources: ["customer"],
  compute: comparable(async (ctx, r) => {
    const a = await ctx.aggregate({ type: "customers", aggregates: [{ fn: "count" }], filters: [between("customer.lead_date", r)] });
    return { value: a.count ?? 0 };
  }),
});

metric("sales.leads_by_source", {
  label: "Leads by source", shape: "breakdown", unit: "count", sources: ["customer"],
  async compute(ctx, ranges) {
    const by = await leadsBySource(ctx, ranges.current);
    const rows = [...by].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
    return { value: sum(rows.map((x) => x.value)), rows };
  },
});

metric("sales.lead_to_appointment", {
  label: "Lead to appointment", shape: "value", unit: "percent", sources: ["customer"],
  // A FLOW rate (decision 8): appointments SET in the period ÷ leads in the period.
  compute: comparable(async (ctx, r) => {
    const [appts, leads] = await Promise.all([
      ctx.aggregate({ type: "customers", aggregates: [{ fn: "count" }], filters: [between("customer.appointment_set_date", r)] }),
      ctx.aggregate({ type: "customers", aggregates: [{ fn: "count" }], filters: [between("customer.lead_date", r)] }),
    ]);
    if (!leads.count) na("NO_DENOMINATOR", "No leads in this period.");
    return { value: round(pct(appts.count ?? 0, leads.count), 1), detail: { appointments: appts.count ?? 0, leads: leads.count } };
  }),
});

metric("sales.appointment_to_sale", {
  label: "Appointment to sale", shape: "value", unit: "percent", sources: ["customer"],
  // Decision 8: of the customers whose appointment fell in the period, those marked Ran OR
  // Appointment Status Completed; the share of them with a Sold Date (the Customer's).
  compute: comparable(async (ctx, r) => {
    const rows = await ctx.fetchRows({
      type: "customers",
      columns: ["customer.appointment_ran", "customer.appointment_status", "customer.sold_date"],
      filters: [between("customer.appointment_datetime", r)],
    });
    const ran = rows.filter((x) => x["customer.appointment_ran"] === true || x["customer.appointment_status"] === "Completed");
    const cov = coverage(ran.length, rows.length, "appointments are marked Ran or Completed");
    if (!ran.length) na("NO_DENOMINATOR", rows.length ? `None of this period's ${rows.length} appointments is marked Ran or Completed.` : "No appointments in this period.");
    needCoverage(cov, "");
    const sold = ran.filter((x) => x["customer.sold_date"]).length;
    return { value: round(pct(sold, ran.length), 1), coverage: cov, detail: { appointments: ran.length, sold } };
  }),
});

metric("sales.sales_dollars", {
  label: "Sales $", shape: "value", unit: "currency", sources: ["solar"],
  // Solar Contract_Amount__c by Contract_Date__c ("Contract Signed Date").
  compute: comparable(async (ctx, r) => {
    const a = await ctx.aggregate({ type: "solar", aggregates: [{ fn: "sum", field: "solar.contract_amount" }, { fn: "count" }], filters: [between("solar.contract_date", r)] });
    return { value: round(a.sum_solar_contract_amount ?? 0), detail: { contracts: a.count ?? 0 } };
  }),
});

metric("sales.cost_per_lead", {
  label: "Cost per lead", shape: "value", unit: "currency", sources: ["customer"],
  compute: comparable(async (ctx, r) => {
    const [spend, by] = await Promise.all([spendIn(ctx, r), leadsBySource(ctx, r)]);
    if (!spend.rows) na("NO_SPEND", "No marketing spend is entered for this period.");
    const leads = sum([...by.values()]);
    if (!leads) na("NO_DENOMINATOR", "No leads in this period.");
    const breakdown = [...spend.bySource].map(([label, s]) => {
      const l = by.get(label) ?? 0;
      return { key: label, label, spend: round(s), leads: l, value: l ? round(s / l) : null, ...(l ? {} : { reason: "No leads from this source." }) };
    }).sort((a, b) => b.spend - a.spend);
    return { value: round(spend.total / leads), detail: { spend: round(spend.total), leads }, breakdown };
  }),
});

metric("sales.cost_per_acquisition", {
  label: "Cost per acquisition", shape: "value", unit: "currency", sources: ["solar", "customer"],
  // Spend ÷ solar contracts signed in the period; by source = the CUSTOMER's lead source.
  compute: comparable(async (ctx, r) => {
    const [spend, g] = await Promise.all([
      spendIn(ctx, r),
      ctx.grouped({ type: "solar", groupBy: ["customer.lead_source"], aggregates: [{ fn: "count" }], filters: [between("solar.contract_date", r)] }),
    ]);
    if (!spend.rows) na("NO_SPEND", "No marketing spend is entered for this period.");
    const by = new Map(g.map((x) => [x.key ?? NOT_RECORDED, x.count ?? 0]));
    const contracts = sum([...by.values()]);
    if (!contracts) na("NO_DENOMINATOR", "No solar contracts were signed in this period.");
    const breakdown = [...spend.bySource].map(([label, s]) => {
      const n = by.get(label) ?? 0;
      return { key: label, label, spend: round(s), contracts: n, value: n ? round(s / n) : null, ...(n ? {} : { reason: "No contracts from this source." }) };
    }).sort((a, b) => b.spend - a.spend);
    return { value: round(spend.total / contracts), detail: { spend: round(spend.total), contracts }, breakdown };
  }),
});

// RESIDENTIAL -------------------------------------------------------------------------------------

/** The median of numbers (sorted copy). */
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

metric("residential.cycle_time", {
  label: "Cycle time (contract to install)", shape: "value", unit: "days", sources: ["solar"],
  // Median days from Contract Signed Date to Install Complete, over projects whose install
  // completed in the period. No contract date, or an install before the contract, is left out
  // and counted in the coverage.
  compute: comparable(async (ctx, r) => {
    const rows = await ctx.fetchRows({ type: "solar", columns: ["solar.contract_date", "solar.install_complete"], filters: [between("solar.install_complete", r)] });
    const spans = rows
      .filter((x) => x["solar.contract_date"] && x["solar.install_complete"] >= x["solar.contract_date"])
      .map((x) => daysBetween(x["solar.contract_date"], x["solar.install_complete"]));
    const cov = coverage(spans.length, rows.length, "installs have a contract date");
    if (!spans.length) na("NO_DENOMINATOR", rows.length ? "None of this period's installs has a usable contract date." : "No installs were completed in this period.");
    needCoverage(cov, "");
    return { value: round(median(spans), 1), coverage: cov, detail: { installs: rows.length } };
  }),
});

/** A solar row → the D-085 side: "internal" | "dealer" | "unattributed". */
export function salesSide(x) {
  const dealerId = x["solar.dealer_sf_id"] || null;
  const rec = {
    Dealer__c: dealerId,
    ...(dealerId ? { Dealer__r: { Name: x["dealer.name"] ?? null, Is_Internal__c: x["dealer.is_internal"] === true } } : {}),
    Sundial_Customer__c: x["solar.sundial_customer_sf_id"] ?? null,
    ...(x["solar.sundial_customer_sf_id"] ? { Sundial_Customer__r: { CreatedDate: x["customer.createddate"] ?? null } } : {}),
    CreatedDate: x["solar.created_date"] ?? null,
    Sales_Company_Harmon_Solar_or_Third__c: x["solar.sales_company_harmon_solar_or_third"] ?? null,
  };
  const t = resolveDealerTerms(rec, { object: "Sundial_Solar__c", recordLabel: "project" });
  if (!t.ok) return "unattributed";
  // A legacy record with a BLANK sales company has no side (D-085: each caller keeps its own
  // blank refusal) — never "dealer" by default.
  if (t.source === "legacy" && !t.salesCompany) return "unattributed";
  return t.isInternal ? "internal" : "dealer";
}

const GP_FIELDS = [["no_comm", "solar.gp_percent_no_comm", "GP % (no commission)"], ["with_comm", "solar.gp_percent_with_comm", "GP % (with commission)"]];

metric("residential.gp_percent", {
  label: "Gross profit % (budget)", shape: "value", unit: "percent", sources: ["solar", "customer", "dealer"],
  // Budget GP weighted by contract amount — Σ(gp% × contract) ÷ Σ contract — over projects
  // whose contract was signed in the period AND have a budget GP; both percents (stored 0–100).
  // Split internal / dealer by D-085 (lib/dealer-terms.js); "unattributed" is in the coverage.
  compute: comparable(async (ctx, r) => {
    const rows = await ctx.fetchRows({
      type: "solar",
      columns: ["solar.contract_amount", "solar.gp_percent_no_comm", "solar.gp_percent_with_comm", "solar.dealer_sf_id", "dealer.name", "dealer.is_internal",
        "solar.sundial_customer_sf_id", "customer.createddate", "solar.created_date", "solar.sales_company_harmon_solar_or_third"],
      filters: [between("solar.contract_date", r)],
    });
    const budgeted = rows.filter((x) => (num(x["solar.contract_amount"]) ?? 0) > 0 && (num(x["solar.gp_percent_no_comm"]) !== null || num(x["solar.gp_percent_with_comm"]) !== null));
    const cov = coverage(budgeted.length, rows.length, "projects have a GP budget");
    if (!budgeted.length) na("NO_DENOMINATOR", rows.length ? `None of this period's ${rows.length} contracts has a GP budget.` : "No solar contracts were signed in this period.");
    needCoverage(cov, "");
    const weighted = (set, col) => {
      const xs = set.filter((x) => num(x[col]) !== null);
      const w = sum(xs.map((x) => num(x["solar.contract_amount"])));
      return w ? round(sum(xs.map((x) => num(x[col]) * num(x["solar.contract_amount"]))) / w, 1) : null;
    };
    const sides = { internal: [], dealer: [], unattributed: [] };
    for (const x of budgeted) sides[salesSide(x)].push(x);
    const values = GP_FIELDS.map(([key, col, label]) => ({ key, label, value: weighted(budgeted, col) }));
    return {
      value: values[0].value,
      values,
      breakdown: ["internal", "dealer"].map((side) => ({
        key: side, label: side === "internal" ? "Internal sales" : "Dealer sales", projects: sides[side].length,
        values: GP_FIELDS.map(([key, col]) => ({ key, value: weighted(sides[side], col) })),
      })),
      coverage: { ...cov, unattributed: sides.unattributed.length, label: `${cov.label}; ${sides.unattributed.length} not attributed to internal or dealer` },
    };
  }),
});

metric("residential.labor_vs_budget", {
  label: "Labor hours vs budget", shape: "value", unit: "percent", sources: ["servicecall", "solar"],
  // Clock hours of Complete calls linked to a solar project (started in the period) against
  // those projects' Total_Job_Hours__c. Not available until crews clock in on solar projects.
  compute: comparable(async (ctx, r) => {
    const rows = await ctx.fetchRows({
      type: "service_calls",
      columns: ["call.sundial_solar_sf_id", "call.actual_start", "call.actual_end", "solar.total_job_hours"],
      filters: [{ field: "call.sundial_solar_sf_id", op: "not_blank" }, { field: "call.status", op: "eq", value: "Complete" }, between("call.actual_start", r)],
    });
    if (!rows.length) na("NO_LINKED_CALLS", "No completed visits are linked to solar projects in this period yet.");
    const h = hoursOf(rows, "call.sundial_solar_sf_id");
    const budgets = new Map(rows.map((x) => [x["call.sundial_solar_sf_id"], num(x["solar.total_job_hours"])]));
    const withBudget = [...budgets].filter(([, b]) => b > 0);
    const budget = sum(withBudget.map(([, b]) => b));
    const hours = sum(withBudget.map(([id]) => h.byKey.get(id) ?? 0));
    const cov = coverage(withBudget.length, budgets.size, "projects have budget hours");
    if (!budget) na("NO_DENOMINATOR", "None of the projects with visits has budget hours.");
    needCoverage(cov, "");
    return { value: round(pct(hours, budget), 1), coverage: cov, detail: { hours: round(hours), budgetHours: round(budget), projects: withBudget.length, visitsOver12h: h.overLimit } };
  }),
});

// "Open" = not a terminal stage — the ONE list, lib/stage-rules.js (blank stages are open:
// `not_in` keeps blanks).
const OPEN_SOLAR = { field: "solar.stage", op: "not_in", value: [...SOLAR_TERMINAL_STAGES] };
const NO_STAGE = "No stage";

/** Contracts signed in r: { projects, amount } — the same definition as Sales $. */
const contractsIn = async (ctx, r) => {
  const a = await ctx.aggregate({ type: "solar", aggregates: [{ fn: "sum", field: "solar.contract_amount" }, { fn: "count" }], filters: [between("solar.contract_date", r)] });
  return { projects: a.count ?? 0, amount: round(a.sum_solar_contract_amount ?? 0) };
};

metric("residential.projects_sold", {
  label: "Projects sold", shape: "value", unit: "count", sources: ["solar"],
  // Projects whose Contract Signed Date is in the period, and their Contract Amount — the
  // definition Sales $ uses, so the two always agree (a contract later cancelled still counts).
  compute: comparable(async (ctx, r) => {
    const c = await contractsIn(ctx, r);
    return {
      value: c.projects,
      values: [
        { key: "projects", label: "Projects sold", unit: "count", value: c.projects },
        { key: "contract_amount", label: "Contract $", unit: "currency", value: c.amount },
      ],
      detail: { contracts: c.projects, contractAmount: c.amount },
    };
  }),
});

metric("residential.installs_completed", {
  label: "Installs completed", shape: "value", unit: "count", sources: ["solar"],
  // Projects whose Install Complete date is in the period (a count: none is a real 0).
  compute: comparable(async (ctx, r) => {
    const a = await ctx.aggregate({ type: "solar", aggregates: [{ fn: "count" }], filters: [between("solar.install_complete", r)] });
    return { value: a.count ?? 0 };
  }),
});

/** Solar Stage__c's values in Salesforce's (pipeline) order, from the catalog. */
function solarStageOrder(catalog = CATALOG) {
  const f = fieldsOf(reportType("solar"), "solar", catalog)?.find((x) => x.column === "stage");
  return f?.picklistValues ?? [];
}

metric("residential.open_by_stage", {
  label: "Open projects by stage", shape: "breakdown", unit: "count", sources: ["solar"],
  // Open projects now (not period-based), one bar per stage in the pipeline's own order; a
  // stage the picklist no longer lists after those, then "No stage".
  async compute(ctx) {
    const g = await ctx.grouped({ type: "solar", groupBy: ["solar.stage"], aggregates: [{ fn: "count" }], filters: [OPEN_SOLAR] });
    const order = solarStageOrder();
    const rank = (k) => (k === null ? Infinity : order.indexOf(k) === -1 ? order.length : order.indexOf(k));
    const rows = g
      .map((x) => ({ key: x.key, label: x.key ?? NO_STAGE, value: x.count ?? 0 }))
      .sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label))
      .map(({ label, value }) => ({ label, value }));
    return { value: sum(rows.map((x) => x.value)), rows };
  },
});

metric("residential.installs_trend", {
  label: "Installs per month, last 12 months", shape: "series", unit: "count", sources: ["solar"],
  // The 12 calendar months ending with the period's last month; a month with none is 0.
  async compute(ctx, ranges, options) {
    const months = trendMonths(options);
    const first = monthStartOf(ranges.current.to, -(months - 1));
    const g = await ctx.grouped({
      type: "solar",
      groupBy: [{ field: "solar.install_complete", dateTrunc: "month" }],
      aggregates: [{ fn: "count" }],
      filters: [between("solar.install_complete", { from: first, to: ranges.current.to })],
    });
    const by = new Map(g.map((x) => [String(x.key).slice(0, 10), x.count ?? 0]));
    const series = Array.from({ length: months }, (_, i) => {
      const m = monthStartOf(first, i);
      return { period: m.slice(0, 7), from: m, value: by.get(m) ?? 0 };
    });
    return { series, value: series[series.length - 1].value };
  },
});

/** The untouched-projects filters, as of an Arizona date (the list and its drill share them). */
const untouchedSolarFilters = (today) => [
  { field: "solar.stage", op: "not_in", value: [...SOLAR_TERMINAL_STAGES, ...UNTOUCHED_SOLAR_EXCLUDED_STAGES] },
  { field: "solar.lastmodifieddate", op: "before", value: addDays(today, -UNTOUCHED_DAYS) },
];
const UNTOUCHED_SOLAR_NOTE = `Open projects whose record has not changed in ${UNTOUCHED_DAYS} days (any Salesforce edit counts, automated ones too). Billing and Billing Complete - Pending Closeout are left out: they wait on payment, not work.`;

metric("residential.untouched_projects", {
  label: "Open projects with no change in 14 days", shape: "list", unit: "count", sources: ["solar"],
  // Open (not terminal), not in a billing stage, Last Modified before today − 14 (Arizona);
  // oldest first; each row links to the project. Not period-based: as of now.
  async compute(ctx, ranges, options) {
    const rows = await ctx.fetchRows({
      type: "solar",
      columns: ["solar.project_name", "customer.name", "solar.stage", "solar.project_manager", "solar.lastmodifieddate"],
      filters: untouchedSolarFilters(ctx.today),
      sort: [{ field: "solar.lastmodifieddate", dir: "asc" }],
    });
    const list = rows.map((x) => {
      const id = x._records?.solar?.sfId ?? null;
      const last = Date.parse(x["solar.lastmodifieddate"] ?? "");
      return {
        id, name: x["solar.project_name"] ?? x._records?.solar?.name ?? null, customer: x["customer.name"] ?? null,
        stage: x["solar.stage"] ?? null, projectManager: x["solar.project_manager"] ?? null,
        lastTouched: Number.isFinite(last) ? new Date(last).toISOString() : null,
        daysUntouched: Number.isFinite(last) ? Math.floor((ctx.now.getTime() - last) / 86_400_000) : null,
        path: id ? `/projects/solar/${id}` : null,
      };
    });
    const limit = Math.min(Math.max(Number(options?.limit) || 50, 1), 200);
    return { value: list.length, rows: list.slice(0, limit), truncatedTo: list.length > limit ? limit : null, note: UNTOUCHED_SOLAR_NOTE };
  },
});

metric("residential.gp_after_install", {
  label: "GP per job a month after install", shape: "value", unit: "percent", sources: [],
  async compute() {
    na("PLACEHOLDER", "Needs Acumatica actual costs — not built yet.");
  },
});

metric("commercial.placeholder", {
  label: "Commercial", shape: "value", unit: "count", sources: [],
  async compute() {
    na("PLACEHOLDER", "Commercial is not built yet.");
  },
});

export const METRICS = Object.freeze(M);

// --- drill links ---------------------------------------------------------------------------------
// The MAIN report behind a widget's number, as a definition the Reports editor accepts
// (POST /reports/run), already filtered to the widget's period with typed dates. One per metric
// key; the placeholders have none. It is the records the figure is counted from, not the figure's
// arithmetic (a median, a weighted GP or a prorated cost is worked in JS, not in the report).
const span = (field, r) => ({ field, op: "between", value: [r.from, r.to] });
const INVOICES = (r) => ({
  type: "invoices_payments",
  columns: ["invoice.name", "job.name", "customer.name", "invoice.status", "invoice.invoice_date", "invoice.total"],
  filters: [span("invoice.invoice_date", r), { field: "invoice.status", op: "neq", value: "Void" }],
  aggregates: [{ fn: "count" }, { fn: "sum", field: "invoice.total" }],
  sort: [{ field: "invoice.invoice_date", dir: "desc" }],
});
const JOB_CALLS = (r) => ({
  type: "service_calls",
  columns: ["job.name", "call.name", "tech.name", "call.actual_start", "call.actual_end", "invoice.invoice_date", "invoice.total"],
  filters: [span("invoice.invoice_date", r), { field: "call.status", op: "eq", value: "Complete" }],
  aggregates: [{ fn: "count" }],
  sort: [{ field: "job.name", dir: "asc" }],
});
const LEADS = (r) => ({
  type: "customers",
  columns: ["customer.name", "customer.lead_source", "customer.lead_date", "customer.stage", "rep.name"],
  filters: [span("customer.lead_date", r)],
  aggregates: [{ fn: "count" }],
  sort: [{ field: "customer.lead_date", dir: "desc" }],
});
const CONTRACTS = (r) => ({
  type: "solar",
  columns: ["solar.project_name", "customer.name", "customer.lead_source", "rep.name", "dealer.name", "solar.contract_date", "solar.contract_amount"],
  filters: [span("solar.contract_date", r)],
  aggregates: [{ fn: "count" }, { fn: "sum", field: "solar.contract_amount" }],
  sort: [{ field: "solar.contract_date", dir: "desc" }],
});

const INSTALLS = (r) => ({
  type: "solar",
  columns: ["solar.project_name", "customer.name", "solar.stage", "solar.contract_date", "solar.install_complete"],
  filters: [span("solar.install_complete", r)],
  aggregates: [{ fn: "count" }],
  sort: [{ field: "solar.install_complete", dir: "desc" }],
});

export const DRILLS = Object.freeze({
  "service.revenue": INVOICES,
  "service.average_ticket": INVOICES,
  "service.revenue_trend": INVOICES, // over the trend's own 12 months (trendRange)
  "service.gross_margin": (r) => ({
    type: "estimate_lines",
    columns: ["job.name", "line.name", "line.kind", "line.quantity", "line.line_total", "line.unit_labor_cost", "line.unit_material_cost", "covered_by.name", "covered_by.status", "invoice.invoice_date"],
    filters: [span("invoice.invoice_date", r), { field: "line.stage", op: "neq", value: "Removed" }],
    aggregates: [{ fn: "count" }, { fn: "sum", field: "line.line_total" }],
    sort: [{ field: "job.name", dir: "asc" }],
  }),
  "service.club_members": () => ({
    type: "memberships",
    columns: ["membership.name", "customer.name", "plan.name", "membership.status", "membership.started_at", "membership.cancelled_at"],
    filters: [{ field: "membership.status", op: "eq", value: "Active" }],
    aggregates: [{ fn: "count" }],
    sort: [{ field: "membership.started_at", dir: "desc" }],
  }),
  "service.job_revenue_hours": JOB_CALLS,
  "service.hours_per_job": JOB_CALLS,
  "service.untouched_jobs": () => ({
    type: "service_jobs",
    columns: ["job.name", "customer.name", "job.status", "job.lastmodifieddate", "estimate.lastmodifieddate", "calls.last_call_modified", "invoices_all.last_invoice_modified", "comments.last_comment_at"],
    filters: [{ field: "job.status", op: "not_in", value: ["Invoiced", "Paid", "Closed"] }, { field: "job.archived", op: "eq", value: false }],
    aggregates: [{ fn: "count" }],
    sort: [{ field: "job.lastmodifieddate", dir: "asc" }],
  }),
  "sales.leads": LEADS,
  "sales.leads_by_source": LEADS,
  "sales.cost_per_lead": LEADS,
  "sales.lead_to_appointment": (r) => ({
    type: "customers",
    columns: ["customer.name", "customer.lead_source", "customer.lead_date", "customer.appointment_set_date", "customer.appointment_datetime", "rep.name"],
    filters: [span("customer.appointment_set_date", r)],
    aggregates: [{ fn: "count" }],
    sort: [{ field: "customer.appointment_set_date", dir: "desc" }],
  }),
  "sales.appointment_to_sale": (r) => ({
    type: "customers",
    columns: ["customer.name", "customer.appointment_datetime", "customer.appointment_ran", "customer.appointment_status", "customer.sold_date", "rep.name"],
    filters: [span("customer.appointment_datetime", r)],
    aggregates: [{ fn: "count" }],
    sort: [{ field: "customer.appointment_datetime", dir: "desc" }],
  }),
  "sales.sales_dollars": CONTRACTS,
  "sales.cost_per_acquisition": CONTRACTS,
  "residential.cycle_time": INSTALLS,
  "residential.gp_percent": (r) => ({
    type: "solar",
    columns: ["solar.project_name", "dealer.name", "solar.sales_company_harmon_solar_or_third", "solar.contract_date", "solar.contract_amount", "solar.gp_percent_no_comm", "solar.gp_percent_with_comm"],
    filters: [span("solar.contract_date", r)],
    aggregates: [{ fn: "count" }, { fn: "sum", field: "solar.contract_amount" }],
    sort: [{ field: "solar.contract_date", dir: "desc" }],
  }),
  "residential.projects_sold": CONTRACTS,
  "residential.installs_completed": INSTALLS,
  "residential.installs_trend": INSTALLS, // over the trend's own 12 months (drillRange)
  "residential.open_by_stage": () => ({
    // A summary report: the open projects listed under each stage.
    type: "solar",
    columns: ["solar.project_name", "customer.name", "solar.project_manager", "solar.contract_date", "solar.lastmodifieddate"],
    filters: [OPEN_SOLAR],
    groupBy: ["solar.stage"],
    showDetails: true,
    aggregates: [{ fn: "count" }],
  }),
  "residential.untouched_projects": (r, { today }) => ({
    type: "solar",
    columns: ["solar.project_name", "customer.name", "solar.stage", "solar.project_manager", "solar.lastmodifieddate"],
    filters: untouchedSolarFilters(today),
    aggregates: [{ fn: "count" }],
    sort: [{ field: "solar.lastmodifieddate", dir: "asc" }],
  }),
  "residential.labor_vs_budget": (r) => ({
    type: "service_calls",
    columns: ["solar.project_name", "call.name", "tech.name", "call.actual_start", "call.actual_end", "solar.total_job_hours"],
    filters: [{ field: "call.sundial_solar_sf_id", op: "not_blank" }, { field: "call.status", op: "eq", value: "Complete" }, span("call.actual_start", r)],
    aggregates: [{ fn: "count" }],
    sort: [{ field: "call.actual_start", dir: "desc" }],
  }),
});

// A second list behind the same number (D-099): the POs the margin counts. Beside the main
// definition as drill.more = [{ key, label, definition }], under the same viewer rules.
export const DRILLS_MORE = Object.freeze({
  "service.gross_margin": Object.freeze([Object.freeze({
    key: "purchase_orders",
    label: "Purchase orders",
    build: (r) => ({
      type: "service_pos",
      columns: ["po.name", "job.name", "customer.name", "po.vendor_name", "po.status", "po.net_amount", "invoice.invoice_date"],
      filters: [span("invoice.invoice_date", r), { field: "po.status", op: "in", value: [...PO_COUNTING_STATUSES] }],
      aggregates: [{ fn: "count" }, { fn: "sum", field: "po.net_amount" }],
      sort: [{ field: "job.name", dir: "asc" }],
    }),
  })]),
});

/** The metrics whose drill covers the trend's months rather than the period. */
export const TREND_KEYS = Object.freeze(["service.revenue_trend", "residential.installs_trend"]);

/** The span a widget's drill covers: its period, except a trend's (its 12 months). */
export function drillRange(key, period, options) {
  if (!TREND_KEYS.includes(key)) return period;
  return { from: monthStartOf(period.to, -(trendMonths(options) - 1)), to: period.to };
}

/**
 * The drill definition for a widget, FOR THIS VIEWER: validated with their gates, and with any
 * field they cannot see removed (as a saved report is stripped). null for a metric with no
 * drill (the placeholders) or one that would not run.
 */
export function drillFor(key, period, { heldGates = [], now = new Date(), options = {}, catalog } = {}) {
  const build = Object.hasOwn(DRILLS, key) ? DRILLS[key] : null;
  if (!build) return null;
  const range = drillRange(key, period, options);
  const args = { today: arizonaToday(now) };
  const forViewer = (raw) => {
    const opts = { heldGates, now, ...(catalog ? { catalog } : {}) };
    const n = normalizeDefinition(raw, opts);
    if (!n.ok) return null;
    if (!n.stripped.length) return raw;
    const def = stripDefinition(raw, n.stripped);
    return normalizeDefinition(def, opts).ok ? def : null;
  };
  const definition = forViewer(build(range, args));
  if (!definition) return null;
  const more = (Object.hasOwn(DRILLS_MORE, key) ? DRILLS_MORE[key] : [])
    .map((m) => ({ key: m.key, label: m.label, definition: forViewer(m.build(range, args)) }))
    .filter((m) => m.definition);
  return { definition, ...(more.length ? { more } : {}) };
}

/** The metric, by own-property lookup (a key comes from a database row). */
export function metricFor(key) {
  return typeof key === "string" && Object.hasOwn(METRICS, key) ? METRICS[key] : null;
}

/** Which widget types can draw which metric shape. */
export const TYPES_FOR_SHAPE = Object.freeze({
  value: Object.freeze(["tile"]),
  series: Object.freeze(["trend"]),
  breakdown: Object.freeze(["bar"]),
  table: Object.freeze(["table"]),
  list: Object.freeze(["list"]),
});

// Exposed for tests.
export const _internal = { comparable, spendIn, addDays };
