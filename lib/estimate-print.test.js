// The hidden markup on printed documents, and the printed estimate's fingerprint (D-072 am. 24).
// Every record here is made up. Run: node --test lib/estimate-print.test.js

import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { spreadMarkup, estimateFingerprint, toCents } from "./estimate-print.js";
import { buildEstimateModel, buildInvoiceModel, renderEstimateDocument } from "./estimate-document.js";
import { renderEstimatePdf } from "./estimate-pdf.js";
import { buildJobReportModel, renderJobReportDocument } from "./job-report-document.js";
import { buildPhotoReportModel, renderPhotoReportDocument } from "./photo-report-document.js";
import { computeTotals, lineFromRecord, estimateFromRecord } from "../lambdas/sundial-service-estimate/totals.js";

/** Every text string drawn in the PDF (the same reader as invoice-document.test.js). */
function pdfText(bytes) {
  const raw = Buffer.from(bytes);
  const out = [];
  let at = 0;
  for (;;) {
    const s = raw.indexOf("stream", at, "latin1");
    if (s < 0) break;
    let start = s + 6;
    if (raw[start] === 0x0d) start++;
    if (raw[start] === 0x0a) start++;
    const e = raw.indexOf("endstream", start, "latin1");
    if (e < 0) break;
    let body = raw.subarray(start, e);
    try {
      body = inflateSync(body);
    } catch {
      /* not compressed, or not a content stream */
    }
    for (const m of body.toString("latin1").matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) out.push(new TextDecoder("windows-1252").decode(Buffer.from(m[1], "hex")));
    at = e + 9;
  }
  return out.join("\n");
}
/** Run fn with console.warn recorded. */
function warnings(fn) {
  const real = console.warn;
  const said = [];
  console.warn = (...a) => said.push(a.join(" "));
  try {
    return { result: fn(), said };
  } finally {
    console.warn = real;
  }
}
const dollars = (s) => toCents(String(s).replace(/[$,]/g, ""));
const amountOf = (m, label) => m.totalRows.find((r) => r.label === label)?.amount;

// --- a markup, computed by the real totals.js --------------------------------------------------
const LINES = [
  { Id: "L1", Description__c: "Rewire the array", Kind__c: "Labor", Quantity__c: 1, Unit_Price__c: 200, Line_Total__c: 200, Stage__c: "Approved" },
  { Id: "L2", Description__c: "Rail clamp", Kind__c: "Material", Quantity__c: 3, Unit_Price__c: 40, Line_Total__c: 120, Stage__c: "Approved" },
  { Id: "L3", Description__c: "Taken off", Kind__c: "Labor", Quantity__c: 1, Unit_Price__c: 999, Line_Total__c: 999, Stage__c: "Removed" },
];
const JOB = { Id: "JOB1", Name: "SVC-90001", Sundial_Customer__c: "CUS1", Customer_Name_at_Creation__c: "Pat Example", Address_at_Creation__c: "1 Test St, Mesa, AZ 85201" };
function priced(markupType, markupValue, lines = LINES) {
  const est = { Name: "EST-90001", Version__c: 1, Scope_Summary__c: "Fix it.", Tax_Jurisdiction__c: "Mesa", Tax_Rate__c: 8.6, Discount_Scope__c: "Both", Discount_Type__c: "Percent", Discount_Value__c: 10, Markup_Type__c: markupType, Markup_Value__c: markupValue };
  const totals = computeTotals(lines.map(lineFromRecord), estimateFromRecord(est, { categoryRates: { RETAIL: 8.6, LABSERV: 0 }, billToType: "Customer" }));
  Object.assign(est, totals.fields);
  const invoice = { Name: "SVC-90001", Status__c: "Issued", Subtotal__c: totals.subtotal, Discount_Amount__c: totals.discountAmount, Tax_Rate__c: 8.6, Tax_Amount__c: totals.taxAmount, Total__c: totals.total, Paid_Amount__c: 0, Issued_At__c: "2026-12-01T17:00:00Z" };
  return { est, totals, invoice, lines };
}
const CASES = [
  { name: "10% markup", args: ["Percent", 10], markup: 28.8, rows: [["$218.00", "$218.00"], ["$43.60", "$130.80"]], subtotal: "$348.80", tax: "$10.22", total: "$327.02" },
  { name: "$25 flat markup", args: ["Amount", 25], markup: 25, rows: [["$215.63", "$215.63"], ["", "$129.37"]], subtotal: "$345.00", tax: "$10.09", total: "$323.09" },
];

