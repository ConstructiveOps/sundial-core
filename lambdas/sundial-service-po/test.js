// node --test lambdas/sundial-service-po/test.js
//
// Drives the real handler against a small in-memory Salesforce and Supabase. Every name,
// vendor and amount here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createHandler, createService, matchRoute, CACHE, SEND_TASK } from "./index.js";
import { createAcumatica } from "./acumatica.js";
import { STALE_MS } from "./sender.js";
import { SERVICE_PO_GATE } from "./gate.js";
import { lineCents, totalOf } from "./rules.js";
import { resolveScope, accessBlock } from "../../lib/access.js";
import { RecordLockTimeout } from "../../lib/record-lock.js";

const T1 = "a1W000000000001AAA";
const T2 = "a1W000000000002AAA";
const JOB = "a1J000000000001AAA";
const JOB2 = "a1J000000000002AAA";
const JOB_OTHER = "a1J000000000009AAA";
const EST = "a1E000000000001AAA";
const EST2 = "a1E000000000002AAA";
const line = (n) => `a1L00000000000${n}AAA`;

function world(opts = {}) {
  const w = { tenant: T1, slug: "harmon", level: "Admin", soql: [], saves: [], db: [], activity: [], fetches: 0, seq: 0, stamp: 0, clock: Date.parse("2027-01-05T17:00:00Z"), invoked: [], slept: [], ...opts };
  const sl = (Id, extra = {}) => ({ Id, Client__c: T1, Estimate__c: EST, Description__c: `Part ${Id.slice(-4, -3)}`, Kind__c: "Material", Quantity__c: 2, Unit_Material_Cost__c: 10.5, Source__c: "Ad hoc", Stage__c: "Approved", Covered_By_PO__c: null, ...extra });
  w.sf = {
    Sundial_Service_Job__c: [
      { Id: JOB, Name: "SVC-90001", Estimate__c: EST, Client__c: T1 },
      { Id: JOB2, Name: "SVC-90002", Estimate__c: EST2, Client__c: T1 },
      { Id: JOB_OTHER, Name: "SVC-90009", Estimate__c: null, Client__c: T2 },
    ],
    Sundial_PO__c: [],
    Sundial_PO_Line__c: [],
    Sundial_Service_Line__c: [sl(line(1)), sl(line(2)), sl(line(3), { Stage__c: "Removed" }), sl(line(4), { Source__c: "Time", Kind__c: "Labor" }), sl(line(5), { Estimate__c: EST2 })],
  };
  w.tables = {
    sundial_acumatica_vendors: [
      { tenant: "harmon", vendor_id: "V-100", vendor_name: "Example Supply", vendor_class: "PARTS", is_active: true, synced_at: "2026-12-01T12:00:00Z" },
      { tenant: "harmon", vendor_id: "V-200", vendor_name: "Sample Metals", vendor_class: null, is_active: true, synced_at: "2026-12-02T12:00:00Z" },
      { tenant: "harmon", vendor_id: "V-900", vendor_name: "Closed Co", vendor_class: null, is_active: false, synced_at: "2026-11-01T12:00:00Z" },
      { tenant: "conops-demo", vendor_id: "DM-1", vendor_name: "Demo Supply", vendor_class: null, is_active: true, synced_at: "2026-12-03T12:00:00Z" },
    ],
    sundial_service_po_items: [],
  };

  // --- Salesforce: just enough SOQL for the queries this Lambda writes
  const po = (id) => w.sf.Sundial_PO__c.find((p) => p.Id === id);
  const shape = (object, r) => {
    if (object === "Sundial_PO__c") return { ...r, Net_Amount__c: r.Total_Amount__c, Total_Credits_Amount__c: 0, Created_By_User__r: { First_Name__c: "Zed", Last_Name__c: "Tester" } };
    if (object === "Sundial_PO_Line__c") return { ...r, Line_Total__c: Math.round(r.Quantity__c * r.Unit_Cost__c * 100 + 1e-7) / 100 };
    if (object === "Sundial_Service_Line__c") return { ...r, Covered_By_PO__r: r.Covered_By_PO__c ? { Name: po(r.Covered_By_PO__c)?.Name, Status__c: po(r.Covered_By_PO__c)?.Status__c } : null };
    return { ...r };
  };
  const value = (object, r, path) => {
    if (path === "Sundial_PO__r.Service_Job__c") return po(r.Sundial_PO__c)?.Service_Job__c;
    if (path === "Covered_By_PO__r.Service_Job__c") return po(r.Covered_By_PO__c)?.Service_Job__c;
    return r[path];
  };
  w.sfQuery = async (soql) => {
    w.soql.push(soql);
    if (w.failQuery?.(soql)) throw Object.assign(new Error("Salesforce query failed (500)"), { sfStatus: 500 });
    const object = soql.match(/ FROM (\w+)/)[1];
    const where = soql.match(/ WHERE (.+?)(?: ORDER BY| LIMIT|$)/)[1];
    assert.match(where, /(^|AND )Client__c = '/, "every query carries the tenant: " + soql);
    const test1 = (r, c) => {
      const many = c.match(/^(\w+) IN \((.+)$/);
      if (many) return many[2].includes(`'${r[many[1]]}'`);
      const eq = c.match(/^([\w.]+) = '([^']*)'$/);
      if (eq) return value(object, r, eq[1]) === eq[2];
      assert.equal(c, "Service_Job__c != null");
      return r.Service_Job__c != null;
    };
    const or = where.match(/\((.+) OR (.+)\)/);
    const ands = (or ? where.replace(/ ?(AND )?\(.+\)/, "") : where.replace(/\)$/, "")).split(" AND ").filter(Boolean);
    let rows = w.sf[object].filter((r) => ands.every((c) => test1(r, c)) && (!or || test1(r, or[1]) || test1(r, or[2])));
    if (soql.includes("Sort_Order__c NULLS LAST")) rows = [...rows].sort((a, b) => (a.Sort_Order__c ?? 1e9) - (b.Sort_Order__c ?? 1e9));
    return rows.map((r) => shape(object, r));
  };
  w.sfSaveAll = async (nodes) => {
    w.saves.push(nodes);
    if (w.failSave) { const e = w.failSave; w.failSave = null; if (!e.landed) throw e; await apply(nodes); throw e; }
    return apply(nodes);
  };
  const apply = async (nodes) => {
    const next = structuredClone(w.sf); // all or nothing
    const ids = {};
    for (const n of nodes) {
      const f = Object.fromEntries(Object.entries(n.fields ?? {}).map(([k, v]) => [k, typeof v === "string" ? v.replace(/^@\{(\w+)\.id\}$/, (_, r) => ids[r]) : v]));
      const rows = next[n.sfObject];
      if (n.method === "POST") {
        if (f.Request_Id__c && rows.some((r) => r.Request_Id__c === f.Request_Id__c)) throw Object.assign(new Error("refused"), { sfStatus: 400, sfErrors: [{ ref: n.ref, code: "DUPLICATE_VALUE" }] });
        const k = String(++w.seq).padStart(3, "0");
        ids[n.ref] = `aNW000000000${k}AAA`;
        rows.push({ Id: ids[n.ref], ...(n.sfObject === "Sundial_PO__c" ? { Name: `PO-00${k}` } : {}), ...f });
      } else {
        const i = rows.findIndex((r) => r.Id === n.id);
        assert.ok(i >= 0, `${n.ref} exists`);
        if (n.method === "DELETE") rows.splice(i, 1);
        else Object.assign(rows[i], f);
      }
      if (n.sfObject === "Sundial_PO__c") next.Sundial_PO__c.find((r) => r.Id === (n.id ?? ids[n.ref])).SystemModstamp = `m${++w.stamp}`;
    }
    w.sf = next;
    return ids;
  };

  // --- Supabase
  const attempts = (w.tables.sundial_service_po_attempts = []);
  const holding = ["sending", "unknown", "sent", "adopted"];
  /** The attempts table behaves like the real one: filters, conditional updates and both unique rules. */
  const attemptsDone = (q) => {
    if (w.failAttempts?.(q)) return { data: null, error: { message: "down" } };
    const hit = (r) => q.filters.every(([op, a, b]) => (op === "in" ? b.includes(r[a]) : (r[a] ?? null) === b));
    const breaks = (r) => attempts.some((x) => x !== r && ((x.po_sf_id === r.po_sf_id && holding.includes(x.outcome) && holding.includes(r.outcome)) || (r.order_nbr && x.order_nbr === r.order_nbr)));
    const dup = { data: null, error: { message: "duplicate key", code: "23505" } };
    if (q.op === "insert") return breaks(q.payload) ? dup : (attempts.push({ ...q.payload }), { data: null, error: null });
    const rows = attempts.filter(hit);
    if (q.op === "update") for (const r of rows) { const was = { ...r }; Object.assign(r, q.payload); if (breaks(r)) { Object.assign(r, was); return dup; } }
    return { data: rows.map((r) => ({ ...r })).reverse(), error: null };
  };
  const from = (table) => {
    const q = { op: "select", filters: [], payload: null };
    const done = () => {
      if (table === "sundial_service_po_attempts") return attemptsDone(q);
      if (q.op !== "select") {
        w.db.push({ table, ...q });
        if (table === "sundial_service_activity") w.activity.push(q.payload);
        return w.failCache && table !== "sundial_service_activity" ? { data: null, error: { message: "down" } } : { data: null, error: null };
      }
      if (w.failLists) return { data: null, error: { message: "down" } };
      const rows = (w.tables[table] ?? []).filter((r) => q.filters.every(([op, a, b]) => (op === "eq" ? r[a] === b : op === "in" ? b.includes(r[a]) : a.split(",").some((c) => { const m = c.match(/^(\w+)\.ilike\."%(.*)%"$/); return String(r[m[1]] ?? "").toLowerCase().includes(m[2].toLowerCase()); }))));
      const sorted = q.order ? [...rows].sort((x, y) => (x[q.order[0]] < y[q.order[0]] ? -1 : 1) * (q.order[1] ? 1 : -1)) : rows;
      return { data: sorted.slice(0, q.limit ?? 1000), error: null };
    };
    const b = {
      select: () => b, eq: (a, v) => (q.filters.push(["eq", a, v]), b), in: (a, v) => (q.filters.push(["in", a, v]), b), is: (a, v) => (q.filters.push(["is", a, v]), b), or: (e) => (q.filters.push(["or", e]), b),
      order: (c, o) => ((q.order ??= [c, o.ascending]), b), limit: (n) => ((q.limit = n), b),
      insert: (p) => ((q.op = "insert"), (q.payload = p), b), update: (p) => ((q.op = "update"), (q.payload = p), b), delete: () => ((q.op = "delete"), b),
      then: (ok, no) => Promise.resolve().then(done).then(ok, no),
    };
    return b;
  };
  w.getSupabaseClient = async () => ({ from });
  w.locks = new Map();
  w.lock = async (key, work) => {
    if (w.lockBusy) throw new RecordLockTimeout(key, 6000);
    const prev = w.locks.get(key) ?? Promise.resolve();
    const run = prev.then(work, work);
    w.locks.set(key, run.catch(() => {}));
    return run;
  };
  const user = () => ({ id: "a0U000000000001AAA", firstName: "Zed", lastName: "Tester", accessLevel: w.level, dealer: w.level.startsWith("Sales") ? { id: "a2D000000000001AAA", active: true, isInternal: false } : null });
  // --- Acumatica: a small one that keeps the orders it is sent
  w.acu = { orders: [], puts: 0, gets: [], vendors: { "V-100": { VendorID: { value: "V-100" }, VendorName: { value: "Example Supply" }, Status: { value: "Active" }, SendOrdersbyEmail: { value: false }, PrintOrders: { value: false } } }, ...opts.acu };
  w.acumatica ??= createAcumatica({
    get: async (entity, query) => {
      w.acu.gets.push([entity, query.$filter]);
      if (w.acu.down) throw new Error("no network");
      const eq = (f) => query.$filter.match(new RegExp(`${f} eq '([^']*)'`))?.[1];
      if (entity === "Vendor") return { ok: true, status: 200, data: Object.values(w.acu.vendors).filter((v) => v.VendorID.value === eq("VendorID")) };
      const rows = w.acu.orders.filter((o) => w.acu.ignoresFilters || (["OrderNbr", "VendorRef", "VendorID"].every((f) => !eq(f) || o[f].value === eq(f))));
      return { ok: true, status: 200, data: structuredClone(rows) };
    },
    send: async (entity, body, { beforeSend }) => {
      if (w.acu.signInFails) throw new Error("sign-in");
      await beforeSend();
      w.acu.puts++;
      w.acu.lastBody = structuredClone(body);
      const land = () => {
        const n = w.acu.orders.length + 1;
        const total = body.Details.reduce((s, l) => s + Math.round(l.OrderQty.value * l.UnitCost.value * 100 + 1e-7), 0) / 100;
        const o = { ...structuredClone(body), id: `guid-${n}`, OrderNbr: { value: `T0000${n}` }, Status: { value: "Open" }, OrderTotal: { value: total }, Details: body.Details.map((l, i) => ({ ...structuredClone(l), id: `line-guid-${n}-${i}`, QtyOnReceipts: { value: 0 } })) };
        w.acu.change?.(o);
        w.acu.orders.push(o);
        return o;
      };
      if (w.acu.answer) return w.acu.answer(land);
      return { answered: true, ok: true, status: 200, data: structuredClone(land()), text: "" };
    },
  });
  w.invokeSelf = opts.invokeSelf ?? (async (e) => { w.invoked.push(e); });
  w.sleep = async (ms) => { w.slept.push(ms); w.clock += ms; };
  w.now = () => w.clock;
  const service = createService({ ...w, resolveIdentity: async () => { if (w.noAuth) throw Object.assign(new Error("x"), { code: "AUTH_NO_TOKEN" }); return { tenantId: w.tenant, tenantSlug: w.slug, user: user(), access: accessBlock(resolveScope(user(), w.tenant)) }; }, ...(opts.gate ? { gate: opts.gate } : {}) });
  const handler = service.handler;
  /** Deliver the background events AWS would. */
  w.deliver = async () => { const out = []; for (const e of w.invoked.splice(0)) out.push(await handler(e, { getRemainingTimeInMillis: () => 170_000 })); return out; };
  w.background = (e, ms = 170_000) => handler(e, { getRemainingTimeInMillis: () => ms });
  w.call = async (method, path, body, qs) => {
    const r = await handler({ httpMethod: method, path: `/prod${path}`, headers: { Authorization: "Bearer x" }, body: body === undefined ? null : JSON.stringify(body), queryStringParameters: qs ?? null });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  };
  w.create = (body = {}, job = JOB) => w.call("POST", `/service/jobs/${job}/pos`, { requestId: `req-${++w.seq}-0000`, ...body });
  return w;
}

