// lib/tax-zones.test.js — D-083: the resolver, the line-category defaults, the rate-by-date
// math, the Acumatica → table builder and its drift report. Pure; no Supabase, no Acumatica.
//
// Run: node --test lib/tax-zones.test.js   (also in `npm test`)

import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeCity,
  resolveTaxZoneIn,
  resolveTaxZone,
  tablesFromRows,
  defaultTaxCategory,
  effectiveTaxCategory,
  validTaxCategory,
  rateAsOf,
  categoryRate,
  zoneCategoryRates,
  headlineRate,
  lineTaxable,
  lineTaxCategory,
  zoneLabel,
  buildTaxTableRows,
  estimateTaxContext,
  syncTaxTables,
} from "./tax-zones.js";
import { computeTotals, lineFromRecord, estimateFromRecord } from "../lambdas/sundial-service-estimate/totals.js";

// Acumatica's own shape, trimmed to what the rule reads. Phoenix city tax rises on 2026-11-01.
const ROWS = {
  zones: [
    { zone_code: "08PHOENIXR", description: "Phoenix - Retail", city_key: "PHOENIX", county: "Maricopa", is_retail: true, tax_ids: ["08PHXRT", "08MCORT", "LABSERVE", "SOLAR", "WARRANTY"] },
    { zone_code: "08MARICOPR", description: "Maricopa County - Retail", city_key: null, county: "Maricopa", is_retail: true, tax_ids: ["08MCORT", "LABSERVE", "SOLAR", "WARRANTY"] },
    { zone_code: "14DEWEYHUR", description: "Dewey-Humboldt - Retail", city_key: "DEWEY", county: "Yavapai", is_retail: true, tax_ids: ["14YACRT", "14DHRT", "LABSERVE"] },
    { zone_code: "08PHOENIXC", description: "Phoenix - Contracting", city_key: null, is_retail: false, tax_ids: ["08PHXCO"] },
  ],
  rates: [
    { tax_id: "08PHXRT", schedule: [{ start: "2021-01-01", rate: 2.3 }, { start: "2025-07-01", rate: 2.8 }, { start: "2026-11-01", rate: 3.3 }] },
    { tax_id: "08MCORT", schedule: [{ start: "2021-01-01", rate: 6.3 }] },
    { tax_id: "14YACRT", schedule: [{ start: "2021-01-01", rate: 6.35 }] },
    { tax_id: "14DHRT", schedule: [{ start: "2021-01-01", rate: 2 }] }, // in NO category (Acumatica's own gap)
    { tax_id: "08PHXCO", schedule: [{ start: "2021-01-01", rate: 1.82 }] },
    { tax_id: "LABSERVE", schedule: [{ start: "2021-01-01", rate: 0 }] },
    { tax_id: "SOLAR", schedule: [{ start: "2021-01-01", rate: 0 }] },
    { tax_id: "WARRANTY", schedule: [{ start: "2021-01-01", rate: 0 }] },
  ],
  categories: [
    { category_id: "RETAIL", tax_ids: ["08PHXRT", "08MCORT", "14YACRT"] },
    { category_id: "LABSERV", tax_ids: ["LABSERVE"] },
    { category_id: "SOLAR", tax_ids: ["SOLAR"] },
    { category_id: "WARRANTY", tax_ids: ["WARRANTY"] },
    { category_id: "RESALE", tax_ids: [] },
    { category_id: "CONTRACTING", tax_ids: ["08PHXCO"] },
  ],
  aliases: [
    { alias_key: "SUN CITY", zone_code: "08MARICOPR", note: "from CFO 2026-10-06" },
    { alias_key: "Sun City West", zone_code: "08MARICOPR", note: "from CFO 2026-10-06" },
    { alias_key: "ANTHEM", zone_code: "08PHOENIXR", note: "from CFO 2026-10-06" },
    { alias_key: "LAVEEN", zone_code: "08PHOENIXR", note: "from CFO 2026-10-06" },
    { alias_key: "DEWEY HUMBOLDT", zone_code: "14DEWEYHUR", note: "spelling" },
    { alias_key: "GHOST TOWN", zone_code: "99GONER", note: "points at a zone Acumatica no longer has" },
  ],
};
const T = tablesFromRows(ROWS);

// --- the resolver -----------------------------------------------------------------------
test("resolver: case, spacing and punctuation never matter", () => {
  for (const c of ["Phoenix", "PHOENIX", "  phoenix ", "Phoenix,", "phoenix."]) {
    const r = resolveTaxZoneIn(T, c);
    assert.equal(r.matched, true, c);
    assert.equal(r.zone.code, "08PHOENIXR");
    assert.equal(r.via, "city");
  }
  assert.equal(normalizeCity("Dewey-Humboldt"), "DEWEY HUMBOLDT", "a hyphen is a space, not a join");
});

test("resolver: aliases (the CFO's four, a map spelling) win and are normalised the same way", () => {
  assert.equal(resolveTaxZoneIn(T, "Sun City").zone.code, "08MARICOPR");
  assert.equal(resolveTaxZoneIn(T, "sun city west").zone.code, "08MARICOPR");
  assert.equal(resolveTaxZoneIn(T, "Anthem").zone.label, "Phoenix");
  assert.equal(resolveTaxZoneIn(T, "LAVEEN").via, "alias");
  assert.equal(resolveTaxZoneIn(T, "Dewey-Humboldt").zone.code, "14DEWEYHUR");
});

