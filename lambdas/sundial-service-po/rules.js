// What a draft purchase order may hold, and how its total is worked out (D-099, Phase 2).
// Pure: no Salesforce, no Supabase.

export const MAX_LINES = 50;
export const MAX_COVERED = 200;
const MAX_QUANTITY = 999_999;
const MAX_UNIT_COST = 999_999;
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** A refusal the caller can fix. */
export class PoError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
const bad = (code, message, extra) => new PoError(400, code, message, extra);

/** A number, or a plain decimal string, as whole ten-thousandths. Null when it is neither. */
function tenThousandths(v) {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) && Math.abs(n) <= 1e9 ? Math.round(n * 10_000) : null;
}

/** Quantity x unit cost to the cent, halves up: Salesforce's ROUND(Quantity * Unit_Cost, 2). */
export function lineCents(quantity, unitCost) {
  const q = tenThousandths(quantity) ?? 0;
  const c = tenThousandths(unitCost) ?? 0;
  return Number((BigInt(q) * BigInt(c) + 500_000n) / 1_000_000n);
}

export const totalOf = (lines) => lines.reduce((cents, l) => cents + lineCents(l.quantity, l.unitCost), 0) / 100;

const text = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

export function parseRequestId(v) {
  const id = text(v);
  if (!id || !REQUEST_ID_RE.test(id)) throw bad("REQUEST_ID_REQUIRED", "requestId is missing or not valid. Make one per new purchase order (8 to 64 letters, digits or dashes).");
  return id;
}

/**
 * The fields of a create or an edit. A key that was not sent is not in the result, so an
 * edit leaves it alone. Anything else in the body (a total, a status) is ignored.
 */
export function parseBody(body) {
  const src = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(src, k) && src[k] !== undefined;
  const out = {};
  if (has("vendorId")) {
    if (src.vendorId !== null && typeof src.vendorId !== "string") throw bad("VENDOR_UNKNOWN", "That vendor is not in the list.");
    out.vendorId = text(src.vendorId);
  }
  if (has("poDate")) {
    const d = text(src.poDate);
    const ok = d === null ? src.poDate === null || src.poDate === "" : /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
    if (!ok) throw bad("PO_DATE_INVALID", "The PO date must be a real date, as YYYY-MM-DD.");
    out.poDate = d;
  }
  if (has("notes")) {
    const n = text(src.notes);
    if ((src.notes !== null && typeof src.notes !== "string") || (n && n.length > 10_000)) throw bad("NOTES_INVALID", "Notes must be text, at most 10,000 characters.");
    out.notes = n;
  }
  if (has("lines")) out.lines = parseLines(src.lines);
  if (has("coversLineIds")) {
    const ids = src.coversLineIds;
    if (!Array.isArray(ids) || ids.length > MAX_COVERED || ids.some((x) => typeof x !== "string")) throw bad("COVER_LINE_INVALID", `coversLineIds must be a list of at most ${MAX_COVERED} line ids.`);
    out.coversLineIds = [...new Set(ids)];
  }
  return out;
}

function parseLines(lines) {
  if (!Array.isArray(lines)) throw bad("LINE_INVALID", "lines must be a list.");
  if (lines.length > MAX_LINES) throw bad("LINE_INVALID", `A purchase order holds at most ${MAX_LINES} lines.`);
  const seen = new Set();
  return lines.map((l, i) => {
    const fail = (why) => bad("LINE_INVALID", `Line ${i + 1}: ${why}`, { line: i + 1 });
    if (!l || typeof l !== "object") throw fail("not a line.");
    const q = tenThousandths(l.quantity);
    const c = tenThousandths(l.unitCost);
    if (q === null || q <= 0 || q > MAX_QUANTITY * 10_000) throw fail("the quantity must be above 0.");
    if (c === null || c < 0 || c > MAX_UNIT_COST * 10_000) throw fail("the unit cost must be 0 or more.");
    const description = text(l.description);
    if (description && description.length > 255) throw fail("the description is longer than 255 characters.");
    const id = text(l.id);
    if (id && seen.has(id)) throw fail("it is in the list twice.");
    if (id) seen.add(id);
    return { id, itemCode: text(l.itemCode), description, quantity: q / 10_000, unitCost: c / 10_000 };
  });
}

/** What sending will refuse a draft for (Phase 3). The screen shows it early. */
export function missingToSend(po) {
  return [
    ...(po.vendorId ? [] : ["vendor"]),
    ...(po.lines.length ? [] : ["lines"]),
    ...(po.lines.some((l) => !l.itemCode) ? ["itemCode"] : []),
  ];
}
