// service-kinds.js — what a service line / price-book item's Kind__c can be, and what each kind
// means for money and tax. ONE home (2026-12-08): totals.js, pricebook.js, tax-zones.js,
// hcp-import.js and line-tax-backfill.js all read these lists, never their own copies.
//
//   Labor      → the labor subtotal; Labor-scoped discounts; tax default LABSERV
//   Material   → the material subtotal; Material-scoped discounts; tax default RETAIL
//   Equipment  → a plain item, counted exactly like Material (subtotal, discount scope,
//                RETAIL default, the warranty-job RETAIL exception). Was "Product" until
//                2026-12-08 — Product meant a labor + material bundle with a price split;
//                that meaning is gone and the picklist value was renamed in Salesforce.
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

/** True for a kind that counts as material (subtotal, discount scope). */
export function isMaterialKind(kind) {
  return MATERIAL_KINDS.includes(normalizeKind(kind));
}

/** The kind's default tax category (blank Tax_Category__c). */
export function defaultTaxCategoryForKind(kind) {
  return DEFAULT_TAX_CATEGORY_BY_KIND[normalizeKind(kind)] ?? "LABSERV";
}