const LINES = [{ itemCode: null, description: "Invented bracket", quantity: 3, unitCost: 19.995 }, { itemCode: null, description: "Invented wire", quantity: 1.5, unitCost: 10 }];

// --- the gate --------------------------------------------------------------------------

test("the gate is closed", () => {
  assert.deepEqual(SERVICE_PO_GATE, { enabled: false });
  assert.ok(Object.isFrozen(SERVICE_PO_GATE));
});

test("in the bundle, one file talks to Acumatica, and it can only read or send once", async () => {
  const out = await build({ entryPoints: [new URL("./index.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")], bundle: true, platform: "node", format: "esm", write: false, metafile: true, logLevel: "silent" });
  const files = Object.keys(out.metafile.inputs);
  assert.ok(files.some((f) => f.endsWith("lib/salesforce.js")), "the bundle was read");
  assert.deepEqual(files.filter((f) => /acumatica/i.test(f)).sort(), ["lambdas/sundial-service-po/acumatica.js", "lib/acumatica.js"]);
  const importers = Object.entries(out.metafile.inputs).filter(([, v]) => v.imports.some((i) => i.path.endsWith("lib/acumatica.js"))).map(([f]) => f);
  assert.deepEqual(importers, ["lambdas/sundial-service-po/acumatica.js"]);
  assert.doesNotMatch(out.outputFiles[0].text, /function putAcumaticaEntity/, "the call that repeats a PUT is not here");
});

test("the four Acumatica routes: refused in order, with no Salesforce, Supabase or network call", async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const CASES = [[{ noAuth: true }, 401, "AUTH_NO_TOKEN"], [{ level: "Manager" }, 403, "MODULE_FORBIDDEN"], [{ tenant: T2, slug: "conops-demo" }, 403, "INTEGRATION_NOT_ENABLED"], [{}, 409, "SERVICE_PO_GATE_CLOSED"]];
  for (const action of ["push", "refresh", "resolve", "credits"]) {
    for (const [opts, status, code] of CASES) {
      const w = world(opts);
      globalThis.fetch = async () => { w.fetches++; throw new Error("no network"); };
      w.getSupabaseClient = null;
      const r = await w.call("POST", `/service/pos/aNW000000000001AAA/${action}`, {});
      assert.deepEqual([r.status, r.body.code], [status, code], action);
      assert.deepEqual([w.soql.length, w.saves.length, w.db.length, w.fetches], [0, 0, 0, 0], action);
    }
  }
  const w = world();
  assert.equal((await w.call("POST", "/service/pos/x/push", {})).body.message, "Sending purchase orders is not turned on yet.");
});

test("credits are not built, even with the gate open", async () => {
  const w = world({ gate: { enabled: true } });
  assert.equal((await w.call("POST", "/service/pos/x/credits", {})).body.code, "NOT_BUILT");
  assert.equal(w.soql.length + w.saves.length, 0);
});

