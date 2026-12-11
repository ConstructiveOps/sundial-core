// totals.js — the estimate money math (D-072.8; docs/service-data-model.md §6).
//
// PURE. No I/O, no Salesforce field reads beyond the plain objects passed in, so the
// whole sequence — kind subtotals → scoped discount → hidden markup → tax → total →
// deposit — is unit-tested with exact cents and can be replayed by the nightly
// reconcile and the invoice freeze without a second implementation.
//
// ORDER AND ROUNDING, decided here and nowhere else:
//   1. Each line total is rounded to cents FIRST (qty x unit price), so the grid, the
//      PDF, and the totals all agree line by line.
//   2. Discount applies to the SCOPED base (labor / material / both). Fees are never
//      discounted. Material and Equipment Rental lines are the material bucket; Labor and any
//      other non-Fee kind is labor. EQUIPMENT is a labor + material bundle (D-072 am. 21,
//      2026-12-11; lib/service-kinds.js bundleParts): qty × Unit_Labor_Price__c is labor,
//      capped at the line total, and the remainder is material — so a Labor-scoped discount
//      reaches its labor half and a Material-scoped one its material half. An Equipment line
//      with no labor price is wholly material (there is no "unsplit" bucket). Every row of
//      `lineTotals` carries its laborPart / materialPart (both 0 on a Fee) so the portal draws
//      the halves without repeating this rule.
//   3. Markup is a percent of (subtotal - discount) or a flat amount. Hidden from the
//      customer: it is folded into Total, never printed as a line.
//   4. Tax (D-083) = Σ over lines of (line total × its category's rate), scaled by
//      (net / subtotal) so a discount or markup is shared proportionally by every line,
//      rounded once. The category rate is Acumatica's rule (lib/tax-zones.js): the taxes in
//      both the zone and the category, as of the date — passed in as est.categoryRates
//      ({ RETAIL: 9.1, LABSERV: 0, … }). A line's category is effectiveTaxCategory (its
//      Tax_Category__c, else the kind/taxable default; WARRANTY on a warranty-billed job).
//      Without categoryRates (no tax context: an HCP import, an old caller) the pre-D-083
//      rule applies: taxable lines × est.taxRate. Rates are PERCENTS (8.6 means 8.6%).
//   5. Deposit is a percent of Total or a flat amount capped at Total; zero unless
//      Deposit_Required__c.
// Lines with Stage__c = Removed are ignored everywhere.

import { effectiveTaxCategory } from "../../lib/tax-zones.js";
import { KINDS, isMaterialKind, isBundleKind, bundleParts } from "../../lib/service-kinds.js";

export { KINDS };

/** Round to cents, half away from zero, without float drift on values like 1.005. */
export function cents(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  const sign = v < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(v) * 100 + 1e-9)) / 100;
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {Array<object>} lines  [{ kind, quantity, unitPrice, unitLaborPrice,
 *   unitMaterialPrice, taxable, taxCategory, stage }]
 * @param {object} est  { discountScope, discountType, discountValue, markupType,
 *   markupValue, taxRate, depositRequired, depositType, depositValue,
 *   categoryRates?, billToType? }   (categoryRates switches on the D-083 per-category tax)
 * @returns {object} every computed number, plus `fields` = the Salesforce field map
 *   to write on Sundial_Estimate__c.
 */
