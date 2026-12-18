// sundial-service-public/wifi.js — the homeowner Wi-Fi form's backend (D-095, 2026-12-17).
//
//   GET  /public/wifi/{token}   { firstName, companyName, logoUrl, phone, submitted, expiresAt }
//   POST /public/wifi/{token}   { networkName, password } → writes the Customer + its projects
//   { task: "wifi-sweep" }      NOT a route: EventBridge (sundial-wifi-form-tick, every 15 min)
//                               emails the form to each new battery project's customer, once
//
// The page is static at sundialcrm.com/wifi (conops-web) and reads the token from the URL
// fragment. Everything about the link, the switch and the email is in lib/wifi-form.js.
//
// AUTHORIZATION is the token alone, as on the hosted estimate (index.js header):
//   - it resolves to exactly one Customer by the SHA-256 Salesforce stores, or 404;
//   - an expired link is 410 with a short message (the customer had a real link);
//   - nothing here takes a record id, a tenant or a field name from the caller: the tenant
//     is the Customer's own Client__c, the projects are that Customer's own.
// The GET never returns what was saved (not even the network name): a link that leaks
// later must not hand anyone the homeowner's Wi-Fi.
//
// NEVER LOGGED: the token, its hash, the network name, the password, an email address.
// A log line names a Customer by its record id only.

import { soqlEscapeString } from "../../lib/salesforce.js";
import { isAllowedOrigin } from "../../lib/http.js";
import { integrationEnabled } from "../../lib/tenant-guard.js";
import { emailList } from "../../lib/brand.js";
import {
  CUSTOMER_WIFI_FIELDS as CF, SOLAR_WIFI_FIELDS as SF, TOKEN_RE, BATTERY_PROJECT_TYPES, PRE_AUDIT_STAGE,
  SWEEP_LOOKBACK_DAYS, DEFAULT_FORM_BASE_URL, hashToken, newToken, isExpired, validateSubmission,
  sendMode, mayEmailCustomer, hasWifi, formUrl, expiresAtFrom, buildWifiEmail,
} from "../../lib/wifi-form.js";

export const CUSTOMER_SF_OBJECT = "Sundial_Customer__c";
export const SOLAR_SF_OBJECT = "Sundial_Solar__c";
/** The integration name for lib/tenant-guard.js (SUNDIAL_WIFI_FORM_TENANTS adds other tenants). */
export const WIFI_INTEGRATION = "wifi_form";

/**
 * Where a homeowner's reply goes (D-095 am. 1): the tenant's wifiReplyTo list, else its
 * `email`, else undefined (lib/email.js then uses EMAIL_REPLY_TO).
 */
export function wifiReplyTo(brand) {
  const list = emailList(brand?.wifiReplyTo);
  if (list.length) return list;
  return brand?.email || undefined;
}
/** The most customers one tick emails (each is two Salesforce calls and one SES send). */
export const SWEEP_MAX_PER_TICK = 25;
/** Projects in these stages are not written by the form (they are over). */
export const CLOSED_SOLAR_STAGES = Object.freeze(["Cancelled", "Cancelled - Awaiting Sales to Resell", "Request to Archive", "Archive"]);

const WIFI_ROUTE = /^\/public\/wifi\/([^/]+)\/?$/;

/** The page's own origins: sundialcrm.com, conops-web previews on Vercel, and local dev. */
export function isWifiOrigin(origin) {
  if (!origin) return false;
  if (origin === "https://sundialcrm.com" || origin === "https://www.sundialcrm.com" || origin === "http://localhost:4321") return true;
  return isAllowedOrigin(origin); // *.vercel.app previews (and the portal itself)
}

export function wifiCors(origin) {
  return {
    "Access-Control-Allow-Origin": isWifiOrigin(origin) ? origin : "https://sundialcrm.com",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    Vary: "Origin",
  };
}

/** The Wi-Fi route's token, or null. Shares the stage-prefix rule of index.js matchRoute. */
export function matchWifiPath(path) {
  const p = (path || "").replace(/^\/[^/]+(?=\/public\/)/, "");
  const hit = p.match(WIFI_ROUTE);
  return hit ? decodeURIComponent(hit[1]) : null;
}

const CUSTOMER_SELECT = [
  "Id", "Name", "Client__c", "First_Name__c", CF.network, CF.password, CF.expiresAt, CF.submittedAt,
].join(", ");

