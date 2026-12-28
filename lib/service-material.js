// lib/service-material.js — a work order's MATERIAL cost once purchase orders exist (D-099). PURE.
//
// The ONE rule, shared by the job costing card (sundial-service-estimate labor.js) and the
// dashboards' gross margin (lib/dashboard-metrics.js, D-094):
//
//   material = the net amount of every PO that COUNTS
//            + the material cost of the lines no counting PO covers.
//
//   - Status__c alone decides whether a PO counts (PO_COUNTING_STATUSES). Draft, Pending Sync
//     and Cancelled are zero, and a line such a PO covers keeps its own material cost.
//   - Net_Amount__c is already total − credits.
//   - A PO counts ONCE, however many lines it covers, and in full when it covers none.
//   - A covered line's material is zero while its PO counts, whatever the line's quantity or
//     cost becomes. Its LABOR cost is not this file's business: each caller keeps its own.
//
// This file answers per line and per PO and does NOT total the lines: the two callers read a
// blank quantity differently (card: 0, margin: 1) and round at different points, so with no POs
// each keeps the exact arithmetic it had before D-099.

/** The PO statuses whose cost counts (D-099). Nothing else decides it — never Push_Status__c. */
export const PO_COUNTING_STATUSES = Object.freeze(["Synced", "Received", "Paid", "Closed"]);
export const poCounts = (status) => PO_COUNTING_STATUSES.includes(status);

const toCents = (n) => Math.round((Number(n) || 0) * 100);

/**
 * @param {Array<{ id: string, status: string, net: number|string|null }>} pos  the POs in view
 * @returns {{ counting: object[], poCost: number, covers: (poId) => boolean,
 *             unitMaterial: (poId, ownUnitCost) => number,
 *             uncovered: (coveredByIds: Iterable) => { count: number, cost: number } }}
 *   covers(poId)            is a line with this Covered By PO covered by a PO that counts?
 *   unitMaterial(poId, c)   the line's effective unit material cost: 0 when covered, else its own
 *   uncovered(ids)          the counting POs that none of these lines point at
 */
export function materialRule(pos = []) {
  const counting = pos.filter((p) => poCounts(p.status));
  const ids = new Set(counting.map((p) => p.id));
  const total = (xs) => xs.reduce((s, p) => s + toCents(p.net), 0) / 100;
  const covers = (poId) => Boolean(poId) && ids.has(poId);
  return {
    counting,
    poCost: total(counting),
    covers,
    unitMaterial: (poId, ownUnitCost) => (covers(poId) ? 0 : Number(ownUnitCost) || 0),
    uncovered(coveredByIds) {
      const used = new Set(coveredByIds);
      const free = counting.filter((p) => !used.has(p.id));
      return { count: free.length, cost: total(free) };
    },
  };
}
