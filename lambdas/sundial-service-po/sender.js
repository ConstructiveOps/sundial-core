// Sending one PO, once, and settling what is left open (D-099, Phase 3).
//
// The attempt's put_started_at is the line that matters:
//   blank    the request never left. Any failure returns the PO to Draft.
//   stamped  the request may have landed. Only a clear refusal returns it to Draft; no clear
//            answer is Needs Check, and nothing sends it again until that is settled.
//
// It works through three things handed to it, so the hand-proof script can run the same code
// against BizRun with nothing written to Salesforce or Supabase:
//   acumatica (acumatica.js) · ledger (attempts.js) · records { mark, event, taken }

import { EVENTS } from "../../lib/service-activity.js";
import { PoError } from "./rules.js";
import { judge } from "./acumatica.js";
import { classify, differences, isCanceled, matchLines, namesJob, orderBody, statusFrom, PENDING_EMAIL } from "./orders.js";

export const STALE_MS = 5 * 60_000; // a run lasts 3 minutes at most, so after this nobody is working on it
export const MAX_WAIT_MS = 2 * 60_000; // a send that sat in the queue longer than this does not go
export const SEND_AGAIN_AFTER_MS = 10 * 60_000;
export const FIRST_LOOK_MS = 20_000;
const LOOK_NEEDS_MS = 60_000;

