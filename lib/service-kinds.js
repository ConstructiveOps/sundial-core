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
//   Fee        → its own subtotal; never discounted; tax default LABSERV
//
// Phase 2 (Equipment Rental) is one entry in KINDS + MATERIAL_KINDS + DEFAULT_TAX_CATEGORY_BY_KIND
// (its new tax-exempt Acumatica category also goes in lib/tax-zones.js TAX_CATEGORIES and on the
// Salesforce Tax_Category__c picklists).

export const KINDS = Object.freeze(["Labor", "Material", "Equipment", "Fee"]);
const KIND_SET = new Set(KINDS);

/** Kinds that count in the material subtotal and fall under a Material-scoped discount. */
export const MATERIAL_KINDS = Object.freeze(["Material", "Equipment"]);

/** The tax category a line of this kind gets when nobody chose one (D-083). Unknown → LABSERV. */
export const DEFAULT_TAX_CATEGORY_BY_KIND = Object.freeze({
  Labor: "LABSERV",
  Fee: "LABSERV",
  Material: "RETAIL",
  Equipment: "RETAIL",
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
