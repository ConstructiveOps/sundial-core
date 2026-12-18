// Tests for the homeowner Wi-Fi form (D-095): the public routes through the real router,
// and the EventBridge sweep, against an in-memory Salesforce and a recording email sink.
// Run:  node --test lambdas/sundial-service-public/wifi.test.js   (also in `npm test`)

import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "./index.js";
import { matchWifiPath, isWifiOrigin } from "./wifi.js";
import { hashToken, validateSubmission, sendMode, isTestCustomerName, isBatteryProject, formUrl, buildWifiEmail, TOKEN_RE } from "../../lib/wifi-form.js";

const TENANT = "a1W7y000007AszBEAS";
const OTHER_TENANT = "a1W7y000007OTHERAS";
const TOKEN = "Ab1_-cdefghijklmnopqrstuvwxyz0123"; // 33 chars, base64url alphabet
const NOW = new Date("2026-12-17T16:00:00Z");
const SECRET = "Sup3r secret pw!";

function world({ expiresAt = "2027-01-16T16:00:00Z", mode, customers, solars } = {}) {
  const custs = customers ?? [
    { Id: "CUS1", Name: "ZZ WIFI TEST — DO NOT USE", Client__c: TENANT, First_Name__c: "Zed", Primary_Email__c: "zz@example.com", Project_Type__c: "Battery and Solar", WiFi_Form_Token__c: hashToken(TOKEN), WiFi_Form_Expires_At__c: expiresAt, WiFi_Form_Sent_At__c: "2026-12-17T15:00:00Z", WiFi_Network_Name__c: null, WiFi_Password__c: null, WiFi_Submitted_At__c: null },
  ];
  const sols = solars ?? [
    { Id: "SOL1", Client__c: TENANT, Sundial_Customer__c: "CUS1", Stage__c: "Sold - Pending Review" },
    { Id: "SOL2", Client__c: TENANT, Sundial_Customer__c: "CUS1", Stage__c: "Cancelled" },
  ];
  const updates = [];
  const emails = [];
  const queries = [];
  const deps = {
    now: () => NOW,
    env: { WIFI_FORM_SEND_MODE: mode },
    sfQuery: async (soql) => {
      queries.push(soql);
      if (soql.includes("FROM Sundial_Tenant__c")) return soql.includes(TENANT) ? [{ Id: TENANT, Name: "harmon" }] : [{ Id: OTHER_TENANT, Name: "conops-demo" }];
      if (soql.includes("FROM Sundial_Customer__c WHERE WiFi_Form_Token__c")) {
        const m = soql.match(/WiFi_Form_Token__c = '([0-9a-f]+)'/);
        return custs.filter((c) => m && c.WiFi_Form_Token__c === m[1]).map((c) => ({ ...c }));
      }
      if (soql.includes("FROM Sundial_Solar__c WHERE Sundial_Customer__c")) {
        const id = soql.match(/Sundial_Customer__c = '([^']+)'/)[1];
        return sols.filter((s) => s.Sundial_Customer__c === id && !["Cancelled", "Archive"].includes(s.Stage__c)).map((s) => ({ Id: s.Id }));
      }
      if (soql.includes("FROM Sundial_Solar__c") && soql.includes("LAST_N_DAYS")) {
        return sols
          .filter((s) => s.Stage__c === "Sold - Pending Review")
          .map((s) => {
            const c = custs.find((x) => x.Id === s.Sundial_Customer__c);
            return c && !c.WiFi_Form_Sent_At__c && ["Battery Only", "Battery and Solar"].includes(c.Project_Type__c)
              ? { Id: s.Id, Client__c: s.Client__c, Sundial_Customer__c: c.Id, Sundial_Customer__r: { ...c } }
              : null;
          })
          .filter(Boolean);
      }
      return [];
    },
    sfUpdateRecord: async (obj, id, fields) => {
      updates.push({ obj, id, fields });
      const target = (obj === "Sundial_Customer__c" ? custs : sols).find((r) => r.Id === id);
      if (target) Object.assign(target, fields);
    },
    sendEmail: async (msg) => { emails.push(msg); return { ok: true, messageId: "m1" }; },
    brands: { brandFor: async () => ({ companyName: "Acme Electric", phone: "555-0100", email: "office@example.com" }) },
    getSupabaseClient: () => null,
    getSecret: async () => null,
    notifier: { notify: async () => {} },
    loadTaxTables: async () => null,
  };
  return { handler: createHandler(deps), updates, emails, queries, custs, sols };
}