test("resolver: never guesses — unmatched, blank, a county-only zone by its name, a dead alias, no tables", () => {
  assert.deepEqual(resolveTaxZoneIn(T, "Nowhere"), { matched: false, normalized: "NOWHERE", reason: "UNMATCHED" });
  assert.equal(resolveTaxZoneIn(T, "").reason, "NO_CITY");
  assert.equal(resolveTaxZoneIn(T, null).reason, "NO_CITY");
  assert.equal(resolveTaxZoneIn(T, "Maricopa County").matched, false, "a county zone is reached by alias or the picker, never by its name");
  assert.equal(resolveTaxZoneIn(T, "Phoenix Contracting").matched, false);
  assert.equal(resolveTaxZoneIn(T, "Ghost Town").reason, "ALIAS_ZONE_MISSING");
  assert.equal(resolveTaxZoneIn(null, "Phoenix").reason, "NO_TABLE");
  assert.equal(resolveTaxZoneIn(tablesFromRows({}), "Phoenix").reason, "NO_TABLE");
});

test("resolveTaxZone({ tenant, city }) loads the tenant's tables; no tenant → unmatched", async () => {
  const seen = [];
  const loadTables = async (tenant) => (seen.push(tenant), T);
  assert.equal((await resolveTaxZone({ tenant: "harmon", city: "Anthem" }, { loadTables })).zone.code, "08PHOENIXR");
  assert.deepEqual(seen, ["harmon"]);
  assert.equal((await resolveTaxZone({ tenant: null, city: "Phoenix" }, { loadTables })).matched, false);
});

// --- line categories ----------------------------------------------------------------------
test("category defaults (Tim, 2026-10-15): Labor / Fee → LABSERV; Material / Equipment → RETAIL ALWAYS — the old taxable flag is not an input", () => {
  assert.equal(defaultTaxCategory({ kind: "Labor" }), "LABSERV");
  assert.equal(defaultTaxCategory({ kind: "Fee", taxable: true }), "LABSERV");
  assert.equal(defaultTaxCategory({ kind: "Material", taxable: true }), "RETAIL");
  assert.equal(defaultTaxCategory({ kind: "Material", taxable: false }), "RETAIL", "never SOLAR by default");
  assert.equal(defaultTaxCategory({ kind: "Equipment" }), "RETAIL", "Equipment (was Product, 2026-12-08)");
  assert.equal(defaultTaxCategory({ kind: "Product" }), "RETAIL", "the old name still resolves");
  assert.equal(defaultTaxCategory({}), "LABSERV");
});

test("taxable is derived and read-only: RETAIL (own category, else the kind's default) = ticked", () => {
  assert.equal(lineTaxable({ kind: "Material" }), true);
  assert.equal(lineTaxable({ kind: "Material", taxCategory: "SOLAR" }), false);
  assert.equal(lineTaxable({ kind: "Material", taxCategory: "WARRANTY" }), false);
  assert.equal(lineTaxable({ kind: "Material", taxCategory: "RESALE" }), false);
  assert.equal(lineTaxable({ kind: "Labor" }), false);
  assert.equal(lineTaxable({ kind: "Fee", taxCategory: "RETAIL" }), true);
  assert.equal(lineTaxCategory({ kind: "Equipment", taxCategory: "bogus" }), "RETAIL");
  assert.equal(lineTaxable({ kind: "Equipment" }), true);
  assert.equal(lineTaxable({ kind: "Equipment", taxCategory: "SOLAR" }), false, "the price book can still make it SOLAR");
});

test("category: an explicit one (office or price-book item) wins; junk is not a category", () => {
  assert.equal(effectiveTaxCategory({ kind: "Material", taxable: true, taxCategory: "SOLAR" }), "SOLAR", "the item says solar");
  assert.equal(effectiveTaxCategory({ kind: "Labor", taxCategory: "resale" }), "RESALE");
  assert.equal(effectiveTaxCategory({ kind: "Material", taxable: true, taxCategory: "BOGUS" }), "RETAIL", "unknown = not set = the default");
  assert.equal(validTaxCategory(" retail "), "RETAIL");
  assert.equal(validTaxCategory("CONTRACTING"), null, "not a Service line category");
});

test("category: a warranty-billed job is WARRANTY on every line except Material / Equipment explicitly set RETAIL", () => {
  for (const billToType of ["Internal Warranty", "Manufacturer"]) {
    const ctx = { billToType };
    assert.equal(effectiveTaxCategory({ kind: "Labor" }, ctx), "WARRANTY");
    assert.equal(effectiveTaxCategory({ kind: "Material", taxable: true }, ctx), "WARRANTY", "a DEFAULT retail material is warranty work");
    assert.equal(effectiveTaxCategory({ kind: "Material", taxCategory: "RETAIL" }, ctx), "RETAIL", "explicitly Retail stays Retail");
    assert.equal(effectiveTaxCategory({ kind: "Equipment", taxCategory: "RETAIL" }, ctx), "RETAIL", "Equipment is treated like Material (2026-12-08)");
    assert.equal(effectiveTaxCategory({ kind: "Equipment" }, ctx), "WARRANTY", "a DEFAULT retail equipment line is warranty work");
    assert.equal(effectiveTaxCategory({ kind: "Labor", taxCategory: "RETAIL" }, ctx), "WARRANTY", "the exception is material kinds only");
    assert.equal(effectiveTaxCategory({ kind: "Fee", taxCategory: "RETAIL" }, ctx), "WARRANTY");
    assert.equal(effectiveTaxCategory({ kind: "Material", taxCategory: "SOLAR" }, ctx), "WARRANTY");
  }
  assert.equal(effectiveTaxCategory({ kind: "Material", taxable: true }, { billToType: "Leasing Partner" }), "RETAIL");
});

// --- rates by date ------------------------------------------------------------------------
test("rateAsOf: the latest start on or before the date; none before the first", () => {
  const s = ROWS.rates[0].schedule;
  assert.deepEqual(rateAsOf(s, "2026-10-31"), { start: "2025-07-01", rate: 2.8 });
  assert.deepEqual(rateAsOf(s, "2026-11-01"), { start: "2026-11-01", rate: 3.3 });
  assert.deepEqual(rateAsOf(s, new Date("2026-11-02T03:00:00Z")), { start: "2026-11-01", rate: 3.3 });
  assert.equal(rateAsOf(s, "2020-12-31"), null);
  assert.equal(rateAsOf([], "2026-01-01"), null);
});

