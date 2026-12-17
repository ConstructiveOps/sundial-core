// lib/wifi-form.js — the homeowner Wi-Fi form for battery installs (D-095, 2026-12-17). PURE.
//
// WHY. Tesla scores Harmon on Powerwalls left offline after install, and the homeowner's
// Wi-Fi is often not to hand on install day (Brad Yant, 2026-12-16 meeting). Tim's design:
//   - Wi-Fi network name + password on the Customer AND the Solar project (copied at Create
//     Project, editable on the project);
//   - when a battery project is created (Customer Project Type "Battery Only" or "Battery
//     and Solar", or the project's Battery Only Sale box), the customer is emailed a link
//     to a short secure form at sundialcrm.com;
//   - the project cannot leave Sold - Pending Review for Audit until both are filled
//     (Salesforce validation rule WiFi_Required_Before_Audit).
//
// THE LINK. https://sundialcrm.com/wifi#<token>. The token is 24 random bytes (base64url,
// 32 characters) and is the only credential, exactly like the hosted estimate (D-072.7).
// It rides in the URL FRAGMENT, which a browser never sends to a server, so it is not in
// Vercel's or anyone's access log; the page reads it and calls the API with it.
// Salesforce stores only its SHA-256 (WiFi_Form_Token__c), so a leaked Customer row or
// report cannot be turned into a working link. The link works for FORM_TTL_DAYS and may be
// used more than once until then (a customer who mistypes, or changes router, fixes it).
//
// THE PASSWORD never appears in a URL, a log line, a cache row or a report: the form POSTs
// it in a JSON body; WiFi_Password__c matches lib/report-columns.js CREDENTIAL_NAME, so the
// cache sync and the report catalog skip it ("live reads only"); nothing here logs values.
//
// THE SEND SWITCH (sendMode). "off" sends nothing; "test" (the DEFAULT) sends only to
// customers whose name starts with "ZZ" — the test records; "live" sends to everyone
// eligible. Real customers get nothing until Tim and Ralph approve the email's wording and
// the Lambda's WIFI_FORM_SEND_MODE is set to "live".

import { createHash, randomBytes } from "node:crypto";

export const BATTERY_PROJECT_TYPES = Object.freeze(["Battery Only", "Battery and Solar"]);
export const FORM_TTL_DAYS = 30;
export const DEFAULT_FORM_BASE_URL = "https://sundialcrm.com";
export const NETWORK_NAME_MAX = 64; // the field's length (an SSID itself is at most 32 bytes)
export const PASSWORD_MAX = 128; // the field's length (WPA passphrases stop at 63)
export const SEND_MODES = Object.freeze(["off", "test", "live"]);
export const DEFAULT_SEND_MODE = "test";
/** How far back the sweep looks for new projects. Older ones are never emailed. */
export const SWEEP_LOOKBACK_DAYS = 14;
/** The stage a new project is created in (harmon-crm NEW_SOLAR_STAGE); the form is for before Audit. */
export const PRE_AUDIT_STAGE = "Sold - Pending Review";

export const CUSTOMER_WIFI_FIELDS = Object.freeze({
  network: "WiFi_Network_Name__c",
  password: "WiFi_Password__c",
  tokenHash: "WiFi_Form_Token__c",
  expiresAt: "WiFi_Form_Expires_At__c",
  sentAt: "WiFi_Form_Sent_At__c",
  submittedAt: "WiFi_Submitted_At__c",
});
export const SOLAR_WIFI_FIELDS = Object.freeze({ network: "WiFi_Network_Name__c", password: "WiFi_Password__c" });

export const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

/** A fresh link token: 24 random bytes, base64url (32 characters). */
export function newToken() {
  return randomBytes(24).toString("base64url");
}

/** What Salesforce stores: the token's SHA-256, lower-case hex (64 characters). */
export function hashToken(token) {
  return createHash("sha256").update(String(token), "utf8").digest("hex");
}

/** "off" | "test" | "live" from WIFI_FORM_SEND_MODE; anything else is the safe default. */
export function sendMode(env = process.env) {
  const m = String(env?.WIFI_FORM_SEND_MODE ?? "").trim().toLowerCase();
  return SEND_MODES.includes(m) ? m : DEFAULT_SEND_MODE;
}

/** A designated test record: the name starts with "ZZ" and then a non-letter ("ZZ PORTAL TEST …"). */
export function isTestCustomerName(name) {
  return /^ZZ(?![A-Za-z])/.test(String(name ?? "").trim());
}

/** May the sweep email this customer under this mode? */
export function mayEmailCustomer({ mode, customerName }) {
  if (mode === "live") return true;
  if (mode === "test") return isTestCustomerName(customerName);
  return false;
}

/** Is this a battery project? Customer Project Type, or the project's own Battery Only Sale box. */
export function isBatteryProject({ projectType, batteryOnlySale } = {}) {
  return BATTERY_PROJECT_TYPES.includes(String(projectType ?? "").trim()) || batteryOnlySale === true;
}

const blank = (v) => v == null || String(v).trim() === "";

/** Both Wi-Fi values present (the validation rule's own test: ISBLANK on either blocks Audit). */
export function hasWifi(record) {
  return !blank(record?.[CUSTOMER_WIFI_FIELDS.network]) && !blank(record?.[CUSTOMER_WIFI_FIELDS.password]);
}