for (const c of CASES) {
  test(`${c.name}, discount, tax, quantity 3: the page, PDF, invoice, job report and photo report add up and show no markup`, async () => {
    const { est, totals, invoice, lines } = priced(...c.args);
    assert.equal(totals.markupAmount, c.markup, "totals.js is unchanged");
    const estimateDoc = renderEstimateDocument({ estimate: est, lines, totals, options: { mode: "customer" } });
    const invoiceModel = buildInvoiceModel({ invoice, job: JOB, estimate: est, lines, payments: [] });
    const args = { job: JOB, invoice, lines, payments: [], estimate: est };
    const jobReport = buildJobReportModel({ ...args, report: { sections: [], receipt: true, intro: "" } });
    const photoReport = buildPhotoReportModel({ ...args, report: { cover: { title: "", scope: "", coverPhotoKey: null }, sections: [], receipt: true } });

    for (const [where, m] of [["estimate", estimateDoc.model], ["invoice", invoiceModel], ["job report", jobReport.receipt], ["photo report", photoReport.receipt]]) {
      assert.deepEqual(m.rows.map((r) => [r.unit, r.amount]), c.rows, where);
      assert.equal(amountOf(m, "Subtotal"), c.subtotal, where);
      assert.equal(amountOf(m, "Discount"), "-$32.00", where);
      assert.equal(amountOf(m, "Total tax"), c.tax, where);
      assert.equal(amountOf(m, "Total"), c.total, where);
      assert.equal(m.rows.reduce((sum, r) => sum + dollars(r.amount), 0), dollars(c.subtotal), `${where}: lines = Subtotal`);
      assert.equal(dollars(c.subtotal) + dollars("-$32.00") + dollars(c.tax), dollars(c.total), `${where}: Subtotal - discount + tax = Total`);
    }
    const seen = {
      page: estimateDoc.html,
      "estimate PDF": pdfText(await renderEstimatePdf(estimateDoc.model)),
      "invoice page": renderEstimateDocument({ model: invoiceModel }).html,
      "invoice PDF": pdfText(await renderEstimatePdf(invoiceModel)),
      "job report": renderJobReportDocument({ model: jobReport }).html,
      "photo report": renderPhotoReportDocument({ model: photoReport }).html,
    };
    for (const [where, text] of Object.entries(seen)) {
      assert.ok(text.includes(c.rows[1][1]) && text.includes(c.total), `${where} prints the shared amounts`);
      for (const hidden of ["$200.00", "$120.00", "$40.00", "$320.00", `$${c.markup.toFixed(2)}`]) assert.ok(!text.includes(hidden), `${where} shows ${hidden}`);
      assert.ok(!/markup/i.test(text), `${where} says markup`);
    }
  });
}

test("spreadMarkup: $0 and credit lines stay as typed; no positive line → the first; no lines → the Subtotal alone; always exact", () => {
  const go = (amounts, markup, q = 1) => {
    const subtotal = amounts.reduce((a, b) => a + b, 0);
    return spreadMarkup({ lines: amounts.map((amount) => ({ amount, quantity: q })), subtotal, discount: 0, tax: 0, total: subtotal + markup });
  };
  assert.deepEqual(go([10000, 0, -2500], 750), { status: "spread", subtotal: 8250, lines: [{ amount: 10750, unit: 10750 }, null, null] });
  assert.deepEqual(go([0, 0], 5000), { status: "spread", subtotal: 5000, lines: [{ amount: 5000, unit: 5000 }, null] });
  assert.deepEqual(go([], 5000), { status: "spread", subtotal: 5000, lines: [] });
  assert.deepEqual(go([100, 100, 100], 100).lines.map((l) => l.amount), [134, 133, 133], "the odd cent goes to the earlier line");
  // Fractional quantity: 2.5 × $44.00 is a whole-cent price, 1.75 of the same amount is not.
  assert.equal(go([10000], 1000, 2.5).lines[0].unit, 4400);
  assert.equal(go([10000], 1000, 1.75).lines[0].unit, null);
  assert.equal(go([10000], 1000, 0).lines[0].unit, null);
  for (let i = 1; i < 400; i++) {
    const amounts = [i * 37, i * 101 + 1, 0, 9999999 * i, -i];
    const r = go(amounts, i * 13 + 1);
    assert.equal(r.lines.reduce((sum, l, k) => sum + (l ? l.amount : amounts[k]), 0), r.subtotal);
  }
});

test("a hidden unit price stays hidden, and a removed line gets no share", () => {
  const { est, totals, lines } = priced("Percent", 10, LINES.map((l) => (l.Id === "L1" ? { ...l, Show_Unit_Price__c: false } : l)));
  const m = buildEstimateModel({ estimate: est, lines, totals });
  assert.deepEqual(m.rows.map((r) => [r.unit, r.amount]), [["", "$218.00"], ["$43.60", "$130.80"]]);
});

