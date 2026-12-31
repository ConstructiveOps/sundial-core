// Tests for sundial-service-public — the customer page's backend, driven through
// the real router with an in-memory Salesforce and a recording activity sink.
// Run:  node --test lambdas/sundial-service-public/test.js   (also in `npm test`)

import test from "node:test";
import assert from "node:assert/strict";
import { createHandler, matchRoute } from "./index.js";
import { tablesFromRows } from "../../lib/tax-zones.js";
import { computeTotals, lineFromRecord, estimateFromRecord } from "../sundial-service-estimate/totals.js";

// D-083: the job's zone taxes the page. One test zone at the 8.6 these tests always used.
const TAX_TABLES = tablesFromRows({
  zones: [{ zone_code: "08PHOENIXR", description: "Phoenix - Retail", city_key: "PHOENIX", is_retail: true, tax_ids: ["CITY", "COUNTY", "LABSERVE"] }],
  rates: [{ tax_id: "CITY", schedule: [{ start: "2021-01-01", rate: 2.3 }] }, { tax_id: "COUNTY", schedule: [{ start: "2021-01-01", rate: 6.3 }] }, { tax_id: "LABSERVE", schedule: [{ start: "2021-01-01", rate: 0 }] }],
  categories: [{ category_id: "RETAIL", tax_ids: ["CITY", "COUNTY"] }, { category_id: "LABSERV", tax_ids: ["LABSERVE"] }],
});

const TENANT = "a1W7y000007AszBEAS";
const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";
const NOW = new Date("2026-09-12T15:00:00Z");

function fake({ status = "Sent", expiresAt = "2026-10-30T00:00:00Z", version = 1, approvedAt = null } = {}) {
  const est = {
    Id: "EST000000000000001", Name: "EST-00042", Client__c: TENANT, Status__c: status, Version__c: version,
    Public_Token__c: TOKEN, Public_Token_Expires_At__c: expiresAt, Customer_Name_at_Creation__c: "Ann Lee",
    Address_at_Creation__c: "123 N Main St, Phoenix, AZ 85001", Tax_Rate__c: 8.6, Deposit_Required__c: true,
    Deposit_Type__c: "Percent", Deposit_Value__c: 25, Valid_Until__c: "2026-10-12", Approved_At__c: approvedAt,
    Service_Job__c: "SVC000000000000001", Is_Template__c: false,
    // The send wrote v1's PDF; a later version without one must NOT fall back to it.
    Version_Log__c: JSON.stringify([{ version: 1, total: 405.32, pdfKey: "SUNDIAL/EST000000000000001/estimate-v1.pdf" }, { version: 2, total: 405.32, pdfKey: null }]),
  };
  const lines = [
    { Id: "SL1", Estimate__c: est.Id, Client__c: TENANT, Description__c: "Standard service call", Kind__c: "Labor", Quantity__c: 1, Unit_Price__c: 275, Line_Total__c: 275, Taxable__c: false, Stage__c: "Proposed" },
    { Id: "SL2", Estimate__c: est.Id, Client__c: TENANT, Description__c: "Disconnect", Kind__c: "Material", Quantity__c: 1, Unit_Price__c: 120, Line_Total__c: 120, Taxable__c: true, Stage__c: "Proposed" },
  ];
  const updates = [];
  const activity = [];
  const notes = [];
  const deps = {
    sfQuery: async (soql) => {
      if (soql.includes("FROM Sundial_Estimate__c")) return soql.includes(`Public_Token__c = '${TOKEN}'`) ? [{ ...est }] : [];
      if (soql.includes("FROM Sundial_Service_Line__c")) return lines.map((l) => ({ ...l }));
      if (soql.includes("Tax_Zone_Code__c, Tax_Zone_Label__c, Bill_To_Type__c FROM Sundial_Service_Job__c")) return [{ Id: est.Service_Job__c, Tax_Zone_Code__c: "08PHOENIXR", Bill_To_Type__c: "Customer" }];
      // The estimate's tenant exists and is the PRIMARY tenant (D-078): SERVICE_BRAND_NAME
      // (`brandName` below) is the primary tenant's name and only names the primary tenant.
      if (soql.includes("FROM Sundial_Tenant__c")) return [{ Id: TENANT, Name: "harmon" }];
      return [];
    },
    // No secrets configured unless a test says so (and never a real Secrets Manager call).
    getSecret: async () => ({}),
    sfUpdateRecord: async (obj, id, fields) => {
      updates.push({ obj, id, fields });
      const target = obj === "Sundial_Estimate__c" ? est : lines.find((l) => l.Id === id);
      Object.assign(target, fields);
      return { ok: true, id };
    },
    getSupabaseClient: async () => ({ from: () => ({ insert: async (row) => { activity.push(row); return { error: null }; } }) }),
    now: () => NOW,
    loadTaxTables: async (slug) => (slug === "harmon" ? TAX_TABLES : null),
    brandName: "Acme Solar",
    // Notifications (D-074): recorded, never delivered.
    notifier: { toOffice: async (n) => (notes.push(n), { inserted: 1, skipped: 0, pushed: 0 }) },
  };
  return { est, lines, updates, activity, notes, deps };
}
const call = (h, method, path, body) =>
  h({ requestContext: { http: { method } }, rawPath: path, headers: { origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined })
    .then((r) => ({ status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }));

test("matchRoute: token captured, stage prefix stripped, unknown 404", () => {
  assert.deepEqual(matchRoute("GET", `/prod/public/estimates/${TOKEN}`), { name: "view", token: TOKEN });
  assert.deepEqual(matchRoute("POST", `/public/estimates/${TOKEN}/accept`), { name: "accept", token: TOKEN });
  assert.equal(matchRoute("GET", "/public/estimates"), null);
});

test("view: renders the customer document, marks Sent → Viewed once, reports canAccept + totals", async () => {
  const f = fake();
  const h = createHandler(f.deps);
  const r = await call(h, "GET", `/public/estimates/${TOKEN}`);
  assert.equal(r.status, 200);
  assert.ok(r.body.html.includes("Standard service call"));
  assert.ok(r.body.html.includes("Acme Solar"));
  assert.ok(!r.body.html.includes("PREVIEW"), "customer mode has no watermark");
  assert.equal(r.body.number, "EST-00042");
  assert.equal(r.body.status, "Viewed");
  assert.equal(r.body.canAccept, true);
  assert.equal(r.body.pdfUrl, "https://sfsolproj.s3.us-west-1.amazonaws.com/SUNDIAL/EST000000000000001/estimate-v1.pdf");
  // Version 2's send had no PDF → no link, and never v1's stale one.
  const f2 = fake({ version: 2 });
  const r2 = await call(createHandler({ ...f2.deps, now: () => NOW }), "GET", `/public/estimates/${TOKEN}`);
  assert.equal(r2.body.pdfUrl, null);
  assert.equal(r.body.total, 405.32); // 395 + 8.6% of 120
  assert.equal(r.body.depositAmount, 101.33);
  assert.equal(f.est.Status__c, "Viewed");
  assert.equal(f.activity.length, 1);
  assert.equal(f.activity[0].actor_name, "Customer");
  assert.equal(f.activity[0].client_sf_id, TENANT);
  // Second view: no status change, no second activity row.
  await call(h, "GET", `/public/estimates/${TOKEN}`);
  assert.equal(f.activity.length, 1);
});

test("view: wrong token → 404, expired → 410, template → 404, malformed → 404 without a query", async () => {
  const f = fake();
  const h = createHandler(f.deps);
  assert.equal((await call(h, "GET", "/public/estimates/zzzzzzzzzzzzzzzzzzzzzzzz")).status, 404);
  assert.equal((await call(h, "GET", "/public/estimates/short")).status, 404);
  const g = fake({ expiresAt: "2026-09-01T00:00:00Z" });
  assert.equal((await call(createHandler(g.deps), "GET", `/public/estimates/${TOKEN}`)).status, 410);
});

test("accept: needs a name; approves online, promotes Proposed lines, writes the activity row with the customer as actor; idempotent", async () => {
  const f = fake();
  const h = createHandler(f.deps);
  const noName = await call(h, "POST", `/public/estimates/${TOKEN}/accept`, {});
  assert.equal(noName.status, 400);
  const ok = await call(h, "POST", `/public/estimates/${TOKEN}/accept`, { name: "  Ann Lee  " });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.status, "Approved");
  assert.equal(ok.body.approvedByName, "Ann Lee");
  assert.equal(f.est.Approval_Method__c, "Online");
  assert.equal(f.est.Approved_Version__c, 1);
  assert.equal(f.est.Approved_Amount__c, 405.32);
  assert.ok(f.lines.every((l) => l.Stage__c === "Approved"));
  const row = f.activity.find((a) => a.event === "estimate_approved");
  assert.equal(row.actor_name, "Customer: Ann Lee");
  assert.equal(row.job_sf_id, "SVC000000000000001");
  const again = await call(h, "POST", `/public/estimates/${TOKEN}/accept`, { name: "Ann Lee" });
  assert.equal(again.body.alreadyApproved, true);
  assert.equal(f.activity.filter((a) => a.event === "estimate_approved").length, 1);
  // The office's bell (D-074): once, keyed on the approved version.
  assert.equal(f.notes.length, 1);
  assert.deepEqual([f.notes[0].category, f.notes[0].kind, f.notes[0].tenantId], ["customer_approval", "estimate_approved", f.est.Client__c]);
  assert.equal(f.notes[0].title, `Approved online: ${f.est.Name} · ${f.est.Customer_Name_at_Creation__c} — $405.32`);
  assert.equal(f.notes[0].url, `/service/estimates/${f.est.Id}`);
  assert.equal(f.notes[0].dedupeKey, `money:approved:${f.est.Id}:1`);
});

