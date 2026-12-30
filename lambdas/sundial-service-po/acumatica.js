// The only file of this Lambda that talks to Acumatica (D-099, Phase 3). Reads, and one send.
//
// Every search is compared again here: a filter Acumatica ignores would otherwise hand back
// somebody else's order (it happened with a Description filter, commission runbook, Step 7).

import { getAcumaticaEntity, sendAcumaticaOnce } from "../../lib/acumatica.js";
import { readOrder, isCanceled, namesJob } from "./orders.js";

export const READ_TIMEOUT_MS = 12_000;
export const SEND_TIMEOUT_MS = 45_000;
const HEADER = "OrderNbr,Type,Status,VendorID,VendorRef,Description,Date,OrderTotal";
const quote = (v) => `'${String(v ?? "").replace(/'/g, "''")}'`;
const av = (v) => (v && typeof v === "object" && "value" in v ? v.value : v);
const str = (v) => String(av(v) ?? "").trim();
/** A field by name, whatever its capitals. Undefined when Acumatica did not send it. */
const field = (row, name) => av(row?.[Object.keys(row ?? {}).find((k) => k.toLowerCase() === name.toLowerCase())]);

export class AcumaticaReadError extends Error {
  constructor(what, status) {
    super(`Acumatica ${what} read failed: ${status ?? "no answer"}`);
    this.code = "ACUMATICA_READ_FAILED";
    this.acuStatus = status ?? null;
  }
}

export function createAcumatica({ get = getAcumaticaEntity, send = sendAcumaticaOnce } = {}) {
  async function read(entity, query) {
    let res;
    try {
      res = await get(entity, query, { timeoutMs: READ_TIMEOUT_MS });
    } catch (e) {
      console.error(`service-po Acumatica ${entity} read:`, e?.name || "error", e?.acuStatus ?? "");
      throw new AcumaticaReadError(entity, e?.acuStatus);
    }
    if (!res?.ok || res.data == null) throw new AcumaticaReadError(entity, res?.status);
    return Array.isArray(res.data) ? res.data : [res.data];
  }
  const orders = async (query) => (await read("PurchaseOrder", query)).map(readOrder).filter((o) => o.type === "Normal");

  return {
    /** The vendor, live; null when there is none. emails / prints: true, false, or null when Acumatica did not say. */
    async vendor(vendorId) {
      const row = (await read("Vendor", { $filter: `VendorID eq ${quote(vendorId)}` })).find((r) => str(r?.VendorID) === vendorId);
      if (!row) return null;
      const flag = (name) => { const v = field(row, name); return typeof v === "boolean" ? v : null; };
      return { vendorId, name: str(row.VendorName) || null, status: str(row.Status) || null, active: str(row.Status).toLowerCase() === "active", emails: flag("SendOrdersbyEmail"), prints: flag("PrintOrders") };
    },

    /** One order with its lines, by number; null when there is none. */
    async byNumber(orderNumber) {
      const hits = (await orders({ $filter: `OrderNbr eq ${quote(orderNumber)}`, $expand: "Details" })).filter((o) => o.orderNumber === orderNumber);
      if (hits.length > 1) throw new AcumaticaReadError("PurchaseOrder (two orders with one number)", null);
      return hits[0] ?? null;
    },

    /** Orders carrying our PO number, for this vendor. Works until finance enters the bill. */
    async byVendorRef(vendorRef, vendorId) {
      const rows = await orders({ $filter: `VendorRef eq ${quote(vendorRef)} and VendorID eq ${quote(vendorId)}`, $select: HEADER });
      return rows.filter((o) => o.vendorRef === vendorRef && o.vendorId === vendorId);
    },

    /** This vendor's orders changed since the send whose Description starts with the work order number. */
    async byWorkOrder(jobNumber, vendorId, since) {
      const rows = await orders({ $filter: `VendorID eq ${quote(vendorId)} and LastModifiedDateTime gt datetimeoffset${quote(since)}`, $select: HEADER });
      return rows.filter((o) => o.vendorId === vendorId && namesJob(o, jobNumber));
    },

    /** One PUT, never repeated. beforeSend runs after sign-in, just before it leaves. */
    create: (body, beforeSend, timeoutMs = SEND_TIMEOUT_MS) => send("PurchaseOrder", body, { query: { $expand: "Details" }, timeoutMs, beforeSend }),
  };
}

/** What the VendorRef search says: exactly one live order, several, or none (canceled ones are listed). */
export function judge(found) {
  const live = found.filter((o) => !isCanceled(o));
  return live.length === 1 ? { result: "one", order: live[0] } : { result: live.length ? "several" : "none", orders: found };
}
