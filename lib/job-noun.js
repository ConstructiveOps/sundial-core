// lib/job-noun.js — what a tenant calls a service job in what its people and customers read
// (2026-12-18, Harmon: "Work Order").
//
// The noun is per tenant: `jobNoun` in that tenant's block of Secrets Manager `sundial/brand`
// (lib/brand.js), "Job" when blank. It changes DISPLAY TEXT only — documents, customer
// emails and texts, notifications, the error messages the portal shows. Never an API name,
// a route, a JSON key, a file name, an activity event or a Files category.
//
// Solar "job" text ("Harmon Job #", "Total Job Cost", "GP per job") is not a service job
// and never goes through this.
//
// One home for the forms, so no caller hand-builds a variant:
//   noun      "Work Order"   a label or a title  ("Work Order", "Create Work Order")
//   sentence  "Work order"   the start of a sentence  ("Work order report")
//   lower     "work order"   mid-sentence  ("This work order has no estimate yet")
//   a         "a work order" with its article  ("on a work order")

export const DEFAULT_JOB_NOUN = "Job";
const MAX_LEN = 40;

/** A stored noun, cleaned: letters, digits, spaces, hyphens, ≤ 40 characters; else "". */
export function cleanJobNoun(v) {
  const s = v == null ? "" : String(v).trim().replace(/\s+/g, " ");
  if (!s || s.length > MAX_LEN || !/^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(s)) return "";
  return s;
}

/**
 * The forms of a tenant's noun.
 * @param {string|object|null} src  the noun itself, or a merged brand carrying `jobNoun`
 */
export function jobWords(src) {
  const raw = src && typeof src === "object" ? src.jobNoun : src;
  const noun = cleanJobNoun(raw) || DEFAULT_JOB_NOUN;
  const lower = noun.toLowerCase();
  const sentence = lower.charAt(0).toUpperCase() + lower.slice(1);
  return Object.freeze({ noun, sentence, lower, a: `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${lower}` });
}

/** The default forms ("Job"), for a caller that has no tenant yet. */
export const DEFAULT_JOB_WORDS = jobWords(DEFAULT_JOB_NOUN);

// --- report labels (sundial-reports) ----------------------------------------------------
// The report catalog and types are generated once for every tenant and say "Service Job" /
// "Service job". The reports Lambda swaps that wording for the caller's own noun at the edge
// (types, catalog, run columns, CSV and email headers). A tenant on the default noun gets its
// text back UNCHANGED, so only a tenant that set `jobNoun` ever sees a difference.
const SERVICE_JOB = /\b(Service|service) (Job|job)(s?)\b/g;

/** "Service Job" → "Work Order", "Service jobs" → "Work orders", "service job" → "work order". */
export function relabelServiceJob(text, words = DEFAULT_JOB_WORDS) {
  if (typeof text !== "string" || words.noun === DEFAULT_JOB_NOUN) return text;
  return text.replace(SERVICE_JOB, (_, s, j, plural) => {
    const base = s === "service" ? words.lower : j === "Job" ? words.noun : words.sentence;
    return base + plural;
  });
}

const LABEL_KEYS = new Set(["label", "title"]);
/** A copy of `value` with every `label` / `title` string relabelled; anything else as it was. */
export function relabelLabels(value, words = DEFAULT_JOB_WORDS) {
  if (words.noun === DEFAULT_JOB_NOUN) return value;
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = LABEL_KEYS.has(k) && typeof x === "string" ? relabelServiceJob(x, words) : walk(x);
    return out;
  };
  return walk(value);
}

// --- dashboard text (sundial-reports dashboards) ------------------------------------------
// A Service dashboard says plain "job" ("Jobs untouched for two weeks", "Labor hours per job",
// the "Job" column). Only text KNOWN to be about service jobs comes here — a `service.*`
// metric's widget — never a solar one ("GP per job a month after install" is residential.*).
const JOB_WORD = /\b(Job|job)(s?)\b/g;

/** "Jobs untouched…" → "Work orders untouched…", "per job" → "per work order", "Job" → "Work Order". */
export function relabelJobWord(text, words = DEFAULT_JOB_WORDS) {
  if (typeof text !== "string" || words.noun === DEFAULT_JOB_NOUN) return text;
  return text.replace(JOB_WORD, (m, j, plural, at) => {
    if (j === "job") return words.lower + plural;
    if (text.trim() === m) return words.noun + plural; // a label on its own: "Job" → "Work Order"
    return (at === 0 ? words.sentence : words.noun) + plural;
  });
}

const WIDGET_TEXT_KEYS = new Set(["title", "label", "reason"]);
/** A `service.*` widget with its title, labels and "not available" reason in the tenant's word. */
export function relabelServiceWidget(widget, words = DEFAULT_JOB_WORDS) {
  if (words.noun === DEFAULT_JOB_NOUN || !String(widget?.metricKey ?? "").startsWith("service.")) return widget;
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = WIDGET_TEXT_KEYS.has(k) && typeof x === "string" ? relabelJobWord(x, words) : k === "drill" ? x : walk(x);
    return out;
  };
  return walk(widget);
}