test("category rate = Σ taxes in BOTH the zone and the category, as of the date (Acumatica's rule, no RETAIL special case)", () => {
  const phx = T.zones.get("08PHOENIXR");
  assert.equal(categoryRate({ zone: phx, categoryId: "RETAIL", tables: T, date: "2026-10-15" }).rate, 9.1);
  assert.equal(categoryRate({ zone: phx, categoryId: "RETAIL", tables: T, date: "2026-11-01" }).rate, 9.6);
  assert.equal(categoryRate({ zone: phx, categoryId: "LABSERV", tables: T, date: "2026-10-15" }).rate, 0);
  assert.equal(categoryRate({ zone: phx, categoryId: "RESALE", tables: T, date: "2026-10-15" }).rate, 0, "a category with no taxes is 0%");
  assert.equal(categoryRate({ zone: phx, categoryId: "CONTRACTING", tables: T, date: "2026-10-15" }).rate, 0, "the zone does not carry the contracting tax");
  // Dewey-Humboldt carries 14DHRT, but no category includes it: Acumatica never charges it, nor do we.
  const dh = T.zones.get("14DEWEYHUR");
  assert.equal(categoryRate({ zone: dh, categoryId: "RETAIL", tables: T, date: "2026-10-15" }).rate, 6.35);
  assert.deepEqual(zoneCategoryRates({ zone: phx, tables: T, date: "2026-10-15" }), { RETAIL: 9.1, LABSERV: 0, SOLAR: 0, WARRANTY: 0, RESALE: 0, CONTRACTING: 0 });
  assert.equal(headlineRate({ zone: phx, tables: T, date: "2026-10-15" }), 9.1);
  assert.equal(zoneLabel("Coconino County  - Retail"), "Coconino County");
  assert.equal(zoneLabel("Coolidge -Retail"), "Coolidge");
  assert.equal(zoneLabel("Wilcox Retail"), "Wilcox");
});

test("exclude_listed (Acumatica's \"Exclude Listed Taxes\"): off = the listed taxes; on = every zone tax EXCEPT the listed ones", () => {
  const X = tablesFromRows({
    ...ROWS,
    categories: [
      ...ROWS.categories,
      { category_id: "NOTCITY", tax_ids: ["08PHXRT"], exclude_listed: true },        // everything but the city tax
      { category_id: "ALLBUT0", tax_ids: [], exclude_listed: true },                 // nothing listed → every zone tax
      { category_id: "ONLYCITY", tax_ids: ["08PHXRT"], exclude_listed: false },      // the plain mode, same list
    ],
  });
  const phx = X.zones.get("08PHOENIXR");
  assert.equal(X.categories.get("NOTCITY").excludeListed, true);
  assert.equal(X.categories.get("RETAIL").excludeListed, false, "a row without the column is the plain mode");
  // Phoenix carries 08PHXRT 2.8 + 08MCORT 6.3 + three 0% taxes on 2026-10-15
  assert.equal(categoryRate({ zone: phx, categoryId: "ONLYCITY", tables: X, date: "2026-10-15" }).rate, 2.8);
  const notCity = categoryRate({ zone: phx, categoryId: "NOTCITY", tables: X, date: "2026-10-15" });
  assert.equal(notCity.rate, 6.3);
  assert.deepEqual(notCity.components.map((c) => c.taxId), ["08MCORT", "LABSERVE", "SOLAR", "WARRANTY"]);
  assert.equal(categoryRate({ zone: phx, categoryId: "ALLBUT0", tables: X, date: "2026-10-15" }).rate, 9.1);
  // a tax the zone does not carry is never charged, in either mode
  const dh = X.zones.get("14DEWEYHUR");
  assert.equal(categoryRate({ zone: dh, categoryId: "NOTCITY", tables: X, date: "2026-10-15" }).rate, 8.35, "14YACRT 6.35 + 14DHRT 2 + LABSERVE 0");
  assert.equal(categoryRate({ zone: dh, categoryId: "ONLYCITY", tables: X, date: "2026-10-15" }).rate, 0);
  // the builder carries the flag from Acumatica's ExcludeListedTaxes
  const built = buildTaxTableRows({
    zones: [],
    taxes: [],
    categories: [
      { TaxCategoryID: { value: "EXC" }, ExcludeListedTaxes: { value: true }, Details: [{ TaxID: { value: "A" } }] },
      { TaxCategoryID: { value: "INC" }, ExcludeListedTaxes: { value: false }, Details: [] },
    ],
  }, { tenant: "t", today: "2026-12-08" });
  assert.deepEqual(built.categories.map((c) => [c.category_id, c.exclude_listed]), [["EXC", true], ["INC", false]]);
  assert.equal(tablesFromRows({ categories: built.categories }).categories.get("EXC").excludeListed, true);
});

// Harmon's live NONTAXABLE, copied 2026-12-08: { tax_ids: ["OTHER NT"], exclude_listed: false }, OTHER NT 0% since 2021.
// OTHER NT sits only on contracting zones; retail zones (the only ones a service job matches) do not carry it.
const NT = tablesFromRows({
  zones: [...ROWS.zones, { zone_code: "08MESAC", description: "Mesa - Contracting", is_retail: false, tax_ids: ["08MESACO", "OTHER NT"] }],
  rates: [...ROWS.rates, { tax_id: "OTHER NT", description: "Other - Non-Taxable", schedule: [{ start: "2021-01-01", rate: 0 }] }, { tax_id: "08MESACO", schedule: [{ start: "2021-01-01", rate: 1.75 }] }],
  categories: [...ROWS.categories, { category_id: "NONTAXABLE", description: "Non-Taxable - Other (Contracting)", tax_ids: ["OTHER NT"], exclude_listed: false }],
  aliases: [],
});