// ---------------------------------------------------------------------------
// D-072 amendment 24 (2026-12-31): the page's fingerprint, and the PDF link
// ---------------------------------------------------------------------------
/** The office's edit: change the records, then store the new totals, as recomputeAndStore does. */
function officeEdit(f, change = () => {}) {
  change(f);
  const tax = { categoryRates: { RETAIL: 8.6, LABSERV: 0 }, billToType: "Customer" };
  Object.assign(f.est, computeTotals(f.lines.map(lineFromRecord), estimateFromRecord(f.est, tax)).fields, { Tax_Rate__c: 8.6, Tax_Jurisdiction__c: "Phoenix" });
}
async function recordWarnings(fn) {
  const real = console.warn;
  const said = [];
  console.warn = (...a) => said.push(a.join(" "));
  try {
    return { result: await fn(), said };
  } finally {
    console.warn = real;
  }
}
const path = `/public/estimates/${TOKEN}`;

test("accept: an estimate changed after the page was opened is 409 ESTIMATE_CHANGED with nothing written, logged or sent; after a reload it approves", async () => {
  const edits = {
    price: (f) => Object.assign(f.lines[1], { Unit_Price__c: 150, Line_Total__c: 150 }),
    scope: (f) => (f.est.Scope_Summary__c = "Also the roof."),
    "line order": (f) => f.lines.reverse(),
    deposit: (f) => (f.est.Deposit_Value__c = 50),
    "a line reworded, same total": (f) => (f.lines[0].Description__c = "Extended service call"),
    "a line removed": (f) => (f.lines[1].Stage__c = "Removed"),
  };
  for (const [what, change] of Object.entries(edits)) {
    const f = fake();
    officeEdit(f);
    const h = createHandler(f.deps);
    const opened = await call(h, "GET", path);
    assert.match(opened.body.seen, /^e1:[0-9a-f]{64}$/);
    officeEdit(f, change);
    const counts = [f.updates.length, f.activity.length, f.notes.length];
    const r = await call(h, "POST", `${path}/accept`, { name: "Ann Lee", seen: opened.body.seen });
    assert.equal(r.status, 409, what);
    assert.deepEqual(r.body, { error: "estimate_changed", code: "ESTIMATE_CHANGED", message: "This estimate was updated after you opened it. Please look over the new version, then approve." });
    assert.deepEqual([f.updates.length, f.activity.length, f.notes.length], counts, `${what}: no write, no activity, no notification`);
    assert.equal(f.est.Status__c, "Viewed");

    const reloaded = await call(h, "GET", path);
    assert.notEqual(reloaded.body.seen, opened.body.seen, what);
    const ok = await call(h, "POST", `${path}/accept`, { name: "Ann Lee", seen: reloaded.body.seen });
    assert.equal(ok.status, 200, what);
    assert.equal(f.est.Approved_Amount__c, reloaded.body.total);
  }
});