// --- access ------------------------------------------------------------------------------

test("every route, reads included, is Admin / Executive", async () => {
  const id = "aNW000000000001AAA";
  const all = [["GET", `/service/jobs/${JOB}/pos`], ["POST", `/service/jobs/${JOB}/pos`, {}], ["GET", `/service/pos/${id}`], ["PATCH", `/service/pos/${id}`, {}], ["POST", `/service/pos/${id}/cancel`, {}], ["GET", "/service/po-vendors"], ["GET", "/service/po-items"]];
  for (const level of ["Manager", "Technician", "Sales Rep", "Sales Dealer"]) {
    const w = world({ level });
    for (const [m, p, b] of all) assert.deepEqual([(await w.call(m, p, b)).status, w.soql.length], [403, 0], `${level} ${m} ${p}`);
  }
  assert.equal((await world({ level: "Executive" }).call("GET", `/service/jobs/${JOB}/pos`)).status, 200);
});

test("another tenant's work order, PO and vendor do not exist", async () => {
  const w = world();
  const { po } = (await w.create({ vendorId: "V-100" })).body;
  assert.equal((await w.create({}, JOB_OTHER)).status, 404);
  Object.assign(w, { tenant: T2, slug: "conops-demo" });
  const before = JSON.stringify(w.sf);
  // The handler closes over w's functions, and reads tenant and slug per call.
  for (const [m, p, b] of [["GET", `/service/jobs/${JOB}/pos`], ["GET", `/service/pos/${po.id}`], ["PATCH", `/service/pos/${po.id}`, { baseModstamp: po.modstamp, notes: "x" }], ["POST", `/service/pos/${po.id}/cancel`, { baseModstamp: po.modstamp }]]) {
    const r = await w.call(m, p, b);
    assert.deepEqual([r.status, r.body.code], [404, "RECORD_NOT_FOUND"], `${m} ${p}`);
  }
  assert.equal((await w.create({ vendorId: "V-100" }, JOB_OTHER)).body.code, "VENDOR_UNKNOWN");
  assert.equal(JSON.stringify(w.sf), before);
  assert.equal((await w.create({ vendorId: "DM-1" }, JOB_OTHER)).status, 201, "the demo may draft");
});

test("the same requestId in two tenants is two POs", async () => {
  const w = world();
  assert.equal((await w.create({ requestId: "same-request-1" })).status, 201);
  Object.assign(w, { tenant: T2, slug: "conops-demo" });
  assert.equal((await w.create({ requestId: "same-request-1" }, JOB_OTHER)).status, 201);
});

test("coverableLines.materialCost needs service.costing.read, not just service.po.write", async () => {
  const w = world();
  const r = await w.call("GET", `/service/jobs/${JOB}/pos`);
  assert.deepEqual(r.body.coverableLines.map((l) => l.id), [line(1), line(2)], "no removed line, no billed time, no other estimate");
  assert.deepEqual(r.body.coverableLines[0], { id: line(1), description: "Part 1", kind: "Material", quantity: 2, materialCost: 21, coveredBy: null });
  // Today both actions name the same levels. If Managers may write POs one day, this must hold.
  const m = world({ level: "Manager", can: (action) => action === "service.po.write" });
  const { po } = (await m.create({ lines: LINES })).body;
  assert.equal(po.total, 74.99, "whoever writes the PO sees its amounts");
  const seen = (await m.call("GET", `/service/jobs/${JOB}/pos`)).body.coverableLines;
  assert.equal(seen.length, 2);
  assert.ok(seen.every((l) => !("materialCost" in l)));
});

// --- create ------------------------------------------------------------------------------

test("a draft saves with nothing but a requestId, and with the items table empty", async () => {
  const w = world();
  const r = await w.create();
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.po.status, r.body.po.pushStatus, r.body.po.total, r.body.po.countsAsCost, r.body.po.missingToSend], ["Draft", "Not Sent", 0, false, ["vendor", "lines"]]);
  const two = await w.create({ lines: LINES });
  assert.equal(two.status, 201);
  assert.deepEqual(two.body.po.missingToSend, ["vendor", "itemCode"]);
  assert.equal((await w.create({ lines: [{ ...LINES[0], itemCode: "NOPE" }] })).body.code, "ITEM_CODE_UNKNOWN");
});

test("create: server vendor name, server total, one save for everything", async () => {
  const w = world();
  w.tables.sundial_service_po_items.push({ tenant: "harmon", item_code: "ITEM-A", label: "A", is_active: true, sort_order: 1 });
  const r = await w.create({ vendorId: "V-100", vendorName: "Typed by hand", total: 1, status: "Synced", poDate: "2026-12-28", notes: " n ", lines: [{ ...LINES[0], itemCode: "ITEM-A" }, LINES[1]], coversLineIds: [line(1), line(1)] });
  assert.equal(r.status, 201);
  const { po } = r.body;
  assert.equal(po.vendorName, "Example Supply");
  assert.equal(po.total, 74.99, "59.985 rounds to 59.99, plus 15.00");
  assert.equal(po.lines.reduce((s, l) => s + Math.round(l.lineTotal * 100), 0), 7499, "the total is the sum of the line totals");
  assert.deepEqual([po.jobId, po.status, po.poDate, po.notes, po.createdBy], [JOB, "Draft", "2026-12-28", "n", "Zed Tester"]);
  assert.deepEqual(po.covers, [{ id: line(1), description: "Part 1" }]);
  assert.deepEqual(Object.keys(po).sort(), ["acumatica", "countsAsCost", "covers", "createdBy", "credits", "id", "jobId", "lines", "missingToSend", "modstamp", "net", "notes", "number", "poDate", "pushError", "pushStatus", "pushedAt", "status", "total", "vendorId", "vendorName"]);
  assert.equal(w.saves.length, 1);
  assert.deepEqual(w.saves[0].map((n) => n.ref), ["po", "line0", "line1", "cover0"]);
  assert.ok(w.saves[0].slice(0, 3).every((n) => n.fields.Client__c === T1), "the PO and its lines carry the tenant");
});

test("a double click makes one PO, one after the other or at once", async () => {
  const w = world();
  const body = { requestId: "click-000001", lines: LINES };
  const both = await Promise.all([w.create(body), w.create(body)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 201]);
  const again = await w.create(body);
  assert.deepEqual([again.status, again.body.replayed, again.body.po.id], [200, true, both[0].body.po.id]);
  assert.equal(w.sf.Sundial_PO__c.length, 1);
  assert.equal(w.activity.length, 1);
  assert.equal((await w.create(body, JOB2)).body.code, "REQUEST_ID_REUSED");
});

test("a lost answer: the PO that landed is returned, and one that did not is safe to retry", async () => {
  const w = world();
  w.failSave = Object.assign(new Error("t"), { code: "UPSTREAM_TIMEOUT", landed: true });
  const r = await w.create({ requestId: "lost-000001", coversLineIds: [line(1)] });
  assert.equal(r.status, 201);
  w.failSave = Object.assign(new Error("t"), { code: "UPSTREAM_TIMEOUT" });
  const lost = await w.create({ requestId: "lost-000002" });
  assert.deepEqual([lost.status, lost.body.code], [502, "SAVE_UNKNOWN"]);
  assert.equal((await w.create({ requestId: "lost-000002" })).status, 201);
  assert.equal(w.sf.Sundial_PO__c.length, 2);
});

test("a unique-field refusal is a replay, whatever the lock did", async () => {
  const w = world();
  const body = { requestId: "dup-0000001" };
  const first = await w.create(body);
  const q = w.sfQuery;
  let hide = 1;
  const h = createHandler({ ...w, sfQuery: async (s) => (s.includes("Request_Id__c") && hide-- > 0 ? [] : q(s)), resolveIdentity: async () => ({ tenantId: T1, tenantSlug: "harmon", user: { id: "u", accessLevel: "Admin" }, access: accessBlock(resolveScope({ id: "u", accessLevel: "Admin" }, T1)) }) });
  const r = await h({ httpMethod: "POST", path: `/service/jobs/${JOB}/pos`, headers: {}, body: JSON.stringify(body) });
  assert.equal(r.statusCode, 200);
  assert.equal(JSON.parse(r.body).po.id, first.body.po.id);
});

