// What the two service PO proof scripts share (D-099 am. 5). Every network call is handed in,
// so scripts/service-po-proof.test.mjs runs all of it with fakes.
// This repo is public: no item code, account, subaccount, vendor or price is written here. They
// come from sundial_service_po_items, from Acumatica, or from the command line.

import { randomUUID } from "node:crypto";
import { HOLDING } from "../lambdas/sundial-service-po/attempts.js";
import { createSender } from "../lambdas/sundial-service-po/sender.js";
import { buildOrder, itemReady, orderBody, orderCents, classify, statusFrom, PENDING_EMAIL } from "../lambdas/sundial-service-po/orders.js";
import { PoError } from "../lambdas/sundial-service-po/rules.js";

export const SANDBOX_SECRET = "sundial/acumatica/sandbox";
export const LIVE_SECRET = "sundial/acumatica/connected-app";
export const SANDBOX_TENANT = "BizRun Tenant";
export const MARKER_NAME = "ZZ SUNDIAL BIZRUN ONLY";

export class Stop extends Error {}
const stop = (why) => { throw new Stop(why); };
const tenantOf = (s) => (String(s?.client_id ?? "").includes("@") ? String(s.client_id).split("@").pop().trim() : null);

/** Check 1: the credential itself names BizRun, and is not the live one. Reads secrets only. */
export async function checkCredential(getSecret) {
  const read = async (name) => { try { return await getSecret(name); } catch { return stop(`the secret ${name} could not be read, so nothing proves this is not live.`); } };
  const sandbox = await read(SANDBOX_SECRET);
  const live = await read(LIVE_SECRET);
  const [mine, theirs] = [tenantOf(sandbox), tenantOf(live)];
  if (mine !== SANDBOX_TENANT) stop(`${SANDBOX_SECRET} is for "${mine ?? "no tenant"}", not "${SANDBOX_TENANT}".`);
  if (!theirs) stop(`${LIVE_SECRET} does not name its tenant, so the two cannot be told apart.`);
  if (theirs === mine) stop(`${LIVE_SECRET} names the same tenant. That is what the live system uses.`);
  if (String(sandbox.username).trim().toLowerCase() === String(live.username).trim().toLowerCase()) stop("the BizRun secret uses the live system's user. Use the one that exists only in BizRun.");
  return { tenant: mine };
}

/** Check 2: Acumatica itself has the vendor that exists only in BizRun. */
export async function checkMarker(acumatica, markerId) {
  const v = await acumatica.vendor(markerId);
  if (!v || v.name !== MARKER_NAME) stop(`the vendor "${MARKER_NAME}" was not found under that id, so Acumatica does not confirm this is BizRun.`);
  return v;
}

/** The tax and vendor refreshes run at 5:00 and 5:20 AM Arizona on the same Acumatica. */
export function checkHour(now = new Date()) {
  const m = ((now.getUTCHours() + 17) % 24) * 60 + now.getUTCMinutes();
  if (m >= 4 * 60 + 55 && m <= 5 * 60 + 35) stop("the daily refreshes run between 5:00 and 5:30 AM Arizona. Try again after 5:35.");
}

/** Wraps Acumatica's get and send: one at a time in the scripts' hands, and nothing more after a 406. */
export function stopAt406({ get, send }) {
  let refused = false;
  const guard = (fn) => async (...a) => {
    if (refused) stop("Acumatica refused a call for load (406). Nothing more was sent.");
    const r = await fn(...a);
    if (r?.status === 406) refused = true;
    return r;
  };
  return { get: guard(get), send: guard(send), refused: () => refused };
}

// --- items -----------------------------------------------------------------------------------