test("accept: a matching `seen` approves and the activity row keeps it; a missing or blank one approves with a warning; an approved estimate answers alreadyApproved whatever is sent", async () => {
  const f = fake();
  officeEdit(f);
  const h = createHandler(f.deps);
  const { seen } = (await call(h, "GET", path)).body;
  const { result, said } = await recordWarnings(() => call(h, "POST", `${path}/accept`, { name: "Ann Lee", seen }));
  assert.equal(result.status, 200);
  assert.deepEqual(said, []);
  assert.equal(f.activity.find((a) => a.event === "estimate_approved").details.fingerprint, seen, "what the customer approved");
  assert.equal((await call(h, "GET", path)).body.seen, seen, "approving does not change the document");
  const again = await call(h, "POST", `${path}/accept`, { name: "Ann Lee", seen: "e1:old" });
  assert.deepEqual([again.status, again.body.alreadyApproved], [200, true]);

  for (const body of [{ name: "Ann Lee" }, { name: "Ann Lee", seen: "" }, { name: "Ann Lee", seen: null }]) {
    const g = fake();
    officeEdit(g);
    const hg = createHandler(g.deps);
    const r = await recordWarnings(() => call(hg, "POST", `${path}/accept`, body));
    assert.equal(r.result.status, 200);
    assert.equal(g.est.Status__c, "Approved");
    assert.equal(r.said.length, 1);
    assert.match(r.said[0], /EST-00042$/);
    assert.ok(!r.said[0].includes(TOKEN) && !r.said[0].includes("Ann"), "no token, no name");
    assert.equal(g.activity.find((a) => a.event === "estimate_approved").details.fingerprint, seen, "stored even when the page did not send one");
  }
  // Anything else is not the document the page showed.
  const j = fake();
  officeEdit(j);
  assert.equal((await call(createHandler(j.deps), "POST", `${path}/accept`, { name: "Ann Lee", seen: 7 })).status, 409);
});

test("the PDF link shows only while the page says what the PDF says; an older entry is held to its total", async () => {
  const pdf = "https://sfsolproj.s3.us-west-1.amazonaws.com/SUNDIAL/EST000000000000001/estimate-v1.pdf";
  const link = async (f) => (await call(createHandler(f.deps), "GET", path)).body.pdfUrl;
  const withEntry = (f, entry) => (f.est.Version_Log__c = JSON.stringify([{ version: 1, pdfKey: "SUNDIAL/EST000000000000001/estimate-v1.pdf", ...entry }]));
  const reword = (f) => (f.lines[0].Description__c = "Extended service call");

  const f = fake();
  officeEdit(f);
  const { seen, total } = (await call(createHandler(f.deps), "GET", path)).body;
  withEntry(f, { total, fingerprint: seen });
  assert.equal(await link(f), pdf);
  const ok = await call(createHandler(f.deps), "POST", `${path}/accept`, { name: "Ann Lee", seen });
  assert.equal(ok.body.pdfUrl, pdf, "kept through the approval");
  assert.equal(await link(f), pdf);
  officeEdit(f, reword);
  assert.equal(await link(f), null, "same total, other words: not this PDF");

  // Entries from before the fingerprint.
  const old = fake();
  officeEdit(old);
  withEntry(old, { total });
  assert.equal(await link(old), pdf);
  officeEdit(old, (x) => Object.assign(x.lines[1], { Unit_Price__c: 150, Line_Total__c: 150 }));
  assert.equal(await link(old), null, "the total moved");
  const none = fake();
  officeEdit(none);
  withEntry(none, {});
  assert.equal(await link(none), null, "no total to compare");
});

test("accept on a declined/unsent estimate is 409; decline works and refuses after approval", async () => {
  const f = fake({ status: "Draft", version: 0 });
  const h = createHandler(f.deps);
  const r = await call(h, "POST", `/public/estimates/${TOKEN}/accept`, { name: "X" });
  assert.equal(r.status, 409);
  const g = fake();
  const h2 = createHandler(g.deps);
  const dec = await call(h2, "POST", `/public/estimates/${TOKEN}/decline`, { reason: "Too expensive" });
  assert.equal(dec.status, 200);
  assert.equal(g.est.Status__c, "Declined");
  assert.equal(g.est.Declined_Reason__c, "Too expensive");
  assert.equal(g.notes[0].kind, "estimate_declined");
  assert.equal(g.notes[0].category, "customer_approval", "declines share the approvals switch (2026-12-08)");
  assert.equal(g.notes[0].body, "Reason: Too expensive");
  const k = fake({ status: "Approved" });
  assert.equal((await call(createHandler(k.deps), "POST", `/public/estimates/${TOKEN}/decline`, {})).status, 409);
});

// ---------------------------------------------------------------------------
// Payments on the hosted page (D-072 amendment 8, 2026-09-17)
// ---------------------------------------------------------------------------
import { paymentSummary, CHECKOUT_KINDS } from "./index.js";