test("create refusals write nothing", async () => {
  const w = world();
  const bad = [
    [{ requestId: null }, "REQUEST_ID_REQUIRED"], [{ requestId: "a'b" }, "REQUEST_ID_REQUIRED"],
    [{ vendorId: "V-404" }, "VENDOR_UNKNOWN"], [{ vendorId: "V-900" }, "VENDOR_UNKNOWN"], [{ vendorId: "DM-1" }, "VENDOR_UNKNOWN"], [{ vendorId: 7 }, "VENDOR_UNKNOWN"],
    [{ poDate: "2026-02-30" }, "PO_DATE_INVALID"], [{ notes: 5 }, "NOTES_INVALID"], [{ lines: "x" }, "LINE_INVALID"],
    [{ lines: [{ quantity: 0, unitCost: 1 }] }, "LINE_INVALID"], [{ lines: [{ quantity: 1, unitCost: -1 }] }, "LINE_INVALID"], [{ lines: [{ quantity: 1 }] }, "LINE_INVALID"], [{ lines: [{ quantity: "abc", unitCost: 1 }] }, "LINE_INVALID"],
    [{ lines: [{ id: "x", quantity: 1, unitCost: 1 }] }, "LINE_INVALID"], [{ lines: [{ quantity: 1, unitCost: 1, description: "d".repeat(256) }] }, "LINE_INVALID"],
    [{ lines: Array(51).fill({ quantity: 1, unitCost: 1 }) }, "LINE_INVALID"],
    ...[line(3), line(4), line(5), "a1L000000000404AAA"].map((id) => [{ coversLineIds: [id] }, "COVER_LINE_INVALID"]),
  ];
  for (const [body, code] of bad) {
    const r = await w.create(body);
    assert.deepEqual([r.status, r.body.code], [400, code], JSON.stringify(body).slice(0, 80));
  }
  assert.deepEqual([w.saves.length, w.db.length], [0, 0]);
  assert.equal((await w.create({ lines: Array(50).fill({ quantity: "1", unitCost: "0" }) })).status, 201, "50 lines, a free one, numbers as text");
});

test("one line, one PO: the second is refused by name, even when both save at once", async () => {
  const w = world();
  const both = await Promise.all([w.create({ coversLineIds: [line(1)] }), w.create({ coversLineIds: [line(1), line(2)] })]);
  const won = both.find((r) => r.status === 201).body.po;
  const lost = both.find((r) => r.status !== 201);
  assert.deepEqual([lost.status, lost.body.code, lost.body.po, lost.body.lineId], [409, "LINE_COVERED", { id: won.id, number: won.number }, line(1)]);
  assert.equal(w.sf.Sundial_PO__c.length, 1);
  await w.call("POST", `/service/pos/${won.id}/cancel`, { baseModstamp: won.modstamp });
  assert.equal((await w.create({ coversLineIds: [line(1)] })).status, 201, "canceling lets go of the line");
});

test("Salesforce refuses: 502, nothing saved, nothing logged, and no cost in the server log", async (t) => {
  const w = world();
  const logged = [];
  t.mock.method(console, "error", (...a) => logged.push(a.join(" ")));
  w.failSave = Object.assign(new Error("refused"), { sfStatus: 400, sfErrors: [{ ref: "line0", code: "FIELD_CUSTOM_VALIDATION_EXCEPTION" }], sfBody: "19.995" });
  const r = await w.create({ lines: LINES, coversLineIds: [line(1)] });
  assert.deepEqual([r.status, r.body.code], [502, "SALESFORCE_ERROR"]);
  assert.deepEqual([w.sf.Sundial_PO__c.length, w.db.length], [0, 0]);
  assert.match(logged.join(), /FIELD_CUSTOM_VALIDATION_EXCEPTION/);
  assert.doesNotMatch(logged.join(), /19\.99/);
});

test("the lock is busy: 409, nothing read or written past it", async () => {
  const w = world({ lockBusy: true });
  assert.deepEqual([(await w.create()).body.code, w.saves.length], ["RECORD_LOCKED", 0]);
});

// --- edit ----------------------------------------------------------------------------------

test("PATCH: a missing key is left alone; lines and covers replace the whole set", async () => {
  const w = world();
  const { po } = (await w.create({ vendorId: "V-100", notes: "keep", lines: LINES, coversLineIds: [line(1)] })).body;
  const [a, b] = po.lines;
  const r = await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: po.modstamp, lines: [{ ...b, quantity: 2 }, { description: "New", quantity: 1, unitCost: 5 }], coversLineIds: [line(2)] });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.po.vendorId, r.body.po.notes, r.body.po.total], ["V-100", "keep", 25]);
  assert.deepEqual(r.body.po.lines.map((l) => l.description), ["Invented wire", "New"]);
  assert.equal(r.body.po.lines[0].id, b.id, "an edited line keeps its record");
  assert.deepEqual(r.body.po.covers.map((c) => c.id), [line(2)]);
  assert.notEqual(r.body.po.modstamp, po.modstamp);
  assert.deepEqual(w.saves[1].map((n) => [n.method, n.sfObject]), [["PATCH", "Sundial_PO__c"], ["DELETE", "Sundial_PO_Line__c"], ["PATCH", "Sundial_PO_Line__c"], ["POST", "Sundial_PO_Line__c"], ["PATCH", "Sundial_Service_Line__c"], ["PATCH", "Sundial_Service_Line__c"]]);
  const gone = w.db.find((x) => x.op === "delete");
  assert.deepEqual([gone.table, gone.filters], [CACHE.poLine, [["in", "sf_id", [a.id]], ["eq", "client_sf_id", T1]]], "the deleted line leaves the cache");
  const clear = await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: r.body.po.modstamp, vendorId: null, lines: [], coversLineIds: [] });
  assert.deepEqual([clear.body.po.vendorId, clear.body.po.vendorName, clear.body.po.lines, clear.body.po.covers, clear.body.po.total], [null, null, [], [], 0]);
});

test("two editors: the later save is refused and gets the current PO", async () => {
  const w = world();
  const { po } = (await w.create({ notes: "first" })).body;
  assert.equal((await w.call("PATCH", `/service/pos/${po.id}`, { notes: "x" })).body.code, "BASE_MODSTAMP_REQUIRED");
  assert.equal((await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: po.modstamp, lines: LINES })).status, 200);
  for (const [m, p] of [["PATCH", ""], ["POST", "/cancel"]]) {
    const late = await w.call(m, `/service/pos/${po.id}${p}`, { baseModstamp: po.modstamp, notes: "mine" });
    assert.deepEqual([late.status, late.body.code, late.body.po.lines.length, late.body.po.notes], [409, "PO_CHANGED", 2, "first"]);
  }
  assert.equal(w.saves.length, 2);
});

test("saving what is already there writes nothing", async () => {
  const w = world();
  const { po } = (await w.create({ vendorId: "V-100", poDate: "2026-12-28", notes: "n", lines: LINES, coversLineIds: [line(1)] })).body;
  const logged = w.activity.length;
  const r = await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: po.modstamp, vendorId: po.vendorId, poDate: po.poDate, notes: po.notes, lines: po.lines, coversLineIds: po.covers.map((c) => c.id) });
  assert.deepEqual([r.status, r.body.po.modstamp, w.saves.length, w.activity.length], [200, po.modstamp, 1, logged]);
});

test("an unchanged vendor, item code or covered line is not checked again", async () => {
  const w = world();
  w.tables.sundial_service_po_items.push({ tenant: "harmon", item_code: "ITEM-A", is_active: true, sort_order: 1 });
  const { po } = (await w.create({ vendorId: "V-100", lines: [{ ...LINES[0], itemCode: "ITEM-A" }], coversLineIds: [line(1)] })).body;
  w.tables.sundial_acumatica_vendors[0].is_active = false;
  w.tables.sundial_service_po_items[0].is_active = false;
  w.sf.Sundial_Service_Line__c[0].Stage__c = "Removed";
  const r = await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: po.modstamp, vendorId: "V-100", lines: [{ ...po.lines[0], quantity: 9 }], coversLineIds: [line(1)] });
  assert.equal(r.status, 200);
  const stray = await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: r.body.po.modstamp, lines: [{ id: "aNW000000000777AAA", quantity: 1, unitCost: 1 }] });
  assert.equal(stray.body.code, "LINE_INVALID");
});

test("only a draft can be changed or canceled", async () => {
  for (const patch of [{ Status__c: "Pending Sync" }, { Status__c: "Synced" }, { Status__c: "Paid" }, { Push_Status__c: "Needs Check" }, { Push_Status__c: "Sending" }, { Acumatica_PO_Id__c: "TEST-1" }]) {
    const w = world();
    const { po } = (await w.create()).body;
    Object.assign(w.sf.Sundial_PO__c[0], patch);
    for (const [m, p] of [["PATCH", ""], ["POST", "/cancel"]]) assert.equal((await w.call(m, `/service/pos/${po.id}${p}`, { baseModstamp: po.modstamp, notes: "x" })).body.code, "PO_NOT_DRAFT", JSON.stringify(patch));
    assert.equal(w.saves.length, 1);
    assert.deepEqual((await w.call("GET", `/service/pos/${po.id}`)).body.po.missingToSend, []);
  }
});

// --- cancel, log, lists --------------------------------------------------------------------