export function createSender({ acumatica, ledger, records, sleep, now = () => Date.now() }) {
  const iso = () => new Date(now()).toISOString();
  const age = (t) => now() - Date.parse(t);
  /** Twice, then given up on: catchUp() puts it right the next time the PO is looked at. */
  async function tryTwice(what, attempt, work) {
    for (let i = 0; i < 2; i++) {
      try {
        return { done: true, value: await work() };
      } catch (e) {
        if (e?.dbCode === "23505") throw e;
        console.error(`service-po ${what} failed:`, JSON.stringify({ po: attempt.vendor_ref, attempt: attempt.id, code: e?.code ?? e?.dbCode ?? e?.name ?? null }));
      }
    }
    return { done: false };
  }
  const mark = (attempt, fields, opts) => tryTwice("save", attempt, () => records.mark(attempt, fields, opts));

  const markDraft = (attempt, why) => mark(attempt, { Status__c: "Draft", Push_Status__c: "Failed", Push_Error__c: why });
  const markCheck = (attempt, why) => mark(attempt, { Status__c: "Pending Sync", Push_Status__c: "Needs Check", Push_Error__c: `${why} It may or may not be in Acumatica.` });
  const markSent = (attempt, order) => mark(attempt, { Status__c: "Synced", Push_Status__c: "Sent", Push_Error__c: null, Acumatica_PO_Id__c: order.orderNumber, Acumatica_PO_Guid__c: order.id ?? null });

  /** It never left: back to Draft. False when a run has already begun to send it (or it is settled). */
  async function toDraft(attempt, why) {
    const { value: row } = await tryTwice("settle", attempt, () => ledger.settle(attempt.id, ["sending"], { outcome: "rejected", error: why }, { unstamped: true }));
    if (!row) return false;
    await markDraft(attempt, `${why} Nothing was sent.`);
    await records.event(attempt, EVENTS.PO_NOT_SENT);
    return true;
  }

  async function toCheck(attempt, why, httpStatus = null) {
    const { value: row } = await tryTwice("settle", attempt, () => ledger.settle(attempt.id, ["sending"], { outcome: "unknown", error: why, http_status: httpStatus, finished_at: null }));
    if (!row) return null;
    await markCheck(attempt, why);
    await records.event(attempt, EVENTS.PO_NEEDS_CHECK);
    return row;
  }

  /** Write what the live order says next to what we sent. */
  async function compare(attempt, live, { refresh = false } = {}) {
    const off = differences(attempt.sent, live, { refresh });
    if (!refresh && live.status === PENDING_EMAIL) off.unshift("Acumatica is set to email this order to the vendor");
    const status = statusFrom(live);
    if (!status) off.push(`its status in Acumatica is ${live.status ?? "blank"}, which Sundial does not know`);
    const canceled = status === "Cancelled";
    const differs = off.length > 0 && !canceled;
    await mark(attempt, {
      ...(status ? { Status__c: status } : {}),
      Push_Status__c: differs ? "Changed in Acumatica" : "Sent",
      Push_Error__c: differs ? `In Acumatica: ${off.join("; ")}.`.slice(0, 4000) : null,
      Acumatica_Status__c: live.status, Acumatica_Synced_At__c: iso(),
      ...(live.total === null ? {} : { Acumatica_Total__c: live.total, ...(canceled ? {} : { Total_Amount__c: live.total }) }),
    }, { sentLines: matchLines(attempt.sent.lines, live.lines) });
    return { status, differences: canceled ? [] : off };
  }

  /** It exists, and this is its number: save that first, then read it back and compare. */
  async function finish(attempt, order, { outcome, settledBy = null, httpStatus = null }) {
    let saved;
    try {
      saved = await tryTwice("settle", attempt, () => ledger.settle(attempt.id, ["sending", "unknown"], { outcome, order_nbr: order.orderNumber, order_guid: order.id ?? null, settled_by: settledBy, error: null, ...(httpStatus ? { http_status: httpStatus } : {}) }));
    } catch {
      throw new PoError(409, "ORDER_TAKEN", "That order already belongs to another purchase order in Sundial.");
    }
    if (saved.done && !saved.value) return { result: "not_ours" };
    if (!saved.done) console.error("service-po: CREATED BUT NOT SAVED:", JSON.stringify({ po: attempt.vendor_ref, orderNumber: order.orderNumber }));
    await markSent(attempt, order);
    await records.event(attempt, EVENTS.PO_SENT, { orderNumber: order.orderNumber, ...(outcome === "adopted" ? { found: true } : {}) });
    let live = null;
    try {
      live = await acumatica.byNumber(order.orderNumber);
    } catch { /* said below */ }
    if (!live) {
      await mark(attempt, { Push_Error__c: "It is in Acumatica, but it could not be read back to check it. Refresh it." });
      return { result: outcome, orderNumber: order.orderNumber, checked: false };
    }
    return { result: outcome, orderNumber: order.orderNumber, checked: true, live, ...(await compare(attempt, live)) };
  }

  /** Search for the order of a lost answer. One exact match is taken; anything else is a person's. */
  async function look(attempt, by = null) {
    const { vendorId, jobNumber } = attempt.sent;
    const verdict = judge(await acumatica.byVendorRef(attempt.vendor_ref, vendorId));
    const note = (r) => ledger.noteLook(attempt.id, r).catch(() => {});
    if (verdict.result === "one") {
      await note("found");
      const done = await finish(attempt, verdict.order, { outcome: "adopted", settledBy: by ?? "automatic" });
      return { result: "found", orders: [], done };
    }
    const orders = verdict.orders.map((o) => ({ ...o, matchedBy: "vendorRef" }));
    if (verdict.result === "none") {
      // Finance may have billed it already, which overwrites VendorRef. Shown, never taken.
      const since = new Date(Date.parse(attempt.put_started_at) - 5 * 60_000).toISOString();
      const others = (await acumatica.byWorkOrder(jobNumber, vendorId, since)).filter((o) => !orders.some((x) => x.orderNumber === o.orderNumber));
      const taken = await records.taken(others.map((o) => o.orderNumber));
      orders.push(...others.filter((o) => !taken.has(o.orderNumber)).map((o) => ({ ...o, matchedBy: "workOrder" })));
    }
    await note(verdict.result === "none" && orders.length ? "possible" : verdict.result);
    return { result: verdict.result === "none" && orders.length ? "possible" : verdict.result, orders };
  }

  /** The background run: at most one PUT. */
  async function run(attempt, remaining = () => Infinity) {
    if (attempt.outcome !== "sending" || attempt.put_started_at) return { result: "not_ours" };
    const back = async (why) => ({ result: (await toDraft(attempt, why)) ? "draft" : "not_ours", why });
    if (age(attempt.started_at) > MAX_WAIT_MS) return back("It waited too long to start.");

    let vendor;
    try {
      vendor = await acumatica.vendor(attempt.sent.vendorId);
    } catch {
      return back("Acumatica could not be reached to check the vendor.");
    }
    if (!vendor) return back("The vendor is not in Acumatica.");
    if (!vendor.active) return back(`The vendor is ${vendor.status ?? "not active"} in Acumatica.`);
    // Nothing we send may email a vendor. Not being able to tell is a no.
    if (vendor.emails !== false) return back(vendor.emails ? "Acumatica emails orders to this vendor." : "Acumatica did not say whether it emails orders to this vendor.");

    let answer;
    let taken = false;
    try {
      answer = await acumatica.create(orderBody(attempt.sent), async () => {
        if (!(await ledger.stamp(attempt.id))) {
          taken = true;
          throw new Error("another run is sending it");
        }
      });
    } catch {
      return taken ? { result: "not_ours" } : back("Acumatica sign-in failed, or the send could not be recorded.");
    }

    const verdict = classify(answer);
    if (verdict.outcome === "created") return finish(attempt, verdict.order, { outcome: "sent", httpStatus: answer.status });
    if (verdict.outcome === "refused") {
      const { value: row } = await tryTwice("settle", attempt, () => ledger.settle(attempt.id, ["sending"], { outcome: "rejected", error: verdict.why, http_status: answer.status }));
      if (row) {
        await markDraft(attempt, verdict.why);
        await records.event(attempt, EVENTS.PO_NOT_SENT);
      }
      return { result: "refused", why: verdict.why };
    }
    const open = await toCheck(attempt, verdict.why, answer.status);
    if (!open || remaining() < FIRST_LOOK_MS + LOOK_NEEDS_MS) return { result: "check", why: verdict.why };
    await sleep(FIRST_LOOK_MS);
    try {
      const found = await look(open);
      if (found.result === "found") return { ...found.done, result: "adopted" };
    } catch (e) {
      console.error("service-po first look failed:", e?.message || String(e));
    }
    return { result: "check", why: verdict.why };
  }

  /** What a person decides about a lost answer. */
  async function resolve(attempt, { action, orderNumber, confirm, ruledOut = [], by }) {
    const show = (o) => ({ orderNumber: o.orderNumber, status: o.status, date: o.date, total: o.total, description: o.description, vendorRef: o.vendorRef, matchedBy: o.matchedBy, canceled: isCanceled(o) });
    if (action === "adopt") {
      const live = orderNumber ? await acumatica.byNumber(String(orderNumber)) : null;
      const ours = live && !isCanceled(live) && live.vendorId === attempt.sent.vendorId && (live.vendorRef === attempt.vendor_ref || namesJob(live, attempt.sent.jobNumber));
      if (!ours) throw new PoError(409, "ORDER_NOT_A_MATCH", "That order is not this purchase order: its vendor, and its reference or work order number, must match.");
      if ((await records.taken([live.orderNumber])).size) throw new PoError(409, "ORDER_TAKEN", "That order already belongs to another purchase order in Sundial.");
      await finish(attempt, live, { outcome: "adopted", settledBy: by });
      return { result: "found", orders: [] };
    }
    const looked = await look(attempt, by);
    const out = { result: looked.result, orders: looked.orders.map(show) };
    if (action === "look" || looked.result === "found") return out;

    // not_there: a person says it is not in Acumatica, so it may be sent again.
    if (confirm !== true) throw new PoError(400, "CONFIRM_REQUIRED", "Confirm that you looked in Acumatica and it is not there.", out);
    if (looked.result === "several") throw new PoError(409, "ORDERS_FOUND", "Acumatica holds orders with this number. Pick one.", out);
    const open = looked.orders.filter((o) => !ruledOut.includes(o.orderNumber));
    if (open.length) throw new PoError(409, "ORDERS_FOUND", "Acumatica holds orders that may be this one. Pick one, or rule each one out.", out);
    if (age(attempt.put_started_at) < SEND_AGAIN_AFTER_MS) {
      throw new PoError(409, "TOO_SOON", "Wait 10 minutes after the send: it may still arrive.", { canSendAgainAt: new Date(Date.parse(attempt.put_started_at) + SEND_AGAIN_AFTER_MS).toISOString() });
    }
    const row = await ledger.settle(attempt.id, ["unknown"], { outcome: "not_found", settled_by: by });
    if (!row) throw new PoError(409, "NOTHING_TO_SETTLE", "This purchase order is not waiting for a check. Reload it.");
    await markDraft(attempt, `${by ?? "Someone"} confirmed it is not in Acumatica. It may be sent again.`);
    await records.event(attempt, EVENTS.PO_NOT_SENT, { confirmed: true });
    return { result: "not_there", orders: [] };
  }

  /** Read a sent PO back, by its order number: an overwritten VendorRef changes nothing. */
  async function refresh(attempt, po) {
    const live = await acumatica.byNumber(po.Acumatica_PO_Id__c);
    if (!live) throw new PoError(409, "ORDER_NOT_FOUND", "Acumatica has no order with that number. Nothing was changed.");
    const out = await compare(attempt, live, { refresh: true });
    if (out.status && out.status !== po.Status__c) await records.event(attempt, EVENTS.PO_REFRESHED, { status: out.status });
    return out;
  }

  /** Does the PO's own record say something its newest attempt no longer does? */
  function isBehind(po, a) {
    if (!a || po.Status__c === "Cancelled") return false;
    if (a.outcome === "sending") return a.put_started_at ? age(a.put_started_at) > STALE_MS : age(a.started_at) > STALE_MS;
    if (a.outcome === "unknown") return po.Push_Status__c !== "Needs Check";
    if (a.outcome === "sent" || a.outcome === "adopted") return !po.Acumatica_PO_Id__c;
    return po.Status__c === "Pending Sync"; // rejected, not_found
  }
  /** Put it right. True when something was written. */
  async function catchUp(po, a) {
    if (!isBehind(po, a)) return false;
    if (a.outcome === "sending") return a.put_started_at ? !!(await toCheck(a, "The send stopped before an answer came.")) : toDraft(a, "The send stopped before it started.");
    if (a.outcome === "unknown") return (await markCheck(a, a.error ?? "No clear answer came.")).done;
    if (a.outcome === "rejected" || a.outcome === "not_found") return (await markDraft(a, a.error ?? "It was not sent.")).done;
    return (await markSent(a, { orderNumber: a.order_nbr, id: a.order_guid })).done;
  }

  return { run, toDraft, resolve, refresh, isBehind, catchUp };
}
