// The one material rule (D-099) and the proof that with no purchase orders nothing moved: the
// job costing card and the dashboards' gross margin against frozen copies of their pre-D-099
// arithmetic, over random work orders, to the last digit.
import test from "node:test";
import assert from "node:assert/strict";
import { materialRule, poCounts, PO_COUNTING_STATUSES } from "./service-material.js";
import { jobCosting } from "../lambdas/sundial-service-estimate/labor.js";
import { METRICS, NotAvailable } from "./dashboard-metrics.js";

test("which POs count: Status alone; amounts are net and summed to the cent", () => {
  assert.deepEqual([...PO_COUNTING_STATUSES], ["Synced", "Received", "Paid", "Closed"]);
  for (const s of ["Draft", "Pending Sync", "Cancelled", "", null, undefined]) assert.equal(poCounts(s), false, String(s));
  const r = materialRule([
    { id: "A", status: "Synced", net: "0.10" }, { id: "B", status: "Paid", net: 0.2 }, { id: "C", status: "Draft", net: 999 }, { id: "D", status: "Closed", net: null },
  ]);
  assert.equal(r.poCost, 0.3);
  assert.equal(r.covers("A"), true);
  assert.equal(r.covers("C"), false, "a draft covers nothing");
  assert.equal(r.covers(null), false);
  assert.equal(r.unitMaterial("A", 50), 0);
  assert.equal(r.unitMaterial("C", 50), 50);
  assert.equal(r.unitMaterial(null, "12.5"), 12.5);
  assert.deepEqual(r.uncovered(["A", "A", null]), { count: 2, cost: 0.2 });
});

const line = (o) => ({ Stage__c: "Approved", Source__c: "Price book", Quantity__c: 1, ...o });
const cost = (pos, lines) => jobCosting({ lines, pos, invoiceTotal: 1500, burdenPercent: 0 });

test("D-099's worked example: a 450 PO covering the 400 line + a 60 PO covering nothing → material 510, cost 710, 52.7%", () => {
  const lines = [line({ Unit_Material_Cost__c: 400, Covered_By_PO__c: "P1" }), line({ Unit_Labor_Cost__c: 200 })];
  const c = cost([{ id: "P1", status: "Synced", net: 450 }, { id: "P2", status: "Synced", net: 60 }], lines);
  assert.deepEqual([c.materialCost, c.lineMaterialCost, c.poCost, c.totalCost, c.margin, c.marginPercent], [510, 0, 510, 710, 790, 52.7]);
});

test("the cases: covers nothing, draft, cancelled, credits, several lines, changed, removed", () => {
  const covered = (o = {}) => line({ Quantity__c: 2, Unit_Material_Cost__c: 100, Unit_Labor_Cost__c: 10, Covered_By_PO__c: "P1", ...o });
  const m = (pos, lines) => cost(pos, lines).materialCost;
  assert.equal(m([{ id: "P1", status: "Paid", net: 75 }], [line({ Unit_Material_Cost__c: 60 })]), 135, "covers no line: the full net");
  assert.equal(m([{ id: "P1", status: "Draft", net: 75 }], [covered()]), 200, "draft: zero, the line keeps its own");
  assert.equal(m([{ id: "P1", status: "Cancelled", net: 75 }], [covered()]), 200);
  assert.equal(m([{ id: "P1", status: "Received", net: 450 - 50 }], [covered()]), 400, "credits are already in the net");
  assert.equal(m([{ id: "P1", status: "Received", net: 300 }], [covered(), covered(), covered()]), 300, "one PO, three lines: once");
  assert.equal(m([{ id: "P1", status: "Received", net: 300 }], [covered({ Quantity__c: 9, Unit_Material_Cost__c: 999 })]), 300, "the line changed later");
  assert.equal(m([{ id: "P1", status: "Received", net: 300 }], [covered({ Stage__c: "Removed" })]), 300, "the line removed later: the PO was still bought");
  assert.equal(cost([{ id: "P1", status: "Received", net: 300 }], [covered()]).laborLineCost, 20, "a covered line's labor still counts");
  assert.equal(m([{ id: "P1", status: "Synced", net: 1 }], [covered({ Covered_By_PO__c: "ELSEWHERE" })]), 201, "a PO not in view covers nothing");
});