const av = (v) => (v && typeof v === "object" && "value" in v ? v.value : v);
function pick(row, ...names) {
  for (const n of names) {
    const k = Object.keys(row ?? {}).find((x) => x.toLowerCase() === n.toLowerCase());
    const v = k ? av(row[k]) : undefined;
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return null;
}

/** One item as Acumatica has it: non-stock first, then stock. Null when it is neither. */
export async function readItem(get, code) {
  for (const entity of ["NonStockItem", "StockItem"]) {
    const res = await get(entity, { $filter: `InventoryID eq '${code.replace(/'/g, "''")}'` }, { timeoutMs: 15_000 });
    if (!res.ok || !Array.isArray(res.data)) stop(`Acumatica would not read ${entity} (${res.status}).`);
    const row = res.data.find((r) => pick(r, "InventoryID") === code);
    if (!row) continue;
    return {
      stock: entity === "StockItem", status: pick(row, "ItemStatus"), account: pick(row, "ExpenseAccount"), subaccount: pick(row, "ExpenseSubaccount", "ExpenseSub"),
      taxCategory: pick(row, "TaxCategory"), uom: pick(row, "PurchaseUnit", "PurchaseUOM"),
    };
  }
  return null;
}

/** Our row beside Acumatica's: lines to print, and what stops the work. */
export function compareItem(row, live) {
  if (!live) return { lines: ["  NOT IN ACUMATICA"], problems: [`${row.item_code}: not in Acumatica`] };
  const problems = [];
  const show = (label, ours, theirs, { mustMatch = true } = {}) => {
    const same = (ours ?? null) === (theirs ?? null);
    if (!same && mustMatch) problems.push(`${row.item_code}: ${label}`);
    return `  ${label.padEnd(13)} ours ${ours ?? "(blank)"} | Acumatica ${theirs ?? "(not returned)"}${same ? "" : mustMatch ? "   <-- DIFFERENT" : "   (fine: we always send ours)"}`;
  };
  const lines = [
    `  ${live.stock ? "STOCK ITEM" : "non-stock"}, ${live.status ?? "status not returned"}`,
    show("account", row.account, live.account), show("subaccount", row.subaccount, live.subaccount, { mustMatch: false }),
    show("tax category", row.tax_category, live.taxCategory), show("unit", row.uom, live.uom),
  ];
  if (live.stock) problems.push(`${row.item_code}: it is a stock item, so Acumatica may choose its account differently`);
  if (live.status !== "Active") problems.push(`${row.item_code}: it is ${live.status ?? "of unknown status"}`);
  if (!row.subaccount) problems.push(`${row.item_code}: our subaccount is blank`);
  return { lines, problems };
}

// --- describing ------------------------------------------------------------------------------

const yesNo = (v) => (v === true ? "yes" : v === false ? "no" : "NOT RETURNED BY ACUMATICA");
export const vendorLine = (v) => `vendor ${v.vendorId}: ${v.status ?? "no status"} | emails orders: ${yesNo(v.emails)} | prints orders: ${yesNo(v.prints)}`;
export const orderLine = (o) => `order ${o.orderNumber}: came back ${o.status ?? "with no status"}${o.status === "Open" ? "" : "   <-- NOT OPEN"} | hold ${yesNo(o.hold)} | in Sundial it reads ${statusFrom(o) ?? "(unknown word: nothing changes)"}`;
/** The fields finance's own PO shows, for reading by eye. */
export const orderDetail = (o) => [
  orderLine(o),
  `  type ${o.type} | branch ${o.branch} | location ${o.location} | terms ${o.terms} | VendorRef ${o.vendorRef ?? "(blank)"} | Description ${o.description ?? "(blank)"} | total ${o.total}`,
  ...o.lines.map((l, i) => `  line ${i + 1}: item ${l.itemCode} | account ${l.account} | subaccount ${l.subaccount} | tax ${l.taxCategory} | project ${l.project} | unit ${l.uom} | qty ${l.quantity} | cost ${l.unitCost} | warehouse ${l.warehouse} | line type ${l.lineType} | received ${l.received}`),
];

/** The fields the send relies on that this endpoint does not list. */
export function missingFields(swagger) {
  const want = {
    PurchaseOrder: ["VendorRef", "Description", "Hold", "Date", "Status", "OrderTotal", "LastModifiedDateTime"],
    PurchaseOrderDetail: ["InventoryID", "LineDescription", "OrderQty", "UOM", "UnitCost", "ExtendedCost", "Account", "Subaccount", "TaxCategory", "Project", "QtyOnReceipts"],
    Vendor: ["SendOrdersbyEmail", "PrintOrders", "Status"],
  };
  const schemas = swagger?.definitions ?? swagger?.components?.schemas ?? {};
  const names = (x, out = new Set()) => {
    if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) { if (k === "properties") Object.keys(v ?? {}).forEach((n) => out.add(n.toLowerCase())); names(v, out); }
    return out;
  };
  return Object.entries(want).flatMap(([entity, fields]) => {
    const have = names(schemas[entity]);
    return have.size ? fields.filter((f) => !have.has(f.toLowerCase())).map((f) => `${entity}.${f}`) : [`${entity} (all of it)`];
  });
}