// --- printed exactly as before (the same expected values pass on master's code, 2026-12-31) ------
const PLAIN = [
  { Description__c: "Truck roll", Quantity__c: 1, Unit_Price__c: 275, Line_Total__c: 275, Stage__c: "Approved" },
  { Description__c: "Fuse", Quantity__c: 3, Unit_Price__c: 12.35, Line_Total__c: 37.05, Stage__c: "Approved" },
];
const print = (m) => [...m.rows.map((r) => [r.description, r.qty, r.unit, r.amount]), ...m.totalRows.map((r) => [r.label, r.amount])];
const PLAIN_ROWS = [["Truck roll", "1", "$275.00", "$275.00"], ["Fuse", "3", "$12.35", "$37.05"]];

test("unchanged: no markup, on the estimate and the invoice", () => {
  const { result, said } = warnings(() => [
    buildEstimateModel({ estimate: { Name: "EST-1" }, lines: PLAIN, totals: { subtotal: 312.05, discountAmount: 12.05, markupAmount: 0, taxAmount: 3, total: 303 } }),
    buildInvoiceModel({ invoice: { Subtotal__c: 312.05, Discount_Amount__c: 12.05, Tax_Amount__c: 3, Total__c: 303 }, job: JOB, estimate: { Markup_Amount__c: 0 }, lines: PLAIN }),
  ]);
  const money = [["Subtotal", "$312.05"], ["Discount", "-$12.05"], ["Total tax", "$3.00"]];
  assert.deepEqual(print(result[0]), [...PLAIN_ROWS, ...money, ["Total", "$303.00"]]);
  assert.deepEqual(print(result[1]), [...PLAIN_ROWS, ...money, ["Total", "$303.00"], ["Balance due", "$303.00"]]);
  assert.deepEqual(said, []);
});

test("unchanged: an imported estimate with no markup whose Total does not follow (lines = Subtotal, Total ≠ Subtotal - discount + tax)", () => {
  for (const markupAmount of [0, undefined, null]) {
    const { result, said } = warnings(() => buildEstimateModel({ estimate: { Name: "EST-2" }, lines: PLAIN, totals: { subtotal: 312.05, discountAmount: 0, markupAmount, taxAmount: 0, total: 350 } }));
    assert.deepEqual(print(result), [...PLAIN_ROWS, ["Subtotal", "$312.05"], ["Total", "$350.00"]]);
    assert.deepEqual(said, []);
  }
});

test("unchanged: an imported invoice with no markup that does not add up, either way", () => {
  for (const [total, shown] of [[350, "$350.00"], [250, "$250.00"]]) {
    for (const estimate of [{ Name: "EST-3", Markup_Amount__c: 0 }, { Name: "EST-3" }, null]) {
      const { result, said } = warnings(() => buildInvoiceModel({ invoice: { Subtotal__c: 312.05, Total__c: total }, job: JOB, estimate, lines: PLAIN }));
      assert.deepEqual(print(result), [...PLAIN_ROWS, ["Subtotal", "$312.05"], ["Total", shown], ["Balance due", shown]]);
      assert.deepEqual(said, []);
    }
  }
});

test("a markup, but the lines do not add up to the stored Subtotal: printed as stored, one warning with the estimate number only", () => {
  const totals = { subtotal: 300, discountAmount: 0, markupAmount: 30, taxAmount: 0, total: 330 };
  const a = warnings(() => buildEstimateModel({ estimate: { Name: "EST-90002", Customer_Name_at_Creation__c: "Pat Example" }, lines: PLAIN, totals }));
  assert.deepEqual(print(a.result), [...PLAIN_ROWS, ["Subtotal", "$300.00"], ["Total", "$330.00"]]);
  const b = warnings(() => buildInvoiceModel({ invoice: { Subtotal__c: 300, Total__c: 330 }, job: JOB, estimate: { Name: "EST-90002", Markup_Amount__c: 30 }, lines: PLAIN }));
  assert.deepEqual(print(b.result), [...PLAIN_ROWS, ["Subtotal", "$300.00"], ["Total", "$330.00"], ["Balance due", "$330.00"]]);
  for (const said of [a.said, b.said]) {
    assert.equal(said.length, 1);
    assert.match(said[0], /EST-90002$/);
    assert.ok(!/Pat|\$|\d{3}\.\d/.test(said[0]));
  }
});