// --- no POs = the old numbers, exactly ------------------------------------------------------
// Frozen copies of the pre-D-099 arithmetic (master cffa419). Never "tidy" them.
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;
const oldMaterial = (lines) => cents(lines.filter((l) => l.Stage__c !== "Removed").reduce((s, l) => s + (Number(l.Quantity__c) || 0) * (Number(l.Unit_Material_Cost__c) || 0), 0));
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
function oldMargin(rows) {
  let revenue = 0, costedRevenue = 0, c = 0;
  for (const x of rows) {
    const total = num(x["line.line_total"]) ?? 0;
    const labor = num(x["line.unit_labor_cost"]) ?? 0;
    const material = num(x["line.unit_material_cost"]) ?? 0;
    revenue += total;
    if (labor === 0 && material === 0) continue;
    costedRevenue += total;
    c += (num(x["line.quantity"]) ?? 1) * (labor + material);
  }
  if (revenue <= 0) return "NO_DENOMINATOR";
  if ((revenue - costedRevenue) / revenue > 0.2) return "LOW_COVERAGE";
  return { cost: c, costedRevenue, revenue };
}
let seed = 20261228;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const money = () => pick([null, 0, Math.round(rnd() * 100000) / 100, Math.round(rnd() * 100000) / 100, Math.round(rnd() * 100000) / 100]);
const PERIOD = { current: { from: "2026-12-01", to: "2026-12-31" }, compare: null };
const ctxOf = (lines, pos = []) => ({ anyCountingPo: async () => pos.length > 0, fetchRows: async (def) => (def.type === "service_pos" ? pos : lines) });
const margin = (lines, pos) => METRICS["service.gross_margin"].compute(ctxOf(lines, pos), PERIOD, {}).catch((e) => { if (e instanceof NotAvailable) return e.code; throw e; });

test("no POs: 5,000 random work orders cost exactly what they did", () => {
  for (let i = 0; i < 5000; i++) {
    const lines = Array.from({ length: Math.floor(rnd() * 9) }, () => line({ Quantity__c: pick([null, 0, 1, 2, 1.75, 0.3333]), Unit_Material_Cost__c: money(), Unit_Labor_Cost__c: money(), Stage__c: pick(["Approved", "Proposed", "Removed"]), Source__c: pick(["Time", "Price book"]) }));
    const calls = [{ cost: money(), costHours: 1, costRate: 1 }];
    const c = jobCosting({ lines, calls, invoiceTotal: 1000, burdenPercent: 80 });
    assert.equal(c.materialCost, oldMaterial(lines));
    assert.equal(c.totalCost, cents(oldMaterial(lines) + c.laborLineCost + c.techLaborCost));
    assert.equal(c.poCost, 0);
  }
});

test("no POs: 3,000 random periods have exactly the margin they had", async () => {
  let shown = 0;
  for (let i = 0; i < 3000; i++) {
    const lines = Array.from({ length: Math.floor(rnd() * 12) }, () => ({ "line.line_total": money(), "line.quantity": pick([null, 1, 2, 1.75]), "line.unit_labor_cost": money(), "line.unit_material_cost": money(), "line.covered_by_po_sf_id": null }));
    const was = oldMargin(lines);
    const is = await margin(lines);
    if (typeof was === "string") { assert.equal(is, was); continue; }
    shown++;
    assert.equal(is.value, round(((was.costedRevenue - was.cost) / was.costedRevenue) * 100, 1));
    assert.equal(is.detail.cost, round(was.cost));
    assert.deepEqual([is.detail.poCount, is.detail.poCost, is.detail.uncoveredPos, is.detail.uncoveredPoCost], [0, 0, 0, 0]);
  }
  assert.ok(shown > 500, String(shown));
});

test("margin with POs: a covered line counts as costed (it can bring a period back over the 20% limit); an uncovered PO only lowers it and is counted in the detail", async () => {
  const L = (total, labor, material, po = null) => ({ "line.line_total": total, "line.quantity": 1, "line.unit_labor_cost": labor, "line.unit_material_cost": material, "line.covered_by_po_sf_id": po });
  const P = (id, status, net) => ({ _records: { po: { sfId: id } }, "po.status": status, "po.net_amount": net });
  const lines = [L(600, 100, 200), L(400, null, null, "P1")];
  assert.equal(await margin(lines, []), "LOW_COVERAGE", "40% of the revenue has no cost");
  const a = await margin(lines, [P("P1", "Synced", 100)]);
  assert.equal(a.value, 60); // 1000 − 300 − 100
  assert.equal(a.coverage.ratio, 1);
  assert.deepEqual([a.detail.poCount, a.detail.poCost, a.detail.uncoveredPos, a.detail.uncoveredPoCost], [1, 100, 0, 0]);
  const b = await margin(lines, [P("P1", "Synced", 100), P("P2", "Paid", 50), P("P3", "Closed", 25.5)]);
  assert.equal(b.value, 52.5); // rounds 52.45
  assert.deepEqual([b.detail.poCount, b.detail.uncoveredPos, b.detail.uncoveredPoCost], [3, 2, 75.5]);
  assert.equal(await margin([L(600, 100, 200), L(400, null, null)], [P("P2", "Paid", 50)]), "LOW_COVERAGE", "an uncovered PO never hides a gap");
});