// --- sending in BizRun --------------------------------------------------------------------------

/** The attempts table's rules, in memory: BizRun runs write nothing to Supabase or Salesforce. */
export function memoryLedger() {
  const rows = [];
  const find = (id, outcomes) => rows.find((r) => r.id === id && outcomes.includes(r.outcome));
  return {
    rows,
    async start({ poId, vendorRef, sent }) {
      if (rows.some((r) => r.po_sf_id === poId && HOLDING.includes(r.outcome))) throw new PoError(409, "PO_SENDING", "already being sent");
      const row = { id: randomUUID(), po_sf_id: poId, vendor_ref: vendorRef, sent, outcome: "sending", started_at: new Date().toISOString(), put_started_at: null };
      rows.push(row);
      return { ...row };
    },
    async stamp(id) { const r = find(id, ["sending"]); if (!r || r.put_started_at) return false; r.put_started_at = new Date().toISOString(); return true; },
    async settle(id, from, patch, { unstamped = false } = {}) { const r = find(id, from); return !r || (unstamped && r.put_started_at) ? null : { ...Object.assign(r, patch) }; },
    async noteLook() {},
  };
}

/** The BizRun tests, one call at a time. Returns every order it made, for canceling by hand. */
export async function runSendTests({ acumatica, items, vendorId, inactiveVendorId, prefix, today, say, sleep }) {
  const made = [];
  const failed = [];
  let n = 0;
  const check = (ok, what) => { say(`  ${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed.push(what); };
  const byCode = new Map(items.map((i) => [i.item_code, i]));
  const line = (i, quantity, unitCost) => ({ itemCode: i.item_code, description: "Sundial test line", quantity, unitCost });
  const orderFor = (lines, vendor = vendorId) => ({ ...buildOrder({ po: { number: `${prefix}-${++n}`, vendorId: vendor, poDate: null, lines }, items: byCode, description: "SVC-00000 - Test", today }), jobNumber: "SVC-00000" });
  const remember = (o) => {
    if (o && !made.includes(o.orderNumber)) made.push(o.orderNumber);
    if (o?.status === PENDING_EMAIL) stop(`order ${o.orderNumber} came back Pending Email: Acumatica is set to email it to the vendor. Cancel it in BizRun now. Nothing more was sent.`);
  };
  const setup = (acu = acumatica) => {
    const ledger = memoryLedger();
    const sender = createSender({ acumatica: acu, ledger, sleep, records: { mark: async () => {}, event: async () => {}, taken: async () => new Set() } });
    return { ledger, sender, start: (sent) => ledger.start({ poId: sent.vendorRef, vendorRef: sent.vendorRef, sent }) };
  };
  const pause = () => sleep(2000);
  const report = (r) => {
    if (r.live) { remember(r.live); say(`  ${orderLine(r.live)}`); }
    else if (r.orderNumber) made.push(r.orderNumber);
    if (r.differences?.length) say(`  differs: ${r.differences.join("; ")}`);
    if (r.why) say(`  ${r.why}`);
  };
  const countOf = async (sent) => (await acumatica.byVendorRef(sent.vendorRef, sent.vendorId)).length;

  async function plain(title, sent) {
    say(title);
    const { sender, start } = setup();
    const r = await sender.run(await start(sent));
    report(r);
    check(r.result === "sent" && r.checked && r.differences.length === 0, "created, and every value came back as sent");
    await pause();
    return r;
  }

  try {
    const first = items[0];
    for (const [k, i] of items.entries()) {
      const r = await plain(`\nItem ${k + 1} of ${items.length}`, orderFor([line(i, 1, 1)]));
      if (k === 0 && r.result !== "sent") stop("the first create did not work, so the rest was not tried.");
    }
    await plain("\nSeveral lines, and a cost with three decimals", orderFor([line(first, 3, 19.995), line(items.at(-1), 1.5, 10), line(first, 2, 0.335)]));

    say("\nA double click");
    {
      const sent = orderFor([line(first, 1, 1)]);
      const { sender, start } = setup();
      const a = await start(sent);
      const second = await start(sent).then(() => "started", (e) => e.code);
      const runs = await Promise.all([sender.run(a), sender.run(a)]);
      runs.forEach(report);
      check(second === "PO_SENDING" && runs.filter((r) => r.result === "sent").length === 1, "the second click and the second run did nothing");
      check((await countOf(sent)) === 1, "Acumatica holds exactly one order");
    }
    await pause();

    say("\nA lost answer: Acumatica answers, we throw the answer away");
    {
      const sent = orderFor([line(first, 1, 1)]);
      const deaf = { ...acumatica, create: async (...a) => { await acumatica.create(...a); return { answered: false, ok: false, status: null, reason: "timeout" }; } };
      const { sender, start } = setup(deaf);
      const r = await sender.run(await start(sent));
      report(r);
      check(r.result === "adopted", "found by our PO number and taken");
      check((await countOf(sent)) === 1, "Acumatica holds exactly one order");
    }
    await pause();

    say("\nA lost answer: we hang up while Acumatica is working");
    {
      const sent = orderFor([line(first, 1, 1)]);
      const hasty = { ...acumatica, create: (body, before) => acumatica.create(body, before, 400) };
      const { sender, start } = setup(hasty);
      const r = await sender.run(await start(sent));
      report(r);
      const count = await countOf(sent);
      say(`  result: ${r.result}; Acumatica holds ${count}`);
      check(count <= 1 && (r.result === "sent" || r.result === "adopted" ? count === 1 : count === 0), "what we concluded is what Acumatica holds");
    }
    await pause();

    say("\nThings Acumatica must refuse, creating nothing");
    const bad = (patch) => { const o = orderFor([line(first, 1, 1)]); return { ...o, lines: [{ ...o.lines[0], ...patch }] }; };
    for (const [what, sent] of [["an item that does not exist", bad({ itemCode: "ZZ-NO-SUCH-ITEM" })], ["a subaccount that does not exist", bad({ subaccount: "ZZZZ" })]]) {
      const verdict = classify(await acumatica.create(orderBody(sent), async () => {}));
      if (verdict.order) remember(verdict.order);
      say(`  ${what}: ${verdict.outcome}${verdict.why ? `, ${verdict.why}` : ""}`);
      check(verdict.outcome === "refused", `${what} is a clear refusal`);
      check((await countOf(sent)) === 0, "nothing was created");
      await pause();
    }
    {
      const { sender, start } = setup();
      const sent = orderFor([line(first, 1, 1)], inactiveVendorId);
      const r = await sender.run(await start(sent));
      say(`  an inactive vendor: ${r.why ?? r.result}`);
      check(r.result === "draft" && (await countOf(sent)) === 0, "an inactive vendor is stopped before anything leaves");
    }
  } catch (e) {
    e.made = made;
    throw e;
  }
  return { made, failed };
}

/** The item rows a send may use, or a stop that names what is blank. */
export function readyItems(rows) {
  if (!rows.length) stop("the item table has no active row for this tenant.");
  const blank = rows.filter((r) => !itemReady(r));
  if (blank.length) stop(`fill in account, subaccount, tax category and unit first for: ${blank.map((r) => r.item_code).join(", ")}`);
  return rows;
}

// --- the one live PO ------------------------------------------------------------------------------

/** A person reads and approves every line, then types the number and the total. Throws Stop on anything else. */
export async function approve({ order, ask, say }) {
  const total = (orderCents(order) / 100).toFixed(2);
  say(`\nvendor        ${order.vendorId}  ${order.vendorName ?? ""}\nVendorRef     ${order.vendorRef}\nDescription   ${order.description}\ndate          ${order.date}\nhold          no\ntotal         ${total}`);
  const yes = async (q) => { if ((await ask(`${q} (yes) `)).trim().toLowerCase() !== "yes") stop("not approved. Nothing was sent."); };
  await yes("Is all of that right?");
  for (const [i, l] of order.lines.entries()) {
    say(`\nline ${i + 1} of ${order.lines.length}\n  item ${l.itemCode} | ${l.description ?? "(no description)"}\n  ${l.quantity} ${l.uom} at ${l.unitCost}\n  account ${l.account} | subaccount ${l.subaccount} | tax category ${l.taxCategory} | project ${l.project}`);
    await yes("Approve this line?");
  }
  if ((await ask("\nType the PO number to send it: ")).trim() !== order.vendorRef) stop("that is not the PO number. Nothing was sent.");
  if ((await ask("Type its total: ")).trim().replace(/[$,]/g, "") !== total) stop("that is not the total. Nothing was sent.");
}
