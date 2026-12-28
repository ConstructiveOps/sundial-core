// sundial-reports/dashboards.js — the office dashboards (D-094, R2; docs/reporting-module.md §7).
//
//   GET /dashboards/me?period=mtd|last_month|qtd|ytd|custom&from=&to=
//        the caller's dashboard (user → department → access level; lib/dashboards.js) with
//        EVERY widget's data for the period → { dashboard, period, asOf, widgets }, or
//        { dashboard: null, reason: "NO_DASHBOARD_ASSIGNED" }. Action dashboards.read.
//   GET /dashboards/marketing-spend?year=YYYY   the year's month × lead-source grid + the
//        live Lead Source values. Action dashboards.spend.read (Admin / Executive).
//   PUT /dashboards/marketing-spend   { year, rows: [{ month, leadSource, amount, notes? }] }
//        replaces the year's grid (sundial_marketing_spend_put). dashboards.spend.write.
//
// Every number comes from the report engine over the Supabase cache, run with the VIEWER's
// gates (lib/dashboard-metrics.js); Salesforce is never queried for data. The one Salesforce
// call here is the Lead Source picklist's describe (metadata) for the spend grid, as GET
// /reports/catalog already does.
//
// TIME. Widgets run SIX at a time; each has WIDGET_TIMEOUT_MS, and a widget not started by
// RESPONSE_BUDGET_MS is "not available: timed out" — the response always comes back inside API
// Gateway's 29 s. A widget that fails for any other reason is "not available" too (logged by
// metric key, never a value): one bad widget never takes the dashboard down.
//
// NEVER LOGGED: a row, a value, a lead source, an amount. The log line is the dashboard id,
// the widget count, statuses and timing.

import { getSupabaseClient } from "../../lib/supabase.js";
import { canAction, DENY } from "../../lib/access.js";
import { jsonResponse } from "../../lib/http.js";
import { arizonaToday, normalizeDefinition } from "../../lib/report-def.js";
import { resolvePeriod, comparisonRange, pickAssignment, PERIOD_KEYS } from "../../lib/dashboards.js";
import { makeEngine, metricFor, NotAvailable, TYPES_FOR_SHAPE, drillFor } from "../../lib/dashboard-metrics.js";
import { PO_COUNTING_STATUSES } from "../../lib/service-material.js";
import { liveCatalog } from "../../lib/report-live-picklists.js";
import { heldGates } from "./gates.js";
import { tenantJobWords } from "./csv.js";
import { relabelServiceWidget } from "../../lib/job-noun.js";
import { loadVisible } from "./saved.js";

export const READ_ACTION = "dashboards.read";
export const SPEND_READ_ACTION = "dashboards.spend.read";
export const SPEND_WRITE_ACTION = "dashboards.spend.write";
export const RPC = "sundial_report_run";
export const SPEND_PUT_RPC = "sundial_marketing_spend_put";
export const CONCURRENCY = 6;
export const WIDGET_TIMEOUT_MS = 8_000;
export const RESPONSE_BUDGET_MS = 25_000;
export const MAX_REPORT_ROWS = 100;
export const MAX_SPEND_ROWS = 2400;

const ROUTES = [
  [/^\/dashboards\/me\/?$/, "me", ["GET"]],
  [/^\/dashboards\/marketing-spend\/?$/, "spend", ["GET", "PUT"]],
];

/** The dashboards route for a path (a stage prefix tolerated), or null. */
export function matchDashboardRoute(path) {
  const p = (path || "").replace(/^\/(?!dashboards(?:\/|$))[^/]+(?=\/dashboards(?:\/|$))/, "");
  for (const [re, name, methods] of ROUTES) if (re.test(p)) return { name, methods };
  return null;
}

const forbidden = (cors) => jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });
const bad = (cors, code, field, message) => jsonResponse(400, cors, { error: "invalid_request", code, field, message });

