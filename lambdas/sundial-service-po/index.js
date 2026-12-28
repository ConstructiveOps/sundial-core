// sundial-service-po — purchase orders on a service work order (D-099, Phase 2: drafts).
//
//   GET   /service/jobs/{id}/pos          the work order's POs, and the lines a PO may cover
//   POST  /service/jobs/{id}/pos          a new draft
//   GET   /service/pos/{id}
//   PATCH /service/pos/{id}               edit a draft
//   POST  /service/pos/{id}/cancel        cancel a draft
//   GET   /service/po-vendors?q=&limit=   the vendor picker
//   GET   /service/po-items               the item picker
//   POST  /service/pos/{id}/push | refresh | resolve | credits   closed (gate.js)
//
// The contract for the portal is docs/integrations/service-po-api.md.
//
// NOTHING HERE CAN REACH ACUMATICA. No Acumatica code is in this bundle (test.js checks the
// bundle), and the four closed routes answer before the PO is read.
//
// ACCESS. Every route, reads included, needs service.po.write (lib/access.js), always
// enforced. Every query carries the caller's Client__c: another tenant's record is a 404.
// Whoever may write a PO sees its amounts; what an ESTIMATE line's material costs still needs
// service.costing.read (D-072 am. 13).
//
// SAVING. The PO, its lines and the estimate lines it covers go in one all-or-nothing request,
// under a lock per work order, so two saves cannot both claim a line. Request_Id__c is unique
// in Salesforce, so a double click or a lost answer cannot make a second PO.
//
// THE ACTIVITY LOG NEVER HOLDS AN AMOUNT: Managers and techs read that feed.

import { resolveIdentity } from "../../lib/identity.js";
import { sfQuery, sfSaveAll, soqlEscapeString } from "../../lib/salesforce.js";
import { getSupabaseClient } from "../../lib/supabase.js";
import { canAction, DENY } from "../../lib/access.js";
import { alwaysEnforcedAccess } from "../../lib/access-enforce.js";
import { corsHeaders, normalizeHeaders, jsonResponse, mapIdentityError, parseJsonBody, httpMethod } from "../../lib/http.js";
import { integrationEnabled, integrationNotEnabledBody } from "../../lib/tenant-guard.js";
import { withRecordLock, RecordLockTimeout } from "../../lib/record-lock.js";
import { EVENTS, recordActivity } from "../../lib/service-activity.js";
import { poCounts } from "../../lib/service-material.js";
import { SERVICE_PO_GATE } from "./gate.js";
import { PoError, parseBody, parseRequestId, totalOf, lineCents, missingToSend } from "./rules.js";

export const ACTION = "service.po.write";
const COSTING_READ = "service.costing.read";
const JOB = "Sundial_Service_Job__c";
const PO = "Sundial_PO__c";
const PO_LINE = "Sundial_PO_Line__c";
const LINE = "Sundial_Service_Line__c";
export const CACHE = Object.freeze({ po: "sundial_po_cache", poLine: "sundial_po_line_cache", line: "sundial_service_line_cache" });
const VENDORS = "sundial_acumatica_vendors";
const ITEMS = "sundial_service_po_items";
// The Lambda has 30 s for everything, so a save that must wait gives up well before that.
const LOCK_WAIT_MS = 6_000;
const SAVE_TIMEOUT_MS = 10_000;

const SF_ID_RE = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const PO_FIELDS =
  "Id, Name, Service_Job__c, Status__c, Push_Status__c, Acumatica_PO_Id__c, Vendor_ID__c, Vendor_Name__c, PO_Date__c, Notes__c, " +
  "Total_Amount__c, Total_Credits_Amount__c, Net_Amount__c, SystemModstamp, Created_By_User__r.First_Name__c, Created_By_User__r.Last_Name__c";