test("paymentSummary: what the page offers, from the records alone", () => {
  const est = { Status__c: "Approved", Deposit_Required__c: true, Deposit_Amount__c: 101.33, Deposit_Paid_At__c: null };
  const job = { Bill_To_Type__c: "Customer", Customer_Card_on_File__c: false };
  // Approved + deposit due → deposit (and it also keeps the card).
  assert.equal(paymentSummary({ est, job, invoice: null, configured: true }).next, "deposit");
  // Deposit paid, no card yet → setup. Card on file → nothing.
  assert.equal(paymentSummary({ est: { ...est, Deposit_Paid_At__c: "2026-09-17T00:00:00Z" }, job, invoice: null, configured: true }).next, "setup");
  assert.equal(paymentSummary({ est: { ...est, Deposit_Paid_At__c: "x" }, job: { ...job, Customer_Card_on_File__c: true }, invoice: null, configured: true }).next, null);
  // No deposit on the estimate, approved, no card → setup; not yet approved → nothing.
  assert.equal(paymentSummary({ est: { ...est, Deposit_Required__c: false }, job, invoice: null, configured: true }).next, "setup");
  // Not yet approved: no deposit — but with a JOB the card step is offered (amendment 11); with no job, nothing.
  assert.equal(paymentSummary({ est: { ...est, Status__c: "Sent" }, job, invoice: null, configured: true }).next, "setup");
  assert.equal(paymentSummary({ est: { ...est, Status__c: "Sent" }, job: null, invoice: null, configured: true }).next, null);
  // A live invoice with a balance wins over everything; a paid one offers nothing.
  const inv = { Name: "SVC-00003", Status__c: "Issued", Total__c: 405.32, Paid_Amount__c: 101.33 };
  const s = paymentSummary({ est: { ...est, Status__c: "Invoiced" }, job, invoice: inv, configured: true });
  assert.equal(s.next, "balance");
  assert.deepEqual(s.invoice, { number: "SVC-00003", status: "Issued", total: 405.32, paid: 101.33, balance: 303.99 });
  assert.equal(paymentSummary({ est, job, invoice: { ...inv, Status__c: "Paid", Paid_Amount__c: 405.32 }, configured: true }).next, null);
  assert.equal(paymentSummary({ est, job, invoice: { ...inv, Status__c: "Void" }, configured: true }).next, "deposit"); // a void invoice is no invoice
  // Any Bill To may pay by card (2026-11-19): a partner-billed job WITH a payer record is offered the
  // balance like anyone else; one that names its payer by name only has no record to keep a card on → nothing.
  assert.equal(paymentSummary({ est, job: { ...job, Bill_To_Type__c: "Manufacturer", Bill_To_Customer__c: "CUS000000000000002" }, invoice: inv, configured: true }).next, "balance");
  assert.equal(paymentSummary({ est, job: { ...job, Bill_To_Type__c: "Manufacturer", Bill_To_Customer__c: null }, invoice: inv, configured: true }).next, null);
  // Stripe not configured: nothing offered, and the page is told why.
  const off = paymentSummary({ est, job, invoice: null, configured: false });
  assert.equal(off.next, null);
  assert.equal(off.configured, false);
  assert.match(off.unavailable, /isn't set up yet/);
  assert.deepEqual(CHECKOUT_KINDS, ["setup", "deposit", "balance"]);
});

test("checkout: re-derives the step, finds-or-creates the Stripe customer, builds the session on the tenant's keys, never trusts the browser's kind", async () => {
  const f = fake({ status: "Approved", approvedAt: "2026-09-12T00:00:00Z" });
  f.est.Sundial_Customer__c = "CUS000000000000001";
  f.est.Deposit_Amount__c = 101.33;
  const job = { Id: "SVC000000000000001", Name: "SVC-00003", Client__c: TENANT, Status__c: "Scheduled", Bill_To_Type__c: "Customer", Sundial_Customer__c: "CUS000000000000001", Customer_Card_on_File__c: false, Customer_Name_at_Creation__c: "Ann Lee" };
  const customer = { Id: "CUS000000000000001", Name: "Ann Lee", Client__c: TENANT, Primary_Email__c: "ann@example.com", Primary_Phone__c: "(602) 555-0100", Stripe_Customer_Id__c: null };
  const invoices = [];
  const stripeCalls = [];
  const deps = {
    ...f.deps,
    sfQuery: async (soql) => {
      if (soql.includes("FROM Sundial_Service_Job__c")) return [{ ...job }];
      if (soql.includes("FROM Sundial_Customer__c")) return [{ ...customer }];
      if (soql.includes("FROM Sundial_Service_Invoice__c")) return invoices.map((i) => ({ ...i }));
      if (soql.includes("FROM Sundial_Tenant__c")) return [{ Id: TENANT, Name: "harmon" }];
      return f.deps.sfQuery(soql);
    },
    sfUpdateRecord: async (obj, id, fields) => {
      if (obj === "Sundial_Customer__c") { Object.assign(customer, fields); f.updates.push({ obj, id, fields }); return { ok: true, id }; }
      return f.deps.sfUpdateRecord(obj, id, fields);
    },
    getSecret: async (name) => (name === "sundial/stripe" ? { tenants: { harmon: { secretKey: "sk_test_h", webhookSecret: "whsec_h" } } } : {}),
    fetchUrl: async (url, init) => {
      stripeCalls.push({ url, init });
      if (url.endsWith("/customers") && init.method === "POST") return { ok: true, status: 200, json: async () => ({ id: "cus_new" }) };
      if (url.includes("/customers/cus_")) return { ok: true, status: 200, json: async () => ({ id: url.split("/").pop() }) };
      if (url.endsWith("/checkout/sessions")) return { ok: true, status: 200, json: async () => ({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" }) };
      return { ok: false, status: 500, json: async () => ({}) };
    },
    publicBaseUrl: "https://sundial.example.com/",
  };
  const h = createHandler(deps);

  // The page is told what to offer.
  let r = await call(h, "GET", `/public/estimates/${TOKEN}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.payment.configured, true);
  assert.equal(r.body.payment.next, "deposit");
  assert.equal(r.body.payment.depositAmount, 101.33);

  // Asking for the wrong step is refused before Stripe is touched.
  r = await call(h, "POST", `/public/estimates/${TOKEN}/checkout`, { kind: "balance" });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "CHECKOUT_NOT_APPLICABLE");
  assert.equal(stripeCalls.length, 0);
  assert.equal((await call(h, "POST", `/public/estimates/${TOKEN}/checkout`, { kind: "bogus" })).body.code, "KIND_INVALID");

  // The deposit: a Stripe customer is created and remembered on the hub, the session charges the deposit and keeps the card.
  r = await call(h, "POST", `/public/estimates/${TOKEN}/checkout`, { kind: "deposit" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.url, "https://checkout.stripe.com/c/pay/cs_1");
  assert.equal(r.body.mode, "test");
  assert.equal(customer.Stripe_Customer_Id__c, "cus_new");
  const session = stripeCalls.find((c) => c.url.endsWith("/checkout/sessions"));
  const p = new URLSearchParams(session.init.body);
  assert.equal(session.init.headers.Authorization, "Bearer sk_test_h");
  assert.equal(p.get("mode"), "payment");
  assert.equal(p.get("customer"), "cus_new");
  assert.equal(p.get("line_items[0][price_data][unit_amount]"), "10133");
  assert.equal(p.get("line_items[0][price_data][product_data][name]"), "Deposit — EST-00042 (Acme Solar)");
  assert.equal(p.get("payment_intent_data[setup_future_usage]"), "off_session");
  assert.equal(p.get("payment_intent_data[metadata][kind]"), "deposit");
  assert.equal(p.get("payment_intent_data[metadata][jobId]"), "SVC000000000000001");
  assert.equal(p.get("payment_intent_data[metadata][tenantId]"), TENANT);
  assert.equal(p.get("success_url"), `https://sundial.example.com/estimate/${TOKEN}?checkout=success&kind=deposit`);
  assert.equal(p.get("cancel_url"), `https://sundial.example.com/estimate/${TOKEN}?checkout=cancel`);
  assert.ok(f.activity.some((a) => a.details?.checkout === "deposit" && a.details.amount === 101.33));

  // Deposit paid (the webhook stamped it), the customer id is reused: a setup session, no charge.
  f.est.Deposit_Paid_At__c = "2026-09-13T00:00:00Z";
  stripeCalls.length = 0;
  r = await call(h, "POST", `/public/estimates/${TOKEN}/checkout`, { kind: "setup" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(!stripeCalls.some((c) => c.url.endsWith("/customers") && c.init.method === "POST"), "no second Stripe customer");
  const setup = new URLSearchParams(stripeCalls.find((c) => c.url.endsWith("/checkout/sessions")).init.body);
  assert.equal(setup.get("mode"), "setup");
  assert.equal(setup.get("customer"), "cus_new");
  assert.equal(setup.get("setup_intent_data[metadata][kind]"), "setup");

  // Invoiced with a balance: the balance session names the invoice.
  job.Customer_Card_on_File__c = true;
  f.est.Status__c = "Invoiced";
  invoices.push({ Id: "INV000000000000001", Name: "SVC-00003", Service_Job__c: job.Id, Client__c: TENANT, Status__c: "Sent", Total__c: 405.32, Paid_Amount__c: 101.33 });
  stripeCalls.length = 0;
  r = await call(h, "POST", `/public/estimates/${TOKEN}/checkout`, { kind: "balance" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const bal = new URLSearchParams(stripeCalls.find((c) => c.url.endsWith("/checkout/sessions")).init.body);
  assert.equal(bal.get("line_items[0][price_data][unit_amount]"), "30399");
  assert.equal(bal.get("payment_intent_data[metadata][invoiceId]"), "INV000000000000001");
  assert.equal(bal.get("payment_intent_data[metadata][kind]"), "balance");

  // No Stripe for this tenant → 503 with a plain message, and the page's summary says so.
  const off = createHandler({ ...deps, getSecret: async () => ({}) });
  r = await call(off, "POST", `/public/estimates/${TOKEN}/checkout`, { kind: "balance" });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, "STRIPE_NOT_CONFIGURED");
  r = await call(off, "GET", `/public/estimates/${TOKEN}`);
  assert.equal(r.body.payment.next, null);
  assert.match(r.body.payment.unavailable, /isn't set up/);
});

// ---------------------------------------------------------------------------
// The customer's job report + receipt (D-072 amendment 10)
// ---------------------------------------------------------------------------
test("report: the token resolves the job; the document carries the sections, the summary and the receipt; wrong / expired tokens are 404 / 410", async () => {
  const RTOKEN = "rep_abcdefghijklmnopqrstuvwxyz0123";
  const job = {
    Id: "SVC000000000000009", Name: "SVC-00009", Client__c: TENANT, Bill_To_Type__c: "Customer", Estimate__c: "EST000000000000001",
    Customer_Name_at_Creation__c: "Cy Diaz", Address_at_Creation__c: "3 Elm St, Phoenix, AZ 85001", Primary_Email_at_Creation__c: "cy@example.com",
    Customer_Summary__c: "Replaced the failed breaker.",
    Report_Sections__c: JSON.stringify({ sections: [{ id: "a", photoKey: "SUNDIAL/SVC000000000000009/photos/SC1/before.jpg", caption: "Arc marks on the bus." }, { id: "b", caption: "Lugs torqued." }] }),
    Report_Public_Token__c: RTOKEN, Report_Token_Expires_At__c: "2027-09-01T00:00:00Z", Report_Sent_At__c: "2026-09-16T18:00:00Z", Report_PDF_S3_Key__c: "SUNDIAL/SVC000000000000009/job-report-1.pdf",
  };
  const invoice = { Id: "INV1", Name: "SVC-00009", Client__c: TENANT, Service_Job__c: job.Id, Status__c: "Paid", Subtotal__c: 395, Discount_Amount__c: 0, Tax_Amount__c: 10.32, Total__c: 405.32, Paid_Amount__c: 405.32, Paid_At__c: "2026-09-16T18:00:00Z", Bill_To_Type__c: "Customer" };
  const f = fake();
  const deps = {
    ...f.deps,
    sfQuery: async (soql) => {
      if (soql.includes("FROM Sundial_Service_Job__c")) return soql.includes(`Report_Public_Token__c = '${RTOKEN}'`) ? [{ ...job }] : [];
      if (soql.includes("FROM Sundial_Service_Invoice__c")) return [{ ...invoice }];
      if (soql.includes("FROM Sundial_Service_Payment__c")) return [{ Id: "P1", Invoice__c: "INV1", Status__c: "Succeeded", Type__c: "Payment", Method__c: "Card", Amount__c: 405.32, Received_At__c: "2026-09-16T18:00:00Z" }];
      if (soql.includes("FROM Sundial_Service_Call__c")) return [{ Id: "SC1", Name: "SC-00001", Scheduled_Start__c: "2026-09-14T16:00:00Z", Tech__r: { First_Name__c: "Jake", Last_Name__c: "Dorsey" } }];
      if (soql.includes("FROM Sundial_Estimate__c") && soql.includes("Id = 'EST000000000000001'")) return [{ ...f.est }];
      return f.deps.sfQuery(soql);
    },
    listFiles: async (id) => [{ key: `SUNDIAL/${id}/photos/SC1/before.jpg`, publicUrl: "https://s3/before.jpg", size: 10, lastModified: "2026-09-14T17:00:00Z" }],
  };
  const h = createHandler(deps);
  const r = await call(h, "GET", `/public/reports/${RTOKEN}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.title, "Job report SVC-00009");
  assert.equal(r.body.customerName, "Cy Diaz");
  assert.equal(r.body.sections, 2);
  assert.equal(r.body.receipt, true);
  assert.equal(r.body.paid, true);
  assert.equal(r.body.pdfUrl, "https://sfsolproj.s3.us-west-1.amazonaws.com/SUNDIAL/SVC000000000000009/job-report-1.pdf");
  assert.ok(r.body.html.includes("Acme Solar"));
  assert.ok(r.body.html.includes("Replaced the failed breaker."));
  assert.ok(r.body.html.includes('src="https://s3/before.jpg"'));
  assert.ok(r.body.html.includes("Jake Dorsey · Sep 14, 2026"));
  assert.ok(r.body.html.includes("Receipt · SVC-00009"));
  assert.ok(r.body.html.includes("Standard service call"));
  assert.ok(r.body.html.includes("Paid in full"));
  assert.ok(!r.body.html.includes("PREVIEW"));
  assert.equal((await call(h, "GET", "/public/reports/rep_zzzzzzzzzzzzzzzzzzzzzzzzzzzz")).status, 404);
  assert.equal((await call(h, "GET", "/public/reports/short")).status, 404);
  job.Report_Token_Expires_At__c = "2026-01-01T00:00:00Z";
  assert.equal((await call(h, "GET", `/public/reports/${RTOKEN}`)).status, 410);
  // A partner-billed job: the customer's page has no receipt even though the invoice is paid.
  job.Report_Token_Expires_At__c = "2027-09-01T00:00:00Z";
  job.Bill_To_Type__c = "Manufacturer";
  const p = await call(h, "GET", `/public/reports/${RTOKEN}`);
  assert.equal(p.body.receipt, false);
  assert.ok(!p.body.html.includes("Receipt ·"));
});

// ---------------------------------------------------------------------------
// D-078 — another tenant's customer is sent back to THAT tenant's site, under its name
// ---------------------------------------------------------------------------
test("D-078: a NON-primary tenant's checkout returns to its own public address and carries its own name; with no address it is a clean 503 — never the primary tenant's site or name", async () => {
  const DEMO = "a1W000000000DEMO01";
  const world = (brandBlock) => {
    const f = fake({ status: "Approved", approvedAt: "2026-09-12T00:00:00Z" });
    f.est.Client__c = DEMO;
    f.est.Sundial_Customer__c = "CUS000000000000001";
    f.est.Deposit_Amount__c = 101.33;
    f.lines.forEach((l) => (l.Client__c = DEMO));
    const job = { Id: "SVC000000000000001", Name: "SVC-00003", Client__c: DEMO, Status__c: "Scheduled", Bill_To_Type__c: "Customer", Sundial_Customer__c: "CUS000000000000001", Customer_Card_on_File__c: false, Customer_Name_at_Creation__c: "Ann Lee" };
    const customer = { Id: "CUS000000000000001", Name: "Ann Lee", Client__c: DEMO, Primary_Email__c: "ann@example.com", Stripe_Customer_Id__c: "cus_demo" };
    const stripeCalls = [];
    const secretReads = [];
    const h = createHandler({
      ...f.deps,
      sfQuery: async (soql) => {
        if (soql.includes("FROM Sundial_Service_Job__c")) return [{ ...job }];
        if (soql.includes("FROM Sundial_Customer__c")) return [{ ...customer }];
        if (soql.includes("FROM Sundial_Service_Invoice__c")) return [];
        if (soql.includes("FROM Sundial_Tenant__c")) return [{ Id: DEMO, Name: "conops-demo" }];
        return f.deps.sfQuery(soql);
      },
      getSecret: async (name) => {
        secretReads.push(name);
        if (name === "sundial/stripe") return { tenants: { harmon: { secretKey: "sk_live_h" }, "conops-demo": { secretKey: "sk_test_demo" } } };
        if (name === "sundial/brand") return { harmon: { companyName: "Harmon Service" }, ...(brandBlock ? { "conops-demo": brandBlock } : {}) };
        return {};
      },
      fetchUrl: async (url, init) => {
        stripeCalls.push({ url, init });
        if (url.includes("/customers/cus_")) return { ok: true, status: 200, json: async () => ({ id: url.split("/").pop() }) };
        if (url.endsWith("/checkout/sessions")) return { ok: true, status: 200, json: async () => ({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" }) };
        return { ok: false, status: 500, json: async () => ({}) };
      },
      // The Lambda's own values — the PRIMARY tenant's site and name.
      publicBaseUrl: "https://sundial.harmonelectric.net",
      brandName: "Harmon Electric",
    });
    return { h, stripeCalls, secretReads };
  };

  // Configured: its own publicUrl (here defaulting from portalUrl) and companyName.
  const ok = world({ companyName: "Constructive Operations", portalUrl: "https://demo.constructiveops.example/" });
  let r = await call(ok.h, "POST", `/public/estimates/${TOKEN}/checkout`, { kind: "deposit" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const session = ok.stripeCalls.find((c) => c.url.endsWith("/checkout/sessions"));
  const p = new URLSearchParams(session.init.body);
  assert.equal(session.init.headers.Authorization, "Bearer sk_test_demo", "its own Stripe keys");
  assert.equal(p.get("success_url"), `https://demo.constructiveops.example/estimate/${TOKEN}?checkout=success&kind=deposit`);
  assert.equal(p.get("cancel_url"), `https://demo.constructiveops.example/estimate/${TOKEN}?checkout=cancel`);
  assert.equal(p.get("line_items[0][price_data][product_data][name]"), "Deposit — EST-00042 (Constructive Operations)");
  assert.ok(!session.init.body.includes("harmon"), "nothing of the primary tenant's reaches Stripe");
  // The hosted page itself prints the tenant's own name, not the Lambda's SERVICE_BRAND_NAME.
  r = await call(ok.h, "GET", `/public/estimates/${TOKEN}`);
  assert.ok(r.body.html.includes("Constructive Operations"));
  assert.ok(!r.body.html.includes("Harmon"));

  // No address in its brand block (or no block at all): refused before a session is created.
  for (const block of [{ companyName: "Constructive Operations" }, null]) {
    const off = world(block);
    r = await call(off.h, "POST", `/public/estimates/${TOKEN}/checkout`, { kind: "deposit" });
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "PUBLIC_URL_NOT_SET");
    assert.ok(!off.stripeCalls.some((c) => c.url.endsWith("/checkout/sessions")), "no Stripe session with somebody else's return address");
    // …and with no companyName the page prints NO company name rather than the primary tenant's.
    r = await call(off.h, "GET", `/public/estimates/${TOKEN}`);
    assert.ok(!r.body.html.includes("Harmon"));
  }
});

test("D-078: when the brand cannot be loaded, the fallback prints SERVICE_BRAND_NAME only for a tenant KNOWN to be the primary one — otherwise no name", async () => {
  const brokenBrands = { brandFor: async () => { throw new Error("brand loader blew up"); } };
  const view = async (over) => {
    const f = fake();
    const h = createHandler({ ...f.deps, brandName: "Harmon Electric", ...over(f) });
    const r = await call(h, "GET", `/public/estimates/${TOKEN}`);
    assert.equal(r.status, 200, "the page still renders");
    assert.ok(r.body.html.includes("Standard service call"));
    return r.body.html;
  };
  const tenantIs = (f, name) => async (soql) => (soql.includes("FROM Sundial_Tenant__c") ? [{ Id: TENANT, Name: name }] : f.deps.sfQuery(soql));

  // The tenant is known and it IS the primary tenant: its name, as before.
  let html = await view((f) => ({ brands: brokenBrands, sfQuery: tenantIs(f, "harmon") }));
  assert.ok(html.includes("Harmon Electric"));

  // The tenant is known and it is NOT the primary tenant: no name — never the primary tenant's.
  html = await view((f) => ({ brands: brokenBrands, sfQuery: tenantIs(f, "conops-demo") }));
  assert.ok(!html.includes("Harmon"));

  // The tenant lookup itself failed, so nobody knows whose page this is: no name.
  html = await view((f) => ({
    sfQuery: async (soql) => {
      if (soql.includes("FROM Sundial_Tenant__c")) throw new Error("Salesforce is down");
      return f.deps.sfQuery(soql);
    },
  }));
  assert.ok(!html.includes("Harmon"));

  // …and a tenant record that is missing (no slug) is not the primary tenant either.
  html = await view((f) => ({ brands: brokenBrands, sfQuery: async (soql) => (soql.includes("FROM Sundial_Tenant__c") ? [] : f.deps.sfQuery(soql)) }));
  assert.ok(!html.includes("Harmon"));
});

test("2026-10-16: the hosted page / pay link shows a shown estimate's STORED totals and printed rate; without stored totals it computes live", async () => {
  const f = fake({ status: "Approved" });
  Object.assign(f.est, { Subtotal__c: 395, Tax_Amount__c: 0, Total__c: 395, Tax_Rate__c: null, Tax_Jurisdiction__c: null });
  const r = await call(createHandler(f.deps), "GET", `/public/estimates/${TOKEN}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 395, "stored, not 395 + 8.6% RETAIL on the ticked material");
  assert.ok(!r.body.html.includes("Phoenix - Retail"), "the zone's label is not printed over the stored (blank) one");
  const g = fake({ status: "Approved" });
  assert.equal((await call(createHandler(g.deps), "GET", `/public/estimates/${TOKEN}`)).body.total, 405.32, "nothing stored: live");
});

// ---------------------------------------------------------------------------
// The photo report's public page (D-072 amendment 17)
// ---------------------------------------------------------------------------
test("photo report: the token finds the row; the page draws the report AS SENT (not later edits), the title line, a partner's page has no payer name and no receipt; wrong / expired tokens are 404 / 410", async () => {
  const PTOKEN = "pho_abcdefghijklmnopqrstuvwxyz0123";
  const JOB = "SVC000000000000009";
  const P1 = `SUNDIAL/${JOB}/photos/SC1/before.jpg`;
  const job = {
    Id: JOB, Name: "SVC-00009", Client__c: TENANT, Bill_To_Type__c: "Customer", Estimate__c: "EST000000000000001",
    Customer_Name_at_Creation__c: "Cy Diaz", Address_at_Creation__c: "3 Elm St, Phoenix, AZ 85001", Primary_Email_at_Creation__c: "cy@example.com",
  };
  const invoice = { Id: "INV1", Name: "SVC-00009", Client__c: TENANT, Service_Job__c: JOB, Status__c: "Paid", Subtotal__c: 395, Discount_Amount__c: 0, Tax_Amount__c: 0, Total__c: 395, Paid_Amount__c: 395, Bill_To_Type__c: "Customer" };
  const sent = { cover: { title: "Breaker replacement", scope: "Swap the breaker.", coverPhotoKey: P1 }, sections: [{ id: "a", name: "Before", layout: "list", photos: [{ key: P1, description: "Arc marks on the bus." }] }], receipt: true };
  const row = {
    id: "00000000-0000-4000-8000-000000000001", client_sf_id: TENANT, job_sf_id: JOB, public_token: PTOKEN, token_expires_at: "2027-09-01T00:00:00Z",
    cover: { title: "EDITED AFTER SENDING" }, sections: [], receipt: false, sent_report: sent, sent_at: "2026-09-16T18:00:00Z", sent_by_name: "Paige King", pdf_key: `SUNDIAL/${JOB}/photo-report-1.pdf`,
  };
  const lookups = [];
  const f = fake();
  const deps = {
    ...f.deps,
    getSupabaseClient: async () => ({
      from: (table) => {
        const filters = {};
        const q = { select: () => q, eq: (c, v) => ((filters[c] = v), q), maybeSingle: async () => (lookups.push({ table, ...filters }), { data: table === "sundial_job_photo_reports" && filters.public_token === row.public_token ? { ...row } : null, error: null }) };
        return q;
      },
    }),
    sfQuery: async (soql) => {
      if (soql.includes("FROM Sundial_Service_Job__c")) return soql.includes(`Id = '${JOB}'`) && soql.includes(`Client__c = '${TENANT}'`) ? [{ ...job }] : [];
      if (soql.includes("FROM Sundial_Service_Invoice__c")) return [{ ...invoice }];
      if (soql.includes("FROM Sundial_Service_Payment__c")) return [{ Id: "P1", Invoice__c: "INV1", Status__c: "Succeeded", Type__c: "Payment", Method__c: "Card", Amount__c: 395, Received_At__c: "2026-09-16T18:00:00Z" }];
      if (soql.includes("FROM Sundial_Service_Call__c")) return [{ Id: "SC1", Name: "SC-00001", Scheduled_Start__c: "2026-09-14T16:00:00Z", Tech__r: { First_Name__c: "Jake", Last_Name__c: "Dorsey" } }];
      if (soql.includes("FROM Sundial_Estimate__c") && soql.includes("Id = 'EST000000000000001'")) return [{ ...f.est }];
      return f.deps.sfQuery(soql);
    },
    listFiles: async (id) => [{ key: `SUNDIAL/${id}/photos/SC1/before.jpg`, fileName: "photos/SC1/before.jpg", publicUrl: "https://s3/before.jpg", size: 10, lastModified: "2026-09-14T17:00:00Z" }],
    listKeys: async () => [],
  };
  const h = createHandler(deps);
  const r = await call(h, "GET", `/public/photo-reports/${PTOKEN}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(lookups[0], { table: "sundial_job_photo_reports", public_token: PTOKEN });
  assert.equal(r.body.title, "Photo report for 3 Elm St, Phoenix, AZ 85001");
  assert.equal(r.body.customerName, "Cy Diaz");
  assert.equal(r.body.paid, true);
  assert.equal(r.body.sentAt, "2026-09-16T18:00:00Z");
  assert.equal(r.body.pdfUrl, `https://sfsolproj.s3.us-west-1.amazonaws.com/SUNDIAL/${JOB}/photo-report-1.pdf`);
  assert.ok(r.body.html.includes("Breaker replacement"), "the report as sent");
  assert.ok(!r.body.html.includes("EDITED AFTER SENDING"), "never the office's later edits");
  assert.ok(r.body.html.includes("Arc marks on the bus."));
  assert.ok(r.body.html.includes("Prepared by Paige King · Sep 16, 2026"));
  assert.ok(r.body.html.includes(">Download the PDF</a>"));
  assert.ok(r.body.html.includes("Receipt · SVC-00009"));
  assert.ok(r.body.html.includes("Cy Diaz"));
  assert.ok(!r.body.html.includes("PREVIEW"));
  // a partner pays: the service address only, no receipt
  job.Bill_To_Type__c = "Manufacturer";
  job.Bill_To_Name__c = "SMA America";
  const p = await call(h, "GET", `/public/photo-reports/${PTOKEN}`);
  assert.ok(!p.body.html.includes("Receipt ·"));
  assert.ok(!p.body.html.includes("SMA America") && !p.body.html.includes("Cy Diaz"));
  assert.ok(p.body.html.includes("3 Elm St"));
  // unknown, malformed, expired
  assert.equal((await call(h, "GET", "/public/photo-reports/pho_zzzzzzzzzzzzzzzzzzzzzzzzzzzz")).status, 404);
  assert.equal((await call(h, "GET", "/public/photo-reports/short")).status, 404);
  row.token_expires_at = "2026-01-01T00:00:00Z";
  assert.equal((await call(h, "GET", `/public/photo-reports/${PTOKEN}`)).status, 410);
  // a row whose job is in another tenant is a 404, never another tenant's job
  row.token_expires_at = "2027-09-01T00:00:00Z";
  row.client_sf_id = "a1W000000000OTHER1";
  assert.equal((await call(h, "GET", `/public/photo-reports/${PTOKEN}`)).status, 404);
});
