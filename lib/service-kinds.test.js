import test from "node:test";
import assert from "node:assert/strict";
import { KINDS, MATERIAL_KINDS, BUNDLE_KINDS, DEFAULT_TAX_CATEGORY_BY_KIND, normalizeKind, isKind, isMaterialKind, isBundleKind, bundleParts, defaultTaxCategoryForKind } from "./service-kinds.js";
import { MATERIAL_KINDS as RETAIL_DEFAULT_KINDS } from "./line-tax-backfill.js";
import { TAX_CATEGORIES, effectiveTaxCategory, lineTaxable } from "./tax-zones.js";
import { APPROVAL_METHODS, OFFICE_APPROVAL_METHODS, CUSTOMER_APPROVAL_METHOD, CLUB_BOOKING_APPROVAL_METHOD, isCustomerApproval } from "./approval-methods.js";

test("kinds: Labor / Material / Equipment / Equipment Rental / Fee; Product is gone but resolves to Equipment", () => {
  assert.deepEqual([...KINDS], ["Labor", "Material", "Equipment", "Equipment Rental", "Fee"]);
  assert.ok(!KINDS.includes("Product"));
  assert.equal(normalizeKind("Product"), "Equipment");
  assert.equal(normalizeKind("Labor"), "Labor");
  assert.equal(normalizeKind(null), null);
  assert.equal(isKind("Product"), true);
  assert.equal(isKind("Rental"), false);
});

test("kinds: Equipment is material and RETAIL by default; Fee / Labor are LABSERV; every kind has a default", () => {
  assert.deepEqual([...MATERIAL_KINDS], ["Material", "Equipment", "Equipment Rental"]);
  assert.equal(isMaterialKind("Equipment"), true);
  assert.equal(isMaterialKind("Fee"), false);
  assert.equal(defaultTaxCategoryForKind("Equipment"), "RETAIL");
  assert.equal(defaultTaxCategoryForKind("Fee"), "LABSERV");
  assert.equal(defaultTaxCategoryForKind(undefined), "LABSERV");
  for (const k of KINDS) {
    assert.ok(DEFAULT_TAX_CATEGORY_BY_KIND[k], `${k} has a default category`);
    assert.ok(TAX_CATEGORIES.includes(DEFAULT_TAX_CATEGORY_BY_KIND[k]), `${k}'s default is a real category`);
  }
  assert.deepEqual([...RETAIL_DEFAULT_KINDS], ["Material", "Equipment"], "the backfill reads the RETAIL-default kinds");
});

test("approval methods (2026-12-08): Online = the public page only; the office has three; a club booking is its own value", () => {
  assert.equal(CUSTOMER_APPROVAL_METHOD, "Online");
  assert.equal(CLUB_BOOKING_APPROVAL_METHOD, "Online Booking");
  assert.deepEqual([...OFFICE_APPROVAL_METHODS], ["Verbal", "Signed", "Deposit Paid"]);
  assert.ok(!OFFICE_APPROVAL_METHODS.includes("Online") && !OFFICE_APPROVAL_METHODS.includes("Online Booking"));
  assert.deepEqual([...APPROVAL_METHODS].sort(), ["Deposit Paid", "Online", "Online Booking", "Signed", "Verbal"]);
  assert.equal(isCustomerApproval("Online"), true);
  assert.equal(isCustomerApproval("Online Booking"), false);
});

test("Equipment Rental (2026-12-08): material, NONTAXABLE by default — never LABSERV, never ticked Taxable", () => {
  assert.equal(isKind("Equipment Rental"), true);
  assert.equal(isMaterialKind("Equipment Rental"), true);
  assert.equal(defaultTaxCategoryForKind("Equipment Rental"), "NONTAXABLE");
  assert.ok(TAX_CATEGORIES.includes("NONTAXABLE"));
  assert.equal(effectiveTaxCategory({ kind: "Equipment Rental" }), "NONTAXABLE");
  assert.equal(lineTaxable({ kind: "Equipment Rental" }), false);
  // an explicit choice still wins
  assert.equal(effectiveTaxCategory({ kind: "Equipment Rental", taxCategory: "RETAIL" }), "RETAIL");
  // warranty-billed jobs: the one rule — WARRANTY unless explicitly RETAIL (Tim, 2026-12-08)
  assert.equal(effectiveTaxCategory({ kind: "Equipment Rental" }, { billToType: "Manufacturer" }), "WARRANTY");
  assert.equal(effectiveTaxCategory({ kind: "Equipment Rental", taxCategory: "NONTAXABLE" }, { billToType: "Internal Warranty" }), "WARRANTY");
  assert.equal(effectiveTaxCategory({ kind: "Equipment Rental", taxCategory: "RETAIL" }, { billToType: "Manufacturer" }), "RETAIL");
  // the RETAIL-default backfill list leaves rentals out
  assert.ok(!RETAIL_DEFAULT_KINDS.includes("Equipment Rental"));
});

test("Equipment is the one labor + material bundle (D-072 am. 21); bundleParts splits and caps", () => {
  const cents = (n) => Math.round(n * 100) / 100;
  assert.deepEqual([...BUNDLE_KINDS], ["Equipment"]);
  assert.equal(isBundleKind("Equipment"), true);
  assert.equal(isBundleKind("Product"), true, "the old name is the same bundle");
  for (const k of ["Labor", "Material", "Equipment Rental", "Fee"]) assert.equal(isBundleKind(k), false, k);
  assert.equal(isMaterialKind("Equipment"), true, "still material for tax and cost");
  assert.deepEqual(bundleParts({ quantity: 2, unitLaborPrice: 150, lineTotal: 1000, cents }), { labor: 300, material: 700 });
  assert.deepEqual(bundleParts({ quantity: 1, unitLaborPrice: null, lineTotal: 500, cents }), { labor: 0, material: 500 }, "no labor price → all material");
  assert.deepEqual(bundleParts({ quantity: 1, unitLaborPrice: 500, lineTotal: 300, cents }), { labor: 300, material: 0 }, "capped: material never negative");
  assert.deepEqual(bundleParts({ quantity: 1, unitLaborPrice: -20, lineTotal: 100, cents }), { labor: 0, material: 100 }, "a negative labor price is not labor");
  assert.deepEqual(bundleParts({ quantity: -1, unitLaborPrice: 150, lineTotal: -500, cents }), { labor: -150, material: -350 }, "a credit line splits mirrored");
});