const ev = (method, token, body, origin = "https://sundialcrm.com") => ({
  requestContext: { http: { method } },
  rawPath: `/prod/public/wifi/${token}`,
  headers: { Origin: origin },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

function captureLogs(fn) {
  const lines = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  console.log = (...a) => lines.push(a.join(" "));
  console.error = (...a) => lines.push(a.join(" "));
  console.warn = (...a) => lines.push(a.join(" "));
  return Promise.resolve(fn()).finally(() => Object.assign(console, orig)).then((r) => ({ r, lines }));
}

test("route: the Wi-Fi path, with or without the stage prefix", () => {
  assert.equal(matchWifiPath("/prod/public/wifi/abc"), "abc");
  assert.equal(matchWifiPath("/public/wifi/abc/"), "abc");
  assert.equal(matchWifiPath("/public/estimates/abc"), null);
  assert.equal(matchWifiPath("/public/wifi/abc/extra"), null);
});

test("CORS: sundialcrm.com and previews are allowed, anything else gets the site's own origin", async () => {
  assert.ok(isWifiOrigin("https://sundialcrm.com"));
  assert.ok(isWifiOrigin("https://conops-web-git-x.vercel.app"));
  assert.ok(!isWifiOrigin("https://evil.example.com"));
  const { handler } = world();
  const pre = await handler({ ...ev("OPTIONS", TOKEN), headers: { Origin: "https://evil.example.com" } });
  assert.equal(pre.statusCode, 204);
  assert.equal(pre.headers["Access-Control-Allow-Origin"], "https://sundialcrm.com");
  const ok = await handler(ev("OPTIONS", TOKEN));
  assert.equal(ok.headers["Access-Control-Allow-Origin"], "https://sundialcrm.com");
  assert.equal(ok.headers["Cache-Control"], "no-store");
});

test("view: 404 for an unknown or malformed token, 410 when expired, never the saved values", async () => {
  const { handler } = world();
  assert.equal((await handler(ev("GET", "short"))).statusCode, 404);
  assert.equal((await handler(ev("GET", "Zz1_-cdefghijklmnopqrstuvwxyz0123"))).statusCode, 404);
  const expired = world({ expiresAt: "2026-12-01T00:00:00Z" });
  assert.equal((await expired.handler(ev("GET", TOKEN))).statusCode, 410);
  const w = world();
  w.custs[0].WiFi_Network_Name__c = "HomeNet";
  w.custs[0].WiFi_Password__c = SECRET;
  const res = await w.handler(ev("GET", TOKEN));
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.firstName, "Zed");
  assert.equal(body.companyName, "Acme Electric");
  assert.ok(!res.body.includes("HomeNet") && !res.body.includes(SECRET), "the GET never returns what was saved");
});

test("submit: validates, writes the Customer and its OPEN projects, keeps the password exactly", async () => {
  const w = world();
  const bad = await w.handler(ev("POST", TOKEN, { networkName: "  ", password: "x" }));
  assert.equal(bad.statusCode, 400);
  assert.equal(JSON.parse(bad.body).code, "NETWORK_REQUIRED");
  const { r: res, lines } = await captureLogs(() => w.handler(ev("POST", TOKEN, { networkName: "  HomeNet ", password: ` ${SECRET}` })));
  assert.equal(res.statusCode, 200);
  const cust = w.updates.find((u) => u.obj === "Sundial_Customer__c");
  assert.deepEqual(cust.fields, { WiFi_Network_Name__c: "HomeNet", WiFi_Password__c: ` ${SECRET}`, WiFi_Submitted_At__c: NOW.toISOString() });
  const projects = w.updates.filter((u) => u.obj === "Sundial_Solar__c").map((u) => u.id);
  assert.deepEqual(projects, ["SOL1"], "the cancelled project is left alone");
  // Tenant scoping: the project read names the Customer's own tenant.
  assert.ok(w.queries.some((q) => q.includes("FROM Sundial_Solar__c WHERE Sundial_Customer__c = 'CUS1'") && q.includes(`Client__c = '${TENANT}'`)));
  const all = lines.join("\n");
  assert.ok(!all.includes(SECRET) && !all.includes("HomeNet") && !all.includes(TOKEN), "nothing secret in the logs");
});

test("submit: an expired link writes nothing", async () => {
  const w = world({ expiresAt: "2026-12-16T00:00:00Z" });
  const res = await w.handler(ev("POST", TOKEN, { networkName: "HomeNet", password: SECRET }));
  assert.equal(res.statusCode, 410);
  assert.equal(w.updates.length, 0);
});

function sweepWorld(mode) {
  return world({
    mode,
    customers: [
      { Id: "CZZ", Name: "ZZ WIFI TEST — DO NOT USE", Client__c: TENANT, First_Name__c: "Zed", Primary_Email__c: "zz@example.com", Project_Type__c: "Battery and Solar", WiFi_Form_Sent_At__c: null },
      { Id: "CREAL", Name: "Pat Real", Client__c: TENANT, First_Name__c: "Pat", Primary_Email__c: "pat@example.com", Project_Type__c: "Battery Only", WiFi_Form_Sent_At__c: null },
      { Id: "CSOLAR", Name: "ZZ Solar Only", Client__c: TENANT, First_Name__c: "Sol", Primary_Email__c: "sol@example.com", Project_Type__c: "Solar Only", WiFi_Form_Sent_At__c: null },
      { Id: "CHAS", Name: "ZZ Has WiFi", Client__c: TENANT, First_Name__c: "Has", Primary_Email__c: "has@example.com", Project_Type__c: "Battery Only", WiFi_Form_Sent_At__c: null, WiFi_Network_Name__c: "N", WiFi_Password__c: "P" },
    ],
    solars: [
      { Id: "S1", Client__c: TENANT, Sundial_Customer__c: "CZZ", Stage__c: "Sold - Pending Review" },
      { Id: "S1b", Client__c: TENANT, Sundial_Customer__c: "CZZ", Stage__c: "Sold - Pending Review" },
      { Id: "S2", Client__c: TENANT, Sundial_Customer__c: "CREAL", Stage__c: "Sold - Pending Review" },
      { Id: "S3", Client__c: TENANT, Sundial_Customer__c: "CSOLAR", Stage__c: "Sold - Pending Review" },
      { Id: "S4", Client__c: TENANT, Sundial_Customer__c: "CHAS", Stage__c: "Sold - Pending Review" },
    ],
  });
}

test("sweep, default (test) mode: only the ZZ battery customer is emailed, once, with a working link", async () => {
  const w = sweepWorld(undefined);
  const out = await w.handler({ task: "wifi-sweep" });
  assert.equal(out.mode, "test");
  assert.equal(w.emails.length, 1);
  assert.deepEqual(w.emails[0].to, "zz@example.com");
  assert.equal(w.emails[0].replyTo, "office@example.com");
  assert.equal(out.skipped.send_mode, 1, "the real customer is not emailed in test mode");
  assert.equal(out.skipped.already_has_wifi, 1);
  // The link's token hashes to what was stored; the token itself is not stored.
  const token = w.emails[0].text.match(/\/wifi#([A-Za-z0-9_-]+)/)[1];
  const stamp = w.updates.find((u) => u.id === "CZZ" && u.fields.WiFi_Form_Token__c);
  assert.equal(stamp.fields.WiFi_Form_Token__c, hashToken(token));
  assert.ok(!JSON.stringify(w.updates).includes(token));
  assert.equal(stamp.fields.WiFi_Form_Expires_At__c, "2027-01-16T16:00:00.000Z");
  // The emailed link opens the form.
  assert.equal((await w.handler(ev("GET", token))).statusCode, 200);
  // A second tick sends nothing more.
  await w.handler({ task: "wifi-sweep" });
  assert.equal(w.emails.length, 1);
});

test("sweep: off sends nothing, live sends to real battery customers too", async () => {
  const off = sweepWorld("off");
  await off.handler({ task: "wifi-sweep" });
  assert.equal(off.emails.length, 0);
  assert.equal(off.updates.length, 0);
  const live = sweepWorld("live");
  await live.handler({ task: "wifi-sweep" });
  assert.deepEqual(live.emails.map((e) => e.to).sort(), ["pat@example.com", "zz@example.com"]);
});

test("sweep: a tenant not enabled for the form is skipped", async () => {
  const w = world({
    mode: "live",
    customers: [{ Id: "CO", Name: "Other", Client__c: OTHER_TENANT, First_Name__c: "O", Primary_Email__c: "o@example.com", Project_Type__c: "Battery Only", WiFi_Form_Sent_At__c: null }],
    solars: [{ Id: "SO", Client__c: OTHER_TENANT, Sundial_Customer__c: "CO", Stage__c: "Sold - Pending Review" }],
  });
  const out = await w.handler({ task: "wifi-sweep" });
  assert.equal(w.emails.length, 0);
  assert.equal(out.skipped.tenant_not_enabled, 1);
});

test("lib: validation, switch, test names, battery types, the link and the email", () => {
  assert.equal(validateSubmission({ networkName: "a".repeat(65), password: "x" }).code, "NETWORK_TOO_LONG");
  assert.equal(validateSubmission({ networkName: "a", password: "x\ny" }).code, "INVALID_CHARACTERS");
  assert.equal(validateSubmission({ networkName: "a", password: "   " }).code, "PASSWORD_REQUIRED");
  assert.equal(sendMode({}), "test");
  assert.equal(sendMode({ WIFI_FORM_SEND_MODE: "LIVE" }), "live");
  assert.equal(sendMode({ WIFI_FORM_SEND_MODE: "yes" }), "test");
  assert.ok(isTestCustomerName("ZZ PORTAL TEST — DO NOT USE"));
  assert.ok(!isTestCustomerName("Zzyzx Smith"));
  assert.ok(isBatteryProject({ projectType: "Battery Only" }));
  assert.ok(isBatteryProject({ projectType: "Solar Only", batteryOnlySale: true }));
  assert.ok(!isBatteryProject({ projectType: "Solar Only" }));
  assert.equal(formUrl("tok", "https://sundialcrm.com/"), "https://sundialcrm.com/wifi#tok");
  assert.ok(TOKEN_RE.test("a".repeat(32)) && !TOKEN_RE.test("a".repeat(31)));
  const e = buildWifiEmail({ firstName: "<b>", companyName: "Acme & Co", url: "https://sundialcrm.com/wifi#t", expiresAt: new Date("2027-01-16T16:00:00Z") });
  assert.ok(e.html.includes("Hi &lt;b&gt;,") && e.html.includes("Acme &amp; Co"));
  assert.ok(e.text.includes("January 16, 2027"));
  assert.ok(!e.text.includes("\u2014"), "no em dash in the customer's email");
  assert.equal(e.subject, "Action Required \u2013 Wi-Fi Information Needed for Your Battery Installation");
  assert.ok(e.text.includes("This link is valid until January 16, 2027."));
  assert.ok(e.html.includes(">Submit My Wi-Fi Information</a>"));
  assert.ok(e.text.endsWith("Acme & Co"));
  assert.ok(e.text.includes("If you have any questions, please reply to this email.") && !e.text.includes("call us"));
});

test("D-095 am. 1: replies go to the tenant's wifiReplyTo list, the email signs with solarCompanyName", async () => {
  const { wifiReplyTo } = await import("./wifi.js");
  const { sanitizeBrand, emailList } = await import("../../lib/brand.js");
  assert.deepEqual(emailList("a@x.com, B@x.com; a@x.com, bad, <c@x.com>"), ["a@x.com", "b@x.com"]);
  assert.equal(sanitizeBrand({ wifiReplyTo: "a@x.com; b@x.com, nope" }).wifiReplyTo, "a@x.com, b@x.com");
  assert.equal(sanitizeBrand({ wifiReplyTo: "nope" }).wifiReplyTo, undefined);
  assert.equal(sanitizeBrand({ solarCompanyName: " Acme Solar " }).solarCompanyName, "Acme Solar");
  assert.equal(sanitizeBrand({ solarLogoUrl: "https://x.com/solar.png" }).solarLogoUrl, "https://x.com/solar.png");
  assert.equal(sanitizeBrand({ solarLogoUrl: "http://x.com/solar.png" }).solarLogoUrl, undefined);
  assert.deepEqual(wifiReplyTo({ wifiReplyTo: "a@x.com, b@x.com", email: "office@x.com" }), ["a@x.com", "b@x.com"]);
  assert.equal(wifiReplyTo({ email: "office@x.com" }), "office@x.com");
  assert.equal(wifiReplyTo({}), undefined);
  const e = buildWifiEmail({ firstName: "Zed", companyName: "Acme Solar", url: "https://sundialcrm.com/wifi#t", expiresAt: new Date("2027-01-16T16:00:00Z"), phone: "(555) 010-0000" });
  assert.ok(e.text.startsWith("Hi Zed,\n\nThank you for choosing Acme Solar for your battery system!"));
  assert.ok(e.text.includes("please reply to this email or call us at (555) 010-0000."));
});