const ROUTES = [
  ["GET", /^\/service\/jobs\/([^/]+)\/pos\/?$/, "list"],
  ["POST", /^\/service\/jobs\/([^/]+)\/pos\/?$/, "create"],
  ["GET", /^\/service\/pos\/([^/]+)\/?$/, "read"],
  ["PATCH", /^\/service\/pos\/([^/]+)\/?$/, "update"],
  ["POST", /^\/service\/pos\/([^/]+)\/cancel\/?$/, "cancel"],
  ["POST", /^\/service\/pos\/([^/]+)\/(?:push|refresh|resolve|credits)\/?$/, "acumatica"],
  ["GET", /^\/service\/po-vendors\/?$/, "vendors"],
  ["GET", /^\/service\/po-items\/?$/, "items"],
];

/** Route a method + path, with or without the API Gateway stage prefix. */
export function matchRoute(method, path) {
  const p = String(path || "").replace(/^\/(?!service\/)[^/]+(?=\/service\/)/, "");
  let known = false;
  for (const [m, re, name] of ROUTES) {
    const hit = p.match(re);
    if (!hit) continue;
    known = true;
    if (m === method) return { name, id: hit[1] ?? null };
  }
  return known ? { name: "method_not_allowed" } : null;
}

const notFound = () => new PoError(404, DENY.RECORD_NOT_FOUND, "Not found.");
const same = (a, b) => (a ?? null) === (b ?? null);
const personName = (u) => [u?.First_Name__c, u?.Last_Name__c].filter(Boolean).join(" ") || null;
/** A PO that no longer buys anything holds no line. */
const holds = (line) => !!line.Covered_By_PO__c && line.Covered_By_PO__r?.Status__c !== "Cancelled";
const isDraft = (po) => po.Status__c === "Draft" && !po.Acumatica_PO_Id__c && !["Sending", "Sent", "Needs Check"].includes(po.Push_Status__c);
const words = (s) => (s ? String(s).replace(/\s+/g, " ").trim().slice(0, 200) : null);

