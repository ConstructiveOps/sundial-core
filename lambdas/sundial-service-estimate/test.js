// Tests for sundial-service-estimate — pure modules with exact cents, then the real
// router driven through createHandler() with an in-memory Salesforce. No mock.module:
// every dependency is injected, so this runs the same on Windows and Linux.
//
// Run:  node --test lambdas/sundial-service-estimate/test.js   (also in `npm test`)

import test from "node:test";
import assert from "node:assert/strict";
import { computeTotals, cents } from "./totals.js";
import {
  normalizePhone, streetKey, normalizeNewCustomer, candidateSoql, matchCandidates,
  unionProjectTypes, matchPicklist, buildNewCustomerFields,
} from "./customer.js";
import {
  itemFieldsFromBody, newVersionFields, lineFromItem, adHocLine, linePatchFields, inPlaceEditable,
} from "./pricebook.js";
import { createHandler, matchRoute, PROJECT_TYPE_TAG, buildEstimateEmail, buildEstimateText } from "./index.js";
import { paidSummary, invoiceStatusFor, jobPaymentStatusFor, nextInvoiceName, paymentFieldsFromBody, depositFieldsFromBody, DEPOSIT_METHODS, invoicePdfKey } from "./invoice.js";
import { clockMinutes, roundUpQuarterHours, laborRow, parseLaborEntry } from "./labor.js";
import { renderEstimateDocument } from "../../lib/estimate-document.js";
import { tablesFromRows } from "../../lib/tax-zones.js";

const TENANT = "a1W7y000007AszBEAS";
const OTHER_TENANT = "a1W7y000007OTHER00";
const USER = "a1O7y00000CallerAA";

// ---------------------------------------------------------------------------
// totals.js
// ---------------------------------------------------------------------------
test("cents rounds half away from zero without float drift", () => {
  assert.equal(cents(1.005), 1.01);
  assert.equal(cents(2.675), 2.68);
  assert.equal(cents(-1.005), -1.01);
  assert.equal(cents("abc"), 0);
});

test("computeTotals: kind buckets, labor-only discount, hidden markup, proportional tax, percent deposit", () => {
  const lines = [
    { kind: "Labor", quantity: 1.5, unitPrice: 200, taxable: false },        // 300 labor, not taxable
    { kind: "Material", quantity: 2, unitPrice: 49.99, taxable: true },     // 99.98 material, taxable
    { kind: "Fee", quantity: 1, unitPrice: 25, taxable: false },            // 25 fee
    // Equipment is a labor + material bundle (D-072 am. 21): 400 labor + 600 material.
    { kind: "Equipment", quantity: 1, unitPrice: 1000, unitLaborPrice: 400, unitMaterialPrice: 600, taxable: true },
    { kind: "Labor", quantity: 1, unitPrice: 999, stage: "Removed" },       // ignored
  ];
  const t = computeTotals(lines, {
    discountScope: "Labor", discountType: "Percent", discountValue: 10,
    markupType: "Amount", markupValue: 50,
    taxRate: 8.6,
    depositRequired: true, depositType: "Percent", depositValue: 25,
  });
  assert.equal(t.laborSubtotal, 700);          // 300 + the Equipment line's 400 labor half
  assert.equal(t.materialSubtotal, 699.98);    // 99.98 + its 600 material half
  assert.equal(t.feeSubtotal, 25);
  assert.equal(t.subtotal, 1424.98);
  assert.equal(t.discountAmount, 70);          // 10% of labor 700 — reaches the Equipment labor half
  assert.equal(t.markupAmount, 50);
  // taxable value 1099.98, scaled by net/subtotal
  const net = 1424.98 - 70 + 50;
  const expectedTax = cents(((1099.98 * net) / 1424.98) * 0.086);
  assert.equal(t.taxAmount, expectedTax);
  assert.equal(t.total, cents(net + expectedTax));
  assert.equal(t.depositAmount, cents(t.total * 0.25));
  assert.equal(t.fields.Total__c, t.total);
});

test("computeTotals: an UNSPLIT Equipment line is wholly material — a Material or Both discount reaches it, a Labor one does not; amount discount caps at base", () => {
  const lines = [{ kind: "Equipment", quantity: 1, unitPrice: 500, taxable: false }];
  const t = computeTotals(lines, {});
  assert.equal(t.materialSubtotal, 500);
  assert.equal(t.laborSubtotal, 0);
  assert.equal(t.subtotal, 500);
  assert.equal(t.fields.Material_Subtotal__c, 500);
  assert.equal(computeTotals(lines, { discountScope: "Labor", discountType: "Percent", discountValue: 50 }).discountAmount, 0);
  assert.equal(computeTotals(lines, { discountScope: "Material", discountType: "Percent", discountValue: 50 }).discountAmount, 250);
  assert.equal(computeTotals(lines, { discountScope: "Both", discountType: "Percent", discountValue: 50 }).discountAmount, 250);
  assert.equal(computeTotals(lines, { discountScope: "Material", discountType: "Amount", discountValue: 9999 }).discountAmount, 500);
  // RETAIL by default under the per-category tax, like Material.
  const taxed = computeTotals(lines, { categoryRates: { RETAIL: 8, LABSERV: 0 } });
  assert.equal(taxed.taxAmount, 40);
  assert.equal(taxed.lineTotals[0].taxCategory, "RETAIL");
  assert.deepEqual([taxed.lineTotals[0].laborPart, taxed.lineTotals[0].materialPart], [0, 500]);
});

test("computeTotals: a SPLIT Equipment line — qty × labor price is labor, the rest material; each discount scope reaches its half (D-072 am. 21)", () => {
  // qty 2 of an item priced 150 labor + 350 material = 500 a unit.
  const lines = [{ id: "EQ", kind: "Equipment", quantity: 2, unitPrice: 500, unitLaborPrice: 150, unitMaterialPrice: 350 }];
  const t = computeTotals(lines, {});
  assert.deepEqual([t.laborSubtotal, t.materialSubtotal, t.subtotal], [300, 700, 1000]);
  assert.deepEqual(t.lineTotals[0], { id: "EQ", lineTotal: 1000, laborPart: 300, materialPart: 700 });
  assert.deepEqual(t.fields.Labor_Subtotal__c, 300);
  assert.deepEqual(t.fields.Material_Subtotal__c, 700);
  // Labor-scoped: only the labor half. Material-scoped: only the material half. Both: the line.
  assert.equal(computeTotals(lines, { discountScope: "Labor", discountType: "Percent", discountValue: 10 }).discountAmount, 30);
  assert.equal(computeTotals(lines, { discountScope: "Material", discountType: "Percent", discountValue: 10 }).discountAmount, 70);
  assert.equal(computeTotals(lines, { discountScope: "Both", discountType: "Percent", discountValue: 10 }).discountAmount, 100);
  assert.equal(computeTotals(lines, { discountScope: "Labor", discountType: "Amount", discountValue: 9999 }).discountAmount, 300, "an amount caps at the labor half");
  // Tax is on the WHOLE line, RETAIL by default — the split does not change it.
  const taxed = computeTotals(lines, { categoryRates: { RETAIL: 8, LABSERV: 0 } });
  assert.equal(taxed.lineTotals[0].taxCategory, "RETAIL");
  assert.equal(taxed.taxAmount, 80);
});

test("computeTotals: an OVERRIDDEN Equipment line caps its labor half at the line total — material never goes negative", () => {
  // The item is 500 labor + 1,000 material; the office priced the line at 300.
  const t = computeTotals([{ id: "OV", kind: "Equipment", quantity: 1, unitPrice: 300, unitLaborPrice: 500, unitMaterialPrice: 1000 }], {});
  assert.deepEqual([t.laborSubtotal, t.materialSubtotal, t.subtotal], [300, 0, 300]);
  assert.deepEqual(t.lineTotals[0], { id: "OV", lineTotal: 300, laborPart: 300, materialPart: 0 });
  // Overridden UP: the labor half stays at the item's labor price, material takes the rest.
  const up = computeTotals([{ kind: "Equipment", quantity: 1, unitPrice: 1800, unitLaborPrice: 500, unitMaterialPrice: 1000 }], {});
  assert.deepEqual([up.laborSubtotal, up.materialSubtotal], [500, 1300]);
});

test("computeTotals: every lineTotals row carries laborPart / materialPart (Fee is neither)", () => {
  const t = computeTotals([
    { kind: "Labor", quantity: 1, unitPrice: 100 },
    { kind: "Material", quantity: 1, unitPrice: 40 },
    { kind: "Equipment Rental", quantity: 1, unitPrice: 225 },
    { kind: "Fee", quantity: 1, unitPrice: 25 },
  ], {});
  assert.deepEqual(t.lineTotals.map((l) => [l.laborPart, l.materialPart]), [[100, 0], [0, 40], [0, 225], [0, 0]]);
});

test("2026-12-08: the two live Equipment lines — the totals the rename leaves behind", () => {
  // SL-06615 on EST-03185 (Sent): $1,490, no category, no discount, no labor price. Before the rename it
  // sat in the unsplit bucket (Labor 0 / Material 0); now Material carries it — subtotal, tax and total
  // unchanged. Still true under D-072 am. 21: an Equipment line with no labor price is wholly material.
  const est = computeTotals([{ kind: "Equipment", quantity: 1, unitPrice: 1490, taxCategory: null }], { discountScope: "Both", discountType: "Percent", categoryRates: { RETAIL: 8, LABSERV: 0 } });
  assert.deepEqual([est.laborSubtotal, est.materialSubtotal, est.subtotal, est.taxAmount, est.total], [0, 1490, 1490, 119.2, 1609.2]);
  // SL-06569 on EST-03070 (Invoiced): $135 explicit WARRANTY next to $450 labor — still untaxed.
  const inv = computeTotals([{ kind: "Labor", quantity: 1, unitPrice: 450 }, { kind: "Equipment", quantity: 1, unitPrice: 135, taxCategory: "WARRANTY" }], { categoryRates: { RETAIL: 8, LABSERV: 0, WARRANTY: 0 } });
  assert.deepEqual([inv.laborSubtotal, inv.materialSubtotal, inv.subtotal, inv.taxAmount, inv.total], [450, 135, 585, 0, 585]);
});

test("computeTotals: fees are never discounted; flat deposit caps at total; no deposit unless required", () => {
  const lines = [{ kind: "Fee", quantity: 1, unitPrice: 100, taxable: false }];
  const t = computeTotals(lines, { discountScope: "Both", discountType: "Percent", discountValue: 50, depositType: "Flat", depositValue: 500 });
  assert.equal(t.discountAmount, 0);
  assert.equal(t.total, 100);
  assert.equal(t.depositAmount, 0);
  const t2 = computeTotals(lines, { depositRequired: true, depositType: "Flat", depositValue: 500 });
  assert.equal(t2.depositAmount, 100);
});

test("computeTotals: empty estimate is all zeros (the $0 warranty estimate is legal)", () => {
  const t = computeTotals([], { taxRate: 8.6, depositRequired: true, depositType: "Percent", depositValue: 50 });
  assert.deepEqual(Object.values(t.fields), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

// ---------------------------------------------------------------------------
// customer.js
// ---------------------------------------------------------------------------
test("phone / street normalization", () => {
  assert.equal(normalizePhone("+1 (602) 555-1234"), "6025551234");
  assert.equal(normalizePhone("602.555.1234"), "6025551234");
  assert.equal(streetKey("123 N. Main St"), "123 n");
  assert.equal(streetKey("  123   Main"), "123 main");
});

test("normalizeNewCustomer requires a name and an email-or-phone", () => {
  assert.equal(normalizeNewCustomer({}).ok, false);
  assert.deepEqual(normalizeNewCustomer({ firstName: "A" }).missing, ["email|phone"]);
  assert.equal(normalizeNewCustomer({ firstName: "A", email: "bad" }).ok, false);
  const ok = normalizeNewCustomer({ firstName: " Ann ", lastName: "Lee", phone: "602-555-0000" });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.firstName, "Ann");
});

test("normalizeNewCustomer: a company needs its company name; its contact's names are optional (D-081)", () => {
  assert.deepEqual(normalizeNewCustomer({ isCompany: true, phone: "602-555-0000" }).missing, ["companyName"]);
  assert.deepEqual(normalizeNewCustomer({ isCompany: true, companyName: "   ", firstName: "Dana", phone: "602-555-0000" }).missing, ["companyName"], "the contact does not stand in for the company name");
  const co = normalizeNewCustomer({ isCompany: true, companyName: " SunRun ", email: "ap@sunrun.com" });
  assert.equal(co.ok, true);
  assert.equal(co.value.companyName, "SunRun");
  // A company name without the box ticked is not a company — and does not stand in for a person's name.
  assert.deepEqual(normalizeNewCustomer({ companyName: "SunRun", phone: "602-555-0000" }).missing, ["firstName|lastName"]);
});

test("candidateSoql is tenant-scoped and escapes input; matchCandidates matches exactly", () => {
  const c = { email: "o'brien@x.com", phone: "(602) 555-1234", street: "123 N Main St", postalCode: "85001-1234" };
  const soql = candidateSoql(TENANT, c);
  assert.ok(soql.includes(`Client__c = '${TENANT}'`));
  assert.ok(soql.includes("o\\'brien@x.com"));
  assert.ok(soql.includes("Primary_Phone__c LIKE '%555%1234'"), "the last seven digits (2026-10-07), formatting-proof");
  assert.ok(soql.includes("Alternate_Contact_Phone__c LIKE '%555%1234'"));
  assert.ok(soql.includes("Alternate_Contact_Email__c = 'o\\'brien@x.com'"));
  assert.ok(soql.includes("Postal_Code__c LIKE '85001%'"));
  assert.ok(soql.endsWith("ORDER BY CreatedDate DESC LIMIT 200"));
  const rows = [
    { Id: "1", Name: "A", Primary_Email__c: "O'Brien@X.com" },                       // email (case-insensitive)
    { Id: "2", Name: "B", Primary_Phone__c: "602.555.1234" },                        // phone
    { Id: "3", Name: "C", Street__c: "123 N Main", Postal_Code__c: "85001" },        // address
    { Id: "4", Name: "D", Primary_Phone__c: "480-555-1234", Street__c: "999 Main", Postal_Code__c: "85001" }, // tail-only
    { Id: "5", Name: "E", Alternate_Contact_Phone__c: "602 555 1234" },              // the twin under the other phone field
    { Id: "6", Name: "F", Street__c: "123 Main Street", Postal_Code__c: "85001" },   // same house number, street typed differently
    { Id: "7", Name: "G", Street__c: "1234 N Main", Postal_Code__c: "85001" },       // a different house number
  ];
  const m = matchCandidates(rows, c);
  assert.deepEqual(m.map((x) => [x.id, x.reasons]), [["1", ["email"]], ["2", ["phone"]], ["3", ["address"]], ["5", ["phone"]], ["6", ["address"]]]);
});

test("unionProjectTypes adds once and returns null when nothing changes", () => {
  assert.equal(unionProjectTypes("", "Service"), "Service");
  assert.equal(unionProjectTypes("Solar;Roofing", "Service"), "Solar;Roofing;Service");
  assert.equal(unionProjectTypes("Solar;Service", "Service"), null);
});

test("matchPicklist: value or label, active only, case-insensitive", () => {
  const vals = [{ value: "AZ", label: "Arizona", active: true }, { value: "Old", label: "Old", active: false }];
  assert.equal(matchPicklist("arizona", vals), "AZ");
  assert.equal(matchPicklist("az", vals), "AZ");
  assert.equal(matchPicklist("Old", vals), null);
  assert.equal(matchPicklist("Service", ["Solar", "Service"]), "Service");
});

test("buildNewCustomerFields: Name is First Last, blanks dropped, state via picker", () => {
  const f = buildNewCustomerFields({ firstName: "Ann", lastName: "Lee", email: "a@b.co", state: "arizona" }, { pickState: () => "AZ" });
  assert.equal(f.Name, "Ann Lee");
  assert.equal(f.State__c, "AZ");
  assert.equal("Street__c" in f, false);
  assert.equal("Is_Company__c" in f, false, "a person never writes the company fields");
});

test("buildNewCustomerFields: a company's Name is its company name, the contact kept in First / Last (D-081)", () => {
  const f = buildNewCustomerFields({ isCompany: true, companyName: "SunRun", firstName: "Dana", lastName: "Ruiz", email: "ap@sunrun.com" });
  assert.equal(f.Name, "SunRun");
  assert.equal(f.Is_Company__c, true);
  assert.equal(f.Company_Name__c, "SunRun");
  assert.equal(f.First_Name__c, "Dana");
  assert.equal(f.Last_Name__c, "Ruiz");
  const bare = buildNewCustomerFields({ isCompany: true, companyName: "APS", phone: "602-555-0000" });
  assert.equal(bare.Name, "APS");
  assert.equal("First_Name__c" in bare, false);
});

test("matchCandidates names a company candidate by its company name (D-081)", () => {
  const m = matchCandidates([{ Id: "1", Name: "C-0042", Is_Company__c: true, Company_Name__c: "SunRun", Primary_Email__c: "ap@sunrun.com" }], { email: "ap@sunrun.com" });
  assert.equal(m[0].name, "SunRun");
});

// ---------------------------------------------------------------------------
// pricebook.js
// ---------------------------------------------------------------------------
test("itemFieldsFromBody: unknown keys rejected, code normalized, create requires the basics", () => {
  const r = itemFieldsFromBody({ name: "Standard Service Call", itemCode: "svc call std", kind: "Labor", laborPrice: "275", hacker: 1 }, { requireAll: true });
  assert.deepEqual(r.rejected, ["hacker"]);
  assert.deepEqual(r.problems, []);
  assert.equal(r.fields.Item_Code__c, "SVC-CALL-STD");
  assert.equal(r.fields.Labor_Price__c, 275);
  const bad = itemFieldsFromBody({ name: "X", itemCode: "X", kind: "Weird" }, { requireAll: true });
  assert.ok(bad.problems.some((p) => p.startsWith("kind must be")));
  assert.ok(bad.problems.some((p) => p.includes("laborPrice or materialPrice")));
});

test("newVersionFields: same code, version+1, active, tenant stamped, edits win", () => {
  const cur = { Item_Code__c: "SVC-CALL-STD", Version__c: 2, Name: "Std", Kind__c: "Labor", Labor_Price__c: 275, Taxable__c: false };
  const f = newVersionFields(cur, { Labor_Price__c: 300 }, TENANT);
  assert.equal(f.Item_Code__c, "SVC-CALL-STD");
  assert.equal(f.Version__c, 3);
  assert.equal(f.Is_Active__c, true);
  assert.equal(f.Labor_Price__c, 300);
  assert.equal(f.Client__c, TENANT);
  assert.equal(inPlaceEditable(0), true);
  assert.equal(inPlaceEditable(3), false);
});

test("lineFromItem snapshots price/split/cost and flags an override", () => {
  const item = { Id: "PBI1", Name: "Std", Kind__c: "Equipment", Description__c: "Desc", Price__c: 1000, Labor_Price__c: 400, Material_Price__c: 600, Labor_Cost__c: 100, Material_Cost__c: 300, Default_Quantity__c: 1.5, Taxable__c: true, Unit_of_Measure__c: "Hour" };
  const f = lineFromItem(item, {}, { estimateId: "EST1", tenantId: TENANT });
  assert.equal(f.Unit_Price__c, 1000);
  assert.equal(f.Quantity__c, 1.5);
  assert.equal(f.Unit_Labor_Price__c, 400);
  assert.equal(f.Unit_Material_Cost__c, 300);
  assert.equal(f.Price_Overridden__c, false);
  assert.equal(f.Kind__c, "Equipment");
  assert.equal(f.Taxable__c, true, "Equipment defaults to RETAIL");
  // An item still carrying the old name is written with the new one (Salesforce refuses "Product").
  assert.equal(lineFromItem({ ...item, Kind__c: "Product" }, {}, { estimateId: "EST1", tenantId: TENANT }).Kind__c, "Equipment");
  const o = lineFromItem(item, { unitPrice: 1100, quantity: 2 }, { estimateId: "EST1", tenantId: TENANT });
  assert.equal(o.Price_Overridden__c, true);
  assert.equal(o.Quantity__c, 2);
});

test("adHocLine requires description + unitPrice; linePatchFields refuses unknown/invalid", () => {
  assert.ok(adHocLine({ kind: "Labor" }, { estimateId: "E", tenantId: TENANT }).problems.length >= 2);
  const ok = adHocLine({ description: "Misc part", kind: "Material", unitPrice: "12.5", taxable: true }, { estimateId: "E", tenantId: TENANT });
  assert.equal(ok.fields.Unit_Price__c, 12.5);
  assert.equal(ok.fields.Source__c, "Ad hoc");
  assert.deepEqual(linePatchFields({ quantity: 3, nope: 1 }).rejected, ["nope"]);
  assert.deepEqual(linePatchFields({ stage: "Bogus" }).problems, ["invalid stage"]);
});

test("a line's description is never cut: the org's field length is the limit, and typed text over it is refused, not trimmed (2026-10-16)", () => {
  const long = "Remove existing (45) solar modules and associated racking components as well as all standoffs/flashings. ".repeat(6).trim(); // ~630 chars
  // the fallback (describe unreadable) is the field's original 255: refused, with the count
  const refused = adHocLine({ description: long, kind: "Labor", unitPrice: 8100 }, { estimateId: "E", tenantId: TENANT });
  assert.match(refused.problems[0], /description is \d+ characters; this field holds 255/);
  assert.match(linePatchFields({ description: long }).problems[0], /this field holds 255/);
  // the live length (a Long Text Area): kept whole
  const ok = adHocLine({ description: long, kind: "Labor", unitPrice: 8100 }, { estimateId: "E", tenantId: TENANT, descriptionMax: 32768 });
  assert.equal(ok.fields.Description__c, long);
  assert.equal(linePatchFields({ description: long }, { descriptionMax: 32768 }).fields.Description__c, long);
  // a catalog item's Long Text description is copied whole too
  const item = { Id: "PB1", Description__c: long, Price__c: 10 };
  assert.equal(lineFromItem(item, {}, { estimateId: "E", tenantId: TENANT, descriptionMax: 4000 }).fields?.Description__c ?? lineFromItem(item, {}, { estimateId: "E", tenantId: TENANT, descriptionMax: 4000 }).Description__c, long);
});

// ---------------------------------------------------------------------------
// Router + handler with an in-memory Salesforce
// ---------------------------------------------------------------------------
test("matchRoute: the club's public routes strip the stage prefix too and never need a token (D-073)", () => {
  assert.deepEqual(matchRoute("GET", "/prod/public/club/harmon/plans"), { name: "clubPlans", params: ["harmon"] });
  assert.deepEqual(matchRoute("POST", "/public/club/harmon/join"), { name: "clubJoin", params: ["harmon"] });
  assert.equal(matchRoute("GET", "/public/club/harmon/memberships"), null, "the office list is not public");
});

test("matchRoute strips a stage prefix and captures ids", () => {
  assert.deepEqual(matchRoute("POST", "/prod/service/estimates/abc/lines"), { name: "addLine", params: ["abc"] });
  assert.deepEqual(matchRoute("DELETE", "/service/estimates/a/lines/b"), { name: "deleteLine", params: ["a", "b"] });
  assert.deepEqual(matchRoute("POST", "/prod/service/jobs/j1/payments"), { name: "recordJobDeposit", params: ["j1"] }); // a deposit before the invoice (2026-10-27)
  assert.deepEqual(matchRoute("POST", "/service/invoices/i1/payments"), { name: "recordPayment", params: ["i1"] });
  assert.equal(matchRoute("GET", "/service/nope"), null);
});

function fakeSalesforce() {
  const store = { Sundial_Customer__c: [], Sundial_Estimate__c: [], Sundial_Service_Job__c: [], Sundial_Price_Book_Item__c: [], Sundial_Service_Line__c: [], Sundial_Service_Invoice__c: [], Sundial_Service_Payment__c: [], Sundial_Service_Call__c: [], Sundial_User__c: [], Sundial_Service_Plan__c: [], Sundial_Membership__c: [], Sundial_PO__c: [], Sundial_Tenant__c: [{ Id: TENANT, Name: "harmon" }] };
  let seq = 0;
  const calls = { creates: [], updates: [], deletes: [], queries: [] };
  const fetches = [];
  const newId = (obj) => `${obj.slice(8, 11).toUpperCase()}${String(++seq).padStart(15, "0")}`.slice(0, 18);

  function evalCond(rec, cond) {
    cond = cond.trim().replace(/^\(|\)$/g, "");
    let m;
    if ((m = cond.match(/^(\w+) = '(.*)'$/))) return String(rec[m[1]] ?? "").toLowerCase() === m[2].replace(/\\'/g, "'").toLowerCase();
    if ((m = cond.match(/^(\w+) != '(.*)'$/))) return String(rec[m[1]] ?? "").toLowerCase() !== m[2].toLowerCase();
    if ((m = cond.match(/^(\w+) != null$/))) return rec[m[1]] != null;
    if ((m = cond.match(/^(\w+) = null$/))) return rec[m[1]] == null;
    // date bounds on a Date field (the invoice report by Invoice_Date__c, 2026-11-02): plain YYYY-MM-DD literals
    if ((m = cond.match(/^(\w+) (>=|<=|>|<) (\d{4}-\d{2}-\d{2})$/))) {
      const v = rec[m[1]];
      if (v == null) return false;
      const a = String(v).slice(0, 10);
      return m[2] === ">=" ? a >= m[3] : m[2] === "<=" ? a <= m[3] : m[2] === ">" ? a > m[3] : a < m[3];
    }
    if ((m = cond.match(/^(\w+) = (true|false)$/))) return (rec[m[1]] === true) === (m[2] === "true");
    // IN ('a', 'b') — the intake alert's manager query (2026-10-02)
    if ((m = cond.match(/^(\w+) IN \((.*?)\)?$/))) { // the trailing ")" may already be stripped above
      const wanted = m[2].split(",").map((x) => x.trim().replace(/^'|'$/g, "").toLowerCase());
      return wanted.includes(String(rec[m[1]] ?? "").toLowerCase());
    }
    if ((m = cond.match(/^(\w+) LIKE '(.*)'$/))) {
      // SQL's % as a regex, anchored like SQL (no leading % = starts with; no trailing % = ends with)
      const v = String(rec[m[1]] ?? "").toLowerCase();
      const pat = m[2].toLowerCase();
      const re = new RegExp(`^${pat.split("%").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
      return re.test(v);
    }
    // datetime bounds (the invoice report, 2026-10-01)
    if ((m = cond.match(/^(\w+) (>=|<) (\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/))) {
      const v = rec[m[1]];
      if (v == null) return false;
      return m[2] === ">=" ? Date.parse(v) >= Date.parse(m[3]) : Date.parse(v) < Date.parse(m[3]);
    }
    throw new Error(`fake SOQL cannot evaluate: ${cond}`);
  }
  function evalWhere(rec, where) {
    // Supports: A AND B AND (C OR D OR (E AND F))
    const orGroup = where.match(/\((.+)\)\s*(LIMIT|ORDER|$)/);
    let andPart = where;
    let orPart = null;
    if (where.includes(" OR ")) {
      const idx = where.indexOf(" AND (");
      andPart = where.slice(0, idx);
      orPart = where.slice(idx + 6).replace(/\)\s*$/, "");
    }
    const ands = andPart.split(" AND ").filter(Boolean).every((c) => evalCond(rec, c));
    if (!ands) return false;
    if (!orPart) return true;
    return orPart.split(" OR ").some((c) => {
      c = c.trim();
      if (c.startsWith("(")) return c.replace(/^\(|\)$/g, "").split(" AND ").every((x) => evalCond(rec, x));
      return evalCond(rec, c);
    });
    void orGroup;
  }
  const sfQuery = async (soql) => {
    calls.queries.push(soql);
    const obj = soql.match(/FROM (\w+)/)[1];
    let where = (soql.split(" WHERE ")[1] || "").replace(/\s+(ORDER BY|LIMIT).*$/, "").trim();
    let rows = store[obj].filter((r) => (where ? evalWhere(r, where) : true));
    // The line order every reader asks for (2026-10-22): Sort_Order__c NULLS LAST, then the
    // store's insertion order standing in for CreatedDate. Other ORDER BYs stay unmodelled.
    if (/ORDER BY Sort_Order__c NULLS LAST/.test(soql)) {
      rows = rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => {
        const x = a.Sort_Order__c == null ? Infinity : Number(a.Sort_Order__c);
        const y = b.Sort_Order__c == null ? Infinity : Number(b.Sort_Order__c);
        return x === y ? i - j : x - y;
      }).map(([r]) => r);
    }
    // The one relationship the labor routes read: a call's Tech__r (name + bill rate).
    return rows.map((r) => {
      if (obj === "Sundial_Service_Call__c" && r.Tech__c) return { ...r, Tech__r: store.Sundial_User__c.find((u) => u.Id === r.Tech__c) ?? null };
      // The invoice report's join (2026-10-01): an invoice's job.
      if (obj === "Sundial_Service_Invoice__c" && r.Service_Job__c) return { ...r, Service_Job__r: store.Sundial_Service_Job__c.find((j) => j.Id === r.Service_Job__c) ?? null };
      return { ...r };
    });
  };
  const sfCreateRecord = async (obj, fields) => {
    calls.creates.push({ obj, fields: { ...fields } });
    const rec = { Id: newId(obj), ...fields };
    if (obj === "Sundial_Price_Book_Item__c") rec.Price__c = (Number(fields.Labor_Price__c) || 0) + (Number(fields.Material_Price__c) || 0);
    // Autonumber names the org assigns (the invoice number is the job number).
    if (obj === "Sundial_Service_Job__c" && !rec.Name) rec.Name = `SVC-${String(store[obj].length + 1).padStart(5, "0")}`;
    if (obj === "Sundial_Service_Payment__c" && !rec.Name) rec.Name = `PAY-${String(store[obj].length + 1).padStart(5, "0")}`;
    if (obj === "Sundial_Membership__c" && !rec.Name) rec.Name = `MEM-${String(store[obj].length + 1).padStart(5, "0")}`;
    store[obj].push(rec);
    return { ok: true, id: rec.Id };
  };
  const sfUpdateRecord = async (obj, id, fields) => {
    calls.updates.push({ obj, id, fields: { ...fields } });
    const rec = store[obj].find((r) => r.Id === id);
    if (!rec) throw Object.assign(new Error("not found"), { sfStatus: 404 });
    Object.assign(rec, fields);
    return { ok: true, id };
  };
  const sfDeleteRecord = async (obj, id) => {
    calls.deletes.push({ obj, id });
    const i = store[obj].findIndex((r) => r.Id === id);
    if (i >= 0) store[obj].splice(i, 1);
    return { ok: true };
  };
  const flags = {}; // test switches read by the fakes below (fake.flags.*)
  const describeObject = async (obj) => ({
    fields: obj === "Sundial_Customer__c"
      ? [
          { name: "Requested_Project_Types__c", picklistValues: [{ value: "Solar", active: true }, { value: "Service", active: true }] },
          { name: "Customer_Type__c", picklistValues: [{ value: "Solar", active: true }, { value: "Roofing", active: true }, { value: "Commercial", active: true }, { value: "Service", active: true }] },
          { name: "State__c", picklistValues: [{ value: "AZ", label: "Arizona", active: true }] },
          // D-075 (2026-09-23): the Service pipeline fields. `fake.noServiceFields` hides them
          // to pin the "org without the package" path.
          ...(flags.noServiceFields ? [] : [
            { name: "Service_Stage__c", picklistValues: ["New", "Contact Attempt Made", "In Progress", "Waiting on Customer", "Waiting on Other Department", "Estimate Created", "On Hold", "Resolved", "Closed"].map((value) => ({ value, active: true })) },
            { name: "Service_Resolution__c", picklistValues: ["Fixed", "No Issue Found", "Referred"].map((value) => ({ value, active: true })) },
            { name: "Service_Resolved_Date__c", type: "date" },
            { name: "Service_Request_Type__c", picklistValues: ["System Not Producing", "Monitoring Offline", "Roof Leak", "General Question", "Other"].map((value) => ({ value, active: true })) },
            { name: "Lead_Source__c", picklistValues: ["Web", "Referral", "Previous Customer", "Harmon Direct"].map((value) => ({ value, active: true })) },
            { name: "Archived__c", type: "boolean" }, // 2026-10-02: off the lists; a reuse clears it
            // the intake questions (2026-10-02)
            { name: "System_Ownership__c", picklistValues: ["Own", "Lease", "PPA", "Not sure"].map((value) => ({ value, active: true })) },
            { name: "Property_Type__c", picklistValues: ["Residential", "Commercial"].map((value) => ({ value, active: true })) },
            { name: "Existing_Harmon_System__c", picklistValues: ["Yes", "No", "Not sure"].map((value) => ({ value, active: true })) },
            { name: "Inverter_Manufacturer__c", picklistValues: ["SolarEdge", "Enphase", "SMA", "Fronius", "Tesla", "Other", "Not sure"].map((value) => ({ value, active: true })) },
            { name: "Type_of_Service__c", picklistValues: ["Repair", "Maintenance", "Inspection", "Removal & Reinstall"].map((value) => ({ value, active: true })) },
            { name: "Next_Step__c", picklistValues: ["Schedule a visit", "Get a quote", "Call me back"].map((value) => ({ value, active: true })) },
            { name: "Service_Club_Interest__c", picklistValues: ["Yes", "No", "Maybe later"].map((value) => ({ value, active: true })) },
          ]),
        ]
      : obj === "Sundial_Tenant__c" && flags.tenantSettings
        ? [{ name: "Default_Tax_Rate__c", type: "percent" }, { name: "Default_Tax_Jurisdiction__c", type: "string" }, { name: "Labor_Burden_Percent__c", type: "percent" }]
        : obj === "Sundial_User__c" && flags.costRate
          ? [{ name: "Hourly_Cost_Rate__c", type: "currency" }]
          // 2026-10-16: the line's Description__c is a Long Text Area now; `fake.flags.shortLineDescription`
          // plays the old Text(255) org.
          : obj === "Sundial_Service_Line__c"
            ? [{ name: "Description__c", type: "textarea", length: flags.shortLineDescription ? 255 : 32768 }]
            // 2026-11-19: the estimate's job notes (Harmon); `fake.flags.noEstimateJobNotes` plays the org before the package.
            : obj === "Sundial_Estimate__c" && !flags.noEstimateJobNotes
              ? [{ name: "Issue_Description__c", type: "textarea" }, { name: "Initial_Remote_Diagnosis__c", type: "textarea" }, { name: "Office_Notes__c", type: "textarea" }]
              : [],
  });
  // A PostgREST-shaped stub over three things: stale flags, the activity table, and
  // the file-metadata table (the estimate PDF registers a row there on send).
  const stale = [];
  const activity = [];
  const files = [];
  const stripeEvents = []; // the Stripe webhook ledger (sundial_stripe_events)
  store.sundial_file_metadata = files;
  store.sundial_stripe_events = stripeEvents;
  const comments = []; // the customer feed's system lines (D-084)
  // The photo report (D-072 am. 17): its row per job and its background renders.
  const photoReports = [];
  const photoRenders = [];
  store.sundial_job_photo_reports = photoReports;
  store.sundial_job_photo_report_renders = photoRenders;
  const tableRows = (table) => (table === "sundial_service_activity" ? activity : table === "sundial_file_metadata" ? files : table === "sundial_stripe_events" ? stripeEvents : table === "comments" ? comments : table === "sundial_job_photo_reports" ? photoReports : table === "sundial_job_photo_report_renders" ? photoRenders : null);
  // What the database fills in for those two tables (ids, defaults, the updated_at trigger).
  let photoSeq = 0;
  const photoDefaults = (table, row) => {
    if (table !== "sundial_job_photo_reports" && table !== "sundial_job_photo_report_renders") return row;
    photoSeq += 1;
    const at = new Date(Date.UTC(2026, 8, 10, 12, 0, photoSeq)).toISOString();
    const id = `00000000-0000-4000-8000-${String(photoSeq).padStart(12, "0")}`;
    return table === "sundial_job_photo_reports"
      ? { cover: {}, sections: [], receipt: false, sent_count: 0, created_at: at, updated_at: at, ...row, id }
      : { status: "queued", hops: 0, created_at: at, ...row, id };
  };
  const lineCache = []; // sundial_service_line_cache rows a test seeds (2026-12-28: a deleted line's row goes too)
  function chain(table, op, patch) {
    const filters = [];
    const q = {
      eq(col, val) { filters.push((r) => r[col] === val); return q; },
      is(col, val) { filters.push((r) => (val === null ? r[col] == null : r[col] === val)); return q; },
      lt(col, val) { filters.push((r) => r[col] < val); return q; },
      gte(col, val) { filters.push((r) => r[col] >= val); return q; },
      in(col, vals) { filters.push((r) => vals.includes(r[col])); return q; },
      order(col, { ascending } = {}) { q._order = { col, ascending }; return q; },
      limit(n) { q._limit = n; return q; },
      maybeSingle() { const r = run(); return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error }); },
      then(resolve) { resolve(run()); },
    };
    function run() {
      if (op === "delete") {
        if (flags.cacheDeleteFails) return { error: { message: "down" } };
        if (table === "sundial_service_line_cache") for (let i = lineCache.length - 1; i >= 0; i--) if (filters.every((f) => f(lineCache[i]))) lineCache.splice(i, 1);
        return { error: null };
      }
      const src = tableRows(table);
      if (!src) {
        if (op === "update") stale.push({ table, patch });
        return { data: [], error: null };
      }
      let rows = src.filter((r) => filters.every((f) => f(r)));
      if (op === "update") { rows.forEach((r) => Object.assign(r, patch, table === "sundial_job_photo_reports" ? { updated_at: new Date(Date.UTC(2026, 8, 10, 12, 0, ++photoSeq)).toISOString() } : {})); return { error: null }; }
      if (q._order) rows = [...rows].sort((a, b) => (a[q._order.col] < b[q._order.col] ? 1 : -1) * (q._order.ascending ? -1 : 1));
      if (q._limit) rows = rows.slice(0, q._limit);
      return { data: rows, error: null };
    }
    return q;
  }
  const getSupabaseClient = async () => ({
    from: (table) => ({
      insert: (row) => {
        const src = tableRows(table);
        const stored = src ? photoDefaults(table, { id: src.length + 1, ...row }) : null;
        if (src) src.push(stored);
        // Both shapes the code uses: `await insert(row)` and `insert(row).select("id").maybeSingle()`.
        return {
          then: (resolve) => resolve({ error: null }),
          select: () => ({ maybeSingle: async () => ({ data: stored ? { id: stored.id } : null, error: null }) }),
        };
      },
      update: (patch) => chain(table, "update", patch),
      delete: () => chain(table, "delete"),
      select: () => chain(table, "select"),
      // upsert on the primary key (the ledger's Stripe event id).
      upsert: (row) => {
        const src = tableRows(table);
        if (src) {
          const cur = src.find((r) => r.id === row.id);
          if (cur) Object.assign(cur, row);
          else src.push({ ...row });
        }
        return { then: (resolve) => resolve({ error: null }) };
      },
    }),
  });
  // Notifications (D-074): recorded, never delivered.
  const notes = [];
  const notifier = {
    toOffice: async (n) => (notes.push({ to: "office", ...n }), { inserted: 1, skipped: 0, pushed: 0 }),
    toUsers: async (n) => (notes.push({ to: "users", ...n }), { inserted: 1, skipped: 0, pushed: 0 }),
    toProfile: async (n) => (notes.push({ to: "profile", ...n }), { inserted: 1, skipped: 0, pushed: 0 }),
    toAudience: async (n) => (notes.push({ to: "audience", ...n }), { inserted: 1, skipped: 0, pushed: 0 }),
  };
  return { store, calls, stale, lineCache, activity, stripeEvents, notes, flags, comments, emails: [], puts: [], fetches, deps: { sfQuery, sfCreateRecord, sfUpdateRecord, sfDeleteRecord, describeObject, getSupabaseClient, notifier } };
}

// The tax tables the tests run on (D-083) — Acumatica's shape, test numbers: Mesa's retail
// rate is 8.6 (the rate these tests always used), Phoenix 9.1 rising to 9.6 on 2026-11-01.
// Labor / Solar / Warranty carry a 0% tax each, as Acumatica's do.
export const TEST_TAX_ROWS = {
  zones: [
    { zone_code: "08MESAR", description: "Mesa - Retail", city_key: "MESA", county: "Maricopa", is_retail: true, tax_ids: ["08MESRT", "08MCORT", "LABSERVE", "SOLAR", "WARRANTY"] },
    { zone_code: "08PHOENIXR", description: "Phoenix - Retail", city_key: "PHOENIX", county: "Maricopa", is_retail: true, tax_ids: ["08PHXRT", "08MCORT", "LABSERVE", "SOLAR", "WARRANTY"] },
    { zone_code: "08PEORIAR", description: "Peoria - Retail", city_key: "PEORIA", county: "Maricopa", is_retail: true, tax_ids: ["08PEORT", "08MCORT", "LABSERVE", "SOLAR", "WARRANTY"] },
    { zone_code: "08TEMPER", description: "Tempe - Retail", city_key: "TEMPE", county: "Maricopa", is_retail: true, tax_ids: ["08TEMRT", "08MCORT", "LABSERVE", "SOLAR", "WARRANTY"] },
    { zone_code: "08MARICOPR", description: "Maricopa County - Retail", city_key: null, county: "Maricopa", is_retail: true, tax_ids: ["08MCORT", "LABSERVE", "SOLAR", "WARRANTY"] },
    { zone_code: "08PHOENIXC", description: "Phoenix - Contracting", city_key: null, county: "Maricopa", is_retail: false, tax_ids: ["08PHXCO"] },
  ],
  rates: [
    { tax_id: "08MESRT", schedule: [{ start: "2021-01-01", rate: 2.3 }] },
    { tax_id: "08PHXRT", schedule: [{ start: "2021-01-01", rate: 2.3 }, { start: "2025-07-01", rate: 2.8 }, { start: "2026-11-01", rate: 3.3 }] },
    { tax_id: "08PEORT", schedule: [{ start: "2021-01-01", rate: 1.8 }] },
    { tax_id: "08TEMRT", schedule: [{ start: "2021-01-01", rate: 1.8 }] },
    { tax_id: "08MCORT", schedule: [{ start: "2021-01-01", rate: 6.3 }] },
    { tax_id: "08PHXCO", schedule: [{ start: "2021-01-01", rate: 1.82 }] },
    { tax_id: "LABSERVE", schedule: [{ start: "2021-01-01", rate: 0 }] },
    { tax_id: "SOLAR", schedule: [{ start: "2021-01-01", rate: 0 }] },
    { tax_id: "WARRANTY", schedule: [{ start: "2021-01-01", rate: 0 }] },
    { tax_id: "OTHER NT", schedule: [{ start: "2021-01-01", rate: 0 }] },
  ],
  categories: [
    { category_id: "RETAIL", tax_ids: ["08MESRT", "08PHXRT", "08PEORT", "08TEMRT", "08MCORT"] },
    { category_id: "LABSERV", tax_ids: ["LABSERVE"] },
    { category_id: "SOLAR", tax_ids: ["SOLAR"] },
    { category_id: "WARRANTY", tax_ids: ["WARRANTY"] },
    { category_id: "RESALE", tax_ids: [] },
    { category_id: "CONTRACTING", tax_ids: ["08PHXCO"] },
    { category_id: "NONTAXABLE", tax_ids: ["OTHER NT"], exclude_listed: false }, // Harmon's, as copied 2026-12-08
  ],
  aliases: [{ alias_key: "SUN CITY", zone_code: "08MARICOPR", note: "from CFO 2026-10-06" }, { alias_key: "LAVEEN", zone_code: "08PHOENIXR", note: "from CFO 2026-10-06" }],
};
const TEST_TAX_TABLES = tablesFromRows(TEST_TAX_ROWS);

/** When a put made during a test "happened": after the orientation fix (lib/image-resize.js ORIENTATION_FIX_AT). */
const FAKE_NOW_ISO = "2026-11-06T00:00:00.000Z";
const JPG_1x1 = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64");

function makeHandler(fake, identityOverrides = {}) {
  const identity = {
    tenantId: TENANT,
    tenantSlug: "harmon",
    user: { id: USER, firstName: "Paige", lastName: "King" },
    access: { level: "Admin", scope: "tenant", userId: USER, tenantId: TENANT },
    ...identityOverrides,
  };
  return createHandler({
    ...fake.deps,
    ...(fake.resizeImage !== undefined ? { resizeImage: fake.resizeImage } : {}), // the report photo shrink (2026-10-12); null = none
    resolveIdentity: async () => identity,
    now: () => new Date("2026-09-10T12:00:00Z"),
    randomToken: () => "TOKEN123",
    sendEmail: async (msg) => {
      fake.emails.push(msg);
      return fake.emailFails ? { ok: false, error: "boom" } : { ok: true, messageId: "m1" };
    },
    isEmailConfigured: () => fake.emailConfigured !== false,
    publicBaseUrl: fake.publicBaseUrl ?? "https://portal.example.com",
    brandName: "Test Electric",
    // The PDF is rendered for real (pdf-lib) — only the S3 put is recorded.
    putObject: async ({ key, body, contentType }) => {
      if (fake.putFails) throw new Error("s3 down");
      fake.puts.push({ key, bytes: body.byteLength, contentType, body: key.startsWith("SUNDIAL/_cache/") ? body : undefined });
    },
    deleteObject: async ({ key }) => {
      (fake.deletes = fake.deletes || []).push(key);
    },
    // The job report (D-072 am. 10): the job's S3 folder and the photo bytes for the PDF.
    listFiles: async (recordId) => (fake.files || []).filter((f) => f.key.startsWith(`SUNDIAL/${recordId}/`)),
    // The photo report (D-072 am. 17): what is in the cache / thumbnail folders, a signed link,
    // the self-invoke (recorded; the test runs the worker itself), and an optional PDF stub.
    listKeys: async (prefix) => [...new Set([...(fake.puts || []).map((p) => p.key), ...(fake.thumbKeys || [])])].filter((k) => k.startsWith(prefix)),
    // With dates (the orientation re-make check, 2026-11-05): a put made in the test is "now"; a
    // test seeds a pre-fix copy by pushing { key, body, lastModified } into fake.puts itself.
    listObjects: async (prefix) => {
      const seen = new Map();
      for (const p of fake.puts || []) if (p.key.startsWith(prefix)) seen.set(p.key, p.lastModified ?? FAKE_NOW_ISO);
      return [...seen].map(([key, lastModified]) => ({ key, lastModified }));
    },
    getObjectHead: async ({ key }) => {
      (fake.headReads = fake.headReads || []).push(key);
      return (fake.photoBytes ?? JPG_1x1).subarray(0, 64 * 1024);
    },
    presignGet: async ({ key, fileName }) => `https://signed.example.com/${key}?name=${encodeURIComponent(fileName)}`,
    invokeSelf: async (payload) => {
      if (fake.invokeFails) throw new Error("lambda down");
      (fake.invokes = fake.invokes || []).push(payload);
    },
    ...(fake.renderPhotoReportPdf ? { renderPhotoReportPdf: fake.renderPhotoReportPdf } : {}),
    getObject: async ({ key }) => {
      // The report's shrunk-photo cache (2026-10-12): served from what this run put there, else "no such key".
      if (key.startsWith("SUNDIAL/_cache/")) {
        const hit = (fake.puts || []).findLast((p) => p.key === key);
        if (!hit) throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
        return { bytes: hit.body ?? JPG_1x1, contentType: "image/jpeg", lastModified: hit.lastModified ?? FAKE_NOW_ISO };
      }
      (fake.gets = fake.gets || []).push(key);
      if (fake.getFails) throw new Error("s3 read failed");
      return { bytes: fake.photoBytes ?? JPG_1x1, contentType: "image/jpeg" };
    },
    sms: fake.sms ?? null,
    loadTaxTables: async (slug) => (fake.taxTables !== undefined ? fake.taxTables : slug === "harmon" ? TEST_TAX_TABLES : null),
    getSecret: async (name) => {
      if (name === "sundial/google-maps" && fake.googleKey) return { apiKey: fake.googleKey };
      if (name === "sundial/stripe" && fake.stripeSecret) return fake.stripeSecret;
      if (name === "sundial/service-club" && fake.clubSecret) return fake.clubSecret;
      if (name === "sundial/brand" && fake.brandSecret) return fake.brandSecret; // the tenant's logo + footer links (2026-09-24)
      const e = new Error("not found");
      e.name = "ResourceNotFoundException";
      throw e;
    },
    fetchUrl: async (url, init) => {
      fake.fetches.push(url);
      if (url.startsWith("https://api.stripe.com/") && fake.stripe) return fake.stripe(url, init);
      if (url.startsWith("https://hooks.zapier.com/")) {
        fake.hookBodies = fake.hookBodies || [];
        fake.hookBodies.push({ url, body: JSON.parse(init.body) });
        return { ok: !fake.hookFails, status: fake.hookFails ? 500 : 200, json: async () => ({}) };
      }
      if (url.startsWith("https://api.solardatapros.com/")) {
        fake.solarFaxCalls = fake.solarFaxCalls || [];
        const body = JSON.parse(init.body);
        fake.solarFaxCalls.push({ url, headers: init.headers, body });
        if (fake.solarFaxFails) return { ok: true, status: 200, json: async () => ({ success: false, message: "Invalid Api-Key" }) };
        const action = body.disconnect === "1" ? "disconnected" : "created";
        return { ok: true, status: 200, json: async () => ({ success: true, message: `User '${body.user.firstName} ${body.user.lastName}' ${action}`, action, account_id: "SFA-1", user_id: "SFU-1" }) };
      }
      if (url.startsWith("https://places.googleapis.com/v1/places:autocomplete")) {
        fake.placesCalls = fake.placesCalls || [];
        fake.placesCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        if (fake.placesFails) return { ok: false, status: 403, json: async () => ({ error: { message: "This API project is not authorized" } }) };
        return { ok: true, status: 200, json: async () => ({ suggestions: [
          { placePrediction: { placeId: "PID1", text: { text: "1 Palm Ln, Mesa, AZ 85201, USA" }, structuredFormat: { mainText: { text: "1 Palm Ln" }, secondaryText: { text: "Mesa, AZ 85201, USA" } } } },
          { placePrediction: { placeId: "PID2", text: { text: "1 Palm Ln #4, Mesa, AZ 85201, USA" }, structuredFormat: { mainText: { text: "1 Palm Ln #4" }, secondaryText: { text: "Mesa, AZ 85201, USA" } } } },
          { queryPrediction: { text: { text: "palm lane" } } },
        ] }) };
      }
      if (url.startsWith("https://places.googleapis.com/v1/places/")) {
        fake.placesCalls = fake.placesCalls || [];
        fake.placesCalls.push({ url, headers: init.headers });
        return { ok: true, status: 200, json: async () => ({ id: "PID2", formattedAddress: "1 Palm Ln #4, Mesa, AZ 85201, USA", location: { latitude: 33.41, longitude: -111.83 }, addressComponents: [
          { longText: "4", shortText: "4", types: ["subpremise"] },
          { longText: "1", shortText: "1", types: ["street_number"] },
          { longText: "Palm Lane", shortText: "Palm Ln", types: ["route"] },
          { longText: "Mesa", shortText: "Mesa", types: ["locality", "political"] },
          { longText: "Maricopa County", shortText: "Maricopa County", types: ["administrative_area_level_2", "political"] },
          { longText: "Arizona", shortText: "AZ", types: ["administrative_area_level_1", "political"] },
          { longText: "United States", shortText: "US", types: ["country", "political"] },
          { longText: "85201", shortText: "85201", types: ["postal_code"] },
          { longText: "1234", shortText: "1234", types: ["postal_code_suffix"] },
        ] }) };
      }
      if (url.startsWith("https://cdn.example.com/")) {
        // The brand's logo (2026-09-24): a real JPEG so the PDF can embed it.
        return { ok: true, status: 200, arrayBuffer: async () => JPG_1x1.buffer.slice(JPG_1x1.byteOffset, JPG_1x1.byteOffset + JPG_1x1.byteLength) };
      }
      if (url.includes("/streetview/metadata")) {
        const status = fake.streetViewStatus ?? "OK";
        return { ok: true, json: async () => (status === "OK" ? { status, pano_id: "PANO1", location: { lat: 33.4, lng: -112.0 } } : { status }) };
      }
      return { ok: true, arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff]).buffer };
    },
  });
}
const call = (h, method, path, body, query) =>
  h({ requestContext: { http: { method } }, rawPath: path, headers: { authorization: "Bearer x", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined, queryStringParameters: query })
    .then((r) => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }));

test("POST /service/customers (D-075): a NEW customer is tagged Service and opened at Service_Stage New with the request; an existing customer is tagged without losing its stage; the duplicate guard still applies; an org without the fields still gets its customer", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const r = await call(h, "POST", "/service/customers", {
    customer: { new: { firstName: "Nora", lastName: "Quinn", phone: "602-555-0177", street: "9 Ash Ct", city: "Mesa", state: "AZ", postalCode: "85201" } },
    request: { requestType: "Roof Leak", description: "Water stain under the array after the storm", assignedTo: "a0U000000000001AAA", nextFollowUp: "2026-09-25", leadSource: "Web" },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.customerCreated, true);
  assert.equal(r.body.serviceStage, "New");
  const cust = fake.store.Sundial_Customer__c.find((c) => c.Id === r.body.customerId);
  assert.equal(cust.Customer_Type__c, "Service");
  assert.equal(cust.Requested_Project_Types__c, "Service");
  assert.equal(cust.Service_Stage__c, "New");
  assert.equal(cust.Service_Request_Type__c, "Roof Leak");
  assert.equal(cust.Description__c, "Water stain under the array after the storm");
  assert.equal(cust.Assigned_To__c, "a0U000000000001AAA");
  assert.ok(cust.Assigned_Date__c, "assigning stamps the date");
  assert.equal(cust.Next_Follow_Up_Date__c, "2026-09-25");
  assert.equal(cust.Lead_Source__c, "Web");
  assert.ok(fake.activity.some((a) => a.event === "customer_created" && a.record_sf_id === cust.Id));
  assert.ok(fake.activity.some((a) => a.event === "customer_tagged" && a.details.service === true));
  assert.deepEqual(r.body.warnings, []);

  // The same phone again → the duplicate guard (409), unless confirmNew.
  const dup = await call(h, "POST", "/service/customers", { customer: { new: { firstName: "N", lastName: "Q", phone: "(602) 555-0177" } } });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.code, "DUPLICATE_CANDIDATES");

  // An old solar customer who calls in: tagged, stage opened at New — once.
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Old Solar", Primary_Email__c: "old@x.com", Customer_Type__c: "Solar", Requested_Project_Types__c: "Solar", Service_Stage__c: "In Progress" });
  const oldId = fake.store.Sundial_Customer__c.at(-1).Id;
  const add = await call(h, "POST", "/service/customers", { customer: { id: oldId } });
  assert.equal(add.status, 200);
  assert.equal(add.body.customerCreated, false);
  assert.equal(add.body.serviceStage, "In Progress", "a stage already set is never overwritten");
  const old = fake.store.Sundial_Customer__c.find((c) => c.Id === oldId);
  assert.equal(old.Customer_Type__c, "Solar;Service");
  assert.equal(old.Service_Stage__c, "In Progress");
  const plain = await call(h, "POST", "/service/customers", { customer: { id: oldId }, request: { requestType: "Not a type" } });
  assert.match(plain.body.warnings.join(" "), /Request type "Not a type"/);
  assert.equal(old.Archived__c, undefined, "a customer that was never archived is not written to");

  // An ARCHIVED customer (the HCP address book, 2026-10-02) who calls in: the flag comes off with the tag.
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Dusty Book", Primary_Email__c: "dusty@x.com", Customer_Type__c: "Service", Requested_Project_Types__c: "Service", Archived__c: true });
  const dustyId = fake.store.Sundial_Customer__c.at(-1).Id;
  const back = await call(h, "POST", "/service/customers", { customer: { id: dustyId } });
  assert.equal(back.status, 200);
  const dusty = fake.store.Sundial_Customer__c.find((c) => c.Id === dustyId);
  assert.equal(dusty.Archived__c, false, "Add to Service on an archived customer un-archives it");
  assert.equal(dusty.Service_Stage__c, "New");

  // The intake questions + the two always-on alerts (Harmon, 2026-10-02). The office: two Service
  // managers, one Sales manager, one inactive Service manager; Paige (USER) is one of the two.
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Paige", Last_Name__c: "King", Access_Level__c: "Admin", Default_Department__c: "Service", Active__c: true });
  const paige = fake.store.Sundial_User__c.at(-1);
  paige.Id = USER; // the signed-in user
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Larry", Last_Name__c: "Boss", Access_Level__c: "Manager", Default_Department__c: "Service", Active__c: true });
  const larry = fake.store.Sundial_User__c.at(-1);
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Sam", Last_Name__c: "Sales", Access_Level__c: "Manager", Default_Department__c: "Residential Solar", Active__c: true });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Gone", Last_Name__c: "Exec", Access_Level__c: "Executive", Default_Department__c: "Service", Active__c: false });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Jake", Last_Name__c: "Tech", Access_Level__c: "Technician", Default_Department__c: "Service", Active__c: true });
  const jake = fake.store.Sundial_User__c.at(-1);
  fake.notes.length = 0;
  const intake = { systemOwnership: "Lease", propertyType: "Residential", existingHarmonSystem: "Yes", inverterManufacturer: "SolarEdge", typeOfService: "Repair", description: "Inverter shows a red light since Tuesday", nextStep: "Schedule a visit", serviceClubInterest: "Maybe later", warrantyNotes: "Panels: 25 yr SunPower. Inverter: Enphase to 2031.", bogus: "x" };
  const made = await call(h, "POST", "/service/customers", { customer: { new: { firstName: "Ivy", lastName: "Intake", phone: "602-555-0199" } }, intake });
  assert.equal(made.status, 201);
  const ivy = fake.store.Sundial_Customer__c.find((c) => c.Id === made.body.customerId);
  assert.equal(ivy.System_Ownership__c, "Lease");
  assert.equal(ivy.Property_Type__c, "Residential");
  assert.equal(ivy.Existing_Harmon_System__c, "Yes");
  assert.equal(ivy.Inverter_Manufacturer__c, "SolarEdge");
  assert.equal(ivy.Type_of_Service__c, "Repair");
  assert.equal(ivy.Description__c, "Inverter shows a red light since Tuesday");
  assert.equal(ivy.Next_Step__c, "Schedule a visit");
  assert.equal(ivy.Service_Club_Interest__c, "Maybe later");
  assert.equal(ivy.Warranty_Notes__c, "Panels: 25 yr SunPower. Inverter: Enphase to 2031.", "free text, no picklist check (D-081)");
  assert.equal(ivy.Service_Stage__c, "New");
  // D-074 am. 5: intake answers were written → ONE "New Service intake" bell (not also "nobody
  // assigned") to the intake audience: the ACTIVE Service Admin / Manager / Executive by default
  // (Sam is Sales, Gone is inactive, Jake is a tech — they hear it only if they opted in), minus Paige who did it.
  assert.equal(fake.notes.length, 1, JSON.stringify(fake.notes));
  assert.equal(fake.notes[0].to, "audience");
  assert.equal(fake.notes[0].category, "service_new_intake");
  assert.equal(fake.notes[0].kind, "intake");
  assert.deepEqual(fake.notes[0].defaultUserSfIds.sort(), [USER, larry.Id].sort());
  assert.ok(fake.notes[0].exceptUserSfIds.includes(USER), "Paige did it");
  assert.match(fake.notes[0].title, /New Service intake: Ivy Intake/);
  assert.equal(fake.notes[0].url, `/service/customers/${ivy.Id}`, "Add to Service: the customer's Service view");
  assert.equal(fake.notes[0].dedupeKey.startsWith(`service_new_intake:${ivy.Id}:customer:`), true);
  // an unknown picklist value is a warning, never a refusal — and an answer NOT written is not an
  // intake: this customer rings "New Service customer — nobody assigned" (its own switch now)
  fake.notes.length = 0;
  const warned = await call(h, "POST", "/service/customers", { customer: { new: { firstName: "Wal", lastName: "Warn", phone: "602-555-0198" } }, intake: { inverterManufacturer: "Acme" } });
  assert.equal(warned.status, 201);
  assert.match(warned.body.warnings.join(" "), /"Acme" is not a Inverter_Manufacturer__c value/);
  assert.equal(fake.notes.length, 1);
  assert.equal(fake.notes[0].category, "service_new_customer");
  assert.equal(fake.notes[0].kind, "customer_unassigned");
  assert.match(fake.notes[0].title, /New Service customer — nobody assigned/);
  assert.deepEqual(fake.notes[0].defaultUserSfIds.sort(), [USER, larry.Id].sort());
  assert.ok(fake.notes[0].exceptUserSfIds.includes(USER));
  assert.match(fake.notes[0].dedupeKey, /^service_intake:unassigned:/, "the old dedupe prefix is kept");
  // Add to Service with the request's own "Tell us more" (request.description) is an intake too.
  fake.notes.length = 0;
  await call(h, "POST", "/service/customers", { customer: { new: { firstName: "Tess", lastName: "Tell", phone: "602-555-0195" } }, request: { description: "Panels squeal at noon" } });
  assert.deepEqual(fake.notes.map((n) => n.kind), ["intake"]);
  // alert 2: created WITH an assignee → the assignee hears it, the managers do not
  fake.notes.length = 0;
  const assigned = await call(h, "POST", "/service/customers", { customer: { new: { firstName: "Al", lastName: "Assigned", phone: "602-555-0197" } }, request: { assignedTo: jake.Id } });
  assert.equal(assigned.status, 201);
  assert.equal(fake.notes.length, 1);
  assert.equal(fake.notes[0].kind, "customer_assigned");
  assert.equal(fake.notes[0].category, "service_intake", "assigned-to-you: always on");
  assert.deepEqual(fake.notes[0].userSfIds, [jake.Id]);
  assert.match(fake.notes[0].title, /Al Assigned was assigned to you/);
  assert.match(fake.notes[0].body, /Paige King put you in Assigned To/);
  // assigned AND intake answers: the assignee's bell, and the intake bell to everyone else (never the assignee twice)
  fake.notes.length = 0;
  await call(h, "POST", "/service/customers", { customer: { new: { firstName: "Bo", lastName: "Both", phone: "602-555-0194" } }, request: { assignedTo: larry.Id }, intake: { typeOfService: "Repair" } });
  assert.deepEqual(fake.notes.map((n) => n.kind), ["customer_assigned", "intake"]);
  assert.deepEqual(fake.notes[0].userSfIds, [larry.Id]);
  assert.ok(fake.notes[1].exceptUserSfIds.includes(larry.Id), "Larry was just rung as the assignee");
  assert.match(fake.notes[1].body, /someone is in Assigned To/);
  // assigning yourself is silent
  fake.notes.length = 0;
  await call(h, "POST", "/service/customers", { customer: { new: { firstName: "Me", lastName: "Mine", phone: "602-555-0196" } }, request: { assignedTo: USER } });
  assert.equal(fake.notes.length, 0, "self-assignment: no alert");
  // the estimate popup on an EXISTING archived customer: the intake answers land, the un-archive alerts the managers
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Old Archived", Primary_Email__c: "oa@x.com", Customer_Type__c: "Service", Requested_Project_Types__c: "Service", Archived__c: true });
  const oaId = fake.store.Sundial_Customer__c.at(-1).Id;
  fake.notes.length = 0;
  const est = await call(h, "POST", "/service/estimates", { customer: { id: oaId }, intake: { typeOfService: "Inspection", description: "Annual check" } });
  assert.equal(est.status, 201);
  const oa = fake.store.Sundial_Customer__c.find((c) => c.Id === oaId);
  assert.equal(oa.Archived__c, false);
  assert.equal(oa.Type_of_Service__c, "Inspection");
  assert.equal(oa.Description__c, "Annual check");
  assert.equal(fake.notes.length, 1, "one bell: the intake, not also 'back in Service'");
  assert.equal(fake.notes[0].kind, "intake");
  assert.equal(fake.notes[0].url, `/service/estimates/${est.body.estimateId ?? est.body.id}`);
  assert.equal(fake.notes[0].recordType, "estimate");
  // the same archived customer WITHOUT answers: the un-archive bell, on its own switch
  oa.Archived__c = true;
  fake.notes.length = 0;
  await call(h, "POST", "/service/estimates", { customer: { id: oaId } });
  assert.deepEqual(fake.notes.map((n) => [n.category, n.kind]), [["service_new_customer", "customer_unassigned"]]);
  assert.match(fake.notes[0].title, /Old Archived is back in Service — nobody assigned/);
  // the same existing, already-Service, not-archived customer again: no alert (nothing is new about them)
  fake.notes.length = 0;
  await call(h, "POST", "/service/jobs", { customer: { id: oaId }, job: {} });
  assert.equal(fake.notes.length, 0, "an existing Service customer reused with no intake answers (the APS work orders): nobody is told");
  // the New Job popup WITH an answer: one intake bell, linked to the job
  const withIntake = await call(h, "POST", "/service/jobs", { customer: { id: oaId }, job: {}, intake: { description: "Breaker trips" } });
  assert.equal(withIntake.status, 201);
  assert.equal(fake.notes.length, 1);
  assert.equal(fake.notes[0].kind, "intake");
  assert.equal(fake.notes[0].url, `/service/jobs/${withIntake.body.jobId}`);
  assert.equal(fake.notes[0].dedupeKey, `service_new_intake:${oaId}:${withIntake.body.jobId}`);
  // D-074 am. 6 (2026-12-17): a partner work order never rings, even with an answer saved and a
  // brand-new customer — every non-Customer Bill To type; the Internal "Came in by" is silent too.
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "APS", Is_Company__c: true, Company_Name__c: "APS" });
  const apsId = fake.store.Sundial_Customer__c.at(-1).Id;
  for (const [i, billToType] of ["Leasing Partner", "Other", "Manufacturer", "Internal Warranty"].entries()) {
    fake.notes.length = 0;
    const p = await call(h, "POST", "/service/jobs", { customer: { new: { firstName: "Pat", lastName: `Partner${i}`, phone: `602-555-01${70 + i}` } }, job: { billToType, billToCustomerId: apsId }, intake: { description: "Partner work order" } });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    assert.equal(p.body.customerCreated, true);
    assert.equal(fake.notes.length, 0, `${billToType}: no intake bell and no new-customer bell`);
  }
  fake.notes.length = 0;
  const pe = await call(h, "POST", "/service/estimates", { customer: { id: oaId }, estimate: { billToType: "Leasing Partner", billToCustomerId: apsId }, intake: { description: "Partner estimate" } });
  assert.equal(pe.status, 201, JSON.stringify(pe.body));
  assert.equal(fake.notes.length, 0, "the estimate popup's partner Bill To is silent too");
  const internal = await call(h, "POST", "/service/jobs", { customer: { id: oaId }, job: { intakeChannel: "Internal" }, intake: { description: "Office follow-up" } });
  assert.equal(internal.status, 201);
  assert.equal(fake.notes.length, 0, "Came in by = Internal: the office's own job");
  const homeowner = await call(h, "POST", "/service/jobs", { customer: { id: oaId }, job: { billToType: "Customer", intakeChannel: "Phone" }, intake: { description: "Homeowner call" } });
  assert.equal(homeowner.status, 201);
  assert.deepEqual(fake.notes.map((n) => n.kind), ["intake"], "Bill To Customer still rings");
  fake.store.Sundial_User__c.length = 0;

  // The org without the package: the customer is created and the reason is said.
  fake.flags.noServiceFields = true;
  const h2 = makeHandler(fake);
  const bare = await call(h2, "POST", "/service/customers", { customer: { new: { firstName: "Bare", lastName: "Org", email: "bare@x.com" } } });
  assert.equal(bare.status, 201);
  assert.equal(bare.body.serviceStage, null);
  assert.match(bare.body.warnings.join(" "), /Service_Stage__c is not in this org yet/);
});

test("quick-create job with a NEW customer: customer tagged Service, estimate + job linked 1:1, lines snapshotted, totals stored", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Price_Book_Item__c", { Client__c: TENANT, Name: "Standard Service Call", Item_Code__c: "SVC-CALL-STD", Version__c: 1, Is_Active__c: true, Kind__c: "Labor", Labor_Price__c: 275, Default_Quantity__c: 1, Taxable__c: false, Description__c: "Truck roll + 1.5h diagnosis" });
  const item = fake.store.Sundial_Price_Book_Item__c[0];
  const h = makeHandler(fake);
  const r = await call(h, "POST", "/service/jobs", {
    customer: { new: { firstName: "Ann", lastName: "Lee", email: "ann@example.com", phone: "602-555-0100", street: "123 N Main St", city: "Phoenix", state: "Arizona", postalCode: "85001" } },
    job: { issueDescription: "Inverter fault", priority: "High" },
    lines: [{ priceBookItemId: item.Id }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.customerCreated, true);
  const cust = fake.store.Sundial_Customer__c[0];
  assert.equal(cust.Requested_Project_Types__c, "Service");
  assert.equal(cust.Customer_Type__c, "Service", "the department tag (2026-09-19) is set the same way");
  assert.equal(cust.State__c, "AZ");
  assert.equal(cust.Client__c, TENANT);
  const est = fake.store.Sundial_Estimate__c[0];
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal(job.Estimate__c, est.Id);
  assert.equal(est.Service_Job__c, job.Id);
  assert.equal(job.Sundial_Customer__c, cust.Id);
  assert.equal(job.Customer_Name_at_Creation__c, "Ann Lee");
  assert.equal(job.Issue_Description__c, "Inverter fault");
  assert.equal(job.Bill_To_Type__c, "Customer");
  const line = fake.store.Sundial_Service_Line__c[0];
  assert.equal(line.Estimate__c, est.Id);
  assert.equal(line.Unit_Price__c, 275);
  assert.equal(line.Source__c, "Price Book");
  assert.equal(est.Total__c, 275);
  assert.equal(est.Labor_Subtotal__c, 275);
  assert.equal(r.body.totals.Total__c, 275);
  // Activity tracker: customer created, job created — every row stamped with the actor.
  const events = fake.activity.map((a) => a.event);
  assert.deepEqual(events, ["customer_created", "job_created"]);
  assert.ok(fake.activity.every((a) => a.actor_name === "Paige King" && a.actor_user_sf_id === USER && a.client_sf_id === TENANT));
  assert.equal(fake.activity[1].job_sf_id, job.Id);
  assert.equal(fake.activity[1].estimate_sf_id, est.Id);
  assert.equal(fake.activity[1].details.linesCreated, 1);
  const feed = await call(h, "GET", `/service/jobs/${job.Id}/activity`);
  assert.equal(feed.status, 200);
  assert.equal(feed.body.activity.length, 2);
  assert.equal(feed.body.activity[0].event, "job_created", "newest first");
});

test("new customer that looks like an existing one → 409 with candidates; confirmNew creates anyway; existing id gets Service union-added", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Bob Ray", Primary_Email__c: "bob@x.com", Requested_Project_Types__c: "Solar", Customer_Type__c: "Solar" });
  const existing = fake.store.Sundial_Customer__c[0];
  const h = makeHandler(fake);
  const dup = await call(h, "POST", "/service/estimates", { customer: { new: { firstName: "Robert", lastName: "Ray", email: "BOB@x.com" } } });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.code, "DUPLICATE_CANDIDATES");
  assert.deepEqual(dup.body.candidates[0].reasons, ["email"]);
  assert.equal(fake.store.Sundial_Estimate__c.length, 0);

  const forced = await call(h, "POST", "/service/estimates", { customer: { new: { firstName: "Robert", lastName: "Ray", email: "BOB@x.com" }, confirmNew: true } });
  assert.equal(forced.status, 201);
  assert.equal(fake.store.Sundial_Customer__c.length, 2);

  const picked = await call(h, "POST", "/service/estimates", { customer: { id: existing.Id } });
  assert.equal(picked.status, 201);
  assert.equal(existing.Requested_Project_Types__c, "Solar;Service");
  assert.equal(existing.Customer_Type__c, "Solar;Service", "a Solar customer who books service is both");
  // A second pick does not rewrite the fields.
  const before = fake.calls.updates.length;
  await call(h, "POST", "/service/estimates", { customer: { id: existing.Id } });
  const tagWrites = fake.calls.updates.slice(before).filter((u) => u.fields.Requested_Project_Types__c || u.fields.Customer_Type__c);
  assert.equal(tagWrites.length, 0);
});

test("cross-tenant customer id is a 404, never a create", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: OTHER_TENANT, Name: "Not Yours" });
  const h = makeHandler(fake);
  const r = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id } });
  assert.equal(r.status, 404);
  assert.equal(fake.store.Sundial_Estimate__c.length, 0);
});

test("estimate lifecycle: add ad-hoc + catalog lines, patch discount, send versions + token, approve stages lines, create-job once", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Cy", Primary_Phone__c: "602-555-0001", City__c: "Mesa" });
  await fake.deps.sfCreateRecord("Sundial_Price_Book_Item__c", { Client__c: TENANT, Name: "Disconnect", Item_Code__c: "MAT-DISC", Version__c: 1, Is_Active__c: true, Kind__c: "Material", Material_Price__c: 120, Material_Cost__c: 60, Taxable__c: true });
  const cust = fake.store.Sundial_Customer__c[0];
  const item = fake.store.Sundial_Price_Book_Item__c[0];
  const h = makeHandler(fake);

  const c = await call(h, "POST", "/service/estimates", { customer: { id: cust.Id }, estimate: { taxRate: 8.6 } });
  assert.equal(c.status, 201);
  const estId = c.body.id;

  const l1 = await call(h, "POST", `/service/estimates/${estId}/lines`, { description: "Labor", kind: "Labor", unitPrice: 275 });
  assert.equal(l1.status, 201);
  const l2 = await call(h, "POST", `/service/estimates/${estId}/lines`, { priceBookItemId: item.Id, quantity: 2 });
  assert.equal(l2.status, 201);
  // labor 275 (not taxable) + material 240 (taxable) = 515; tax 8.6% of 240 = 20.64
  assert.equal(l2.body.totals.Subtotal__c, 515);
  assert.equal(l2.body.totals.Tax_Amount__c, 20.64);
  assert.equal(l2.body.totals.Total__c, 535.64);

  const p = await call(h, "PATCH", `/service/estimates/${estId}`, { discountScope: "Material", discountType: "Percent", discountValue: 10, bogus: 1 });
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.rejectedFields, ["bogus"]);
  assert.equal(p.body.totals.Discount_Amount__c, 24);
  // net 491; taxable 240 scaled 240*491/515 = 228.815... * .086 = 19.68
  assert.equal(p.body.totals.Tax_Amount__c, 19.68);
  assert.equal(p.body.totals.Total__c, 510.68);

  // Cy has a phone and no email: an email send with nothing in the box is refused before
  // anything is recorded (D-072 amendment 12), then goes out to the typed address.
  const s0 = await call(h, "POST", `/service/estimates/${estId}/send`, {});
  assert.equal(s0.status, 400);
  assert.equal(s0.body.code, "RECIPIENT_REQUIRED");
  assert.deepEqual(s0.body.missing, ["email"]);
  assert.equal(fake.store.Sundial_Estimate__c[0].Version__c, 0, "nothing recorded");
  const s1 = await call(h, "POST", `/service/estimates/${estId}/send`, { to: "cy@example.com" });
  assert.equal(s1.status, 200);
  assert.equal(s1.body.version, 1);
  assert.equal(s1.body.publicToken, "TOKEN123");
  assert.equal(s1.body.validUntil, "2026-10-10");
  const s2 = await call(h, "POST", `/service/estimates/${estId}/send`, { via: "SMS" });
  assert.equal(s2.body.version, 2);
  const est = fake.store.Sundial_Estimate__c[0];
  const log = JSON.parse(est.Version_Log__c);
  assert.equal(log.length, 2);
  assert.equal(log[1].sentVia, "SMS");
  assert.equal(log[1].lines.length, 2);
  assert.equal(est.Status__c, "Sent");

  const a = await call(h, "POST", `/service/estimates/${estId}/approve`, { method: "Signed", name: "Cy Customer" });
  assert.equal(a.status, 200);
  assert.equal(fake.store.Sundial_Estimate__c[0].Approval_Method__c, "Signed");
  assert.equal(a.body.approvedVersion, 2);
  assert.equal(a.body.approvedAmount, 510.68);
  assert.ok(fake.store.Sundial_Service_Line__c.every((l) => l.Stage__c === "Approved"));

  const j = await call(h, "POST", `/service/estimates/${estId}/create-job`, { job: { priority: "Emergency" } });
  assert.equal(j.status, 201);
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal(job.Intake_Channel__c, "Estimate Conversion");
  assert.equal(job.Priority__c, "Emergency");
  assert.equal(fake.store.Sundial_Estimate__c[0].Service_Job__c, job.Id);
  const again = await call(h, "POST", `/service/estimates/${estId}/create-job`, {});
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "ESTIMATE_HAS_JOB");

  // Lines stay editable after they are added (Tim, 9/11): a description-only edit on an
  // approved line keeps it Approved; a price edit drops it to Proposed for re-approval and
  // flags the override against the catalog.
  const catalogLine = fake.store.Sundial_Service_Line__c.find((l) => l.Price_Book_Item__c);
  const d1 = await call(h, "PATCH", `/service/estimates/${estId}/lines/${catalogLine.Id}`, { description: "Square D disconnect, 60A, as discussed on site" });
  assert.equal(d1.status, 200);
  // 2026-10-16: a long scope line is stored whole (the field is a Long Text Area; the Lambda reads its length from the describe)
  const scope = "Remove existing (45) solar modules and associated racking components as well as all standoffs/flashings for all (45) modules being removed. Store solar modules and related racking material onsite. Upon completion of roof repairs Harmon will return and reinstall the modules and racking, replace any flashings that cannot be reused, and recommission the system.";
  const dLong = await call(h, "PATCH", `/service/estimates/${estId}/lines/${catalogLine.Id}`, { description: scope });
  assert.equal(dLong.status, 200);
  assert.equal(catalogLine.Description__c, scope, "nothing cut off");
  fake.flags.shortLineDescription = true; // the old Text(255) org (a fresh handler: the describe is cached per handler): refused with the count, never trimmed
  const dShort = await call(makeHandler(fake), "PATCH", `/service/estimates/${estId}/lines/${catalogLine.Id}`, { description: `${scope} And more.` });
  delete fake.flags.shortLineDescription;
  assert.equal(dShort.status, 400);
  assert.equal(dShort.body.code, "LINE_INVALID");
  assert.match(dShort.body.message, /this field holds 255/);
  assert.equal(catalogLine.Description__c, scope, "the stored text is untouched by a refused edit");
  assert.equal(d1.body.needsReapproval, false);
  assert.equal(catalogLine.Stage__c, "Approved");
  const d2 = await call(h, "PATCH", `/service/estimates/${estId}/lines/${catalogLine.Id}`, { unitPrice: 135 });
  assert.equal(d2.status, 200);
  assert.equal(d2.body.needsReapproval, true);
  assert.equal(catalogLine.Stage__c, "Proposed");
  assert.equal(catalogLine.Price_Overridden__c, true);
  assert.equal(catalogLine.Unit_Price__c, 135);
  const noop = await call(h, "PATCH", `/service/estimates/${estId}/lines/${catalogLine.Id}`, { unitPrice: 135 });
  assert.equal(noop.body.unchanged, true);

  // The estimate's pre-job history was re-keyed to the job when the job was created, so
  // the job feed starts at the first quote.
  const feed = await call(h, "GET", `/service/jobs/${job.Id}/activity`);
  const evs = feed.body.activity.map((a) => a.event).reverse();
  assert.deepEqual(evs, ["customer_tagged", "estimate_created", "line_added", "line_added", "estimate_updated", "estimate_sent", "estimate_sent", "estimate_approved", "job_created", "line_updated", "line_updated", "line_updated"]); // the third line_updated is the long-scope edit (2026-10-16); the refused one wrote nothing
  const priceEdit = feed.body.activity[0];
  assert.deepEqual(priceEdit.details.fields.Unit_Price__c, { from: 120, to: 135 });
  assert.equal(priceEdit.details.needsReapproval, true);

  // After the price edit: labor 275 + material 2 x 135 = 545; 10% material discount 27;
  // net 518; tax on 270 scaled by 518/545 at 8.6% = 22.07 → 540.07.
  const g = await call(h, "GET", `/service/estimates/${estId}`);
  assert.equal(g.status, 200);
  assert.equal(g.body.lines.length, 2);
  assert.equal(g.body.totals.total, 540.07);
});

test("save an ad-hoc line to the price book: PATCH priceBookItemId links the line, adopts the item's split, keeps the price", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "L" });
  const h = makeHandler(fake);
  const e = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Replace 200A main breaker", kind: "Material", unitPrice: 340, quantity: 1 }] });
  assert.equal(e.status, 201);
  const line = fake.store.Sundial_Service_Line__c[0];
  assert.equal(line.Source__c, "Ad hoc");
  assert.equal(line.Price_Book_Item__c, undefined);

  // The portal creates the item from the line, then links the line to it.
  const item = await call(h, "POST", "/service/price-book-items", { name: "Replace 200A main breaker", itemCode: "MAT-MAIN-200", kind: "Material", materialPrice: 340, materialCost: 190, taxable: true });
  assert.equal(item.status, 201);
  const link = await call(h, "PATCH", `/service/estimates/${e.body.id}/lines/${line.Id}`, { priceBookItemId: item.body.id });
  assert.equal(link.status, 200);
  assert.equal(link.body.priceBookItemId, item.body.id);
  assert.equal(line.Price_Book_Item__c, item.body.id);
  assert.equal(line.Source__c, "Price Book");
  assert.equal(line.Unit_Price__c, 340, "the line's own price is kept");
  assert.equal(line.Unit_Material_Price__c, 340);
  assert.equal(line.Unit_Material_Cost__c, 190);
  assert.equal(line.Taxable__c, true, "taxability comes from the item");
  assert.equal(line.Price_Overridden__c, false, "saved at the item's own price → not an override");
  assert.equal(line.Description__c, "Replace 200A main breaker");
  const feed = fake.store.Sundial_Service_Line__c.length; // unchanged: no new line was created
  assert.equal(feed, 1);

  // Linking to a superseded version is refused; an unknown id too.
  await call(h, "POST", `/service/price-book-items/${item.body.id}/new-version`, { materialPrice: 360 });
  const stale = await call(h, "PATCH", `/service/estimates/${e.body.id}/lines/${line.Id}`, { priceBookItemId: item.body.id });
  assert.equal(stale.status, 400);
  assert.equal(stale.body.code, "ITEM_NOT_ACTIVE");
  const missing = await call(h, "PATCH", `/service/estimates/${e.body.id}/lines/${line.Id}`, { priceBookItemId: "a0X000000000000AAA" });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.code, "ITEM_NOT_FOUND");
});

test("a deleted line leaves the cache too: the office's delete and an unbilled Time line, this tenant's row only; a cache failure falls back to the stale flag", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Del", City__c: "Mesa" });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Jake", Last_Name__c: "Dorsey", Hourly_Bill_Rate__c: 100 });
  const h = makeHandler(fake);
  await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "A", kind: "Labor", unitPrice: 10 }, { description: "B", kind: "Labor", unitPrice: 20 }] });
  const jobId = fake.store.Sundial_Service_Job__c[0].Id;
  const estId = fake.store.Sundial_Estimate__c[0].Id;
  const [a, b] = fake.store.Sundial_Service_Line__c;
  fake.lineCache.push({ sf_id: a.Id, client_sf_id: TENANT }, { sf_id: a.Id, client_sf_id: "a0Xother00000001" }, { sf_id: b.Id, client_sf_id: TENANT });
  const lineFlags = () => fake.stale.filter((s) => s.table === "sundial_service_line_cache").length;

  assert.equal((await call(h, "DELETE", `/service/estimates/${estId}/lines/${a.Id}`)).status, 200);
  assert.deepEqual(fake.lineCache, [{ sf_id: a.Id, client_sf_id: "a0Xother00000001" }, { sf_id: b.Id, client_sf_id: TENANT }]);

  // A billed call switched off deletes its Time line the same way.
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Name: "SC-1", Sundial_Service_Job__c: jobId, Tech__c: fake.store.Sundial_User__c[0].Id, Status__c: "Complete", Actual_Start__c: "2026-09-14T15:00:00Z", Actual_End__c: "2026-09-14T16:00:00Z" });
  const callId = fake.store.Sundial_Service_Call__c[0].Id;
  await call(h, "POST", `/service/jobs/${jobId}/labor`, { calls: [{ id: callId, billable: true }] });
  const time = fake.store.Sundial_Service_Line__c.find((l) => l.Source__c === "Time");
  fake.lineCache.push({ sf_id: time.Id, client_sf_id: TENANT });
  const off = await call(h, "POST", `/service/jobs/${jobId}/labor`, { calls: [{ id: callId, billable: false }] });
  assert.deepEqual(off.body.applied.map((x) => x.action), ["removed"]);
  assert.ok(!fake.lineCache.some((r) => r.sf_id === time.Id));

  // Salesforce refuses the delete: the line still exists, so its cached copy stays.
  const realDelete = fake.deps.sfDeleteRecord;
  fake.deps.sfDeleteRecord = async () => { throw Object.assign(new Error("no"), { sfStatus: 400 }); };
  assert.equal((await call(makeHandler(fake), "DELETE", `/service/estimates/${estId}/lines/${b.Id}`)).status, 502);
  assert.ok(fake.lineCache.some((r) => r.sf_id === b.Id));
  fake.deps.sfDeleteRecord = realDelete;

  // The cache is down: the user's delete still succeeds and the row is flagged stale.
  fake.flags.cacheDeleteFails = true;
  const before = lineFlags();
  assert.equal((await call(makeHandler(fake), "DELETE", `/service/estimates/${estId}/lines/${b.Id}`)).status, 200);
  assert.equal(lineFlags(), before + 1);
});

test("templates: add-template re-snapshots from the ACTIVE version, keeps quantity", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "T" });
  await fake.deps.sfCreateRecord("Sundial_Price_Book_Item__c", { Client__c: TENANT, Name: "Inverter", Item_Code__c: "INV-7", Version__c: 1, Is_Active__c: true, Kind__c: "Equipment", Labor_Price__c: 500, Material_Price__c: 2000, Taxable__c: true });
  const v1 = fake.store.Sundial_Price_Book_Item__c[0];
  const h = makeHandler(fake);
  const t = await call(h, "POST", "/service/estimates", { isTemplate: true, estimate: { templateName: "Fronius 7.7" }, lines: [{ priceBookItemId: v1.Id, quantity: 1 }, { description: "Permit", kind: "Fee", unitPrice: 150 }] });
  assert.equal(t.status, 201);
  assert.equal(fake.store.Sundial_Estimate__c[0].Status__c, "Template");
  // Price goes up via new-version
  const nv = await call(h, "POST", `/service/price-book-items/${v1.Id}/new-version`, { materialPrice: 2200 });
  assert.equal(nv.status, 201);
  assert.equal(nv.body.version, 2);
  assert.equal(v1.Is_Active__c, false);
  assert.equal(v1.Superseded_By__c, nv.body.id);
  // Working estimate from the template
  const e = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, templateId: t.body.id });
  assert.equal(e.status, 201);
  assert.equal(e.body.linesCreated, 2);
  const lines = fake.store.Sundial_Service_Line__c.filter((l) => l.Estimate__c === e.body.id);
  const inv = lines.find((l) => l.Price_Book_Item__c);
  assert.equal(inv.Price_Book_Item__c, nv.body.id, "points at v2, not the superseded v1");
  assert.equal(inv.Unit_Price__c, 2700);
  assert.equal(inv.Source__c, "Template");
  assert.equal(e.body.totals.Subtotal__c, 2850);
});

test("price book: duplicate active code 409; in-place edit blocked once referenced; deactivate", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "P" });
  const h = makeHandler(fake);
  const c1 = await call(h, "POST", "/service/price-book-items", { name: "Std", itemCode: "svc-call-std", kind: "Labor", laborPrice: 275 });
  assert.equal(c1.status, 201);
  const c2 = await call(h, "POST", "/service/price-book-items", { name: "Std again", itemCode: "SVC-CALL-STD", kind: "Labor", laborPrice: 300 });
  assert.equal(c2.status, 409);
  assert.equal(c2.body.code, "ITEM_CODE_IN_USE");
  const edit = await call(h, "PATCH", `/service/price-book-items/${c1.body.id}`, { laborPrice: 280, itemCode: "HACK" });
  assert.equal(edit.status, 200);
  assert.equal(fake.store.Sundial_Price_Book_Item__c[0].Item_Code__c, "SVC-CALL-STD");
  const e = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ priceBookItemId: c1.body.id }] });
  assert.equal(e.status, 201);
  const locked = await call(h, "PATCH", `/service/price-book-items/${c1.body.id}`, { laborPrice: 999 });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.code, "ITEM_IN_USE");
  const off = await call(h, "POST", `/service/price-book-items/${c1.body.id}/deactivate`, {});
  assert.equal(off.status, 200);
  assert.equal(fake.store.Sundial_Price_Book_Item__c[0].Is_Active__c, false);
  const stale = await call(h, "POST", `/service/price-book-items/${c1.body.id}/new-version`, { laborPrice: 1 });
  assert.equal(stale.body.code, "ITEM_NOT_ACTIVE");
});

test("access: a sales-scope or none-scope caller is refused before any Salesforce call", async () => {
  for (const access of [{ level: "Sales Rep", scope: "own", userId: USER, tenantId: TENANT, dealerId: "D1" }, { level: "Technician", scope: "none", userId: USER, tenantId: TENANT }]) {
    const fake = fakeSalesforce();
    const h = makeHandler(fake, { access });
    const r = await call(h, "POST", "/service/estimates", { customer: { new: { firstName: "X", email: "x@y.z" } } });
    assert.equal(r.status, 403, access.level);
    assert.equal(fake.calls.queries.length, 0);
  }
});

test("job create failure after the estimate was created compensates and reports", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Q" });
  const realCreate = fake.deps.sfCreateRecord;
  fake.deps.sfCreateRecord = async (obj, fields) => {
    if (obj === "Sundial_Service_Job__c") throw Object.assign(new Error("boom"), { sfStatus: 400, sfBody: "REQUIRED_FIELD_MISSING" });
    return realCreate(obj, fields);
  };
  const h = makeHandler(fake);
  const r = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id } });
  assert.equal(r.status, 502);
  assert.equal(r.body.estimateRemoved, true);
  assert.equal(fake.store.Sundial_Estimate__c.length, 0);
});

test("renderEstimateDocument: escapes, hides markup, shows discount/tax/deposit rows, preview watermark", () => {
  const { html, title } = renderEstimateDocument({
    estimate: { Name: "EST-00007", Version__c: 2, Customer_Name_at_Creation__c: "O'Brien <Bob>", Scope_Summary__c: "Replace inverter", Discount_Source__c: "Service Plan", Deposit_Required__c: true, Tax_Jurisdiction__c: "Phoenix" },
    lines: [
      { Description__c: "Labor <b>", Quantity__c: 1.5, Unit_of_Measure__c: "Hour", Unit_Price__c: 200, Line_Total__c: 300, Stage__c: "Approved" },
      { Description__c: "Gone", Quantity__c: 1, Unit_Price__c: 999, Line_Total__c: 999, Stage__c: "Removed" },
    ],
    totals: { subtotal: 300, discountAmount: 30, markupAmount: 50, taxAmount: 10, total: 330, depositAmount: 82.5 },
    brand: { companyName: "Acme Solar", licenseLine: "ROC #1" },
    options: { mode: "preview" },
  });
  assert.equal(title, "EST-00007 v2");
  assert.ok(html.includes("O&#39;Brien &lt;Bob&gt;"));
  assert.ok(html.includes("Labor &lt;b&gt;"));
  assert.ok(!html.includes("Gone"), "removed lines are not printed");
  assert.ok(!/markup/i.test(html), "markup is never printed");
  assert.ok(html.includes("Service plan discount"));
  assert.ok(html.includes("Total tax") && html.includes("Phoenix"), "D-081: the jurisdiction sits under Total tax");
  assert.ok(html.includes("Deposit due to schedule"));
  assert.ok(html.includes("PREVIEW"));
  assert.ok(html.includes("1.50 Hour"));
  assert.ok(html.includes("Acme Solar") && html.includes("ROC #1"));
});

test("the tenant's brand on the documents (2026-09-24): sundial/brand → logo on the preview page and IN the sent PDF, the terms + Service Club links in the footer; an unconfigured tenant still prints a name", async () => {
  const fake = fakeSalesforce();
  fake.brandSecret = {
    default: { termsUrl: "https://club.example.com/terms" },
    harmon: { companyName: "Test Service", logoUrl: "https://cdn.example.com/logo.jpg", tagline: "Solar service, done right", licenseLine: "ROC #000000", clubUrl: "https://club.example.com/", clubBlurb: "Join the club for member pricing." },
  };
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Br", Primary_Email__c: "br@example.com" });
  const h = makeHandler(fake);
  const c = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  const p = await call(h, "GET", `/service/estimates/${c.body.id}/preview`);
  assert.equal(p.status, 200);
  assert.ok(p.body.html.includes('<img class="logo" src="https://cdn.example.com/logo.jpg"'), "the page shows the logo");
  assert.ok(p.body.html.includes("Solar service, done right"));
  assert.ok(p.body.html.includes("ROC #000000"));
  assert.ok(p.body.html.includes('href="https://club.example.com/terms"'), "the default block's terms link");
  assert.ok(p.body.html.includes("Join the club for member pricing."), "the tenant's club copy");
  assert.ok(p.body.html.includes('href="https://club.example.com/"'));

  const s1 = await call(h, "POST", `/service/estimates/${c.body.id}/send`, {});
  assert.equal(s1.status, 200);
  const pdf = fake.emails[0].attachments[0].content;
  const raw = Buffer.from(pdf).toString("latin1");
  assert.ok(/\/Subtype\s*\/Image/.test(raw), "the sent PDF embeds the logo");
  assert.ok(fake.fetches.filter((u) => u === "https://cdn.example.com/logo.jpg").length === 1, "fetched once, then cached");

  // The same handler, a tenant with no block: no logo, only the default links — and (D-078)
  // NOT the Lambda's SERVICE_BRAND_NAME, which is the primary tenant's name: it prints its own slug.
  const other = makeHandler(fake, { tenantSlug: "other" });
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Oth" });
  const c2 = await call(other, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[1].Id } });
  const p2 = await call(other, "GET", `/service/estimates/${c2.body.id}/preview`);
  assert.ok(!p2.body.html.includes('class="logo"'));
  assert.ok(!p2.body.html.includes("Test Electric"), "never the primary tenant's env name");
  assert.ok(!p2.body.html.includes("Test Service"), "nor the primary tenant's block");
  assert.ok(p2.body.html.includes("Other"), "its own slug, capitalised, as before");
  assert.ok(p2.body.html.includes('href="https://club.example.com/terms"'));
  assert.ok(!p2.body.html.includes("club.example.com/\""));
});

test("GET …/preview returns the rendered document for a tenant-owned estimate, 404 otherwise", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Pv" });
  const h = makeHandler(fake);
  const c = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  const p = await call(h, "GET", `/service/estimates/${c.body.id}/preview`);
  assert.equal(p.status, 200);
  assert.ok(p.body.html.includes("Truck roll"));
  assert.ok(p.body.html.includes("$275.00"));
  assert.equal(p.body.title, fake.store.Sundial_Estimate__c[0].Name ?? "Estimate");
  const nf = await call(h, "GET", "/service/estimates/000000000000000000/preview");
  assert.equal(nf.status, 404);
});

test("send: emails the customer the link, records delivery; degrades honestly with no email / no base URL / SES failure", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Em", Primary_Email__c: "em@example.com" });
  const h = makeHandler(fake);
  const c = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  const s1 = await call(h, "POST", `/service/estimates/${c.body.id}/send`, {});
  assert.equal(s1.status, 200);
  assert.equal(s1.body.delivery, "email");
  assert.equal(s1.body.recipient, "em@example.com");
  assert.equal(s1.body.publicUrl, "https://portal.example.com/estimate/TOKEN123");
  assert.equal(fake.emails.length, 1);
  assert.ok(fake.emails[0].subject.includes("$275.00"));
  assert.ok(fake.emails[0].html.includes("https://portal.example.com/estimate/TOKEN123"));
  assert.ok(fake.emails[0].text.includes("/estimate/TOKEN123"));
  const sentRow = fake.activity.find((a) => a.event === "estimate_sent");
  assert.equal(sentRow.details.delivery, "email");

  // The PDF of this version: rendered, stored with the estimate's files, attached to
  // the email, recorded in the version log and the activity row.
  const estId = c.body.id;
  assert.equal(s1.body.pdfKey, `SUNDIAL/${estId}/estimate-v1.pdf`);
  assert.ok(s1.body.pdfUrl.endsWith(`/SUNDIAL/${estId}/estimate-v1.pdf`));
  assert.equal(fake.puts.length, 1);
  assert.equal(fake.puts[0].contentType, "application/pdf");
  assert.ok(fake.puts[0].bytes > 1000);
  assert.equal(fake.emails[0].attachments.length, 1);
  assert.ok(fake.emails[0].attachments[0].fileName.endsWith("-v1.pdf"));
  assert.equal(Buffer.from(fake.emails[0].attachments[0].content.slice(0, 5)).toString(), "%PDF-");
  const rec = fake.store.Sundial_Estimate__c.find((r) => r.Id === estId);
  assert.equal(JSON.parse(rec.Version_Log__c)[0].pdfKey, `SUNDIAL/${estId}/estimate-v1.pdf`);
  assert.equal(sentRow.details.pdfKey, `SUNDIAL/${estId}/estimate-v1.pdf`);
  const metaRows = fake.store.sundial_file_metadata || [];
  assert.equal(metaRows.length, 1);
  assert.equal(metaRows[0].category, "Estimate");
  assert.equal(metaRows[0].sf_record_id, estId);

  // Both with no phone anywhere: refused (the phone is named), nothing recorded.
  const s2x = await call(h, "POST", `/service/estimates/${c.body.id}/send`, { to: "other@example.com", via: "Both" });
  assert.equal(s2x.status, 400);
  assert.equal(s2x.body.code, "RECIPIENT_REQUIRED");
  assert.deepEqual(s2x.body.missing, ["phone"]);
  // A typed address that is not one: RECIPIENT_INVALID.
  const s2y = await call(h, "POST", `/service/estimates/${c.body.id}/send`, { to: "not-an-email", toPhone: "12", via: "Both" });
  assert.equal(s2y.status, 400);
  assert.equal(s2y.body.code, "RECIPIENT_INVALID");
  assert.deepEqual(s2y.body.invalid, ["email", "phone"]);
  // The box wins for both, and SMS is real now (lib/sms-send.js, the job's conversation):
  // Both = the email AND the text, each reported.
  const texts = [];
  fake.sms = { sendText: async (args) => (texts.push(args), { ok: true, code: null, error: null, to: "+16025550199", message: { id: "m1" } }) };
  const hs = makeHandler(fake);
  const s2 = await call(hs, "POST", `/service/estimates/${c.body.id}/send`, { to: "other@example.com", toPhone: "(602) 555-0199", via: "Both" });
  assert.equal(s2.status, 200, JSON.stringify(s2.body));
  assert.equal(s2.body.recipient, "other@example.com");
  assert.equal(s2.body.delivery, "both");
  assert.deepEqual(s2.body.recipients, { email: "other@example.com", phone: "+16025550199" });
  assert.equal(texts.length, 1);
  assert.equal(texts[0].to, "+16025550199");
  assert.ok(texts[0].body.includes("/estimate/TOKEN123"));
  assert.equal(texts[0].sentBy.name, "Paige King");
  assert.equal(s2.body.deliveryDetail, null);
  const sent2 = fake.activity.filter((a) => a.event === "estimate_sent").at(-1);
  assert.equal(sent2.details.via, "Both");
  assert.deepEqual(sent2.details.recipients, { email: "other@example.com", phone: "+16025550199" });
  // One half failing never undoes the other: the email goes, the text failure is reported.
  fake.sms = { sendText: async () => ({ ok: false, code: "SEND_FAILED", error: "The text was not sent (carrier).", to: "+16025550199", message: null }) };
  const s2z = await call(makeHandler(fake), "POST", `/service/estimates/${c.body.id}/send`, { toPhone: "6025550199", via: "Both" });
  assert.equal(s2z.status, 200);
  assert.equal(s2z.body.delivery, "email");
  assert.equal(s2z.body.recipient, "em@example.com");
  assert.ok(s2z.body.deliveryDetail.includes("Text failed"));
  fake.sms = null;

  // SES failure: version still bumps, delivery says recorded + why.
  fake.emailFails = true;
  const s3 = await call(h, "POST", `/service/estimates/${c.body.id}/send`, {});
  assert.equal(s3.body.version, 4);
  assert.equal(s3.body.delivery, "recorded");
  assert.ok(s3.body.deliveryDetail.includes("boom"));

  // No base URL configured: nothing goes out, and it says so.
  fake.emailFails = false;
  fake.publicBaseUrl = "";
  const h2 = makeHandler(fake);
  const s4 = await call(h2, "POST", `/service/estimates/${c.body.id}/send`, {});
  assert.equal(s4.body.version, 5);
  assert.equal(s4.body.delivery, "recorded");
  assert.ok(s4.body.deliveryDetail.includes("SERVICE_PUBLIC_BASE_URL"));
  assert.equal(s4.body.publicUrl, null);

  // S3 down: the send still goes through — email without the attachment, pdfKey null,
  // and the office is told.
  fake.publicBaseUrl = "https://portal.example.com";
  fake.putFails = true;
  const h3 = makeHandler(fake);
  const s5 = await call(h3, "POST", `/service/estimates/${c.body.id}/send`, {});
  assert.equal(s5.status, 200);
  assert.equal(s5.body.version, 6);
  assert.equal(s5.body.delivery, "email");
  assert.equal(s5.body.pdfKey, null);
  assert.ok(s5.body.deliveryDetail.includes("PDF could not be generated"));
  assert.equal(fake.emails.at(-1).attachments.length, 0);
});


test("send message + follow-ups (D-072 am. 23): message between greeting and estimate line, ≤ 500, blank = unchanged; follow-ups only on Sent / Viewed, in order, stamped in the send's write, status untouched", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Fu", Primary_Email__c: "fu@example.com" });
  const texts = [];
  fake.sms = { sendText: async (args) => (texts.push(args), { ok: true, code: null, error: null, to: "+16025550199", message: { id: "m1" } }) };
  const h = makeHandler(fake);
  const c = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  const id = c.body.id;
  const rec = () => fake.store.Sundial_Estimate__c.find((r) => r.Id === id);

  // A Draft cannot take a follow-up; nothing recorded.
  const d0 = await call(h, "POST", `/service/estimates/${id}/send`, { followUp: 1 });
  assert.equal(d0.status, 409);
  assert.equal(d0.body.code, "FOLLOW_UP_NOT_SENT");
  assert.equal(rec().Version__c ?? 0, 0);
  // Too long: refused, never cut; nothing recorded.
  const long = await call(h, "POST", `/service/estimates/${id}/send`, { message: "x".repeat(501) });
  assert.equal(long.status, 400);
  assert.equal(long.body.code, "MESSAGE_TOO_LONG");
  assert.equal(fake.emails.length, 0);
  // A bad step value.
  assert.equal((await call(h, "POST", `/service/estimates/${id}/send`, { followUp: 3 })).body.code, "FOLLOW_UP_INVALID");

  // First send, blank message (spaces): today's email and text exactly.
  const s1 = await call(h, "POST", `/service/estimates/${id}/send`, { message: "   ", via: "Both", toPhone: "6025550199" });
  assert.equal(s1.status, 200, JSON.stringify(s1.body));
  assert.equal(s1.body.followUp, null);
  const args = { est: rec(), total: 275, url: "https://portal.example.com/estimate/TOKEN123", brandName: "Harmon", validUntil: "2027-01-15", cardOnFile: false };
  assert.deepEqual(buildEstimateEmail({ ...args, message: "  \n " }), buildEstimateEmail(args), "blank message = the email byte-for-byte");
  assert.equal(buildEstimateText({ ...args, message: "" }), buildEstimateText(args), "blank message = the text byte-for-byte");
  assert.match(fake.emails[0].html, /,<\/p>\n  <p>Your estimate/, "no message block in the sent email");
  assert.ok(!texts[0].body.includes("\n"), "blank message = the one-line text");
  assert.match(texts[0].body, /^Your estimate /);
  const log1 = JSON.parse(rec().Version_Log__c)[0];
  assert.ok(!("message" in log1) && !("followUp" in log1), "a plain send's log entry is what it always was");

  // A resend WITH a message but no follow-up: the message shows, nothing moves.
  const s2 = await call(h, "POST", `/service/estimates/${id}/send`, { message: "Hi Fu,\nJust checking in <b>today</b>.", via: "Both", toPhone: "6025550199" });
  assert.equal(s2.status, 200);
  assert.equal(rec().Reminder_1_Sent_At__c ?? null, null, "a message alone is not a follow-up");
  const html = fake.emails[1].html;
  const iHello = html.indexOf("<p>Hello"), iMsg = html.indexOf("<p>Hi Fu,</p>"), iEst = html.indexOf("<p>Your estimate");
  assert.ok(iHello >= 0 && iHello < iMsg && iMsg < iEst, "greeting, then the message, then the estimate line");
  assert.ok(html.includes("<p>Just checking in &lt;b&gt;today&lt;/b&gt;.</p>"), "escaped, one <p> per line");
  assert.ok(fake.emails[1].text.indexOf("Just checking in") < fake.emails[1].text.indexOf("Your estimate"));
  assert.equal(texts[1].body, `Hi Fu,\nJust checking in <b>today</b>.\n\n${texts[0].body}`, "message, blank line, the whole link line");
  const sent2 = fake.activity.filter((a) => a.event === "estimate_sent").at(-1);
  assert.equal(sent2.details.message, "Hi Fu,\nJust checking in <b>today</b>.");
  assert.equal(JSON.parse(rec().Version_Log__c)[1].message, "Hi Fu,\nJust checking in <b>today</b>.");

  // Second follow-up before the first: refused.
  assert.equal((await call(h, "POST", `/service/estimates/${id}/send`, { followUp: 2 })).body.code, "FOLLOW_UP_ORDER");
  // The first follow-up from a Viewed estimate, recorded by phone (Manual): stamped, status unchanged rule.
  rec().Status__c = "Viewed";
  const f1 = await call(h, "POST", `/service/estimates/${id}/send`, { followUp: 1, via: "Manual" });
  assert.equal(f1.status, 200, JSON.stringify(f1.body));
  assert.equal(f1.body.followUp, 1);
  assert.ok(rec().Reminder_1_Sent_At__c);
  assert.equal(f1.body.firstFollowUpAt, rec().Reminder_1_Sent_At__c);
  assert.equal(f1.body.secondFollowUpAt, null);
  assert.equal(JSON.parse(rec().Version_Log__c).at(-1).followUp, 1);
  assert.equal(fake.activity.filter((a) => a.event === "estimate_sent").at(-1).details.followUp, 1);
  // Once each.
  assert.equal((await call(h, "POST", `/service/estimates/${id}/send`, { followUp: 1 })).body.code, "FOLLOW_UP_ORDER");
  const f2 = await call(h, "POST", `/service/estimates/${id}/send`, { followUp: 2, message: "Last check before we close this out." });
  assert.equal(f2.status, 200);
  assert.ok(rec().Reminder_2_Sent_At__c);
  assert.equal((await call(h, "POST", `/service/estimates/${id}/send`, { followUp: 2 })).body.code, "FOLLOW_UP_ORDER");
  // Approved: no follow-up.
  rec().Status__c = "Approved";
  assert.equal((await call(h, "POST", `/service/estimates/${id}/send`, { followUp: 1 })).body.code, "FOLLOW_UP_NOT_SENT");
  fake.sms = null;
});

test("address lookup (2026-09-22): unconfigured without the secret; suggestions via Google Places with the key server-side and the session passed through; a pick resolves to the four form fields", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  // No key → the form just types; never an error in the office's face.
  const u = await call(h, "GET", "/service/address/suggest", null, { q: "1 palm", session: "sess-0123456789" });
  assert.equal(u.status, 200);
  assert.deepEqual(u.body, { status: "unconfigured", suggestions: [] });
  assert.equal(fake.fetches.length, 0);

  fake.googleKey = "K";
  // Too short → nothing asked of Google.
  const short = await call(h, "GET", "/service/address/suggest", null, { q: "1 " });
  assert.deepEqual(short.body, { status: "ok", suggestions: [] });
  assert.equal(fake.fetches.length, 0);

  const s = await call(h, "GET", "/service/address/suggest", null, { q: "1 palm ln", session: "sess-0123456789" });
  assert.equal(s.status, 200);
  assert.equal(s.body.status, "ok");
  assert.deepEqual(s.body.suggestions, [
    { placeId: "PID1", main: "1 Palm Ln", secondary: "Mesa, AZ 85201, USA", text: "1 Palm Ln, Mesa, AZ 85201, USA" },
    { placeId: "PID2", main: "1 Palm Ln #4", secondary: "Mesa, AZ 85201, USA", text: "1 Palm Ln #4, Mesa, AZ 85201, USA" },
  ], "query predictions (not places) are dropped");
  const ac = fake.placesCalls[0];
  assert.equal(ac.headers["X-Goog-Api-Key"], "K", "the key rides in the header, server-side");
  assert.equal(ac.body.sessionToken, "sess-0123456789");
  assert.deepEqual(ac.body.includedRegionCodes, ["us"]);
  assert.equal(ac.body.locationBias, undefined, "no bias unless the secret carries one");
  assert.ok(!ac.url.includes("K"), "never the key in a URL");

  const p = await call(h, "GET", "/service/address/place/PID2", null, { session: "sess-0123456789" });
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.address, { street: "1 Palm Ln #4", city: "Mesa", state: "AZ", postalCode: "85201", formatted: "1 Palm Ln #4, Mesa, AZ 85201, USA", lat: 33.41, lng: -111.83 });
  const pc = fake.placesCalls[1];
  assert.equal(pc.headers["X-Goog-FieldMask"], "id,formattedAddress,addressComponents,location");
  assert.ok(pc.url.endsWith("/places/PID2?sessionToken=sess-0123456789"));

  // A bad place id is a 400, never a Google call; Google refusing is a 502 with a plain message.
  const badId = await call(h, "GET", "/service/address/place/no%20way!");
  assert.equal(badId.status, 400);
  fake.placesFails = true;
  const down = await call(h, "GET", "/service/address/suggest", null, { q: "1 palm ln" });
  assert.equal(down.status, 502);
  assert.equal(down.body.code, "ADDRESS_LOOKUP_FAILED");
});

test("street view: unconfigured without the secret; fetched once by pano id, cached in S3 + on the job; NONE remembered; refresh re-asks", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Sv", Primary_Phone__c: "602-555-0009", Street__c: "1 Palm Ln", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id } });
  assert.equal(j.status, 201);
  const jobId = fake.store.Sundial_Service_Job__c[0].Id;
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.ok(job.Address_at_Creation__c, "the job carries the snapshot address the lookup uses");

  // No Google key in Secrets Manager yet → the page shows the setup hint, nothing written.
  const u = await call(h, "GET", `/service/jobs/${jobId}/street-view`);
  assert.equal(u.status, 200);
  assert.equal(u.body.status, "unconfigured");
  assert.equal(fake.fetches.length, 0);

  fake.googleKey = "K";
  const first = await call(h, "GET", `/service/jobs/${jobId}/street-view`);
  assert.equal(first.status, 200);
  assert.equal(first.body.status, "ready");
  assert.equal(first.body.cached, false);
  assert.equal(fake.fetches.length, 2, "metadata, then the still");
  assert.ok(fake.fetches[0].includes("/streetview/metadata?location="));
  assert.ok(fake.fetches[0].includes("source=outdoor"));
  assert.ok(fake.fetches[1].includes("/streetview?") && fake.fetches[1].includes("location=") && fake.fetches[1].includes("source=outdoor"), "the still is asked for by ADDRESS so Google aims the camera at the house");
  assert.ok(!fake.fetches[1].includes("pano="), "never by panorama id — that shows the camera car's heading, i.e. the house across the street");
  // The key is stamped so a re-fetch lands at a NEW URL (the browser caches the old one).
  assert.match(fake.puts.at(-1).key, new RegExp(`^SUNDIAL/${jobId}/street-view-\\d{8}T\\d{6}Z-[0-9a-f]{4}\\.jpg$`));
  assert.equal(fake.puts.at(-1).contentType, "image/jpeg");
  assert.equal(job.Street_View_Image_Key__c, fake.puts.at(-1).key);
  assert.ok(first.body.url.endsWith(`/${fake.puts.at(-1).key}`));
  const firstKey = fake.puts.at(-1).key;

  // Second read: served from the job, Google not asked again.
  const second = await call(h, "GET", `/service/jobs/${jobId}/street-view`);
  assert.equal(second.body.cached, true);
  assert.equal(fake.fetches.length, 2);

  // The address changes (the job page clears the pointer): the next read re-asks Google,
  // writes a NEW key (a new URL — the browser's cache of the old one cannot hide it) and
  // removes the old file. The deletes are best-effort.
  fake.deletes = [];
  job.Street_View_Image_Key__c = null;
  job.Address_at_Creation__c = "77 New Rd, Tempe, AZ, 85281";
  const moved = await call(h, "GET", `/service/jobs/${jobId}/street-view`);
  assert.equal(moved.body.cached, false);
  assert.notEqual(job.Street_View_Image_Key__c, firstKey, "a fresh key, so a fresh URL");
  assert.ok(fake.fetches.at(-1).includes(encodeURIComponent("77 New Rd")), "asked for the NEW address");
  assert.deepEqual(fake.deletes, [], "nothing to delete when the pointer was already cleared — the old file stays until a refresh replaces it");
  const refreshed = await call(h, "GET", `/service/jobs/${jobId}/street-view`, null, { refresh: "1" });
  assert.equal(refreshed.body.cached, false);
  assert.equal(fake.deletes.length, 1, "a refresh removes the file it replaced");

  // No imagery → NONE remembered; the next read does not ask Google either.
  fake.streetViewStatus = "ZERO_RESULTS";
  const none = await call(h, "GET", `/service/jobs/${jobId}/street-view`, null, { refresh: "1" });
  assert.equal(none.body.status, "none");
  assert.equal(job.Street_View_Image_Key__c, "NONE");
  const fetchesAfterNone = fake.fetches.length;
  const noneAgain = await call(h, "GET", `/service/jobs/${jobId}/street-view`);
  assert.equal(noneAgain.body.status, "none");
  assert.equal(fake.fetches.length, fetchesAfterNone);

  // Cross-tenant / unknown job is a 404, never a Google call.
  const nf = await call(h, "GET", `/service/jobs/a0X000000000000AAA/street-view`);
  assert.equal(nf.status, 404);
  assert.equal(fake.fetches.length, fetchesAfterNone);
});

test("invoice helpers: money summary, statuses, numbering, payment validation", () => {
  const rows = [
    { Type__c: "Deposit", Amount__c: 100, Status__c: "Succeeded" },
    { Type__c: "Payment", Amount__c: 300.5, Status__c: "Succeeded" },
    { Type__c: "Refund", Amount__c: 50, Status__c: "Succeeded" },
    { Type__c: "Payment", Amount__c: 999, Status__c: "Failed" },
  ];
  assert.deepEqual(paidSummary(rows), { paid: 350.5, deposits: 100, refunds: 50 });
  assert.equal(invoiceStatusFor("Issued", 500, 0), "Issued");
  assert.equal(invoiceStatusFor("Issued", 500, 350.5), "Partially Paid");
  assert.equal(invoiceStatusFor("Sent", 500, 500), "Paid");
  assert.equal(invoiceStatusFor("Paid", 500, 450), "Partially Paid", "a refund reopens it");
  assert.equal(invoiceStatusFor("Paid", 500, 0), "Issued", "a full refund goes back to Issued");
  assert.equal(invoiceStatusFor("Void", 500, 500), "Void");
  assert.equal(jobPaymentStatusFor({ paid: 0, deposits: 0, refunds: 0 }, 500, true), "None");
  assert.equal(jobPaymentStatusFor({ paid: 100, deposits: 100, refunds: 0 }, 0, false), "Deposit Paid");
  assert.equal(jobPaymentStatusFor({ paid: 350.5, deposits: 100, refunds: 50 }, 500, true), "Partially Paid");
  assert.equal(jobPaymentStatusFor({ paid: 500, deposits: 0, refunds: 0 }, 500, true), "Paid");
  assert.equal(jobPaymentStatusFor({ paid: -50, deposits: 0, refunds: 50 }, 500, true), "Refunded");
  assert.equal(nextInvoiceName("SVC-00012", 0), "SVC-00012");
  assert.equal(nextInvoiceName("SVC-00012", 1), "SVC-00012-2");
  assert.equal(invoicePdfKey("a0J1", "SVC-00012-2"), "SUNDIAL/a0J1/SVC-00012-2.pdf");
  const ctx = { jobId: "J", invoiceId: "I", tenantId: TENANT, userId: USER, now: new Date("2026-09-12T00:00:00Z") };
  assert.deepEqual(paymentFieldsFromBody({ amount: -5 }, ctx).problems, ["amount must be a positive number (Refund rows are positive too — the type says the direction)"]);
  assert.ok(paymentFieldsFromBody({ amount: 5, type: "Bribe" }, ctx).problems[0].startsWith("type must be"));
  const ok = paymentFieldsFromBody({ amount: "125.129", method: "Check", reference: "1044", receivedAt: "2026-09-11" }, ctx).fields;
  assert.equal(ok.Amount__c, 125.13);
  assert.equal(ok.Status__c, "Succeeded");
  assert.equal(ok.Recorded_By__c, USER);
  assert.equal(ok.Received_At__c, "2026-09-11T00:00:00.000Z");
  assert.equal(ok.Reference__c, "1044");
});

test("invoice lifecycle: issue freezes the estimate, deposits back-fill, payments settle job + invoice, send emails the PDF, void reopens and reissues as -2", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, estimate: { taxRate: 8.6 }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 275 }, { description: "Breaker", kind: "Material", unitPrice: 100, taxable: true }] });
  assert.equal(j.status, 201);
  const job = fake.store.Sundial_Service_Job__c[0];
  const est = fake.store.Sundial_Estimate__c[0];

  // Before: nothing to show, but the job can be invoiced.
  const before = await call(h, "GET", `/service/jobs/${job.Id}/invoice`);
  assert.equal(before.status, 200);
  assert.equal(before.body.invoice, null);
  assert.equal(before.body.canIssue, true);

  // A deposit taken before the invoice exists (no Invoice__c yet).
  await fake.deps.sfCreateRecord("Sundial_Service_Payment__c", { Client__c: TENANT, Service_Job__c: job.Id, Type__c: "Deposit", Method__c: "Card", Amount__c: 100, Status__c: "Succeeded", Received_At__c: "2026-09-09T00:00:00Z" });

  // Issue: labor 275 + material 100 = 375; tax 8.6% of 100 = 8.60 → 383.60
  const iss = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, { netDays: 30 });
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal(inv.Name, job.Name, "invoice number = job number");
  assert.equal(inv.Status__c, "Partially Paid", "the deposit already counts");
  assert.equal(inv.Total__c, 383.6);
  assert.equal(inv.Tax_Amount__c, 8.6);
  assert.equal(inv.Paid_Amount__c, 100);
  assert.equal(inv.Due_Date__c, "2026-10-10");
  assert.equal(inv.Bill_To_Type__c, "Customer");
  assert.equal(iss.body.balance, 283.6);
  assert.equal(fake.store.Sundial_Service_Payment__c[0].Invoice__c, inv.Id, "the deposit was back-filled onto the invoice");
  assert.equal(est.Status__c, "Invoiced");
  assert.equal(job.Status__c, "Invoiced");
  assert.equal(job.Payment_Status__c, "Partially Paid");
  assert.equal(inv.PDF_S3_Key__c, `SUNDIAL/${job.Id}/${job.Name}.pdf`);
  assert.ok(fake.puts.some((p) => p.key === inv.PDF_S3_Key__c && p.contentType === "application/pdf"));
  assert.ok(iss.body.warnings.some((w) => /never approved/.test(w)), "Proposed lines are flagged, not refused");

  // The estimate is now locked; a second issue is refused.
  const locked = await call(h, "PATCH", `/service/estimates/${est.Id}`, { taxRate: 9 });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.code, "ESTIMATE_INVOICED");
  const again = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "INVOICE_EXISTS");

  // The invoice date (2026-11-02): issued on 2026-09-10 with no date typed → that local day, and the document says so.
  assert.equal(inv.Invoice_Date__c, "2026-09-10");
  assert.equal(inv.Due_Date__c, "2026-10-10", "net 30 counts from the invoice date");
  // The office moves it: PATCH, the PDF re-rendered, an activity row; the report then books it on the new day.
  const putsBeforeDate = fake.puts.length;
  const moved = await call(h, "PATCH", `/service/invoices/${inv.Id}`, { invoiceDate: "2026-10-28" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(inv.Invoice_Date__c, "2026-10-28");
  assert.ok(fake.puts.length > putsBeforeDate, "the stored PDF was re-rendered");
  assert.ok(fake.activity.some((a) => a.event === "invoice_updated"), "an activity row");
  assert.equal((await call(h, "PATCH", `/service/invoices/${inv.Id}`, { invoiceDate: "2026-13-01" })).body.code, "INVOICE_DATE_INVALID");
  assert.equal((await call(h, "PATCH", `/service/invoices/${inv.Id}`, { invoiceDate: "2026-10-28" })).body.unchanged, true);

  // The invoices for accounting (2026-10-01): a range BY INVOICE DATE (2026-11-02), the job's details, totals.
  assert.equal((await call(h, "GET", "/service/invoices/report", null, { from: "2026-09-07", to: "2026-09-13" })).body.count, 0, "the issue week no longer finds it — the invoice date moved to October");
  const rep = await call(h, "GET", "/service/invoices/report", null, { from: "2026-10-24", to: "2026-10-31" });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.equal(rep.body.count, 1);
  assert.equal(rep.body.invoices[0].number, inv.Name);
  assert.equal(rep.body.invoices[0].invoiceDate, "2026-10-28");
  assert.equal(rep.body.invoices[0].issuedAt, inv.Issued_At__c);
  assert.equal(rep.body.invoices[0].customer, "Ivy");
  assert.equal(rep.body.invoices[0].total, 383.6);
  assert.equal(rep.body.invoices[0].balance, 283.6);
  assert.equal(rep.body.totals.balance, 283.6);
  // For the GL (2026-10-30): the job's tax zone and the subtotal split by the lines' tax categories.
  assert.equal(rep.body.invoices[0].taxZoneCode, job.Tax_Zone_Code__c);
  assert.equal(rep.body.invoices[0].taxZoneLabel, job.Tax_Zone_Label__c ?? null);
  assert.deepEqual(rep.body.taxCategories, ["LABSERV", "RETAIL", "SOLAR", "WARRANTY", "RESALE", "NONTAXABLE"]);
  assert.deepEqual(rep.body.invoices[0].taxCategories, { LABSERV: 275, RETAIL: 100, SOLAR: 0, WARRANTY: 0, RESALE: 0, NONTAXABLE: 0 }, "labor under LABSERV, the taxable material under RETAIL; the six add up to the subtotal");
  assert.deepEqual(rep.body.totals.taxCategories, { LABSERV: 275, RETAIL: 100, SOLAR: 0, WARRANTY: 0, RESALE: 0, NONTAXABLE: 0 });
  // any span of dates up to 92 days — a calendar month, a quarter
  const month = await call(h, "GET", "/service/invoices/report", null, { from: "2026-10-01", to: "2026-10-31" });
  assert.equal(month.body.count, 1);
  // an invoice from before the field existed (no Invoice_Date__c) is placed by its issue day, and reads that day
  inv.Invoice_Date__c = null;
  const old = await call(h, "GET", "/service/invoices/report", null, { from: "2026-09-07", to: "2026-09-13" });
  assert.equal(old.body.count, 1, "found by the issue's local day");
  assert.equal(old.body.invoices[0].invoiceDate, "2026-09-10");
  inv.Invoice_Date__c = "2026-10-28";
  assert.equal((await call(h, "GET", "/service/invoices/report", null, { from: "2026-07-01", to: "2026-10-15" })).body.code, "RANGE_TOO_WIDE");
  assert.equal((await call(h, "GET", "/service/invoices/report", null, { from: "2026-08-01", to: "2026-08-07" })).body.count, 0);
  assert.equal((await call(h, "GET", "/service/invoices/report", null, { from: "2026-13-01" })).body.code, "RANGE_INVALID");

  // Harmon (2026-09-30): the office may reopen the estimate anyway. A copy of the invoice as it
  // stands is kept in the job's Files first; the invoice itself is untouched; the estimate goes
  // back to Approved / Sent / Draft (the void rule) and edits work again. A second unlock is a no-op.
  const putsBefore = fake.puts.length;
  const un = await call(h, "POST", `/service/estimates/${est.Id}/unlock`, {});
  assert.equal(un.status, 200, JSON.stringify(un.body));
  assert.equal(un.body.status, "Draft", "never sent or approved in this test → Draft (the void rule)");
  assert.equal(un.body.invoice.number, inv.Name);
  assert.match(un.body.snapshot.key, new RegExp(`^SUNDIAL/${job.Id}/${job.Name}-before-edit-\\d{8}T\\d{6}Z\\.pdf$`));
  assert.equal(fake.puts.length, putsBefore + 1);
  assert.equal(fake.puts.at(-1).contentType, "application/pdf");
  assert.equal(est.Status__c, "Draft");
  assert.equal(inv.Status__c, "Partially Paid", "the invoice is not touched");
  assert.equal(job.Status__c, "Invoiced", "the job is not touched");
  assert.ok(fake.activity.some((a) => a.event === "estimate_updated" && a.details.unlocked && a.details.invoice === inv.Name));
  const edit = await call(h, "PATCH", `/service/estimates/${est.Id}`, { scopeSummary: "Reopened to fix a line" });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal((await call(h, "POST", `/service/estimates/${est.Id}/unlock`, {})).body.unchanged, true);
  // put it back the way the rest of this test expects
  await fake.deps.sfUpdateRecord("Sundial_Estimate__c", est.Id, { Status__c: "Invoiced", Tax_Rate__c: 8.6 });

  // Preview reads as an invoice, not an estimate.
  const pv = await call(h, "GET", `/service/invoices/${inv.Id}/preview`);
  assert.equal(pv.status, 200);
  assert.ok(pv.body.html.includes('<span class="k">Invoice</span>'), "the meta box names the document");
  assert.ok(pv.body.html.includes("Payment terms"), "D-081: the HCP-style meta box (the bill-to block has no label)");
  assert.ok(pv.body.html.includes("Balance due"));
  assert.ok(pv.body.html.includes("$283.60"));

  // Send: emails the customer with the PDF attached; Issued → Sent.
  const sent = await call(h, "POST", `/service/invoices/${inv.Id}/send`, {});
  assert.equal(sent.status, 200);
  assert.equal(sent.body.delivery, "email");
  assert.equal(sent.body.recipient, "ivy@example.com");
  assert.equal(fake.emails.at(-1).attachments[0].fileName, `${job.Name}.pdf`);
  assert.ok(/283\.60 due/.test(fake.emails.at(-1).subject));
  assert.equal(inv.Status__c, "Partially Paid", "money status wins over Sent");
  assert.ok(inv.Sent_At__c);
  // The pay link (amendment 11): the customer's page, in the email and on the preview, while money is owed.
  assert.ok(fake.emails.at(-1).html.includes("Pay $283.60 online"), fake.emails.at(-1).html);
  assert.ok(fake.emails.at(-1).text.includes("Pay online (card): https://portal.example.com/estimate/"));
  const pv2 = await call(h, "GET", `/service/invoices/${inv.Id}/preview`);
  assert.ok(pv2.body.html.includes("Pay this invoice"), "the invoice document carries the link");

  // A check for the balance: invoice Paid, job Paid.
  const pay = await call(h, "POST", `/service/invoices/${inv.Id}/payments`, { method: "Check", amount: 283.6, reference: "1044" });
  assert.equal(pay.status, 201);
  assert.equal(pay.body.balance, 0);
  assert.equal(inv.Status__c, "Paid");
  assert.ok(inv.Paid_At__c);
  assert.equal(job.Status__c, "Paid");
  assert.equal(job.Payment_Status__c, "Paid");
  // A refund reopens it.
  const ref = await call(h, "POST", `/service/invoices/${inv.Id}/payments`, { type: "Refund", method: "Check", amount: 83.6 });
  assert.equal(ref.status, 201);
  assert.equal(inv.Status__c, "Partially Paid");
  assert.equal(inv.Paid_At__c, null);
  assert.equal(job.Status__c, "Invoiced");
  assert.equal(ref.body.balance, 83.6);
  const badPay = await call(h, "POST", `/service/invoices/${inv.Id}/payments`, { amount: 0 });
  assert.equal(badPay.status, 400);

  // Void: reason required; payments unhook; estimate reopens (Approved? no — Draft, never sent); job back to Ready to Bill.
  const noReason = await call(h, "POST", `/service/invoices/${inv.Id}/void`, {});
  assert.equal(noReason.body.code, "REASON_REQUIRED");
  const v = await call(h, "POST", `/service/invoices/${inv.Id}/void`, { reason: "Wrong tax rate" });
  assert.equal(v.status, 200);
  assert.equal(inv.Status__c, "Void");
  assert.equal(inv.Void_Reason__c, "Wrong tax rate");
  assert.ok(fake.store.Sundial_Service_Payment__c.every((p) => !p.Invoice__c), "money stays on the job, unhooked");
  assert.equal(est.Status__c, "Draft");
  assert.equal(job.Status__c, "Ready to Bill");
  assert.equal(job.Payment_Status__c, "Partially Paid");
  const onVoid = await call(h, "POST", `/service/invoices/${inv.Id}/payments`, { amount: 5 });
  assert.equal(onVoid.status, 409);

  // Fix the estimate, reissue as -2; the money rides along.
  // (D-083: the rate is the zone's, so the fix is the line's category — the breaker was a solar part.)
  const breaker = fake.store.Sundial_Service_Line__c.find((l) => l.Description__c === "Breaker");
  const fix = await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${breaker.Id}`, { taxCategory: "SOLAR" });
  assert.equal(fix.status, 200);
  const re = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(re.status, 201);
  const inv2 = fake.store.Sundial_Service_Invoice__c[1];
  assert.equal(inv2.Name, `${job.Name}-2`);
  assert.equal(inv2.Total__c, 375);
  assert.equal(inv2.Paid_Amount__c, 300, "100 deposit + 283.60 − 83.60 refund");
  assert.equal(re.body.balance, 75);
  const cur = await call(h, "GET", `/service/jobs/${job.Id}/invoice`);
  assert.equal(cur.body.invoice.Id, inv2.Id);
  assert.equal(cur.body.history.length, 2);
  assert.equal(cur.body.payments.length, 3);

  const evs = fake.activity.map((a) => a.event);
  assert.ok(evs.includes("invoice_issued") && evs.includes("invoice_sent") && evs.includes("payment_recorded") && evs.includes("invoice_voided"));
});

test("depositFieldsFromBody (2026-10-27): the invoice route's validation, held to Deposit and a non-card method", () => {
  const ctx = { jobId: "SER000000000000001", tenantId: TENANT, userId: USER, now: new Date("2026-10-27T15:00:00Z") };
  const ok = depositFieldsFromBody({ method: "ACH", amount: "125.005", reference: "ACH-77", notes: "first half" }, ctx);
  assert.deepEqual(ok.fields, {
    Service_Job__c: ctx.jobId, Client__c: TENANT, Type__c: "Deposit", Method__c: "ACH", Amount__c: 125.01, Status__c: "Succeeded",
    Received_At__c: "2026-10-27T15:00:00.000Z", Reference__c: "ACH-77", Notes__c: "first half", Recorded_By__c: USER,
  });
  assert.equal("Invoice__c" in ok.fields, false, "no invoice — the row hangs off the job");
  assert.equal(depositFieldsFromBody({ amount: 10 }, ctx).fields.Method__c, "Check", "the invoice route's default method");
  assert.equal(depositFieldsFromBody({ type: "Deposit", method: "Partner Remittance", amount: 10 }, ctx).fields.Type__c, "Deposit");
  assert.match(depositFieldsFromBody({ type: "Payment", amount: 10 }, ctx).problems.join(), /type must be Deposit/);
  assert.match(depositFieldsFromBody({ type: "Refund", amount: 10 }, ctx).problems.join(), /type must be Deposit/);
  assert.match(depositFieldsFromBody({ method: "Card", amount: 10 }, ctx).problems.join(), /Charge card/);
  assert.match(depositFieldsFromBody({ amount: 0 }, ctx).problems.join(), /positive/);
  assert.match(depositFieldsFromBody({ amount: 5, receivedAt: "not a date" }, ctx).problems.join(), /receivedAt/);
  assert.deepEqual(DEPOSIT_METHODS, ["Check", "ACH", "Partner Remittance", "Other"]);
});

test("office deposits before the invoice (2026-10-27, Harmon): a check / ACH lands on the job like a card deposit, counts against what is owed, is adopted at issue, and survives a void", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, estimate: { depositRequired: true, depositType: "Flat", depositValue: 150 }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 275 }, { description: "Breaker", kind: "Material", unitPrice: 100 }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c[0];
  const est = fake.store.Sundial_Estimate__c[0];
  assert.equal(est.Deposit_Amount__c, 150);
  assert.ok(!est.Deposit_Paid_At__c);

  // Nothing yet: the no-invoice view carries a zero total beside its (empty) rows.
  let cur = await call(h, "GET", `/service/jobs/${job.Id}/invoice`);
  assert.equal(cur.body.invoice, null);
  assert.equal(cur.body.depositsTotal, 0);
  assert.deepEqual(cur.body.payments, []);

  // Refused before any write: the wrong type, a card, nothing.
  for (const body of [{ type: "Payment", method: "Check", amount: 50 }, { method: "Card", amount: 50 }, { method: "Check", amount: 0 }]) {
    const r = await call(h, "POST", `/service/jobs/${job.Id}/payments`, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.code, "PAYMENT_INVALID");
  }
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 0);
  assert.equal((await call(h, "POST", "/service/jobs/SER999999999999999/payments", { amount: 50 })).status, 404, "another tenant's (or no) job is a 404");

  // A $100 check: a Deposit row on the JOB, Succeeded, recorded by the caller — the card deposit's shape.
  let r = await call(h, "POST", `/service/jobs/${job.Id}/payments`, { type: "Deposit", method: "Check", amount: 100, reference: "1044", receivedAt: "2026-09-09" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const row = fake.store.Sundial_Service_Payment__c[0];
  assert.equal(r.body.id, row.Id);
  assert.equal(row.Service_Job__c, job.Id);
  assert.ok(!row.Invoice__c, "no invoice");
  assert.equal(row.Type__c, "Deposit");
  assert.equal(row.Method__c, "Check");
  assert.equal(row.Status__c, "Succeeded");
  assert.equal(row.Recorded_By__c, USER);
  assert.equal(row.Client__c, TENANT);
  assert.equal(row.Received_At__c, "2026-09-09T00:00:00.000Z");
  assert.equal(r.body.depositsTotal, 100);
  assert.equal(r.body.payments.length, 1);
  assert.equal(r.body.paymentStatus, "Deposit Paid", "jobPaymentStatusFor, as for a card deposit");
  assert.equal(job.Payment_Status__c, "Deposit Paid");
  assert.equal(r.body.jobStatus, job.Status__c);
  // Short of the estimate's $150 deposit: the customer's page still asks, and the office is told.
  assert.ok(!est.Deposit_Paid_At__c);
  assert.ok(r.body.warnings.some((w) => /still offers the deposit/.test(w)), JSON.stringify(r.body.warnings));
  const act = fake.activity.find((a) => a.event === "payment_recorded" && a.record_sf_id === row.Id);
  assert.ok(act, "activity row");
  assert.equal(act.details.via, "office-deposit");
  assert.equal(act.details.type, "Deposit");
  assert.equal(act.details.amount, 100);

  // A $50 ACH makes the deposit whole: the estimate is stamped like the card path stamps it.
  r = await call(h, "POST", `/service/jobs/${job.Id}/payments`, { method: "ACH", amount: 50 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.depositsTotal, 150);
  assert.deepEqual(r.body.warnings, []);
  assert.ok(est.Deposit_Paid_At__c, "the customer's page stops offering the deposit");

  // The reads agree: the job's invoice view, and the card page's `owed` (the estimate's total less
  // what was taken — a check subtracts exactly as a card does, because they are the same rows).
  cur = await call(h, "GET", `/service/jobs/${job.Id}/invoice`);
  assert.equal(cur.body.depositsTotal, 150);
  assert.equal(cur.body.payments.length, 2);
  const card = await call(h, "GET", `/service/jobs/${job.Id}/card`);
  assert.equal(card.status, 200, JSON.stringify(card.body));
  assert.equal(card.body.owedBasis, "estimate");
  assert.equal(card.body.estimateTotal, est.Total__c);
  assert.equal(card.body.owed, Math.round((est.Total__c - 150) * 100) / 100);

  // Issue adopts both rows; the invoice shows Paid to date / Balance due.
  const iss = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.ok(fake.store.Sundial_Service_Payment__c.every((p) => p.Invoice__c === inv.Id), "both office deposits adopted");
  assert.equal(inv.Paid_Amount__c, 150);
  assert.equal(inv.Status__c, "Partially Paid");
  assert.equal(iss.body.balance, Math.round((inv.Total__c - 150) * 100) / 100);
  assert.equal(job.Payment_Status__c, "Partially Paid");
  const pv = await call(h, "GET", `/service/invoices/${inv.Id}/preview`);
  assert.ok(pv.body.html.includes("Paid to date"));
  assert.ok(pv.body.html.includes("-$150.00") || pv.body.html.includes("($150.00)") || pv.body.html.includes("−$150.00"), "the deposits shown as paid");
  assert.ok(pv.body.html.includes("Balance due"));

  // With a live invoice the money goes on the invoice — the job route says so, writes nothing.
  const blocked = await call(h, "POST", `/service/jobs/${job.Id}/payments`, { method: "Check", amount: 20 });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, "INVOICE_EXISTS");
  assert.equal(blocked.body.invoiceId, inv.Id);
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 2);

  // Void never deletes money: the rows stay on the job, unhooked, and count again before the reissue.
  const v = await call(h, "POST", `/service/invoices/${inv.Id}/void`, { reason: "Wrong breaker" });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 2);
  assert.ok(fake.store.Sundial_Service_Payment__c.every((p) => !p.Invoice__c && p.Service_Job__c === job.Id && p.Status__c === "Succeeded"));
  assert.equal(job.Payment_Status__c, "Deposit Paid");
  cur = await call(h, "GET", `/service/jobs/${job.Id}/invoice`);
  assert.equal(cur.body.depositsTotal, 150);
  assert.equal(cur.body.invoice.Status__c, "Void");
  assert.equal(cur.body.payments.length, 2, "a void invoice's view lists the money waiting for the reissue");
  // …and the office may add to them again before the reissue.
  r = await call(h, "POST", `/service/jobs/${job.Id}/payments`, { method: "Other", amount: 25 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.depositsTotal, 175);
  const re = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(re.status, 201, JSON.stringify(re.body));
  assert.equal(fake.store.Sundial_Service_Invoice__c[1].Paid_Amount__c, 175);
});

test("POST /service/jobs/{id}/payments is service.invoice.write: a tech is refused before any write", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake, { access: { level: "Technician", scope: "tech", userId: USER, tenantId: TENANT } });
  const r = await call(h, "POST", "/service/jobs/SER000000000000001/payments", { method: "Check", amount: 50 });
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 0);
});

test("labor helpers: clock → quarter hours, row sources, entry validation", () => {
  assert.equal(clockMinutes({ Duration_Minutes__c: 95 }), 95);
  assert.equal(clockMinutes({ Actual_Start__c: "2026-09-14T15:00:00Z", Actual_End__c: "2026-09-14T16:37:00Z" }), 97);
  assert.equal(clockMinutes({ Actual_Start__c: "2026-09-14T15:00:00Z" }), null);
  assert.equal(roundUpQuarterHours(97), 1.75);
  assert.equal(roundUpQuarterHours(60), 1);
  assert.equal(roundUpQuarterHours(61), 1.25);
  assert.equal(roundUpQuarterHours(null), null);
  const call = { Id: "C1", Name: "SC-1", Status__c: "Complete", Tech__c: "U1", Tech__r: { First_Name__c: "Jake", Last_Name__c: "Dorsey", Hourly_Bill_Rate__c: 120 }, Actual_Start__c: "2026-09-14T15:00:00Z", Actual_End__c: "2026-09-14T16:37:00Z", Billable_to_Customer__c: true };
  const row = laborRow(call, null);
  assert.equal(row.hours, 1.75);
  assert.equal(row.hoursSource, "clock");
  assert.equal(row.rate, 120);
  assert.equal(row.rateSource, "tech");
  assert.equal(row.amount, 210);
  const over = laborRow({ ...call, Billable_Hours__c: 2, Bill_Rate__c: 150 }, { Id: "L1", Quantity__c: 2, Unit_Price__c: 150 });
  assert.equal(over.hours, 2);
  assert.equal(over.hoursSource, "office");
  assert.equal(over.rate, 150);
  assert.equal(over.rateSource, "call");
  assert.equal(over.amount, 300);
  assert.equal(over.lineId, "L1");
  const none = laborRow({ ...call, Actual_End__c: null, Tech__r: { First_Name__c: "New", Last_Name__c: "Guy" } }, null);
  assert.equal(none.hours, null);
  assert.equal(none.rate, null);
  assert.equal(none.amount, 0);
  assert.deepEqual(parseLaborEntry({ id: "a0K000000000001AAA", billable: true, hours: "1.5", rate: 99.999 }), { id: "a0K000000000001AAA", billable: true, hours: 1.5, rate: 100, problems: [] });
  assert.ok(parseLaborEntry({ id: "nope", hours: -1 }).problems.length === 2);
});

const mgrOf = (fake) => makeHandler(fake, { access: { level: "Manager", scope: "tenant", userId: USER, tenantId: TENANT } });
test("costing (2026-10-05): the job zone's rate lands on the estimate (D-083); a tech's cost rate × burden is the job's labor cost; margin = revenue − costs; Admin-only", async () => {
  const fake = fakeSalesforce();
  fake.flags.tenantSettings = true;
  fake.flags.costRate = true;
  fake.store.Sundial_Tenant__c[0] = { Id: TENANT, Name: "harmon", Default_Tax_Rate__c: 8.6, Default_Tax_Jurisdiction__c: "Phoenix, AZ", Labor_Burden_Percent__c: 80 };
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Cost", City__c: "Mesa" });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, Active__c: true, Access_Level__c: "Technician", First_Name__c: "Jake", Last_Name__c: "Dorsey", Hourly_Bill_Rate__c: 120, Hourly_Cost_Rate__c: 40 });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, Active__c: true, Access_Level__c: "Technician", First_Name__c: "New", Last_Name__c: "Guy", Hourly_Bill_Rate__c: 120 });
  const [jake, newGuy] = fake.store.Sundial_User__c;
  const h = makeHandler(fake);
  // A material line at 100 taxable, a flat-rate labor line at 275 whose book cost is 50.
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Diagnostic", kind: "Labor", unitPrice: 275 }, { description: "Optimizer", kind: "Material", unitPrice: 100, taxable: true }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const est = fake.store.Sundial_Estimate__c[0];
  const jobId = fake.store.Sundial_Service_Job__c[0].Id;
  assert.equal(est.Tax_Rate__c, 8.6, "Mesa's rate from the tax tables (D-083), not the tenant default");
  assert.equal(est.Tax_Jurisdiction__c, "Mesa");
  assert.equal(est.Tax_Amount__c, 8.6, "8.6% of the taxable 100");
  assert.equal(est.Total__c, 383.6);
  fake.store.Sundial_Service_Line__c[0].Unit_Labor_Cost__c = 50; // the book's internal cost of the flat-rate item
  fake.store.Sundial_Service_Line__c[1].Unit_Material_Cost__c = 60;
  // Jake clocked 1h37 (→ 1.75 h) and is billed; New Guy clocked an hour, not billed, and has no cost rate.
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Name: "SC-1", Sundial_Service_Job__c: jobId, Tech__c: jake.Id, Status__c: "Complete", Actual_Start__c: "2026-09-14T15:00:00Z", Actual_End__c: "2026-09-14T16:37:00Z" });
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Name: "SC-2", Sundial_Service_Job__c: jobId, Tech__c: newGuy.Id, Status__c: "Complete", Actual_Start__c: "2026-09-15T15:00:00Z", Actual_End__c: "2026-09-15T16:00:00Z" });
  const [c1] = fake.store.Sundial_Service_Call__c;

  const lab = await call(h, "GET", `/service/jobs/${jobId}/labor`);
  assert.equal(lab.body.burdenPercent, 80);
  assert.equal(lab.body.calls[0].techCostRate, 40);
  assert.equal(lab.body.calls[0].costRate, 72, "40 × 1.8");
  assert.equal(lab.body.calls[0].cost, 126, "1.75 h × 72");
  assert.equal(lab.body.calls[1].costRate, null);
  const bill = await call(h, "POST", `/service/jobs/${jobId}/labor`, { calls: [{ id: c1.Id, billable: true }] });
  assert.equal(bill.status, 200, JSON.stringify(bill.body));
  const timeLine = fake.store.Sundial_Service_Line__c.find((l) => l.Source__c === "Time");
  assert.equal(timeLine.Unit_Labor_Cost__c, 72, "the burdened rate is remembered on the Time line");

  const c = await call(h, "GET", `/service/jobs/${jobId}/costing`);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.revenueSource, "estimate");
  assert.equal(c.body.revenue, cents(275 + 100 + 210 + 8.6));
  assert.equal(c.body.materialCost, 60);
  assert.equal(c.body.laborLineCost, 50, "the flat-rate item's book cost — never the Time line (that is the clock below)");
  assert.equal(c.body.techLaborCost, 126, "Jake's clock; New Guy's hour has no rate");
  assert.equal(c.body.techHours, 2.75);
  assert.equal(c.body.totalCost, 236);
  assert.equal(c.body.margin, cents(593.6 - 236));
  assert.equal(c.body.calls.length, 2);
  assert.equal(c.body.calls[1].billable, false, "an unbilled call still cost the company its hour");
  assert.ok(c.body.warnings.some((w) => w.startsWith("New Guy has no hourly cost rate")));

  // A tech's cost rate is set here (Admin), and clears with null.
  const cr = await call(h, "POST", "/service/labor/cost-rate", { userId: newGuy.Id, rate: 35 });
  assert.equal(cr.status, 200, JSON.stringify(cr.body));
  assert.equal(newGuy.Hourly_Cost_Rate__c, 35);
  const c2 = await call(h, "GET", `/service/jobs/${jobId}/costing`);
  assert.equal(c2.body.techLaborCost, cents(126 + 63));
  assert.equal(c2.body.warnings.length, 0);
  assert.equal((await call(h, "POST", "/service/labor/cost-rate", { userId: newGuy.Id, rate: -1 })).body.code, "RATE_INVALID");

  // The rate sheet: both techs, pay × burden shown.
  const sheet = await call(h, "GET", "/service/labor/rates");
  assert.equal(sheet.status, 200, JSON.stringify(sheet.body));
  assert.equal(sheet.body.burdenPercent, 80);
  assert.deepEqual(sheet.body.techs.map((u) => [u.name, u.billRate, u.costRate, u.burdenedRate]), [["Jake Dorsey", 120, 40, 72], ["New Guy", 120, 35, 63]]);
  assert.equal((await call(mgrOf(fake), "GET", "/service/labor/rates")).status, 403);

  // Once invoiced, the invoice's total is the revenue.
  const inv = await call(h, "POST", `/service/jobs/${jobId}/invoice`, {});
  assert.equal(inv.status, 201);
  const c3 = await call(h, "GET", `/service/jobs/${jobId}/costing`);
  assert.equal(c3.body.revenueSource, "invoice");
  assert.equal(c3.body.revenue, inv.body.invoice.Total__c);

  // A Manager cannot see costs — not on the costing route, and not on the labor rows either; an org without the fields says so.
  const mgr = makeHandler(fake, { access: { level: "Manager", scope: "tenant", userId: USER, tenantId: TENANT } });
  assert.equal((await call(mgr, "GET", `/service/jobs/${jobId}/costing`)).status, 403);
  const mgrLabor = await call(mgr, "GET", `/service/jobs/${jobId}/labor`);
  assert.equal(mgrLabor.status, 200);
  assert.equal(mgrLabor.body.burdenPercent, null);
  assert.ok(mgrLabor.body.calls.every((c) => c.techCostRate === null && c.costRate === null && c.cost === null), "pay rates are an Admin's to see");
  assert.equal(mgrLabor.body.calls[0].rate, 120, "the bill rate is still there");
  assert.equal((await call(mgr, "POST", "/service/labor/cost-rate", { userId: newGuy.Id, rate: 1 })).status, 403);
  const bare = fakeSalesforce();
  await bare.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Bare" });
  const hb = makeHandler(bare);
  await call(hb, "POST", "/service/jobs", { customer: { id: bare.store.Sundial_Customer__c[0].Id }, lines: [{ description: "x", kind: "Material", unitPrice: 10, taxable: true }] });
  assert.equal(bare.store.Sundial_Estimate__c[0].Tax_Rate__c ?? null, null, "no city, no zone → no rate (D-083 never guesses)");
  const cb = await call(hb, "GET", `/service/jobs/${bare.store.Sundial_Service_Job__c[0].Id}/costing`);
  assert.equal(cb.status, 200);
  assert.ok(cb.body.warnings.some((w) => w.includes("Hourly_Cost_Rate__c")));
  assert.equal((await call(hb, "POST", "/service/labor/cost-rate", { userId: USER, rate: 1 })).body.code, "FIELD_MISSING");
});

test("costing with purchase orders (D-099): the card reads them live by job, with or without an estimate; another tenant's never; a failed read is an error, not a low cost", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Po", City__c: "Mesa" });
  const h = makeHandler(fake);
  await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Inverter", kind: "Material", unitPrice: 900 }, { description: "Wire", kind: "Material", unitPrice: 100 }] });
  const job = fake.store.Sundial_Service_Job__c[0];
  const [inverter, wire] = fake.store.Sundial_Service_Line__c;
  inverter.Unit_Material_Cost__c = 400;
  wire.Unit_Material_Cost__c = 60;
  const costing = async (id = job.Id) => (await call(h, "GET", `/service/jobs/${id}/costing`)).body;
  const none = await costing();
  assert.deepEqual([none.materialCost, none.poCost, none.purchaseOrders], [460, 0, []]);
  assert.ok(!fake.calls.queries.some((q) => q.includes("Covered_By_PO__c != null")), "no counting PO, no second read");

  const po = async (o) => (await fake.deps.sfCreateRecord("Sundial_PO__c", { Client__c: TENANT, Service_Job__c: job.Id, Name: "PO-00001", Vendor_Name__c: "Example Supply", ...o })).id;
  const p1 = await po({ Status__c: "Draft", Net_Amount__c: 450 });
  await po({ Status__c: "Paid", Net_Amount__c: 9999, Client__c: "a0Xother00000001" });
  inverter.Covered_By_PO__c = p1;
  assert.equal((await costing()).materialCost, 460, "a draft moves nothing");
  fake.store.Sundial_PO__c[0].Status__c = "Synced";
  const c = await costing();
  assert.deepEqual([c.materialCost, c.lineMaterialCost, c.poCost, c.totalCost], [510, 60, 450, 510]);
  assert.deepEqual(c.purchaseOrders, [{ id: p1, number: "PO-00001", status: "Synced", vendorName: "Example Supply", net: 450, counts: true }]);

  // A work order with no estimate at all: its POs still count.
  await fake.deps.sfCreateRecord("Sundial_Service_Job__c", { Client__c: TENANT, Name: "SVC-BARE" });
  const bareId = fake.store.Sundial_Service_Job__c.at(-1).Id;
  await po({ Status__c: "Received", Net_Amount__c: 120.5, Service_Job__c: bareId, Name: "PO-00002" });
  const b = await costing(bareId);
  assert.deepEqual([b.estimateId, b.revenueSource, b.materialCost, b.totalCost], [null, "none", 120.5, 120.5]);

  const real = fake.deps.sfQuery;
  fake.deps.sfQuery = async (q) => { if (q.includes("FROM Sundial_PO__c")) throw new Error("boom"); return real(q); };
  const broken = await call(makeHandler(fake), "GET", `/service/jobs/${job.Id}/costing`);
  assert.equal(broken.status, 502);
  assert.equal(broken.body.materialCost, undefined);
});

test("labor billing: billable calls become Labor lines (Source Time), edits rewrite them, unbilling removes them, the invoice locks them", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Lab", City__c: "Mesa" });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Jake", Last_Name__c: "Dorsey", Hourly_Bill_Rate__c: 120 });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "New", Last_Name__c: "Guy" });
  const [jake, newGuy] = fake.store.Sundial_User__c;
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Diagnostic", kind: "Labor", unitPrice: 275 }] });
  const jobId = fake.store.Sundial_Service_Job__c[0].Id;
  const estId = fake.store.Sundial_Estimate__c[0].Id;
  // Three calls: two complete (one clocked 1h37, one with no clock), one still scheduled.
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Name: "SC-1", Sundial_Service_Job__c: jobId, Tech__c: jake.Id, Status__c: "Complete", Scheduled_Start__c: "2026-09-14T15:00:00Z", Actual_Start__c: "2026-09-14T15:00:00Z", Actual_End__c: "2026-09-14T16:37:00Z" });
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Name: "SC-2", Sundial_Service_Job__c: jobId, Tech__c: newGuy.Id, Status__c: "Complete", Scheduled_Start__c: "2026-09-15T15:00:00Z" });
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Name: "SC-3", Sundial_Service_Job__c: jobId, Tech__c: jake.Id, Status__c: "Scheduled", Scheduled_Start__c: "2026-09-16T15:00:00Z" });
  const [c1, c2] = fake.store.Sundial_Service_Call__c;

  const g = await call(h, "GET", `/service/jobs/${jobId}/labor`);
  assert.equal(g.status, 200);
  assert.equal(g.body.calls.length, 2, "only completed calls are offered");
  assert.equal(g.body.calls[0].hours, 1.75);
  assert.equal(g.body.calls[0].rate, 120);
  assert.equal(g.body.calls[0].billable, false, "off by default — most jobs are priced from the book");
  assert.equal(g.body.calls[1].hours, null);
  assert.equal(g.body.calls[1].rate, null);
  assert.equal(g.body.summary.billableAmount, 0);

  // Bill Jake's call as clocked; New Guy's with typed hours and a typed rate.
  const s1 = await call(h, "POST", `/service/jobs/${jobId}/labor`, { calls: [{ id: c1.Id, billable: true }, { id: c2.Id, billable: true, hours: 2, rate: 95 }] });
  assert.equal(s1.status, 200, JSON.stringify(s1.body));
  assert.deepEqual(s1.body.applied.map((a) => a.action), ["created", "created"]);
  assert.equal(s1.body.totals.Subtotal__c, 275 + 210 + 190);
  assert.equal(c1.Billable_to_Customer__c, true);
  assert.equal(c2.Billable_Hours__c, 2);
  assert.equal(c2.Bill_Rate__c, 95);
  const timeLines = fake.store.Sundial_Service_Line__c.filter((l) => l.Source__c === "Time");
  assert.equal(timeLines.length, 2);
  assert.equal(timeLines[0].Added_By_Service_Call__c, c1.Id);
  assert.equal(timeLines[0].Quantity__c, 1.75);
  assert.equal(timeLines[0].Unit_Price__c, 120);
  assert.equal(timeLines[0].Unit_of_Measure__c, "Hour");
  assert.ok(timeLines[0].Description__c.startsWith("Labor — Jake Dorsey"));
  assert.equal(timeLines[0].Taxable__c, false);

  // Standardize: Jake's call at 100/h and 2 hours → the same line is rewritten, not duplicated.
  const s2 = await call(h, "POST", `/service/jobs/${jobId}/labor`, { calls: [{ id: c1.Id, billable: true, hours: 2, rate: 100 }] });
  assert.deepEqual(s2.body.applied.map((a) => a.action), ["updated"]);
  assert.equal(fake.store.Sundial_Service_Line__c.filter((l) => l.Source__c === "Time").length, 2);
  assert.equal(timeLines[0].Quantity__c, 2);
  assert.equal(timeLines[0].Unit_Price__c, 100);
  assert.equal(s2.body.totals.Subtotal__c, 275 + 200 + 190);

  // Unbill New Guy's: the line goes, the call remembers "not billable", the hours stay typed.
  const s3 = await call(h, "POST", `/service/jobs/${jobId}/labor`, { calls: [{ id: c2.Id, billable: false }] });
  assert.deepEqual(s3.body.applied.map((a) => a.action), ["removed"]);
  assert.equal(fake.store.Sundial_Service_Line__c.filter((l) => l.Source__c === "Time").length, 1);
  assert.equal(c2.Billable_to_Customer__c, false);
  assert.equal(c2.Billable_Hours__c, 2);
  assert.equal(s3.body.totals.Subtotal__c, 475);
  assert.equal(s3.body.summary.billableCalls, 1);
  assert.equal(s3.body.calls.find((c) => c.id === c2.Id).billable, false);

  // A call that is not on the job / not complete is refused; the scheduled one is not offered.
  const badCall = await call(h, "POST", `/service/jobs/${jobId}/labor`, { calls: [{ id: fake.store.Sundial_Service_Call__c[2].Id, billable: true }] });
  assert.equal(badCall.body.code, "CALL_INVALID");

  // A tech's default rate.
  const dr = await call(h, "POST", "/service/labor/default-rate", { userId: newGuy.Id, rate: 110 });
  assert.equal(dr.status, 200);
  assert.equal(newGuy.Hourly_Bill_Rate__c, 110);
  const g2 = await call(h, "GET", `/service/jobs/${jobId}/labor`);
  assert.equal(g2.body.calls.find((c) => c.id === c2.Id).techDefaultRate, 110);
  assert.equal(g2.body.calls.find((c) => c.id === c2.Id).rate, 95, "the call's own rate still wins");

  // Once invoiced, billed labor is frozen with everything else.
  const inv = await call(h, "POST", `/service/jobs/${jobId}/invoice`, {});
  assert.equal(inv.status, 201);
  assert.equal(inv.body.invoice.Total__c, 475);
  const locked = await call(h, "POST", `/service/jobs/${jobId}/labor`, { calls: [{ id: c1.Id, billable: false }] });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.code, "ESTIMATE_INVOICED");
  const g3 = await call(h, "GET", `/service/jobs/${jobId}/labor`);
  assert.equal(g3.body.estimateLocked, true);
  assert.ok(fake.activity.some((a) => a.event === "labor_billed"));
  void estId; void j;
});

test("tech app: POST /service/tech/calls/{id}/estimate-lines adds Proposed 'Field' lines tagged with the call; only the call's own tech (or the office) may", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Field" });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Jake", Last_Name__c: "Dorsey" });
  await fake.deps.sfCreateRecord("Sundial_User__c", { Client__c: TENANT, First_Name__c: "Larry", Last_Name__c: "Ng" });
  await fake.deps.sfCreateRecord("Sundial_Price_Book_Item__c", { Client__c: TENANT, Name: "Breaker 20A", Item_Code__c: "BRK-20", Version__c: 1, Is_Active__c: true, Kind__c: "Material", Material_Price__c: 45, Default_Quantity__c: 1, Taxable__c: true });
  const [jake, larry] = fake.store.Sundial_User__c;
  const item = fake.store.Sundial_Price_Book_Item__c[0];
  const office = makeHandler(fake);
  await call(office, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Diagnostic", kind: "Labor", unitPrice: 275 }] });
  const jobId = fake.store.Sundial_Service_Job__c[0].Id;
  const estId = fake.store.Sundial_Estimate__c[0].Id;
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Name: "SC-1", Sundial_Service_Job__c: jobId, Tech__c: jake.Id, Status__c: "In Progress" });
  const callId = fake.store.Sundial_Service_Call__c[0].Id;
  const asTech = (u) => makeHandler(fake, { user: { id: u.Id, firstName: u.First_Name__c, lastName: u.Last_Name__c }, access: { level: "Technician", scope: "tech", userId: u.Id, tenantId: TENANT } });

  // Jake adds a catalog item (qty 2) and an ad-hoc line in one go
  const r = await call(asTech(jake), "POST", `/service/tech/calls/${callId}/estimate-lines`, { lines: [{ priceBookItemId: item.Id, quantity: 2 }, { description: "Extra conduit run", kind: "Labor", unitPrice: 120, stage: "Approved", source: "Ad hoc" }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.estimateId, estId);
  assert.equal(r.body.lines.length, 2);
  assert.deepEqual(r.body.lines.map((l) => l.stage), ["Proposed", "Proposed"], "a tech can never approve; stage/source in the body are ignored");
  const lines = fake.store.Sundial_Service_Line__c.filter((l) => l.Estimate__c === estId);
  assert.equal(lines.length, 3);
  const field = lines.filter((l) => l.Source__c === "Field");
  assert.equal(field.length, 2);
  assert.ok(field.every((l) => l.Added_By_Service_Call__c === callId && l.Stage__c === "Proposed"));
  assert.ok(field.every((l) => l.Sort_Order__c > 10), "appended after the office's lines");
  assert.equal(field[0].Quantity__c, 2);
  assert.equal(field[0].Unit_Price__c, 45);
  assert.equal(r.body.totals.Total__c, 275 + 90 + 120 + 0, JSON.stringify(r.body.totals)); // no tax rate on this estimate
  assert.ok(fake.activity.some((a) => a.event === "line_added" && a.details.source === "Field" && a.details.callId === callId && a.details.via === "tech"));

  // Larry has no call on this job → 404; the office may act
  const larryR = await call(asTech(larry), "POST", `/service/tech/calls/${callId}/estimate-lines`, { description: "x", kind: "Labor", unitPrice: 1 });
  assert.equal(larryR.status, 404);
  const officeR = await call(office, "POST", `/service/tech/calls/${callId}/estimate-lines`, { description: "Office-added on behalf", kind: "Fee", unitPrice: 10 });
  assert.equal(officeR.status, 201);
  // a bad line is reported, not silently dropped
  const badR = await call(asTech(jake), "POST", `/service/tech/calls/${callId}/estimate-lines`, { description: "", kind: "Labor" });
  assert.equal(badR.status, 400);
  assert.equal(badR.body.code, "LINE_INVALID");
  // an invoiced estimate is locked
  await fake.deps.sfUpdateRecord("Sundial_Estimate__c", estId, { Status__c: "Invoiced" });
  const locked = await call(asTech(jake), "POST", `/service/tech/calls/${callId}/estimate-lines`, { description: "late", kind: "Labor", unitPrice: 1 });
  assert.equal(locked.body.code, "ESTIMATE_INVOICED");
});

// ---------------------------------------------------------------------------
// Stripe (D-072 amendment 8, 2026-09-17): the webhook, the office's charge, deferred money
// ---------------------------------------------------------------------------
import { createHmac } from "node:crypto";
import { paymentFieldsFromIntent, refundFields, rawBodyOf, STRIPE_EVENT_TYPES } from "./stripe.js";

const STRIPE_SECRET = { tenants: { harmon: { secretKey: "sk_test_h", webhookSecret: "whsec_h" } } };
/** A signed webhook delivery, the way API Gateway hands it over (base64 body). */
function stripeDelivery(evt, { secret = "whsec_h", at = new Date("2026-09-10T12:00:00Z"), slug = "harmon", tamper = false } = {}) {
  const raw = JSON.stringify(evt);
  const t = Math.floor(at.getTime() / 1000);
  const sig = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return {
    requestContext: { http: { method: "POST" } },
    rawPath: `/prod/webhooks/stripe/${slug}`,
    headers: { "stripe-signature": `t=${t},v1=${sig}`, "content-type": "application/json" },
    body: Buffer.from(tamper ? raw + " " : raw).toString("base64"),
    isBase64Encoded: true,
  };
}
const send = (h, delivery) => h(delivery).then((r) => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }));
const evt = (id, type, object, extra = {}) => ({ id, type, livemode: false, data: { object }, ...extra });

test("stripe pure helpers: the Payment / Refund rows an intent becomes, the raw body", () => {
  const pi = { id: "pi_1", amount: 40532, amount_received: 40532, created: 1_789_000_000, latest_charge: "ch_1", metadata: { kind: "deposit" } };
  const f = paymentFieldsFromIntent(pi, { tenantId: TENANT, jobId: "J1", invoiceId: null, mode: "test", now: "2026-09-10T12:00:00.000Z" });
  assert.equal(f.Type__c, "Deposit");
  assert.equal(f.Amount__c, 405.32);
  assert.equal(f.Received_At__c, new Date(1_789_000_000 * 1000).toISOString());
  assert.equal(f.Stripe_Payment_Intent_Id__c, "pi_1");
  assert.equal(f.Stripe_Charge_Id__c, "ch_1");
  assert.equal(f.Invoice__c, undefined);
  assert.equal(paymentFieldsFromIntent({ ...pi, metadata: { kind: "charge" } }, { tenantId: TENANT, jobId: "J1", invoiceId: "I1", mode: "live", now: "x" }).Type__c, "Payment");
  const r = refundFields({ id: "re_1", amount: 5000, created: 1_789_000_100, reason: "requested_by_customer" }, { tenantId: TENANT, jobId: "J1", invoiceId: "I1", paymentIntentId: "pi_1", mode: "test", now: "x" });
  assert.equal(r.Type__c, "Refund");
  assert.equal(r.Amount__c, 50);
  assert.equal(r.Stripe_Refund_Id__c, "re_1");
  assert.equal(r.Invoice__c, "I1");
  assert.equal(rawBodyOf({ body: Buffer.from("abc").toString("base64"), isBase64Encoded: true }).toString(), "abc");
  assert.equal(rawBodyOf({ body: "abc" }), "abc");
  // The endpoint's subscription list in the Stripe dashboard: payments + the Service Club (D-073).
  assert.deepEqual([...STRIPE_EVENT_TYPES], ["checkout.session.completed", "payment_intent.succeeded", "payment_intent.payment_failed", "charge.refunded", "customer.subscription.updated", "customer.subscription.deleted", "invoice.paid", "invoice.payment_failed"]);
});

test("stripe webhook: signature is the gate (bad / tampered / unknown tenant / not configured); a deposit lands as a Payment row exactly once; the card goes on file", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  const stripeCalls = [];
  fake.stripe = async (url, init) => {
    stripeCalls.push({ url, init });
    if (url.endsWith("/setup_intents/seti_1")) return { ok: true, status: 200, json: async () => ({ id: "seti_1", payment_method: "pm_card" }) };
    if (url.endsWith("/payment_intents/pi_dep")) return { ok: true, status: 200, json: async () => ({ id: "pi_dep", payment_method: "pm_card" }) };
    if (url.includes("/customers/cus_1") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "cus_1" }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, estimate: { taxRate: 8.6, depositRequired: true, depositType: "Flat", depositValue: 100 }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 275 }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c[0];
  const est = fake.store.Sundial_Estimate__c[0];
  const customer = fake.store.Sundial_Customer__c[0];
  const meta = { tenant: "harmon", tenantId: TENANT, estimateId: est.Id, jobId: job.Id, customerId: customer.Id, invoiceId: "", kind: "deposit" };

  // The gate.
  const good = evt("evt_dep", "payment_intent.succeeded", { id: "pi_dep", object: "payment_intent", amount: 10000, amount_received: 10000, created: 1_789_000_000, latest_charge: "ch_dep", metadata: meta });
  assert.equal((await send(h, stripeDelivery(good, { secret: "whsec_wrong" }))).status, 400);
  assert.equal((await send(h, stripeDelivery(good, { tamper: true }))).status, 400);
  assert.equal((await send(h, stripeDelivery(good, { at: new Date("2026-09-10T11:00:00Z") }))).status, 400, "10 minutes old");
  assert.equal((await send(h, stripeDelivery(good, { slug: "nobody" }))).status, 503, "no keys for that tenant");
  const off = makeHandler({ ...fake, stripeSecret: null });
  assert.equal((await send(off, stripeDelivery(good))).status, 503);
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 0, "nothing written by a refused event");

  // The card on file (a setup Checkout): hub remembers the Stripe customer, job flags the card, Stripe's default card is set.
  const session = evt("evt_cs", "checkout.session.completed", { id: "cs_1", object: "checkout.session", mode: "setup", customer: "cus_1", setup_intent: "seti_1", metadata: { ...meta, kind: "setup" } });
  let r = await send(h, stripeDelivery(session));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "applied");
  assert.equal(customer.Stripe_Customer_Id__c, "cus_1");
  assert.equal(job.Customer_Card_on_File__c, true);
  const setDefault = stripeCalls.find((c) => c.url.endsWith("/customers/cus_1") && c.init.method === "POST");
  assert.equal(new URLSearchParams(setDefault.init.body).get("invoice_settings[default_payment_method]"), "pm_card");
  assert.ok(fake.activity.some((a) => a.event === "job_updated" && a.details.via === "stripe" && a.details.fields.Customer_Card_on_File__c.to === true));

  // The deposit: one Payment row, the estimate stamped, the job Deposit Paid (no invoice yet).
  r = await send(h, stripeDelivery(good));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "applied");
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 1);
  const row = fake.store.Sundial_Service_Payment__c[0];
  assert.equal(row.Type__c, "Deposit");
  assert.equal(row.Amount__c, 100);
  assert.equal(row.Status__c, "Succeeded");
  assert.equal(row.Service_Job__c, job.Id);
  assert.equal(row.Stripe_Payment_Intent_Id__c, "pi_dep");
  assert.equal(row.Invoice__c, undefined);
  assert.ok(est.Deposit_Paid_At__c);
  assert.equal(job.Payment_Status__c, "Deposit Paid");
  const paid = fake.activity.find((a) => a.event === "payment_recorded");
  assert.equal(paid.details.via, "stripe");
  assert.equal(paid.actor_name, "Stripe");
  const ledger = fake.stripeEvents.find((e) => e.id === "evt_dep");
  assert.equal(ledger.status, "applied");
  assert.equal(ledger.payment_sf_id, row.Id);
  assert.equal(ledger.amount, 100);

  // Redelivered (same event id) and re-sent under a new id (same intent): still one row.
  r = await send(h, stripeDelivery(good));
  assert.equal(r.body.duplicate, true);
  r = await send(h, stripeDelivery(evt("evt_dep2", "payment_intent.succeeded", good.data.object)));
  assert.equal(r.body.duplicate, true);
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 1);
  assert.equal(fake.activity.filter((a) => a.event === "payment_recorded").length, 1);

  // Another tenant's metadata, a live event on test keys, an unhandled type: ignored, 200, nothing written.
  r = await send(h, stripeDelivery(evt("evt_x1", "payment_intent.succeeded", { ...good.data.object, id: "pi_other", metadata: { ...meta, tenantId: "a1W7y000007OTHERAS" } })));
  assert.equal(r.body.status, "ignored");
  r = await send(h, stripeDelivery(evt("evt_x2", "payment_intent.succeeded", { ...good.data.object, id: "pi_live" }, { livemode: true })));
  assert.equal(r.body.status, "ignored");
  r = await send(h, stripeDelivery(evt("evt_x3", "customer.updated", { id: "cus_1", object: "customer" })));
  assert.equal(r.body.status, "ignored");
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 1);

  // Issue the invoice: the deposit rides onto it; the balance is charged off-session by the office.
  fake.stripe = async (url, init) => {
    stripeCalls.push({ url, init });
    if (url.endsWith("/customers/cus_1") && (!init.method || init.method === "GET")) return { ok: true, status: 200, json: async () => ({ id: "cus_1", invoice_settings: { default_payment_method: "pm_card" } }) };
    if (url.endsWith("/payment_intents") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "pi_bal", status: "requires_confirmation" }) };
    if (url.endsWith("/payment_intents/pi_bal/confirm")) {
      if (fake.decline) return { ok: false, status: 402, json: async () => ({ error: { type: "card_error", code: "card_declined", decline_code: "insufficient_funds", message: "Your card has insufficient funds." } }) };
      return { ok: true, status: 200, json: async () => ({ id: "pi_bal", status: "succeeded", created: 1_789_000_500, latest_charge: "ch_bal" }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const iss = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  assert.equal(iss.body.cardOnFile, undefined);
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal(inv.Paid_Amount__c, 100);
  assert.equal(inv.Total__c, 275);
  assert.equal((await call(h, "GET", `/service/jobs/${job.Id}/invoice`)).body.cardOnFile, true);

  // Declined: a Failed row with Stripe's words, a 402, the invoice untouched.
  fake.decline = true;
  r = await call(h, "POST", `/service/invoices/${inv.Id}/charge`, {});
  assert.equal(r.status, 402, JSON.stringify(r.body));
  assert.equal(r.body.code, "insufficient_funds");
  assert.match(r.body.message, /insufficient funds/);
  const failed = fake.store.Sundial_Service_Payment__c.find((p) => p.Stripe_Payment_Intent_Id__c === "pi_bal");
  assert.equal(failed.Status__c, "Failed");
  assert.equal(failed.Failure_Reason__c, "Your card has insufficient funds.");
  assert.equal(failed.Amount__c, 175);
  assert.equal(inv.Paid_Amount__c, 100);
  // The failed webhook for the same intent just confirms the row.
  r = await send(h, stripeDelivery(evt("evt_fail", "payment_intent.payment_failed", { id: "pi_bal", object: "payment_intent", amount: 17500, last_payment_error: { message: "Your card has insufficient funds." }, metadata: { ...meta, kind: "charge", invoiceId: inv.Id } })));
  assert.equal(r.body.status, "ignored"); // the office's confirm already recorded the decline
  assert.equal(failed.Status__c, "Failed");

  // The office tries again once the customer fixed the card: PaymentIntent → Pending row → confirm → Succeeded → settled.
  fake.decline = false;
  const created = { pi: "pi_bal2" };
  fake.stripe = async (url, init) => {
    stripeCalls.push({ url, init });
    if (url.endsWith("/customers/cus_1")) return { ok: true, status: 200, json: async () => ({ id: "cus_1", invoice_settings: { default_payment_method: "pm_card" } }) };
    if (url.endsWith("/payment_intents") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: created.pi, status: "requires_confirmation" }) };
    if (url.endsWith(`/payment_intents/${created.pi}/confirm`)) return { ok: true, status: 200, json: async () => ({ id: created.pi, status: "succeeded", created: 1_789_000_500, latest_charge: "ch_bal2" }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  r = await call(h, "POST", `/service/invoices/${inv.Id}/charge`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "succeeded");
  assert.equal(r.body.amount, 175);
  const piCreate = new URLSearchParams(stripeCalls.find((c) => c.url.endsWith("/payment_intents") && c.init.method === "POST" && c.init.body.includes("17500")).init.body);
  assert.equal(piCreate.get("customer"), "cus_1");
  assert.equal(piCreate.get("payment_method"), "pm_card");
  assert.equal(piCreate.get("off_session"), null, "never on the create — Stripe refuses off_session without confirm (2026-10-12)");
  assert.equal(piCreate.get("confirm"), "false");
  const piConfirm = new URLSearchParams(stripeCalls.find((c) => c.url.endsWith(`/payment_intents/${created.pi}/confirm`)).init.body);
  assert.equal(piConfirm.get("off_session"), "true", "the stored card is charged off-session on the confirm call");
  assert.equal(piCreate.get("metadata[kind]"), "charge");
  assert.equal(piCreate.get("metadata[invoiceId]"), inv.Id);
  assert.equal(piCreate.get("receipt_email"), "ivy@example.com");
  const ok = fake.store.Sundial_Service_Payment__c.find((p) => p.Stripe_Payment_Intent_Id__c === "pi_bal2");
  assert.equal(ok.Status__c, "Succeeded");
  assert.equal(ok.Stripe_Charge_Id__c, "ch_bal2");
  assert.equal(inv.Paid_Amount__c, 275);
  assert.equal(inv.Status__c, "Paid");
  assert.equal(job.Status__c, "Paid");
  assert.equal(job.Payment_Status__c, "Paid");
  // Stripe's own webhook for that intent arrives later: nothing doubles.
  r = await send(h, stripeDelivery(evt("evt_bal2", "payment_intent.succeeded", { id: "pi_bal2", object: "payment_intent", amount: 17500, amount_received: 17500, created: 1_789_000_500, latest_charge: "ch_bal2", metadata: { ...meta, kind: "charge", invoiceId: inv.Id } })));
  assert.equal(r.body.duplicate, true);
  assert.equal(inv.Paid_Amount__c, 275);
  // Charging a paid invoice is refused; so is a partner-billed one.
  assert.equal((await call(h, "POST", `/service/invoices/${inv.Id}/charge`, {})).body.code, "NOTHING_DUE");

  // A refund made in the Stripe dashboard mirrors as a Refund row and reopens the balance.
  r = await send(h, stripeDelivery(evt("evt_ref", "charge.refunded", { id: "ch_bal2", object: "charge", payment_intent: "pi_bal2", amount_refunded: 5000, refunds: { data: [{ id: "re_1", amount: 5000, status: "succeeded", created: 1_789_000_900, reason: "requested_by_customer" }] } })));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.refunds, 1);
  const refund = fake.store.Sundial_Service_Payment__c.find((p) => p.Type__c === "Refund");
  assert.equal(refund.Amount__c, 50);
  assert.equal(refund.Invoice__c, inv.Id);
  assert.equal(inv.Paid_Amount__c, 225);
  assert.equal(inv.Status__c, "Partially Paid");
  assert.equal(job.Status__c, "Invoiced");
  r = await send(h, stripeDelivery(evt("evt_ref2", "charge.refunded", { id: "ch_bal2", object: "charge", payment_intent: "pi_bal2", refunds: { data: [{ id: "re_1", amount: 5000, status: "succeeded", created: 1_789_000_900 }] } })));
  assert.equal(r.body.duplicate, true);
  assert.equal(fake.store.Sundial_Service_Payment__c.filter((p) => p.Type__c === "Refund").length, 1);
});

test("stripe: a deposit paid before the job exists is deferred, then lands when the office creates the job; issue NEVER charges the balance (2026-10-19), the Charge card button does", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  const stripeCalls = [];
  fake.stripe = async (url, init) => {
    stripeCalls.push({ url, method: init?.method });
    if (url.endsWith("/customers/cus_1")) return { ok: true, status: 200, json: async () => ({ id: "cus_1", invoice_settings: { default_payment_method: "pm_card" } }) };
    if (url.endsWith("/payment_intents") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "pi_auto", status: "requires_confirmation" }) };
    if (url.endsWith("/payment_intents/pi_auto/confirm")) return { ok: true, status: 200, json: async () => ({ id: "pi_auto", status: "succeeded", created: 1_789_001_000, latest_charge: "ch_auto" }) };
    if (url.endsWith("/payment_intents/pi_early")) return { ok: true, status: 200, json: async () => ({ id: "pi_early", payment_method: "pm_card" }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const h = makeHandler(fake);
  const customer = fake.store.Sundial_Customer__c[0];
  // An estimate with no job (the office quotes first, converts on acceptance).
  const c = await call(h, "POST", "/service/estimates", { customer: { id: customer.Id }, estimate: { taxRate: 0, depositRequired: true, depositType: "Flat", depositValue: 50 }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 200 }] });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const est = fake.store.Sundial_Estimate__c[0];
  assert.equal(est.Service_Job__c, undefined);
  const meta = { tenant: "harmon", tenantId: TENANT, estimateId: est.Id, jobId: "", customerId: customer.Id, invoiceId: "", kind: "deposit" };

  // Deposit paid on the hosted page: no job → deferred; the estimate is stamped; no Payment row.
  let r = await send(h, stripeDelivery(evt("evt_early_cs", "checkout.session.completed", { id: "cs_e", object: "checkout.session", mode: "payment", customer: "cus_1", payment_intent: "pi_early", metadata: meta })));
  assert.equal(r.body.status, "deferred", JSON.stringify(r.body));
  assert.equal(customer.Stripe_Customer_Id__c, "cus_1");
  r = await send(h, stripeDelivery(evt("evt_early", "payment_intent.succeeded", { id: "pi_early", object: "payment_intent", amount: 5000, amount_received: 5000, created: 1_789_000_000, latest_charge: "ch_early", metadata: meta })));
  assert.equal(r.body.status, "deferred");
  assert.ok(est.Deposit_Paid_At__c);
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 0);
  assert.equal(fake.stripeEvents.filter((e) => e.status === "deferred").length, 2);

  // Create Job: the deposit lands as a Payment row on the new job, the card flag is set, the ledger says applied.
  const cj = await call(h, "POST", `/service/estimates/${est.Id}/create-job`, { job: {} });
  assert.equal(cj.status, 201, JSON.stringify(cj.body));
  assert.equal(cj.body.stripeApplied, 2);
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 1);
  const dep = fake.store.Sundial_Service_Payment__c[0];
  assert.equal(dep.Service_Job__c, job.Id);
  assert.equal(dep.Type__c, "Deposit");
  assert.equal(dep.Amount__c, 50);
  assert.equal(job.Customer_Card_on_File__c, true);
  assert.equal(job.Payment_Status__c, "Deposit Paid");
  assert.ok(fake.stripeEvents.every((e) => e.status === "applied"), JSON.stringify(fake.stripeEvents.map((e) => [e.id, e.status, e.error])));
  assert.equal(fake.stripeEvents.find((e) => e.id === "evt_early").job_sf_id, job.Id);

  // Issue — even with the old `chargeCard: true` flag — moves no money: the invoice is issued,
  // the deposit alone is applied, the card untouched, and the caller is told (Harmon, 2026-10-19:
  // the portal's ticked-by-default box was charging cards the office never meant to charge).
  const piBefore = stripeCalls.filter((c) => c.url.endsWith("/payment_intents") && c.method === "POST").length;
  const iss = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, { chargeCard: true });
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  assert.equal(iss.body.charge.ok, false);
  assert.equal(iss.body.charge.code, "NOT_AT_ISSUE");
  assert.ok(iss.body.warnings.some((w) => /never charges the card on file/.test(w)), JSON.stringify(iss.body.warnings));
  assert.equal(stripeCalls.filter((c) => c.url.endsWith("/payment_intents") && c.method === "POST").length, piBefore, "no PaymentIntent was created by the issue");
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal(inv.Paid_Amount__c, 50, "only the deposit is applied");
  assert.equal(inv.Status__c, "Partially Paid");
  assert.equal(iss.body.paymentStatus, "Partially Paid");
  assert.equal(fake.store.Sundial_Service_Payment__c.length, 1, "no payment row was written by the issue");
  // Money moves only when a payment is created: the office's Charge card button charges the 150 balance.
  const chg = await call(h, "POST", `/service/invoices/${inv.Id}/charge`);
  assert.equal(chg.status, 200, JSON.stringify(chg.body));
  assert.equal(chg.body.amount, 150);
  assert.equal(inv.Paid_Amount__c, 200);
  assert.equal(inv.Status__c, "Paid");
});

test("stripe (amendment 11): the office's card on file — status from Stripe, the hosted card page, the customer link by text / email, an Admin charge of any amount (deposit before the invoice, the balance after), a Manager allowed (2026-10-16), a level-less user refused, the caps", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  const stripeCalls = [];
  let hasCard = false;
  let piSeq = 0;
  fake.stripe = async (url, init) => {
    stripeCalls.push({ url, method: init?.method, params: init?.body ? new URLSearchParams(init.body) : null });
    if (url.endsWith("/customers") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "cus_office" }) };
    if (/\/customers\/cus_office$/.test(url) && init.method === "GET") return { ok: true, status: 200, json: async () => ({ id: "cus_office", deleted: false, invoice_settings: { default_payment_method: hasCard ? "pm_visa" : null } }) };
    if (url.endsWith("/payment_methods/pm_visa")) return { ok: true, status: 200, json: async () => ({ id: "pm_visa", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } }) };
    if (url.endsWith("/checkout/sessions") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "cs_office_1", url: "https://checkout.stripe.com/c/pay/cs_office_1" }) };
    if (url.endsWith("/setup_intents/seti_1")) return { ok: true, status: 200, json: async () => ({ id: "seti_1", payment_method: "pm_visa" }) };
    if (url.endsWith("/payment_intents") && init.method === "POST") {
      piSeq += 1;
      return { ok: true, status: 200, json: async () => ({ id: `pi_off_${piSeq}`, status: "requires_confirmation" }) };
    }
    if (/\/payment_intents\/pi_off_\d+\/confirm$/.test(url)) {
      const id = url.split("/").slice(-2)[0];
      return { ok: true, status: 200, json: async () => ({ id, status: "succeeded", created: 1_789_002_000, latest_charge: `ch_${id}` }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", Primary_Phone__c: "602-555-0101", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const texts = [];
  fake.sms = { sendText: async (args) => { texts.push(args); return { ok: true, code: null, error: null, to: "+16025550101", message: { id: "m1" } }; } };
  const h = makeHandler(fake);
  const customer = fake.store.Sundial_Customer__c[0];
  // A quick-created job (its estimate is a Draft — the office's go-ahead is the job itself).
  const j = await call(h, "POST", "/service/jobs", { customer: { id: customer.Id }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 300 }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c[0];

  // 1. No card yet: the status says so, what is owed comes from the estimate, the customer link is minted.
  let r = await call(h, "GET", `/service/jobs/${job.Id}/card`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.configured, true);
  assert.equal(r.body.cardOnFile, false);
  assert.equal(r.body.owed, 300);
  assert.equal(r.body.owedBasis, "estimate");
  assert.equal(r.body.customerUrl, "https://portal.example.com/estimate/TOKEN123");
  assert.equal(fake.store.Sundial_Estimate__c[0].Public_Token__c, "TOKEN123");
  // A charge with no card is refused before Stripe is asked for money.
  r = await call(h, "POST", `/service/jobs/${job.Id}/charge`, { amount: 100 });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.code, "NO_CARD");

  // 2. The office opens Stripe's card page: a setup-mode Checkout on the customer, back to the job page after.
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-session`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.url, "https://checkout.stripe.com/c/pay/cs_office_1");
  const sess = stripeCalls.find((c) => c.url.endsWith("/checkout/sessions"));
  assert.equal(sess.params.get("mode"), "setup");
  assert.equal(sess.params.get("customer"), "cus_office");
  assert.equal(sess.params.get("success_url"), `https://portal.example.com/service/jobs/${job.Id}?card=saved`);
  assert.equal(sess.params.get("metadata[kind]"), "office_setup");
  assert.equal(sess.params.get("metadata[jobId]"), job.Id);
  assert.equal(customer.Stripe_Customer_Id__c, "cus_office");
  // The customer can be sent the link instead — by text (the job's number) or email.
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "sms" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(texts.length, 1);
  assert.ok(texts[0].body.includes("https://portal.example.com/estimate/TOKEN123"), texts[0].body);
  assert.ok(texts[0].body.includes("Keep a card on file"));
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "email" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.to, "ivy@example.com");
  assert.ok(fake.emails[fake.emails.length - 1].subject.startsWith("Keep a card on file for SVC-"));

  // 3. Stripe reports the card (the webhook), and the status reads brand / last 4 live from Stripe.
  hasCard = true;
  const meta = { tenant: "harmon", tenantId: TENANT, estimateId: job.Estimate__c, jobId: job.Id, customerId: customer.Id, invoiceId: "", kind: "office_setup" };
  r = await send(h, stripeDelivery(evt("evt_office_cs", "checkout.session.completed", { id: "cs_office_1", object: "checkout.session", mode: "setup", customer: "cus_office", setup_intent: "seti_1", metadata: meta })));
  assert.equal(r.body.status, "applied", JSON.stringify(r.body));
  assert.equal(job.Customer_Card_on_File__c, true);
  r = await call(h, "GET", `/service/jobs/${job.Id}/card`);
  assert.equal(r.body.cardOnFile, true);
  assert.deepEqual(r.body.card, { brand: "visa", last4: "4242", expMonth: 12, expYear: 2030 });

  // 4. An Admin charges a $100 deposit before any invoice: a Deposit row, the job reads Deposit Paid.
  r = await call(h, "POST", `/service/jobs/${job.Id}/charge`, { amount: 100, note: "Deposit taken over the phone" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.type, "Deposit");
  assert.equal(r.body.amount, 100);
  const dep = fake.store.Sundial_Service_Payment__c[0];
  assert.equal(dep.Type__c, "Deposit");
  assert.equal(dep.Status__c, "Succeeded");
  assert.equal(dep.Invoice__c, undefined);
  assert.ok(dep.Notes__c.includes("Deposit taken over the phone"));
  assert.equal(job.Payment_Status__c, "Deposit Paid");
  const piCall = stripeCalls.find((c) => c.url.endsWith("/payment_intents") && c.method === "POST");
  assert.equal(piCall.params.get("amount"), "10000");
  assert.equal(piCall.params.get("off_session"), null, "off_session rides on the confirm call, not the create");
  assert.equal(piCall.params.get("metadata[kind]"), "deposit");
  // More than what is left ($200) is refused; a tenant user with no listed level is refused
  // outright (the level gate). A Manager may charge since 2026-10-16 — see step 5.
  r = await call(h, "POST", `/service/jobs/${job.Id}/charge`, { amount: 250 });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "AMOUNT_TOO_HIGH");
  assert.equal(r.body.owed, 200);
  const noLevel = makeHandler(fake, { user: { id: "USR000000000000002" }, access: { level: null, scope: "tenant", userId: "USR000000000000002", tenantId: TENANT } });
  r = await call(noLevel, "POST", `/service/jobs/${job.Id}/charge`, { amount: 50 });
  assert.equal(r.status, 403);
  // Issue never charges, whoever asks (2026-10-19): the old tick issues the invoice, uncharged, and says so.
  r = await call(noLevel, "POST", `/service/jobs/${job.Id}/invoice`, { chargeCard: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.charge.ok, false);
  assert.equal(r.body.charge.code, "NOT_AT_ISSUE");
  assert.ok(r.body.warnings.some((w) => /never charges the card on file/.test(w)));
  const invM = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal((await call(noLevel, "POST", `/service/invoices/${invM.Id}/charge`)).status, 403);
  await call(h, "POST", `/service/invoices/${invM.Id}/void`, { reason: "test" });
  // …but they may still read the status and open the card page.
  assert.equal((await call(noLevel, "GET", `/service/jobs/${job.Id}/card`)).status, 200);
  const manager = makeHandler(fake, { user: { id: "USR000000000000003" }, access: { level: "Manager", scope: "tenant", userId: "USR000000000000003", tenantId: TENANT } });

  // 5. The invoice is issued (the deposit rides on it); the office charges the $200 balance in part, then the rest.
  const iss = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  const inv = fake.store.Sundial_Service_Invoice__c.find((i) => i.Status__c !== "Void");
  assert.equal(inv.Paid_Amount__c, 100);
  r = await call(h, "GET", `/service/jobs/${job.Id}/card`);
  assert.equal(r.body.owedBasis, "invoice");
  assert.equal(r.body.owed, 200);
  // A Manager runs billing (2026-10-16): the part payment is theirs.
  r = await call(manager, "POST", `/service/jobs/${job.Id}/charge`, { amount: 75 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.type, "Payment");
  assert.equal(inv.Paid_Amount__c, 175);
  assert.equal(inv.Status__c, "Partially Paid");
  r = await call(h, "POST", `/service/jobs/${job.Id}/charge`, { amount: 125 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(inv.Status__c, "Paid");
  assert.equal(job.Status__c, "Paid");
  r = await call(h, "POST", `/service/jobs/${job.Id}/charge`, { amount: 1 });
  assert.equal(r.body.code, "NOTHING_DUE");
});

test("2026-11-19 (Harmon): job notes typed on the estimate ride onto the job at Create Job — the request's own value wins, blanks are left alone, an org without the fields still gets its job", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ora Lee", First_Name__c: "Ora", Last_Name__c: "Lee", Primary_Email__c: "ora@example.com" });
  const customer = fake.store.Sundial_Customer__c[0];
  const e = await call(h, "POST", "/service/estimates", { customer: { id: customer.Id } });
  assert.equal(e.status, 201, JSON.stringify(e.body));
  const est = fake.store.Sundial_Estimate__c[0];
  // The office types the three job notes on the estimate page (the generic record PATCH writes them)…
  Object.assign(est, { Issue_Description__c: "Inverter offline since Monday", Initial_Remote_Diagnosis__c: "Portal shows no comms; likely the gateway", Office_Notes__c: "Customer prefers afternoons" });
  // …and the estimate read carries them back while there is no job (ESTIMATE_SELECT does not name them).
  let read = await call(h, "GET", `/service/estimates/${est.Id}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.estimate.Issue_Description__c, "Inverter offline since Monday");
  assert.equal(read.body.estimate.Office_Notes__c, "Customer prefers afternoons");
  const j = await call(h, "POST", `/service/estimates/${est.Id}/create-job`, { job: { issueDescription: "Typed on the popup" } });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal(job.Issue_Description__c, "Typed on the popup", "the request's own value wins");
  assert.equal(job.Initial_Remote_Diagnosis__c, "Portal shows no comms; likely the gateway");
  assert.equal(job.Office_Notes__c, "Customer prefers afternoons");
  assert.equal(est.Issue_Description__c, "Inverter offline since Monday", "the estimate keeps its copy (the portal just stops showing it)");
  // (With a job, the read stops asking for them — the fake SOQL returns whole rows, so that is not asserted here.)
  // A second estimate with blank notes: nothing is written, nothing is nulled.
  const e2 = await call(h, "POST", "/service/estimates", { customer: { id: customer.Id } });
  const est2 = fake.store.Sundial_Estimate__c.find((x) => x.Id === e2.body.id) ?? fake.store.Sundial_Estimate__c[1];
  const j2 = await call(h, "POST", `/service/estimates/${est2.Id}/create-job`, {});
  assert.equal(j2.status, 201, JSON.stringify(j2.body));
  const job2 = fake.store.Sundial_Service_Job__c.find((x) => x.Estimate__c === est2.Id);
  assert.equal(job2.Issue_Description__c, undefined);
  assert.equal(job2.Office_Notes__c, undefined);
  // The org before the package: the describe lacks the fields, the job is still created.
  const old = fakeSalesforce();
  old.flags.noEstimateJobNotes = true;
  const ho = makeHandler(old);
  await old.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Pat Old" });
  const e3 = await call(ho, "POST", "/service/estimates", { customer: { id: old.store.Sundial_Customer__c[0].Id } });
  const soqlBefore = old.calls.queries.filter((q) => /Issue_Description__c/.test(q)).length;
  const j3 = await call(ho, "POST", `/service/estimates/${old.store.Sundial_Estimate__c[0].Id}/create-job`, {});
  assert.equal(j3.status, 201, JSON.stringify(j3.body));
  assert.equal(old.calls.queries.filter((q) => /Issue_Description__c/.test(q)).length, soqlBefore, "no query names a field the org lacks");
  assert.equal(e3.status, 201);
});

test("D-072 am. 22 (Paige, 2026-12-11): the card's Text link box — sendDefaults + a labelled dropdown, a typed number wins, a bad one is 400, a placeholder on file is 409 and never texted (SVC-02845)", async () => {
  const fake = fakeSalesforce();
  const texts = [];
  fake.sms = { sendText: async (args) => { texts.push(args); return { ok: true, code: null, error: null, to: args.to, message: { id: "m1" } }; } };
  // SVC-02845: Bill To = Other, the payer record IS the job's customer, and its phone is a placeholder.
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Dan McKnight", First_Name__c: "Dan", Last_Name__c: "McKnight", Primary_Email__c: "dan@example.com", Primary_Phone__c: "000-000-0000" });
  const [dan] = fake.store.Sundial_Customer__c;
  const h = makeHandler(fake);
  const q = await call(h, "POST", "/service/jobs", { customer: { id: dan.Id }, job: { billToType: "Other", billToCustomerId: dan.Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  assert.equal(q.status, 201, JSON.stringify(q.body));
  const job = fake.store.Sundial_Service_Job__c[0];
  let r = await call(h, "GET", `/service/jobs/${job.Id}/card`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.customerPays, true, "the payer record is the homeowner's own");
  assert.equal(r.body.customerPhone, null, "the placeholder is never offered");
  assert.deepEqual(r.body.sendDefaults, { email: "dan@example.com", phone: null, source: "customer", name: "Dan McKnight" });
  assert.deepEqual(r.body.phoneOptions, []);
  // Nothing typed: 409 NO_PHONE, and nothing reaches the texting code.
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "sms" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, "NO_PHONE");
  assert.match(r.body.message, /The customer has no mobile number on file — enter one/);
  // A typed placeholder / a short number: 400 RECIPIENT_INVALID.
  for (const bad of ["000-000-0000", "602-555"]) {
    r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "sms", toPhone: bad });
    assert.equal(r.status, 400, bad);
    assert.equal(r.body.code, "RECIPIENT_INVALID");
  }
  assert.equal(texts.length, 0, "no text was attempted");
  // The real contact typed in the box (toPhone, or the older `to`): sent there, on the job's thread.
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "sms", toPhone: "785-772-1202" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.to, "+17857721202");
  assert.equal(texts[0].to, "+17857721202");
  assert.equal(texts[0].job.Id, job.Id);
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "sms", to: "(785) 772-1202" });
  assert.equal(r.status, 200);
  const acts = fake.activity.filter((a) => a.details?.cardLink === "sms");
  assert.equal(acts.at(-1).details.to, "+17857721202", "the activity row records the recipient");
  // A typed email that is not one: 400.
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "email", to: "not-an-email" });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "RECIPIENT_INVALID");

  // The dropdown on a Partner job: the payer first, then the homeowner's numbers, labelled, no repeats.
  dan.Primary_Phone__c = "602-555-0101";
  dan.Secondary_Phone__c = "(602) 555-0101"; // the same number again
  dan.Co_Owner_Name__c = "Kale Dankenbring";
  dan.Co_Owner_Phone__c = "785-772-1202";
  dan.Alternate_Contact_Phone__c = "111-111-1111";
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "APS", Is_Company__c: true, Company_Name__c: "APS", Primary_Email__c: "ap@aps.example", Primary_Phone__c: "480-555-0199" });
  const aps = fake.store.Sundial_Customer__c.at(-1);
  job.Bill_To_Type__c = "Leasing Partner";
  job.Bill_To_Customer__c = aps.Id;
  r = await call(h, "GET", `/service/jobs/${job.Id}/card`);
  assert.equal(r.body.customerPays, false);
  assert.deepEqual(r.body.sendDefaults, { email: "ap@aps.example", phone: "+14805550199", source: "billTo", name: "APS" });
  assert.deepEqual(r.body.phoneOptions.map((o) => [o.label, o.phone, o.whose]), [
    ["Bill To: APS", "+14805550199", "billTo"],
    ["Customer: Dan McKnight", "+16025550101", "customer"],
    ["Co-owner: Kale Dankenbring", "+17857721202", "coOwner"],
  ]);
  // Nothing typed → the payer's number, never the homeowner's.
  texts.length = 0;
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "sms" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(texts[0].to, "+14805550199");
  // A payer whose only number is a placeholder: 409, the homeowner's number is NOT used.
  aps.Primary_Phone__c = "000-000-0000";
  texts.length = 0;
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "sms" });
  assert.equal(r.status, 409);
  assert.match(r.body.message, /APS has no mobile number on file/);
  assert.equal(texts.length, 0);
});

test("2026-11-19 (Harmon): a card on file on ANY Bill To — the card belongs to the PAYER record (the company on a Partner job), the link goes to the payer, a by-name-only payer is refused until the office picks the record", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  const stripeCalls = [];
  let hasCard = false;
  fake.stripe = async (url, init) => {
    stripeCalls.push({ url, method: init?.method, params: init?.body ? new URLSearchParams(init.body) : null });
    if (url.endsWith("/customers") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "cus_sunrun" }) };
    if (/\/customers\/cus_sunrun$/.test(url) && init.method === "GET") return { ok: true, status: 200, json: async () => ({ id: "cus_sunrun", deleted: false, invoice_settings: { default_payment_method: hasCard ? "pm_amex" : null } }) };
    if (url.endsWith("/payment_methods/pm_amex")) return { ok: true, status: 200, json: async () => ({ id: "pm_amex", card: { brand: "amex", last4: "0005", exp_month: 1, exp_year: 2031 } }) };
    if (url.endsWith("/checkout/sessions") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "cs_partner_1", url: "https://checkout.stripe.com/c/pay/cs_partner_1" }) };
    if (url.endsWith("/payment_intents") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "pi_partner_1", status: "requires_confirmation" }) };
    if (/\/payment_intents\/pi_partner_1\/confirm$/.test(url)) return { ok: true, status: 200, json: async () => ({ id: "pi_partner_1", status: "succeeded", created: 1_789_002_000, latest_charge: "ch_pi_partner_1" }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const texts = [];
  fake.sms = { sendText: async (args) => { texts.push(args); return { ok: true, code: null, error: null, to: args.to, message: { id: "m1" } }; } };
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy Home", First_Name__c: "Ivy", Last_Name__c: "Home", Primary_Email__c: "ivy@example.com", Primary_Phone__c: "602-555-0101" });
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "SunRun", Is_Company__c: true, Company_Name__c: "SunRun", Primary_Email__c: "ap@sunrun.example", Primary_Phone__c: "480-555-0199" });
  const [home, co] = fake.store.Sundial_Customer__c;
  const h = makeHandler(fake);
  const q = await call(h, "POST", "/service/jobs", { customer: { id: home.Id }, job: { billToType: "Manufacturer", billToCustomerId: co.Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  assert.equal(q.status, 201, JSON.stringify(q.body));
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal(job.Bill_To_Customer__c, co.Id);

  // 1. The status names the payer; the office may keep a card for them.
  let r = await call(h, "GET", `/service/jobs/${job.Id}/card`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.customerPays, false);
  assert.equal(r.body.payerRecordMissing, false);
  assert.deepEqual(r.body.payer, { id: co.Id, name: "SunRun" });
  assert.equal(r.body.owed, 275);
  // 2. Stripe's card page is opened on the PAYER's Stripe customer, remembered on the payer's record — never the homeowner's.
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-session`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const created = stripeCalls.find((c) => c.url.endsWith("/customers") && c.method === "POST");
  assert.equal(created.params.get("name"), "SunRun");
  assert.equal(created.params.get("email"), "ap@sunrun.example");
  assert.equal(created.params.get("metadata[sundialCustomerId]"), co.Id);
  assert.equal(co.Stripe_Customer_Id__c, "cus_sunrun");
  assert.equal(home.Stripe_Customer_Id__c, undefined, "the homeowner's record is untouched");
  // 3. The link goes to the payer's phone / email, not the homeowner's.
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "sms" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(texts[0].to, "+14805550199");
  assert.ok(texts[0].body.startsWith("Hi SunRun,"), texts[0].body);
  r = await call(h, "POST", `/service/jobs/${job.Id}/card-link`, { via: "email" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.to, "ap@sunrun.example");
  // 4. With the card on file, an Admin takes a deposit on the partner's card; the receipt goes to the payer.
  hasCard = true;
  r = await call(h, "GET", `/service/jobs/${job.Id}/card`);
  assert.equal(r.body.cardOnFile, true);
  assert.equal(r.body.card.brand, "amex");
  r = await call(h, "POST", `/service/jobs/${job.Id}/charge`, { amount: 100 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.type, "Deposit");
  const pi = stripeCalls.find((c) => c.url.endsWith("/payment_intents") && c.method === "POST");
  assert.equal(pi.params.get("customer"), "cus_sunrun");
  assert.equal(pi.params.get("receipt_email"), "ap@sunrun.example");
  assert.equal(pi.params.get("metadata[customerId]"), co.Id);
  assert.equal(job.Payment_Status__c, "Deposit Paid");

  // 5. A job that bills a partner BY NAME ONLY (pre-D-081) has nowhere to keep a card: every card route says to pick the payer first.
  const q2 = await call(h, "POST", "/service/jobs", { customer: { id: home.Id }, lines: [{ description: "Diag", kind: "Labor", unitPrice: 150 }] });
  const job2 = fake.store.Sundial_Service_Job__c.find((x) => x.Id === q2.body.jobId) ?? fake.store.Sundial_Service_Job__c[1];
  Object.assign(job2, { Bill_To_Type__c: "Partner", Bill_To_Name__c: "Old Warranty Co", Bill_To_Customer__c: null });
  r = await call(h, "GET", `/service/jobs/${job2.Id}/card`);
  assert.equal(r.status, 200);
  assert.equal(r.body.payerRecordMissing, true);
  assert.equal(r.body.payer, null);
  assert.equal(r.body.cardOnFile, false);
  for (const [m, path] of [["POST", "card-session"], ["POST", "card-link"], ["POST", "charge"]]) {
    r = await call(h, m, `/service/jobs/${job2.Id}/${path}`, { via: "sms", amount: 10 });
    assert.equal(r.status, 409, `${path}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.code, "PAYER_RECORD_REQUIRED", path);
    assert.match(r.body.message, /Old Warranty Co by name only/);
  }
});

// ---------------------------------------------------------------------------
// Service Club (D-073, 2026-09-18): the catalog, the join, the webhook's subscription
// branch, plan discounts, the office's memberships
// ---------------------------------------------------------------------------
import { clubConfigFor, publicPlans, statusFromSubscription, summarizeMemberships, normalizeJoin, planDiscountFields, monthlyEquivalent } from "./club.js";

const CLUB_SECRET = { tenants: { harmon: { solarFactsHookUrl: "https://hooks.zapier.com/catch/1/on", solarFactsCancelHookUrl: "https://hooks.zapier.com/catch/1/off", teamEmail: "service-team@example.com" } } };
const PLAN_ROWS = (tenantId) => [
  { Client__c: tenantId, Name: "Monitor Plan", Plan_Code__c: "monitor", Kind__c: "Subscription", Availability__c: "Available", Sort_Order__c: 10, Tagline__c: "Monthly monitoring and support.", Features__c: "Proactive system monitoring\nRemote troubleshooting", Monthly_Price__c: 8.99, Yearly_Price__c: 99.99, Stripe_Product_Id__c: "prod_mon", Stripe_Monthly_Price_Id__c: "price_mon_m", Stripe_Yearly_Price_Id__c: "price_mon_y", Discount_Scope__c: "Labor", Discount_Type__c: "Percent", Discount_Value__c: 10, Discount_Description__c: "10% off repair labor", Includes_Tune_Up__c: false, Includes_Cleaning__c: false },
  { Client__c: tenantId, Name: "Maintain Plan", Plan_Code__c: "maintain", Kind__c: "Subscription", Availability__c: "Available", Sort_Order__c: 20, Highlight__c: "Most Popular", Monthly_Price__c: 19.99, Yearly_Price__c: 219.99, Stripe_Product_Id__c: "prod_mai", Stripe_Monthly_Price_Id__c: "price_mai_m", Stripe_Yearly_Price_Id__c: "price_mai_y", Discount_Scope__c: "Labor", Discount_Type__c: "Percent", Discount_Value__c: 10, Includes_Tune_Up__c: true, Includes_Cleaning__c: false },
  { Client__c: tenantId, Name: "Protect Plan", Plan_Code__c: "protect", Kind__c: "Subscription", Availability__c: "Coming Soon", Sort_Order__c: 40, Monthly_Price__c: 39.99, Yearly_Price__c: 439.99, Includes_Tune_Up__c: true, Includes_Cleaning__c: true },
  { Client__c: tenantId, Name: "Old Plan", Plan_Code__c: "old", Kind__c: "Subscription", Availability__c: "Retired", Sort_Order__c: 90, Monthly_Price__c: 5 },
  { Client__c: tenantId, Name: "Service Call", Plan_Code__c: "truck-roll", Kind__c: "One-time", Availability__c: "Available", Sort_Order__c: 100, Price__c: 275, Features__c: "A technician at your home" },
];
/** A public call: no Authorization header at all. */
const pub = (h, method, path, body, query) =>
  h({ requestContext: { http: { method } }, rawPath: path, headers: { origin: "https://portal.example.com" }, body: body ? JSON.stringify(body) : undefined, queryStringParameters: query })
    .then((r) => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }));
function clubStripe(fake, stripeCalls, { subStatus = () => "active" } = {}) {
  let sessions = 0;
  return async (url, init) => {
    stripeCalls.push({ url, init, params: init.body ? new URLSearchParams(init.body) : null });
    const method = init.method;
    if (url.endsWith("/customers") && method === "POST") return { ok: true, status: 200, json: async () => ({ id: "cus_club" }) };
    if (/\/customers\/cus_/.test(url) && method === "GET") return { ok: true, status: 200, json: async () => ({ id: url.split("/").pop(), deleted: false }) };
    if (url.endsWith("/checkout/sessions") && method === "POST") {
      sessions += 1;
      return { ok: true, status: 200, json: async () => ({ id: `cs_test_${sessions}`, url: `https://checkout.stripe.com/c/pay/cs_test_${sessions}` }) };
    }
    if (/\/subscriptions\/sub_/.test(url) && method === "GET") return { ok: true, status: 200, json: async () => ({ id: url.split("/").pop(), status: subStatus(), start_date: 1_789_000_000, current_period_end: 1_791_600_000, cancel_at_period_end: false }) };
    if (/\/subscriptions\/sub_/.test(url) && method === "POST") return { ok: true, status: 200, json: async () => ({ id: url.split("/").pop(), status: "active", cancel_at_period_end: true }) };
    if (/\/subscriptions\/sub_/.test(url) && method === "DELETE") return { ok: true, status: 200, json: async () => ({ id: url.split("/").pop(), status: "canceled" }) };
    if (url.endsWith("/billing_portal/sessions")) return { ok: true, status: 200, json: async () => ({ id: "bps_1", url: "https://billing.stripe.com/p/session/x" }) };
    if (url.endsWith("/products") && method === "POST") return { ok: true, status: 200, json: async () => ({ id: "prod_new" }) };
    if (/\/products\/prod_/.test(url) && method === "GET") return { ok: true, status: 200, json: async () => ({ id: url.split("/").pop() }) };
    if (url.endsWith("/prices") && method === "POST") return { ok: true, status: 200, json: async () => ({ id: `price_new_${stripeCalls.length}` }) };
    if (/\/prices\/price_/.test(url) && method === "GET") {
      const id = url.split("/").pop();
      return { ok: true, status: 200, json: async () => ({ id, active: true, unit_amount: id.endsWith("_m") ? 899 : 9999, recurring: { interval: id.endsWith("_m") ? "month" : "year" }, product: "prod_mon" }) };
    }
    if (/\/prices\/price_/.test(url) && method === "POST") return { ok: true, status: 200, json: async () => ({ id: url.split("/").pop(), active: false }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
}

test("club pure helpers: config per tenant, the public catalog, Stripe status mapping, MRR, the join form, the plan discount", () => {
  assert.deepEqual(clubConfigFor(CLUB_SECRET, "harmon"), { solarFacts: null, solarFactsHookUrl: "https://hooks.zapier.com/catch/1/on", solarFactsCancelHookUrl: "https://hooks.zapier.com/catch/1/off", teamEmail: "service-team@example.com" });
  assert.equal(clubConfigFor(CLUB_SECRET, "nobody"), null);
  // D-078: a FLAT secret (no `tenants` key) is the primary tenant's and nobody else's —
  // another tenant must never reach its SolarFax credentials or its team inbox.
  const FLAT_CLUB = { solarFacts: { apiKey: "k", accessToken: "t" }, solarFactsHookUrl: "https://hooks.zapier.com/catch/1/on", teamEmail: "service-team@example.com" };
  assert.equal(clubConfigFor(FLAT_CLUB, "harmon", {}).teamEmail, "service-team@example.com");
  assert.equal(clubConfigFor(FLAT_CLUB, "harmon", {}).solarFacts.apiKey, "k");
  assert.equal(clubConfigFor(FLAT_CLUB, "conops-demo", {}), null);
  assert.equal(clubConfigFor(FLAT_CLUB, null, {}), null);
  assert.equal(clubConfigFor(FLAT_CLUB, "acme", { SUNDIAL_PRIMARY_TENANT: "acme" }).teamEmail, "service-team@example.com");
  assert.equal(clubConfigFor(FLAT_CLUB, "harmon", { SUNDIAL_PRIMARY_TENANT: "acme" }), null);
  assert.equal(clubConfigFor({ tenants: { harmon: { solarFactsHookUrl: "https://h" } } }, "harmon").solarFactsCancelHookUrl, "https://h", "cancel hook falls back to the main hook");
  const plans = publicPlans(PLAN_ROWS(TENANT).map((r, i) => ({ Id: `P${i}`, ...r })));
  assert.deepEqual(plans.map((p) => [p.code, p.purchasable]), [["monitor", true], ["maintain", true], ["protect", false], ["truck-roll", true]], "Retired is hidden, Coming Soon is shown but not purchasable");
  assert.equal(plans[0].monthly, 8.99);
  assert.deepEqual(plans[0].features, ["Proactive system monitoring", "Remote troubleshooting"]);
  assert.equal(plans[0].discountDescription, "10% off repair labor");
  assert.equal(plans[3].price, 275);
  assert.equal(statusFromSubscription({ status: "active", cancel_at_period_end: false, current_period_end: 1_791_600_000 }).status, "Active");
  assert.equal(statusFromSubscription({ status: "past_due" }).status, "Past Due");
  assert.equal(statusFromSubscription({ status: "canceled", ended_at: 1_790_000_000 }).endedAt, new Date(1_790_000_000 * 1000).toISOString());
  assert.equal(statusFromSubscription({ status: "trialing" }).status, "Active");
  assert.equal(monthlyEquivalent(99.99, "Yearly"), 8.33);
  const sum = summarizeMemberships([
    { Status__c: "Active", Service_Plan__c: "P0", Price__c: 8.99, Billing_Interval__c: "Monthly" },
    { Status__c: "Active", Service_Plan__c: "P1", Price__c: 219.99, Billing_Interval__c: "Yearly" },
    { Status__c: "Past Due", Service_Plan__c: "P0", Price__c: 8.99, Billing_Interval__c: "Monthly" },
    { Status__c: "Cancelled", Service_Plan__c: "P0", Price__c: 8.99, Billing_Interval__c: "Monthly" },
    { Status__c: "Pending", Service_Plan__c: "P1", Price__c: 19.99, Billing_Interval__c: "Monthly" },
  ], [{ Id: "P0", Name: "Monitor Plan" }, { Id: "P1", Name: "Maintain Plan" }]);
  assert.equal(sum.total, 5);
  assert.equal(sum.active, 3, "Active + Past Due are live");
  assert.equal(sum.mrr, 36.31, "8.99 + 219.99/12 + 8.99");
  assert.deepEqual(sum.byStatus, { Active: 2, "Past Due": 1, Cancelled: 1, Pending: 1 });
  assert.equal(sum.byPlan.find((p) => p.planId === "P0").Cancelled, 1);
  const bad = normalizeJoin({ planCode: "", interval: "weekly", customer: { firstName: "A" } });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.problems, ["planCode is required", "interval must be monthly or yearly", "customer: email|phone"]);
  const good = normalizeJoin({ planCode: "Monitor", interval: "Yearly", customer: { firstName: "Ann", lastName: "Lee", email: "ann@example.com" } });
  assert.equal(good.ok, true);
  assert.equal(good.value.planCode, "monitor");
  assert.equal(good.value.interval, "Yearly");
  assert.deepEqual(planDiscountFields({ Discount_Scope__c: "Both", Discount_Type__c: "Percent", Discount_Value__c: 10 }, "M1"), { Discount_Scope__c: "Both", Discount_Type__c: "Percent", Discount_Value__c: 10, Discount_Source__c: "Service Plan", Membership__c: "M1" });
  assert.equal(planDiscountFields({ Discount_Value__c: 0 }, "M1"), null);
});

test("club: the public catalog, a join → Pending row + subscription Checkout, the webhook activates it (pointer, SolarFacts, team email), a member's new estimate carries the discount, renewals and cancellation follow Stripe", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  fake.clubSecret = CLUB_SECRET;
  for (const r of PLAN_ROWS(TENANT)) await fake.deps.sfCreateRecord("Sundial_Service_Plan__c", r);
  const stripeCalls = [];
  fake.stripe = clubStripe(fake, stripeCalls);
  const h = makeHandler(fake);
  const monitor = fake.store.Sundial_Service_Plan__c[0];

  // The catalog, no login.
  let r = await pub(h, "GET", "/prod/public/club/harmon/plans");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.configured, true);
  assert.deepEqual(r.body.plans.map((p) => p.code), ["monitor", "maintain", "protect"]);
  assert.equal(r.body.plans[2].purchasable, false);
  assert.deepEqual(r.body.oneTime.map((p) => p.code), ["truck-roll"]);
  assert.equal(r.body.brand, "Test Electric");
  assert.equal((await pub(h, "GET", "/public/club/nobody/plans")).status, 404);

  // A Coming Soon plan cannot be joined; a bad form is a 400 with the problems.
  const customer = { firstName: "Ann", lastName: "Lee", email: "ann@example.com", phone: "602-555-0101", street: "9 Oak St", city: "Mesa", state: "AZ", postalCode: "85201" };
  r = await pub(h, "POST", "/public/club/harmon/join", { planCode: "protect", interval: "monthly", customer });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "PLAN_NOT_AVAILABLE");
  r = await pub(h, "POST", "/public/club/harmon/join", { planCode: "monitor", interval: "monthly", customer: { firstName: "Ann" } });
  assert.equal(r.status, 400);

  // The join: customer created + tagged, Pending membership, a subscription Checkout on the monthly price.
  r = await pub(h, "POST", "/public/club/harmon/join", { planCode: "monitor", interval: "monthly", customer });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.url, "https://checkout.stripe.com/c/pay/cs_test_1");
  assert.equal(r.body.price, 8.99);
  const cust = fake.store.Sundial_Customer__c[0];
  assert.equal(cust.Name, "Ann Lee");
  assert.equal(cust.Requested_Project_Types__c, "Service");
  assert.equal(cust.Stripe_Customer_Id__c, "cus_club");
  const m = fake.store.Sundial_Membership__c[0];
  assert.equal(m.Status__c, "Pending");
  assert.equal(m.Service_Plan__c, monitor.Id);
  assert.equal(m.Billing_Interval__c, "Monthly");
  assert.equal(m.Price__c, 8.99);
  assert.equal(m.Source__c, "Online");
  assert.equal(m.Stripe_Checkout_Session_Id__c, "cs_test_1");
  assert.equal(m.Customer_Name_at_Creation__c, "Ann Lee");
  const session = stripeCalls.find((c) => c.url.endsWith("/checkout/sessions"));
  assert.equal(session.params.get("mode"), "subscription");
  assert.equal(session.params.get("line_items[0][price]"), "price_mon_m");
  assert.equal(session.params.get("customer"), "cus_club");
  assert.equal(session.params.get("metadata[membershipId]"), m.Id);
  assert.equal(session.params.get("subscription_data[metadata][kind]"), "membership");
  assert.ok(session.params.get("success_url").startsWith("https://portal.example.com/club/joined?session="));
  assert.ok(fake.activity.some((a) => a.event === "membership_started" && a.record_sf_id === m.Id && a.details.note === "new customer"));

  // The success page's read: Pending until the webhook.
  r = await pub(h, "GET", "/public/club/harmon/joined", null, { session: "cs_test_1" });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "Pending");
  assert.equal(r.body.plan.name, "Monitor Plan");
  assert.equal(r.body.firstName, "Ann");
  assert.equal((await pub(h, "GET", "/public/club/harmon/joined", null, { session: "cs_nope" })).status, 404);

  // Stripe's checkout.session.completed in subscription mode → Active, the pointer set, SolarFacts told, the team emailed.
  const meta = { tenant: "harmon", tenantId: TENANT, kind: "membership", membershipId: m.Id, customerId: cust.Id, planId: monitor.Id, planCode: "monitor", interval: "Monthly", source: "Online" };
  const done = evt("evt_join", "checkout.session.completed", { id: "cs_test_1", object: "checkout.session", mode: "subscription", customer: "cus_club", subscription: "sub_1", created: 1_789_000_000, metadata: meta });
  r = await send(h, stripeDelivery(done));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "applied");
  assert.equal(r.body.membershipId, m.Id);
  assert.equal(m.Status__c, "Active");
  assert.equal(m.Stripe_Subscription_Id__c, "sub_1");
  assert.ok(m.Started_At__c);
  assert.equal(m.Current_Period_End__c, new Date(1_791_600_000 * 1000).toISOString());
  assert.equal(cust.Active_Membership__c, m.Id);
  assert.equal(m.SolarFacts_Status__c, "Sent");
  const hook = fake.hookBodies[0];
  assert.equal(hook.url, "https://hooks.zapier.com/catch/1/on");
  assert.equal(hook.body.event, "member.activated");
  assert.equal(hook.body.customer.email, "ann@example.com");
  assert.equal(hook.body.plan.code, "monitor");
  assert.equal(hook.body.membershipNumber, "MEM-00001");
  const teamMail = fake.emails.find((e) => e.to === "service-team@example.com");
  assert.match(teamMail.subject, /New Service Club member: Ann Lee — Monitor Plan/);
  const joinBell = fake.notes.find((n) => n.kind === "club_join");
  assert.deepEqual([joinBell.to, joinBell.category, joinBell.url, joinBell.dedupeKey], ["office", "money", `/service/club?membership=${m.Id}`, `club:join:${m.Id}`]);
  assert.equal(joinBell.title, teamMail.subject);
  assert.match(teamMail.text, /SolarFax has been sent the connect invite/);
  assert.equal(fake.stripeEvents.find((e) => e.id === "evt_join").membership_sf_id, m.Id);
  // Redelivered: nothing changes, no second hook.
  r = await send(h, stripeDelivery(done));
  assert.equal(r.body.duplicate, true);
  assert.equal(fake.hookBodies.length, 1);
  // The success page now says Active.
  r = await pub(h, "GET", "/public/club/harmon/joined", null, { session: "cs_test_1" });
  assert.equal(r.body.status, "Active");

  // Joining again while a member is a 409 — the same person, matched by email.
  r = await pub(h, "POST", "/public/club/harmon/join", { planCode: "maintain", interval: "yearly", customer: { ...customer, phone: "" } });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, "ALREADY_MEMBER");
  assert.equal(fake.store.Sundial_Customer__c.length, 1, "no duplicate customer");

  // The member's NEW estimate carries the plan discount; the office's own discount is not overridden.
  r = await call(h, "POST", "/service/estimates", { customer: { id: cust.Id }, lines: [{ description: "Repair labor", kind: "Labor", unitPrice: 200 }, { description: "Part", kind: "Material", unitPrice: 100 }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const est = fake.store.Sundial_Estimate__c[0];
  assert.equal(est.Discount_Source__c, "Service Plan");
  assert.equal(est.Discount_Scope__c, "Labor");
  assert.equal(est.Discount_Value__c, 10);
  assert.equal(est.Membership__c, m.Id);
  assert.equal(est.Discount_Amount__c, 20, "10% of the labor only");
  // D-083: the part is a Material line → RETAIL by default, taxed at Mesa's 8.6% on its share of the net (100 × 280/300).
  assert.equal(est.Tax_Amount__c, 8.03);
  assert.equal(est.Total__c, 288.03);
  r = await call(h, "POST", "/service/estimates", { customer: { id: cust.Id }, estimate: { discountValue: 25, discountScope: "Both" }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 100 }] });
  assert.equal(fake.store.Sundial_Estimate__c[1].Discount_Value__c, 25);
  assert.equal(fake.store.Sundial_Estimate__c[1].Discount_Source__c, undefined);
  // …and can be put on an existing estimate on demand.
  r = await call(h, "POST", `/service/estimates/${fake.store.Sundial_Estimate__c[1].Id}/apply-plan-discount`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(fake.store.Sundial_Estimate__c[1].Discount_Value__c, 10);
  assert.equal(fake.store.Sundial_Estimate__c[1].Discount_Source__c, "Service Plan");
  assert.equal(r.body.totals.Total__c, 90);

  // The office's views.
  r = await call(h, "GET", `/service/club/customers/${cust.Id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.active.number, "MEM-00001");
  assert.equal(r.body.active.plan.name, "Monitor Plan");
  assert.equal(r.body.discount.Discount_Value__c, 10);
  r = await call(h, "GET", "/service/club/memberships", null, { status: "Active" });
  assert.equal(r.body.memberships.length, 1);
  assert.equal(r.body.memberships[0].customerName, "Ann Lee");
  r = await call(h, "GET", "/service/club/memberships", null, { q: "nobody" });
  assert.equal(r.body.memberships.length, 0);
  r = await call(h, "GET", "/service/club/report");
  assert.equal(r.body.active, 1);
  assert.equal(r.body.mrr, 8.99);
  assert.deepEqual(r.body.owedVisits, [], "Monitor owes no visit");

  // A renewal paid: last payment + lifetime; a failed one: Past Due + a team email; paid again: Active.
  r = await send(h, stripeDelivery(evt("evt_inv1", "invoice.paid", { id: "in_1", object: "invoice", subscription: "sub_1", amount_paid: 899, amount_due: 899, created: 1_789_000_000, billing_reason: "subscription_create", status_transitions: { paid_at: 1_789_000_100 } })));
  assert.equal(r.body.status, "applied");
  assert.equal(m.Lifetime_Revenue__c, 8.99);
  assert.equal(m.Last_Payment_Amount__c, 8.99);
  assert.equal(fake.stripeEvents.find((e) => e.id === "evt_inv1").amount, 8.99);
  r = await send(h, stripeDelivery(evt("evt_inv2", "invoice.payment_failed", { id: "in_2", object: "invoice", subscription: "sub_1", amount_due: 899, created: 1_791_600_000 })));
  assert.equal(m.Status__c, "Past Due");
  assert.equal(m.Payment_Failures__c, 1);
  assert.match(fake.emails.at(-1).subject, /past due/);
  assert.equal(fake.notes.filter((n) => n.kind === "club_past_due").length, 1, "the team hears once");
  const pastDueMails = fake.emails.length;
  r = await send(h, stripeDelivery(evt("evt_sub_pd", "customer.subscription.updated", { id: "sub_1", object: "subscription", status: "past_due", current_period_end: 1_794_000_000, cancel_at_period_end: false, metadata: meta })));
  assert.equal(fake.emails.length, pastDueMails, "the team hears about a past-due renewal once");
  r = await send(h, stripeDelivery(evt("evt_inv3", "invoice.paid", { id: "in_3", object: "invoice", subscription: "sub_1", amount_paid: 899, created: 1_791_700_000 })));
  assert.equal(m.Status__c, "Active");
  assert.equal(m.Lifetime_Revenue__c, 17.98);
  r = await call(h, "GET", "/service/club/report");
  assert.equal(r.body.revenue.yearToDate, 17.98);
  // An unknown subscription is ignored, never created.
  r = await send(h, stripeDelivery(evt("evt_sub_x", "customer.subscription.updated", { id: "sub_other", object: "subscription", status: "active" })));
  assert.equal(r.body.status, "ignored");
  assert.equal(fake.store.Sundial_Membership__c.length, 1);

  // The office cancels at period end: Stripe is told, the row stays Active with the flag.
  r = await call(h, "POST", `/service/club/memberships/${m.Id}/cancel`, { reason: "Sold the house" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cancelCall = stripeCalls.find((c) => c.url.endsWith("/subscriptions/sub_1") && c.init.method === "POST");
  assert.equal(cancelCall.params.get("cancel_at_period_end"), "true");
  assert.equal(m.Status__c, "Active");
  assert.equal(m.Cancel_At_Period_End__c, true);
  assert.equal(m.Cancel_Reason__c, "Sold the house");
  assert.equal(cust.Active_Membership__c, m.Id, "still a member until the period ends");
  // Stripe confirms the schedule (no second team email for the same cancellation), then ends it.
  r = await send(h, stripeDelivery(evt("evt_sub_c", "customer.subscription.updated", { id: "sub_1", object: "subscription", status: "active", cancel_at_period_end: true, canceled_at: 1_791_800_000, current_period_end: 1_794_000_000 })));
  assert.equal(r.body.status, "applied");
  const emailsBefore = fake.emails.length;
  r = await send(h, stripeDelivery(evt("evt_sub_d", "customer.subscription.deleted", { id: "sub_1", object: "subscription", status: "canceled", ended_at: 1_794_000_000, canceled_at: 1_791_800_000 })));
  assert.equal(r.body.status, "applied");
  assert.equal(m.Status__c, "Cancelled");
  assert.equal(m.Ended_At__c, new Date(1_794_000_000 * 1000).toISOString());
  assert.equal(cust.Active_Membership__c, null, "pointer cleared");
  assert.equal(m.SolarFacts_Status__c, "Cancel Sent");
  assert.equal(fake.hookBodies.at(-1).url, "https://hooks.zapier.com/catch/1/off");
  assert.equal(fake.hookBodies.at(-1).body.event, "member.cancelled");
  assert.equal(fake.emails.length, emailsBefore + 1);
  assert.match(fake.emails.at(-1).subject, /membership ended/);
  assert.equal(fake.notes.at(-1).kind, "club_ended");
  assert.equal((await call(h, "POST", `/service/club/memberships/${m.Id}/cancel`, {})).status, 409, "already ended");
  // No longer a member: the discount route says so, and the customer can join again.
  r = await call(h, "POST", `/service/estimates/${est.Id}/apply-plan-discount`);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "NOT_A_MEMBER");
  r = await pub(h, "POST", "/public/club/harmon/join", { planCode: "maintain", interval: "yearly", customer });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(fake.store.Sundial_Membership__c.length, 2);
  assert.equal(fake.store.Sundial_Membership__c[1].Price__c, 219.99);
  assert.equal(fake.store.Sundial_Customer__c.length, 1, "matched the same customer by email");
});

test("club: the SolarFacts hook failing never fails the webhook; the office resends; the manage link emails a portal session and never leaks whether the email is known", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  fake.clubSecret = CLUB_SECRET;
  fake.hookFails = true;
  for (const r of PLAN_ROWS(TENANT)) await fake.deps.sfCreateRecord("Sundial_Service_Plan__c", r);
  const stripeCalls = [];
  fake.stripe = clubStripe(fake, stripeCalls);
  const h = makeHandler(fake);
  let r = await pub(h, "POST", "/public/club/harmon/join", { planCode: "monitor", interval: "yearly", customer: { firstName: "Bo", lastName: "Ng", email: "bo@example.com" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const m = fake.store.Sundial_Membership__c[0];
  const cust = fake.store.Sundial_Customer__c[0];
  r = await send(h, stripeDelivery(evt("evt_j2", "checkout.session.completed", { id: "cs_test_1", object: "checkout.session", mode: "subscription", customer: "cus_club", subscription: "sub_9", metadata: { tenantId: TENANT, membershipId: m.Id } })));
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "applied");
  assert.equal(m.Status__c, "Active");
  assert.equal(m.SolarFacts_Status__c, "Failed");
  assert.match(m.SolarFacts_Last_Error__c, /500/);
  assert.match(fake.emails.find((e) => e.to === "service-team@example.com").text, /SolarFax was NOT told \(hook answered 500\)/);
  fake.hookFails = false;
  r = await call(h, "POST", `/service/club/memberships/${m.Id}/solarfacts`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.event, "member.activated");
  assert.equal(m.SolarFacts_Status__c, "Sent");
  assert.equal(m.SolarFacts_Last_Error__c, null);
  // Manage: a known member's email gets the portal link; an unknown one gets the same 200.
  r = await pub(h, "POST", "/public/club/harmon/manage", { email: "bo@example.com" });
  assert.equal(r.status, 200);
  const portal = stripeCalls.find((c) => c.url.endsWith("/billing_portal/sessions"));
  assert.equal(portal.params.get("customer"), "cus_club");
  assert.equal(portal.params.get("return_url"), "https://portal.example.com/club");
  const mail = fake.emails.find((e) => e.to === "bo@example.com");
  assert.match(mail.subject, /Manage your Test Electric Service Club membership/);
  assert.match(mail.html, /https:\/\/billing\.stripe\.com\/p\/session\/x/);
  assert.equal(r.body.message.includes("If that email"), true);
  const before = fake.emails.length;
  r = await pub(h, "POST", "/public/club/harmon/manage", { email: "stranger@example.com" });
  assert.equal(r.status, 200);
  assert.equal(fake.emails.length, before, "nothing sent, nothing said");
  assert.equal(cust.Active_Membership__c, m.Id);
});

test("club: with SolarFax's API configured the activation creates the member + sends the connect invite, the end of the membership disconnects them, and a refusal is stamped for a resend", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  fake.clubSecret = { tenants: { harmon: { solarFacts: { apiKey: "key-1", accessToken: "tok-1", inviteTemplate: "Harmon Connect" }, solarFactsHookUrl: "https://hooks.zapier.com/catch/1/on", teamEmail: "service-team@example.com" } } };
  for (const r of PLAN_ROWS(TENANT)) await fake.deps.sfCreateRecord("Sundial_Service_Plan__c", r);
  const stripeCalls = [];
  fake.stripe = clubStripe(fake, stripeCalls);
  const h = makeHandler(fake);
  let r = await pub(h, "POST", "/public/club/harmon/join", { planCode: "monitor", interval: "monthly", customer: { firstName: "Ann", lastName: "Lee", email: "ann@example.com", phone: "602-555-0101", street: "9 Oak St", city: "Mesa", state: "AZ", postalCode: "85201" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const m = fake.store.Sundial_Membership__c[0];
  r = await send(h, stripeDelivery(evt("evt_x1", "checkout.session.completed", { id: "cs_test_1", object: "checkout.session", mode: "subscription", customer: "cus_club", subscription: "sub_x", metadata: { tenantId: TENANT, membershipId: m.Id } })));
  assert.equal(r.body.status, "applied");
  assert.equal(m.Status__c, "Active");
  // The API was used, not the hook; both auth headers; the invite body carries the member, the address and the template.
  assert.equal(fake.solarFaxCalls.length, 1);
  assert.equal(fake.hookBodies, undefined, "the Zapier hook is only the fallback");
  const inv = fake.solarFaxCalls[0];
  assert.equal(inv.url, "https://api.solardatapros.com/api/v1/users");
  assert.equal(inv.headers["Api-Key"], "key-1");
  assert.equal(inv.headers["Access-Token"], "tok-1");
  assert.deepEqual(inv.body.user, { firstName: "Ann", lastName: "Lee", email: "ann@example.com", enableAccess: "1", enableEmails: "1" });
  assert.deepEqual(inv.body.account, { phone: "602-555-0101", addressOne: "9 Oak St", city: "Mesa", state: "AZ", zip: "85201", isLead: "0" });
  assert.equal(inv.body.sendEmailTemplate, "Harmon Connect");
  assert.equal(inv.body.disconnect, undefined);
  assert.equal(inv.body.test, "0", "always sent — SolarFax treats an absent test as ON");
  assert.equal(m.SolarFacts_Status__c, "Sent");
  assert.equal(m.SolarFacts_Account_Id__c, "SFA-1");
  assert.equal(m.SolarFacts_User_Id__c, "SFU-1");
  assert.match(fake.emails.find((e) => e.to === "service-team@example.com").text, /SolarFax has been sent the connect invite/);
  // The key and token never reach a log line or an email.
  assert.ok(!fake.emails.some((e) => /key-1|tok-1/.test(e.text + e.html)));
  // The subscription ends → full disconnect.
  r = await send(h, stripeDelivery(evt("evt_x2", "customer.subscription.deleted", { id: "sub_x", object: "subscription", status: "canceled", ended_at: 1_794_000_000, canceled_at: 1_791_800_000 })));
  assert.equal(r.body.status, "applied");
  assert.equal(m.Status__c, "Cancelled");
  assert.equal(fake.solarFaxCalls.length, 2);
  const off = fake.solarFaxCalls[1];
  assert.equal(off.body.disconnect, "1");
  assert.equal(off.body.test, "0");
  assert.equal(off.body.user.email, "ann@example.com");
  assert.equal(off.body.sendEmailTemplate, undefined, "no invite on the way out");
  assert.equal(m.SolarFacts_Status__c, "Cancel Sent");
  assert.match(fake.emails.at(-1).text, /SolarFax has disconnected the member's monitoring/);
  // SolarFax refusing (success:false) is stamped, never fatal; the office resends once it is fixed.
  fake.solarFaxFails = true;
  r = await pub(h, "POST", "/public/club/harmon/join", { planCode: "monitor", interval: "monthly", customer: { firstName: "Bo", lastName: "Ng", email: "bo@example.com" } });
  const m2 = fake.store.Sundial_Membership__c[1];
  const errLines = [];
  const realError = console.error;
  console.error = (...args) => { errLines.push(args.map(String).join(" ")); };
  try {
  r = await send(h, stripeDelivery(evt("evt_x3", "checkout.session.completed", { id: "cs_test_2", object: "checkout.session", mode: "subscription", customer: "cus_club2", subscription: "sub_y", metadata: { tenantId: TENANT, membershipId: m2.Id } })));
  assert.equal(r.status, 200);
  assert.equal(m2.Status__c, "Active");
  assert.equal(m2.SolarFacts_Status__c, "Failed");
  } finally { console.error = realError; }
  // SolarFax's body is stored for support: "<status>: <message> — <body>".
  assert.equal(m2.SolarFacts_Last_Error__c, '200: Invalid Api-Key — {"success":false,"message":"Invalid Api-Key"}');
  const logLine = errLines.find((l) => l.startsWith("club: SolarFax answered"));
  assert.ok(logLine, "the status + body + request are logged");
  const logged = JSON.parse(logLine.slice("club: SolarFax answered ".length));
  assert.equal(logged.status, 200);
  assert.deepEqual(logged.body, { success: false, message: "Invalid Api-Key" });
  assert.equal(logged.request.user.email, "b***@example.com", "the email is masked");
  assert.equal(logged.event, "member.activated");
  assert.ok(!errLines.some((l) => /key-1|tok-1|bo@example.com/.test(l)), "never the key, the token or the full email");
  assert.match(fake.emails.find((e) => e.to === "service-team@example.com" && /Bo Ng/.test(e.text)).text, /SolarFax was NOT told \(Invalid Api-Key\)/);
  fake.solarFaxFails = false;
  r = await call(h, "POST", `/service/club/memberships/${m2.Id}/solarfacts`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.via, "api");
  assert.equal(m2.SolarFacts_Status__c, "Sent");
  assert.equal(m2.SolarFacts_Account_Id__c, "SFA-1");
});

test("club: the office records a member and sends the join link; a plan price change makes a new Stripe price; a tech is refused", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  fake.clubSecret = CLUB_SECRET;
  for (const r of PLAN_ROWS(TENANT)) await fake.deps.sfCreateRecord("Sundial_Service_Plan__c", r);
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Cy Diaz", First_Name__c: "Cy", Last_Name__c: "Diaz", Primary_Email__c: "cy@example.com", Street__c: "3 Elm", City__c: "Phoenix", State__c: "AZ", Postal_Code__c: "85001" });
  const stripeCalls = [];
  fake.stripe = clubStripe(fake, stripeCalls);
  const h = makeHandler(fake);
  const cust = fake.store.Sundial_Customer__c[0];
  let r = await call(h, "POST", "/service/club/memberships", { customerId: cust.Id, planCode: "maintain", interval: "yearly", source: "Migrated", email: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.emailed, true);
  assert.equal(r.body.price, 219.99);
  const m = fake.store.Sundial_Membership__c[0];
  assert.equal(m.Source__c, "Migrated");
  assert.equal(m.Status__c, "Pending");
  const mail = fake.emails.find((e) => e.to === "cy@example.com");
  assert.match(mail.subject, /Complete your Test Electric Service Club membership/);
  assert.match(mail.html, /checkout\.stripe\.com/);
  // A second link for the same customer while the first is Pending is fine (Pending is not live); an Active one is refused.
  assert.equal((await call(h, "POST", "/service/club/memberships", { customerId: cust.Id, planCode: "monitor", interval: "monthly" })).status, 201);
  assert.equal((await call(h, "POST", "/service/club/memberships", { customerId: cust.Id, planCode: "old", interval: "monthly" })).status, 409, "retired plan");
  assert.equal((await call(h, "POST", "/service/club/memberships", { customerId: "a1Pnope0000000000A", planCode: "monitor" })).status, 400);
  // A Pending membership cancelled by the office is Expired, nothing asked of Stripe.
  r = await call(h, "POST", `/service/club/memberships/${m.Id}/cancel`, { reason: "never finished" });
  assert.equal(r.body.status, "Expired");
  assert.ok(!stripeCalls.some((c) => c.url.includes("/subscriptions/")));

  // Plans: the office view, and a price edit that mints a new Stripe price and archives the old.
  r = await call(h, "GET", "/service/club/plans");
  assert.equal(r.body.plans.length, 5);
  assert.equal(r.body.stripeMode, "test");
  const monitor = fake.store.Sundial_Service_Plan__c[0];
  r = await call(h, "PATCH", `/service/club/plans/${monitor.Id}`, { monthlyPrice: 9.99, availability: "Available", features: ["A", "B"], bogus: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.rejectedFields, ["bogus"]);
  assert.equal(monitor.Monthly_Price__c, 9.99);
  assert.equal(monitor.Features__c, "A\nB");
  const newPrice = stripeCalls.find((c) => c.url.endsWith("/prices") && c.init.method === "POST");
  assert.equal(newPrice.params.get("unit_amount"), "999");
  assert.equal(newPrice.params.get("recurring[interval]"), "month");
  assert.ok(stripeCalls.some((c) => c.url.endsWith("/prices/price_mon_m") && c.init.method === "POST" && c.params.get("active") === "false"), "old monthly price archived");
  assert.ok(!stripeCalls.some((c) => c.url.endsWith("/prices/price_mon_y") && c.init.method === "POST"), "the yearly price still matches — untouched");
  assert.notEqual(monitor.Stripe_Monthly_Price_Id__c, "price_mon_m");
  assert.equal(r.body.plan.monthly, 9.99);

  // A tech (service.tech.self / .read only) is refused before any Salesforce call.
  const tech = makeHandler(fake, { user: { id: "a1O7y00000TechAAAA", firstName: "Jake" }, access: { level: "Technician", scope: "tech", userId: "a1O7y00000TechAAAA", tenantId: TENANT } });
  assert.equal((await call(tech, "GET", "/service/club/memberships")).status, 403);
  assert.equal((await call(tech, "POST", "/service/club/memberships", { customerId: cust.Id, planCode: "monitor" })).status, 403);
});

test("club: a truck roll bought online is an approved estimate + a job paid as the deposit through the existing webhook; 'call me' is a job for the office", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  fake.clubSecret = CLUB_SECRET;
  for (const r of PLAN_ROWS(TENANT)) await fake.deps.sfCreateRecord("Sundial_Service_Plan__c", r);
  const stripeCalls = [];
  fake.stripe = clubStripe(fake, stripeCalls);
  const h = makeHandler(fake);
  const customer = { firstName: "Dee", lastName: "Fox", email: "dee@example.com", phone: "602-555-0199", street: "12 Pine", city: "Tempe", state: "AZ", postalCode: "85281" };
  let r = await pub(h, "POST", "/public/club/harmon/truck-roll", { customer, issue: "Inverter shows a red light" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.amount, 275);
  assert.equal(r.body.url, "https://checkout.stripe.com/c/pay/cs_test_1");
  const est = fake.store.Sundial_Estimate__c[0];
  const job = fake.store.Sundial_Service_Job__c[0];
  const line = fake.store.Sundial_Service_Line__c[0];
  assert.equal(est.Status__c, "Approved");
  assert.equal(est.Approval_Method__c, "Online Booking", "a club booking is not a Customer/Partner approval (2026-12-08)");
  assert.equal(est.Approved_By_Name__c, "Dee Fox");
  assert.equal(est.Deposit_Required__c, true);
  assert.equal(est.Deposit_Amount__c, 275);
  assert.equal(est.Total__c, 275);
  assert.equal(est.Service_Job__c, job.Id);
  assert.equal(line.Description__c, "Service Call");
  assert.equal(line.Kind__c, "Fee");
  assert.equal(line.Stage__c, "Approved");
  assert.equal(job.Intake_Channel__c, "Web Form");
  assert.equal(job.Issue_Description__c, "Inverter shows a red light");
  assert.equal(job.Needs_Intake_Review__c, true);
  assert.equal(job.Service_Type__c, "Paid Service");
  const session = stripeCalls.find((c) => c.url.endsWith("/checkout/sessions"));
  assert.equal(session.params.get("mode"), "payment");
  assert.equal(session.params.get("line_items[0][price_data][unit_amount]"), "27500");
  assert.equal(session.params.get("payment_intent_data[metadata][kind]"), "deposit");
  assert.equal(session.params.get("payment_intent_data[metadata][jobId]"), job.Id);
  assert.equal(session.params.get("payment_intent_data[setup_future_usage]"), "off_session");
  assert.match(fake.emails.at(-1).subject, /Online booking started: Dee Fox — Service Call/);
  // The payment lands through the payments branch, untouched: a Deposit row, the job Deposit Paid.
  const meta = { tenant: "harmon", tenantId: TENANT, estimateId: est.Id, jobId: job.Id, customerId: fake.store.Sundial_Customer__c[0].Id, invoiceId: "", kind: "deposit" };
  r = await send(h, stripeDelivery(evt("evt_tr", "payment_intent.succeeded", { id: "pi_tr", object: "payment_intent", amount: 27500, amount_received: 27500, created: 1_789_000_000, latest_charge: "ch_tr", metadata: meta })));
  assert.equal(r.body.status, "applied", JSON.stringify(r.body));
  assert.equal(fake.store.Sundial_Service_Payment__c[0].Amount__c, 275);
  assert.equal(fake.store.Sundial_Service_Payment__c[0].Type__c, "Deposit");
  assert.equal(job.Payment_Status__c, "Deposit Paid");
  assert.ok(est.Deposit_Paid_At__c);
  // The office's bell (D-074): the booking, then the deposit — each keyed so a replay is silent.
  const booking = fake.notes.find((n) => n.kind === "booking");
  // D-074 am. 5: the booking is a new Service intake — the intake audience, not the whole office; same key.
  assert.deepEqual([booking.to, booking.category, booking.url, booking.dedupeKey], ["audience", "service_new_intake", `/service/jobs/${job.Id}`, `club:booking:${job.Id}`]);
  assert.equal(fake.notes.filter((n) => n.recordSfId === job.Id && n.kind !== "deposit_paid").length, 1, "one bell for the booking");
  assert.match(booking.title, /^Online booking started: Dee Fox/);
  const dep = fake.notes.find((n) => n.kind === "deposit_paid");
  assert.equal(dep.title, `Deposit received: $275.00 on ${job.Name} · Dee Fox`);
  assert.equal(dep.dedupeKey, "money:paid:pi_tr");

  // "Call me": a job in intake review, the team emailed, the same customer matched by phone.
  r = await pub(h, "POST", "/public/club/harmon/request", { customer: { firstName: "Dee", lastName: "Fox", phone: "(602) 555-0199" }, message: "Not sure what's wrong, the bill went up" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.jobNumber, "SVC-00002");
  const callMe = fake.notes.find((n) => n.kind === "call_me");
  assert.equal(callMe.title, "Website service request: Dee Fox (SVC-00002)");
  assert.equal(callMe.body, "Dee Fox asked for a call from the website.");
  assert.deepEqual([callMe.to, callMe.category, callMe.dedupeKey], ["audience", "service_new_intake", `request:${callMe.recordSfId}`]);
  assert.equal(fake.store.Sundial_Customer__c.length, 1);
  const req = fake.store.Sundial_Service_Job__c[1];
  assert.equal(req.Needs_Intake_Review__c, true);
  assert.equal(req.Issue_Description__c, "Not sure what's wrong, the bill went up");
  assert.match(fake.emails.at(-1).subject, /Website service request: Dee Fox \(SVC-00002\)/);
  assert.match(fake.emails.at(-1).text, /They wrote: Not sure/);
  // With Stripe off, the truck roll is a 503 with a phone-us message; the request still works.
  const off = makeHandler({ ...fake, stripeSecret: null });
  r = await pub(off, "POST", "/public/club/harmon/truck-roll", { customer, issue: "x" });
  assert.equal(r.status, 503);
  assert.equal((await pub(off, "GET", "/public/club/harmon/plans")).body.configured, false);
});

// ---------------------------------------------------------------------------
// The customer's job report + receipt (D-072 amendment 10)
// ---------------------------------------------------------------------------
test("job report: photos to pick from, save (a stranger's photo refused), preview, send = PDF + email with the link, edit after send + resend, partner payer gets no receipt, a text goes out", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", Primary_Phone__c: "602-555-0101", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const texts = [];
  fake.sms = { sendText: async (args) => { texts.push(args); return { ok: true, code: null, error: null, to: "+16025550101", message: { id: "m1" } }; } };
  const h = makeHandler(fake, { authUserId: "0b6f3c2e-6a1d-4c8e-9f51-2d7a4e0c9b11" }); // the signed-in profile (a uuid)
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 275 }] });
  assert.equal(j.status, 201);
  const job = fake.store.Sundial_Service_Job__c[0];
  job.Customer_Summary__c = "Replaced the failed breaker; the array is producing again.";
  fake.store.Sundial_User__c.push({ Id: USER, Client__c: TENANT, First_Name__c: "Paige", Last_Name__c: "King" });
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Sundial_Service_Job__c: job.Id, Name: "SC-00001", Status__c: "Complete", Scheduled_Start__c: "2026-09-08T16:00:00Z", Tech__c: USER });
  const callId = fake.store.Sundial_Service_Call__c[0].Id;
  fake.files = [
    { key: `SUNDIAL/${job.Id}/photos/${callId}/before.jpg`, publicUrl: "https://s3/before.jpg", size: 100, lastModified: "2026-09-08T17:00:00Z" },
    { key: `SUNDIAL/${job.Id}/photos/${callId}/after.jpg`, publicUrl: "https://s3/after.jpg", size: 100, lastModified: "2026-09-08T18:00:00Z" },
    { key: `SUNDIAL/${job.Id}/photos/office.png`, publicUrl: "https://s3/office.png", size: 100, lastModified: "2026-09-09T09:00:00Z" },
    { key: `SUNDIAL/${job.Id}/estimate-v1.pdf`, publicUrl: "https://s3/e.pdf", size: 100, lastModified: "2026-09-07T09:00:00Z" },
    { key: `SUNDIAL/OTHERJOB0000000001/photos/x.jpg`, publicUrl: "https://s3/x.jpg", size: 100, lastModified: "2026-09-08T17:00:00Z" },
  ];

  // 1. Nothing yet: the photos to pick from, the summary, no invoice.
  let r = await call(h, "GET", `/service/jobs/${job.Id}/report`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.sections, []);
  assert.equal(r.body.sentCount, 0);
  assert.deepEqual(r.body.photos.map((p) => [p.fileName, p.visitLabel]), [["before.jpg", "Paige King · Sep 8, 2026"], ["after.jpg", "Paige King · Sep 8, 2026"], ["office.png", "Office"]]);
  assert.match(r.body.summary, /producing again/);
  assert.equal(r.body.invoice, null);

  // 2. Save: a photo from another job is refused; then two sections + a text-only one.
  r = await call(h, "PUT", `/service/jobs/${job.Id}/report`, { sections: [{ photoKey: "SUNDIAL/OTHERJOB0000000001/photos/x.jpg", caption: "nope" }] });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "PHOTO_NOT_ON_JOB");
  r = await call(h, "PUT", `/service/jobs/${job.Id}/report`, { sections: [{ id: "a", photoKey: fake.files[0].key, caption: "The failed breaker — arc marks on the bus." }, { id: "b", photoKey: fake.files[1].key, caption: "New breaker installed and tested." }, { id: "c", caption: "We also torqued every lug." }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sectionCount, 3);
  assert.ok(job.Report_Updated_At__c);
  assert.equal(JSON.parse(job.Report_Sections__c).sections.length, 3);
  assert.equal(r.body.editedSinceSent, false);

  // 3. Preview: the document with the summary, the photos and no receipt (no invoice yet).
  r = await call(h, "GET", `/service/jobs/${job.Id}/report/preview`);
  assert.equal(r.status, 200);
  assert.ok(r.body.html.includes("Summary of work"));
  assert.ok(r.body.html.includes('src="https://s3/before.jpg"'));
  assert.ok(r.body.html.includes("torqued every lug"));
  assert.equal(r.body.receipt, false);
  assert.ok(r.body.html.includes("PREVIEW"));

  // 4. Invoice + pay, then send: the PDF is rendered with the photo bytes, stored under the job,
  //    the email carries the link + the PDF, the token + stamps land on the job.
  assert.equal((await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {})).status, 201);
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal((await call(h, "POST", `/service/invoices/${inv.Id}/payments`, { method: "Check", amount: 275, reference: "1044" })).status, 201);
  assert.equal(inv.Status__c, "Paid");
  r = await call(h, "POST", `/service/jobs/${job.Id}/report/send`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.delivery, "email");
  assert.equal(r.body.recipient, "ivy@example.com");
  assert.equal(r.body.sentCount, 1);
  assert.equal(r.body.publicUrl, "https://portal.example.com/report/TOKEN123");
  assert.equal(job.Report_Public_Token__c, "TOKEN123");
  assert.ok(job.Report_Token_Expires_At__c > "2027-09-01");
  assert.equal(job.Report_PDF_S3_Key__c, `SUNDIAL/${job.Id}/job-report-1.pdf`);
  assert.ok(fake.puts.some((p) => p.key === job.Report_PDF_S3_Key__c && p.contentType === "application/pdf" && p.bytes > 1000));
  assert.deepEqual(fake.gets.sort(), [fake.files[1].key, fake.files[0].key].sort(), "both photos were read for the PDF");
  const mail = fake.emails.at(-1);
  assert.equal(mail.to, "ivy@example.com");
  assert.match(mail.subject, /^Receipt and job report for SVC-/);
  assert.ok(mail.text.includes("https://portal.example.com/report/TOKEN123"));
  assert.equal(mail.attachments[0].fileName, `${job.Name}-report.pdf`);
  assert.ok(fake.activity.some((a) => a.event === "job_report_sent" && a.details.sentCount === 1 && a.details.receipt === true));
  assert.equal(texts.length, 0);
  // The PDF's Files row (2026-11-05): the key names lib/file-access.js reads, the tenant, the
  // object, the uploader's name (never an id) — every column pinned.
  // Until this date report.js passed objectKey / size / uploadedBy, no tenant, and never
  // awaited the client: 0 rows in production for ~50 sends.
  const reportMeta = fake.store.sundial_file_metadata.filter((m) => m.s3_key === job.Report_PDF_S3_Key__c);
  assert.equal(reportMeta.length, 1, "one Files row for the sent PDF");
  const { id: _metaId, ...metaRow } = reportMeta[0];
  assert.deepEqual(metaRow, {
    s3_key: `SUNDIAL/${job.Id}/job-report-1.pdf`,
    file_name: "job-report-1.pdf",
    tenant_id: TENANT,
    sf_record_id: job.Id,
    sf_object_type: "Sundial_Service_Job__c",
    uploaded_by_user_id: null, // the FK to portal_users (0 rows) admits nothing — the name carries it
    uploaded_by_user_name: "Paige King",
    file_size_bytes: fake.puts.find((p) => p.key === job.Report_PDF_S3_Key__c).bytes,
    mime_type: "application/pdf",
    category: "Job Report",
    description: null,
    subfolder: null,
  });

  // 5. Edited after the send → flagged; send again (via Both) → a second PDF, count 2, a text with the link.
  r = await call(h, "PUT", `/service/jobs/${job.Id}/report`, { sections: [{ id: "a", photoKey: fake.files[0].key, caption: "The failed breaker." }] });
  assert.equal(r.body.editedSinceSent, false, "same-second stamps: not later than the send"); // now() is frozen in tests
  r = await call(h, "GET", `/service/jobs/${job.Id}/report`);
  assert.equal(r.body.sentCount, 1);
  assert.equal(r.body.sections.length, 1);
  r = await call(h, "POST", `/service/jobs/${job.Id}/report/send`, { via: "Both", message: "Thanks again for having us out." });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.delivery, "both");
  assert.equal(r.body.sentCount, 2);
  assert.equal(job.Report_PDF_S3_Key__c, `SUNDIAL/${job.Id}/job-report-2.pdf`);
  assert.equal(job.Report_Public_Token__c, "TOKEN123", "the link stays the same across sends");
  assert.ok(fake.emails.at(-1).text.includes("Thanks again for having us out."));
  assert.equal(texts.length, 1);
  assert.match(texts[0].body, /Your receipt and job report from Test Electric for SVC-.*: https:\/\/portal\.example\.com\/report\/TOKEN123/);
  assert.equal(r.body.textedTo, "+16025550101");

  // 6. A partner-billed job: the customer's copy has no receipt; the email subject says "Job report".
  job.Bill_To_Type__c = "Leasing Partner";
  r = await call(h, "GET", `/service/jobs/${job.Id}/report/preview`);
  assert.equal(r.body.receipt, false);
  assert.ok(!r.body.html.includes("Receipt ·"));
  r = await call(h, "POST", `/service/jobs/${job.Id}/report/send`, {});
  assert.match(fake.emails.at(-1).subject, /^Job report for SVC-/);

  // 7. Empty report → refused; unknown job → 404; a tech is refused.
  job.Report_Sections__c = JSON.stringify({ sections: [] });
  job.Customer_Summary__c = null;
  r = await call(h, "POST", `/service/jobs/${job.Id}/report/send`, {});
  assert.equal(r.body.code, "REPORT_EMPTY");
  assert.equal((await call(h, "GET", "/service/jobs/a1Xnope0000000000A/report")).status, 404);
  const tech = makeHandler(fake, { access: { level: "Technician", scope: "tech", userId: USER, tenantId: TENANT } });
  assert.equal((await call(tech, "GET", `/service/jobs/${job.Id}/report`)).status, 403);
});

// ---------------------------------------------------------------------------
// D-078 — a customer link opens the TENANT'S OWN site, under the tenant's own name
// ---------------------------------------------------------------------------
test("D-078: SERVICE_PUBLIC_BASE_URL and SERVICE_BRAND_NAME are the PRIMARY tenant's — another tenant's estimate, card, report and club links use its own brand block, or are not built at all", async () => {
  const DEMO_URL = "https://demo.constructiveops.example";
  const world = async (brandBlock) => {
    const fake = fakeSalesforce();
    fake.brandSecret = { default: { accentColor: "#111111" }, harmon: { companyName: "Test Service" }, ...(brandBlock ? { "conops-demo": brandBlock } : {}) };
    fake.stripeSecret = { tenants: { harmon: { secretKey: "sk_test_h" }, "conops-demo": { secretKey: "sk_test_demo" } } };
    const stripeCalls = [];
    fake.stripe = async (url, init) => {
      stripeCalls.push({ url, params: init?.body ? new URLSearchParams(init.body) : null });
      if (url.endsWith("/customers") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "cus_demo" }) };
      if (url.endsWith("/checkout/sessions")) return { ok: true, status: 200, json: async () => ({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" }) };
      return { ok: true, status: 200, json: async () => ({ id: "cus_demo", deleted: false, invoice_settings: {} }) };
    };
    const texts = [];
    fake.sms = { sendText: async (args) => (texts.push(args), { ok: true, code: null, error: null, to: "+16025550101", message: { id: "m1" } }) };
    await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy Lane", Primary_Email__c: "ivy@example.com", Primary_Phone__c: "602-555-0101" });
    // The Lambda's own values (makeHandler): publicBaseUrl https://portal.example.com, brandName "Test Electric".
    const h = makeHandler(fake, { tenantSlug: "conops-demo" });
    const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 300 }] });
    assert.equal(j.status, 201, JSON.stringify(j.body));
    const job = fake.store.Sundial_Service_Job__c[0];
    return { fake, h, job, estId: job.Estimate__c, stripeCalls, texts };
  };
  const everything = (w) => JSON.stringify([w.fake.emails.map((e) => [e.subject, e.text, e.html]), w.texts.map((t) => t.body), w.stripeCalls.map((c) => String(c.params ?? ""))]);

  // --- configured: publicUrl (here from portalUrl) + companyName ---------------------
  const ok = await world({ companyName: "Constructive Operations", portalUrl: `${DEMO_URL}/` });
  let r = await call(ok.h, "POST", `/service/estimates/${ok.estId}/send`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.delivery, "email");
  assert.equal(r.body.publicUrl, `${DEMO_URL}/estimate/TOKEN123`);
  assert.ok(ok.fake.emails[0].html.includes(`${DEMO_URL}/estimate/TOKEN123`));
  assert.ok(ok.fake.emails[0].subject.includes("Constructive Operations"));
  r = await call(ok.h, "GET", `/service/jobs/${ok.job.Id}/card`);
  assert.equal(r.body.customerUrl, `${DEMO_URL}/estimate/TOKEN123`);
  r = await call(ok.h, "POST", `/service/jobs/${ok.job.Id}/card-session`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const session = ok.stripeCalls.find((c) => c.url.endsWith("/checkout/sessions"));
  assert.ok(session.params.get("success_url").startsWith(`${DEMO_URL}/`), session.params.get("success_url"));
  assert.ok(session.params.get("cancel_url").startsWith(`${DEMO_URL}/`));
  r = await call(ok.h, "POST", `/service/jobs/${ok.job.Id}/card-link`, { via: "sms" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.url, `${DEMO_URL}/estimate/TOKEN123`);
  assert.ok(ok.texts[0].body.includes("Constructive Operations here."));
  ok.job.Report_Public_Token__c = "REPORTTOKEN";
  r = await call(ok.h, "GET", `/service/jobs/${ok.job.Id}/report`);
  assert.equal(r.body.publicUrl, `${DEMO_URL}/report/REPORTTOKEN`);
  assert.ok(!everything(ok).includes("portal.example.com"), "the primary tenant's address reaches nothing");
  assert.ok(!everything(ok).includes("Test Electric"), "nor does its name");

  // --- not configured: no block at all, or a block with no address ----------------------
  for (const block of [null, { companyName: "Constructive Operations" }]) {
    const off = await world(block);
    r = await call(off.h, "POST", `/service/estimates/${off.estId}/send`, {});
    assert.equal(r.status, 200, "the version is still recorded");
    assert.equal(r.body.delivery, "recorded");
    assert.equal(r.body.publicUrl, null);
    assert.match(r.body.deliveryDetail, /PORTAL_URL_NOT_CONFIGURED/);
    assert.equal(off.fake.emails.length, 0, "no email with somebody else's link");
    r = await call(off.h, "GET", `/service/jobs/${off.job.Id}/card`);
    assert.equal(r.body.customerUrl, null);
    r = await call(off.h, "POST", `/service/jobs/${off.job.Id}/card-session`, {});
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "PORTAL_URL_NOT_CONFIGURED");
    assert.ok(!off.stripeCalls.some((c) => c.url.endsWith("/checkout/sessions")));
    r = await call(off.h, "POST", `/service/jobs/${off.job.Id}/card-link`, { via: "sms" });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "PORTAL_URL_NOT_CONFIGURED");
    assert.equal(off.texts.length, 0);
    off.job.Report_Public_Token__c = "REPORTTOKEN";
    r = await call(off.h, "GET", `/service/jobs/${off.job.Id}/report`);
    assert.equal(r.body.publicUrl, null);
    assert.ok(!everything(off).includes("portal.example.com"));
  }

  // --- the public Service Club pages take the tenant from the URL's slug ------------------
  const joiner = { firstName: "Ann", lastName: "Lee", email: "ann@example.com", phone: "602-555-0101", street: "9 Oak St", city: "Mesa", state: "AZ", postalCode: "85201" };
  const clubWorld = async (block) => {
    const w = await world(block);
    w.fake.store.Sundial_Tenant__c = [{ Id: TENANT, Name: "conops-demo" }];
    for (const row of PLAN_ROWS(TENANT)) await w.fake.deps.sfCreateRecord("Sundial_Service_Plan__c", row);
    w.fake.stripe = clubStripe(w.fake, w.stripeCalls);
    return w;
  };
  const club = await clubWorld({ companyName: "Constructive Operations", publicUrl: DEMO_URL });
  r = await pub(club.h, "GET", "/public/club/conops-demo/plans");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.brand, "Constructive Operations");
  r = await pub(club.h, "POST", "/public/club/conops-demo/join", { planCode: "monitor", interval: "monthly", customer: joiner });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const joinSession = club.stripeCalls.filter((c) => c.url.endsWith("/checkout/sessions")).at(-1);
  assert.equal(joinSession.params.get("success_url"), `${DEMO_URL}/club/joined?session={CHECKOUT_SESSION_ID}`);
  assert.ok(joinSession.params.get("cancel_url").startsWith(`${DEMO_URL}/club/join?`));
  assert.equal(joinSession.init.headers.Authorization, "Bearer sk_test_demo");

  const bareClub = await clubWorld(null);
  r = await pub(bareClub.h, "GET", "/public/club/conops-demo/plans");
  assert.equal(r.status, 200);
  assert.equal(r.body.brand, "Conops-Demo", "its own slug — never the Lambda's SERVICE_BRAND_NAME");
  r = await pub(bareClub.h, "POST", "/public/club/conops-demo/join", { planCode: "monitor", interval: "monthly", customer: joiner });
  assert.equal(r.status, 503, "no address to return to → the join is not offered");
  assert.equal(r.body.code, "PUBLIC_URL_NOT_SET");
  assert.ok(!bareClub.stripeCalls.some((c) => c.url.endsWith("/checkout/sessions")));
});

test("D-078: the PRIMARY tenant's links are built from the Lambda's own address whatever its brand block says — nothing changed for it", async () => {
  const fake = fakeSalesforce();
  // Even if somebody puts addresses in the primary tenant's block, they are not used for it.
  fake.brandSecret = { harmon: { companyName: "Test Service", portalUrl: "https://ignored.example.com", publicUrl: "https://ignored.example.com" } };
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Em", Primary_Email__c: "em@example.com" });
  const h = makeHandler(fake);
  const c = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  const s = await call(h, "POST", `/service/estimates/${c.body.id}/send`, {});
  assert.equal(s.body.publicUrl, "https://portal.example.com/estimate/TOKEN123");
  assert.ok(fake.emails[0].html.includes("https://portal.example.com/estimate/TOKEN123"));
  assert.ok(!fake.emails[0].html.includes("ignored.example.com"));
});

// ---------------------------------------------------------------------------
// D-081 — the payer is a Customer record: required for a partner type, the name derived,
// snapshotted onto the invoice at issue (and re-snapshotted on the -2 reissue)
// ---------------------------------------------------------------------------
test("D-081: New Job with a partner Bill To needs the paying customer — refused BEFORE the customer / estimate exist", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const r = await call(h, "POST", "/service/jobs", {
    customer: { new: { firstName: "Mark", lastName: "Haughn", email: "mark@example.com", phone: "623-555-0142" } },
    job: { billToType: "Leasing Partner" },
  });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "BILL_TO_CUSTOMER_REQUIRED");
  assert.equal(r.body.field, "Bill_To_Customer__c");
  assert.equal(fake.store.Sundial_Customer__c.length, 0, "no customer was created");
  assert.equal(fake.store.Sundial_Estimate__c.length, 0, "no estimate was created");
  assert.equal(fake.store.Sundial_Service_Job__c.length, 0);
  // Another tenant's company is not a payer here.
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: "a1W000000OTHERTENA", Is_Company__c: true, Company_Name__c: "SunRun" });
  const other = fake.store.Sundial_Customer__c[0].Id;
  const r2 = await call(h, "POST", "/service/jobs", { customer: { new: { firstName: "Mark", lastName: "Haughn", email: "mark@example.com" } }, job: { billToType: "Leasing Partner", billToCustomerId: other } });
  assert.equal(r2.body.code, "BILL_TO_CUSTOMER_NOT_FOUND");
  assert.equal(fake.store.Sundial_Estimate__c.length, 0);
});

test("D-081: the job's Bill To name is derived from the paying company; billToName is ignored; issue snapshots the payer; the -2 reissue re-snapshots", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Mark Haughn", First_Name__c: "Mark", Last_Name__c: "Haughn", Primary_Email__c: "mark@example.com", Street__c: "25825 N 134th Drive", City__c: "Peoria", State__c: "AZ", Postal_Code__c: "85383" });
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "SunRun", Is_Company__c: true, Company_Name__c: "SunRun", First_Name__c: "Dana", Last_Name__c: "Ruiz", Mailing_Street__c: "Po Box 53940", Mailing_City__c: "Phoenix", Mailing_State__c: "AZ", Mailing_Postal_Code__c: "85072" });
  const [home, sunrun] = fake.store.Sundial_Customer__c;
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", {
    customer: { id: home.Id },
    job: { billToType: "Leasing Partner", billToCustomerId: sunrun.Id, billToName: "Typed By Hand", billingReference: "SR-77120" },
    lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }],
  });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal(job.Bill_To_Type__c, "Leasing Partner");
  assert.equal(job.Bill_To_Customer__c, sunrun.Id);
  assert.equal(job.Bill_To_Name__c, "SunRun", "derived, not the typed name");
  assert.equal(job.Customer_Name_at_Creation__c, "Mark Haughn");
  assert.ok(j.body.rejectedFields.includes("billToName"), "the caller is told the field was not taken");

  const iss = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal(inv.Bill_To_Customer__c, sunrun.Id);
  assert.equal(inv.Bill_To_Name__c, "SunRun");
  assert.equal(inv.Bill_To_Address__c, "Po Box 53940, Phoenix, AZ 85072", "the mailing address when the payer has no site address");
  const pv = await call(h, "GET", `/service/invoices/${inv.Id}/preview`);
  assert.ok(pv.body.html.includes("Attn: Dana Ruiz"));
  assert.ok(pv.body.html.includes("Ref SR-77120"));
  assert.ok(pv.body.html.includes('<span class="k">Service address</span><div>Mark Haughn</div>'));

  // The company renames itself: the issued invoice keeps what it was issued with; a void
  // never rewrites; the -2 reissue takes the payer as it is now.
  sunrun.Company_Name__c = "SunRun Inc.";
  const v = await call(h, "POST", `/service/invoices/${inv.Id}/void`, { reason: "Wrong payer name" });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.equal(inv.Bill_To_Name__c, "SunRun", "a void never rewrites the snapshot");
  const again = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(again.status, 201, JSON.stringify(again.body));
  const inv2 = fake.store.Sundial_Service_Invoice__c[1];
  assert.match(inv2.Name, /-2$/);
  assert.equal(inv2.Bill_To_Name__c, "SunRun Inc.");
});

test("D-081: a customer-pay job's invoice snapshots the homeowner as the payer; a pre-D-081 partner job still issues, with a warning", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy Lane", First_Name__c: "Ivy", Last_Name__c: "Lane", Primary_Email__c: "ivy@example.com", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const h = makeHandler(fake);
  await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 100 }] });
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal(job.Bill_To_Customer__c, undefined, "type Customer: no second record");
  await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal(inv.Bill_To_Customer__c, job.Sundial_Customer__c);
  assert.equal(inv.Bill_To_Name__c, "Ivy Lane");
  assert.equal(inv.Bill_To_Address__c, "5 Fir, Mesa, AZ 85201");

  // An HCP-imported partner job from before D-081: a name, no record.
  await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 100 }] });
  const legacy = fake.store.Sundial_Service_Job__c[1];
  Object.assign(legacy, { Bill_To_Type__c: "Leasing Partner", Bill_To_Name__c: "SunRun" });
  const iss = await call(h, "POST", `/service/jobs/${legacy.Id}/invoice`, {});
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  const inv2 = fake.store.Sundial_Service_Invoice__c.at(-1);
  assert.equal(inv2.Bill_To_Name__c, "SunRun");
  assert.equal(inv2.Bill_To_Customer__c, undefined);
  assert.ok(iss.body.warnings.some((w) => /names no paying customer record/.test(w)));
});

/** A job with a summary, one complete call and two photos on it, two photo sections saved — ready to send. */
async function seedReportJob(fake, h) {
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", Primary_Phone__c: "602-555-0101", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c.at(-1).Id }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 275 }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c.at(-1);
  job.Customer_Summary__c = "Replaced the failed breaker.";
  if (!fake.store.Sundial_User__c.some((u) => u.Id === USER)) fake.store.Sundial_User__c.push({ Id: USER, Client__c: TENANT, First_Name__c: "Paige", Last_Name__c: "King" });
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Sundial_Service_Job__c: job.Id, Name: "SC-00001", Status__c: "Complete", Scheduled_Start__c: "2026-09-08T16:00:00Z", Tech__c: USER });
  const callId = fake.store.Sundial_Service_Call__c.at(-1).Id;
  fake.files = [
    { key: `SUNDIAL/${job.Id}/photos/${callId}/before.jpg`, publicUrl: "https://s3/before.jpg", size: 4194304, lastModified: "2026-09-08T17:00:00Z" },
    { key: `SUNDIAL/${job.Id}/photos/${callId}/after.jpg`, publicUrl: "https://s3/after.jpg", size: 4194304, lastModified: "2026-09-08T18:00:00Z" },
  ];
  const r = await call(h, "PUT", `/service/jobs/${job.Id}/report`, { sections: [{ id: "a", photoKey: fake.files[0].key, caption: "Before." }, { id: "b", photoKey: fake.files[1].key, caption: "After." }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return job;
}

test("the report PDF shrinks big photos and caches the shrunk copy (2026-10-12): the first send resizes + writes the cache, the second reads it; past the budget a small original is embedded, a huge one is left to the hosted page", async () => {
  const fake = fakeSalesforce();
  const BIG = new Uint8Array(4 * 1024 * 1024).fill(0xff); // "a 4 MB photo"
  BIG[0] = 0xff; BIG[1] = 0xd8; BIG[2] = 0xff;
  fake.photoBytes = BIG;
  const resizes = [];
  fake.resizeImage = (bytes) => (resizes.push(bytes.length), { bytes: JPG_1x1, contentType: "image/jpeg", width: 1, height: 1, resized: true });
  const h = makeHandler(fake);
  const job = await seedReportJob(fake, h);
  let r = await call(h, "POST", `/service/jobs/${job.Id}/report/send`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(resizes.length, 2, "both photos were shrunk");
  const cachePuts = fake.puts.filter((p) => p.key.startsWith(`SUNDIAL/_cache/report-images/${job.Id}/`));
  assert.equal(cachePuts.length, 2, "the shrunk copies were cached, outside the job's folder");
  assert.ok(cachePuts.every((p) => p.contentType === "image/jpeg" && p.key.endsWith("-1600.jpg")));
  assert.ok(fake.emails.at(-1).attachments.length === 1, "a small PDF is attached");
  // second send: served from the cache, nothing shrunk again, the originals not even read
  const getsBefore = fake.gets.length;
  r = await call(h, "POST", `/service/jobs/${job.Id}/report/send`, {});
  assert.equal(r.status, 200);
  assert.equal(resizes.length, 2);
  assert.equal(fake.gets.length, getsBefore, "the originals were not read again");
  // no resizer (or past the budget): a 3 MB original is embedded, a 4 MB one is left out — the send still succeeds
  const fake2 = fakeSalesforce();
  fake2.photoBytes = BIG;
  fake2.resizeImage = null;
  const h2 = makeHandler(fake2);
  const job2 = await seedReportJob(fake2, h2);
  r = await call(h2, "POST", `/service/jobs/${job2.Id}/report/send`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(fake2.puts.filter((p) => p.key.startsWith("SUNDIAL/_cache/")).length, 0);
  assert.ok(fake2.puts.some((p) => p.contentType === "application/pdf"), "the PDF was still made (placeholders for the photos)");
});

test("POST /report/prepare warms the photo cache in rounds (2026-10-12 evening): a slow shrink leaves photos pending, the next round finishes them, the send then reads only the cache", async () => {
  const fake = fakeSalesforce();
  const BIG = new Uint8Array(4 * 1024 * 1024).fill(0xff);
  BIG[0] = 0xff; BIG[1] = 0xd8; BIG[2] = 0xff;
  fake.photoBytes = BIG;
  // every shrink "takes" 22 s: with a 21 s budget each round fits one photo
  let clock = 0;
  const realNow = Date.now;
  Date.now = () => realNow() + clock;
  try {
    fake.resizeImage = () => {
      clock += 22000;
      return { bytes: JPG_1x1, contentType: "image/jpeg", width: 1, height: 1, resized: true };
    };
    const h = makeHandler(fake);
    const job = await seedReportJob(fake, h);
    clock = 0;
    let r = await call(h, "POST", `/service/jobs/${job.Id}/report/prepare`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.total, r.body.ready, r.body.pending, r.body.done], [2, 1, 1, false]);
    clock = 0;
    r = await call(h, "POST", `/service/jobs/${job.Id}/report/prepare`, {});
    assert.deepEqual([r.body.total, r.body.ready, r.body.pending, r.body.done, r.body.shrunk], [2, 2, 0, true, 1]);
    clock = 0;
    r = await call(h, "POST", `/service/jobs/${job.Id}/report/prepare`, {});
    assert.deepEqual([r.body.ready, r.body.shrunk], [2, 0], "a third round finds everything cached");
    const getsBefore = (fake.gets || []).length;
    r = await call(h, "POST", `/service/jobs/${job.Id}/report/send`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(fake.gets.length, getsBefore, "the send read nothing but the cache");
    assert.equal(fake.emails.at(-1).attachments.length, 1);
  } finally {
    Date.now = realNow;
  }
});


// ---------------------------------------------------------------------------
// D-083 — sales tax from the Acumatica zone tables
// ---------------------------------------------------------------------------
test("D-083: a job whose city is no zone is stamped blank and says 'Tax zone needed'; issue refuses TAX_ZONE_REQUIRED until the office picks one", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Rural", Primary_Email__c: "r@example.com", City__c: "Nowhere Junction" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, estimate: { taxRate: 8.6 }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 200 }, { description: "Breaker", kind: "Material", unitPrice: 100, taxable: true }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  assert.equal(j.body.taxZone.needed, true);
  assert.ok(j.body.warnings.some((w) => /Tax zone needed/.test(w) && /NOWHERE JUNCTION/.test(w)));
  assert.ok(j.body.rejectedFields.includes("taxRate"), "a typed rate is no longer an input");
  const job = fake.store.Sundial_Service_Job__c[0];
  const est = fake.store.Sundial_Estimate__c[0];
  assert.equal(job.Tax_Zone_Code__c, undefined, "never a guess");
  assert.equal(job.Tax_Zone_Label__c, undefined);
  assert.equal(est.Tax_Rate__c, null);
  assert.equal(est.Tax_Amount__c, 0, "no zone, no tax — not the old default");

  const blocked = await call(h, "GET", `/service/jobs/${job.Id}/invoice`);
  assert.equal(blocked.body.issueBlocker.code, "TAX_ZONE_REQUIRED");
  const refused = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, "TAX_ZONE_REQUIRED");
  assert.equal(fake.store.Sundial_Service_Invoice__c.length, 0);

  // The picker: retail zones only, today's rates; ?city= says what the resolver would do.
  const zones = await call(h, "GET", "/service/tax-zones", null, { city: "Sun City" });
  assert.equal(zones.status, 200);
  assert.ok(!zones.body.zones.some((z) => z.code === "08PHOENIXC"), "contracting zones are not offered");
  assert.deepEqual(zones.body.zones.find((z) => z.code === "08MARICOPR"), { code: "08MARICOPR", label: "Maricopa County", county: "Maricopa", cityKey: null, countyOnly: true, rate: 6.3 });
  assert.deepEqual(zones.body.resolved, { matched: true, code: "08MARICOPR", label: "Maricopa County", via: "alias" });

  const bogus = await call(h, "POST", `/service/jobs/${job.Id}/tax-zone`, { zoneCode: "08PHOENIXC" });
  assert.equal(bogus.status, 400);
  assert.equal(bogus.body.code, "TAX_ZONE_UNKNOWN", "a contracting zone is not a Service zone");
  const set = await call(h, "POST", `/service/jobs/${job.Id}/tax-zone`, { zoneCode: "08phoenixr", label: "ignored" });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(job.Tax_Zone_Code__c, "08PHOENIXR");
  assert.equal(job.Tax_Zone_Label__c, "Phoenix", "the label is derived, never typed");
  assert.equal(est.Tax_Rate__c, 9.1, "the estimate is re-taxed by the job's zone");
  assert.equal(est.Tax_Jurisdiction__c, "Phoenix");
  assert.equal(est.Tax_Amount__c, 9.1);
  assert.ok(fake.activity.some((a) => a.event === "job_updated" && a.details.via === "tax-zone"));

  const inv = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  assert.equal(inv.body.invoice.Tax_Rate__c, 9.1);
  assert.equal(inv.body.invoice.Tax_Amount__c, 9.1);
  assert.equal(inv.body.invoice.Total__c, 309.1);
  const doc = await call(h, "GET", `/service/invoices/${inv.body.id}/preview`);
  assert.ok(doc.body.html.includes("Phoenix (9.1%)"), "the jurisdiction and rate print under Total tax");
});

test("D-083: a mixed estimate — a Phoenix job taxes only Retail lines; every material defaults to RETAIL; the price-book item's SOLAR default rides onto the line; taxable is read-only and derived; a bad category is refused", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Mix", Primary_Email__c: "m@example.com", City__c: "laveen" }); // the CFO's alias → Phoenix
  await fake.deps.sfCreateRecord("Sundial_Price_Book_Item__c", { Client__c: TENANT, Name: "Optimizer", Item_Code__c: "OPT-1", Version__c: 1, Is_Active__c: true, Kind__c: "Material", Material_Price__c: 1000, Taxable__c: true, Tax_Category__c: "SOLAR" });
  const item = fake.store.Sundial_Price_Book_Item__c[0];
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [
    { description: "Diagnostic", kind: "Labor", unitPrice: 300 },
    { description: "Breaker", kind: "Material", unitPrice: 200, taxable: false }, // the old checkbox is ignored: a material is RETAIL
    { priceBookItemId: item.Id },
    { description: "Disposal", kind: "Fee", unitPrice: 50 },
  ] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  assert.deepEqual(j.body.taxZone, { matched: true, zoneCode: "08PHOENIXR", label: "Phoenix", needed: false, reason: null });
  const est = fake.store.Sundial_Estimate__c[0];
  const lines = fake.store.Sundial_Service_Line__c;
  const opt = lines.find((l) => l.Price_Book_Item__c === item.Id);
  assert.equal(opt.Tax_Category__c, "SOLAR", "the item's default is snapshotted");
  assert.equal(opt.Taxable__c, false, "Taxable__c follows the category, not the item's old checkbox");
  // 1550 subtotal; only the 200 breaker is Retail: 200 × 9.1% = 18.20
  assert.equal(est.Subtotal__c, 1550);
  assert.equal(est.Tax_Amount__c, 18.2);
  assert.equal(est.Tax_Rate__c, 9.1);
  assert.equal(est.Tax_Jurisdiction__c, "Phoenix");

  const breaker = lines.find((l) => l.Description__c === "Breaker");
  assert.equal(breaker.Tax_Category__c, undefined, "a default is not stored — blank means the kind's default");
  assert.equal(breaker.Taxable__c, true, "derived: a material is RETAIL, so ticked");
  assert.equal(lines.find((l) => l.Description__c === "Diagnostic").Taxable__c, false);

  // The office marks the disposal fee Retail explicitly; clearing the choice sends it back to LABSERV.
  const fee = lines.find((l) => l.Description__c === "Disposal");
  const p1 = await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${fee.Id}`, { taxCategory: "RETAIL" });
  assert.equal(p1.status, 200, JSON.stringify(p1.body));
  assert.equal(fee.Taxable__c, true);
  assert.equal(p1.body.totals.Tax_Amount__c, 22.75, "250 × 9.1%");
  const p2 = await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${fee.Id}`, { taxCategory: null });
  assert.equal(fee.Tax_Category__c, null);
  assert.equal(fee.Taxable__c, false);
  assert.equal(p2.body.totals.Tax_Amount__c, 18.2);
  // No "untick to exempt": the taxable key is read-only. Exempting the breaker = choosing SOLAR.
  const untick = await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${breaker.Id}`, { taxable: false });
  assert.equal(untick.status, 400, "taxable alone is nothing to update");
  assert.deepEqual(untick.body.rejectedFields, ["taxable"]);
  assert.equal(breaker.Tax_Category__c, undefined);
  const exempt = await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${breaker.Id}`, { taxCategory: "SOLAR" });
  assert.equal(breaker.Taxable__c, false);
  assert.equal(exempt.body.totals.Tax_Amount__c, 0);
  await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${breaker.Id}`, { taxCategory: null });
  const bad = await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${fee.Id}`, { taxCategory: "CONTRACTING" });
  assert.equal(bad.status, 400);

  // The estimate read carries the zone; the preview prints it.
  const g = await call(h, "GET", `/service/estimates/${est.Id}`);
  assert.equal(g.body.taxZone.label, "Phoenix");
  assert.equal(g.body.totals.taxByCategory.RETAIL.base, 200);
  const pv = await call(h, "GET", `/service/estimates/${est.Id}/preview`);
  assert.ok(pv.body.html.includes("Phoenix (9.1%)"));
});

test("D-083: an estimate with no job is taxed by the customer's city; Create Job stamps the zone; a template is never taxed", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Pre", Primary_Email__c: "p@example.com", City__c: "Tempe" });
  const h = makeHandler(fake);
  const c = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Part", kind: "Material", unitPrice: 100, taxable: true }] });
  assert.equal(c.status, 201);
  const est = fake.store.Sundial_Estimate__c[0];
  assert.equal(est.Tax_Rate__c, 8.1);
  assert.equal(est.Tax_Jurisdiction__c, "Tempe");
  assert.equal(est.Tax_Amount__c, 8.1);
  const cj = await call(h, "POST", `/service/estimates/${est.Id}/create-job`, {});
  assert.equal(cj.status, 201, JSON.stringify(cj.body));
  assert.equal(fake.store.Sundial_Service_Job__c[0].Tax_Zone_Code__c, "08TEMPER");
  assert.equal(cj.body.taxZone.zoneCode, "08TEMPER");
  const t = await call(h, "POST", "/service/estimates", { isTemplate: true, lines: [{ description: "Part", kind: "Material", unitPrice: 100, taxable: true }] });
  const tpl = fake.store.Sundial_Estimate__c.find((e) => e.Id === t.body.id);
  assert.equal(tpl.Tax_Amount__c, 0);
  assert.equal(tpl.Tax_Rate__c, undefined, "a template's tax fields are never written");
});

test("D-083: no tax tables for the tenant (another tenant, a failed read) — nothing is guessed: no zone, no tax, issue refused", async () => {
  const fake = fakeSalesforce();
  fake.taxTables = null;
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", City__c: "Phoenix" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Part", kind: "Material", unitPrice: 100, taxable: true }] });
  assert.equal(j.status, 201);
  assert.equal(j.body.taxZone.reason, "NO_TABLE");
  assert.equal(fake.store.Sundial_Estimate__c[0].Tax_Amount__c, 0);
  const zones = await call(h, "GET", "/service/tax-zones");
  assert.equal(zones.body.configured, false);
  assert.equal((await call(h, "POST", `/service/jobs/${fake.store.Sundial_Service_Job__c[0].Id}/invoice`, {})).body.code, "TAX_ZONE_REQUIRED");
});

test("D-083: issue freezes each line's EFFECTIVE category (after the warranty rule) onto the line — a later Bill To change never re-taxes the issued invoice; a void restores the lines so the reissue follows the job", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Wren", Primary_Email__c: "w@example.com", City__c: "Mesa" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 200 }, { description: "Inverter part", kind: "Material", unitPrice: 100 }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c[0];
  const est = fake.store.Sundial_Estimate__c[0];
  const part = fake.store.Sundial_Service_Line__c.find((l) => l.Description__c === "Inverter part");
  const labor = fake.store.Sundial_Service_Line__c.find((l) => l.Description__c === "Labor");
  assert.equal(est.Tax_Amount__c, 8.6, "a customer-pay job: the part is RETAIL at Mesa's 8.6%");

  // The job turns out to be manufacturer warranty work before it is billed (as the job page's PATCH would leave it).
  job.Bill_To_Type__c = "Manufacturer";
  const issued = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal(inv.Tax_Amount__c, 0, "warranty work: every line WARRANTY");
  assert.equal(inv.Total__c, 300);
  assert.equal(part.Tax_Category__c, "WARRANTY", "the EFFECTIVE category is written onto the frozen line");
  assert.equal(part.Taxable__c, false);
  assert.equal(labor.Tax_Category__c, "WARRANTY");
  const issuedRow = fake.activity.find((a) => a.event === "invoice_issued");
  assert.deepEqual(issuedRow.details.frozenCategories.map((f) => [f.lineId, f.from, f.to]), [[labor.Id, null, "WARRANTY"], [part.Id, null, "WARRANTY"]]);

  // Someone corrects the Bill To afterwards: the issued invoice is NOT re-taxed, anywhere.
  job.Bill_To_Type__c = "Customer";
  const read = await call(h, "GET", `/service/estimates/${est.Id}`);
  assert.equal(read.body.totals.taxAmount, 0, "the invoiced estimate reads its frozen categories");
  assert.deepEqual(read.body.totals.lineTotals.map((l) => l.taxCategory), ["WARRANTY", "WARRANTY"]);
  const doc = await call(h, "GET", `/service/invoices/${inv.Id}/preview`);
  assert.equal(doc.body.total, 300);
  await call(h, "POST", `/service/estimates/${est.Id}/recalculate`, {});
  assert.equal(est.Tax_Amount__c, 0, "a recalculate on the invoiced estimate writes nothing");
  assert.equal(inv.Tax_Amount__c, 0);

  // The other way round: a customer-pay invoice stays taxed when the job later becomes warranty.
  const fake2 = fakeSalesforce();
  await fake2.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ott", Primary_Email__c: "o@example.com", City__c: "Mesa" });
  const h2 = makeHandler(fake2);
  await call(h2, "POST", "/service/jobs", { customer: { id: fake2.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Part", kind: "Material", unitPrice: 100 }] });
  const job2 = fake2.store.Sundial_Service_Job__c[0];
  assert.equal((await call(h2, "POST", `/service/jobs/${job2.Id}/invoice`, {})).status, 201);
  assert.equal(fake2.store.Sundial_Service_Line__c[0].Tax_Category__c, "RETAIL", "the default, now frozen explicitly");
  job2.Bill_To_Type__c = "Internal Warranty";
  const read2 = await call(h2, "GET", `/service/estimates/${fake2.store.Sundial_Estimate__c[0].Id}`);
  assert.equal(read2.body.totals.taxAmount, 8.6, "still taxed — the Bill To change does not reach an issued invoice");

  // Void the warranty invoice: the lines get back what they held, and the reissue follows the corrected Bill To.
  const v = await call(h, "POST", `/service/invoices/${inv.Id}/void`, { reason: "Billed to the wrong payer" });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.equal(v.body.categoriesRestored, 2);
  assert.deepEqual(v.body.warnings, []);
  assert.equal(part.Tax_Category__c, null, "back to blank = the kind's default");
  assert.equal(part.Taxable__c, true, "a material's default is RETAIL");
  const re = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(re.status, 201, JSON.stringify(re.body));
  assert.equal(fake.store.Sundial_Service_Invoice__c[1].Tax_Amount__c, 8.6, "customer-pay now: the part is taxed");
});

test("2026-10-16: an estimate invoiced BEFORE D-083 reads at what it was invoiced at — the blank material is not re-taxed as RETAIL on the estimate read or the invoice document", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Pre", Primary_Email__c: "p@example.com", City__c: "Mesa" });
  const h = makeHandler(fake);
  await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Panel clip", kind: "Material", unitPrice: 100 }] });
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal((await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {})).status, 201);
  const est = fake.store.Sundial_Estimate__c[0];
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  const line = fake.store.Sundial_Service_Line__c[0];
  // Rewind to how a pre-D-083 invoice sits in the org: the line untaxed with no category, no tax frozen anywhere.
  Object.assign(line, { Tax_Category__c: null, Taxable__c: false });
  Object.assign(est, { Tax_Amount__c: 0, Total__c: 100 });
  Object.assign(inv, { Tax_Amount__c: 0, Total__c: 100 });

  const read = await call(h, "GET", `/service/estimates/${est.Id}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.totals.taxAmount, 0, "the stored snapshot, not a RETAIL recomputation (8.60)");
  assert.equal(read.body.totals.total, 100);
  const doc = await call(h, "GET", `/service/invoices/${inv.Id}/preview`);
  assert.equal(doc.body.total, 100);
  await call(h, "POST", `/service/estimates/${est.Id}/recalculate`, {});
  assert.equal(est.Tax_Amount__c, 0, "an invoiced estimate is never rewritten");
});

test("2026-10-16: a Sent / Viewed / Approved estimate shows its STORED totals — read, preview, send, approve and recalculate never re-price it; a line edit recomputes and re-stores; a Draft stays live", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Shown", Primary_Email__c: "s@example.com", City__c: "Mesa" });
  const h = makeHandler(fake);
  await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Disconnect", kind: "Material", unitPrice: 100 }] });
  const est = fake.store.Sundial_Estimate__c[0];
  const line = fake.store.Sundial_Service_Line__c[0];
  // As a pre-D-083 approved estimate sits in the org: a ticked material, no typed rate, so no tax was ever stored.
  Object.assign(line, { Tax_Category__c: null, Taxable__c: true });
  Object.assign(est, { Status__c: "Approved", Subtotal__c: 100, Material_Subtotal__c: 100, Tax_Amount__c: 0, Total__c: 100, Tax_Rate__c: null, Tax_Jurisdiction__c: null });

  const read = await call(h, "GET", `/service/estimates/${est.Id}`);
  assert.equal(read.body.totals.taxAmount, 0, "stored, not Mesa's 8.6% RETAIL");
  assert.equal(read.body.totals.total, 100);
  assert.equal((await call(h, "POST", `/service/estimates/${est.Id}/recalculate`, {})).body.totals.Total__c, 100);
  assert.equal(est.Total__c, 100, "recalculate does not re-price a shown estimate");
  assert.equal((await call(h, "POST", `/service/estimates/${est.Id}/send`, {})).status, 200);
  assert.equal(est.Status__c, "Sent");
  assert.equal(est.Tax_Amount__c, 0, "a re-send keeps what the customer was shown");
  assert.equal(est.Tax_Rate__c, null, "…and its printed rate");
  est.Status__c = "Viewed";
  assert.equal((await call(h, "GET", `/service/estimates/${est.Id}`)).body.totals.total, 100);
  const a = await call(h, "POST", `/service/estimates/${est.Id}/approve`, { method: "Verbal" });
  assert.equal(a.status, 200);
  assert.equal(a.body.approvedAmount, 100, "approved at the shown total");
  assert.equal(est.Total__c, 100);

  // The office edits a line: now it recomputes with the zone, and stores it.
  const e = await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${line.Id}`, { quantity: 2 });
  assert.equal(e.status, 200, JSON.stringify(e.body));
  assert.equal(est.Tax_Amount__c, 17.2);
  assert.equal(est.Total__c, 217.2);
  assert.equal((await call(h, "GET", `/service/estimates/${est.Id}`)).body.totals.total, 217.2, "and the read follows the new stored totals");

  // A Draft computes live, whatever is stored.
  Object.assign(est, { Status__c: "Draft", Tax_Amount__c: 0, Total__c: 200 });
  assert.equal((await call(h, "GET", `/service/estimates/${est.Id}`)).body.totals.taxAmount, 17.2);
});

// ---------------------------------------------------------------------------
// 2026-10-16 (Harmon's October batch): cost is Admin / Executive (lib/cost-gate.js), the
// estimate has its own Bill To (D-081 amendment 2), the send box (D-072 amendment 12), the
// Lead Source on a new service customer.
// ---------------------------------------------------------------------------
const MANAGER = { user: { id: "USR000000000000004", firstName: "Mo", lastName: "Manager" }, access: { level: "Manager", scope: "tenant", userId: "USR000000000000004", tenantId: TENANT } };

test("2026-10-16 cost: a Manager's BLANK cost key is not sent (200, cost unchanged), a value is 403 COSTING_FORBIDDEN; an Admin sets it; the estimate read hides line cost from a Manager, sell prices stay", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Cy", Primary_Email__c: "cy@example.com", City__c: "Mesa" });
  await fake.deps.sfCreateRecord("Sundial_Price_Book_Item__c", { Client__c: TENANT, Name: "Disconnect", Item_Code__c: "MAT-DISC", Version__c: 1, Is_Active__c: true, Kind__c: "Material", Material_Price__c: 120, Material_Cost__c: 60, Labor_Cost__c: 5 });
  const item = fake.store.Sundial_Price_Book_Item__c[0];
  const admin = makeHandler(fake);
  const manager = makeHandler(fake, MANAGER);

  // Today's portal sends both cost fields on every save, blank when it never saw them.
  let r = await call(manager, "PATCH", `/service/price-book-items/${item.Id}`, { name: "Disconnect 60A", laborCost: "", materialCost: null });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(item.Name, "Disconnect 60A");
  assert.equal(item.Labor_Cost__c, 5, "the stored cost is untouched");
  assert.equal(item.Material_Cost__c, 60);
  assert.ok(!fake.calls.updates.some((u) => "Labor_Cost__c" in u.fields || "Material_Cost__c" in u.fields), "no cost field was written");
  // A value from a Manager is refused out loud, never silently ignored.
  r = await call(manager, "PATCH", `/service/price-book-items/${item.Id}`, { laborCost: 12 });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "COSTING_FORBIDDEN");
  assert.deepEqual(r.body.fields, ["laborCost"]);
  assert.equal(item.Labor_Cost__c, 5);
  r = await call(manager, "POST", "/service/price-book-items", { name: "Fuse", itemCode: "MAT-FUSE", kind: "Material", materialPrice: 9, materialCost: 3 });
  assert.equal(r.status, 403);
  r = await call(manager, "POST", "/service/price-book-items", { name: "Fuse", itemCode: "MAT-FUSE", kind: "Material", materialPrice: 9, materialCost: "", laborCost: null });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(fake.store.Sundial_Price_Book_Item__c.find((i) => i.Id === r.body.id).Material_Cost__c, undefined);
  // An Admin sets cost.
  r = await call(admin, "PATCH", `/service/price-book-items/${item.Id}`, { laborCost: 12 });
  assert.equal(r.status, 200);
  assert.equal(item.Labor_Cost__c, 12);
  // A Manager's new version with blank cost keys carries the old version's cost forward.
  r = await call(manager, "POST", `/service/price-book-items/${item.Id}/new-version`, { materialPrice: 130, laborCost: "", materialCost: "" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const v2 = fake.store.Sundial_Price_Book_Item__c.find((i) => i.Id === r.body.id);
  assert.equal(v2.Material_Price__c, 130);
  assert.equal(v2.Material_Cost__c, 60);
  assert.equal(v2.Labor_Cost__c, 12);

  // The estimate read: line cost for an Admin, none for a Manager; the sell price for both.
  const e = await call(admin, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ priceBookItemId: v2.Id, quantity: 1 }] });
  assert.equal(e.status, 201);
  const asAdmin = await call(admin, "GET", `/service/estimates/${e.body.id}`);
  assert.equal(asAdmin.body.lines[0].Unit_Material_Cost__c, 60);
  const asManager = await call(manager, "GET", `/service/estimates/${e.body.id}`);
  assert.equal(asManager.status, 200);
  assert.ok(!("Unit_Material_Cost__c" in asManager.body.lines[0]));
  assert.ok(!("Unit_Labor_Cost__c" in asManager.body.lines[0]));
  assert.equal(asManager.body.lines[0].Unit_Price__c, 130);
  assert.equal(fake.store.Sundial_Service_Line__c[0].Unit_Material_Cost__c, 60, "the line still snapshots the item's cost on add");
});

test("D-081 amendment 2: the estimate's Bill To — required payer, derived name, read + send defaults, the document's block; Create Job inherits it, quick-create shares it, then they are independent", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Mark Haughn", First_Name__c: "Mark", Last_Name__c: "Haughn", Primary_Email__c: "mark@example.com", Primary_Phone__c: "623-555-0142", Street__c: "25825 N 134th Drive", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "ZZ Bill-To Co", Is_Company__c: true, Company_Name__c: "ZZ Bill-To Co", First_Name__c: "Dana", Last_Name__c: "Ruiz", Primary_Email__c: "ap@billto.example.com", Primary_Phone__c: "(602) 555-0100", Street__c: "Po Box 53940", City__c: "Phoenix", State__c: "AZ", Postal_Code__c: "85072" });
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: "a1Q000000OTHERTEN", Name: "Elsewhere", Is_Company__c: true, Company_Name__c: "Elsewhere" });
  const [home, co, foreign] = fake.store.Sundial_Customer__c;
  const h = makeHandler(fake);

  // A partner type with no paying customer: refused before anything is created.
  let r = await call(h, "POST", "/service/estimates", { customer: { id: home.Id }, estimate: { billToType: "Leasing Partner" } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "BILL_TO_CUSTOMER_REQUIRED");
  assert.equal(fake.store.Sundial_Estimate__c.length, 0);
  r = await call(h, "POST", "/service/estimates", { customer: { id: home.Id }, estimate: { billToType: "Leasing Partner", billToCustomerId: foreign.Id } });
  assert.equal(r.status, 400, "another tenant's customer is not found");
  // The payer named: the name is DERIVED; a typed billToName is ignored.
  r = await call(h, "POST", "/service/estimates", { customer: { id: home.Id }, estimate: { billToType: "Leasing Partner", billToCustomerId: co.Id, billToName: "Somebody Else" }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const est = fake.store.Sundial_Estimate__c.find((x) => x.Id === r.body.id);
  assert.equal(est.Bill_To_Type__c, "Leasing Partner");
  assert.equal(est.Bill_To_Customer__c, co.Id);
  assert.equal(est.Bill_To_Name__c, "ZZ Bill-To Co");

  // The read: who pays, and the send box's prefill — the payer's address, said to be theirs.
  const g = await call(h, "GET", `/service/estimates/${est.Id}`);
  assert.deepEqual(g.body.billTo, { type: "Leasing Partner", customerId: co.Id, name: "ZZ Bill-To Co" });
  assert.deepEqual(g.body.sendDefaults, { email: "ap@billto.example.com", phone: "+16025550100", source: "billTo", name: "ZZ Bill-To Co" });
  // The document: the payer top-left with Attn and its address, the homeowner under Service address.
  const p = await call(h, "GET", `/service/estimates/${est.Id}/preview`);
  assert.ok(p.body.html.includes("Attn: Dana Ruiz"));
  assert.ok(p.body.html.includes("Po Box 53940"));
  assert.ok(p.body.html.includes("Service address"));
  // Send with an empty box goes to the payer.
  const s = await call(h, "POST", `/service/estimates/${est.Id}/send`, {});
  assert.equal(s.status, 200);
  assert.equal(s.body.recipient, "ap@billto.example.com");
  assert.equal(fake.emails.at(-1).to, "ap@billto.example.com");

  // PATCH: billToName is rejected (derived); a partner type with the payer cleared is refused.
  r = await call(h, "PATCH", `/service/estimates/${est.Id}`, { billToName: "X", scopeSummary: "Panel swap" });
  assert.equal(r.status, 200);
  assert.ok(r.body.rejectedFields.includes("billToName"));
  assert.equal(est.Bill_To_Name__c, "ZZ Bill-To Co");
  r = await call(h, "PATCH", `/service/estimates/${est.Id}`, { billToCustomerId: null });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "BILL_TO_CUSTOMER_REQUIRED");

  // Create Job copies the estimate's Bill To onto the job (unless the request names one).
  const cj = await call(h, "POST", `/service/estimates/${est.Id}/create-job`, {});
  assert.equal(cj.status, 201, JSON.stringify(cj.body));
  const job = fake.store.Sundial_Service_Job__c.find((j) => j.Id === cj.body.jobId);
  assert.equal(job.Bill_To_Type__c, "Leasing Partner");
  assert.equal(job.Bill_To_Customer__c, co.Id);
  assert.equal(job.Bill_To_Name__c, "ZZ Bill-To Co");
  // After creation they are independent: the estimate going back to the homeowner leaves the job alone.
  r = await call(h, "PATCH", `/service/estimates/${est.Id}`, { billToType: "Customer" });
  assert.equal(r.status, 200);
  assert.equal(est.Bill_To_Customer__c, null);
  assert.equal(est.Bill_To_Name__c, null);
  assert.equal(job.Bill_To_Customer__c, co.Id);
  // The invoice card reads the job's payer (what the invoice will snapshot).
  const inv = await call(h, "GET", `/service/jobs/${job.Id}/invoice`);
  assert.deepEqual(inv.body.sendDefaults, { email: "ap@billto.example.com", phone: "+16025550100", source: "billTo", name: "ZZ Bill-To Co" });

  // Quick-create: the estimate and the job are born with the same payer.
  const q = await call(h, "POST", "/service/jobs", { customer: { id: home.Id }, job: { billToType: "Manufacturer", billToCustomerId: co.Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  assert.equal(q.status, 201, JSON.stringify(q.body));
  const qe = fake.store.Sundial_Estimate__c.find((x) => x.Id === q.body.estimateId);
  assert.equal(qe.Bill_To_Type__c, "Manufacturer");
  assert.equal(qe.Bill_To_Customer__c, co.Id);
  assert.equal(qe.Bill_To_Name__c, "ZZ Bill-To Co");
  // A homeowner estimate reads type Customer and the customer's own address.
  const plain = await call(h, "POST", "/service/estimates", { customer: { id: home.Id } });
  const pg = await call(h, "GET", `/service/estimates/${plain.body.id}`);
  assert.deepEqual(pg.body.billTo, { type: "Customer", customerId: null, name: null });
  assert.deepEqual(pg.body.sendDefaults, { email: "mark@example.com", phone: "+16235550142", source: "customer", name: "Mark Haughn" });
});

test("D-072 amendment 12: invoice send — the box, else the frozen payer, else the customer; Email / SMS / Both; the partner-email detail is gone", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy", Primary_Email__c: "ivy@example.com", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "ZZ Bill-To Co", Is_Company__c: true, Company_Name__c: "ZZ Bill-To Co", Primary_Email__c: "ap@billto.example.com", Primary_Phone__c: "602-555-0100" });
  const [ivy, co] = fake.store.Sundial_Customer__c;
  const texts = [];
  fake.sms = { sendText: async (args) => (texts.push(args), { ok: true, code: null, error: null, to: args.to, message: { id: "m1" } }) };
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: ivy.Id }, job: { billToType: "Leasing Partner", billToCustomerId: co.Id }, lines: [{ description: "Labor", kind: "Labor", unitPrice: 275 }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const iss = await call(h, "POST", `/service/jobs/${j.body.jobId}/invoice`, {});
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  const read = await call(h, "GET", `/service/invoices/${inv.Id}`);
  assert.deepEqual(read.body.sendDefaults, { email: "ap@billto.example.com", phone: "+16025550100", source: "billTo", name: "ZZ Bill-To Co" });

  // An empty box sends to the payer — no "enter the partner's email" any more.
  let s = await call(h, "POST", `/service/invoices/${inv.Id}/send`, {});
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.delivery, "email");
  assert.equal(s.body.recipient, "ap@billto.example.com");
  assert.equal(inv.Status__c, "Sent");
  // Both: the email to the typed address, the text to the payer's phone, into the job's conversation.
  s = await call(h, "POST", `/service/invoices/${inv.Id}/send`, { via: "Both", to: "billing@billto.example.com" });
  assert.equal(s.body.delivery, "both");
  assert.deepEqual(s.body.recipients, { email: "billing@billto.example.com", phone: "+16025550100" });
  assert.equal(texts.at(-1).job.Id, j.body.jobId);
  assert.ok(texts.at(-1).body.includes(inv.Name));
  assert.ok(texts.at(-1).body.includes("PDF comes by email"), "a partner has no pay page");
  const sentRow = fake.activity.filter((a) => a.event === "invoice_sent").at(-1);
  assert.equal(sentRow.details.via, "Both");
  // SMS to nobody: refused before anything is rendered.
  co.Primary_Phone__c = null;
  const puts = fake.puts.length;
  s = await call(h, "POST", `/service/invoices/${inv.Id}/send`, { via: "SMS" });
  assert.equal(s.status, 400);
  assert.equal(s.body.code, "RECIPIENT_REQUIRED");
  assert.deepEqual(s.body.missing, ["phone"]);
  assert.equal(fake.puts.length, puts, "no PDF was rendered for a refused send");
});

test("2026-10-16 Lead Source on a new service customer: matched case-insensitively, written in the org's spelling; an unknown value is 400 LEAD_SOURCE_INVALID and nothing is created", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  let r = await call(h, "POST", "/service/customers", { customer: { new: { firstName: "Lu", lastName: "Source", email: "lu@example.com", leadSource: "Billboard" } } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "LEAD_SOURCE_INVALID");
  assert.ok(!/Referral|Harmon Direct/.test(r.body.message), "the list is not echoed");
  assert.equal(fake.store.Sundial_Customer__c.length, 0);
  r = await call(h, "POST", "/service/customers", { customer: { new: { firstName: "Lu", lastName: "Source", email: "lu@example.com", leadSource: "  harmon DIRECT " } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(fake.store.Sundial_Customer__c[0].Lead_Source__c, "Harmon Direct");
  // The same on New Job's new-customer branch.
  r = await call(h, "POST", "/service/jobs", { customer: { new: { firstName: "Jo", lastName: "Bee", phone: "602-555-0177", leadSource: "referral" } }, lines: [] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(fake.store.Sundial_Customer__c.find((c) => c.First_Name__c === "Jo").Lead_Source__c, "Referral");
  r = await call(h, "POST", "/service/jobs", { customer: { new: { firstName: "No", lastName: "Way", phone: "602-555-0178", leadSource: "Carrier pigeon" } } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "LEAD_SOURCE_INVALID");
  assert.equal(fake.store.Sundial_Service_Job__c.length, 1);
});

test("2026-10-16 markup is a margin number: a Manager never sees it (record, totals, totals.fields, add-line / patch responses) and cannot set it — blank is ignored, a value is 403; an Admin sees and sets it; the markup is still applied", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Cy", Primary_Email__c: "cy@example.com", City__c: "Mesa" });
  const admin = makeHandler(fake);
  const manager = makeHandler(fake, MANAGER);
  const hasMarkup = (o) => JSON.stringify(o).match(/markup/i) !== null;

  const c = await call(admin, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, estimate: { markupType: "Percent", markupValue: 10 }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 200 }] });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const est = fake.store.Sundial_Estimate__c[0];
  assert.equal(est.Markup_Value__c, 10);

  // The Admin read carries the markup; the Manager's carries none of it, anywhere — same money.
  const a = await call(admin, "GET", `/service/estimates/${est.Id}`);
  assert.equal(a.body.estimate.Markup_Type__c, "Percent");
  assert.equal(a.body.estimate.Markup_Value__c, 10);
  assert.equal(a.body.totals.markupAmount, 20);
  const m = await call(manager, "GET", `/service/estimates/${est.Id}`);
  assert.equal(m.status, 200);
  assert.ok(!hasMarkup(m.body), "no markup key anywhere in the Manager's read");
  assert.equal(m.body.totals.total, a.body.totals.total, "the markup is still applied");
  assert.equal(m.body.totals.subtotal, a.body.totals.subtotal);
  assert.equal(m.body.lines[0].Unit_Price__c, 200);
  // Add-line and recalculate responses (totals.fields) too.
  const l = await call(manager, "POST", `/service/estimates/${est.Id}/lines`, { description: "Fuse", kind: "Material", unitPrice: 10 });
  assert.equal(l.status, 201);
  assert.ok(!hasMarkup(l.body));
  assert.ok(l.body.totals.Total__c > 0);
  assert.ok(!hasMarkup((await call(manager, "POST", `/service/estimates/${est.Id}/recalculate`)).body));

  // Writes: a value is refused, blank is not sent.
  let r = await call(manager, "PATCH", `/service/estimates/${est.Id}`, { markupValue: 10 });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "COSTING_FORBIDDEN");
  assert.deepEqual(r.body.fields, ["markupValue"]);
  r = await call(manager, "PATCH", `/service/estimates/${est.Id}`, { markupType: "Fixed", markupValue: 0 });
  assert.equal(r.status, 403, "0 is a value, not blank");
  r = await call(manager, "PATCH", `/service/estimates/${est.Id}`, { markupValue: "" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.unchanged, true);
  r = await call(manager, "PATCH", `/service/estimates/${est.Id}`, { markupType: null, markupValue: "", scopeSummary: "Swap the breaker" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(est.Scope_Summary__c, "Swap the breaker");
  assert.equal(est.Markup_Type__c, "Percent", "the stored markup is untouched");
  assert.equal(est.Markup_Value__c, 10);
  assert.ok(!hasMarkup(r.body));
  // A Manager's New Estimate with a markup value is refused before anything is created.
  const before = fake.store.Sundial_Estimate__c.length;
  r = await call(manager, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, estimate: { markupValue: 5 } });
  assert.equal(r.status, 403);
  assert.equal(fake.store.Sundial_Estimate__c.length, before);

  // An Admin sets it.
  r = await call(admin, "PATCH", `/service/estimates/${est.Id}`, { markupValue: 15 });
  assert.equal(r.status, 200);
  assert.equal(est.Markup_Value__c, 15);
  assert.ok(hasMarkup(r.body), "an Admin's response keeps Markup_Amount__c");
});

test("D-072 am. 24: send stores the fingerprint and the customer's page matches it; an edit drops the PDF link and refuses the old approval; a markup shows on no document, the first invoice PDF included", async () => {
  const { createHandler: createPublicHandler } = await import("../sundial-service-public/index.js");
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Pat Example", Primary_Email__c: "pat@example.com", City__c: "Mesa" });
  const { renderEstimatePdf } = await import("../../lib/estimate-pdf.js");
  const painted = [];
  fake.deps.renderPdf = async (m) => (painted.push(m), renderEstimatePdf(m));
  const h = makeHandler(fake);
  const created = await call(h, "POST", "/service/jobs", {
    customer: { id: fake.store.Sundial_Customer__c[0].Id },
    estimate: { discountScope: "Both", discountType: "Percent", discountValue: 10, markupType: "Percent", markupValue: 10 },
    lines: [{ description: "Rewire the array", kind: "Labor", unitPrice: 200 }, { description: "Rail clamp", kind: "Material", quantity: 3, unitPrice: 40 }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const est = fake.store.Sundial_Estimate__c[0];
  const job = fake.store.Sundial_Service_Job__c[0];
  assert.equal(est.Total__c, 327.02, "the stored total is what it always was");

  const TOKEN = "madeuptokenmadeuptoken01";
  const page = createPublicHandler({ ...fake.deps, getSecret: async () => ({}), now: () => new Date("2026-09-10T12:00:00Z"), loadTaxTables: async () => TEST_TAX_TABLES, notifier: { toOffice: async () => ({}) } });
  const open = async () => (await call(page, "GET", `/public/estimates/${TOKEN}`)).body;
  const sendIt = async () => {
    const r = await call(h, "POST", `/service/estimates/${est.Id}/send`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    est.Public_Token__c = TOKEN;
    return JSON.parse(est.Version_Log__c).at(-1);
  };
  const clean = (text, where) => {
    for (const hidden of ["$200.00", "$120.00", "$40.00", "$320.00", "$28.80"]) assert.ok(!text.includes(hidden), `${where} shows ${hidden}`);
    assert.ok(!/markup/i.test(text), where);
    for (const shown of ["$218.00", "$130.80", "$348.80", "$327.02"]) assert.ok(text.includes(shown), `${where} prints ${shown}`);
  };

  const entry = await sendIt();
  let p = await open();
  assert.equal(entry.fingerprint, p.seen, "the PDF and the page say the same");
  assert.equal(painted.at(-1).fingerprint, p.seen);
  assert.ok(p.pdfUrl?.endsWith("estimate-v1.pdf"));
  clean(p.html, "the customer's page");
  assert.ok(!/markup/i.test(JSON.stringify(p)), "nothing about it in the whole answer");
  clean((await call(h, "GET", `/service/estimates/${est.Id}/preview`)).body.html, "the office preview");

  // The office edits; the open page is refused, and the old PDF is no longer linked.
  const line = fake.store.Sundial_Service_Line__c[0];
  assert.equal((await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${line.Id}`, { description: "Rewire the whole array" })).status, 200);
  assert.equal((await call(page, "POST", `/public/estimates/${TOKEN}/accept`, { name: "Pat", seen: p.seen })).body.code, "ESTIMATE_CHANGED");
  p = await open();
  assert.equal(p.pdfUrl, null);
  assert.equal((await sendIt()).fingerprint, p.seen, "re-sent as it now stands");
  p = await open();
  assert.ok(p.pdfUrl?.endsWith("estimate-v2.pdf"));
  const ok = await call(page, "POST", `/public/estimates/${TOKEN}/accept`, { name: "Pat", seen: p.seen });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(est.Approved_Amount__c, 327.02);

  // Invoice: the stored markup is blank until the issue writes it, and the first PDF is already right.
  est.Markup_Amount__c = null;
  const issued = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  assert.deepEqual(painted.at(-1).rows.map((r) => [r.unit, r.amount]), [["$218.00", "$218.00"], ["$43.60", "$130.80"]]);
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.deepEqual([inv.Subtotal__c, inv.Total__c], [320, 327.02], "the invoice's stored amounts are unchanged");
  clean((await call(h, "GET", `/service/invoices/${inv.Id}/preview`)).body.html, "the invoice");
  await call(h, "PUT", `/service/jobs/${job.Id}/report`, { sections: [{ caption: "Done." }], receipt: true });
  clean((await call(h, "GET", `/service/jobs/${job.Id}/report/preview`)).body.html, "the job report");
  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { cover: { scope: "Done." }, sections: [], receipt: true });
  clean((await call(h, "GET", `/service/jobs/${job.Id}/photo-report/preview`)).body.html, "the photo report");
});

test("a send whose PDF cannot be stored still records what was sent", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Pat Example", Primary_Email__c: "pat@example.com" });
  const h = makeHandler(fake);
  const c = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  fake.putFails = true;
  assert.equal((await call(h, "POST", `/service/estimates/${c.body.id}/send`, {})).status, 200);
  const entry = JSON.parse(fake.store.Sundial_Estimate__c[0].Version_Log__c)[0];
  assert.equal(entry.pdfKey, null);
  assert.match(entry.fingerprint, /^e1:/);
});

test("GET /service/estimates/{id}/pdf (2026-10-22): the PDF as it stands — DRAFT watermark, base64 JSON, no version / file / status change; PREVIEW once sent; 403 without the action", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Pd", Primary_Email__c: "pd@example.com" });
  // The real painter, with the model it is handed kept for the watermark check (PDF text is encoded).
  const { renderEstimatePdf } = await import("../../lib/estimate-pdf.js");
  const painted = [];
  fake.deps.renderPdf = async (m) => (painted.push(m), renderEstimatePdf(m));
  const h = makeHandler(fake);
  const c = await call(h, "POST", "/service/estimates", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Truck roll", kind: "Labor", unitPrice: 275 }] });
  const est = fake.store.Sundial_Estimate__c[0];
  const versionBefore = est.Version__c;
  const putsBefore = fake.puts.length;
  const updatesBefore = fake.calls.updates.filter((u) => u.obj === "Sundial_Estimate__c").length;
  const r = await call(h, "GET", `/service/estimates/${c.body.id}/pdf`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.contentType, "application/pdf");
  assert.equal(r.body.watermark, "DRAFT");
  assert.equal(r.body.fileName, `${String(est.Name || "estimate").replace(/[^A-Za-z0-9._-]+/g, "-")}-draft.pdf`);
  const bytes = Buffer.from(r.body.base64, "base64");
  assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.equal(painted.at(-1).watermark, "DRAFT", "the painter draws the DRAFT watermark");
  assert.equal(est.Version__c, versionBefore, "version unchanged");
  assert.equal(est.Status__c, "Draft", "status unchanged");
  assert.equal(fake.puts.length, putsBefore, "nothing stored");
  assert.equal(fake.calls.updates.filter((u) => u.obj === "Sundial_Estimate__c").length, updatesBefore, "no estimate write");
  est.Status__c = "Sent";
  assert.equal((await call(h, "GET", `/service/estimates/${c.body.id}/pdf`)).body.watermark, "PREVIEW");
  const tech = makeHandler(fake, { access: { level: "Technician", scope: "tech", userId: USER, tenantId: TENANT } });
  assert.equal((await call(tech, "GET", `/service/estimates/${c.body.id}/pdf`)).status, 403);
  assert.equal((await call(h, "GET", "/service/estimates/000000000000000000/pdf")).status, 404);
});

test("POST /service/estimates/{id}/lines/reorder (2026-10-22): every line once → Sort_Order__c 1..n, money untouched; the read, the PDF model and the issued invoice follow the order; bad lists 400; invoiced 409", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ro", Primary_Email__c: "ro@example.com", Street__c: "5 Fir", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Alpha", kind: "Labor", unitPrice: 100 }, { description: "Bravo", kind: "Labor", unitPrice: 200 }, { description: "Charlie", kind: "Fee", unitPrice: 50 }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const est = fake.store.Sundial_Estimate__c[0];
  const job = fake.store.Sundial_Service_Job__c[0];
  const read = async () => (await call(h, "GET", `/service/estimates/${est.Id}`)).body.lines.map((l) => l.Description__c);
  assert.deepEqual(await read(), ["Alpha", "Bravo", "Charlie"]);
  const ids = Object.fromEntries(fake.store.Sundial_Service_Line__c.map((l) => [l.Description__c, l.Id]));
  const totalBefore = est.Total__c;

  // Bad lists: a missing line, a duplicate, a stranger.
  for (const lineIds of [[ids.Alpha, ids.Bravo], [ids.Alpha, ids.Alpha, ids.Bravo], [ids.Alpha, ids.Bravo, "a1X000000000000AAA"], null]) {
    const bad = await call(h, "POST", `/service/estimates/${est.Id}/lines/reorder`, { lineIds });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "REORDER_INVALID");
  }

  const r = await call(h, "POST", `/service/estimates/${est.Id}/lines/reorder`, { lineIds: [ids.Charlie, ids.Alpha, ids.Bravo] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(await read(), ["Charlie", "Alpha", "Bravo"]);
  assert.deepEqual(["Charlie", "Alpha", "Bravo"].map((n) => fake.store.Sundial_Service_Line__c.find((l) => l.Id === ids[n]).Sort_Order__c), [1, 2, 3]);
  assert.equal(est.Total__c, totalBefore, "money is order-independent");
  const act = fake.activity.find((a) => a.event === "estimate_updated" && a.details?.reordered === true);
  assert.ok(act, "activity estimate_updated with reordered: true");

  // The document model the PDF and the hosted page are painted from.
  const { buildEstimateModel } = await import("../../lib/estimate-document.js");
  const lines = (await fake.deps.sfQuery(`SELECT Id FROM Sundial_Service_Line__c WHERE Estimate__c = '${est.Id}' ORDER BY Sort_Order__c NULLS LAST, CreatedDate`));
  const model = buildEstimateModel({ estimate: est, lines, totals: { total: 0, rows: [] }, brand: {}, options: { mode: "pdf" } });
  assert.deepEqual(model.rows.map((row) => JSON.stringify(row)).map((s) => ["Charlie", "Alpha", "Bravo"].find((n) => s.includes(n))), ["Charlie", "Alpha", "Bravo"]);

  // Issue: the invoice is the estimate's lines in that order — the version log too.
  job.Tax_Zone_Code__c = job.Tax_Zone_Code__c || "MESA";
  const iss = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  const preview = await call(h, "GET", `/service/invoices/${inv.Id}/preview`);
  const html = preview.body.html;
  assert.ok(html.indexOf("Charlie") < html.indexOf("Alpha") && html.indexOf("Alpha") < html.indexOf("Bravo"), "invoice rows in the reordered order");

  // Every line reader asks Salesforce for the same order.
  const lineReads = fake.calls.queries.filter((q) => /FROM Sundial_Service_Line__c WHERE Estimate__c/.test(q) && /ORDER BY/.test(q));
  assert.ok(lineReads.length > 0 && lineReads.every((q) => /ORDER BY Sort_Order__c NULLS LAST, CreatedDate/.test(q)), lineReads.find((q) => !/Sort_Order__c NULLS LAST/.test(q)));

  // Locked once invoiced.
  const locked = await call(h, "POST", `/service/estimates/${est.Id}/lines/reorder`, { lineIds: [ids.Alpha, ids.Bravo, ids.Charlie] });
  assert.equal(locked.status, 409);
});

test("the customer feed's system lines (D-084) + the follow-up flag from the popups: create-with-intake → one intake comment; an existing customer's changed answers → one; unchanged → none; assignment → its own line; a follow-up date ticks Follow_Up_Needed__c", async () => {
  const fake = fakeSalesforce();
  fake.store.Sundial_User__c.push({ Id: "a0U000000000001AAA", Client__c: TENANT, First_Name__c: "Paige", Last_Name__c: "Ng", Active__c: true });
  const h = makeHandler(fake, { authUserId: "uuid-paige-king" });
  const r = await call(h, "POST", "/service/customers", {
    customer: { new: { firstName: "Nora", lastName: "Quinn", phone: "602-555-0177" } },
    intake: { systemOwnership: "Own", inverterManufacturer: "Enphase" },
    request: { assignedTo: "a0U000000000001AAA", nextFollowUp: "2026-09-25" },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const custId = r.body.customerId;
  const cust = fake.store.Sundial_Customer__c.find((c) => c.Id === custId);
  assert.equal(cust.Follow_Up_Needed__c, true, "a follow-up date ticks the flag");
  const intake = fake.comments.filter((c) => c.body.startsWith("Intake updated"));
  assert.equal(intake.length, 1);
  assert.match(intake[0].body, /^Intake updated by Paige King on .* \(Arizona\): Do you own or lease the system\? — Own; What brand is your solar inverter\? — Enphase$/);
  assert.equal(intake[0].record_object, "customer");
  assert.equal(intake[0].record_id, custId);
  assert.equal(intake[0].kind, "system");
  assert.equal(intake[0].author_id, "uuid-paige-king");
  const assigned = fake.comments.filter((c) => c.body.startsWith("Assigned to"));
  assert.equal(assigned.length, 1);
  assert.match(assigned[0].body, /^Assigned to Paige Ng by Paige King on /);

  // The same customer picked in New Estimate: a changed answer → one line; the same answers → none.
  const n0 = fake.comments.length;
  const e1 = await call(h, "POST", "/service/estimates", { customer: { id: custId }, intake: { systemOwnership: "Lease", inverterManufacturer: "Enphase" } });
  assert.equal(e1.status, 201, JSON.stringify(e1.body));
  assert.equal(fake.comments.length, n0 + 1);
  assert.match(fake.comments.at(-1).body, /: Do you own or lease the system\? — Lease$/);
  const e2 = await call(h, "POST", "/service/estimates", { customer: { id: custId }, intake: { systemOwnership: "Lease" } });
  assert.equal(e2.status, 201);
  assert.equal(fake.comments.length, n0 + 1, "unchanged answers say nothing");
});

// ---------------------------------------------------------------------------
// The photo report (D-072 amendment 17, 2026-11-05) — photo-report.js
// ---------------------------------------------------------------------------
/** A job with a visit and N photos (+ a HEIC and a PDF in the folder), for the photo report. */
async function seedPhotoJob(fake, h, { photos = 4 } = {}) {
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Ivy Customer", First_Name__c: "Ivy", Last_Name__c: "Customer", Primary_Email__c: "ivy@example.com", Primary_Phone__c: "602-555-0101", Street__c: "5 Fir Ln", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const j = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c.at(-1).Id }, lines: [{ description: "Diagnostic", kind: "Labor", unitPrice: 275 }] });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c.at(-1);
  job.Customer_Summary__c = "Replaced the failed inverter.";
  job.Address_at_Creation__c = "5 Fir Ln, Mesa, AZ 85201";
  if (!fake.store.Sundial_User__c.some((u) => u.Id === USER)) fake.store.Sundial_User__c.push({ Id: USER, Client__c: TENANT, First_Name__c: "Paige", Last_Name__c: "King" });
  await fake.deps.sfCreateRecord("Sundial_Service_Call__c", { Client__c: TENANT, Sundial_Service_Job__c: job.Id, Name: "SC-00001", Status__c: "Complete", Scheduled_Start__c: "2026-09-08T16:00:00Z", Tech__c: USER });
  const callId = fake.store.Sundial_Service_Call__c.at(-1).Id;
  fake.files = [
    ...Array.from({ length: photos }, (_, i) => ({ key: `SUNDIAL/${job.Id}/photos/${callId}/p${i + 1}.jpg`, fileName: `photos/${callId}/p${i + 1}.jpg`, publicUrl: `https://s3/p${i + 1}.jpg`, size: 1000, lastModified: `2026-09-08T17:${String(i % 60).padStart(2, "0")}:00Z` })),
    { key: `SUNDIAL/${job.Id}/photos/office.heic`, fileName: "photos/office.heic", publicUrl: "https://s3/office.heic", size: 1000, lastModified: "2026-09-09T09:00:00Z" },
    { key: `SUNDIAL/${job.Id}/estimate-v1.pdf`, fileName: "estimate-v1.pdf", publicUrl: "https://s3/e.pdf", size: 100, lastModified: "2026-09-07T09:00:00Z" },
  ];
  return { job, callId, keys: fake.files.filter((f) => f.key.endsWith(".jpg")).map((f) => f.key) };
}
const workerContext = { getRemainingTimeInMillis: () => 300000 };
/** The email's HTML as a person reads it: tags gone. */
const visibleText = (html) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&");

test("photo report: read (photos grouped by call, send defaults), save / re-save, preview, start over keeps the link; the old job report is untouched", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const { job, keys, callId } = await seedPhotoJob(fake, h);

  // 1. Nothing saved yet: report null, the photos grouped by call, the summary to offer, who it would go to.
  let r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.report, null);
  assert.equal(r.body.summary, "Replaced the failed inverter.");
  assert.equal(r.body.title, "Photo report for 5 Fir Ln, Mesa, AZ 85201");
  assert.deepEqual(r.body.photos.map((g) => [g.label, g.callId, g.photos.length]), [["Office", null, 1], ["Paige King · Sep 8", callId, 4]]);
  const p1 = r.body.photos[1].photos.find((p) => p.key === keys[0]);
  assert.deepEqual(Object.keys(p1).sort(), ["callId", "embeddable", "fileName", "key", "largeUrl", "lastModified", "publicUrl", "size", "thumbUrl"].sort());
  assert.equal(r.body.photos[0].photos[0].embeddable, false, "the HEIC is listed but cannot go in the PDF");
  assert.deepEqual(r.body.sendDefaults, { email: "ivy@example.com", phone: "+16025550101", source: "customer", name: "Ivy Customer" });
  assert.equal(r.body.sentCount, 0);

  // 2. Save: a stranger's photo / a HEIC / garbage refused; then a real report. First save pre-fills the scope.
  r = await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ photos: ["SUNDIAL/a1cOTHER0000000001/photos/x.jpg"] }] });
  assert.equal(r.body.code, "PHOTO_REPORT_INVALID");
  r = await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ photos: [`SUNDIAL/${job.Id}/photos/${callId}/gone.jpg`] }] });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "PHOTO_NOT_ON_JOB");
  r = await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ photos: [`SUNDIAL/${job.Id}/photos/office.heic`] }] });
  assert.equal(r.body.code, "PHOTO_NOT_EMBEDDABLE");
  const body = { cover: { title: "Inverter swap", coverPhotoKey: keys[0] }, sections: [{ id: "a", name: "Before", description: "What we found", layout: "list", photos: [{ key: keys[0], description: "Burn marks" }, { key: keys[1] }] }, { id: "b", name: "After", layout: "grid", photos: keys.map((key) => ({ key })) }] };
  r = await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.report.cover.scope, "Replaced the failed inverter.", "the first save starts the scope from the job's summary");
  assert.equal(r.body.report.receipt, false);
  assert.equal(fake.store.sundial_job_photo_reports.length, 1);
  const row = fake.store.sundial_job_photo_reports[0];
  assert.equal(row.job_sf_id, job.Id);
  assert.equal(row.client_sf_id, TENANT);
  assert.ok(fake.activity.some((a) => a.event === "job_updated" && a.details.report === "photo" && a.details.action === "created"));
  // re-save: one row still; the scope is now the report's own (the job's summary is not written back)
  r = await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { ...body, cover: { ...body.cover, scope: "Our own words." }, receipt: true, baseUpdatedAt: r.body.updatedAt });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(fake.store.sundial_job_photo_reports.length, 1);
  assert.equal(r.body.report.cover.scope, "Our own words.");
  assert.equal(job.Customer_Summary__c, "Replaced the failed inverter.", "editing the scope never writes back to the job");
  // a stale baseUpdatedAt is a 409
  r = await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { ...body, baseUpdatedAt: "2020-01-01T00:00:00Z" });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "PHOTO_REPORT_CHANGED");

  // 3. Preview: the document, PREVIEW watermark, the title line, the photos.
  r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report/preview`);
  assert.equal(r.status, 200);
  assert.ok(r.body.html.includes("PREVIEW"));
  assert.ok(r.body.html.includes("Photo report for 5 Fir Ln, Mesa, AZ 85201"));
  assert.ok(r.body.html.includes("Burn marks"));
  assert.equal(r.body.photos, 4);

  // 4. Send, edit (flagged), then start over: content cleared, row + token + PDF + count kept.
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(row.public_token, "TOKEN123");
  r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report`);
  assert.equal(r.body.editedSinceSent, false, "just sent: nothing edited");
  r = await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { ...body, cover: { ...body.cover, scope: "Changed after sending." } });
  assert.equal(r.body.editedSinceSent, true);
  r = await call(h, "DELETE", `/service/jobs/${job.Id}/photo-report`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([row.sections, row.receipt, row.public_token, row.sent_count, row.pdf_key], [[], false, "TOKEN123", 1, `SUNDIAL/${job.Id}/photo-report-1.pdf`]);
  assert.equal(row.sent_report.sections.length, 2, "what was sent is still what the link shows");
  assert.ok(fake.activity.some((a) => a.details?.report === "photo" && a.details.action === "cleared"));

  // 5. The old job report: its routes still answer, and nothing of the photo report touched its fields.
  assert.equal(job.Report_Sections__c, undefined);
  assert.equal(job.Report_Sent_At__c, undefined);
  assert.equal(job.Report_Sent_to_Customer__c, undefined, "sending never stamps Report_Sent_to_Customer__c");
  r = await call(h, "GET", `/service/jobs/${job.Id}/report`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.sections, []);

  // 6. A tech is refused every photo-report route; an unknown job is a 404.
  const tech = makeHandler(fake, { access: { level: "Technician", scope: "tech", userId: USER, tenantId: TENANT } });
  for (const [m, path] of [["GET", ""], ["PUT", ""], ["DELETE", ""], ["GET", "/preview"], ["GET", "/pdf"], ["POST", "/prepare"], ["POST", "/send"], ["GET", "/renders/00000000-0000-4000-8000-000000000001"]]) {
    assert.equal((await call(tech, m, `/service/jobs/${job.Id}/photo-report${path}`, m === "GET" || m === "DELETE" ? undefined : {})).status, 403, `${m} ${path}`);
  }
  assert.equal((await call(h, "GET", "/service/jobs/a1Xnope0000000000A/photo-report")).status, 404);
});

test("photo report send: Email / SMS / Both with the box → payer → customer rule; RECIPIENT_REQUIRED and PHOTO_REPORT_EMPTY record nothing; the email has link text, never a bare URL", async () => {
  const fake = fakeSalesforce();
  const texts = [];
  fake.sms = { sendText: async (args) => { texts.push(args); return { ok: true, to: args.to, message: { id: "m1" } }; } };
  const h = makeHandler(fake);
  const { job, keys } = await seedPhotoJob(fake, h);

  // nothing saved / nothing readable → PHOTO_REPORT_EMPTY
  let r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, {});
  assert.equal(r.body.code, "PHOTO_REPORT_EMPTY");
  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { cover: { scope: "" }, sections: [{ name: "Heading only" }] });
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, {});
  assert.equal(r.body.code, "PHOTO_REPORT_EMPTY");
  assert.equal(fake.emails.length, 0);

  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { cover: { coverPhotoKey: keys[0] }, sections: [{ name: "Work", photos: [{ key: keys[1], description: "Done" }] }] });

  // Email: the customer (no payer), the PDF attached, the hosted link + the PDF link as LINK TEXT.
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, { via: "Email" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.delivery, "email");
  assert.equal(r.body.recipient, "ivy@example.com");
  assert.equal(r.body.attached, true);
  assert.equal(r.body.publicUrl, "https://portal.example.com/photo-report/TOKEN123");
  const mail = fake.emails.at(-1);
  assert.equal(mail.subject, "Photo report for 5 Fir Ln, Mesa, AZ 85201 — Test Electric");
  assert.equal(mail.attachments[0].fileName, "Photo-report-for-5-Fir-Ln-Mesa-AZ-85201.pdf");
  assert.ok(mail.html.includes(">Click here for the report</a>") && mail.html.includes('href="https://portal.example.com/photo-report/TOKEN123"'));
  assert.ok(mail.html.includes(">Download the PDF</a>") && mail.html.includes(`href="https://sfsolproj.s3.us-west-1.amazonaws.com/SUNDIAL/${job.Id}/photo-report-1.pdf"`));
  assert.ok(!/https?:\/\//.test(visibleText(mail.html)), "no bare URL a reader sees in the HTML");
  const pdfPut = fake.puts.find((p) => p.key === `SUNDIAL/${job.Id}/photo-report-1.pdf`);
  assert.ok(pdfPut && pdfPut.contentType === "application/pdf");
  assert.ok(fake.store.sundial_file_metadata.some((m) => m.s3_key === pdfPut.key && m.tenant_id === TENANT && m.sf_object_type === "job" && m.file_size_bytes > 0 && m.category === "Photo Report"), "the Files row carries the tenant, the object, the size");
  assert.ok(fake.activity.some((a) => a.event === "job_report_sent" && a.details.report === "photo" && a.details.sentCount === 1));
  assert.equal(texts.length, 0);

  // SMS: the customer's mobile, the short hosted link, into the job's thread.
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, { via: "SMS" });
  assert.equal(r.body.delivery, "sms");
  assert.equal(texts.at(-1).to, "+16025550101");
  assert.equal(texts.at(-1).body, "Test Electric: your photo report is ready: https://portal.example.com/photo-report/TOKEN123");
  assert.ok(texts.at(-1).body.length <= 160);
  assert.equal(texts.at(-1).job.Id, job.Id);

  // Both, with the box: the typed address and phone win.
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, { via: "Both", to: "office-copy@example.com", toPhone: "480-555-0123", message: "Thanks for having us out." });
  assert.equal(r.body.delivery, "both");
  assert.equal(fake.emails.at(-1).to, "office-copy@example.com");
  assert.ok(fake.emails.at(-1).html.includes("Thanks for having us out."));
  assert.equal(texts.at(-1).to, "+14805550123");
  const row = fake.store.sundial_job_photo_reports[0];
  assert.equal(row.sent_count, 3);
  assert.equal(row.pdf_key, `SUNDIAL/${job.Id}/photo-report-3.pdf`);
  assert.equal(row.public_token, "TOKEN123", "the link stays the same across sends");
  assert.equal(row.sent_by_name, "Paige King");

  // Nothing on file and nothing typed → RECIPIENT_REQUIRED, nothing recorded.
  const cust = fake.store.Sundial_Customer__c.find((c) => c.Id === job.Sundial_Customer__c);
  cust.Primary_Email__c = null;
  job.Primary_Email_at_Creation__c = null;
  const emailsBefore = fake.emails.length;
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, { via: "Email" });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "RECIPIENT_REQUIRED");
  assert.deepEqual(r.body.missing, ["email"]);
  assert.equal(fake.emails.length, emailsBefore);
  assert.equal(row.sent_count, 3, "nothing recorded");
});

test("photo report: a partner-billed job — send defaults are the PAYER's, the header has no payer name, the receipt is never shown", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const { job, keys } = await seedPhotoJob(fake, h);
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "SunRun", Is_Company__c: true, Company_Name__c: "SunRun", First_Name__c: "Pat", Last_Name__c: "Ops", Primary_Email__c: "service@sunrun.example", Primary_Phone__c: "480-555-0199" });
  const partner = fake.store.Sundial_Customer__c.at(-1);
  Object.assign(job, { Bill_To_Type__c: "Leasing Partner", Bill_To_Customer__c: partner.Id, Bill_To_Name__c: "SunRun" });
  let r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report`);
  assert.deepEqual(r.body.sendDefaults, { email: "service@sunrun.example", phone: "+14805550199", source: "billTo", name: "SunRun" });
  assert.equal(r.body.partnerBilled, true);
  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { receipt: true, sections: [{ name: "Work", photos: [{ key: keys[0] }] }] });
  assert.equal((await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {})).status, 201);
  r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report/preview`);
  assert.equal(r.body.receipt, false, "ticked, invoiced, but a partner pays: no receipt");
  assert.ok(!r.body.html.includes("SunRun"), "no payer name");
  assert.ok(!r.body.html.includes("Ivy Customer"), "and not the homeowner's either — the service address only");
  assert.ok(r.body.html.includes("5 Fir Ln"));
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.recipient, "service@sunrun.example", "the bill-to party by default");
  assert.ok(fake.emails.at(-1).html.includes("<p>Hello,</p>"), "no homeowner name in a partner's greeting");
  // the customer-paid job: name + address, and the ticked receipt
  Object.assign(job, { Bill_To_Type__c: "Customer", Bill_To_Customer__c: null });
  r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report/preview`);
  assert.ok(r.body.html.includes("Ivy Customer"));
  assert.equal(r.body.receipt, true, "the customer pays: the ticked receipt shows");
});

test("photo report PDF: an uncached photo is PREPARED (shrunk into the cache) before the render, never a placeholder; download is base64, a big one is a signed link", async () => {
  const fake = fakeSalesforce();
  const resizes = [];
  fake.resizeImage = (bytes) => (resizes.push(bytes.length), { bytes: JPG_1x1, contentType: "image/jpeg", width: 1, height: 1, resized: true });
  const h = makeHandler(fake);
  const { job, keys } = await seedPhotoJob(fake, h);
  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { cover: { coverPhotoKey: keys[0] }, sections: [{ photos: keys.map((key) => ({ key })) }] });
  assert.equal(fake.puts.filter((p) => p.key.includes("_cache/report-images")).length, 0, "nothing cached yet");
  let r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report/pdf`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(resizes.length, 4, "every photo was shrunk inside the request first");
  assert.equal(fake.puts.filter((p) => p.key.includes(`_cache/report-images/${job.Id}/`)).length, 4);
  assert.equal(r.body.contentType, "application/pdf");
  assert.equal(r.body.fileName, "Photo-report-for-5-Fir-Ln-Mesa-AZ-85201.pdf");
  const pdf = Buffer.from(r.body.base64, "base64");
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.equal((pdf.toString("latin1").match(/\/Subtype\s*\/Image/g) || []).length, 4, "four photos embedded");
  assert.ok(!pdf.toString("latin1").includes("see the online"), "no placeholder");
  assert.equal(fake.store.sundial_file_metadata.length, 0, "a download stores nothing in the job's Files");
  // prepare now finds everything cached
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/prepare`, {});
  assert.deepEqual([r.body.total, r.body.ready, r.body.pending, r.body.shrunk, r.body.done], [4, 4, 0, 0, true]);
  // a PDF over the 4 MB response budget is stored under REPORTS/ and linked
  fake.renderPhotoReportPdf = async () => new Uint8Array(4 * 1024 * 1024 + 1);
  const h2 = makeHandler(fake);
  r = await call(h2, "GET", `/service/jobs/${job.Id}/photo-report/pdf`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.base64, undefined);
  assert.match(r.body.url, new RegExp(`^https://signed\\.example\\.com/REPORTS/${TENANT}/\\d{4}-\\d{2}-\\d{2}/photo-report-${job.Id}-`));
  assert.ok(!fake.puts.some((p) => p.key.startsWith("SUNDIAL/") && p.contentType === "application/pdf"), "never under SUNDIAL/");
});

test("photo report PDF: a portrait phone photo (EXIF orientation 6) is embedded UPRIGHT — the cached copy and the PDF image are 32 × 64, not the stored 64 × 32 (2026-11-05)", async () => {
  const { markedPhoto, withOrientation } = await import("../../lib/jpeg-test-fixtures.js");
  const { PDFDocument, PDFName, PDFRawStream } = await import("pdf-lib");
  const fake = fakeSalesforce();
  fake.photoBytes = withOrientation(markedPhoto(), 6); // small: under KEEP_UNDER_BYTES, and still turned
  const h = makeHandler(fake); // the REAL resizeJpegForReport
  const { job, keys } = await seedPhotoJob(fake, h, { photos: 1 });
  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ photos: [{ key: keys[0] }] }] });
  const r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report/pdf`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const doc = await PDFDocument.load(Buffer.from(r.body.base64, "base64"));
  const dims = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || String(obj.dict.get(PDFName.of("Subtype"))) !== "/Image") continue;
    if (String(obj.dict.get(PDFName.of("Filter"))) !== "/DCTDecode") continue; // the photos, not a logo
    dims.push([Number(String(obj.dict.get(PDFName.of("Width")))), Number(String(obj.dict.get(PDFName.of("Height"))))]);
  }
  assert.deepEqual(dims, [[32, 64]], "the upright dimensions");
});

// --- a cached copy made BEFORE the orientation fix heals itself (2026-11-05) --------------------
// The repair script takes hours; until it reaches a job, the report path re-makes an old copy
// whose original is turned, keeps an old copy whose original is upright, and trusts a new copy
// without reading the original (lib/image-resize.js cachedCopyNeedsRemake / ORIENTATION_FIX_AT).
async function seedOldCopy(fake, jobId, photoKey, { lastModified = "2026-11-01T00:00:00.000Z" } = {}) {
  const { markedPhoto } = await import("../../lib/jpeg-test-fixtures.js");
  const { reportImageCacheKey: cacheKeyOf } = await import("../../lib/photo-report-document.js");
  const key = cacheKeyOf(jobId, photoKey);
  fake.puts.push({ key, bytes: 1, contentType: "image/jpeg", body: markedPhoto(), lastModified }); // stored sideways: 64 × 32
  return key;
}
const putsTo = (fake, key) => fake.puts.filter((p) => p.key === key && !p.lastModified);

test("orientation heal, photo report: an OLD cached copy of a TURNED photo is treated as missing — prepare re-makes it upright, the PDF embeds the upright copy", async () => {
  const { markedPhoto, withOrientation } = await import("../../lib/jpeg-test-fixtures.js");
  const { jpegDimensions } = await import("../../lib/image-resize.js");
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const { job, keys } = await seedPhotoJob(fake, h, { photos: 1 });
  fake.photoBytes = withOrientation(markedPhoto(), 6);
  const cacheKey = await seedOldCopy(fake, job.Id, keys[0]);
  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ photos: [{ key: keys[0] }] }] });
  const r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/prepare`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.total, r.body.ready, r.body.shrunk, r.body.done], [1, 1, 1, true], "re-made, not trusted");
  assert.ok(fake.headReads.includes(keys[0]), "the original's first 64 KB was read");
  const fresh = putsTo(fake, cacheKey);
  assert.equal(fresh.length, 1, "written again at the SAME key");
  assert.deepEqual(jpegDimensions(fresh[0].body), { width: 32, height: 64 }, "upright");
  // the next request finds the new copy and trusts it without reading the original again
  fake.headReads = [];
  const again = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/prepare`, {});
  assert.deepEqual([again.body.ready, again.body.shrunk], [1, 0]);
  assert.deepEqual(fake.headReads, []);
});

test("orientation heal, photo report: an OLD copy of an UPRIGHT photo is kept (one 64 KB read, nothing re-made); a copy NEWER than the fix is kept without reading the original", async () => {
  const { markedPhoto, withOrientation } = await import("../../lib/jpeg-test-fixtures.js");
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const { job, keys } = await seedPhotoJob(fake, h, { photos: 1 });
  fake.photoBytes = markedPhoto(); // orientation 1
  const cacheKey = await seedOldCopy(fake, job.Id, keys[0]);
  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ photos: [{ key: keys[0] }] }] });
  fake.headReads = []; // the save reads too (its own photo index); count the prepare alone
  let r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/prepare`, {});
  assert.deepEqual([r.body.ready, r.body.shrunk], [1, 0], "kept");
  assert.deepEqual(fake.headReads, [keys[0]], "one 64 KB read per request");
  assert.equal(putsTo(fake, cacheKey).length, 0, "nothing written");
  // newer than ORIENTATION_FIX_AT, original turned: still kept, and the original is never read
  const fake2 = fakeSalesforce();
  const h2 = makeHandler(fake2);
  const s2 = await seedPhotoJob(fake2, h2, { photos: 1 });
  fake2.photoBytes = withOrientation(markedPhoto(), 6);
  const key2 = await seedOldCopy(fake2, s2.job.Id, s2.keys[0], { lastModified: "2026-11-05T20:30:00.000Z" });
  await call(h2, "PUT", `/service/jobs/${s2.job.Id}/photo-report`, { sections: [{ photos: [{ key: s2.keys[0] }] }] });
  r = await call(h2, "POST", `/service/jobs/${s2.job.Id}/photo-report/prepare`, {});
  assert.deepEqual([r.body.ready, r.body.shrunk], [1, 0]);
  assert.equal((fake2.headReads || []).length, 0, "no read of the original");
  assert.equal(putsTo(fake2, key2).length, 0);
});

test("orientation heal, OLD job report: an old cached copy of a turned photo is re-made upright by /report/prepare; an old copy of an upright one is kept", async () => {
  const { markedPhoto, withOrientation } = await import("../../lib/jpeg-test-fixtures.js");
  const { jpegDimensions } = await import("../../lib/image-resize.js");
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const job = await seedReportJob(fake, h);
  fake.photoBytes = withOrientation(markedPhoto(), 6);
  const k0 = await seedOldCopy(fake, job.Id, fake.files[0].key);
  let r = await call(h, "POST", `/service/jobs/${job.Id}/report/prepare`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.done, true);
  assert.deepEqual(jpegDimensions(putsTo(fake, k0)[0].body), { width: 32, height: 64 }, "re-made upright at the same key");
  // upright original: the old copy stays
  const fake2 = fakeSalesforce();
  const h2 = makeHandler(fake2);
  const job2 = await seedReportJob(fake2, h2);
  fake2.photoBytes = markedPhoto();
  const k2 = await seedOldCopy(fake2, job2.Id, fake2.files[0].key);
  await call(h2, "POST", `/service/jobs/${job2.Id}/report/prepare`, {});
  assert.equal(putsTo(fake2, k2).length, 0, "kept");
  assert.ok(fake2.headReads.includes(fake2.files[0].key));
});

test("photo report send: when the photos cannot all be shrunk inside the request it is queued, the worker finishes them and sends ONLY once the PDF exists; a photo that cannot be read fails the render, it is never left out", async () => {
  const fake = fakeSalesforce();
  let clock = 0;
  const realNow = Date.now;
  Date.now = () => realNow() + clock;
  try {
    fake.resizeImage = () => { clock += 13000; return { bytes: JPG_1x1, contentType: "image/jpeg", width: 1, height: 1, resized: true }; };
    const h = makeHandler(fake);
    const { job, keys } = await seedPhotoJob(fake, h);
    await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ name: "All", photos: keys.map((key) => ({ key })) }] });
    clock = 0;
    let r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, { via: "Email" });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const renderId = r.body.renderId;
    assert.equal(r.body.kind, "send");
    assert.equal(fake.emails.length, 0, "nothing sent before the PDF exists");
    assert.deepEqual(fake.invokes, [{ task: "photo-report-render", renderId, tenantSlug: "harmon" }]);
    // a second send while it runs is refused
    r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, {});
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "PHOTO_REPORT_SENDING");
    // the GET says a send is in flight
    r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report`);
    assert.deepEqual(r.body.rendering, { renderId, kind: "send", status: "queued" });
    // the worker, with time to spare: prepares the rest, renders, sends
    clock = 0;
    const w = await h({ task: "photo-report-render", renderId, tenantSlug: "harmon" }, workerContext);
    assert.equal(w.ok, true, JSON.stringify(w));
    assert.equal(fake.emails.length, 1);
    assert.equal(fake.emails[0].attachments.length, 1);
    r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report/renders/${renderId}`);
    assert.equal(r.body.status, "done");
    assert.equal(r.body.delivery, "email");
    assert.equal(r.body.sentCount, 1);
    // running the worker again does nothing (the row is done)
    assert.equal((await h({ task: "photo-report-render", renderId }, workerContext)).ok, false);
    assert.equal(fake.emails.length, 1);
    // garbage render id → 404
    assert.equal((await call(h, "GET", `/service/jobs/${job.Id}/photo-report/renders/not-a-uuid`)).status, 404);
  } finally {
    Date.now = realNow;
  }

  // A ".jpg" whose bytes are not a JPEG / PNG (S3 still calls it image/jpeg): refused at once,
  // naming the photo — never cached, never a PDF without it, nothing sent, nothing queued.
  const fake2 = fakeSalesforce();
  fake2.photoBytes = new Uint8Array([1, 2, 3, 4, 5]);
  const h2 = makeHandler(fake2);
  const s2 = await seedPhotoJob(fake2, h2, { photos: 1 });
  await call(h2, "PUT", `/service/jobs/${s2.job.Id}/photo-report`, { sections: [{ photos: [{ key: s2.keys[0] }] }] });
  for (const [m, path] of [["POST", "send"], ["GET", "pdf"]]) {
    const r2 = await call(h2, m, `/service/jobs/${s2.job.Id}/photo-report/${path}`, m === "POST" ? {} : undefined);
    assert.equal(r2.status, 400, path);
    assert.equal(r2.body.code, "PHOTO_NOT_EMBEDDABLE");
    assert.deepEqual(r2.body.keys, [s2.keys[0]]);
  }
  assert.equal(fake2.emails.length, 0, "no email without the PDF");
  assert.equal((fake2.invokes || []).length, 0, "nothing queued");
  assert.ok(!fake2.puts.some((p) => p.key.includes("_cache/report-images")), "never copied into the cache");
});

test("photo report: more photos than the request can render → queued even when all are cached; a download is queued the same way and returns a signed link; a worker low on time hands itself on", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const { job, keys } = await seedPhotoJob(fake, h, { photos: 61 });
  await call(h, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ layout: "grid", photos: keys.map((key) => ({ key })) }] });
  let r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/prepare`, {});
  assert.equal(r.body.done, true, JSON.stringify(r.body));
  r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report/pdf`);
  assert.equal(r.status, 202);
  assert.equal(r.body.kind, "download");
  const w = await h({ task: "photo-report-render", renderId: r.body.renderId, tenantSlug: "harmon" }, workerContext);
  assert.equal(w.ok, true, JSON.stringify(w));
  r = await call(h, "GET", `/service/jobs/${job.Id}/photo-report/renders/${r.body.renderId}`);
  assert.equal(r.body.status, "done");
  assert.match(r.body.url, /^https:\/\/signed\.example\.com\/REPORTS\//);
  assert.equal(r.body.fileName, "Photo-report-for-5-Fir-Ln-Mesa-AZ-85201.pdf");
  // a worker that runs low on time hands itself on instead of rendering half a report
  r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, {});
  assert.equal(r.status, 202);
  fake.puts = fake.puts.filter((p) => !p.key.includes("_cache/report-images")); // the cache emptied under it
  const before = fake.invokes.length;
  const hop = await h({ task: "photo-report-render", renderId: r.body.renderId, tenantSlug: "harmon" }, { getRemainingTimeInMillis: () => 30000 });
  assert.equal(hop.handedOn, true);
  assert.equal(fake.invokes.length, before + 1);
  assert.equal(fake.emails.length, 0);
});

test("photo report email: attached at ≤ 20 MB, linked (not attached) above — both always carry the PDF link", async () => {
  const fake = fakeSalesforce();
  const h0 = makeHandler(fake);
  const { job, keys } = await seedPhotoJob(fake, h0, { photos: 1 });
  await call(h0, "PUT", `/service/jobs/${job.Id}/photo-report`, { sections: [{ photos: [{ key: keys[0] }] }] });
  for (const [size, attached] of [[20 * 1024 * 1024, true], [20 * 1024 * 1024 + 1, false]]) {
    fake.renderPhotoReportPdf = async () => new Uint8Array(size);
    const h = makeHandler(fake);
    const r = await call(h, "POST", `/service/jobs/${job.Id}/photo-report/send`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.attached, attached, `${size} bytes`);
    const mail = fake.emails.at(-1);
    assert.equal(mail.attachments.length, attached ? 1 : 0);
    assert.ok(mail.html.includes(">Download the PDF</a>"), "the PDF is linked either way");
    assert.equal(mail.html.includes("A PDF copy is attached."), attached);
  }
});

test("2026-12-08: the office cannot record Online or Online Booking — only Verbal / Signed / Deposit Paid; anything else is Verbal", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Office", Primary_Email__c: "o@example.com", City__c: "Mesa" });
  const h = makeHandler(fake);
  await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Diagnostic", kind: "Labor", unitPrice: 150 }] });
  const est = fake.store.Sundial_Estimate__c[0];
  for (const [sent, stored] of [["Online", "Verbal"], ["Online Booking", "Verbal"], [undefined, "Verbal"], ["bogus", "Verbal"], ["Signed", "Signed"], ["Deposit Paid", "Deposit Paid"], ["Verbal", "Verbal"]]) {
    est.Status__c = "Sent";
    const r = await call(h, "POST", `/service/estimates/${est.Id}/approve`, sent === undefined ? {} : { method: sent });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(est.Approval_Method__c, stored, `office method ${sent} → ${stored}`);
  }
});

test("2026-12-08: an ad-hoc line or a line edit that still says Product is written as Equipment", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Equip", Primary_Email__c: "e@example.com", City__c: "Mesa" });
  const h = makeHandler(fake);
  const r = await call(h, "POST", "/service/jobs", { customer: { id: fake.store.Sundial_Customer__c[0].Id }, lines: [{ description: "Battery", kind: "Product", unitPrice: 9000 }, { description: "Labor", kind: "Labor", unitPrice: 100 }] });
  assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
  const [battery, labor] = fake.store.Sundial_Service_Line__c;
  assert.equal(battery.Kind__c, "Equipment");
  assert.equal(battery.Taxable__c, true, "RETAIL by default");
  const est = fake.store.Sundial_Estimate__c[0];
  assert.equal(est.Material_Subtotal__c, 9000);
  const p = await call(h, "PATCH", `/service/estimates/${est.Id}/lines/${labor.Id}`, { kind: "Product" });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(labor.Kind__c, "Equipment");
  const item = await call(h, "POST", "/service/price-book-items", { name: "Gateway", itemCode: "GW-1", kind: "Product", materialPrice: 400 });
  assert.equal(item.status, 201, JSON.stringify(item.body));
  assert.equal(fake.store.Sundial_Price_Book_Item__c[0].Kind__c, "Equipment");
});

test("Equipment Rental (2026-12-08): counts with Material, pays $0 tax in a taxable zone, freezes as NONTAXABLE and reports under it", async () => {
  const fake = fakeSalesforce();
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "Rhea", Primary_Email__c: "rhea@example.com", Street__c: "9 Elm", City__c: "Mesa", State__c: "AZ", Postal_Code__c: "85201" });
  const h = makeHandler(fake);
  const j = await call(h, "POST", "/service/jobs", {
    customer: { id: fake.store.Sundial_Customer__c[0].Id },
    lines: [
      { description: "Lift rental", kind: "Equipment Rental", quantity: 2, unitPrice: 250 },
      { description: "Breaker", kind: "Material", unitPrice: 100 },
      { description: "Labor", kind: "Labor", unitPrice: 200 },
    ],
  });
  assert.equal(j.status, 201, JSON.stringify(j.body));
  const job = fake.store.Sundial_Service_Job__c[0];
  const est = fake.store.Sundial_Estimate__c[0];
  assert.equal(job.Tax_Zone_Code__c, "08MESAR", "Mesa is a taxable retail zone (8.6% on RETAIL)");
  const rental = fake.store.Sundial_Service_Line__c.find((l) => l.Kind__c === "Equipment Rental");
  assert.ok(rental, "the kind is accepted as written");
  assert.notEqual(rental.Taxable__c, true, "a rental is never ticked Taxable");
  assert.equal(est.Material_Subtotal__c, 600, "the rental is in the material subtotal");
  assert.equal(est.Labor_Subtotal__c, 200);
  assert.equal(est.Tax_Amount__c, 8.6, "only the $100 Material line is taxed");

  // a Material-scoped discount reaches the rental: $80 off a $600 base; tax on RETAIL's share 100 × 720/800 = 90
  const disc = await call(h, "PATCH", `/service/estimates/${est.Id}`, { discountScope: "Material", discountType: "Amount", discountValue: 80 });
  assert.equal(disc.status, 200, JSON.stringify(disc.body));
  assert.equal(est.Discount_Amount__c, 80);
  assert.equal(est.Tax_Amount__c, 7.74);
  const read = await call(h, "GET", `/service/estimates/${est.Id}`);
  const lt = read.body.totals.lineTotals.find((l) => l.id === rental.Id);
  assert.equal(lt.taxCategory, "NONTAXABLE");
  assert.equal(lt.taxRate, 0);

  // issue freezes the effective category on the line; the report lists the rental under NONTAXABLE
  const iss = await call(h, "POST", `/service/jobs/${job.Id}/invoice`, {});
  assert.equal(iss.status, 201, JSON.stringify(iss.body));
  assert.equal(rental.Tax_Category__c, "NONTAXABLE");
  assert.equal(rental.Taxable__c, false);
  const inv = fake.store.Sundial_Service_Invoice__c[0];
  assert.equal(inv.Tax_Amount__c, 7.74);
  const rep = await call(h, "GET", "/service/invoices/report", null, { from: inv.Invoice_Date__c, to: inv.Invoice_Date__c });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.ok(rep.body.taxCategories.includes("NONTAXABLE"));
  assert.deepEqual(rep.body.invoices[0].taxCategories, { LABSERV: 200, RETAIL: 100, SOLAR: 0, WARRANTY: 0, RESALE: 0, NONTAXABLE: 500 });
  assert.equal(rep.body.totals.taxCategories.NONTAXABLE, 500);
  assert.equal(rep.body.invoices[0].tax ?? rep.body.invoices[0].taxAmount, 7.74, "the rental adds nothing to the invoice's tax");
});


// ---------------------------------------------------------------------------
// 2026-12-18 (Paige's brief): a real new intake puts the customer in New — on all five paths that
// ring the intake bell — when the stage is blank, Resolved or Closed; never an open working stage.
// ---------------------------------------------------------------------------
async function stagedCustomer(fake, name, stage, extra = {}) {
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: name, First_Name__c: name, Last_Name__c: "Z", Primary_Email__c: `${name.toLowerCase()}@x.com`, Customer_Type__c: "Service", Requested_Project_Types__c: "Service", Service_Stage__c: stage, ...extra });
  return fake.store.Sundial_Customer__c.at(-1);
}

test("intake stage: Add to Service / New Estimate / New Job with answers → Resolved and Closed become New, Resolution + Resolved Date cleared, the old values on the activity row", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  const res = await stagedCustomer(fake, "Rita", "Resolved", { Service_Resolution__c: "Fixed", Service_Resolved_Date__c: "2026-12-01" });
  const add = await call(h, "POST", "/service/customers", { customer: { id: res.Id }, intake: { typeOfService: "Repair" } });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(add.body.serviceStage, "New", "the response says where the customer is now");
  assert.equal(res.Service_Stage__c, "New");
  assert.equal(res.Service_Resolution__c, null);
  assert.equal(res.Service_Resolved_Date__c, null);
  const row = fake.activity.find((a) => a.event === "customer_tagged" && a.details.via === "intake");
  assert.deepEqual([row.details.from, row.details.to, row.details.reopened], ["Resolved", "New", true]);
  assert.deepEqual(row.details.cleared, { Service_Resolution__c: "Fixed", Service_Resolved_Date__c: "2026-12-01" });
  assert.ok(fake.stale.some((s) => s.table === "sundial_customer_cache"), "the customer row is flagged stale");

  const closed = await stagedCustomer(fake, "Cole", "Closed");
  const est = await call(h, "POST", "/service/estimates", { customer: { id: closed.Id }, intake: { description: "Inverter beeping" } });
  assert.equal(est.status, 201, JSON.stringify(est.body));
  assert.equal(closed.Service_Stage__c, "New");

  const blank = await stagedCustomer(fake, "Bea", null);
  const job = await call(h, "POST", "/service/jobs", { customer: { id: blank.Id }, job: {}, intake: { description: "Breaker trips" } });
  assert.equal(job.status, 201, JSON.stringify(job.body));
  assert.equal(blank.Service_Stage__c, "New");
  const blankRow = fake.activity.find((a) => a.details?.via === "intake" && a.record_sf_id === blank.Id);
  assert.equal(blankRow.details.reopened, false);
  assert.equal(blankRow.details.cleared, undefined, "blank → New clears nothing");
});

test("intake stage: an open working stage is never moved, by any popup", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  for (const stage of ["New", "Contact Attempt Made", "In Progress", "Waiting on Customer", "Waiting on Other Department", "Estimate Created", "On Hold"]) {
    const c = await stagedCustomer(fake, `W${stage.replace(/\W/g, "")}`, stage, { Service_Resolution__c: "Fixed" });
    await call(h, "POST", "/service/customers", { customer: { id: c.Id }, intake: { typeOfService: "Repair" } });
    await call(h, "POST", "/service/estimates", { customer: { id: c.Id }, intake: { description: "x" } });
    await call(h, "POST", "/service/jobs", { customer: { id: c.Id }, job: {}, intake: { description: "y" } });
    assert.equal(c.Service_Stage__c, stage, `${stage} stays`);
    assert.equal(c.Service_Resolution__c, "Fixed", "nothing else touched");
  }
  assert.equal(fake.activity.filter((a) => a.details?.via === "intake").length, 0);
});

test("intake stage: not an intake → nothing moves (no answers, partner Bill To, Came in by = Internal)", async () => {
  const fake = fakeSalesforce();
  const h = makeHandler(fake);
  await fake.deps.sfCreateRecord("Sundial_Customer__c", { Client__c: TENANT, Name: "APS", Is_Company__c: true, Company_Name__c: "APS" });
  const apsId = fake.store.Sundial_Customer__c.at(-1).Id;
  const c = await stagedCustomer(fake, "Nia", "Resolved");
  await call(h, "POST", "/service/customers", { customer: { id: c.Id } });
  await call(h, "POST", "/service/estimates", { customer: { id: c.Id } });
  await call(h, "POST", "/service/jobs", { customer: { id: c.Id }, job: {} });
  for (const billToType of ["Leasing Partner", "Other", "Manufacturer", "Internal Warranty"]) {
    const p = await call(h, "POST", "/service/jobs", { customer: { id: c.Id }, job: { billToType, billToCustomerId: apsId }, intake: { description: "Partner work order" } });
    assert.equal(p.status, 201, JSON.stringify(p.body));
  }
  await call(h, "POST", "/service/estimates", { customer: { id: c.Id }, estimate: { billToType: "Leasing Partner", billToCustomerId: apsId }, intake: { description: "Partner estimate" } });
  await call(h, "POST", "/service/jobs", { customer: { id: c.Id }, job: { intakeChannel: "Internal" }, intake: { description: "Office follow-up" } });
  assert.equal(c.Service_Stage__c, "Resolved");
  assert.equal(fake.activity.filter((a) => a.details?.via === "intake").length, 0);
});

test("intake stage: an org without Service_Stage__c, or a failed stage write, never fails the request", async () => {
  const fake = fakeSalesforce();
  const c = await stagedCustomer(fake, "Fay", "Resolved");
  const real = fake.deps.sfUpdateRecord;
  fake.deps.sfUpdateRecord = async (obj, id, fields) => {
    if (obj === "Sundial_Customer__c" && "Service_Stage__c" in fields) throw Object.assign(new Error("FIELD_CUSTOM_VALIDATION_EXCEPTION"), { sfStatus: 400 });
    return real(obj, id, fields);
  };
  const h = makeHandler(fake);
  const job = await call(h, "POST", "/service/jobs", { customer: { id: c.Id }, job: {}, intake: { description: "Breaker trips" } });
  assert.equal(job.status, 201, JSON.stringify(job.body));
  assert.equal(c.Service_Stage__c, "Resolved");
  assert.ok(fake.notes.some((n) => n.kind === "intake"), "the bell still rings");
  fake.deps.sfUpdateRecord = real;

  fake.flags.noServiceFields = true;
  const h2 = makeHandler(fake);
  const est = await call(h2, "POST", "/service/estimates", { customer: { id: c.Id }, intake: { description: "x" } });
  assert.equal(est.status, 201, JSON.stringify(est.body));
  assert.equal(c.Service_Stage__c, "Resolved");
});

test("intake stage: the website call-me and the online booking reopen a Resolved customer too, and leave a working stage alone", async () => {
  const fake = fakeSalesforce();
  fake.stripeSecret = STRIPE_SECRET;
  fake.clubSecret = CLUB_SECRET;
  for (const r of PLAN_ROWS(TENANT)) await fake.deps.sfCreateRecord("Sundial_Service_Plan__c", r);
  fake.stripe = clubStripe(fake, []);
  const h = makeHandler(fake);
  const dee = await stagedCustomer(fake, "Dee", "Resolved", { Primary_Phone__c: "602-555-0199", Service_Resolution__c: "Fixed" });
  let r = await pub(h, "POST", "/public/club/harmon/request", { customer: { firstName: "Dee", lastName: "Z", phone: "(602) 555-0199" }, message: "bill went up" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(fake.store.Sundial_Customer__c.length, 1, "the same customer was matched");
  assert.equal(dee.Service_Stage__c, "New");
  assert.equal(dee.Service_Resolution__c, null);
  const row = fake.activity.find((a) => a.details?.via === "intake");
  assert.equal(row.details.intakeVia, "call_me");

  dee.Service_Stage__c = "Closed";
  r = await pub(h, "POST", "/public/club/harmon/truck-roll", { customer: { firstName: "Dee", lastName: "Z", email: "dee@x.com", phone: "602-555-0199", street: "12 Pine", city: "Tempe", state: "AZ", postalCode: "85281" }, issue: "red light" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(dee.Service_Stage__c, "New", "a booking rings when checkout starts, so it reopens then too");

  dee.Service_Stage__c = "On Hold";
  r = await pub(h, "POST", "/public/club/harmon/request", { customer: { firstName: "Dee", lastName: "Z", phone: "(602) 555-0199" }, message: "again" });
  assert.equal(r.status, 201);
  assert.equal(dee.Service_Stage__c, "On Hold");
});