test("cancel frees the lines, keeps the reason in the notes, and twice is a 200", async () => {
  const w = world();
  const { po } = (await w.create({ notes: "n", lines: LINES, coversLineIds: [line(1), line(2)] })).body;
  const r = await w.call("POST", `/service/pos/${po.id}/cancel`, { baseModstamp: po.modstamp, reason: "wrong part, was $12.34" });
  assert.deepEqual([r.status, r.body.po.status, r.body.po.covers, r.body.po.countsAsCost, r.body.po.notes], [200, "Cancelled", [], false, "n\nCanceled: wrong part, was $12.34"]);
  assert.ok(w.sf.Sundial_Service_Line__c.every((l) => l.Covered_By_PO__c === null));
  assert.equal((await w.call("POST", `/service/pos/${po.id}/cancel`, { baseModstamp: "old" })).status, 200);
  assert.equal((await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: r.body.po.modstamp, notes: "x" })).body.code, "PO_NOT_DRAFT");
  assert.equal(w.saves.length, 2);
  assert.deepEqual(w.activity.map((a) => a.event), ["po_created", "po_canceled"]);
  assert.deepEqual(w.activity[1].details.uncovered.map((c) => c.id), [line(1), line(2)]);
});

test("the activity log says who, which PO, which vendor and what changed, and never an amount", async () => {
  const w = world();
  const { po } = (await w.create({ vendorId: "V-100", lines: [{ description: "Bracket 77.77", quantity: 3, unitCost: 77.77 }], coversLineIds: [line(1)] })).body;
  const r = await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: po.modstamp, vendorId: "V-200", notes: "cost 88.88", lines: [{ ...po.lines[0], unitCost: 66.66 }], coversLineIds: [line(2)] });
  await w.call("POST", `/service/pos/${po.id}/cancel`, { baseModstamp: r.body.po.modstamp, reason: "was 99.99" });
  assert.deepEqual(w.activity.map((a) => [a.event, a.record_type, a.record_sf_id, a.job_sf_id, a.estimate_sf_id, a.actor_name, a.client_sf_id]), ["po_created", "po_updated", "po_canceled"].map((e) => [e, "po", po.id, JOB, EST, "Zed Tester", T1]));
  assert.deepEqual(w.activity[1].details, { poNumber: po.number, vendor: "Sample Metals", changed: ["vendor", "notes", "lines", "covers"], covered: [{ id: line(2), description: "Part 2" }], uncovered: [{ id: line(1), description: "Part 1" }] });
  assert.doesNotMatch(JSON.stringify(w.activity.map((a) => a.details)), /77|88\.|66\.|99\.|233|total|cost|amount/i);
});

test("a cache or log failure never fails a save; a failed read back says it saved", async (t) => {
  t.mock.method(console, "error", () => {});
  const w = world({ failCache: true });
  const { po } = (await w.create({ coversLineIds: [line(1)], lines: LINES })).body;
  const r = await w.call("PATCH", `/service/pos/${po.id}`, { baseModstamp: po.modstamp, lines: [] });
  assert.equal(r.status, 200);
  const poLine = w.db.filter((x) => x.table === CACHE.poLine);
  assert.deepEqual(poLine.map((x) => x.op), ["delete", "update"], "a failed cache delete falls back to the stale flag");
  assert.ok(w.db.filter((x) => x.table !== "sundial_service_activity").every((x) => x.filters.some(([, c, v]) => c === "client_sf_id" && v === T1)));
  const w2 = world();
  w2.failQuery = (s) => w2.saves.length > 0 && s.includes("FROM Sundial_PO_Line__c");
  assert.equal((await w2.create()).body.code, "SAVED_RELOAD");
  assert.equal(w2.activity.length, 1);
});

test("the work order's list: newest facts, who covers what, a canceled PO holds nothing", async () => {
  const w = world();
  const { po } = (await w.create({ lines: LINES, coversLineIds: [line(1)] })).body;
  const r = (await w.call("GET", `/service/jobs/${JOB}/pos`)).body;
  assert.deepEqual([r.jobId, r.jobNumber, r.pos], [JOB, "SVC-90001", [po]]);
  assert.deepEqual(r.coverableLines.map((l) => l.coveredBy), [{ id: po.id, number: po.number }, null]);
  w.sf.Sundial_PO__c[0].Status__c = "Cancelled"; // canceled somewhere else, its lines not freed
  assert.equal((await w.call("GET", `/service/jobs/${JOB}/pos`)).body.coverableLines[0].coveredBy, null);
  assert.equal((await w.create({ coversLineIds: [line(1)] })).status, 201);
  w.sf.Sundial_Service_Job__c[1].Estimate__c = null;
  assert.deepEqual((await w.call("GET", `/service/jobs/${JOB2}/pos`)).body.coverableLines, [], "a work order with no estimate");
  assert.equal((await w.create({ lines: LINES }, JOB2)).status, 201);
});

test("the pickers: this tenant's active rows only; items never show a subaccount", async () => {
  const w = world();
  const v = await w.call("GET", "/service/po-vendors");
  assert.deepEqual(v.body, { vendors: [{ vendorId: "V-100", name: "Example Supply", vendorClass: "PARTS" }, { vendorId: "V-200", name: "Sample Metals", vendorClass: null }], syncedAt: "2026-12-02T12:00:00Z" });
  assert.deepEqual((await w.call("GET", "/service/po-vendors", undefined, { q: 'metal"%),x' })).body.vendors, [], "punctuation cannot break out of the search");
  assert.deepEqual((await w.call("GET", "/service/po-vendors", undefined, { q: "METAL", limit: "1" })).body.vendors.map((x) => x.vendorId), ["V-200"]);
  assert.deepEqual((await w.call("GET", "/service/po-items")).body, { items: [] });
  w.tables.sundial_service_po_items.push({ tenant: "harmon", item_code: "A", label: "Ay", uom: "EA", account: "X", subaccount: "S", tax_category: "T", is_active: true, sort_order: 1 }, { tenant: "harmon", item_code: "B", label: "Bee", is_active: true, sort_order: 2 }, { tenant: "harmon", item_code: "C", is_active: false, sort_order: 0 }, { tenant: "conops-demo", item_code: "DM-A", is_active: true, sort_order: 0 });
  assert.deepEqual((await w.call("GET", "/service/po-items")).body, { items: [{ itemCode: "A", label: "Ay", uom: "EA", readyToSend: true }, { itemCode: "B", label: "Bee", uom: null, readyToSend: false }] });
});

test("money: to the cent, halves up, no floating point", () => {
  assert.equal(lineCents(1, 1.005), 101);
  assert.equal(lineCents(3, 0.335), 101);
  assert.equal(lineCents(0.1, 0.2), 2);
  assert.equal(lineCents(999999, 999999), 99999800000100);
  assert.equal(totalOf([{ quantity: 1, unitCost: 0.1 }, { quantity: 1, unitCost: 0.2 }]), 0.3);
});

test("routes: with and without the stage prefix, wrong method, unknown path", () => {
  assert.deepEqual(matchRoute("GET", "/prod/service/pos/X"), { name: "read", id: "X" });
  assert.deepEqual(matchRoute("GET", "/service/po-items"), { name: "items", id: null });
  assert.equal(matchRoute("DELETE", "/service/pos/X").name, "method_not_allowed");
  assert.equal(matchRoute("GET", "/service/jobs/X/activity"), null);
});

// --- sending (Phase 3) ----------------------------------------------------------------------
// Every code below is invented: this repo is public.

const OPEN_GATE = { gate: { enabled: true } };
const ITEM = { tenant: "harmon", item_code: "ITEM-A", label: "A", is_active: true, sort_order: 1, account: "ACCT-1", subaccount: "SUB-1", tax_category: "TAXCAT-1", uom: "UNIT" };
const READY = { vendorId: "V-100", poDate: "2027-01-04", lines: [{ itemCode: "ITEM-A", description: "Invented bracket", quantity: 3, unitCost: 19.995 }, { itemCode: "ITEM-A", description: "Invented wire", quantity: 1.5, unitCost: 10 }], coversLineIds: [line(1)] };

/** A world with the gate open and one complete draft. */
async function ready(opts = {}, body = {}) {
  const w = world({ ...OPEN_GATE, ...opts });
  w.tables.sundial_service_po_items.push({ ...ITEM });
  Object.assign(w.sf.Sundial_Service_Job__c[0], { Sundial_Customer__r: { Name: "Pat Example", First_Name__c: "Pat", Last_Name__c: "Example" } });
  w.draft = (await w.create({ ...READY, ...body })).body.po;
  w.push = (po = w.draft) => w.call("POST", `/service/pos/${po.id}/push`, { baseModstamp: po.modstamp });
  w.get = async () => (await w.call("GET", `/service/pos/${w.draft.id}`)).body.po;
  w.row = () => w.sf.Sundial_PO__c[0];
  w.attempts = () => w.tables.sundial_service_po_attempts;
  w.states = () => [w.row().Status__c, w.row().Push_Status__c, w.attempts().at(-1)?.outcome];
  w.settle = (b) => w.call("POST", `/service/pos/${w.draft.id}/resolve`, b);
  return w;
}
const lost = () => ({ answered: false, ok: false, status: null, data: null, text: "", reason: "timeout" });
const says = (status, data = null) => async () => ({ answered: true, ok: status < 300, status, data, text: "" });
/** Sent, no answer, nothing found on the first look: Needs Check. */
async function needsCheck(answer = async () => lost(), opts = {}) {
  const w = await ready(opts);
  w.acu.answer = answer;
  await w.push();
  await w.deliver();
  assert.deepEqual(w.states(), ["Pending Sync", "Needs Check", "unknown"]);
  delete w.acu.answer;
  return w;
}
const quiet = (t) => t.mock.method(console, "error", () => {});