/** One route. The caller has resolved identity + tenant; nothing else is assumed. */
export async function handleDashboards({ route, method, event, identity, access, tenantId, body, cors, deps = {} }) {
  const supabase = deps.supabase ?? (await getSupabaseClient());
  if (route.name === "me") {
    if (!canAction(READ_ACTION, access)) return forbidden(cors);
    return dashboardForMe({ supabase, identity, access, tenantId, qs: event?.queryStringParameters ?? {}, cors, deps });
  }
  if (method === "GET") {
    if (!canAction(SPEND_READ_ACTION, access)) return forbidden(cors);
    return getSpend({ supabase, tenantId, qs: event?.queryStringParameters ?? {}, cors, deps });
  }
  if (!canAction(SPEND_WRITE_ACTION, access)) return forbidden(cors);
  return putSpend({ supabase, tenantId, identity, body, cors, deps });
}

// --- GET /dashboards/me ---------------------------------------------------------------------

async function dashboardForMe({ supabase, identity, access, tenantId, qs, cors, deps }) {
  const started = Date.now();
  const now = deps.now ?? new Date();
  const pageAsked = qs.period !== undefined && qs.period !== null && qs.period !== "";
  const p = resolvePeriod(qs, now);
  if (!p.ok) return bad(cors, p.code, p.field, p.message);

  const user = identity?.user ?? {};
  const keys = [user.id, user.defaultDepartment, user.accessLevel].filter(Boolean);
  const [dRes, aRes] = await Promise.all([
    supabase.from("sundial_dashboards").select("id, name, description, is_active").eq("client_sf_id", tenantId),
    keys.length
      ? supabase.from("sundial_dashboard_assignments").select("kind, value, dashboard_id").eq("client_sf_id", tenantId).in("value", keys)
      : { data: [] },
  ]);
  if (dRes.error) throw new Error(dRes.error.message);
  if (aRes.error) throw new Error(aRes.error.message);
  const dashboards = dRes.data ?? [];
  const picked = pickAssignment(aRes.data ?? [], dashboards.filter((d) => d.is_active).map((d) => d.id), user);
  if (!picked) {
    console.log(JSON.stringify({ dashboard: null, reason: "NO_DASHBOARD_ASSIGNED", ms: Date.now() - started }));
    return jsonResponse(200, cors, { dashboard: null, reason: "NO_DASHBOARD_ASSIGNED", period: p.period });
  }
  const dash = dashboards.find((d) => d.id === picked.dashboardId);

  const { data: widgets, error: wErr } = await supabase
    .from("sundial_dashboard_widgets")
    .select("id, x, y, w, h, type, title, source, metric_key, report_id, default_period, comparison, options")
    .eq("dashboard_id", dash.id).eq("client_sf_id", tenantId)
    .order("y", { ascending: true }).order("x", { ascending: true });
  if (wErr) throw new Error(wErr.message);

  // The sync health of every source any widget reads — one query.
  const sources = [...new Set((widgets ?? []).flatMap((w) => metricFor(w.metric_key)?.sources ?? []))];
  const synced = await lastSyncs(supabase, sources);

  const held = heldGates(access);
  const today = arizonaToday(now);
  // Per engine call: its base table, when it started (ms into the request) and how long it took
  // — the slowest are logged, never a value.
  const timings = [];
  const engine = makeEngine({
    rpc: deps.rpc ?? (async (wire) => {
      const t0 = Date.now();
      try {
        const { data, error } = await supabase.rpc(RPC, { p_client_sf_id: tenantId, p_def: wire });
        if (error) throw new Error(String(error.message || "rpc error"));
        return data;
      } finally {
        timings.push({ t: wire.base.table.replace(/^sundial_|_cache$/g, ""), at: t0 - started, ms: Date.now() - t0 });
      }
    }),
    heldGates: held,
    now,
    today,
    // One small read of the PO cache, not an engine run (D-099 am. 2).
    countingPoExists: async () => {
      const { data, error } = await supabase.from("sundial_po_cache").select("sf_id")
        .eq("client_sf_id", tenantId).in("status", [...PO_COUNTING_STATUSES]).limit(1);
      if (error) throw new Error(error.message);
      if (!Array.isArray(data)) throw new Error("no answer");
      return data.length > 0;
    },
  });

  const deadline = started + (deps.budgetMs ?? RESPONSE_BUDGET_MS);
  const widgetTimeout = deps.widgetTimeoutMs ?? WIDGET_TIMEOUT_MS;
  const me = { tenantId, profileId: identity?.authUserId };
  const out = await mapLimit(widgets ?? [], CONCURRENCY, async (w) => {
    const base = { id: w.id, type: w.type, title: w.title, position: { x: w.x, y: w.y, w: w.w, h: w.h }, source: w.source, metricKey: w.metric_key ?? null };
    // The main report behind the number, for the Reports editor — on a metric widget whether or
    // not its figure is available (a placeholder has none). Built for THIS viewer's gates.
    if (w.source === "metric") {
      const drill = drillFor(w.metric_key, widgetPeriod(w, p.period, pageAsked, now), { heldGates: held, now, options: w.options ?? {} });
      if (drill) base.drill = drill;
    }
    if (Date.now() >= deadline) return notAvailable(base, "TIMED_OUT", "This widget timed out; reload to try again.");
    const ws = Date.now();
    try {
      const data = await withTimeout(runWidget({ w, engine, synced, period: p.period, pageAsked, now, me, held, supabase, tenantId, deps }),
        Math.min(widgetTimeout, Math.max(deadline - Date.now(), 1)));
      return { ...base, status: "ok", ...data, ms: Date.now() - ws };
    } catch (e) {
      if (e instanceof NotAvailable) return notAvailable(base, e.code, e.reason, Date.now() - ws);
      if (e?.code === "TIMED_OUT") return notAvailable(base, "TIMED_OUT", "This widget timed out; reload to try again.", Date.now() - ws);
      console.error(`dashboards: widget ${w.metric_key ?? "report"} failed:`, e?.message || String(e));
      return notAvailable(base, "ERROR", "This widget could not be loaded.", Date.now() - ws);
    }
  });

  const asOf = oldest(sources.map((s) => synced.get(s)).filter(Boolean));
  // A Service widget's text in the tenant's own word for a service job (2026-12-18, Harmon
  // "Work Order"; lib/job-noun.js). The brand is read only when such a widget is on the page.
  const hasService = out.some((x) => String(x.metricKey ?? "").startsWith("service."));
  const words = hasService ? await tenantJobWords(identity?.tenantSlug) : null;
  const shown = words ? out.map((x) => relabelServiceWidget(x, words)) : out;
  const res = jsonResponse(200, cors, {
    dashboard: { id: dash.id, name: dash.name, description: dash.description ?? null, resolvedBy: picked.resolvedBy },
    period: p.period,
    periods: PERIOD_KEYS,
    asOf,
    widgets: shown,
  });
  console.log(JSON.stringify({
    dashboard: dash.id, resolvedBy: picked.resolvedBy, period: p.period.key, widgets: out.length,
    ok: out.filter((x) => x.status === "ok").length,
    notAvailable: out.filter((x) => x.status !== "ok").map((x) => `${x.metricKey ?? "report"}:${x.code}`),
    engineCalls: engine.calls(), ms: Date.now() - started, bytes: res.body.length,
    slowest: [...timings].sort((a, b) => b.ms - a.ms).slice(0, 6).map((x) => `${x.t}@${x.at}+${x.ms}`),
  }));
  return res;
}