test("NONTAXABLE (2026-12-08): 0% in a retail zone (no shared tax) and in a contracting zone that lists OTHER NT", () => {
  for (const code of ["08PHOENIXR", "08MARICOPR", "14DEWEYHUR", "08MESAC"]) {
    for (const date of ["2026-10-15", "2026-12-08", "2027-06-01"]) {
      assert.equal(categoryRate({ zone: NT.zones.get(code), categoryId: "NONTAXABLE", tables: NT, date }).rate, 0, `${code} ${date}`);
    }
  }
  assert.deepEqual(categoryRate({ zone: NT.zones.get("08MESAC"), categoryId: "NONTAXABLE", tables: NT, date: "2026-12-08" }).components, [{ taxId: "OTHER NT", rate: 0, start: "2021-01-01" }]);
  // a tenant without the category (the demo) is 0% too
  assert.equal(categoryRate({ zone: T.zones.get("08PHOENIXR"), categoryId: "NONTAXABLE", tables: T, date: "2026-12-08" }).rate, 0);
});

test("math: an Equipment Rental line in a taxable zone pays $0 tax beside a taxed Material line", () => {
  const ctx = { categoryRates: zoneCategoryRates({ zone: NT.zones.get("08PHOENIXR"), tables: NT, date: "2026-10-15" }), billToType: "Customer" };
  const lines = [
    { Id: "R1", Kind__c: "Equipment Rental", Quantity__c: 2, Unit_Price__c: 250, Stage__c: "Approved" }, // 500 NONTAXABLE (default)
    { Id: "M1", Kind__c: "Material", Quantity__c: 1, Unit_Price__c: 100, Stage__c: "Approved" },          // 100 RETAIL at 9.1%
  ];
  const t = computeTotals(lines.map(lineFromRecord), estimateFromRecord({}, ctx));
  assert.equal(t.materialSubtotal, 600, "a rental counts with Material");
  assert.equal(t.taxAmount, 9.1);
  assert.deepEqual(t.taxByCategory.NONTAXABLE, { base: 500, rate: 0, tax: 0 });
  const r1 = t.lineTotals.find((l) => l.id === "R1");
  assert.equal(r1.taxCategory, "NONTAXABLE");
  assert.equal(r1.taxRate, 0);
});

// --- the math on a mixed invoice ------------------------------------------------------------
const MIXED = [
  { Id: "L1", Kind__c: "Labor", Quantity__c: 2, Unit_Price__c: 150, Taxable__c: false, Stage__c: "Approved" },                       // 300 LABSERV
  { Id: "L2", Kind__c: "Material", Quantity__c: 1, Unit_Price__c: 200, Taxable__c: true, Stage__c: "Approved" },                     // 200 RETAIL (default)
  { Id: "L3", Kind__c: "Material", Quantity__c: 1, Unit_Price__c: 1000, Taxable__c: false, Tax_Category__c: "SOLAR", Stage__c: "Approved" }, // 1000 SOLAR (item default)
  { Id: "L4", Kind__c: "Fee", Quantity__c: 1, Unit_Price__c: 50, Taxable__c: false, Stage__c: "Approved" },                          // 50 LABSERV
  { Id: "L5", Kind__c: "Material", Quantity__c: 4, Unit_Price__c: 12.5, Taxable__c: false, Tax_Category__c: "RETAIL", Stage__c: "Approved" }, // 50 RETAIL (explicit)
  { Id: "L6", Kind__c: "Material", Quantity__c: 1, Unit_Price__c: 999, Taxable__c: true, Stage__c: "Removed" },                      // ignored
];
const phxOn = (date, billToType = "Customer") => ({ categoryRates: zoneCategoryRates({ zone: T.zones.get("08PHOENIXR"), tables: T, date }), billToType });

test("math on a mixed invoice: only lines whose category carries a zone tax are taxed, at that rate, on the date", () => {
  const t = computeTotals(MIXED.map(lineFromRecord), estimateFromRecord({}, phxOn("2026-10-15")));
  assert.equal(t.subtotal, 1600);
  assert.equal(t.taxableValue, 250, "RETAIL 200 + 50; labor, fee and solar untaxed");
  assert.equal(t.taxAmount, 22.75, "250 × 9.1%");
  assert.equal(t.total, 1622.75);
  assert.deepEqual(t.taxByCategory.RETAIL, { base: 250, rate: 9.1, tax: 22.75 });
  assert.deepEqual(t.taxByCategory.SOLAR, { base: 1000, rate: 0, tax: 0 });
  assert.deepEqual(t.lineTotals.map((l) => l.taxCategory), ["LABSERV", "RETAIL", "SOLAR", "LABSERV", "RETAIL"]);
  // The same invoice issued on Nov 1 pays the new city rate.
  assert.equal(computeTotals(MIXED.map(lineFromRecord), estimateFromRecord({}, phxOn("2026-11-01"))).taxAmount, 24, "250 × 9.6%");
});

test("math: a discount is shared proportionally before tax; a warranty job taxes only the explicit Retail material", () => {
  const disc = computeTotals(MIXED.map(lineFromRecord), estimateFromRecord({ Discount_Scope__c: "Both", Discount_Type__c: "Amount", Discount_Value__c: 160 }, phxOn("2026-10-15")));
  // net 1440 of 1600 → taxable 250 × 0.9 = 225 × 9.1% = 20.475 → 20.48
  assert.equal(disc.taxAmount, 20.48);
  const warranty = computeTotals(MIXED.map(lineFromRecord), estimateFromRecord({}, phxOn("2026-10-15", "Manufacturer")));
  assert.equal(warranty.taxableValue, 50, "L5 is the only explicitly-Retail material");
  assert.equal(warranty.taxAmount, 4.55);
});

test("math: an unresolved zone (a context with no rates) taxes nothing; no context at all is the pre-D-083 rule", () => {
  const unresolved = computeTotals(MIXED.map(lineFromRecord), estimateFromRecord({ Tax_Rate__c: 8.6 }, { categoryRates: {}, billToType: null }));
  assert.equal(unresolved.taxAmount, 0, "never the old typed rate once the zone decides");
  const legacy = computeTotals(MIXED.map(lineFromRecord), estimateFromRecord({ Tax_Rate__c: 10 }));
  assert.equal(legacy.taxAmount, 20, "Taxable__c lines (L2 only) × the stored rate");
});