test("a send: 202 at once, one PUT in the background, the number saved, everything verified", async () => {
  const w = await ready();
  const r = await w.push();
  assert.deepEqual([r.status, r.body.po.status, r.body.po.pushStatus, r.body.po.countsAsCost, w.acu.puts], [202, "Pending Sync", "Sending", false, 0]);
  assert.deepEqual(w.invoked, [{ task: SEND_TASK, tenantId: T1, tenantSlug: "harmon", attemptId: w.attempts()[0].id }]);
  assert.equal(w.attempts()[0].put_started_at, null);
  const [out] = await w.deliver();
  assert.deepEqual([out.result, out.checked, out.differences, w.acu.puts], ["sent", true, [], 1]);
  const v = (value) => ({ value });
  const coding = { UOM: v("UNIT"), Account: v("ACCT-1"), Subaccount: v("SUB-1"), TaxCategory: v("TAXCAT-1"), Project: v("X") };
  assert.deepEqual(w.acu.lastBody, {
    Type: v("Normal"), VendorID: v("V-100"), VendorRef: v(w.draft.number), Description: v("SVC-90001 - Example"), Date: v("2027-01-04"), Hold: v(false),
    Details: [{ InventoryID: v("ITEM-A"), LineDescription: v("Invented bracket"), OrderQty: v(3), UnitCost: v(19.995), ...coding }, { InventoryID: v("ITEM-A"), LineDescription: v("Invented wire"), OrderQty: v(1.5), UnitCost: v(10), ...coding }],
  });
  const po = await w.get();
  assert.deepEqual([po.status, po.pushStatus, po.pushError, po.countsAsCost, po.total, po.acumatica.orderNumber, po.acumatica.status], ["Synced", "Sent", null, true, 74.99, "T00001", "Open"]);
  assert.deepEqual(w.sf.Sundial_PO_Line__c.map((l) => l.Acumatica_Line_Guid__c), ["line-guid-1-0", "line-guid-1-1"]);
  assert.deepEqual([w.attempts()[0].outcome, w.attempts()[0].order_nbr, w.attempts()[0].amount], ["sent", "T00001", 74.99]);
  assert.deepEqual(w.activity.map((a) => a.event), ["po_created", "po_sent"]);
  assert.deepEqual(w.activity[1].details, { poNumber: w.draft.number, vendor: "Example Supply", orderNumber: "T00001" });
  assert.equal(w.activity[1].actor_name, "Zed Tester");
});

test("the closed gate stops the background run too: Draft again, no Acumatica call", async () => {
  const w = await ready();
  await w.push();
  const [event] = w.invoked;
  const closed = createHandler({ ...w, gate: { enabled: false } });
  assert.deepEqual(await closed(event), { result: "draft" });
  assert.deepEqual([w.acu.puts, w.acu.gets.length, w.states()], [0, 0, ["Draft", "Failed", "rejected"]]);
  // A demo tenant's event never reaches Acumatica even with the gate open.
  await w.push(await w.get());
  await w.background({ ...w.invoked.at(-1), tenantSlug: "conops-demo" });
  assert.deepEqual([w.acu.puts, w.acu.gets.length, w.row().Status__c], [0, 0, "Draft"]);
});

test("a web request can never pose as the background event", async () => {
  const w = await ready();
  await w.push();
  const r = await w.background({ ...w.invoked[0], httpMethod: "POST", path: "/nowhere" });
  assert.deepEqual([r.statusCode, w.acu.puts], [404, 0]);
  assert.equal((await w.background({ task: SEND_TASK, tenantId: T2, tenantSlug: "harmon", attemptId: w.invoked[0].attemptId })).result, "no_attempt", "another tenant's attempt");
});

test("a double click, and AWS delivering the event twice: one PUT", async () => {
  const w = await ready();
  const both = await Promise.all([w.push(), w.push()]);
  assert.deepEqual(both.map((r) => r.status).sort(), [202, 409]);
  assert.equal(w.attempts().length, 1);
  const [event] = w.invoked.splice(0);
  const runs = await Promise.all([w.background(event), w.background(event)]);
  assert.deepEqual([runs.map((r) => r.result).sort(), w.acu.puts], [["not_ours", "sent"], 1]);
  assert.equal((await w.background(event)).result, "not_ours", "and once more, later");
  assert.deepEqual([w.acu.puts, w.states()], [1, ["Synced", "Sent", "sent"]]);
});

test("from the first attempt until it settles: no edit, no cancel, no change to the covered lines, no second send", async () => {
  const tries = async (w, code) => {
    const base = { baseModstamp: w.row().SystemModstamp };
    const before = JSON.stringify([w.sf.Sundial_PO__c, w.sf.Sundial_PO_Line__c, w.sf.Sundial_Service_Line__c]);
    const id = w.draft.id;
    for (const [what, m, p, b] of [["edit", "PATCH", "", { notes: "x" }], ["lines", "PATCH", "", { lines: [] }], ["add a covered line", "PATCH", "", { coversLineIds: [line(1), line(2)] }], ["free a covered line", "PATCH", "", { coversLineIds: [] }], ["cancel", "POST", "/cancel", {}], ["send", "POST", "/push", {}]]) {
      const r = await w.call(m, `/service/pos/${id}${p}`, { ...base, ...b });
      assert.deepEqual([r.status, r.body.code], [409, code], what);
    }
    assert.equal((await w.create({ coversLineIds: [line(1)] })).body.code, "LINE_COVERED", "another PO cannot take its line");
    assert.equal(JSON.stringify([w.sf.Sundial_PO__c, w.sf.Sundial_PO_Line__c, w.sf.Sundial_Service_Line__c]), before);
  };
  const sending = await ready();
  await sending.push();
  await tries(sending, "PO_NOT_DRAFT");
  await tries(await needsCheck(), "PO_NOT_DRAFT");
  // The PO's own status fell behind: the attempts table still says no.
  for (const outcome of ["sending", "unknown", "sent", "adopted"]) {
    const w = await ready();
    w.attempts().push({ id: "a1", client_sf_id: T1, po_sf_id: w.draft.id, outcome });
    await tries(w, "PO_SENDING");
  }
  // Settled as not sent: it is a draft again in every way.
  for (const outcome of ["rejected", "not_found"]) {
    const w = await ready();
    w.attempts().push({ id: "a1", client_sf_id: T1, po_sf_id: w.draft.id, outcome });
    const r = await w.call("PATCH", `/service/pos/${w.draft.id}`, { baseModstamp: w.draft.modstamp, notes: "x", coversLineIds: [line(2)] });
    assert.equal(r.status, 200);
    assert.equal((await w.push(r.body.po)).status, 202);
  }
});

test("the attempts table cannot be read: an edit is refused, not waved through", async (t) => {
  quiet(t);
  const w = await ready();
  w.failAttempts = () => true;
  assert.equal((await w.call("PATCH", `/service/pos/${w.draft.id}`, { baseModstamp: w.draft.modstamp, notes: "x" })).status, 500);
  assert.equal((await w.call("GET", `/service/pos/${w.draft.id}`)).status, 200, "looking at it still works");
  assert.equal(w.row().Notes__c, null);
});