const notAvailable = (base, code, reason, ms) => ({ ...base, status: "not_available", code, reason, ...(ms !== undefined ? { ms } : {}) });

/** A widget's own default period applies only when the page sends none. */
function widgetPeriod(w, period, pageAsked, now) {
  if (pageAsked || !w.default_period) return period;
  const r = resolvePeriod({ period: w.default_period }, now);
  return r.ok ? r.period : period;
}

async function runWidget({ w, engine, synced, period, pageAsked, now, me, held, supabase, tenantId, deps }) {
  const wp = widgetPeriod(w, period, pageAsked, now);
  const compare = comparisonRange(wp, w.comparison ?? undefined);
  const periodOut = { period: wp, comparison: compare };

  if (w.source === "report") return { ...periodOut, data: await runSavedReport({ w, me, held, supabase, tenantId, deps }) };

  const m = metricFor(w.metric_key);
  if (!m) throw new NotAvailable("UNKNOWN_METRIC", "This widget names a figure that does not exist.");
  if (!TYPES_FOR_SHAPE[m.shape].includes(w.type)) throw new NotAvailable("WIDGET_MISCONFIGURED", `A ${w.type} cannot show ${m.label}.`);
  for (const s of m.sources) {
    if (!synced.get(s)) throw new NotAvailable("NO_SYNC", `No successful sync of ${s} data is on record yet.`);
  }
  const data = await m.compute(engine, { current: wp, compare }, w.options ?? {});
  return { ...periodOut, label: m.label, unit: m.unit, shape: m.shape, data };
}

