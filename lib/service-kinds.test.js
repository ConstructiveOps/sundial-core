import test from "node:test";
import assert from "node:assert/strict";
import { KINDS, MATERIAL_KINDS, DEFAULT_TAX_CATEGORY_BY_KIND, normalizeKind, isKind, isMaterialKind, defaultTaxCategoryForKind } from "./service-kinds.js";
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