/** The form's address. The token goes in the fragment (never sent to a server). */
export function formUrl(token, base = DEFAULT_FORM_BASE_URL) {
  const origin = String(base || DEFAULT_FORM_BASE_URL).replace(/\/+$/, "");
  return `${origin}/wifi#${token}`;
}

/** When a link issued now stops working. */
export function expiresAtFrom(now, days = FORM_TTL_DAYS) {
  return new Date(now.getTime() + days * 86_400_000);
}

export function isExpired(expiresAt, now) {
  const t = expiresAt ? new Date(expiresAt).getTime() : NaN;
  // No expiry recorded means the link was never issued properly: treat it as expired.
  return !Number.isFinite(t) || t <= now.getTime();
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Check what the customer typed. The network name is trimmed (a stray space from a paste
 * is never part of an SSID anyone types); the PASSWORD IS KEPT EXACTLY AS TYPED, because a
 * space can be part of it. Returns { ok, value } or { ok:false, code, message } — the
 * message is shown on the page.
 */
export function validateSubmission(body) {
  const network = typeof body?.networkName === "string" ? body.networkName.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!network) return { ok: false, code: "NETWORK_REQUIRED", message: "Please enter your Wi-Fi network name." };
  if (password.trim() === "") return { ok: false, code: "PASSWORD_REQUIRED", message: "Please enter your Wi-Fi password." };
  if (network.length > NETWORK_NAME_MAX) return { ok: false, code: "NETWORK_TOO_LONG", message: `The network name can be at most ${NETWORK_NAME_MAX} characters.` };
  if (password.length > PASSWORD_MAX) return { ok: false, code: "PASSWORD_TOO_LONG", message: `The password can be at most ${PASSWORD_MAX} characters.` };
  if (CONTROL.test(network) || CONTROL.test(password)) return { ok: false, code: "INVALID_CHARACTERS", message: "Please remove any line breaks or tabs and try again." };
  return { ok: true, value: { network, password } };
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** "January 16, 2027" in Arizona time (Harmon's; the date the customer reads). */
export function longDate(d, timeZone = "America/Phoenix") {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "long", day: "numeric", year: "numeric" }).format(d);
}

/**
 * The email. DRAFT WORDING — waits on Tim and Ralph (Harmon) before any real customer
 * gets it (sendMode). companyName comes from the tenant's brand (D-078), never a default.
 *
 * @returns {{ subject: string, text: string, html: string }}
 */
export function buildWifiEmail({ firstName, companyName, url, expiresAt, phone, accentColor }) {
  const name = String(firstName ?? "").trim();
  const company = String(companyName ?? "").trim();
  const hello = name ? `Hi ${name},` : "Hello,";
  const until = longDate(expiresAt);
  const tel = String(phone ?? "").trim();
  const accent = /^#[0-9a-f]{6}$/i.test(accentColor ?? "") ? accentColor : "#0f2140";
  const subject = "One quick step before your battery install: your home Wi-Fi";
  const lines = [
    hello,
    "",
    `Thank you for choosing ${company} for your battery system. Your battery needs to connect to your home Wi-Fi during installation so it can finish its setup, get its updates, and show up in its app.`,
    "",
    "Please share your Wi-Fi network name and password using this secure form. It takes about a minute:",
    "",
    url,
    "",
    `This link is just for you and works until ${until}. Your details go straight into your project file and are only used to set up your system.`,
    "",
    "If your Wi-Fi changes before your install, you can use the same link to update it.",
    "",
    tel ? `Questions? Reply to this email or call us at ${tel}.` : "Questions? Just reply to this email.",
    "",
    "Thank you,",
    company,
  ];
  const text = lines.join("\n");
  const p = (s) => `<p style="margin:0 0 16px;font:16px/1.5 Arial,Helvetica,sans-serif;color:#1f2937">${s}</p>`;
  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f6f8">` +
    `<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px">` +
    p(esc(hello)) +
    p(`Thank you for choosing ${esc(company)} for your battery system. Your battery needs to connect to your home Wi-Fi during installation so it can finish its setup, get its updates, and show up in its app.`) +
    p("Please share your Wi-Fi network name and password using this secure form. It takes about a minute.") +
    `<p style="margin:24px 0;text-align:center"><a href="${esc(url)}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;font:bold 16px Arial,Helvetica,sans-serif;padding:14px 28px;border-radius:6px">Share my Wi-Fi details</a></p>` +
    p(`This link is just for you and works until ${esc(until)}. Your details go straight into your project file and are only used to set up your system.`) +
    p("If your Wi-Fi changes before your install, you can use the same link to update it.") +
    p(tel ? `Questions? Reply to this email or call us at ${esc(tel)}.` : "Questions? Just reply to this email.") +
    p(`Thank you,<br>${esc(company)}`) +
    `<p style="margin:24px 0 0;font:12px/1.5 Arial,Helvetica,sans-serif;color:#6b7280">If the button doesn't work, copy this address into your browser:<br>${esc(url)}</p>` +
    `</div></body></html>`;
  return { subject, text, html };
}