test("every failure before put_started_at is stamped returns the PO to Draft, and it may be sent again", async (t) => {
  quiet(t);
  const vendor = (patch) => (w) => Object.assign(w.acu.vendors["V-100"], patch);
  const CASES = [
    ["Salesforce refuses the start", (w) => { w.failSave = Object.assign(new Error("x"), { sfStatus: 500 }); }, "SEND_NOT_STARTED"],
    ["Salesforce saves the start but its answer is lost", (w) => { w.failSave = Object.assign(new Error("x"), { code: "UPSTREAM_TIMEOUT", landed: true }); }, "SEND_NOT_STARTED"],
    ["the background call fails", (w) => { w.invokeFails = true; }, "SEND_NOT_STARTED"],
    ["it waited too long in the queue", (w) => { w.late = 3 * 60_000; }],
    ["Acumatica is down for the vendor check", (w) => { w.acu.down = true; }],
    ["the vendor is gone", (w) => { delete w.acu.vendors["V-100"]; }],
    ["the vendor is inactive", vendor({ Status: { value: "Inactive" } })],
    ["the vendor gets orders by email", vendor({ SendOrdersbyEmail: { value: true } })],
    ["Acumatica does not say whether it emails them", vendor({ SendOrdersbyEmail: undefined })],
    ["sign-in fails", (w) => { w.acu.signInFails = true; }],
    ["the stamp itself fails", (w) => { w.failAttempts = (q) => !!q.payload?.put_started_at; }],
  ];
  for (const [what, breakIt, code] of CASES) {
    const flags = {};
    const w = await ready({ invokeSelf: async (e) => { if (flags.w.invokeFails) throw new Error("throttled"); flags.w.invoked.push(e); } });
    flags.w = w;
    breakIt(w);
    const r = await w.push();
    assert.deepEqual([r.status, r.body.code], code ? [502, code] : [202, undefined], what);
    w.clock += w.late ?? 0;
    await w.deliver();
    assert.deepEqual([w.states(), w.acu.puts, w.attempts()[0].put_started_at], [["Draft", "Failed", "rejected"], 0, null], what);
    const po = await w.get();
    assert.match(po.pushError, /Nothing was sent\.$/, what);
    // Repaired, the same PO goes out: once.
    Object.assign(w, { failAttempts: null, invokeFails: false });
    Object.assign(w.acu, { down: false, signInFails: false, vendors: world().acu.vendors });
    assert.equal((await w.push(po)).status, 202, what);
    await w.deliver();
    assert.deepEqual([w.states(), w.acu.puts], [["Synced", "Sent", "sent"], 1], what);
  }
});

test("a run that died before the stamp: Draft, the next time anyone looks", async () => {
  for (const look of ["read", "list"]) {
    const w = await ready();
    await w.push();
    w.clock += STALE_MS - 1000;
    assert.equal((await w.get()).pushStatus, "Sending", "not while a run may still be alive");
    w.clock += 2000;
    const po = look === "read" ? await w.get() : (await w.call("GET", `/service/jobs/${JOB}/pos`)).body.pos[0];
    assert.deepEqual([po.status, po.pushStatus, w.states()[2]], ["Draft", "Failed", "rejected"]);
    assert.equal((await w.deliver())[0].result, "not_ours", "a late delivery sends nothing");
    assert.equal(w.acu.puts, 0);
  }
});

test("a run that died after the stamp: Needs Check, never Draft", async () => {
  const w = await ready();
  await w.push();
  w.attempts()[0].put_started_at = new Date(w.clock).toISOString();
  w.clock += STALE_MS + 1000;
  const po = await w.get();
  assert.deepEqual([po.status, po.pushStatus, po.countsAsCost, w.states()[2]], ["Pending Sync", "Needs Check", false, "unknown"]);
  assert.deepEqual([po.check.sentBy, po.check.canSendAgainAt], ["Zed Tester", new Date(Date.parse(w.attempts()[0].put_started_at) + 600_000).toISOString()]);
});

test("a clear refusal goes back to Draft with the reason and no amount; anything unclear is Needs Check", async (t) => {
  quiet(t);
  for (const status of [400, 401, 403, 404, 405, 406, 422, 429]) {
    const w = await ready();
    w.acu.answer = says(status, { message: "An error has occurred.", exceptionMessage: "UnitCost 19.995 is over $1,200 for ITEM-A" });
    await w.push();
    assert.equal((await w.deliver())[0].result, "refused");
    assert.deepEqual([w.states(), w.acu.puts], [["Draft", "Failed", "rejected"], 1], String(status));
    assert.equal(w.row().Push_Error__c, `Acumatica refused it (${status}): UnitCost (amount) is over (amount) for ITEM-A`);
  }
  for (const [what, answer] of [["timeout", async () => lost()], ["dropped", async () => ({ ...lost(), reason: "connection" })], ["500", says(500)], ["503", says(503)], ["408", says(408)], ["409", says(409)], ["302", says(302)], ["200 and no number", says(200, { Status: { value: "Open" } })], ["200, not JSON", says(200)]]) {
    const w = await needsCheck(answer);
    assert.deepEqual([w.acu.puts, w.slept], [1, [20_000]], what);
    assert.deepEqual(w.activity.map((a) => a.event), ["po_created", "po_needs_check"]);
  }
});

test("a lost answer whose PO landed: the first look finds it by VendorRef and takes it", async () => {
  const w = await ready();
  w.acu.answer = async (land) => (land(), lost());
  await w.push();
  const [out] = await w.deliver();
  assert.deepEqual([out.result, w.acu.puts, w.states()], ["adopted", 1, ["Synced", "Sent", "adopted"]]);
  assert.deepEqual([w.row().Acumatica_PO_Id__c, w.attempts()[0].settled_by, w.activity.at(-1).details.found], ["T00001", "automatic", true]);
});

test("no time left for a first look: Needs Check at once, for a person", async () => {
  const w = await ready();
  w.acu.answer = async (land) => (land(), lost());
  await w.push();
  assert.equal((await w.background(w.invoked[0], 70_000)).result, "check");
  assert.deepEqual([w.slept, w.states()[1]], [[], "Needs Check"]);
  const r = await w.settle({ action: "look" });
  assert.deepEqual([r.status, r.body.result, r.body.po.status, w.attempts()[0].settled_by], [200, "found", "Synced", "Zed Tester"]);
});

const order = (w, n, patch = {}) => ({ ...structuredClone(w.acu.lastBody), id: `g${n}`, OrderNbr: { value: n }, Status: { value: "Open" }, OrderTotal: { value: 74.99 }, ...patch });

test("several orders with our number: none is taken until a person picks one", async () => {
  const w = await needsCheck();
  w.acu.orders.push(order(w, "A1"), order(w, "A2"));
  const r = await w.settle({ action: "look" });
  assert.deepEqual([r.body.result, r.body.orders.map((o) => [o.orderNumber, o.matchedBy]), w.states()[1]], ["several", [["A1", "vendorRef"], ["A2", "vendorRef"]], "Needs Check"]);
  w.clock += 11 * 60_000;
  assert.equal((await w.settle({ action: "not_there", confirm: true, ruledOut: ["A1", "A2"] })).body.code, "ORDERS_FOUND", "they cannot all be ruled out");
  const pick = await w.settle({ action: "adopt", orderNumber: "A2" });
  assert.deepEqual([pick.body.po.status, pick.body.po.acumatica.orderNumber], ["Synced", "A2"]);
});

test("none found: 10 minutes and a person's word, then Draft, and the next send is one more PUT", async () => {
  const w = await needsCheck();
  assert.equal((await w.settle({ action: "look" })).body.result, "none");
  assert.equal((await w.settle({ action: "not_there" })).body.code, "CONFIRM_REQUIRED");
  const early = await w.settle({ action: "not_there", confirm: true });
  assert.deepEqual([early.status, early.body.code], [409, "TOO_SOON"]);
  w.clock += 10 * 60_000;
  const r = await w.settle({ action: "not_there", confirm: true });
  assert.deepEqual([r.body.result, r.body.po.status, w.states()[2]], ["not_there", "Draft", "not_found"]);
  assert.match(r.body.po.pushError, /^Zed Tester confirmed/);
  assert.equal((await w.settle({ action: "not_there", confirm: true })).body.code, "NOTHING_TO_SETTLE");
  await w.push(r.body.po);
  await w.deliver();
  assert.deepEqual([w.acu.puts, w.states()], [2, ["Synced", "Sent", "sent"]]);
});

test("billed before the answer was found: shown by its Description, never taken by itself, and it blocks a second send", async () => {
  const w = await needsCheck();
  w.acu.orders.push(order(w, "B1", { VendorRef: { value: "INV-778" }, Status: { value: "Completed" } }));
  w.acu.orders.push(order(w, "B2", { VendorRef: { value: "" }, Description: { value: "SVC-900015 - Other" } }), order(w, "B3", { VendorRef: { value: "" }, VendorID: { value: "V-200" } }));
  w.clock += 24 * 3600_000;
  const r = await w.settle({ action: "look" });
  assert.deepEqual([r.body.result, r.body.orders.map((o) => [o.orderNumber, o.matchedBy, o.status]), w.states()[1]], ["possible", [["B1", "workOrder", "Completed"]], "Needs Check"]);
  const again = await w.settle({ action: "not_there", confirm: true });
  assert.deepEqual([again.status, again.body.code, again.body.orders.length], [409, "ORDERS_FOUND", 1]);
  for (const n of ["B2", "B3", "nope"]) assert.equal((await w.settle({ action: "adopt", orderNumber: n })).body.code, "ORDER_NOT_A_MATCH", n);
  const pick = await w.settle({ action: "adopt", orderNumber: "B1" });
  assert.equal(pick.body.po.status, "Received");
  const other = await needsCheck();
  other.acu.orders.push(order(other, "B1", { VendorRef: { value: "INV-778" } }));
  other.clock += 3600_000;
  assert.equal((await other.settle({ action: "not_there", confirm: true, ruledOut: ["B1"] })).body.result, "not_there", "a hand-typed order for the same job, ruled out");
});