export function computeTotals(lines, est = {}) {
  const buckets = { labor: 0, material: 0, fee: 0 };
  let taxableValue = 0;
  const lineTotals = [];
  const byCategory = est.categoryRates && typeof est.categoryRates === "object" ? est.categoryRates : null;
  const taxBase = {}; // category → line value (D-083)

  for (const raw of lines || []) {
    if (!raw || raw.stage === "Removed") continue;
    const qty = num(raw.quantity, 1);
    const lineTotal = cents(qty * num(raw.unitPrice));

    // The line's labor / material parts (D-072 am. 21). Fee is neither: it has its own bucket.
    let laborPart = 0;
    let materialPart = 0;
    if (isBundleKind(raw.kind)) ({ labor: laborPart, material: materialPart } = bundleParts({ quantity: qty, unitLaborPrice: raw.unitLaborPrice, lineTotal, cents }));
    else if (isMaterialKind(raw.kind)) materialPart = lineTotal;
    else if (raw.kind !== "Fee") laborPart = lineTotal;
    if (raw.kind === "Fee") buckets.fee += lineTotal;
    buckets.labor += laborPart;
    buckets.material += materialPart;

    if (byCategory) {
      const category = effectiveTaxCategory(raw, { billToType: est.billToType ?? null });
      lineTotals.push({ id: raw.id ?? null, lineTotal, laborPart, materialPart, taxCategory: category, taxRate: num(byCategory[category]) });
      taxBase[category] = (taxBase[category] || 0) + lineTotal;
      if (num(byCategory[category]) > 0) taxableValue += lineTotal;
    } else {
      lineTotals.push({ id: raw.id ?? null, lineTotal, laborPart, materialPart });
      if (raw.taxable === true) taxableValue += lineTotal;
    }
  }

  const laborSubtotal = cents(buckets.labor);
  const materialSubtotal = cents(buckets.material);
  const feeSubtotal = cents(buckets.fee);
  const subtotal = cents(laborSubtotal + materialSubtotal + feeSubtotal);

  // --- discount ---------------------------------------------------------------
  const scope = est.discountScope || "Both";
  const discountBase =
    scope === "Labor"
      ? laborSubtotal
      : scope === "Material"
        ? materialSubtotal
        : cents(laborSubtotal + materialSubtotal);
  let discountAmount = 0;
  const dv = num(est.discountValue);
  if (dv > 0 && discountBase > 0) {
    discountAmount =
      est.discountType === "Amount"
        ? Math.min(cents(dv), discountBase)
        : cents((discountBase * dv) / 100);
  }

  // --- markup (hidden) ----------------------------------------------------------
  const afterDiscount = cents(subtotal - discountAmount);
  let markupAmount = 0;
  const mv = num(est.markupValue);
  if (mv > 0) {
    markupAmount =
      est.markupType === "Amount" ? cents(mv) : cents((afterDiscount * mv) / 100);
  }

  // --- tax ------------------------------------------------------------------------
  const net = cents(afterDiscount + markupAmount);
  const taxRate = num(est.taxRate); // percent, e.g. 8.6
  let taxAmount = 0;
  const taxByCategory = {};
  if (byCategory) {
    let raw = 0;
    for (const [category, value] of Object.entries(taxBase)) {
      const rate = num(byCategory[category]);
      const scaled = subtotal > 0 ? (cents(value) * net) / subtotal : 0;
      const t = (scaled * rate) / 100;
      taxByCategory[category] = { base: cents(value), rate, tax: cents(t) };
      raw += t;
    }
    taxAmount = cents(raw);
  } else if (taxRate > 0 && taxableValue > 0) {
    const scaled = subtotal > 0 ? (cents(taxableValue) * net) / subtotal : 0;
    taxAmount = cents((scaled * taxRate) / 100);
  }

  const total = cents(net + taxAmount);

  // --- deposit --------------------------------------------------------------------
  let depositAmount = 0;
  if (est.depositRequired === true) {
    const dep = num(est.depositValue);
    if (dep > 0) {
      depositAmount =
        est.depositType === "Flat"
          ? Math.min(cents(dep), total)
          : cents((total * dep) / 100);
    }
  }

  return {
    laborSubtotal,
    materialSubtotal,
    feeSubtotal,
    subtotal,
    discountBase,
    discountAmount,
    markupAmount,
    taxableValue: cents(taxableValue),
    taxAmount,
    taxByCategory,
    total,
    depositAmount,
    lineTotals,
    fields: {
      Labor_Subtotal__c: laborSubtotal,
      Material_Subtotal__c: materialSubtotal,
      Fee_Subtotal__c: feeSubtotal,
      Subtotal__c: subtotal,
      Discount_Amount__c: discountAmount,
      Markup_Amount__c: markupAmount,
      Tax_Amount__c: taxAmount,
      Total__c: total,
      Deposit_Amount__c: depositAmount,
    },
  };
}

