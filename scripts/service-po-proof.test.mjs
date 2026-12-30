// node --test scripts/service-po-proof.test.mjs. Fakes only; every code is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createAcumatica } from "../lambdas/sundial-service-po/acumatica.js";
import {
  LIVE_SECRET, MARKER_NAME, SANDBOX_SECRET, SANDBOX_TENANT, Stop, approve, checkCredential, checkHour, checkMarker, compareItem, missingFields, orderLine, readItem, readyItems, runSendTests, stopAt406, vendorLine,
} from "./service-po-proof.mjs";

const v = (value) => ({ value });
const secrets = (patch = {}) => ({ [SANDBOX_SECRET]: { client_id: `guid@${SANDBOX_TENANT}`, username: "bizrun-only" }, [LIVE_SECRET]: { client_id: "guid@Live Example", username: "live-user" }, ...patch });
const reader = (all, asked = []) => async (name) => { asked.push(name); if (!all[name]) throw new Error("missing"); return all[name]; };
const ROWS = [{ item_code: "ITEM-A", account: "ACCT-1", subaccount: "SUB-1", tax_category: "TAXCAT-1", uom: "UNIT" }, { item_code: "ITEM-B", account: "ACCT-2", subaccount: "SUB-1", tax_category: "TAXCAT-1", uom: "UNIT" }];