export function createHandler(overrides = {}) {
  const d = { resolveIdentity, sfQuery, sfSaveAll, getSupabaseClient, gate: SERVICE_PO_GATE, lock: withRecordLock, can: canAction, ...overrides };

  // --- reads (Salesforce, always live) -------------------------------------------------

  const own = (ctx) => `Client__c = '${soqlEscapeString(ctx.tenantId)}'`;

  async function loadJob(ctx, id) {
    if (!SF_ID_RE.test(id || "")) throw notFound();
    const rows = await d.sfQuery(`SELECT Id, Name, Estimate__c FROM ${JOB} WHERE Id = '${soqlEscapeString(id)}' AND ${own(ctx)} LIMIT 1`);
    if (!rows?.[0]) throw notFound();
    return rows[0];
  }

  /** A service PO only: one on a solar or commercial project is not this module's. */
  async function loadPo(ctx, id) {
    if (!SF_ID_RE.test(id || "")) throw notFound();
    const rows = await d.sfQuery(`SELECT ${PO_FIELDS} FROM ${PO} WHERE Id = '${soqlEscapeString(id)}' AND ${own(ctx)} AND Service_Job__c != null LIMIT 1`);
    if (!rows?.[0]) throw notFound();
    return rows[0];
  }

  const poLines = (ctx, where) =>
    d.sfQuery(
      `SELECT Id, Sundial_PO__c, Item_Code__c, Description__c, Quantity__c, Unit_Cost__c, Line_Total__c, Sort_Order__c FROM ${PO_LINE} ` +
        `WHERE ${own(ctx)} AND ${where} ORDER BY Sort_Order__c NULLS LAST, CreatedDate, Id`
    );

  const serviceLines = (ctx, where) =>
    d.sfQuery(
      `SELECT Id, Estimate__c, Description__c, Kind__c, Quantity__c, Unit_Material_Cost__c, Source__c, Stage__c, Covered_By_PO__c, Covered_By_PO__r.Name, Covered_By_PO__r.Status__c FROM ${LINE} ` +
        `WHERE ${own(ctx)} AND ${where} ORDER BY Sort_Order__c NULLS LAST, CreatedDate, Id`
    );

  /** The work order's estimate lines, plus any line one of its POs already covers. */
  const linesOfJob = (ctx, job) => {
    const covered = `Covered_By_PO__r.Service_Job__c = '${soqlEscapeString(job.Id)}'`;
    return serviceLines(ctx, job.Estimate__c ? `(Estimate__c = '${soqlEscapeString(job.Estimate__c)}' OR ${covered})` : covered);
  };

  async function fullPo(ctx, id, row = null) {
    const po = row ?? (await loadPo(ctx, id));
    const [lines, covers] = await Promise.all([
      poLines(ctx, `Sundial_PO__c = '${soqlEscapeString(po.Id)}'`),
      serviceLines(ctx, `Covered_By_PO__c = '${soqlEscapeString(po.Id)}'`),
    ]);
    return { row: po, lines, covers, view: poView(po, lines, covers) };
  }

  // --- lists (Supabase) ------------------------------------------------------------------

  async function vendorName(ctx, vendorId) {
    const supabase = await d.getSupabaseClient();
    const { data, error } = await supabase.from(VENDORS).select("vendor_id, vendor_name, is_active").eq("tenant", ctx.slug).eq("vendor_id", vendorId).limit(1);
    if (error) throw new Error(`vendor list read failed: ${error.message}`);
    const v = data?.[0];
    if (!v || v.is_active !== true) throw new PoError(400, "VENDOR_UNKNOWN", "That vendor is not in the list.");
    return v.vendor_name ?? v.vendor_id;
  }

  async function checkItemCodes(ctx, codes) {
    const wanted = [...new Set(codes)];
    if (!wanted.length) return; // blank codes are fine in a draft, so an empty items table is too
    const supabase = await d.getSupabaseClient();
    const { data, error } = await supabase.from(ITEMS).select("item_code").eq("tenant", ctx.slug).eq("is_active", true).in("item_code", wanted);
    if (error) throw new Error(`item list read failed: ${error.message}`);
    const known = new Set((data || []).map((r) => r.item_code));
    const missing = wanted.filter((c) => !known.has(c));
    if (missing.length) throw new PoError(400, "ITEM_CODE_UNKNOWN", `Not in the item list: ${missing.join(", ")}`, { itemCodes: missing });
  }

  // --- saving ----------------------------------------------------------------------------

  const locked = (jobId, work) => d.lock(`service-po:${jobId}`, work, { getSupabaseClient: d.getSupabaseClient, waitMs: LOCK_WAIT_MS });

  /** The lines this PO is asked to cover, checked. `poId` null = a new PO. */
  function checkCovers(job, jobLines, wantedIds, poId) {
    const byId = new Map(jobLines.map((l) => [l.Id, l]));
    return wantedIds.map((id) => {
      const l = byId.get(id);
      if (l && poId && l.Covered_By_PO__c === poId) return l; // already ours, even if since removed
      if (!l || l.Estimate__c !== job.Estimate__c || l.Stage__c === "Removed" || l.Source__c === "Time") {
        throw new PoError(400, "COVER_LINE_INVALID", "A line to cover is not on this work order's estimate, was removed, or is billed time.", { lineId: id });
      }
      if (holds(l)) {
        const number = l.Covered_By_PO__r?.Name ?? null;
        throw new PoError(409, "LINE_COVERED", `${number ?? "Another purchase order"} already covers that line.`, { lineId: id, po: { id: l.Covered_By_PO__c, number } });
      }
      return l;
    });
  }

  async function save(nodes) {
    try {
      return await d.sfSaveAll(nodes, { timeoutMs: SAVE_TIMEOUT_MS });
    } catch (e) {
      // Codes only: Salesforce's own message can quote a cost.
      console.error("service-po save failed:", JSON.stringify({ status: e?.sfStatus ?? null, code: e?.code ?? null, errors: e?.sfErrors ?? null, nodes: nodes.length }));
      throw e;
    }
  }
  const isTimeout = (e) => e?.code === "UPSTREAM_TIMEOUT";
  const refused = (e) =>
    isTimeout(e)
      ? new PoError(502, "SAVE_UNKNOWN", "Salesforce did not answer in time, so it may or may not have saved. Reload to check.")
      : new PoError(502, "SALESFORCE_ERROR", "Salesforce refused the save. Nothing was changed.");

  /** After a save: the cached copies. Best-effort, because the sync carries every change but a delete. */
  async function refreshCache(ctx, { poId, poLineIds = [], deletedPoLineIds = [], serviceLineIds = [] }) {
    const run = async (table, ids, how) => {
      if (!ids.length) return true;
      try {
        const supabase = await d.getSupabaseClient();
        const { error } = await how(supabase.from(table)).in("sf_id", ids).eq("client_sf_id", ctx.tenantId);
        if (!error) return true;
        console.error(`service-po cache error (${table}):`, error.message);
      } catch (e) {
        console.error(`service-po cache threw (${table}):`, e?.message || String(e));
      }
      return false;
    };
    const stale = (t) => t.update({ is_stale: true });
    await Promise.all([
      run(CACHE.po, poId ? [poId] : [], stale),
      run(CACHE.poLine, poLineIds, stale),
      run(CACHE.line, serviceLineIds, stale),
      run(CACHE.poLine, deletedPoLineIds, (t) => t.delete()).then((ok) => ok || run(CACHE.poLine, deletedPoLineIds, stale)),
    ]);
  }

  const log = (ctx, event, job, full, details) =>
    recordActivity(d.getSupabaseClient, {
      tenantId: ctx.tenantId, tenantSlug: ctx.slug, event, recordType: "po", recordSfId: full.id, jobSfId: job.Id,
      estimateSfId: job.Estimate__c ?? null, actor: ctx.actor, details: { poNumber: full.number, vendor: full.vendor, ...details },
    });
  const named = (lines) => lines.map((l) => ({ id: l.Id, description: words(l.Description__c) }));

  /** Read the saved PO back, log it, touch the cache. The save itself is already done. */
  async function finish(ctx, job, poId, event, details, cache) {
    let full = null;
    try {
      full = await fullPo(ctx, poId);
    } catch (e) {
      console.error("service-po: saved, but the read back failed:", e?.message || String(e));
    }
    await Promise.all([
      log(ctx, event, job, { id: poId, number: full?.row.Name ?? null, vendor: full?.row.Vendor_Name__c ?? null }, details),
      refreshCache(ctx, { poId, ...cache }),
    ]);
    if (!full) throw new PoError(502, "SAVED_RELOAD", "Saved, but it could not be read back. Reload to see it.", { poId });
    return full.view;
  }

  // --- routes ----------------------------------------------------------------------------

  async function list(ctx, id) {
    const job = await loadJob(ctx, id);
    const byJob = soqlEscapeString(job.Id);
    const [pos, lines, jobLines] = await Promise.all([
      d.sfQuery(`SELECT ${PO_FIELDS} FROM ${PO} WHERE ${own(ctx)} AND Service_Job__c = '${byJob}' ORDER BY CreatedDate DESC, Id DESC`),
      poLines(ctx, `Sundial_PO__r.Service_Job__c = '${byJob}'`),
      linesOfJob(ctx, job),
    ]);
    const mayCost = d.can(COSTING_READ, ctx.access);
    return [200, {
      jobId: job.Id,
      jobNumber: job.Name,
      pos: pos.map((p) => poView(p, lines.filter((l) => l.Sundial_PO__c === p.Id), jobLines.filter((l) => l.Covered_By_PO__c === p.Id))),
      coverableLines: jobLines
        .filter((l) => job.Estimate__c && l.Estimate__c === job.Estimate__c && l.Stage__c !== "Removed" && l.Source__c !== "Time")
        .map((l) => ({
          id: l.Id,
          description: l.Description__c ?? null,
          kind: l.Kind__c ?? null,
          quantity: l.Quantity__c ?? null,
          ...(mayCost ? { materialCost: l.Unit_Material_Cost__c == null ? null : lineCents(l.Quantity__c ?? 0, l.Unit_Material_Cost__c) / 100 } : {}),
          coveredBy: holds(l) ? { id: l.Covered_By_PO__c, number: l.Covered_By_PO__r?.Name ?? null } : null,
        })),
    }];
  }

  const lineFields = (l, i) => ({ Item_Code__c: l.itemCode, Description__c: l.description, Quantity__c: l.quantity, Unit_Cost__c: l.unitCost, Sort_Order__c: i + 1 });

  async function create(ctx, id, body) {
    const requestId = parseRequestId(body?.requestId);
    const want = { vendorId: null, poDate: null, notes: null, lines: [], coversLineIds: [], ...parseBody(body) };
    if (want.lines.some((l) => l.id)) throw new PoError(400, "LINE_INVALID", "A new purchase order's lines have no id.");
    const job = await loadJob(ctx, id);
    // The tenant is part of the key: Salesforce keeps it unique across every tenant.
    const key = `${ctx.tenantId}:${requestId}`;
    const existing = async () => (await d.sfQuery(`SELECT Id, Service_Job__c FROM ${PO} WHERE ${own(ctx)} AND Request_Id__c = '${soqlEscapeString(key)}' LIMIT 1`))?.[0] ?? null;
    const replay = async (row) => {
      if (row.Service_Job__c !== job.Id) throw new PoError(409, "REQUEST_ID_REUSED", "That requestId was already used on another work order.");
      return [200, { po: (await fullPo(ctx, row.Id)).view, replayed: true }];
    };

    return locked(job.Id, async () => {
      const before = await existing();
      if (before) return replay(before);
      const [vendor, , jobLines] = await Promise.all([
        want.vendorId ? vendorName(ctx, want.vendorId) : null,
        checkItemCodes(ctx, want.lines.map((l) => l.itemCode).filter(Boolean)),
        want.coversLineIds.length ? linesOfJob(ctx, job) : [],
      ]);
      const covers = checkCovers(job, jobLines, want.coversLineIds, null);
      const nodes = [
        { ref: "po", method: "POST", sfObject: PO, fields: {
          Client__c: ctx.tenantId, Service_Job__c: job.Id, Request_Id__c: key, Status__c: "Draft", Push_Status__c: "Not Sent",
          Vendor_ID__c: want.vendorId, Vendor_Name__c: vendor, PO_Date__c: want.poDate, Notes__c: want.notes,
          Total_Amount__c: totalOf(want.lines), Created_By_User__c: ctx.actor.id,
        } },
        ...want.lines.map((l, i) => ({ ref: `line${i}`, method: "POST", sfObject: PO_LINE, fields: { Sundial_PO__c: "@{po.id}", Client__c: ctx.tenantId, ...lineFields(l, i) } })),
        ...covers.map((l, i) => ({ ref: `cover${i}`, method: "PATCH", sfObject: LINE, id: l.Id, fields: { Covered_By_PO__c: "@{po.id}" } })),
      ];
      let poId;
      try {
        poId = (await save(nodes)).po;
      } catch (e) {
        // No answer, or the same request beat us to it: the request id says whether it landed.
        const duplicate = (e?.sfErrors || []).some((x) => x.code === "DUPLICATE_VALUE");
        const landed = isTimeout(e) || duplicate ? await existing().catch(() => null) : null;
        if (!landed) throw refused(e);
        if (duplicate) return replay(landed);
        poId = landed.Id;
      }
      const po = await finish(ctx, job, poId, EVENTS.PO_CREATED, { lineCount: want.lines.length, covers: named(covers) }, { serviceLineIds: covers.map((l) => l.Id) });
      return [201, { po }];
    });
  }

  /** The draft, read fresh under the lock, if the caller's copy is still the current one. */
  async function draftFor(ctx, id, base) {
    const row = await loadPo(ctx, id);
    if (row.Status__c === "Cancelled") return { row, canceled: true };
    if (!isDraft(row)) throw new PoError(409, "PO_NOT_DRAFT", "Only a draft can be changed.", { status: row.Status__c });
    const full = await fullPo(ctx, id, row);
    if (typeof base !== "string" || base !== row.SystemModstamp) {
      if (!base) throw new PoError(400, "BASE_MODSTAMP_REQUIRED", "baseModstamp is required: send the modstamp of the purchase order you loaded.");
      throw new PoError(409, "PO_CHANGED", "Someone else changed this purchase order. Here is the current one.", { po: full.view });
    }
    return { row, full };
  }

  async function update(ctx, id, body) {
    const want = parseBody(body);
    const first = await loadPo(ctx, id);
    const job = await loadJob(ctx, first.Service_Job__c);
    return locked(job.Id, async () => {
      const { row, full, canceled } = await draftFor(ctx, first.Id, body?.baseModstamp);
      if (canceled) throw new PoError(409, "PO_NOT_DRAFT", "Only a draft can be changed.", { status: row.Status__c });

      const now = full.view;
      const oldLines = new Map(now.lines.map((l, i) => [l.id, { ...l, sort: full.lines[i].Sort_Order__c }]));
      const lines = want.lines ?? null;
      const stray = lines?.find((l) => l.id && !oldLines.has(l.id));
      if (stray) throw new PoError(400, "LINE_INVALID", "A line in the list is not on this purchase order.", { lineId: stray.id });

      const newVendor = "vendorId" in want && !same(want.vendorId, now.vendorId);
      const newCodes = (lines ?? []).filter((l) => l.itemCode && l.itemCode !== oldLines.get(l.id)?.itemCode).map((l) => l.itemCode);
      const [vendor, , jobLines] = await Promise.all([
        newVendor && want.vendorId ? vendorName(ctx, want.vendorId) : null,
        checkItemCodes(ctx, newCodes),
        want.coversLineIds?.length ? linesOfJob(ctx, job) : [],
      ]);
      const covers = want.coversLineIds ? checkCovers(job, jobLines, want.coversLineIds, row.Id) : full.covers;
      const coverIds = new Set(covers.map((l) => l.Id));
      const heldIds = new Set(full.covers.map((l) => l.Id));
      const added = covers.filter((l) => !heldIds.has(l.Id));
      const freed = full.covers.filter((l) => !coverIds.has(l.Id));

      const kept = new Set((lines ?? []).map((l) => l.id).filter(Boolean));
      const dropped = lines ? now.lines.filter((l) => !kept.has(l.id)) : [];
      const lineNodes = (lines ?? []).flatMap((l, i) => {
        if (!l.id) return [{ ref: `line${i}`, method: "POST", sfObject: PO_LINE, fields: { Sundial_PO__c: row.Id, Client__c: ctx.tenantId, ...lineFields(l, i) } }];
        const o = oldLines.get(l.id);
        const unchanged = same(o.itemCode, l.itemCode) && same(o.description, l.description) && o.quantity === l.quantity && o.unitCost === l.unitCost && o.sort === i + 1;
        return unchanged ? [] : [{ ref: `line${i}`, method: "PATCH", sfObject: PO_LINE, id: l.id, fields: lineFields(l, i) }];
      });

      const fields = {};
      const changed = [];
      if (newVendor) { Object.assign(fields, { Vendor_ID__c: want.vendorId, Vendor_Name__c: vendor }); changed.push("vendor"); }
      if ("poDate" in want && !same(want.poDate, now.poDate)) { fields.PO_Date__c = want.poDate; changed.push("poDate"); }
      if ("notes" in want && !same(want.notes, now.notes)) { fields.Notes__c = want.notes; changed.push("notes"); }
      if (lineNodes.length || dropped.length) changed.push("lines");
      if (added.length || freed.length) changed.push("covers");
      if (!changed.length) return [200, { po: now }];

      // The PO is always written, even when only a line changed: that moves its modstamp, which
      // is how the other editor finds out.
      try {
        await save([
          { ref: "po", method: "PATCH", sfObject: PO, id: row.Id, fields: { ...fields, Total_Amount__c: totalOf(lines ?? now.lines) } },
          ...dropped.map((l, i) => ({ ref: `drop${i}`, method: "DELETE", sfObject: PO_LINE, id: l.id })),
          ...lineNodes,
          ...freed.map((l, i) => ({ ref: `free${i}`, method: "PATCH", sfObject: LINE, id: l.Id, fields: { Covered_By_PO__c: null } })),
          ...added.map((l, i) => ({ ref: `cover${i}`, method: "PATCH", sfObject: LINE, id: l.Id, fields: { Covered_By_PO__c: row.Id } })),
        ]);
      } catch (e) {
        throw refused(e);
      }
      const po = await finish(ctx, job, row.Id, EVENTS.PO_UPDATED,
        { changed, ...(added.length ? { covered: named(added) } : {}), ...(freed.length ? { uncovered: named(freed) } : {}) },
        { poLineIds: lineNodes.filter((n) => n.id).map((n) => n.id), deletedPoLineIds: dropped.map((l) => l.id), serviceLineIds: [...added, ...freed].map((l) => l.Id) });
      return [200, { po }];
    });
  }

  async function cancel(ctx, id, body) {
    const first = await loadPo(ctx, id);
    const job = await loadJob(ctx, first.Service_Job__c);
    return locked(job.Id, async () => {
      const { row, full, canceled } = await draftFor(ctx, first.Id, body?.baseModstamp);
      if (canceled) return [200, { po: (await fullPo(ctx, row.Id, row)).view }];
      // The reason goes in the PO's notes, not the log: it is free text and may name a price.
      const reason = words(typeof body?.reason === "string" ? body.reason : null);
      const notes = reason ? [row.Notes__c, `Canceled: ${reason}`].filter(Boolean).join("\n") : null;
      try {
        await save([
          { ref: "po", method: "PATCH", sfObject: PO, id: row.Id, fields: { Status__c: "Cancelled", ...(notes ? { Notes__c: notes } : {}) } },
          ...full.covers.map((l, i) => ({ ref: `free${i}`, method: "PATCH", sfObject: LINE, id: l.Id, fields: { Covered_By_PO__c: null } })),
        ]);
      } catch (e) {
        throw refused(e);
      }
      const po = await finish(ctx, job, row.Id, EVENTS.PO_CANCELED, { uncovered: named(full.covers) }, { serviceLineIds: full.covers.map((l) => l.Id) });
      return [200, { po }];
    });
  }

  async function vendors(ctx, qs) {
    const limit = Math.min(Math.max(parseInt(qs.limit, 10) || 50, 1), 200);
    const q = String(qs.q ?? "").replace(/[^\p{L}\p{N} &'./-]/gu, " ").trim().slice(0, 60);
    const supabase = await d.getSupabaseClient();
    let query = supabase.from(VENDORS).select("vendor_id, vendor_name, vendor_class").eq("tenant", ctx.slug).eq("is_active", true);
    if (q) query = query.or(`vendor_name.ilike."%${q}%",vendor_id.ilike."%${q}%"`);
    const [found, newest] = await Promise.all([
      query.order("vendor_name", { ascending: true }).limit(limit),
      supabase.from(VENDORS).select("synced_at").eq("tenant", ctx.slug).order("synced_at", { ascending: false }).limit(1),
    ]);
    if (found.error || newest.error) throw new Error(`vendor list read failed: ${(found.error ?? newest.error).message}`);
    return [200, {
      vendors: found.data.map((v) => ({ vendorId: v.vendor_id, name: v.vendor_name ?? v.vendor_id, vendorClass: v.vendor_class ?? null })),
      syncedAt: newest.data[0]?.synced_at ?? null,
    }];
  }

  async function items(ctx) {
    const supabase = await d.getSupabaseClient();
    const { data, error } = await supabase.from(ITEMS).select("item_code, label, uom, subaccount").eq("tenant", ctx.slug).eq("is_active", true).order("sort_order", { ascending: true }).order("item_code", { ascending: true });
    if (error) throw new Error(`item list read failed: ${error.message}`);
    // The account and subaccount are not sent: the screen only needs to know whether they are there.
    return [200, { items: data.map((i) => ({ itemCode: i.item_code, label: i.label ?? i.item_code, uom: i.uom ?? null, readyToSend: !!i.subaccount })) }];
  }

  /** push / refresh / resolve / credits: refused before the PO is read. */
  function acumatica(ctx) {
    if (!integrationEnabled("acumatica", ctx.slug)) return [403, integrationNotEnabledBody("acumatica")];
    if (!d.gate.enabled) throw new PoError(409, "SERVICE_PO_GATE_CLOSED", "Sending purchase orders is not turned on yet.");
    throw new PoError(501, "NOT_BUILT", "Sending purchase orders is not built yet.");
  }

  const routes = { list, create, read: async (ctx, id) => [200, { po: (await fullPo(ctx, id)).view }], update, cancel, vendors: (ctx, _id, _b, qs) => vendors(ctx, qs), items, acumatica };

  return async (event) => {
    const method = httpMethod(event);
    const headers = normalizeHeaders(event?.headers);
    const cors = corsHeaders(headers.origin);
    if (method === "OPTIONS") return { statusCode: 204, headers: cors, body: "" };
    const route = matchRoute(method, event?.rawPath || event?.path);
    if (!route) return jsonResponse(404, cors, { error: "not_found", code: "ROUTE_NOT_FOUND" });
    if (route.name === "method_not_allowed") return jsonResponse(405, cors, { error: "method_not_allowed", code: "METHOD_NOT_ALLOWED" });

    let identity;
    try {
      identity = await d.resolveIdentity(headers.authorization);
    } catch (e) {
      const m = mapIdentityError(e?.code);
      if (m) return jsonResponse(m.status, cors, m.body);
      console.error("service-po: identity error:", e?.message || String(e));
      return jsonResponse(500, cors, { error: "server_error" });
    }
    if (!identity?.tenantId) return jsonResponse(403, cors, { error: "no_tenant", code: "NO_TENANT" });
    const access = alwaysEnforcedAccess(identity);
    if (!access || !d.can(ACTION, access)) return jsonResponse(403, cors, { error: "forbidden", code: DENY.MODULE_FORBIDDEN });

    const u = identity.user ?? {};
    const ctx = { tenantId: identity.tenantId, slug: identity.tenantSlug, access, actor: { id: u.id ?? null, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || null } };
    let body = null;
    if (["create", "update", "cancel"].includes(route.name)) {
      const parsed = parseJsonBody(event);
      if (!parsed.ok) return jsonResponse(400, cors, { error: "invalid_body", code: "INVALID_BODY", message: "The request body is not valid JSON." });
      body = parsed.data;
    }
    try {
      const [status, out] = await routes[route.name](ctx, route.id, body, event?.queryStringParameters || {});
      return jsonResponse(status, cors, out);
    } catch (e) {
      if (e instanceof PoError) return jsonResponse(e.status, cors, { error: e.code.toLowerCase(), code: e.code, message: e.message, ...e.extra });
      if (e instanceof RecordLockTimeout) return jsonResponse(409, cors, { error: "record_locked", code: "RECORD_LOCKED", message: "Someone is saving a purchase order on this work order. Try again in a moment." });
      console.error(`service-po ${route.name} error:`, JSON.stringify({ message: e?.message || String(e), status: e?.sfStatus ?? null, code: e?.code ?? null }));
      if (e?.sfStatus || isTimeout(e)) return jsonResponse(502, cors, { error: "salesforce_error", code: "SALESFORCE_ERROR", message: "Salesforce could not be read. Nothing was changed." });
      return jsonResponse(500, cors, { error: "server_error" });
    }
  };
}

/** One PO as the portal gets it. */
export function poView(po, lines, covers) {
  const view = {
    id: po.Id,
    number: po.Name,
    jobId: po.Service_Job__c,
    status: po.Status__c ?? null,
    pushStatus: po.Push_Status__c ?? "Not Sent",
    vendorId: po.Vendor_ID__c ?? null,
    vendorName: po.Vendor_Name__c ?? null,
    poDate: po.PO_Date__c ?? null,
    notes: po.Notes__c ?? null,
    total: po.Total_Amount__c ?? 0,
    credits: po.Total_Credits_Amount__c ?? 0,
    net: po.Net_Amount__c ?? 0,
    countsAsCost: poCounts(po.Status__c),
    lines: lines.map((l) => ({
      id: l.Id, itemCode: l.Item_Code__c ?? null, description: l.Description__c ?? null,
      quantity: l.Quantity__c ?? 0, unitCost: l.Unit_Cost__c ?? 0, lineTotal: l.Line_Total__c ?? 0,
    })),
    covers: covers.map((l) => ({ id: l.Id, description: l.Description__c ?? null })),
    createdBy: personName(po.Created_By_User__r),
    modstamp: po.SystemModstamp,
  };
  return { ...view, missingToSend: isDraft(po) ? missingToSend(view) : [] };
}

export const handler = createHandler();