/** Map a Sundial_Service_Line__c record (API names) to the plain shape above. */
export function lineFromRecord(r) {
  return {
    id: r.Id,
    kind: r.Kind__c,
    quantity: r.Quantity__c,
    unitPrice: r.Unit_Price__c,
    unitLaborPrice: r.Unit_Labor_Price__c,
    unitMaterialPrice: r.Unit_Material_Price__c,
    taxable: r.Taxable__c === true,
    taxCategory: r.Tax_Category__c ?? null,
    stage: r.Stage__c,
  };
}

/**
 * Map a Sundial_Estimate__c record (API names) to the plain shape above. `tax` is the D-083
 * context (lib/tax-zones.js estimateTaxContext): its categoryRates + billToType switch the
 * per-category tax on. A matched context with no rates still taxes per category (at 0).
 */
export function estimateFromRecord(r, tax = null) {
  return {
    ...(tax ? { categoryRates: tax.categoryRates || {}, billToType: tax.billToType ?? null } : {}),
    discountScope: r.Discount_Scope__c,
    discountType: r.Discount_Type__c,
    discountValue: r.Discount_Value__c,
    markupType: r.Markup_Type__c,
    markupValue: r.Markup_Value__c,
    taxRate: r.Tax_Rate__c,
    depositRequired: r.Deposit_Required__c === true,
    depositType: r.Deposit_Type__c,
    depositValue: r.Deposit_Value__c,
  };
}

// The stored money fields and the computeTotals() keys they stand for.
const STORED_TOTALS = [
  ["Labor_Subtotal__c", "laborSubtotal"],
  ["Material_Subtotal__c", "materialSubtotal"],
  ["Fee_Subtotal__c", "feeSubtotal"],
  ["Subtotal__c", "subtotal"],
  ["Discount_Amount__c", "discountAmount"],
  ["Markup_Amount__c", "markupAmount"],
  ["Tax_Amount__c", "taxAmount"],
  ["Total__c", "total"],
  ["Deposit_Amount__c", "depositAmount"],
];

/**
 * The statuses whose money is what the customer was SHOWN (2026-10-16): Sent / Viewed / Approved
 * (the customer has the numbers) and Invoiced (the snapshot). Draft, Declined, Expired and a
 * template compute live. A shown estimate changes only when the office edits it — a line, the
 * estimate, the zone — which recomputes and re-stores (recomputeAndStore with live: true).
 */
export const STORED_TOTAL_STATUSES = Object.freeze(["Sent", "Viewed", "Approved", "Invoiced"]);

/** True when this estimate displays its stored totals (a shown status AND a stored total). */
export function showsStoredTotals(r) {
  return !!r && r.Is_Template__c !== true && STORED_TOTAL_STATUSES.includes(r.Status__c) && r.Total__c != null && Number.isFinite(Number(r.Total__c));
}

/**
 * A shown estimate (showsStoredTotals) displays its STORED money, never a recomputation
 * (2026-10-16). D-083 changed the default category and re-taxed estimates the customer had
 * already been sent and invoices already issued. Any other status: unchanged. The per-line rows
 * (lineTotals) still come from the lines; only the money figures are pinned.
 */
export function withStoredTotals(totals, r) {
  if (!totals || !showsStoredTotals(r)) return totals;
  for (const [field, key] of STORED_TOTALS) {
    if (r[field] == null || !Number.isFinite(Number(r[field]))) continue;
    totals[key] = Number(r[field]);
    if (totals.fields) totals.fields[field] = Number(r[field]);
  }
  totals.frozen = true;
  return totals;
}