test("an invoice spreads its OWN frozen markup: the estimate's later one changes nothing on it", () => {
  const { est, invoice, lines } = priced("Percent", 10);
  const before = print(buildInvoiceModel({ invoice, job: JOB, estimate: est, lines }));
  assert.deepEqual(print(buildInvoiceModel({ invoice, job: JOB, estimate: { ...est, Markup_Amount__c: 500 }, lines })), before);
  // Issued with no markup, one added to the estimate afterward: nothing to share, no warning.
  const plain = { Subtotal__c: 312.05, Total__c: 312.05 };
  const { result, said } = warnings(() => buildInvoiceModel({ invoice: plain, job: JOB, estimate: { Name: "EST-4", Markup_Amount__c: 50 }, lines: PLAIN }));
  assert.deepEqual(print(result), [...PLAIN_ROWS, ["Subtotal", "$312.05"], ["Total", "$312.05"], ["Balance due", "$312.05"]]);
  assert.deepEqual(said, []);
});

// --- the fingerprint ----------------------------------------------------------------------------
test("fingerprint: every printed value changes it; status, version, dates, the new tag, payer and brand do not", () => {
  const base = () => ({
    estimate: { Name: "EST-5", Version__c: 2, Approved_Version__c: 1, Status__c: "Sent", Scope_Summary__c: "Fix it.", Deposit_Required__c: true, Tax_Jurisdiction__c: "Mesa", Tax_Rate__c: 8.6 },
    lines: PLAIN.map((l) => ({ ...l, Stage__c: "Proposed" })),
    totals: { subtotal: 312.05, discountAmount: 12.05, markupAmount: 0, taxAmount: 3, total: 303, depositAmount: 100 },
  });
  const fp = (change = () => {}, extra = {}) => {
    const a = base();
    change(a);
    return buildEstimateModel({ ...a, ...extra }).fingerprint;
  };
  const same = fp();
  assert.match(same, /^e1:[0-9a-f]{64}$/);
  const changes = {
    scope: (a) => (a.estimate.Scope_Summary__c = "Fix it twice."),
    description: (a) => (a.lines[0].Description__c = "Truck rolls"),
    quantity: (a) => (a.lines[1].Quantity__c = 4),
    "unit of measure": (a) => (a.lines[1].Unit_of_Measure__c = "Foot"),
    "unit price": (a) => (a.lines[1].Unit_Price__c = 12.36),
    "unit price hidden": (a) => (a.lines[1].Show_Unit_Price__c = false),
    amount: (a) => (a.lines[1].Line_Total__c = 37.06),
    order: (a) => a.lines.reverse(),
    "line removed": (a) => (a.lines[1].Stage__c = "Removed"),
    subtotal: (a) => (a.totals.subtotal = 312.06),
    discount: (a) => (a.totals.discountAmount = 12.06),
    tax: (a) => (a.totals.taxAmount = 3.01),
    "tax rate": (a) => (a.estimate.Tax_Rate__c = 8.7),
    jurisdiction: (a) => (a.estimate.Tax_Jurisdiction__c = "Gilbert"),
    total: (a) => (a.totals.total = 303.01),
    deposit: (a) => (a.totals.depositAmount = 100.01),
    "deposit dropped": (a) => (a.estimate.Deposit_Required__c = false),
  };
  const all = Object.entries(changes).map(([what, change]) => [what, fp(change)]);
  for (const [what, value] of all) assert.notEqual(value, same, what);
  assert.equal(new Set(all.map(([, v]) => v)).size, all.length, "each change has its own");

  assert.equal(fp((a) => Object.assign(a.estimate, { Status__c: "Approved", Version__c: 3, Approved_Version__c: 3, Last_Sent_At__c: "2026-12-30T10:00:00Z", Valid_Until__c: "2027-01-30", Bill_To_Name__c: "Someone" })), same);
  assert.equal(fp((a) => a.lines.forEach((l) => (l.Stage__c = "Approved"))), same, "the new tag goes away on approval");
  assert.equal(fp(() => {}, { brand: { companyName: "Made Up Co" }, options: { mode: "pdf", watermark: "DRAFT" } }), same);
});

test("fingerprint: the format is pinned, so a stored one keeps matching (a change here needs a new prefix)", () => {
  assert.equal(
    estimateFingerprint({ scope: "s", rows: [{ description: "d", qty: "1", unit: 100, amount: 100 }], subtotal: 100, discount: 0, tax: 0, jurisdiction: "", rate: "", total: 100, deposit: 0 }),
    "e1:2d449aae12374636abc1b6059c259cd616379f79bc05cb69de057f91ac300f9e"
  );
});