const json = (statusCode, cors, body) => ({ statusCode, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify(body) });

/**
 * @param {object} d  the Lambda's deps (sfQuery, sfUpdateRecord, sendEmail, now, env, formBaseUrl)
 * @param {object} h  helpers from index.js: brandFor(tenantId), tenantSlug(tenantId)
 */
export function createWifiHandlers(d, h) {
  const env = d.env ?? process.env;
  const base = d.formBaseUrl || env.WIFI_FORM_BASE_URL || DEFAULT_FORM_BASE_URL;

  async function customerByToken(token) {
    if (!TOKEN_RE.test(token || "")) return null;
    const rows = await d.sfQuery(
      `SELECT ${CUSTOMER_SELECT} FROM ${CUSTOMER_SF_OBJECT} WHERE ${CF.tokenHash} = '${soqlEscapeString(hashToken(token))}' LIMIT 2`
    );
    return rows && rows.length === 1 ? rows[0] : null;
  }

  const notFound = (cors) => json(404, cors, { error: "not_found", code: "WIFI_LINK_NOT_FOUND", message: "This link isn't valid. Please use the link from your email." });
  const gone = (cors) => json(410, cors, { error: "expired", code: "WIFI_LINK_EXPIRED", message: "This link has expired. Please reply to the email you received and we'll send a new one." });

  async function view({ cors, token }) {
    const c = await customerByToken(token);
    if (!c) return notFound(cors);
    if (isExpired(c[CF.expiresAt], d.now())) return gone(cors);
    const brand = await h.brandFor(c.Client__c);
    return json(200, cors, {
      firstName: (c.First_Name__c ?? "").trim() || null,
      companyName: brand?.solarCompanyName || brand?.companyName || null,
      logoUrl: brand?.solarLogoUrl || brand?.logoUrl || null,
      phone: brand?.phone || null,
      accentColor: brand?.accentColor || null,
      submitted: !!c[CF.submittedAt],
      expiresAt: c[CF.expiresAt] ?? null,
    });
  }

  async function submit({ cors, token, body }) {
    const c = await customerByToken(token);
    if (!c) return notFound(cors);
    if (isExpired(c[CF.expiresAt], d.now())) return gone(cors);
    const v = validateSubmission(body);
    if (!v.ok) return json(400, cors, { error: "invalid", code: v.code, message: v.message });
    const at = d.now().toISOString();
    await d.sfUpdateRecord(CUSTOMER_SF_OBJECT, c.Id, {
      [CF.network]: v.value.network,
      [CF.password]: v.value.password,
      [CF.submittedAt]: at,
    });
    // The Customer's own projects, in the Customer's own tenant, that are still open.
    const closed = CLOSED_SOLAR_STAGES.map((s) => `'${soqlEscapeString(s)}'`).join(", ");
    const projects = (await d.sfQuery(
      `SELECT Id FROM ${SOLAR_SF_OBJECT} WHERE Sundial_Customer__c = '${soqlEscapeString(c.Id)}' ` +
        `AND Client__c = '${soqlEscapeString(c.Client__c)}' AND Stage__c NOT IN (${closed})`
    )) || [];
    let projectsUpdated = 0;
    for (const p of projects) {
      try {
        await d.sfUpdateRecord(SOLAR_SF_OBJECT, p.Id, { [SF.network]: v.value.network, [SF.password]: v.value.password });
        projectsUpdated += 1;
      } catch (e) {
        // The Customer has it, and staff copy it from there; say which project missed it.
        console.error(JSON.stringify({ wifi: "project_write_failed", customer: c.Id, project: p.Id, error: String(e?.message || e).slice(0, 200) }));
      }
    }
    console.log(JSON.stringify({ wifi: "submitted", customer: c.Id, projects: projects.length, projectsUpdated }));
    return json(200, cors, { success: true, submitted: true });
  }

  /**
   * The sweep: new battery projects whose customer has not been sent the form.
   * Sends at most once per customer (WiFi_Form_Sent_At__c is the mark, stamped BEFORE the
   * send so a crash between the two can never send twice). A customer who already has
   * both values (sales typed them in) is marked and not emailed.
   */
  async function sweep() {
    const mode = sendMode(env);
    if (mode === "off") return { mode, considered: 0, sent: 0, skipped: {} };
    const types = BATTERY_PROJECT_TYPES.map((t) => `'${soqlEscapeString(t)}'`).join(", ");
    const rows = (await d.sfQuery(
      `SELECT Id, Client__c, Sundial_Customer__c, Sundial_Customer__r.Name, Sundial_Customer__r.First_Name__c, ` +
        `Sundial_Customer__r.Primary_Email__c, Sundial_Customer__r.Client__c, ` +
        `Sundial_Customer__r.${CF.network}, Sundial_Customer__r.${CF.password} ` +
        `FROM ${SOLAR_SF_OBJECT} ` +
        `WHERE CreatedDate = LAST_N_DAYS:${SWEEP_LOOKBACK_DAYS} AND Stage__c = '${soqlEscapeString(PRE_AUDIT_STAGE)}' ` +
        `AND Sundial_Customer__c != null AND Sundial_Customer__r.${CF.sentAt} = null ` +
        `AND (Sundial_Customer__r.Project_Type__c IN (${types}) OR Battery_Only_Sale__c = true) ` +
        `ORDER BY CreatedDate LIMIT 200`
    )) || [];
    const skipped = {};
    const skip = (why) => { skipped[why] = (skipped[why] || 0) + 1; };
    const seen = new Set();
    let sent = 0;
    const slugs = new Map();
    for (const r of rows) {
      if (sent >= SWEEP_MAX_PER_TICK) { skip("tick_full"); continue; }
      const cust = r.Sundial_Customer__r || {};
      const customerId = r.Sundial_Customer__c;
      if (seen.has(customerId)) continue; // two projects, one customer: one email
      seen.add(customerId);
      // The project and its customer must be one tenant's; anything else is a data problem.
      if (!r.Client__c || cust.Client__c !== r.Client__c) { skip("tenant_mismatch"); continue; }
      if (!slugs.has(r.Client__c)) slugs.set(r.Client__c, await h.tenantSlug(r.Client__c));
      if (!integrationEnabled(WIFI_INTEGRATION, slugs.get(r.Client__c), env)) { skip("tenant_not_enabled"); continue; }
      if (!mayEmailCustomer({ mode, customerName: cust.Name })) { skip("send_mode"); continue; }
      const nowIso = d.now().toISOString();
      if (hasWifi(cust)) {
        // Nothing to ask for. Mark it so the sweep stops looking at this customer.
        await d.sfUpdateRecord(CUSTOMER_SF_OBJECT, customerId, { [CF.sentAt]: nowIso });
        skip("already_has_wifi");
        continue;
      }
      const email = String(cust.Primary_Email__c ?? "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { skip("no_email"); continue; }
      const brand = await h.brandFor(r.Client__c);
      // D-095 am. 1: the solar side's name when the tenant has one ("Harmon Solar").
      const companyName = brand?.solarCompanyName || brand?.companyName || "";
      // D-078: never another tenant's name, and never an email that names nobody.
      if (!companyName) { skip("no_company_name"); continue; }
      const token = newToken();
      const expiresAt = expiresAtFrom(d.now());
      await d.sfUpdateRecord(CUSTOMER_SF_OBJECT, customerId, {
        [CF.tokenHash]: hashToken(token),
        [CF.expiresAt]: expiresAt.toISOString(),
        [CF.sentAt]: nowIso,
      });
      const msg = buildWifiEmail({
        firstName: cust.First_Name__c, companyName, url: formUrl(token, base), expiresAt,
        phone: brand?.phone, accentColor: brand?.accentColor,
      });
      const res = await d.sendEmail({ to: email, subject: msg.subject, html: msg.html, text: msg.text, replyTo: wifiReplyTo(brand) });
      if (res?.ok) {
        sent += 1;
        console.log(JSON.stringify({ wifi: "sent", customer: customerId, project: r.Id, mode }));
      } else {
        // Left marked as sent: a bad address must not be retried every 15 minutes. Staff
        // clear Wi-Fi Form Sent At on the Customer to send a fresh link.
        skip("send_failed");
        console.error(JSON.stringify({ wifi: "send_failed", customer: customerId, error: String(res?.error || "unknown").slice(0, 200) }));
      }
    }
    const summary = { mode, considered: rows.length, sent, skipped };
    console.log(JSON.stringify({ wifi: "sweep", ...summary }));
    return summary;
  }

  return { view, submit, sweep };
}