/** A widget showing a saved report: the viewer's visibility and gates, its own filters. */
async function runSavedReport({ w, me, held, supabase, tenantId, deps }) {
  if (!w.report_id) throw new NotAvailable("REPORT_DELETED", "The report this widget showed was deleted.");
  const { row, error } = await loadVisible(supabase, w.report_id, me);
  if (error) throw new Error(error.message);
  if (!row) throw new NotAvailable("REPORT_NOT_SHARED", "That report is not shared with you.");
  const limit = Math.min(Math.max(Number(w.options?.limit) || 25, 1), MAX_REPORT_ROWS);
  const n = normalizeDefinition({ ...row.definition, limit }, { heldGates: held, now: deps.now ?? new Date() });
  if (!n.ok) throw new NotAvailable("REPORT_INVALID", "That report no longer runs; open it to fix it.");
  const run = deps.rpc ?? (async (wire) => {
    const { data, error: e } = await supabase.rpc(RPC, { p_client_sf_id: tenantId, p_def: wire });
    if (e) throw new Error(String(e.message || "rpc error"));
    return data;
  });
  const data = await run(n.wire);
  return {
    report: { id: row.id, name: row.name, type: row.definition?.type ?? null },
    columns: n.output,
    rows: data?.rows ?? [],
    aggregates: n.totals.map((t) => ({ ...t, value: data?.aggregates?.[t.field] ?? null })),
    truncated: data?.truncated === true,
    stripped: n.stripped,
  };
}

