// lib/estimate-print.js — what an estimate or invoice PRINTS when it carries a hidden markup,
// and the fingerprint of a printed estimate (D-072 amendment 24, 2026-12-31).
//
// spreadMarkup()         The markup is inside Total but was in no line, so the lines and the
//                        Subtotal showed it by subtraction. It is shared over the printed lines,
//                        exact to the cent: lines = Subtotal, Subtotal - discount + tax = Total.
//                        Printing only: stored lines and totals never change.
// estimateFingerprint()  A hash of what the customer reads (scope, rows, totals, deposit). The
//                        customer's page sends it back with the approval, so an estimate the
//                        office changed meanwhile is not approved unseen.
//
// PURE: plain values in, plain values out. Money is in whole cents here.

import { createHash } from "node:crypto";

/** Dollars → whole cents, half away from zero (the same rounding as totals.js cents()). */
export function toCents(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  const c = Math.round(Math.abs(v) * 100 + 1e-9);
  return v < 0 && c !== 0 ? -c : c;
}

/** amount ÷ quantity in cents when that is a whole number of cents, else null. Quantities have two decimals. */
function wholeUnitCents(amount, quantity) {
  const q = Number(quantity);
  const hundredths = Math.round(q * 100);
  if (!(hundredths > 0) || Math.abs(q * 100 - hundredths) > 1e-6) return null;
  return (amount * 100) % hundredths === 0 ? (amount * 100) / hundredths : null;
}

/**
 * Share the hidden markup over the printed lines. Call it only when the estimate's markup
 * amount is above 0: imported records with no markup may not add up, and print as they are.
 *
 * What is shared is what the document's own numbers leave unexplained (Total - tax + discount
 * - Subtotal), so an invoice uses its frozen amounts, never the estimate's of today. It goes to
 * the lines with a positive amount, by size; leftover cents go to the largest remainders, then
 * the earlier line. A $0 or credit line stays as typed. With no positive line, the first takes it.
 *
 * @param {object} args
 * @param {Array<{ amount: number, quantity: number }>} args.lines  amounts in cents
 * @param {number} args.subtotal @param {number} args.discount @param {number} args.tax @param {number} args.total  cents
 * @returns {{ status: "spread", subtotal: number, lines: Array<null | { amount: number, unit: number|null }> }
 *          | { status: "none" | "mismatch" }}
 *   lines[i] = null: print that line as typed. unit = null: print no unit price.
 *   "mismatch": the lines do not add up to the Subtotal, so nothing can be shared honestly.
 */
export function spreadMarkup({ lines, subtotal, discount, tax, total }) {
  if (lines.reduce((sum, l) => sum + l.amount, 0) !== subtotal) return { status: "mismatch" };
  const gap = total - tax + discount - subtotal;
  if (gap <= 0) return { status: "none" };

  const share = lines.map(() => 0);
  const weights = lines.map((l) => Math.max(0, l.amount));
  const base = weights.reduce((sum, w) => sum + w, 0);
  const touched = weights.map((w) => w > 0);
  if (base > 0) {
    // BigInt: cents × cents can pass the largest exact integer on a very large estimate.
    const parts = weights.map((w, i) => ({ i, floor: Number((BigInt(gap) * BigInt(w)) / BigInt(base)), rest: Number((BigInt(gap) * BigInt(w)) % BigInt(base)) }));
    for (const p of parts) share[p.i] = p.floor;
    const left = gap - parts.reduce((sum, p) => sum + p.floor, 0);
    for (const p of parts.sort((a, b) => b.rest - a.rest || a.i - b.i).slice(0, left)) share[p.i] += 1;
  } else if (lines.length) {
    share[0] = gap;
    touched[0] = true;
  }
  return {
    status: "spread",
    subtotal: subtotal + gap,
    lines: lines.map((l, i) => {
      if (!touched[i]) return null;
      const amount = l.amount + share[i];
      return { amount, unit: wholeUnitCents(amount, l.quantity) };
    }),
  };
}

/** The format of the hashed content. Change it when the content below changes. */
export const FINGERPRINT_PREFIX = "e1:";

/**
 * The fingerprint of a printed estimate. Values, not label wording, so rewording a label later
 * does not change it. Left out on purpose: status, version, dates, the "new" tag, payer, brand.
 *
 * @param {object} p  { scope, rows: [{ description, qty, unit, amount }], subtotal, discount,
 *                      tax, jurisdiction, rate, total, deposit }
 *                    money in cents; unit null = not printed; qty and rate as printed
 */
export function estimateFingerprint(p) {
  const content = [p.scope, p.rows.map((r) => [r.description, r.qty, r.unit, r.amount]), p.subtotal, p.discount, p.tax, p.jurisdiction, p.rate, p.total, p.deposit];
  return FINGERPRINT_PREFIX + createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