test("check 1: only a credential that names BizRun, is not live's, and has its own user", async () => {
  const asked = [];
  assert.deepEqual(await checkCredential(reader(secrets(), asked)), { tenant: SANDBOX_TENANT });
  assert.deepEqual(asked, [SANDBOX_SECRET, LIVE_SECRET], "no other secret is read");
  for (const [bad, why] of [
    [{ [SANDBOX_SECRET]: undefined }, /could not be read/], [{ [LIVE_SECRET]: undefined }, /could not be read/],
    [{ [SANDBOX_SECRET]: { client_id: "guid@Live Example", username: "x" } }, /not "BizRun Tenant"/], [{ [SANDBOX_SECRET]: { client_id: "guid", username: "x" } }, /no tenant/],
    [{ [LIVE_SECRET]: { client_id: `other@${SANDBOX_TENANT}`, username: "live-user" } }, /same tenant/], [{ [LIVE_SECRET]: { client_id: "guid", username: "live-user" } }, /told apart/],
    [{ [SANDBOX_SECRET]: { client_id: `guid@${SANDBOX_TENANT}`, username: "LIVE-user " } }, /live system's user/],
  ]) await assert.rejects(checkCredential(reader(secrets(bad))), (e) => e instanceof Stop && why.test(e.message));
});

test("check 2: Acumatica must hold the BizRun-only vendor, by its exact name", async () => {
  const has = (vendor) => ({ vendor: async () => vendor });
  await checkMarker(has({ name: MARKER_NAME }), "M");
  for (const x of [null, { name: "Someone Real" }]) await assert.rejects(checkMarker(has(x), "M"), Stop);
});

test("neither script names the unused secret, and only the BizRun one may switch secrets", async () => {
  const read = (f) => readFile(new URL(f, import.meta.url), "utf8");
  const [proof, bizrun, live] = await Promise.all(["./service-po-proof.mjs", "./service-po-bizrun-proof.mjs", "./service-po-live-one.mjs"].map(read));
  for (const s of [proof, bizrun, live]) assert.doesNotMatch(s, /acumatica\/api\b/);
  assert.match(bizrun, /process\.env\.SUNDIAL_ACUMATICA_SECRET_NAME = SANDBOX_SECRET/);
  assert.ok(bizrun.indexOf("await checkCredential(") < bizrun.indexOf('await import("../lib/acumatica.js")'), "the credential is checked before the client is loaded");
  assert.doesNotMatch(live, /process\.env\.SUNDIAL_ACUMATICA_SECRET_NAME =/);
});

test("the refresh window is off limits, in Arizona time", () => {
  assert.throws(() => checkHour(new Date("2027-01-05T12:10:00Z")), Stop);
  assert.throws(() => checkHour(new Date("2027-01-05T11:55:00Z")), Stop);
  checkHour(new Date("2027-01-05T11:50:00Z"));
  checkHour(new Date("2027-01-05T12:40:00Z"));
});

test("after a 406 nothing more goes out", async () => {
  let calls = 0;
  const w = stopAt406({ get: async () => (calls++, { status: 406 }), send: async () => (calls++, { status: 200 }) });
  await w.get();
  await assert.rejects(w.send(), Stop);
  await assert.rejects(w.get(), Stop);
  assert.equal(calls, 1);
});

test("items: stock or not, ours beside theirs; the item's own subaccount may differ", async () => {
  const get = async (entity) => ({ ok: true, status: 200, data: entity === "NonStockItem" ? [{ InventoryID: v("ITEM-A"), ItemStatus: v("Active"), ExpenseAccount: v("ACCT-1"), ExpenseSubaccount: v("SUB-9"), TaxCategory: v("TAXCAT-1"), PurchaseUnit: v("UNIT") }] : [{ InventoryID: v("ITEM-B"), ItemStatus: v("Active") }] });
  const a = compareItem(ROWS[0], await readItem(get, "ITEM-A"));
  assert.deepEqual(a.problems, []);
  assert.match(a.lines.join("\n"), /SUB-9.*fine/);
  assert.match(compareItem({ ...ROWS[0], uom: null }, await readItem(get, "ITEM-A")).lines.at(-1), /ours \(blank\) \| Acumatica UNIT   <-- DIFFERENT/);
  assert.match(compareItem(ROWS[1], await readItem(get, "ITEM-B")).problems.join(), /stock item/);
  assert.deepEqual(compareItem(ROWS[0], await readItem(get, "ITEM-Z")).problems, ["ITEM-A: not in Acumatica"]);
  assert.throws(() => readyItems([{ ...ROWS[0], uom: null }]), /ITEM-A/);
});

test("what is printed: the status the PO came back with, and the vendor's print and email settings", () => {
  assert.equal(vendorLine({ vendorId: "V", status: "Active", emails: false, prints: true }), "vendor V: Active | emails orders: no | prints orders: yes");
  assert.match(vendorLine({ vendorId: "V", emails: null, prints: null }), /emails orders: NOT RETURNED/);
  for (const s of ["On Hold", "Pending Printing", "Pending Email", "Pending Approval"]) assert.match(orderLine({ orderNumber: "1", status: s, hold: false, lines: [] }), new RegExp(`came back ${s}   <-- NOT OPEN`));
  const props = (...n) => ({ allOf: [{ $ref: "x" }, { properties: Object.fromEntries(n.map((k) => [k, {}])) }] });
  assert.deepEqual(missingFields({ definitions: { Vendor: props("Status", "PrintOrders") } }), ["PurchaseOrder (all of it)", "PurchaseOrderDetail (all of it)", "Vendor.SendOrdersbyEmail"]);
});

/** A pretend BizRun behind the real acumatica.js. */
function bizrun(opts = {}) {
  const b = { orders: [], puts: 0, ...opts };
  const vendors = { MARK: ["Active", b.emails ?? false], DEAD: ["Inactive", false] };
  b.acumatica = createAcumatica({
    get: async (entity, q) => {
      const eq = (f) => q.$filter.match(new RegExp(`${f} eq '([^']*)'`))?.[1];
      if (entity === "Vendor") { const x = vendors[eq("VendorID")]; return { ok: true, data: x ? [{ VendorID: v(eq("VendorID")), Status: v(x[0]), SendOrdersbyEmail: v(x[1]) }] : [] }; }
      return { ok: true, data: b.orders.filter((o) => ["OrderNbr", "VendorRef", "VendorID"].every((f) => !eq(f) || o[f].value === eq(f))) };
    },
    send: async (_e, body, { beforeSend, timeoutMs }) => {
      await beforeSend();
      b.puts++;
      const l = body.Details[0];
      if (!b.takesAnything && (l.InventoryID.value.startsWith("ZZ") || l.Subaccount.value === "ZZZZ")) return { answered: true, ok: false, status: 422, data: { message: "cannot be found" } };
      const total = body.Details.reduce((s, x) => s + Math.round(x.OrderQty.value * x.UnitCost.value * 100 + 1e-7), 0) / 100;
      const o = { ...structuredClone(body), id: `g${b.puts}`, OrderNbr: v(`N${b.puts}`), Status: v(b.status ?? "Open"), OrderTotal: v(total) };
      b.orders.push(o);
      return timeoutMs < 1000 ? { answered: false, ok: false, status: null, reason: "timeout" } : { answered: true, ok: true, status: 200, data: structuredClone(o) };
    },
  });
  b.said = [];
  b.run = () => runSendTests({ acumatica: b.acumatica, items: ROWS, vendorId: "MARK", inactiveVendorId: "DEAD", prefix: "ZZT-1", today: "2027-01-05", say: (s) => b.said.push(s), sleep: async () => {} });
  return b;
}

test("the BizRun tests pass against an Acumatica that behaves", async () => {
  const b = bizrun();
  const { made, failed } = await b.run();
  assert.deepEqual(failed, []);
  assert.deepEqual([...made].sort(), b.orders.map((o) => o.OrderNbr.value).sort(), "every order it made is listed for canceling");
  assert.equal(b.orders.length, 6, "2 items, several lines, double click, two lost answers");
  assert.ok(b.orders.every((o) => o.Hold.value === false && !("TaxAmount" in o)));
});

test("they fail against one that does not refuse, or answers in another status", async () => {
  assert.ok((await bizrun({ takesAnything: true }).run()).failed.length >= 2);
  const held = bizrun({ status: "Pending Approval" });
  assert.ok((await held.run()).failed.length >= 1);
  assert.match(held.said.join("\n"), /came back Pending Approval/);
});

test("Pending Email: it stops at that order, says so, and sends nothing more", async () => {
  const b = bizrun({ status: "Pending Email" });
  await assert.rejects(b.run(), (e) => e instanceof Stop && /N1 came back Pending Email/.test(e.message) && e.made.join() === "N1");
  assert.equal(b.puts, 1);
  const mails = bizrun({ emails: true });
  await assert.rejects(mails.run(), Stop);
  assert.equal(mails.puts, 0, "a vendor that gets emails is never sent to");
});

test("the live PO: every line, the number and the total, or nothing", async () => {
  const order = { vendorId: "V", vendorRef: "PO-1", description: "d", date: "2027-01-05", lines: [{ itemCode: "ITEM-A", quantity: 3, unitCost: 19.995, uom: "UNIT" }, { itemCode: "ITEM-B", quantity: 1, unitCost: 10, uom: "UNIT" }] };
  const go = (answers) => { const a = [...answers]; return approve({ order, say: () => {}, ask: async () => a.shift() ?? "" }); };
  await go(["yes", "yes", "YES", "PO-1", "$69.99"]);
  for (const bad of [["no"], ["yes", "yes", ""], ["yes", "yes", "yes", "PO-2", "69.99"], ["yes", "yes", "yes", "PO-1", "70"]]) await assert.rejects(go(bad), Stop);
});
