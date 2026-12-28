// node --test lambdas/sundial-service-po/test.js
//
// Drives the real handler against a small in-memory Salesforce and Supabase. Every name,
// vendor and amount here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createHandler, matchRoute, CACHE } from "./index.js";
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
  const w = { tenant: T1, slug: "harmon", level: "Admin", soql: [], saves: [], db: [], activity: [], fetches: 0, seq: 0, stamp: 0, ...opts };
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
      const eq = c.match(/^([\w.]+) = '([^']*)'$/);
      if (eq) return value(object, r, eq[1]) === eq[2];
      assert.equal(c, "Service_Job__c != null");
      return r.Service_Job__c != null;
    };
    const or = where.match(/\((.+) OR (.+)\)/);
    const ands = where.replace(/ ?(AND )?\(.+\)/, "").split(" AND ").filter(Boolean);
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
  const from = (table) => {
    const q = { op: "select", filters: [], payload: null };
    const done = () => {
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
      select: () => b, eq: (a, v) => (q.filters.push(["eq", a, v]), b), in: (a, v) => (q.filters.push(["in", a, v]), b), or: (e) => (q.filters.push(["or", e]), b),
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
  const handler = createHandler({ ...w, resolveIdentity: async () => { if (w.noAuth) throw Object.assign(new Error("x"), { code: "AUTH_NO_TOKEN" }); return { tenantId: w.tenant, tenantSlug: w.slug, user: user(), access: accessBlock(resolveScope(user(), w.tenant)) }; }, ...(opts.gate ? { gate: opts.gate } : {}) });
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

test("no Acumatica code is in the bundle", async () => {
  const out = await build({ entryPoints: [new URL("./index.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")], bundle: true, platform: "node", format: "esm", write: false, metafile: true, logLevel: "silent" });
  const files = Object.keys(out.metafile.inputs);
  assert.ok(files.some((f) => f.endsWith("lib/salesforce.js")), "the bundle was read");
  assert.deepEqual(files.filter((f) => /acumatica/i.test(f)), []);
  assert.doesNotMatch(out.outputFiles[0].text, /\/entity\/auth|\/entity\/Default|identity\/connect\/token/i);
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

test("even with the gate open there is nothing behind it", async () => {
  const w = world({ gate: { enabled: true } });
  assert.equal((await w.call("POST", "/service/pos/x/push", {})).body.code, "NOT_BUILT");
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
  assert.deepEqual(Object.keys(po).sort(), ["countsAsCost", "covers", "createdBy", "credits", "id", "jobId", "lines", "missingToSend", "modstamp", "net", "notes", "number", "poDate", "pushStatus", "status", "total", "vendorId", "vendorName"]);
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
  w.tables.sundial_service_po_items.push({ tenant: "harmon", item_code: "A", label: "Ay", uom: "EA", account: "X", subaccount: "S", is_active: true, sort_order: 1 }, { tenant: "harmon", item_code: "B", label: "Bee", is_active: true, sort_order: 2 }, { tenant: "harmon", item_code: "C", is_active: false, sort_order: 0 }, { tenant: "conops-demo", item_code: "DM-A", is_active: true, sort_order: 0 });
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