/** object → the newest ok sync's finished_at, for the objects asked. */
async function lastSyncs(supabase, objects) {
  const out = new Map();
  if (!objects.length) return out;
  const { data, error } = await supabase
    .from("cache_sync_runs").select("object, finished_at")
    .eq("ok", true).in("object", objects).not("finished_at", "is", null)
    .order("finished_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  for (const r of data ?? []) if (!out.has(r.object)) out.set(r.object, r.finished_at);
  return out;
}

const oldest = (xs) => (xs.length ? [...xs].sort()[0] : null);

/** Run fn over items, at most `limit` at a time, results in item order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error("timed out"), { code: "TIMED_OUT" })), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// --- marketing spend --------------------------------------------------------------------------

const yearOf = (v) => (typeof v === "string" || typeof v === "number") && /^\d{4}$/.test(String(v)) ? Number(v) : null;

/** The live Lead Source values (the describe, else the generated catalog). */
async function leadSourceValues(deps) {
  const cat = deps.catalog ?? (await liveCatalog(["customer"]));
  const f = cat.customer.fields.find((x) => x.column === "lead_source");
  return (f?.picklistValues ?? []).map((v) => (typeof v === "string" ? v : v.value)).filter(Boolean);
}

async function storedYear(supabase, tenantId, year) {
  const { data, error } = await supabase
    .from("sundial_marketing_spend").select("month, lead_source, amount, notes, updated_at")
    .eq("client_sf_id", tenantId).gte("month", `${year}-01-01`).lt("month", `${year + 1}-01-01`)
    .order("month", { ascending: true }).order("lead_source", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function getSpend({ supabase, tenantId, qs, cors, deps }) {
  const year = qs.year === undefined ? Number(arizonaToday(deps.now ?? new Date()).slice(0, 4)) : yearOf(qs.year);
  if (!year || year < 2000 || year > 2100) return bad(cors, "BAD_YEAR", "year", "year: a four-digit year.");
  const [rows, leadSources] = await Promise.all([storedYear(supabase, tenantId, year), leadSourceValues(deps)]);
  return jsonResponse(200, cors, {
    year,
    leadSources,
    rows: rows.map((r) => ({ month: String(r.month).slice(0, 7), leadSource: r.lead_source, amount: Number(r.amount), notes: r.notes ?? null, updatedAt: r.updated_at })),
  });
}

async function putSpend({ supabase, tenantId, identity, body, cors, deps }) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return bad(cors, "BAD_BODY", "", "Send { year, rows }.");
  const year = yearOf(body.year);
  if (!year || year < 2000 || year > 2100) return bad(cors, "BAD_YEAR", "year", "year: a four-digit year.");
  if (!Array.isArray(body.rows) || body.rows.length > MAX_SPEND_ROWS) return bad(cors, "BAD_ROWS", "rows", `rows: a list of at most ${MAX_SPEND_ROWS}.`);
  const [stored, live] = await Promise.all([storedYear(supabase, tenantId, year), leadSourceValues(deps)]);
  // A lead source must be a live picklist value — or one this year already holds, so a value
  // retired from the picklist keeps its history.
  const allowed = new Set([...live, ...stored.map((r) => r.lead_source)]);
  const rows = [];
  for (const [i, r] of body.rows.entries()) {
    const where = `rows[${i}]`;
    if (!r || typeof r !== "object") return bad(cors, "BAD_ROW", where, `${where}: { month, leadSource, amount, notes? }.`);
    const mm = /^(\d{4})-(\d{2})(?:-01)?$/.exec(String(r.month ?? ""));
    if (!mm || Number(mm[1]) !== year || Number(mm[2]) < 1 || Number(mm[2]) > 12) return bad(cors, "BAD_MONTH", `${where}.month`, `${where}.month: YYYY-MM in ${year}.`);
    const src = typeof r.leadSource === "string" ? r.leadSource.trim() : "";
    if (!allowed.has(src)) return bad(cors, "UNKNOWN_LEAD_SOURCE", `${where}.leadSource`, `${where}.leadSource: not a Lead Source value.`);
    const amount = typeof r.amount === "number" ? r.amount : typeof r.amount === "string" && r.amount.trim() !== "" ? Number(r.amount) : NaN;
    if (!Number.isFinite(amount) || amount < 0 || amount >= 1e10) return bad(cors, "BAD_AMOUNT", `${where}.amount`, `${where}.amount: a number, 0 or more.`);
    if (r.notes !== undefined && r.notes !== null && (typeof r.notes !== "string" || r.notes.length > 500)) return bad(cors, "BAD_NOTES", `${where}.notes`, `${where}.notes: text up to 500 characters.`);
    rows.push({ month: `${mm[1]}-${mm[2]}-01`, leadSource: src, amount, notes: r.notes ?? null });
  }
  const keys = new Set();
  for (const [i, r] of rows.entries()) {
    const k = `${r.month}|${r.leadSource}`;
    if (keys.has(k)) return bad(cors, "DUPLICATE_ROW", `rows[${i}]`, `rows[${i}]: that month and lead source is listed twice.`);
    keys.add(k);
  }
  const actor = identity?.authUserId ?? identity?.user?.id ?? null;
  const { data, error } = await supabase.rpc(SPEND_PUT_RPC, { p_client_sf_id: tenantId, p_year: year, p_rows: rows, p_actor: actor });
  if (error) {
    // Never the message: it can quote a lead source.
    console.error("dashboards: spend put failed");
    return jsonResponse(500, cors, { error: "server_error" });
  }
  console.log(JSON.stringify({ spend: "put", year, rows: rows.length, upserted: data?.upserted ?? null, deleted: data?.deleted ?? null }));
  return jsonResponse(200, cors, { year, rows: rows.length, upserted: data?.upserted ?? 0, deleted: data?.deleted ?? 0 });
}
