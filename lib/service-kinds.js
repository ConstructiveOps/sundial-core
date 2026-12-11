// service-kinds.js — what a service line / price-book item's Kind__c can be, and what each kind
// means for money and tax. ONE home (2026-12-08): totals.js, pricebook.js, tax-zones.js,
// hcp-import.js and line-tax-backfill.js all read these lists, never their own copies.
//
//   Labor      → the labor subtotal; Labor-scoped discounts; tax default LABSERV
//   Material   → the material subtotal; Material-scoped discounts; tax default RETAIL
//   Equipment  → a labor + material BUNDLE (was "Product" until 2026-12-08; D-072 am. 21,
//                2026-12-11, restored the bundle). One item carries a Labor price and a
//                Material price, the line price is their sum, and each half counts in its own
//                subtotal and under its own discount scope: labor = qty × Unit_Labor_Price__c
//                (capped at the line total), material = the remainder. A line with no labor
//                price is wholly material. Tax is on the WHOLE line: RETAIL by default, and the
//                warranty-job RETAIL exception — so Equipment stays in MATERIAL_KINDS (tax and
//                the HCP cost mapping read that list); the bucket split reads BUNDLE_KINDS.
//   Equipment Rental → counted like Material (subtotal, discount scope, the warranty-job rule),
//                but its tax default is NONTAXABLE (Acumatica's 0% "Non-Taxable - Other
//                (Contracting)", tax OTHER NT) — never LABSERV, never RETAIL (2026-12-08).
//   Fee        → its own subtotal; never discounted; tax default LABSERV
//
// A new kind is an entry in KINDS (+ MATERIAL_KINDS if it is material) AND in
// DEFAULT_TAX_CATEGORY_BY_KIND — service-kinds.test.js fails if a kind has no default — plus
// its value on BOTH restricted Kind__c picklists in Salesforce Setup first.

export const KINDS = Object.freeze(["Labor", "Material", "Equipment", "Equipment Rental", "Fee"]);
const KIND_SET = new Set(KINDS);

/** Kinds that count in the material subtotal and fall under a Material-scoped discount. */
export const MATERIAL_KINDS = Object.freeze(["Material", "Equipment", "Equipment Rental"]);

/** Kinds that are a labor + material bundle: the line's labor half (qty × Unit_Labor_Price__c,
 *  capped at the line total) is labor, the rest material (D-072 am. 21). */
export const BUNDLE_KINDS = Object.freeze(["Equipment"]);

/** The tax category a line of this kind gets when nobody chose one (D-083). Every kind has one;
 *  only an unknown kind (never accepted by pricebook.js / the line routes) falls back to LABSERV. */
export const DEFAULT_TAX_CATEGORY_BY_KIND = Object.freeze({
  Labor: "LABSERV",
  Fee: "LABSERV",
  Material: "RETAIL",
  Equipment: "RETAIL",
  "Equipment Rental": "NONTAXABLE",
});

// The old name for Equipment. Salesforce no longer accepts it (the picklist value was renamed),
// so a caller that still sends it — an older portal build — is quietly given the new name.
const KIND_ALIASES = Object.freeze({ Product: "Equipment" });

/** The kind as Salesforce stores it today: an alias resolved, anything else returned as given. */
export function normalizeKind(kind) {
  if (kind == null) return kind;
  return KIND_ALIASES[kind] ?? kind;
}

/** True for a kind Salesforce accepts (after the alias). */
export function isKind(kind) {
  return KIND_SET.has(normalizeKind(kind));
}

/** True for a material kind (tax: RETAIL default + warranty exception; the material subtotal —
 *  for a bundle kind, its material half; see isBundleKind). */
export function isMaterialKind(kind) {
  return MATERIAL_KINDS.includes(normalizeKind(kind));
}

/** The kind's default tax category (blank Tax_Category__c). */
export function defaultTaxCategoryForKind(kind) {
  return DEFAULT_TAX_CATEGORY_BY_KIND[normalizeKind(kind)] ?? "LABSERV";
}

/** True for a labor + material bundle kind (Equipment): its split decides the two buckets. */
export function isBundleKind(kind) {
  return BUNDLE_KINDS.includes(normalizeKind(kind));
}

/**
 * The labor and material parts of one line of a bundle kind (D-072 am. 21). `lineTotal` is the
 * line's rounded total; labor = cents(qty × unitLaborPrice), never more than the line total and
 * never below zero, so the material part (the remainder) is never negative on a positive line.
 * A line with no labor price is wholly material. Callers round with their own cents().
 */
export function bundleParts({ quantity, unitLaborPrice, lineTotal, cents }) {
  const total = Number(lineTotal) || 0;
  const lp = Number(unitLaborPrice);
  const qty = Number.isFinite(Number(quantity)) ? Number(quantity) : 1;
  let labor = Number.isFinite(lp) && unitLaborPrice != null && unitLaborPrice !== "" ? cents(qty * lp) : 0;
  // Cap at the line total (an overridden lower price, Tim 2026-12-11): the labor half shrinks,
  // material never goes negative. For a negative (credit) line the same cap works mirrored.
  if (total >= 0) labor = Math.min(Math.max(labor, 0), total);
  else labor = Math.max(Math.min(labor, 0), total);
  return { labor, material: cents(total - labor) };
}