test("an order that is another PO's is not offered and cannot be taken; a canceled one is not taken by itself", async () => {
  const w = await needsCheck();
  w.sf.Sundial_PO__c.push({ Id: "aNW000000000900AAA", Client__c: T1, Service_Job__c: JOB, Name: "PO-other", Status__c: "Synced", Acumatica_PO_Id__c: "C1" });
  w.acu.orders.push(order(w, "C1", { VendorRef: { value: "else" } }));
  assert.equal((await w.settle({ action: "look" })).body.result, "none");
  assert.equal((await w.settle({ action: "adopt", orderNumber: "C1" })).body.code, "ORDER_TAKEN");
  w.acu.orders.push(order(w, "C2", { Status: { value: "Canceled" } }));
  const r = await w.settle({ action: "look" });
  assert.deepEqual([r.body.result, r.body.orders.map((o) => [o.orderNumber, o.canceled])], ["possible", [["C2", true]]]);
});

test("a search Acumatica ignores, or cannot answer, never settles anything", async (t) => {
  quiet(t);
  const w = await needsCheck();
  w.acu.ignoresFilters = true;
  w.acu.orders.push(order(w, "D1", { VendorRef: { value: "x" }, Description: { value: "someone else" } }));
  assert.equal((await w.settle({ action: "look" })).body.result, "none");
  w.acu.down = true;
  w.clock += 3600_000;
  const r = await w.settle({ action: "not_there", confirm: true });
  assert.deepEqual([r.status, r.body.code, w.states()[2]], [502, "ACUMATICA_UNAVAILABLE", "unknown"]);
});

test("created but different: it stays Synced, says what differs without an amount, and is never sent again", async () => {
  const CHANGES = [
    [(o) => { o.Details[0].Subaccount.value = "SUB-9"; }, /line 1: subaccount is SUB-9, sent SUB-1/],
    [(o) => { o.Details[1].Account.value = "ACCT-9"; }, /line 2: account/], [(o) => { o.Details[0].TaxCategory.value = "T9"; }, /line 1: tax category/],
    [(o) => { o.Details[0].Project.value = "P9"; }, /line 1: project/], [(o) => { o.Details[0].UOM.value = "BOX"; }, /line 1: unit/],
    [(o) => { o.Details[0].OrderQty.value = 4; }, /line 1 was not found/], [(o) => { o.Details[0].UnitCost.value = 20; }, /line 1 was not found/], [(o) => { o.Details.pop(); }, /it has 1 lines, sent 2/],
    [(o) => { o.OrderTotal.value = 80.11; }, /the total differs/], [(o) => { o.VendorID.value = "V-200"; }, /vendor is V-200/], [(o) => { o.VendorRef.value = ""; }, /vendor reference is blank/], [(o) => { o.Description.value = "?"; }, /description/],
    [(o) => { o.Status.value = "On Hold"; o.Hold.value = true; }, /status is On Hold, not Open; it is on hold/], [(o) => { o.Status.value = "Pending Approval"; }, /Pending Approval/], [(o) => { o.Status.value = "Pending Printing"; }, /Pending Printing/],
    [(o) => { o.Status.value = "Pending Email"; }, /set to email this order to the vendor/], [(o) => { o.Status.value = "Brand New Word"; }, /Sundial does not know/],
  ];
  for (const [change, said] of CHANGES) {
    const w = await ready();
    w.acu.change = change;
    await w.push();
    await w.deliver();
    const po = await w.get();
    assert.deepEqual([po.status, po.pushStatus, w.acu.puts], ["Synced", "Changed in Acumatica", 1], String(said));
    assert.match(po.pushError, said);
    assert.doesNotMatch(po.pushError, /80\.11|74\.99|19\.995/);
    assert.equal((await w.push(po)).body.code, "PO_NOT_DRAFT");
  }
  const two = await ready();
  two.acu.change = (o) => o.Details.reverse();
  await two.push();
  await two.deliver();
  assert.equal(two.row().Push_Status__c, "Sent", "the same lines in another order are not a difference");
  assert.deepEqual(two.sf.Sundial_PO_Line__c.map((l) => l.Acumatica_Line_Guid__c), ["line-guid-1-0", "line-guid-1-1"]);
});

test("the number is safe even when Salesforce will not save it: no second send, and the next look puts it right", async (t) => {
  quiet(t);
  const w = await ready();
  await w.push();
  const real = w.sfSaveAll;
  const saves = { fail: true };
  const h = createHandler({ ...w, sfSaveAll: async (n) => { if (saves.fail) throw Object.assign(new Error("x"), { sfStatus: 500 }); return real(n); } });
  assert.equal((await h(w.invoked[0])).result, "sent");
  assert.deepEqual(w.states(), ["Pending Sync", "Sending", "sent"]);
  assert.equal((await w.push(await w.create().then(() => ({ id: w.draft.id, modstamp: w.row().SystemModstamp })))).body.code, "PO_NOT_DRAFT");
  const po = await w.get();
  assert.deepEqual([po.status, po.acumatica.orderNumber, w.acu.puts], ["Synced", "T00001", 1]);
});

test("refresh goes by the order number: a bill's new VendorRef is not a change; canceled costs nothing", async () => {
  const w = await ready();
  await w.push();
  await w.deliver();
  const refresh = () => w.call("POST", `/service/pos/${w.draft.id}/refresh`, {});
  const o = w.acu.orders[0];
  Object.assign(o, { VendorRef: { value: "INV-1" }, Description: { value: "retyped" }, Status: { value: "Completed" } });
  let po = (await refresh()).body.po;
  assert.deepEqual([po.status, po.pushStatus, po.pushError, po.countsAsCost], ["Received", "Sent", null, true]);
  assert.deepEqual(w.activity.at(-1).details.status, "Received");
  o.OrderTotal.value = 90;
  po = (await refresh()).body.po;
  assert.deepEqual([po.total, po.pushStatus], [90, "Changed in Acumatica"], "Acumatica's total is the cost");
  o.Status.value = "Who Knows";
  assert.equal((await refresh()).body.po.status, "Received", "an unknown word changes nothing");
  o.Status.value = "Canceled";
  po = (await refresh()).body.po;
  assert.deepEqual([po.status, po.countsAsCost], ["Cancelled", false]);
  w.acu.orders.length = 0;
  assert.equal((await refresh()).body.code, "ORDER_NOT_FOUND");
  const draft = await ready();
  assert.equal((await draft.call("POST", `/service/pos/${draft.draft.id}/refresh`, {})).body.code, "PO_NOT_SENT");
});

test("what a send refuses before anything is recorded", async () => {
  const incomplete = await ready({}, { vendorId: null, lines: [] });
  const r = await incomplete.push();
  assert.deepEqual([r.status, r.body.code, r.body.missing, incomplete.attempts().length], [400, "PO_INCOMPLETE", ["vendor", "lines"], 0]);
  for (const key of ["account", "subaccount", "tax_category", "uom", "is_active"]) {
    const w = await ready();
    w.tables.sundial_service_po_items[0][key] = null;
    const x = await w.push();
    assert.deepEqual([x.status, x.body.code, x.body.itemCodes, w.attempts().length, w.invoked.length], [400, "ITEM_NOT_READY", ["ITEM-A"], 0, 0], key);
  }
  const stale = await ready();
  assert.equal((await stale.push({ ...stale.draft, modstamp: "old" })).body.code, "PO_CHANGED");
  assert.equal((await stale.settle({ action: "look" })).body.code, "NOTHING_TO_SETTLE");
  assert.equal((await stale.settle({ action: "guess" })).body.code, "ACTION_INVALID");
});

test("the list says whether sending is on; the feed and the server log never hold an amount", async (t) => {
  const logged = [];
  for (const m of ["error", "log", "warn"]) t.mock.method(console, m, (...a) => logged.push(a.join(" ")));
  assert.equal((await world().call("GET", `/service/jobs/${JOB}/pos`)).body.sendingEnabled, false);
  assert.equal((await world(OPEN_GATE).call("GET", `/service/jobs/${JOB}/pos`)).body.sendingEnabled, true);
  assert.equal((await world({ ...OPEN_GATE, tenant: T2, slug: "conops-demo" }).call("GET", `/service/jobs/${JOB_OTHER}/pos`)).body.sendingEnabled, false);
  const w = await needsCheck();
  w.acu.orders.push(order(w, "A1"));
  await w.settle({ action: "look" });
  assert.doesNotMatch(JSON.stringify(w.activity.map((a) => a.details)) + logged.join(), /19\.99|74\.99|59\.99/);
});
