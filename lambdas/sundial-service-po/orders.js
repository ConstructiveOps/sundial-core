// What a service PO looks like in Acumatica (D-099, Phase 3). Pure: no network, no database.
// This repo is public: no account, subaccount, item code or vendor belongs in this file.

import { customerDisplayName, isCompany } from "../../lib/customer-name.js";
import { lineCents } from "./rules.js";

/** Acumatica's own default code for "no project". The BizRun proof compares it with a real PO. */
export const NON_PROJECT_CODE = "X";
export const MAX_DESCRIPTION = 60;
/** The one status finance can bill against, and the only one a new PO should have. */
export const OPEN = "Open";
export const PENDING_EMAIL = "Pending Email";

/** A clear "no": Acumatica answered and created nothing. Every other failure may have created it. */
const REFUSED = new Set([400, 401, 403, 404, 405, 406, 422, 429]);

const av = (v) => (v && typeof v === "object" && "value" in v ? v.value : v);
const text = (v) => { const s = String(av(v) ?? "").trim(); return s === "" ? null : s; };
const num = (v) => { const x = av(v); const n = x == null || x === "" ? NaN : Number(x); return Number.isFinite(n) ? n : null; };
const cents = (n) => (n == null ? null : Math.round(n * 100));
const wrap = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined).map(([k, value]) => [k, { value }]));

/** "SVC-01234 - Last name". A company goes by its company name. The name is cut, never the number. */
export function orderDescription(jobNumber, customer) {
  const last = text(customer?.Last_Name__c);
  const name = (isCompany(customer) ? null : last) ?? customerDisplayName(customer);
  return (name ? `${jobNumber} - ${name}` : String(jobNumber)).slice(0, MAX_DESCRIPTION).trim();
}

/** What an item row must have before a line may be sent with it. */
export const itemReady = (i) => [i?.account, i?.subaccount, i?.tax_category, i?.uom].every((v) => text(v) !== null);

/**
 * The order we send: our own values, plain. orderBody() turns it into Acumatica's shape, and
 * differences() compares it with what came back.
 * @param {{ number, vendorId, poDate, lines }} po  lines: [{ itemCode, description, quantity, unitCost }]
 * @param {Map<string, object>} items  item_code -> its sundial_service_po_items row
 */
export function buildOrder({ po, items, description, today }) {
  return {
    vendorId: po.vendorId,
    vendorRef: po.number,
    description,
    date: po.poDate ?? today,
    lines: po.lines.map((l) => {
      const i = items.get(l.itemCode);
      return {
        itemCode: l.itemCode, description: l.description ?? null, quantity: l.quantity, unitCost: l.unitCost,
        uom: i.uom, account: i.account, subaccount: i.subaccount, taxCategory: i.tax_category, project: NON_PROJECT_CODE,
      };
    }),
  };
}

export const orderCents = (order) => order.lines.reduce((sum, l) => sum + lineCents(l.quantity, l.unitCost), 0);

/** Acumatica's body. No id: that makes it a create. No tax amount and none of the PO's notes. */
export function orderBody(order) {
  return {
    ...wrap({ Type: "Normal", VendorID: order.vendorId, VendorRef: order.vendorRef, Description: order.description, Date: order.date, Hold: false }),
    Details: order.lines.map((l) => wrap({
      InventoryID: l.itemCode, LineDescription: l.description, OrderQty: l.quantity, UOM: l.uom, UnitCost: l.unitCost,
      Account: l.account, Subaccount: l.subaccount, TaxCategory: l.taxCategory, Project: l.project,
    })),
  };
}

/** An Acumatica PurchaseOrder as plain values. */
export function readOrder(raw) {
  return {
    id: raw?.id ?? null,
    orderNumber: text(raw?.OrderNbr),
    type: text(raw?.Type),
    status: text(raw?.Status),
    hold: av(raw?.Hold) ?? null,
    vendorId: text(raw?.VendorID),
    vendorRef: text(raw?.VendorRef),
    description: text(raw?.Description),
    date: text(raw?.Date)?.slice(0, 10) ?? null,
    total: num(raw?.OrderTotal),
    branch: text(raw?.Branch), location: text(raw?.Location), terms: text(raw?.Terms),
    lines: (Array.isArray(raw?.Details) ? raw.Details : []).map((d) => ({
      id: d?.id ?? null, itemCode: text(d?.InventoryID), description: text(d?.LineDescription),
      quantity: num(d?.OrderQty), uom: text(d?.UOM), unitCost: num(d?.UnitCost), extended: num(d?.ExtendedCost),
      account: text(d?.Account), subaccount: text(d?.Subaccount), taxCategory: text(d?.TaxCategory), project: text(d?.Project),
      warehouse: text(d?.WarehouseID), lineType: text(d?.LineType), received: num(d?.QtyOnReceipts) ?? 0,
    })),
  };
}

