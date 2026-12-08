import test from "node:test";
import assert from "node:assert/strict";
import { KINDS, MATERIAL_KINDS, DEFAULT_TAX_CATEGORY_BY_KIND, normalizeKind, isKind, isMaterialKind, defaultTaxCategoryForKind } from "./service-kinds.js";
import { MATERIAL_KINDS as RETAIL_DEFAULT_KINDS } from "./line-tax-backfill.js";
import { APPROVAL_METHODS, OFFICE_APPROVAL_METHODS, CUSTOMER_APPROVAL_METHOD, CLUB_BOOKING_APPROVAL_METHOD, isCustomerApproval } from "./approval-methods.js";

test("kinds: Labor / Material / Equipment / Fee; Product is gone but resolves to Equipment", () => {
  assert.deepEqual([...KINDS], ["Labor", "Material", "Equipment", "Fee"]);
  assert.ok(!KINDS.includes("Product"));
  assert.equal(normalizeKind("Product"), "Equipment");
  assert.equal(normalizeKind("Labor"), "Labor");
  assert.equal(normalizeKind(null), null);
  assert.equal(isKind("Product"), true);
  assert.equal(isKind("Rental"), false);
});

test("kinds: Equipment is material and RETAIL by default; Fee / Labor are LABSERV; every kind has a default", () => {
  assert.deepEqual([...MATERIAL_KINDS], ["Material", "Equipment"]);
  assert.equal(isMaterialKind("Equipment"), true);
  assert.equal(isMaterialKind("Fee"), false);
  assert.equal(defaultTaxCategoryForKind("Equipment"), "RETAIL");
  assert.equal(defaultTaxCategoryForKind("Fee"), "LABSERV");
  assert.equal(defaultTaxCategoryForKind(undefined), "LABSERV");
  for (const k of KINDS) assert.ok(DEFAULT_TAX_CATEGORY_BY_KIND[k], `${k} has a default category`);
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