// --- the estimate's tax context ----------------------------------------------------------------
function fakeSf(rows) {
  const queries = [];
  return {
    queries,
    sfQuery: async (soql) => {
      queries.push(soql);
      const obj = soql.match(/FROM (\w+)/)[1];
      return rows[obj] ?? [];
    },
  };
}
const esc = (s) => String(s).replace(/'/g, "\\'");

test("tax context: the job's zone decides; a blank job zone is unresolved even when the city would match", async () => {
  const sf = fakeSf({ Sundial_Service_Job__c: [{ Id: "J1", Tax_Zone_Code__c: "08PHOENIXR", Bill_To_Type__c: "Manufacturer" }] });
  const ctx = await estimateTaxContext({ est: { Id: "E1", Service_Job__c: "J1", Sundial_Customer__c: "C1" }, tenantId: "T", tenantSlug: "harmon", date: "2026-11-02", sfQuery: sf.sfQuery, soqlEscapeString: esc, loadTables: async () => T });
  assert.equal(ctx.matched, true);
  assert.equal(ctx.source, "job");
  assert.equal(ctx.label, "Phoenix");
  assert.equal(ctx.rate, 9.6);
  assert.equal(ctx.billToType, "Manufacturer");
  const blank = fakeSf({ Sundial_Service_Job__c: [{ Id: "J1", Tax_Zone_Code__c: null }], Sundial_Customer__c: [{ Id: "C1", City__c: "Phoenix" }] });
  const b = await estimateTaxContext({ est: { Id: "E1", Service_Job__c: "J1", Sundial_Customer__c: "C1" }, tenantId: "T", tenantSlug: "harmon", sfQuery: blank.sfQuery, soqlEscapeString: esc, loadTables: async () => T });
  assert.equal(b.matched, false);
  assert.equal(b.reason, "JOB_ZONE_BLANK");
  assert.ok(!blank.queries.some((q) => q.includes("Sundial_Customer__c")), "the city is not re-guessed once a job exists");
});

test("tax context: no job → the customer's city; a template has none; an invoiced estimate reads at its invoice's issue date", async () => {
  const sf = fakeSf({ Sundial_Customer__c: [{ Id: "C1", City__c: "Laveen" }] });
  const c = await estimateTaxContext({ est: { Id: "E1", Sundial_Customer__c: "C1" }, tenantId: "T", tenantSlug: "harmon", now: new Date("2026-10-15T12:00:00Z"), sfQuery: sf.sfQuery, soqlEscapeString: esc, loadTables: async () => T });
  assert.equal(c.source, "customer");
  assert.equal(c.zoneCode, "08PHOENIXR");
  assert.equal(c.rate, 9.1);
  const tpl = await estimateTaxContext({ est: { Id: "E2", Is_Template__c: true }, tenantId: "T", tenantSlug: "harmon", sfQuery: sf.sfQuery, soqlEscapeString: esc, loadTables: async () => T });
  assert.equal(tpl.reason, "TEMPLATE");
  const inv = fakeSf({ Sundial_Service_Job__c: [{ Id: "J1", Tax_Zone_Code__c: "08PHOENIXR" }], Sundial_Service_Invoice__c: [{ Issued_At__c: "2026-10-20T17:00:00Z" }] });
  const frozen = await estimateTaxContext({ est: { Id: "E1", Status__c: "Invoiced", Service_Job__c: "J1" }, tenantId: "T", tenantSlug: "harmon", now: new Date("2026-11-05T12:00:00Z"), sfQuery: inv.sfQuery, soqlEscapeString: esc, loadTables: async () => T });
  assert.equal(frozen.rate, 9.1, "issued in October: October's rate, even read in November");
});

// --- Acumatica → rows ----------------------------------------------------------------------------
const val = (value) => ({ value });
const RAW = {
  zones: [
    { TaxZoneID: val("08PHOENIXR"), Description: val("Phoenix - Retail"), ApplicableTaxes: [{ TaxID: val("08PHXRT") }, { TaxID: val("08MCORT") }, { TaxID: val("LABSERVE") }] },
    { TaxZoneID: val("08MARICOPR"), Description: val("Maricopa County - Retail"), ApplicableTaxes: [{ TaxID: val("08MCORT") }] },
    { TaxZoneID: val("02SIERRAVR"), Description: val("Sierra Vista Retail"), ApplicableTaxes: [{ TaxID: val("02COCRT") }, { TaxID: val("02SIERRAVISTR") }] },
    { TaxZoneID: val("12APACHEJR"), Description: val("Apache Junction - Retail"), ApplicableTaxes: [{ TaxID: val("12AJRT") }, { TaxID: val("12PNCC") }] },
    { TaxZoneID: val("08PHOENIXC"), Description: val("Phoenix - Contracting"), ApplicableTaxes: [{ TaxID: val("08PHXCO") }] },
  ],
  taxes: [
    { TaxID: val("08PHXRT"), Description: val("Phoenix Retail"), TaxSchedule: [{ StartDate: val("2025-07-01T00:00:00+00:00"), TaxRate: val(2.8) }, { StartDate: val("2021-01-01T00:00:00+00:00"), TaxRate: val(2.3) }] },
    { TaxID: val("08MCORT"), Description: val("Maricopa County Retail"), TaxSchedule: [{ StartDate: val("2021-01-01T00:00:00+00:00"), TaxRate: val(6.3) }] },
    { TaxID: val("LABSERVE"), Description: val("Labor/Services - Exempt"), TaxSchedule: [{ StartDate: val("2021-01-01T00:00:00+00:00"), TaxRate: val(0) }] },
    { TaxID: val("02COCRT"), Description: val("Cochise County Retail"), TaxSchedule: [{ StartDate: val("2021-01-01T00:00:00+00:00"), TaxRate: val(6.6) }] },
    { TaxID: val("02SIERRAVISTR"), Description: val("Sierra Vista Retail"), TaxSchedule: [{ StartDate: val("2015-01-30T00:00:00+00:00"), TaxRate: val(1.95) }] },
    { TaxID: val("12AJRT"), Description: val("Apache Junction Retail"), TaxSchedule: [{ StartDate: val("2021-01-01T00:00:00+00:00"), TaxRate: val(2.4) }] },
    { TaxID: val("12PNCC"), Description: val("Pinal County Contracting"), TaxSchedule: [{ StartDate: val("2021-01-01T00:00:00+00:00"), TaxRate: val(4.355) }] },
    { TaxID: val("08PHXCO"), Description: val("Phoenix Contracting"), TaxSchedule: [{ StartDate: val("2021-01-01T00:00:00+00:00"), TaxRate: val(1.82) }] },
  ],
  categories: [
    { TaxCategoryID: val("RETAIL"), Description: val("Taxable Retail"), Active: val(true), ExcludeListedTaxes: val(false), Details: [{ TaxID: val("08PHXRT") }, { TaxID: val("08MCORT") }, { TaxID: val("02COCRT") }, { TaxID: val("12AJRT") }] },
    { TaxCategoryID: val("LABSERV"), Description: val("Labor/Services - Exempt (Retail)"), Active: val(true), Details: [{ TaxID: val("LABSERVE") }] },
    { TaxCategoryID: val("CONTRACTING"), Description: val("Contracting - Taxable"), Active: val(true), Details: [{ TaxID: val("12PNCC") }, { TaxID: val("08PHXCO") }] },
  ],
};
const CITY_MAP = { PHOENIX: "08PHOENIXR", "SIERRA VISTA": "02SIERRAVR", "APACHE JUNCTION": "12APACHEJR", "PHX": "08PHOENIXR" };

test("builder: rows exactly as Acumatica holds them — schedules sorted, city_key from the map, county zones keyless, extra spellings become aliases", () => {
  const b = buildTaxTableRows(RAW, { tenant: "harmon", today: "2026-10-15", syncedAt: "2026-10-15T12:00:00Z", cityMap: CITY_MAP });
  const phx = b.zones.find((z) => z.zone_code === "08PHOENIXR");
  assert.equal(phx.city_key, "PHOENIX");
  assert.equal(phx.county, "Maricopa");
  assert.equal(phx.combined_rate, 9.1);
  assert.equal(phx.effective_from, "2025-07-01");
  assert.deepEqual(phx.tax_ids, ["08PHXRT", "08MCORT", "LABSERVE"]);
  assert.equal(phx.is_retail, true);
  const county = b.zones.find((z) => z.zone_code === "08MARICOPR");
  assert.equal(county.city_key, null);
  assert.equal(county.county, "Maricopa");
  assert.equal(b.zones.find((z) => z.zone_code === "08PHOENIXC").is_retail, false);
  assert.equal(b.zones.find((z) => z.zone_code === "02SIERRAVR").combined_rate, 6.6, "copied exactly: the city tax is in no category, so it is not in the rate");
  assert.deepEqual(b.rates.find((r) => r.tax_id === "08PHXRT").schedule, [{ start: "2021-01-01", rate: 2.3 }, { start: "2025-07-01", rate: 2.8 }]);
  assert.deepEqual(b.categories.find((c) => c.category_id === "CONTRACTING").tax_ids, ["08PHXCO", "12PNCC"]);
  assert.deepEqual(b.aliases, [{ tenant: "harmon", alias_key: "PHX", zone_code: "08PHOENIXR", note: "spelling from lib/acumatica-tax-zones.js" }]);
});

test("builder drift: a retail city tax in no category, and a contracting tax on a retail zone, are flagged every run", () => {
  const { drift } = buildTaxTableRows(RAW, { tenant: "harmon", today: "2026-10-15", cityMap: CITY_MAP });
  assert.deepEqual(drift.cityTaxNotRetail.map((x) => [x.zone, x.taxId]), [["02SIERRAVR", "02SIERRAVISTR"]]);
  assert.deepEqual(drift.contractingTaxOnRetail.map((x) => [x.zone, x.taxId]), [["12APACHEJR", "12PNCC"]]);
  assert.deepEqual(drift.unmappedRetail, []);
});

test("sync: upserts the four tables, prunes what Acumatica dropped, and refuses to prune on a partial pull", async () => {
  const calls = [];
  const existing = { sundial_tax_zones: Array.from({ length: 4 }, (_, i) => ({ zone_code: `Z${i}` })) };
  const supabase = {
    from: (table) => ({
      upsert: async (rows, opts) => (calls.push(["upsert", table, rows.length, opts.onConflict]), { error: null }),
      select: () => ({ eq: async () => ({ data: existing[table] ?? [], error: null }) }),
      delete: () => ({ eq: () => ({ not: (col, op, list) => ({ select: async () => (calls.push(["delete", table, col, op, list.length > 2]), { data: [{}], error: null }) }) }) }),
    }),
  };
  const r = await syncTaxTables({ supabase, tenant: "harmon", raw: RAW, today: "2026-10-15" });
  assert.equal(r.zones, 5);
  // Aliases too: the real city map points Waddell, Wittmann, … at Maricopa County (in RAW).
  assert.deepEqual(calls.filter((c) => c[0] === "upsert").map((c) => c[1]), ["sundial_tax_rates", "sundial_tax_categories", "sundial_tax_zones", "sundial_tax_zone_aliases"]);
  assert.equal(calls.filter((c) => c[0] === "delete").length, 3, "zones, rates and categories pruned");
  // A pull with far fewer zones than are stored never prunes.
  calls.length = 0;
  existing.sundial_tax_zones = Array.from({ length: 140 }, (_, i) => ({ zone_code: `Z${i}` }));
  await syncTaxTables({ supabase, tenant: "harmon", raw: RAW, today: "2026-10-15" });
  assert.equal(calls.filter((c) => c[0] === "delete").length, 0);
  await assert.rejects(syncTaxTables({ supabase, tenant: "harmon", raw: { zones: [], taxes: [], categories: [] } }), /no tax zones/);
});

// --- the backfill planner ---------------------------------------------------------------------
import { cityFromAddressLine, planJobZones } from "./tax-zones.js";

test("backfill: the city is read from the END of the service address, a comma in the street is harmless", () => {
  assert.equal(cityFromAddressLine("123 N Main St, Phoenix, AZ, 85001"), "Phoenix");
  assert.equal(cityFromAddressLine("123 N Main St, Unit 4, Sun City, Arizona, 85351"), "Sun City");
  assert.equal(cityFromAddressLine("9 Ash Ct, Mesa, AZ 85201"), "Mesa");
  assert.equal(cityFromAddressLine("9 Ash Ct, Laveen"), "Laveen");
  assert.equal(cityFromAddressLine("9 Ash Ct"), null);
  assert.equal(cityFromAddressLine("AZ, 85001"), null);
  assert.equal(cityFromAddressLine(null), null);
});

test("backfill plan: open + blank only; exact matches (city or alias) planned, everything else listed with its reason", () => {
  const jobs = [
    { Id: "J1", Name: "SVC-1", Status__c: "Scheduled", Address_at_Creation__c: "1 A St, Phoenix, AZ, 85001", Customer_Name_at_Creation__c: "Ann" },
    { Id: "J2", Name: "SVC-2", Status__c: "New", Address_at_Creation__c: "2 B St, Sun City West, AZ, 85375", Customer_Name_at_Creation__c: "Bo" },
    { Id: "J3", Name: "SVC-3", Status__c: "Ready to Bill", Address_at_Creation__c: "3 C St, Nowhere, AZ, 85000", Customer_Name_at_Creation__c: "Cy" },
    { Id: "J4", Name: "SVC-4", Status__c: "Invoiced", Address_at_Creation__c: null, Sundial_Customer__r: { City__c: "laveen" }, Customer_Name_at_Creation__c: "Di" },
    { Id: "J5", Name: "SVC-5", Status__c: "Paid", Address_at_Creation__c: "5 E St, Phoenix, AZ, 85001" },
    { Id: "J6", Name: "SVC-6", Status__c: "Closed", Address_at_Creation__c: "6 F St, Phoenix, AZ, 85001" },
    { Id: "J7", Name: "SVC-7", Status__c: "Cancelled", Address_at_Creation__c: "7 G St, Phoenix, AZ, 85001" },
    { Id: "J8", Name: "SVC-8", Status__c: "Scheduled", Tax_Zone_Code__c: "08MARICOPR", Address_at_Creation__c: "8 H St, Phoenix, AZ, 85001" },
    { Id: "J9", Name: "SVC-9", Status__c: "Scheduled", Address_at_Creation__c: "", Customer_Name_at_Creation__c: "Ed" },
  ];
  const p = planJobZones(jobs, T);
  assert.deepEqual(p.matched.map((m) => [m.number, m.zoneCode, m.via, m.source]), [
    ["SVC-1", "08PHOENIXR", "city", "service address"],
    ["SVC-2", "08MARICOPR", "alias", "service address"],
    ["SVC-4", "08PHOENIXR", "alias", "customer city"],
  ]);
  assert.deepEqual(p.unmatched.map((u) => [u.number, u.customer, u.city, u.reason]), [["SVC-3", "Cy", "Nowhere", "UNMATCHED"], ["SVC-9", "Ed", null, "NO_CITY"]]);
  assert.equal(p.skipped, 4, "Paid / Closed / Cancelled and an already-zoned job are never touched");
});

// --- the city map (lib/acumatica-tax-zones.js) ----------------------------------------------------
import { lookupTaxZone, RAW_TAX_ZONES } from "./acumatica-tax-zones.js";

test("city map: \"Lake Havasu City\" (the real name) is the same zone as \"Lake Havasu\" — in the push and, as an alias row, in the resolver", () => {
  assert.equal(lookupTaxZone("Lake Havasu City").zone, "09LAKEHAVR");
  assert.equal(lookupTaxZone("lake havasu city,").zone, "09LAKEHAVR");
  assert.equal(lookupTaxZone("Lake Havasu").zone, "09LAKEHAVR");
  const raw = { zones: [{ TaxZoneID: { value: "09LAKEHAVR" }, Description: { value: "Lake Havasu - Retail" }, ApplicableTaxes: [] }], taxes: [], categories: [] };
  const b = buildTaxTableRows(raw, { tenant: "harmon", today: "2026-10-15", cityMap: RAW_TAX_ZONES });
  assert.equal(b.zones[0].city_key, "LAKE HAVASU", "the first spelling is the zone's city");
  assert.deepEqual(b.aliases.map((a) => [a.alias_key, a.zone_code]), [["LAKE HAVASU CITY", "09LAKEHAVR"]]);
  const t = tablesFromRows({ zones: b.zones, aliases: b.aliases });
  assert.equal(resolveTaxZoneIn(t, "Lake Havasu City").zone.code, "09LAKEHAVR");
});

// --- Julie's county aliases (2026-11-04) -----------------------------------------------------
import { stillBlankJobs, newZonesAvailable, logNewZones } from "./tax-zones.js";

// The three county-only retail zones, as Acumatica holds them (verified in
// sundial_tax_zones 2026-11-04), plus a city zone so the map's first-city rule still runs.
const COUNTY_RAW = {
  zones: [
    { TaxZoneID: { value: "12PINALCOR" }, Description: { value: "Pinal County - Retail" }, ApplicableTaxes: [] },
    { TaxZoneID: { value: "08MARICOPR" }, Description: { value: "Maricopa County - Retail" }, ApplicableTaxes: [] },
    { TaxZoneID: { value: "14YAVAPAIR" }, Description: { value: "Yavapai County - Retail" }, ApplicableTaxes: [] },
    { TaxZoneID: { value: "08PHOENIXR" }, Description: { value: "Phoenix - Retail" }, ApplicableTaxes: [] },
  ],
  taxes: [],
  categories: [],
};
const COUNTY_BUILT = buildTaxTableRows(COUNTY_RAW, { tenant: "harmon", today: "2026-11-04", cityMap: RAW_TAX_ZONES });
const COUNTY_TABLES = tablesFromRows({ zones: COUNTY_BUILT.zones, aliases: COUNTY_BUILT.aliases });

for (const [city, code] of [
  ["Arizona City", "12PINALCOR"],
  ["Waddell", "08MARICOPR"],
  ["Wittmann", "08MARICOPR"],
  ["New River", "08MARICOPR"],
  ["Sun Lakes", "08MARICOPR"],
  ["Morristown", "08MARICOPR"],
  ["Black Canyon City", "14YAVAPAIR"],
  ["Lake Montezuma", "14YAVAPAIR"],
]) {
  test(`alias (Julie, 2026-11-04): ${city} → ${code}, in the push map and through the resolver`, () => {
    assert.equal(RAW_TAX_ZONES[city.toUpperCase()], code, "keyed upper-case");
    assert.equal(lookupTaxZone(` ${city.toLowerCase()} `).zone, code);
    const r = resolveTaxZoneIn(COUNTY_TABLES, city);
    assert.equal(r.matched, true);
    assert.equal(r.via, "alias");
    assert.equal(r.zone.code, code);
  });
}

test("builder: EVERY city pointing at a county zone is an alias — a county's first (or only) city is not dropped", () => {
  const pinal = COUNTY_BUILT.aliases.filter((a) => a.zone_code === "12PINALCOR").map((a) => a.alias_key);
  assert.deepEqual(pinal, ["ARIZONA CITY"], "Arizona City is Pinal County's only city in the map");
  assert.equal(COUNTY_BUILT.zones.find((z) => z.zone_code === "12PINALCOR").city_key, null);
  assert.equal(COUNTY_BUILT.zones.find((z) => z.zone_code === "08PHOENIXR").city_key, "PHOENIX");
  assert.ok(!COUNTY_BUILT.aliases.some((a) => a.alias_key === "PHOENIX"), "a city zone's own city_key is never also an alias");
});

test("San Tan Valley is NOT aliased to a county — unmatched until Acumatica has its own zone", () => {
  assert.equal(RAW_TAX_ZONES["SAN TAN VALLEY"], undefined);
  assert.equal(lookupTaxZone("San Tan Valley").matched, false);
  assert.equal(resolveTaxZoneIn(COUNTY_TABLES, "San Tan Valley").reason, "UNMATCHED");
});

test("new zone available: a retail city zone the map has no city for is reported; mapped, county, contracting and reservation zones never are", () => {
  const zones = [
    { zone_code: "12SANTANVR", description: "San Tan Valley - Retail", is_retail: true },
    { zone_code: "08PHOENIXR", description: "Phoenix - Retail", is_retail: true },
    { zone_code: "12PINALCOR", description: "Pinal County - Retail", is_retail: true },
    { zone_code: "12SANTANVC", description: "San Tan Valley - Contracting", is_retail: false },
    { zone_code: "08GRICR", description: "GRIC - Retail", is_retail: true },
    { zone_code: "02WILCOXR", description: "Wilcox - Retail", is_retail: true },
  ];
  assert.deepEqual(newZonesAvailable(zones), [{ code: "12SANTANVR", label: "San Tan Valley" }]);
  const lines = [];
  logNewZones(newZonesAvailable(zones), (m) => lines.push(m));
  assert.deepEqual(lines, ["new zone available: San Tan Valley 12SANTANVR"]);
  // Once the alias is added the notice stops.
  assert.deepEqual(newZonesAvailable(zones, { ...RAW_TAX_ZONES, "SAN TAN VALLEY": "12SANTANVR" }), []);
  // And the builder carries it out to the refresh / seed.
  const b = buildTaxTableRows({ zones: [{ TaxZoneID: { value: "12SANTANVR" }, Description: { value: "San Tan Valley - Retail" }, ApplicableTaxes: [] }], taxes: [], categories: [] }, { tenant: "harmon", today: "2026-11-04" });
  assert.deepEqual(b.newZones, [{ code: "12SANTANVR", label: "San Tan Valley" }]);
});

test("backfill never overwrites a hand-picked zone: only jobs still open AND blank on the fresh re-read are written", () => {
  const matched = [
    { id: "J1", number: "SVC-1", zoneCode: "08PHOENIXR" },
    { id: "J2", number: "SVC-2", zoneCode: "08MARICOPR" },
    { id: "J3", number: "SVC-3", zoneCode: "08MARICOPR" },
    { id: "J4", number: "SVC-4", zoneCode: "14YAVAPAIR" },
    { id: "J5", number: "SVC-5", zoneCode: "12PINALCOR" },
  ];
  const fresh = [
    { Id: "J1", Status__c: "Scheduled", Tax_Zone_Code__c: null },
    { Id: "J2", Status__c: "Scheduled", Tax_Zone_Code__c: "08PHOENIXR" }, // the office picked one by hand
    { Id: "J3", Status__c: "Paid", Tax_Zone_Code__c: null }, // closed since the plan
    { Id: "J5", Status__c: "New", Tax_Zone_Code__c: "" },
    // J4 is gone (deleted / another tenant)
  ];
  const { write, nowSet } = stillBlankJobs(matched, fresh);
  assert.deepEqual(write.map((m) => m.id), ["J1", "J5"]);
  assert.deepEqual(nowSet.map((m) => m.id), ["J2", "J3", "J4"]);
});