/** What one answer means: created (with the order), refused, or unknown. */
export function classify(answer) {
  if (answer?.answered && answer.ok) {
    const order = readOrder(answer.data);
    return order.orderNumber ? { outcome: "created", order } : { outcome: "unknown", why: "Acumatica answered without an order number." };
  }
  if (answer?.answered && REFUSED.has(answer.status)) return { outcome: "refused", why: refusalReason(answer) };
  const why = answer?.answered ? `Acumatica answered with an error (${answer.status}).`
    : answer?.reason === "timeout" ? "Acumatica did not answer in time." : "The connection to Acumatica was lost.";
  return { outcome: "unknown", why };
}

/** Amounts out: the whole office can read a PO's error. */
export const hideAmounts = (s) => String(s ?? "").replace(/[$]\s?\d[\d,]*(\.\d+)?|\d[\d,]*\.\d+/g, "(amount)");

function refusalReason({ status, data, text: raw }) {
  const found = [];
  const walk = (x, key) => {
    if (found.length >= 5 || x == null) return;
    if (typeof x === "string") { if (["error", "message", "exceptionMessage"].includes(key) && x.trim()) found.push(x.trim()); return; }
    if (typeof x === "object") for (const [k, v] of Object.entries(x)) walk(v, Array.isArray(x) ? key : k);
  };
  walk(data, null);
  // Acumatica repeats itself: a general "an error has occurred" beside the real cause.
  const useful = [...new Set(found)].filter((m, _i, all) => all.length === 1 || !/^an error has occurred/i.test(m));
  const why = useful.join(" ") || (data ? "" : String(raw ?? "").replace(/<[^>]*>/g, " "));
  const clean = hideAmounts(why).replace(/\s+/g, " ").trim().slice(0, 500);
  return `Acumatica refused it (${status})${clean ? `: ${clean}` : "."}`;
}

/**
 * How the live order differs from the one we sent, in words, never with an amount. Empty = it matches.
 * refresh: true leaves out what finance is expected to change when billing (VendorRef,
 * Description, the status).
 */
export function differences(order, live, { refresh = false } = {}) {
  const out = [];
  const differs = (label, got, want) => { if ((got ?? null) !== (want ?? null)) out.push(`${label} is ${got ?? "blank"}, sent ${want ?? "blank"}`); };
  differs("vendor", live.vendorId, order.vendorId);
  if (!refresh) {
    differs("vendor reference", live.vendorRef, order.vendorRef);
    differs("description", live.description, order.description);
    if (live.status !== OPEN) out.push(`status is ${live.status ?? "blank"}, not Open`);
    if (live.hold === true) out.push("it is on hold");
  }
  if (live.lines.length !== order.lines.length) out.push(`it has ${live.lines.length} lines, sent ${order.lines.length}`);
  const pairs = matchLines(order.lines, live.lines);
  pairs.forEach((l, i) => {
    const s = order.lines[i];
    if (!l) return void out.push(`line ${i + 1} was not found: its item, quantity or unit cost differs`);
    for (const [label, key] of [["unit", "uom"], ["account", "account"], ["subaccount", "subaccount"], ["tax category", "taxCategory"], ["project", "project"]]) differs(`line ${i + 1}: ${label}`, l[key], s[key]);
    if (l.extended !== null && cents(l.extended) !== lineCents(s.quantity, s.unitCost)) out.push(`line ${i + 1}: the line total differs`);
  });
  if (cents(live.total) !== orderCents(order)) out.push("the total differs");
  return out;
}

/** Each sent line's live line (item, quantity and cost the same), the one in its own place first. */
export function matchLines(sent, live) {
  const used = new Set();
  const same = (a, b) => b && a.itemCode === b.itemCode && a.quantity === b.quantity && a.unitCost === b.unitCost;
  const found = sent.map((s, i) => (same(s, live[i]) ? (used.add(i), live[i]) : null));
  return found.map((hit, i) => {
    if (hit) return hit;
    const j = live.findIndex((l, n) => !used.has(n) && same(sent[i], l));
    if (j < 0) return null;
    used.add(j);
    return live[j];
  });
}

/** Acumatica's status -> ours. Null = a word we do not know: change nothing. */
export function statusFrom(live) {
  if (live.status === "Canceled" || live.status === "Cancelled") return "Cancelled";
  if (live.status === "Closed") return "Closed";
  if (live.status === "Completed") return "Received";
  if ([OPEN, "On Hold", "Pending Approval", "Pending Printing", PENDING_EMAIL].includes(live.status)) {
    return live.lines.some((l) => l.received > 0) ? "Received" : "Synced";
  }
  return null;
}
/** Does this order's description start with the work order number? SVC-1 is not SVC-10. */
export const namesJob = (order, jobNumber) => !!order.description?.startsWith(jobNumber) && !/^\d/.test(order.description.slice(jobNumber.length));
export const isCanceled = (order) => statusFrom({ ...order, lines: order.lines ?? [] }) === "Cancelled";
