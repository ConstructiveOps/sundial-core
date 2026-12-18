// sundial-service-board tests — the real router + handlers over an in-memory
// Salesforce (with the two relationship joins the board reads) and a PostgREST-shaped
// Supabase stub. No module mocking; every dependency goes in through createHandler.
//
// What is pinned: the board read (window, tray order, tech pick), scheduling from the
// tray with the job status follow-up + customer email, the optimistic-concurrency 409,
// the "already started" refusal, status progression settling the job, cancel with a
// reason (and the job dropping back to Ready to Schedule), tenant isolation (404), and
// the access gate.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  createHandler,
  callToBoard,
  invoiceStateFor,
  matchRoute,
  pickTechs,
  sortTray,
  formatWindow,
  soqlDateTime,
  UNSCHEDULED_JOB_STATUSES,
  CALL_SELECT,
  snapToSlot,
} from "./index.js";
import {
  groupJobPhotos,
  TECH_CUSTOMER_SELECT,
  TECH_ESTIMATE_SELECT,
  TECH_JOB_SELECT,
  annotateLog,
  applyClockEvent,
  applyCorrection,
  clockFields,
  clockState,
  hasClockEvent,
  lastClockTime,
  liveIntervals,
  openIntervalIndex,
  sumMinutes,
  checklistFor,
  appendStamped,
  dayBounds,
  localDate,
  geofenceCheck,
  haversineMeters,
  onMyWayText,
  parseIntervals,
  photoPrefix,
  DEFAULT_CHECKLIST,
  TECH_CALL_EXTRA,
  customerToView,
} from "./tech.js";
import { DAY_SELECT, buildPayroll, dayFields, dayFromLog, lastLocations, parseDayLog, unionMs, weekBounds, weekMonday } from "./day.js";

const TENANT = "a1W7y000007AszBEAS";
const OTHER = "a1W7y000007OTHERAS";
const NOW = new Date("2026-09-14T15:00:00Z"); // Monday 8:00 Phoenix

function fakeWorld() {
  const store = {
    Sundial_User__c: [
      { Id: "USR000000000000001", Client__c: TENANT, Active__c: true, First_Name__c: "Jake", Last_Name__c: "Dorsey", Access_Level__c: "Technician", Default_Department__c: "Service" },
      { Id: "USR000000000000002", Client__c: TENANT, Active__c: true, First_Name__c: "Larry", Last_Name__c: "Ng", Access_Level__c: "Manager", Default_Department__c: "Service" },
      { Id: "USR000000000000003", Client__c: TENANT, Active__c: true, First_Name__c: "Beth", Last_Name__c: "Office", Access_Level__c: "Admin", Default_Department__c: "Office" },
      { Id: "USR000000000000009", Client__c: OTHER, Active__c: true, First_Name__c: "Not", Last_Name__c: "Ours", Access_Level__c: "Technician" },
    ],
    // The board's invoice-border lookup (2026-09-23): SVC-00003 has a Sent invoice; a void one on SVC-00001 must not count.
    Sundial_Service_Invoice__c: [
      { Id: "INV000000000000001", Client__c: TENANT, Service_Job__c: "SVC000000000000003", Status__c: "Sent", CreatedDate: "2026-09-12T00:00:00Z" },
      { Id: "INV000000000000002", Client__c: TENANT, Service_Job__c: "SVC000000000000001", Status__c: "Void", CreatedDate: "2026-09-12T00:00:00Z" },
    ],
    Sundial_Service_Job__c: [
      { Id: "SVC000000000000001", Client__c: TENANT, Name: "SVC-00001", Status__c: "Ready to Schedule", Priority__c: "Standard", Service_Type__c: "Paid Service", Customer_Name_at_Creation__c: "Ann Lee", Address_at_Creation__c: "1 Main St, Phoenix", Primary_Email_at_Creation__c: "ann@example.com", Sundial_Customer__c: "CUS000000000000001", Estimate__c: "EST000000000000001", CreatedDate: "2026-09-10T12:00:00Z", SystemModstamp: "2026-09-10T12:00:00Z" },
      { Id: "SVC000000000000002", Client__c: TENANT, Name: "SVC-00002", Status__c: "New", Priority__c: "Emergency", Service_Type__c: "Warranty", Customer_Name_at_Creation__c: "Bo Chen", Sundial_Customer__c: "CUS000000000000002", CreatedDate: "2026-09-13T12:00:00Z", SystemModstamp: "2026-09-13T12:00:00Z" },
      { Id: "SVC000000000000003", Client__c: TENANT, Name: "SVC-00003", Status__c: "Scheduled", Priority__c: "High", Customer_Name_at_Creation__c: "Cy Diaz", Issue_Description__c: "Breaker trips under load\nHappens most afternoons", Payment_Status__c: "None", Sundial_Customer__c: "CUS000000000000003", CreatedDate: "2026-09-01T12:00:00Z", SystemModstamp: "2026-09-01T12:00:00Z" },
      { Id: "SVC000000000000004", Client__c: TENANT, Name: "SVC-00004", Status__c: "Closed", Customer_Name_at_Creation__c: "Done Deal", CreatedDate: "2026-08-01T12:00:00Z", SystemModstamp: "2026-08-01T12:00:00Z" },
      { Id: "SVC000000000000099", Client__c: OTHER, Name: "SVC-99999", Status__c: "Ready to Schedule", CreatedDate: "2026-09-01T12:00:00Z", SystemModstamp: "2026-09-01T12:00:00Z" },
    ],
    Sundial_Service_Call__c: [
      { Id: "SC0000000000000001", Client__c: TENANT, Name: "SC-00001", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000003", Tech__c: "USR000000000000001", Scheduled_Start__c: "2026-09-14T16:00:00.000Z", Scheduled_End__c: "2026-09-14T18:00:00.000Z", Status__c: "Scheduled", SystemModstamp: "2026-09-12T10:00:00Z", CreatedDate: "2026-09-12T10:00:00Z" },
      { Id: "SC0000000000000002", Client__c: TENANT, Name: "SC-00002", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000003", Tech__c: "USR000000000000002", Scheduled_Start__c: "2026-09-20T16:00:00.000Z", Scheduled_End__c: "2026-09-20T18:00:00.000Z", Status__c: "Scheduled", SystemModstamp: "2026-09-12T10:00:00Z", CreatedDate: "2026-09-12T10:00:00Z" },
    ],
    Sundial_Customer__c: [
      { Id: "CUS000000000000002", Client__c: TENANT, Primary_Email__c: "bo@example.com" },
      { Id: "CUS000000000000003", Client__c: TENANT, Name: "Cy Diaz", First_Name__c: "Cy", Last_Name__c: "Diaz", Street__c: "3 Elm St", City__c: "Phoenix", State__c: "AZ", Postal_Code__c: "85001", Primary_Phone__c: "(602) 555-0100", Customer_Type__c: "Solar;Service", CreatedDate: "2026-06-01T12:00:00Z" },
      { Id: "CUS000000000000099", Client__c: OTHER, Name: "Cy Other", Primary_Phone__c: "(602) 555-0100" },
    ],
    Sundial_Estimate__c: [
      { Id: "EST000000000000003", Client__c: TENANT, Name: "EST-00003", Status__c: "Approved", Total__c: 450, Subtotal__c: 450, Is_Template__c: false, Customer_Name_at_Creation__c: "Cy Diaz", Sundial_Customer__c: "CUS000000000000003", Service_Job__c: "SVC000000000000003", CreatedDate: "2026-09-01T12:00:00Z" },
      { Id: "EST000000000000008", Client__c: TENANT, Name: "EST-TPL", Status__c: "Draft", Is_Template__c: true, Customer_Name_at_Creation__c: "Template", CreatedDate: "2026-08-01T12:00:00Z" },
    ],
    Sundial_Service_Line__c: [
      { Id: "LIN000000000000001", Client__c: TENANT, Estimate__c: "EST000000000000003", Description__c: "Diagnostic", Kind__c: "Labor", Quantity__c: 1, Unit_Price__c: 150, Line_Total__c: 150, Stage__c: "Approved", Sort_Order__c: 10 },
      { Id: "LIN000000000000002", Client__c: TENANT, Estimate__c: "EST000000000000003", Description__c: "Breaker 20A", Kind__c: "Material", Quantity__c: 2, Unit_Price__c: 150, Line_Total__c: 300, Stage__c: "Proposed", Sort_Order__c: 20, Added_By_Service_Call__c: "SC0000000000000001" },
    ],
    Sundial_Tech_Day__c: [],
    Sundial_Price_Book_Item__c: [
      { Id: "PBI000000000000001", Client__c: TENANT, Name: "Breaker 20A single pole", Item_Code__c: "BRK-20", Kind__c: "Material", Is_Active__c: true, Price__c: 45, Unit_of_Measure__c: "Each", Default_Quantity__c: 1 },
      { Id: "PBI000000000000002", Client__c: TENANT, Name: "Diagnostic hour", Item_Code__c: "LAB-DIAG", Kind__c: "Labor", Is_Active__c: true, Price__c: 150, Unit_of_Measure__c: "Hour", Description__c: "Troubleshooting time, first hour" },
      { Id: "PBI000000000000003", Client__c: TENANT, Name: "Breaker 20A (old)", Item_Code__c: "BRK-20", Kind__c: "Material", Is_Active__c: false, Price__c: 40 },
      { Id: "PBI000000000000009", Client__c: OTHER, Name: "Breaker 20A theirs", Item_Code__c: "BRK-20", Kind__c: "Material", Is_Active__c: true, Price__c: 1 },
    ],
  };
  store.Sundial_Service_Job__c[2].Estimate__c = "EST000000000000003"; // SVC-00003 has an estimate
  store.Sundial_Service_Job__c[2].Address_at_Creation__c = "3 Elm St, Phoenix";
  store.Sundial_Service_Job__c[2].Initial_Remote_Diagnosis__c = "Inverter offline since Tuesday; likely the AC disconnect.";
  store.Sundial_Service_Job__c[2].Street_View_Image_Key__c = "SUNDIAL/SVC000000000000003/street-view-20260914T120000Z-ab12.jpg";
  store.Sundial_Service_Job__c[2].Primary_Phone_at_Creation__c = "602-555-0100";
  let seq = 10;
  let clock = 0;
  const calls = { creates: [], updates: [], queries: [] };
  const activity = [];
  const stale = [];
  const emails = [];
  const broadcasts = [];
  const texts = [];
  const smsRows = [];
  const fileRows = [];
  const photos = []; // { key, fileName, publicUrl, size, lastModified }
  const deleted = []; // metadata rows removed
  const s3Deleted = []; // keys removed from S3
  const fetches = [];

  /** Split a clause on a top-level " AND " / " OR " (never inside parentheses or quotes). */
  function splitTop(c, op) {
    const parts = [];
    let depth = 0;
    let quoted = false;
    let start = 0;
    for (let i = 0; i < c.length; i++) {
      const ch = c[i];
      if (ch === "'" && c[i - 1] !== "\\") quoted = !quoted;
      if (quoted) continue;
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (depth === 0 && c.startsWith(op, i)) {
        parts.push(c.slice(start, i));
        start = i + op.length;
        i = start - 1;
      }
    }
    parts.push(c.slice(start));
    return parts;
  }
  function cond(rec, c) {
    c = c.trim();
    let m;
    // Nested logic (2026-10-07: the search clauses are (word1 OR …) AND (word2 OR …)).
    const ands = splitTop(c, " AND ");
    if (ands.length > 1) return ands.every((sub) => cond(rec, sub));
    const ors = splitTop(c, " OR ");
    if (ors.length > 1) return ors.some((sub) => cond(rec, sub));
    if (c.startsWith("(") && c.endsWith(")") && splitTop(c.slice(1, -1), " AND ").length + splitTop(c.slice(1, -1), " OR ").length >= 2) return cond(rec, c.slice(1, -1));
    if ((m = c.match(/^\((.*)\)$/)) && !/ (AND|OR) /.test(m[1])) return cond(rec, m[1]);
    if ((m = c.match(/^([\w.]+) = '(.*)'$/))) return String(rec[m[1]] ?? "") === m[2];
    if ((m = c.match(/^([\w.]+) != '(.*)'$/))) return String(rec[m[1]] ?? "") !== m[2];
    if ((m = c.match(/^(\w+) != null$/))) return rec[m[1]] !== null && rec[m[1]] !== undefined;
    if ((m = c.match(/^(\w+) = null$/))) return rec[m[1]] === null || rec[m[1]] === undefined;
    if ((m = c.match(/^(\w+) = (true|false)$/))) return (rec[m[1]] === true) === (m[2] === "true");
    if ((m = c.match(/^(\w+) NOT IN \((.*)\)$/))) return !m[2].split(",").map((x) => x.trim().replace(/^'|'$/g, "")).includes(String(rec[m[1]] ?? ""));
    if ((m = c.match(/^(\w+) IN \((.*)\)$/))) return m[2].split(",").map((x) => x.trim().replace(/^'|'$/g, "")).includes(String(rec[m[1]] ?? ""));
    if ((m = c.match(/^(\w+) INCLUDES \('(.*)'\)$/))) return String(rec[m[1]] ?? "").split(";").includes(m[2]);
    if ((m = c.match(/^([\w.]+) LIKE '(.*)'$/))) {
      // '%a%b%' → every piece in order, like SQL's %
      const pieces = m[2].split("%").filter(Boolean).map((x) => x.toLowerCase());
      const hay = String(rec[m[1]] ?? "").toLowerCase();
      let pos = 0;
      return pieces.every((piece) => {
        const i = hay.indexOf(piece, pos);
        if (i < 0) return false;
        pos = i + piece.length;
        return true;
      });
    }
    if ((m = c.match(/^(\w+) (>=|<=|<) (\S+)$/))) {
      const v = Date.parse(rec[m[1]] ?? "");
      const lit = Date.parse(m[3]);
      return m[2] === ">=" ? v >= lit : m[2] === "<=" ? v <= lit : v < lit;
    }
    throw new Error(`fake SOQL cannot evaluate: ${c}`);
  }
  // job → its customer's email, the way Salesforce nests Sundial_Customer__r (null when no lookup).
  const withCustomer = (j) => {
    const cu = store.Sundial_Customer__c.find((x) => x.Id === j.Sundial_Customer__c);
    return { ...j, Sundial_Customer__r: cu ? { Primary_Email__c: cu.Primary_Email__c ?? null } : null };
  };
  const join = (obj, r) => {
    const out = { ...r };
    if (obj === "Sundial_Service_Call__c") {
      const t = store.Sundial_User__c.find((u) => u.Id === r.Tech__c);
      out.Tech__r = t ? { First_Name__c: t.First_Name__c, Last_Name__c: t.Last_Name__c } : null;
      const j = store.Sundial_Service_Job__c.find((x) => x.Id === r.Sundial_Service_Job__c);
      out.Sundial_Service_Job__r = j ? withCustomer(j) : null;
    }
    if (obj === "Sundial_Service_Job__c") return withCustomer(out);
    return out;
  };
  const sfQuery = async (soql) => {
    calls.queries.push(soql);
    const obj = soql.match(/FROM (\w+)/)[1];
    let where = (soql.split(" WHERE ")[1] || "").replace(/\s+(ORDER BY|LIMIT).*$/, "").trim();
    let rows = store[obj].filter((r) => (where ? cond(r, where) : true));
    const order = soql.match(/ORDER BY (\w+)( DESC)?/);
    if (order) rows = [...rows].sort((a, b) => String(a[order[1]] ?? "").localeCompare(String(b[order[1]] ?? "")) * (order[2] ? -1 : 1));
    const lim = soql.match(/LIMIT (\d+)/);
    if (lim) rows = rows.slice(0, Number(lim[1]));
    return rows.map((r) => join(obj, r));
  };
  const stamp = () => new Date(NOW.getTime() + ++clock * 1000).toISOString();
  const sfCreateRecord = async (obj, fields) => {
    calls.creates.push({ obj, fields: { ...fields } });
    const rec = { Id: `${obj.slice(8, 10).toUpperCase()}${String(++seq).padStart(16, "0")}`.slice(0, 18), Name: `${obj === "Sundial_Service_Call__c" ? "SC" : "X"}-${seq}`, SystemModstamp: stamp(), CreatedDate: stamp(), ...fields };
    store[obj].push(rec);
    return { ok: true, id: rec.Id };
  };
  const sfUpdateRecord = async (obj, id, fields) => {
    calls.updates.push({ obj, id, fields: { ...fields } });
    const rec = store[obj].find((r) => r.Id === id);
    if (!rec) throw Object.assign(new Error("not found"), { sfStatus: 404 });
    Object.assign(rec, fields, { SystemModstamp: stamp() });
    return { ok: true, id };
  };
  const getSupabaseClient = async () => ({
    from: (table) => ({
      insert: (row) => {
        if (table === "sundial_service_activity") activity.push(row);
        if (table === "sundial_sms_messages") smsRows.push({ id: `sms-${smsRows.length + 1}`, ...row });
        if (table === "sundial_file_metadata") fileRows.push({ id: `file-${fileRows.length + 1}`, ...row });
        const last = table === "sundial_sms_messages" ? smsRows[smsRows.length - 1] : table === "sundial_file_metadata" ? fileRows[fileRows.length - 1] : null;
        const p = Promise.resolve({ error: null, data: last });
        p.select = () => ({ single: async () => ({ data: last, error: null }), maybeSingle: async () => ({ data: last ? { id: last.id } : null, error: null }) });
        return p;
      },
      select: () => ({ eq: (col, v) => ({ limit: () => ({ maybeSingle: async () => ({ data: fileRows.find((r) => r[col] === v) ?? null, error: null }) }) }) }),
      update: (patch) => ({ in: (col, ids) => ({ eq: async () => { stale.push({ table, ids, patch }); return { error: null }; } }) }),
      delete: () => ({ eq: async (col, v) => { if (table === "sundial_file_metadata") { const i = fileRows.findIndex((r) => r[col] === v); if (i >= 0) fileRows.splice(i, 1); deleted.push({ table, col, v }); } return { error: null }; } }),
    }),
  });
  // Notifications (D-074): recorded, never delivered.
  const notes = [];
  const fakeNotifier = {
    toUsers: async (n) => (notes.push({ to: "users", ...n }), { inserted: n.userSfIds.length, skipped: 0, pushed: 0 }),
    toOffice: async (n) => (notes.push({ to: "office", ...n }), { inserted: 1, skipped: 0, pushed: 0 }),
    toProfile: async (n) => (notes.push({ to: "profile", ...n }), { inserted: 1, skipped: 0, pushed: 0 }),
  };
  const world = {
    store, calls, activity, stale, emails, broadcasts, texts, smsRows, fileRows, photos, deleted, s3Deleted, fetches, notes,
    now: NOW,
    geocode: { status: "OK", results: [{ geometry: { location: { lat: 33.4484, lng: -112.074 } } }] },
    deps: {
      sfQuery, sfCreateRecord, sfUpdateRecord, getSupabaseClient, notifier: fakeNotifier,
      sendEmail: async (m) => { emails.push(m); return { ok: true, messageId: "m" }; },
      isEmailConfigured: () => true,
      broadcast: async (channel, event, payload) => { broadcasts.push({ channel, event, payload }); return { ok: true }; },
      now: () => world.now,
      env: { SERVICE_SHOP_LATLNG: "33.6,-111.9", SERVICE_GEOFENCE_METERS: "250", SMS_WEBHOOK_BASE: "https://api.example.com/prod" },
      getSecret: async (name) => (name === "sundial/twilio" ? { accountSid: "AC1", authToken: "tok", fromNumber: "+16025550000" } : name === "sundial/google-maps" ? { apiKey: "gkey" } : {}),
      fetchUrl: async (url) => { fetches.push(url); return { json: async () => world.geocode }; },
      sendSms: async (creds, msg) => { texts.push({ creds, msg }); return { ok: true, sid: `SM${texts.length}`, status: "queued" }; },
      presignPut: async ({ key, contentType }) => `https://s3.example/${key}?ct=${encodeURIComponent(contentType)}`,
      listPhotos: async (prefix) => photos.filter((p) => p.key.startsWith(prefix)),
      deleteObject: async (key) => { s3Deleted.push(key); const i = photos.findIndex((p) => p.key === key); if (i >= 0) photos.splice(i, 1); },
    },
  };
  return world;
}

function makeHandler(world, overrides = {}) {
  const identity = {
    tenantId: TENANT,
    tenantSlug: "harmon",
    user: { id: "USR000000000000003", firstName: "Beth", lastName: "Office" },
    access: { scope: "tenant", level: "Admin", tenantId: TENANT, userId: "USR000000000000003" },
    ...overrides,
  };
  return createHandler({ ...world.deps, resolveIdentity: async () => identity });
}
const call = async (h, method, path, body, query) => {
  const r = await h({ requestContext: { http: { method } }, rawPath: path, headers: { authorization: "Bearer t", origin: "https://x" }, body: body ? JSON.stringify(body) : undefined, queryStringParameters: query });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};

// ---------------------------------------------------------------------------

test("pure helpers: routes, tech pick, tray order, SOQL datetimes, the customer's window", () => {
  assert.equal(matchRoute("GET", "/prod/service/board").name, "board");
  assert.deepEqual(matchRoute("POST", "/service/jobs/SVC1/calls"), { name: "createCall", params: ["SVC1"] });
  assert.deepEqual(matchRoute("POST", "/service/calls/SC1/cancel"), { name: "cancelCall", params: ["SC1"] });
  assert.equal(matchRoute("DELETE", "/service/calls/SC1"), null);

  const users = fakeWorld().store.Sundial_User__c.filter((u) => u.Client__c === TENANT);
  const picked = pickTechs(users);
  assert.equal(picked.source, "technicians");
  assert.deepEqual(picked.techs.map((t) => t.name), ["Jake Dorsey", "Larry Ng"]); // Technician + Service dept; Beth (Office) excluded
  const none = pickTechs(users.map((u) => ({ ...u, Access_Level__c: "Admin", Default_Department__c: "Office" })));
  assert.equal(none.source, "all-users");
  assert.equal(none.techs.length, 3);
  // The explicit list (2026-09-30): ticked users only, in Dispatch_Order__c, blank order last;
  // the access level and department stop mattering (Beth the Admin is a column, Jake is not).
  const explicit = pickTechs([
    { ...users[0], Dispatch_Board__c: false },
    { ...users[1], Dispatch_Board__c: true, Dispatch_Order__c: 2 },
    { ...users[2], Dispatch_Board__c: true, Dispatch_Order__c: 1 },
    { Id: "USR000000000000007", Client__c: TENANT, Active__c: true, First_Name__c: "Harmon", Last_Name__c: "Subcontractors", Access_Level__c: "Technician", Dispatch_Board__c: true, Dispatch_Order__c: null },
  ]);
  assert.equal(explicit.source, "dispatch-board");
  assert.deepEqual(explicit.techs.map((t) => t.name), ["Beth Office", "Larry Ng", "Harmon Subcontractors"]);

  const tray = sortTray([{ priority: "Low", ageDays: 30 }, { priority: "Emergency", ageDays: 0 }, { priority: "Standard", ageDays: 9 }, { priority: "Standard", ageDays: 2 }]);
  assert.deepEqual(tray.map((t) => `${t.priority}/${t.ageDays}`), ["Emergency/0", "Standard/9", "Standard/2", "Low/30"]);

  assert.equal(soqlDateTime("2026-09-14T07:00:00.000Z"), "2026-09-14T07:00:00Z");
  assert.equal(formatWindow("2026-09-14T16:00:00Z", "2026-09-14T18:00:00Z", "America/Phoenix"), "Monday, September 14, 9:00 AM – 11:00 AM");
});

test("invoiceStateFor: the card's border from the job's status / payment status and the live invoice", () => {
  assert.equal(invoiceStateFor({ jobStatus: "Scheduled", paymentStatus: "None", invoiceStatus: null }), "not_invoiced");
  assert.equal(invoiceStateFor({ jobStatus: "Awaiting Office Review", paymentStatus: "Deposit Paid", invoiceStatus: null }), "not_invoiced", "a deposit is not an invoice");
  assert.equal(invoiceStateFor({ jobStatus: "Invoiced", paymentStatus: "None", invoiceStatus: null }), "invoiced", "a broadcast without the lookup still knows the job is invoiced");
  assert.equal(invoiceStateFor({ jobStatus: "Invoiced", paymentStatus: "None", invoiceStatus: "Issued" }), "invoiced");
  assert.equal(invoiceStateFor({ jobStatus: "Invoiced", paymentStatus: "None", invoiceStatus: "Sent" }), "sent");
  assert.equal(invoiceStateFor({ jobStatus: "Invoiced", paymentStatus: "Partially Paid", invoiceStatus: "Partially Paid" }), "sent");
  assert.equal(invoiceStateFor({ jobStatus: "Paid", paymentStatus: "Paid", invoiceStatus: "Paid" }), "paid");
  assert.equal(invoiceStateFor({ jobStatus: "Invoiced", paymentStatus: "Paid", invoiceStatus: null }), "paid");
});

test("GET /service/board: calls in the window only, the tray in priority/age order, tenant-scoped", async () => {
  const w = fakeWorld();
  const h = makeHandler(w);
  const r = await call(h, "GET", "/service/board", null, { from: "2026-09-14T07:00:00.000Z", to: "2026-09-15T07:00:00.000Z" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.techs.map((t) => t.name), ["Jake Dorsey", "Larry Ng"]);
  assert.equal(r.body.calls.length, 1); // SC-00002 is next week
  const c = r.body.calls[0];
  assert.equal(c.jobNumber, "SVC-00003");
  assert.equal(c.customerName, "Cy Diaz");
  assert.equal(c.techName, "Jake Dorsey");
  assert.equal(c.modstamp, "2026-09-12T10:00:00Z");
  // The hover card + the invoice border (2026-09-23): the job's issue and money, the live invoice's status.
  assert.equal(c.issueDescription, "Breaker trips under load\nHappens most afternoons");
  assert.equal(c.paymentStatus, "None");
  assert.equal(c.invoiceStatus, "Sent");
  assert.equal(c.invoiceState, "sent");
  assert.ok(w.calls.queries.some((q) => q.includes("FROM Sundial_Service_Invoice__c") && q.includes("Status__c != 'Void'")));
  // Tray: Emergency SVC-00002 first, then Ready-to-Schedule SVC-00001; Scheduled + Closed excluded; other tenant excluded.
  assert.deepEqual(r.body.unscheduled.map((j) => j.jobNumber), ["SVC-00002", "SVC-00001"]);
  assert.equal(r.body.unscheduled[1].ageDays, 4);
  assert.equal(r.body.defaults.callMinutes, 120);
  assert.ok(w.calls.queries.some((q) => q.includes(`Status__c IN (${UNSCHEDULED_JOB_STATUSES.map((s) => `'${s}'`).join(", ")})`)));
  assert.ok(w.calls.queries.some((q) => q.includes("Scheduled_Start__c >= 2026-09-14T07:00:00Z")));

  const bad = await call(h, "GET", "/service/board", null, { from: "2026-09-14T07:00:00Z", to: "2026-11-14T07:00:00Z" });
  assert.equal(bad.body.code, "WINDOW_TOO_WIDE");
  const bad2 = await call(h, "GET", "/service/board", null, { from: "nope" });
  assert.equal(bad2.body.code, "WINDOW_INVALID");
});

test("GET /service/board: customerEmail on tray jobs, calls and unscheduled calls — the job's snapshot, else the customer's", async () => {
  const w = fakeWorld();
  // Cy's customer row gets an email; job SVC-00003 has no snapshot, so the call falls back to it.
  w.store.Sundial_Customer__c.find((c) => c.Id === "CUS000000000000003").Primary_Email__c = "cy@example.com";
  // An unscheduled call on SVC-00001 (snapshot ann@ wins over anything on the customer).
  w.store.Sundial_Service_Call__c.push({ Id: "SC0000000000000077", Client__c: TENANT, Name: "SC-00077", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000001", Status__c: "Unscheduled", SystemModstamp: "2026-09-12T10:00:00Z", CreatedDate: "2026-09-12T10:00:00Z" });
  const h = makeHandler(w);
  const r = await call(h, "GET", "/service/board", null, { from: "2026-09-14T07:00:00.000Z", to: "2026-09-15T07:00:00.000Z" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.calls[0].customerEmail, "cy@example.com");
  assert.deepEqual(r.body.unscheduledCalls.map((c) => [c.number, c.customerEmail]), [["SC-00077", "ann@example.com"]]);
  // SVC-00001 is now its call's card, so the tray holds SVC-00002: no snapshot → the customer's email.
  assert.deepEqual(r.body.unscheduled.map((j) => [j.jobNumber, j.customerEmail]), [["SVC-00002", "bo@example.com"]]);
  assert.ok(w.calls.queries.some((q) => q.includes("Sundial_Service_Job__r.Sundial_Customer__r.Primary_Email__c")));
  assert.ok(w.calls.queries.some((q) => q.includes("FROM Sundial_Service_Job__c") && q.includes("Sundial_Customer__r.Primary_Email__c")));
  // No email anywhere → null, never undefined; an event has none.
  assert.equal(callToBoard({ Id: "X", Sundial_Service_Job__r: { Sundial_Customer__r: null } }).customerEmail, null);
  assert.equal(callToBoard({ Id: "X", Visit_Type__c: "Event", Event_Name__c: "Training" }).customerEmail, null);
});

test("GET /service/board (2026-10-16): every call and unscheduled call carries jobId and the job's remoteDiagnosis — null when blank, null for an event", async () => {
  const w = fakeWorld();
  w.store.Sundial_Service_Job__c.find((j) => j.Id === "SVC000000000000001").Initial_Remote_Diagnosis__c = "Inverter offline since 9/12 — likely the AC breaker.";
  w.store.Sundial_Service_Call__c.push({ Id: "SC0000000000000078", Client__c: TENANT, Name: "SC-00078", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000001", Status__c: "Unscheduled", SystemModstamp: "2026-09-12T10:00:00Z", CreatedDate: "2026-09-12T10:00:00Z" });
  const h = makeHandler(w);
  const r = await call(h, "GET", "/service/board", null, { from: "2026-09-14T07:00:00.000Z", to: "2026-09-15T07:00:00.000Z" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const u = r.body.unscheduledCalls.find((c) => c.number === "SC-00078");
  assert.equal(u.jobId, "SVC000000000000001");
  assert.equal(u.remoteDiagnosis, "Inverter offline since 9/12 — likely the AC breaker.");
  assert.ok(r.body.calls.length > 0);
  for (const c of [...r.body.calls, ...r.body.unscheduledCalls]) {
    assert.ok("jobId" in c && "remoteDiagnosis" in c, `${c.number} carries both keys`);
    assert.notEqual(c.remoteDiagnosis, undefined);
  }
  for (const c of r.body.calls) {
    const job = w.store.Sundial_Service_Job__c.find((j) => j.Id === c.jobId);
    assert.equal(c.remoteDiagnosis, c.isEvent ? null : job?.Initial_Remote_Diagnosis__c ?? null, `${c.number}: the job's own diagnosis, null when blank`);
  }
  assert.ok(w.calls.queries.some((q) => q.includes("Sundial_Service_Job__r.Initial_Remote_Diagnosis__c")));
  // Null-safe with no job at all, and an event never shows one.
  assert.equal(callToBoard({ Id: "X" }).remoteDiagnosis, null);
  assert.equal(callToBoard({ Id: "X", Visit_Type__c: "Event", Event_Name__c: "Training", Sundial_Service_Job__r: { Initial_Remote_Diagnosis__c: "x" } }).remoteDiagnosis, null);
});

test("PATCH /service/calls/{id}: `end` alone resizes (start + tech untouched); end <= start is a 400; times snap to 15 minutes", async () => {
  const w = fakeWorld();
  const h = makeHandler(w);
  const id = "SC0000000000000001"; // 16:00–18:00Z, Jake

  // The board's drag-to-resize: end + baseModstamp, nothing else.
  const resized = await call(h, "PATCH", `/service/calls/${id}`, { end: "2026-09-14T19:00:00.000Z", baseModstamp: "2026-09-12T10:00:00Z" });
  assert.equal(resized.status, 200, JSON.stringify(resized.body));
  assert.deepEqual(w.calls.updates.at(-1).fields, { Scheduled_End__c: "2026-09-14T19:00:00.000Z" });
  assert.equal(resized.body.call.start, "2026-09-14T16:00:00.000Z");
  assert.equal(resized.body.call.techId, "USR000000000000001");

  // end <= start: a named 400, nothing written.
  const n = w.calls.updates.length;
  const before = await call(h, "PATCH", `/service/calls/${id}`, { end: "2026-09-14T15:00:00.000Z" });
  assert.equal(before.status, 400);
  assert.equal(before.body.code, "WINDOW_INVALID");
  const same = await call(h, "PATCH", `/service/calls/${id}`, { end: "2026-09-14T16:00:00.000Z" });
  assert.equal(same.body.code, "WINDOW_INVALID");
  // 16:05 rounds to 16:00 = the start: refused after rounding, not written as a zero-length call.
  const rounded = await call(h, "PATCH", `/service/calls/${id}`, { end: "2026-09-14T16:05:00.000Z" });
  assert.equal(rounded.body.code, "WINDOW_INVALID");
  assert.equal(w.calls.updates.length, n);

  // Off-grid times round to the NEAREST quarter hour: :07 → :00, :08 → :15.
  await call(h, "PATCH", `/service/calls/${id}`, { end: "2026-09-14T20:07:00Z" });
  assert.deepEqual(w.calls.updates.at(-1).fields, { Scheduled_End__c: "2026-09-14T20:00:00.000Z" });
  await call(h, "PATCH", `/service/calls/${id}`, { start: "2026-09-14T16:08:00Z" });
  assert.deepEqual(w.calls.updates.at(-1).fields, { Scheduled_Start__c: "2026-09-14T16:15:00.000Z" });

  // Scheduling from the tray snaps too; the default length runs from the snapped start.
  const made = await call(h, "POST", "/service/jobs/SVC000000000000001/calls", { techId: "USR000000000000001", start: "2026-09-15T16:07:00Z" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(w.calls.creates.at(-1).fields.Scheduled_Start__c, "2026-09-15T16:00:00.000Z");
  assert.equal(w.calls.creates.at(-1).fields.Scheduled_End__c, "2026-09-15T18:00:00.000Z");
  assert.equal(snapToSlot("2026-09-15T16:52:30.000Z"), "2026-09-15T17:00:00.000Z"); // the half-way point rounds up
  assert.equal(snapToSlot(null), null);
});

test("POST /service/jobs/{id}/calls: schedules, moves the job to Scheduled, logs, stales, broadcasts, emails the customer", async () => {
  const w = fakeWorld();
  const h = makeHandler(w);
  const r = await call(h, "POST", "/service/jobs/SVC000000000000001/calls", { techId: "USR000000000000001", start: "2026-09-15T16:00:00Z", notifyCustomer: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.call.status, "Scheduled");
  assert.equal(r.body.call.end, "2026-09-15T18:00:00.000Z"); // default 120 min
  assert.equal(r.body.call.techName, "Jake Dorsey");
  assert.equal(r.body.jobStatus, "Scheduled");
  assert.equal(r.body.jobStatusChanged, "Scheduled");
  assert.equal(r.body.notified, true);
  assert.equal(r.body.recipient, "ann@example.com");
  const created = w.calls.creates[0];
  assert.equal(created.fields.Client__c, TENANT);
  assert.equal(created.fields.Visit_Type__c, "Service");
  assert.equal(created.fields.Visit_Sub_Type__c, "On-Site");
  assert.deepEqual(w.activity.map((a) => a.event), ["service_call_created", "job_updated"]);
  assert.equal(w.activity[0].actor_name, "Beth Office");
  assert.equal(w.activity[1].details.fields.Status__c.to, "Scheduled");
  assert.ok(w.stale.some((s) => s.table === "sundial_service_job_cache") && w.stale.some((s) => s.table === "sundial_service_call_cache"));
  assert.equal(w.broadcasts.length, 1);
  assert.equal(w.broadcasts[0].channel, `tenant:${TENANT}:sundial_service:list`);
  assert.equal(w.broadcasts[0].payload.action, "created");
  assert.equal(w.emails.length, 1);
  assert.ok(w.emails[0].subject.includes("Tuesday, September 15, 9:00 AM – 11:00 AM"));
  assert.ok(w.emails[0].text.includes("Jake is scheduled"));

  // Customer email falls back to the customer record when the job snapshot has none.
  const r2 = await call(h, "POST", "/service/jobs/SVC000000000000002/calls", { techId: "USR000000000000002", start: "2026-09-15T20:00:00Z", end: "2026-09-15T21:00:00Z", notifyCustomer: true });
  assert.equal(r2.status, 201);
  assert.equal(r2.body.recipient, "bo@example.com");

  // Validation + guards.
  assert.equal((await call(h, "POST", "/service/jobs/SVC000000000000001/calls", { start: "2026-09-15T16:00:00Z" })).body.code, "TECH_REQUIRED");
  assert.equal((await call(h, "POST", "/service/jobs/SVC000000000000001/calls", { techId: "USR000000000000009", start: "2026-09-15T16:00:00Z" })).body.code, "TECH_INVALID"); // other tenant's tech
  assert.equal((await call(h, "POST", "/service/jobs/SVC000000000000001/calls", { techId: "USR000000000000001", start: "2026-09-15T16:00:00Z", end: "2026-09-15T15:00:00Z" })).body.code, "WINDOW_INVALID");
  assert.equal((await call(h, "POST", "/service/jobs/SVC000000000000004/calls", { techId: "USR000000000000001", start: "2026-09-15T16:00:00Z" })).body.code, "JOB_CLOSED");
  assert.equal((await call(h, "POST", "/service/jobs/SVC000000000000099/calls", { techId: "USR000000000000001", start: "2026-09-15T16:00:00Z" })).status, 404); // other tenant's job
});

test("notifications (D-074): the tech hears scheduled / moved / taken off / cancelled; the office hears clock-in / complete / no-show — never 'on my way'", async () => {
  const w = fakeWorld();
  const h = makeHandler(w);
  // Scheduled onto Jake.
  const r = await call(h, "POST", "/service/jobs/SVC000000000000001/calls", { techId: "USR000000000000001", start: "2026-09-15T16:00:00Z" });
  const id = r.body.call.id;
  assert.equal(w.notes.length, 1);
  assert.deepEqual([w.notes[0].to, w.notes[0].userSfIds, w.notes[0].category, w.notes[0].kind], ["users", ["USR000000000000001"], "schedule", "scheduled"]);
  assert.equal(w.notes[0].title, "New call Tue, Sep 15, 9:00 AM: SVC-00001 · Ann Lee");
  assert.equal(w.notes[0].url, `/tech/calls/${id}`);
  assert.equal(w.notes[0].dedupeKey, `schedule:scheduled:${id}:USR000000000000001:2026-09-15T16:00:00.000Z`);
  // Moved: the same tech hears "moved".
  await call(h, "PATCH", `/service/calls/${id}`, { start: "2026-09-15T18:00:00Z", end: "2026-09-15T20:00:00Z" });
  assert.equal(w.notes.length, 2);
  assert.equal(w.notes[1].kind, "moved");
  assert.ok(w.notes[1].title.startsWith("Moved to Tue, Sep 15, 11:00 AM"));
  // Reassigned to Mia: Jake is taken off, Mia hears "new call".
  await call(h, "PATCH", `/service/calls/${id}`, { techId: "USR000000000000002" });
  assert.deepEqual(w.notes.slice(2).map((n) => [n.kind, n.userSfIds[0]]), [["reassigned_away", "USR000000000000001"], ["scheduled", "USR000000000000002"]]);
  assert.equal(w.notes[2].url, "/tech");
  // An office status change (not a tech tap) rings nobody; a notes-only PATCH rings nobody.
  await call(h, "PATCH", `/service/calls/${id}`, { workNotes: "checked the inverter" });
  assert.equal(w.notes.length, 4);
  // Cancelled: Mia hears it, with the reason.
  await call(h, "POST", `/service/calls/${id}/cancel`, { reason: "Customer rescheduled" });
  assert.equal(w.notes[4].kind, "cancelled");
  assert.equal(w.notes[4].userSfIds[0], "USR000000000000002");
  assert.ok(w.notes[4].body.includes("Reason: Customer rescheduled"));
  // An unscheduled call: nothing to tell anyone until it is put on the board.
  const u = await call(h, "POST", "/service/jobs/SVC000000000000001/calls", { techId: "USR000000000000001", unscheduled: true });
  assert.equal(w.notes.length, 5);
  await call(h, "PATCH", `/service/calls/${u.body.call.id}`, { start: "2026-09-16T16:00:00Z" });
  assert.equal(w.notes[5].kind, "scheduled");

  // The tech's day, seen from the office's bell.
  const tech = makeHandler(w, { user: { id: "USR000000000000001", firstName: "Jake", lastName: "Dorsey" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000001" } });
  const c2 = u.body.call.id;
  w.now = new Date("2026-09-16T15:30:00Z");
  await call(tech, "POST", `/service/tech/calls/${c2}/status`, { status: "En Route", textCustomer: false });
  assert.equal(w.notes.length, 6, "on my way is not an office alert");
  await call(tech, "POST", `/service/tech/calls/${c2}/status`, { status: "In Progress", gps: { lat: 33.4484, lng: -112.074 }, eventId: "e1" });
  assert.equal(w.notes[6].to, "office");
  assert.deepEqual([w.notes[6].category, w.notes[6].kind, w.notes[6].exceptUserSfId], ["tech_activity", "clock_in", "USR000000000000001"]);
  assert.equal(w.notes[6].title, "Jake Dorsey clocked in at SVC-00001 · Ann Lee");
  assert.equal(w.notes[6].url, "/service/jobs/SVC000000000000001");
  assert.equal(w.notes[6].dedupeKey, `tech:In Progress:${c2}:e1`);
  // A replayed tap (same eventId) is a duplicate on the server and rings nobody again.
  await call(tech, "POST", `/service/tech/calls/${c2}/status`, { status: "In Progress", eventId: "e1" });
  assert.equal(w.notes.length, 7);
});

test("PATCH /service/calls/{id}: move with baseModstamp; 409 on a stale stamp; refuses once started; status progression settles the job", async () => {
  const w = fakeWorld();
  const h = makeHandler(w);
  const id = "SC0000000000000001";

  // Stale stamp → 409 with the current state, nothing written.
  const stale = await call(h, "PATCH", `/service/calls/${id}`, { start: "2026-09-14T17:00:00Z", end: "2026-09-14T19:00:00Z", baseModstamp: "2026-01-01T00:00:00Z" });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "CALL_CONFLICT");
  assert.equal(stale.body.call.start, "2026-09-14T16:00:00.000Z");
  assert.equal(w.calls.updates.length, 0);

  // Correct stamp → moved + reassigned, activity carries old → new, customer told.
  const ok = await call(h, "PATCH", `/service/calls/${id}`, { start: "2026-09-14T17:00:00Z", end: "2026-09-14T19:00:00Z", techId: "USR000000000000002", baseModstamp: "2026-09-12T10:00:00Z", notifyCustomer: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(ok.body.changed.sort(), ["Scheduled_End__c", "Scheduled_Start__c", "Tech__c"]);
  assert.equal(ok.body.call.techName, "Larry Ng");
  assert.notEqual(ok.body.call.modstamp, "2026-09-12T10:00:00Z");
  const row = w.activity.find((a) => a.event === "service_call_updated");
  assert.equal(row.details.fields.Tech__c.toName, "Larry Ng");
  assert.equal(row.details.fields.Scheduled_Start__c.from, "2026-09-14T16:00:00.000Z");
  assert.equal(ok.body.notified, false); // job SVC-00003 has no email on file
  assert.ok(ok.body.detail.includes("no email"));

  // No-op patch is a 200 that says so.
  const noop = await call(h, "PATCH", `/service/calls/${id}`, { techId: "USR000000000000002" });
  assert.equal(noop.body.unchanged, true);

  // Status: In Progress opens the SAME clock the phone writes (Actual_Start derived from it)
  // and moves the job Scheduled → In Progress.
  const prog = await call(h, "PATCH", `/service/calls/${id}`, { status: "In Progress" });
  assert.equal(prog.status, 200);
  assert.equal(prog.body.jobStatusChanged, "In Progress");
  assert.equal(w.store.Sundial_Service_Call__c[0].Actual_Start__c, NOW.toISOString());
  assert.equal(w.store.Sundial_Service_Job__c[2].Status__c, "In Progress");
  const opened = parseIntervals(w.store.Sundial_Service_Call__c[0].Clock_Intervals__c);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].kind, "on_site");
  assert.equal(opened[0].out, null);

  // Started → cannot be moved.
  const moved = await call(h, "PATCH", `/service/calls/${id}`, { start: "2026-09-14T18:00:00Z" });
  assert.equal(moved.body.code, "CALL_ALREADY_STARTED");

  // Complete: another call on the job is still open, so the job stays In Progress…
  w.now = new Date(NOW.getTime() + 45 * 60000);
  const done = await call(h, "PATCH", `/service/calls/${id}`, { status: "Complete", workNotes: "Replaced the disconnect." });
  assert.equal(done.status, 200);
  assert.equal(done.body.jobStatusChanged, null);
  // The Complete call's notes roll up onto the job (job-notes.js), one block per call.
  const job3 = w.store.Sundial_Service_Job__c.find((j) => j.Id === "SVC000000000000003");
  assert.equal(job3.Notes_for_Summary__c, "— SC-00001 · Sep 14, 2026 · Larry Ng\nReplaced the disconnect."); // reassigned to Larry above
  assert.equal(job3.Notes_From_Service_Calls__c ?? null, null, "no private notes on the call → nothing on the job");
  assert.ok(w.activity.some((a) => a.event === "job_updated" && a.details.callNotesRolledUp === "SC-00001"));
  // Editing the Complete call's notes REPLACES its block; a private note lands in the other field.
  const edited = await call(h, "PATCH", `/service/calls/${id}`, { workNotes: "Replaced the disconnect and the bus bar.", privateNotes: "Dog in the yard." });
  assert.equal(edited.status, 200);
  assert.equal(job3.Notes_for_Summary__c, "— SC-00001 · Sep 14, 2026 · Larry Ng\nReplaced the disconnect and the bus bar.");
  assert.equal(job3.Notes_From_Service_Calls__c, "— SC-00001 · Sep 14, 2026 · Larry Ng\nDog in the yard.");
  // The job page's calls card reads the clock with GPS per interval and the job's geocode.
  const jc = await call(h, "GET", "/service/jobs/SVC000000000000003/calls");
  const mine = jc.body.calls.find((c) => c.id === id);
  assert.equal(mine.clockLog.intervals.length, 1);
  assert.equal(mine.clockLog.intervals[0].kind, "on_site");
  assert.equal(mine.clockLog.intervals[0].out, w.now.toISOString());
  assert.deepEqual(mine.clockLog.intervals[0].gps, { in: null, arrived: null, out: null }, "office-started clock has no phone GPS");
  assert.equal(mine.clockLog.geofenceVerified, false);
  assert.equal("geocode" in jc.body, true);
  assert.equal(w.store.Sundial_Service_Call__c[0].Actual_End__c, w.now.toISOString());
  assert.equal(w.store.Sundial_Service_Call__c[0].Duration_Minutes__c, 45); // closed the interval the office opened
  w.now = NOW;
  // …and once the last open call completes, the job goes to Awaiting Office Review.
  const done2 = await call(h, "PATCH", "/service/calls/SC0000000000000002", { status: "Complete" });
  assert.equal(done2.body.jobStatusChanged, "Awaiting Office Review");

  assert.equal((await call(h, "PATCH", `/service/calls/${id}`, { status: "Cancelled" })).body.code, "USE_CANCEL");
  assert.equal((await call(h, "PATCH", `/service/calls/${id}`, { status: "Bogus" })).body.code, "STATUS_INVALID");
  assert.equal((await call(h, "PATCH", "/service/calls/SC0000000000009999", { status: "Complete" })).status, 404);
});

test("POST /service/calls/{id}/cancel: needs a reason; last open call cancelled drops the job back to Ready to Schedule; idempotent", async () => {
  const w = fakeWorld();
  // Make SVC-00003 have exactly one open call so the cancel flips it back.
  w.store.Sundial_Service_Call__c[1].Status__c = "Complete";
  const h = makeHandler(w);
  assert.equal((await call(h, "POST", "/service/calls/SC0000000000000001/cancel", {})).body.code, "REASON_REQUIRED");
  const r = await call(h, "POST", "/service/calls/SC0000000000000001/cancel", { reason: "Customer asked to push a week", notifyCustomer: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.status, "Cancelled");
  assert.equal(r.body.call.cancelReason, "Customer asked to push a week");
  assert.equal(r.body.jobStatusChanged, "Ready to Schedule");
  assert.equal(w.activity.find((a) => a.event === "service_call_cancelled").details.reason, "Customer asked to push a week");
  assert.equal(w.broadcasts.at(-1).payload.action, "cancelled");
  const again = await call(h, "POST", "/service/calls/SC0000000000000001/cancel", { reason: "x" });
  assert.equal(again.body.alreadyCancelled, true);
});

test("POST /service/calls/{id}/unschedule (2026-09-29): the window is cleared, the call goes back to the tray, the job to Ready to Schedule, the tech is told; a started call stays put", async () => {
  const w = fakeWorld();
  w.store.Sundial_Service_Call__c[1].Status__c = "Complete";
  const h = makeHandler(w);
  const before = w.store.Sundial_Service_Call__c[0];
  assert.equal(before.Status__c, "Scheduled");
  const r = await call(h, "POST", "/service/calls/SC0000000000000001/unschedule", { baseModstamp: before.SystemModstamp });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.status, "Unscheduled");
  assert.equal(r.body.call.start, null);
  assert.equal(r.body.call.end, null);
  assert.equal(r.body.jobStatusChanged, "Ready to Schedule");
  const upd = w.calls.updates.find((u) => u.id === "SC0000000000000001");
  assert.deepEqual(upd.fields, { Status__c: "Unscheduled", Scheduled_Start__c: null, Scheduled_End__c: null });
  assert.equal(w.activity.find((a) => a.event === "service_call_updated" && a.details.unscheduled).details.fields.Status__c.to, "Unscheduled");
  assert.equal(w.broadcasts.at(-1).payload.action, "updated");
  assert.equal(w.notes.at(-1).kind, "reassigned_away");
  // The tray now shows it as its own card.
  const board = await call(h, "GET", "/service/board", null, { from: "2026-09-14T00:00:00Z", to: "2026-09-15T00:00:00Z" });
  assert.ok(board.body.unscheduledCalls.some((c) => c.id === "SC0000000000000001"));
  // Idempotent; a stale stamp is a 409; a started call is refused.
  assert.equal((await call(h, "POST", "/service/calls/SC0000000000000001/unschedule", {})).body.alreadyUnscheduled, true);
  assert.equal((await call(h, "POST", "/service/calls/SC0000000000000002/unschedule", {})).body.code, "CALL_ALREADY_STARTED");
  w.store.Sundial_Service_Call__c[1].Status__c = "En Route";
  assert.equal((await call(h, "POST", "/service/calls/SC0000000000000002/unschedule", { baseModstamp: "nope" })).body.code, "CALL_CONFLICT");
});

test("events (2026-10-01): POST /service/events makes one Event call per tech (no job), it is on the board and the phone, the tech clocks in and completes it with no checklist, and payroll shows it as job 'Event' / customer = the name; cancelled calls are off the board; a move never emails", async () => {
  const w = fakeWorld();
  const h = makeHandler(w);
  // Validation
  assert.equal((await call(h, "POST", "/service/events", { start: "2026-09-14T15:00:00Z", techIds: ["USR000000000000001"] })).body.code, "NAME_REQUIRED");
  assert.equal((await call(h, "POST", "/service/events", { name: "Safety meeting", start: "2026-09-14T15:00:00Z" })).body.code, "TECH_REQUIRED");
  const r = await call(h, "POST", "/service/events", { name: "Safety meeting", details: "Warehouse, bring your PPE", start: "2026-09-14T15:00:00Z", end: "2026-09-14T16:00:00Z", techIds: ["USR000000000000001", "USR000000000000002"] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.calls.length, 2);
  assert.deepEqual(r.body.failures, []);
  const ev = r.body.calls[0];
  assert.equal(ev.isEvent, true);
  assert.equal(ev.jobId, null);
  assert.equal(ev.jobNumber, "Event");
  assert.equal(ev.customerName, "Safety meeting");
  assert.equal(ev.issueDescription, "Warehouse, bring your PPE");
  const recs = w.store.Sundial_Service_Call__c.filter((c) => c.Visit_Type__c === "Event");
  assert.equal(recs.length, 2);
  assert.equal(recs[0].Event_Name__c, "Safety meeting");
  assert.equal(recs[0].Sundial_Service_Job__c, undefined);
  assert.equal(w.notes.filter((n) => n.kind === "scheduled" && /Event · Safety meeting/.test(n.title)).length, 2, "each tech is told like any call");
  assert.equal(w.emails.length, 0, "no customer, no email");

  // A range (2026-10-05): PTO Mon 9/14 – Fri 9/18, weekdays, one tech → five Event calls, one notice.
  const notesBefore = w.notes.length;
  const pto = await call(h, "POST", "/service/events", { name: "PTO", start: "2026-09-14T14:00:00Z", end: "2026-09-14T23:00:00Z", untilDate: "2026-09-18", repeat: "weekdays", techIds: ["USR000000000000002"] });
  assert.equal(pto.status, 201, JSON.stringify(pto.body));
  assert.equal(pto.body.days, 5);
  assert.equal(pto.body.calls.length, 5);
  assert.deepEqual(pto.body.calls.map((c) => c.start.slice(0, 13)), ["2026-09-14T14", "2026-09-15T14", "2026-09-16T14", "2026-09-17T14", "2026-09-18T14"]);
  assert.ok(pto.body.calls.every((c) => c.isEvent && c.customerName === "PTO"));
  assert.equal(w.notes.length - notesBefore, 1, "the tech is told once about the series, not five times");
  assert.match(w.notes.at(-1).title, /PTO \(5 days\)/);
  assert.equal((await call(h, "POST", "/service/events", { name: "PTO", start: "2026-09-14T14:00:00Z", untilDate: "2026-09-13", techIds: ["USR000000000000002"] })).body.code, "UNTIL_BEFORE_START");
  assert.equal((await call(h, "POST", "/service/events", { name: "PTO", start: "2026-09-14T14:00:00Z", untilDate: "2026-09-18", repeat: "monthly", techIds: ["USR000000000000002"] })).body.code, "REPEAT_INVALID");

  // On the board, in the window; cancelled calls are not.
  const cancelled = { Id: "SC0000000000000009", Client__c: TENANT, Name: "SC-00009", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000003", Tech__c: "USR000000000000001", Scheduled_Start__c: "2026-09-14T16:00:00.000Z", Scheduled_End__c: "2026-09-14T18:00:00.000Z", Status__c: "Cancelled", Cancel_Reason__c: "x", SystemModstamp: "2026-09-12T10:00:00Z", CreatedDate: "2026-09-12T10:00:00Z" };
  w.store.Sundial_Service_Call__c.push(cancelled);
  const board = await call(h, "GET", "/service/board", null, { from: "2026-09-14T00:00:00Z", to: "2026-09-15T00:00:00Z" });
  assert.ok(board.body.calls.some((c) => c.id === ev.id && c.isEvent));
  assert.ok(!board.body.calls.some((c) => c.id === "SC0000000000000009"), "a cancelled call is off the board");
  // A drag (PATCH with a window, no notifyCustomer) never emails the customer.
  const moved = await call(h, "PATCH", "/service/calls/SC0000000000000001", { start: "2026-09-14T17:00:00Z", end: "2026-09-14T19:00:00Z", techId: "USR000000000000001" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.notified, false);
  assert.equal(w.emails.length, 0, "moving a card never emails");

  // The phone: on Jake's day, clock in, complete with no checklist.
  const jake = makeHandler(w, { user: { id: "USR000000000000001", firstName: "Jake", lastName: "Dorsey" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000001", actions: ["service.tech.self", "service.tech.read"] } });
  const day = await call(jake, "GET", "/service/tech/day", null, { date: "2026-09-14" });
  const mine = day.body.calls.find((c) => c.isEvent);
  assert.ok(mine, "the event is on the tech's day");
  assert.equal(mine.checklist.complete, true);
  w.now = new Date("2026-09-14T15:00:00Z");
  let t = await call(jake, "POST", `/service/tech/calls/${mine.id}/status`, { status: "In Progress", eventId: "e-1" });
  assert.equal(t.status, 200, JSON.stringify(t.body));
  assert.equal(t.body.jobStatusChanged, null);
  w.now = new Date("2026-09-14T16:00:00Z");
  t = await call(jake, "POST", `/service/tech/calls/${mine.id}/status`, { status: "Complete", eventId: "e-2" });
  assert.equal(t.status, 200, JSON.stringify(t.body));
  assert.equal(t.body.call.status, "Complete");

  // Payroll: a job called Event, the customer is the event's name, one hour.
  const pay = await call(h, "GET", "/service/payroll", null, { week: "2026-09-14" });
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  const jakeRow = pay.body.techs.find((x) => x.tech.id === "USR000000000000001");
  const evJob = jakeRow.jobs.find((j) => j.jobNumber === "Event");
  assert.ok(evJob, JSON.stringify(jakeRow.jobs));
  assert.equal(evJob.customer, "Safety meeting");
  assert.equal(evJob.minutes, 60);
  const tc = await call(jake, "GET", "/service/tech/timecard", null, { week: "2026-09-14" });
  assert.ok(tc.body.entries.some((e) => e.jobNumber === "Event" && e.customer === "Safety meeting"));
});

test("GET /service/jobs/{id}/calls returns the job's calls + techs; access gate denies a Technician / sales scope", async () => {
  const w = fakeWorld();
  const h = makeHandler(w);
  const r = await call(h, "GET", "/service/jobs/SVC000000000000003/calls");
  assert.equal(r.status, 200);
  assert.equal(r.body.calls.length, 2);
  assert.equal(r.body.techs.length, 2);
  assert.equal((await call(h, "GET", "/service/jobs/SVC000000000000099/calls")).status, 404);

  const tech = makeHandler(w, { access: { scope: "none", level: "Technician", tenantId: TENANT, userId: "USR000000000000001" } });
  assert.equal((await call(tech, "GET", "/service/board", null, { from: "2026-09-14T07:00:00Z", to: "2026-09-15T07:00:00Z" })).status, 403);
  const rep = makeHandler(w, { access: { scope: "own", level: "Sales Rep", tenantId: TENANT, userId: "USR000000000000003" } });
  assert.equal((await call(rep, "POST", "/service/jobs/SVC000000000000001/calls", { techId: "USR000000000000001", start: "2026-09-15T16:00:00Z" })).status, 403);
});

test("unscheduled calls: created without a window, own tray card (the job's card steps aside), scheduled by PATCH which settles the job", async () => {
  const w = fakeWorld();
  const h = makeHandler(w);
  // No start, no tech → Unscheduled. The job does not move.
  const c = await call(h, "POST", "/service/jobs/SVC000000000000001/calls", { unscheduled: true, privateNotes: "Bring the 200A breaker", notifyCustomer: true });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal(c.body.call.status, "Unscheduled");
  assert.equal(c.body.call.start, null);
  assert.equal(c.body.call.techId, null);
  assert.equal(c.body.jobStatusChanged, null);
  assert.equal(c.body.notified, false, "nothing to tell the customer yet");
  assert.equal(w.store.Sundial_Service_Job__c[0].Status__c, "Ready to Schedule");
  const created = w.calls.creates.at(-1).fields;
  assert.ok(!("Scheduled_Start__c" in created) && !("Tech__c" in created), "no blank window / tech sent to Salesforce");

  // The tray: SVC-00001 now appears as its CALL, not as a job; SVC-00002 is still a job card.
  const b = await call(h, "GET", "/service/board", null, { from: "2026-09-14T07:00:00.000Z", to: "2026-09-15T07:00:00.000Z" });
  assert.deepEqual(b.body.unscheduled.map((j) => j.jobNumber), ["SVC-00002"]);
  assert.equal(b.body.unscheduledCalls.length, 1);
  assert.equal(b.body.unscheduledCalls[0].jobNumber, "SVC-00001");
  assert.equal(b.body.unscheduledCalls[0].privateNotes, "Bring the 200A breaker");
  assert.equal(b.body.calls.length, 1, "an unscheduled call is never on the grid");

  // Past Unscheduled without a start is refused; scheduling needs a tech.
  const noStart = await call(h, "PATCH", `/service/calls/${c.body.call.id}`, { status: "En Route" });
  assert.equal(noStart.body.code, "CALL_NOT_SCHEDULED");
  const noTech = await call(h, "PATCH", `/service/calls/${c.body.call.id}`, { start: "2026-09-16T16:00:00Z" });
  assert.equal(noTech.body.code, "TECH_REQUIRED");

  // Drop on the board: start + tech → Scheduled, default length, job → Scheduled, customer emailed as a NEW appointment.
  const s = await call(h, "PATCH", `/service/calls/${c.body.call.id}`, { start: "2026-09-16T16:00:00Z", techId: "USR000000000000001", notifyCustomer: true });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.call.status, "Scheduled");
  assert.equal(s.body.call.end, "2026-09-16T18:00:00.000Z");
  assert.equal(s.body.call.techName, "Jake Dorsey");
  assert.equal(s.body.jobStatusChanged, "Scheduled");
  assert.equal(s.body.notified, true);
  assert.ok(w.emails.at(-1).text.includes("Jake is scheduled"), "worded as a new appointment, not a change");
  const b2 = await call(h, "GET", "/service/board", null, { from: "2026-09-14T07:00:00.000Z", to: "2026-09-21T07:00:00.000Z" });
  assert.equal(b2.body.unscheduledCalls.length, 0);
  assert.ok(b2.body.unscheduled.every((j) => j.jobNumber !== "SVC-00001"), "the job left the tray");
});

// ---------------------------------------------------------------------------
// The technician app (tech.js)
// ---------------------------------------------------------------------------
const JAKE = { tenantId: TENANT, tenantSlug: "harmon", user: { id: "USR000000000000001", firstName: "Jake", lastName: "Dorsey" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000001" } };
const LARRY = { tenantId: TENANT, tenantSlug: "harmon", user: { id: "USR000000000000002", firstName: "Larry", lastName: "Ng" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000002" } };

test("tech helpers: the clock log, day bounds, stamped notes, the checklist gate, the geofence", () => {
  // routes
  assert.equal(matchRoute("GET", "/prod/service/tech/day").name, "techDay");
  assert.deepEqual(matchRoute("POST", "/service/tech/calls/SC1/photos/confirm"), { name: "techPhotoConfirm", params: ["SC1"] });
  assert.deepEqual(matchRoute("POST", "/service/tech/calls/SC1/photos"), { name: "techPhotoPresign", params: ["SC1"] });
  assert.equal(matchRoute("GET", "/service/tech/price-book").name, "techPriceBook");

  // the clock: on my way → arrive → out; duplicates and no-ops
  let log = parseIntervals(null);
  let r = applyClockEvent(log, { kind: "en_route", at: "2026-09-14T15:00:00.000Z", gps: { lat: 1, lng: 2 }, eventId: "e1" });
  assert.equal(r.changed, true);
  assert.equal(clockState(r.intervals).state, "en_route");
  r = applyClockEvent(r.intervals, { kind: "en_route", at: "2026-09-14T15:01:00.000Z", eventId: "e1" });
  assert.equal(r.duplicate, true);
  r = applyClockEvent(r.intervals, { kind: "clock_in", at: "2026-09-14T15:20:00.000Z", gps: { lat: 3, lng: 4 }, eventId: "e2" });
  assert.equal(r.intervals.length, 1, "arriving continues the en_route interval");
  assert.equal(r.intervals[0].arrived, "2026-09-14T15:20:00.000Z");
  assert.equal(clockState(r.intervals).state, "on_site");
  assert.equal(clockState(r.intervals, "2026-09-14T15:30:00.000Z").minutes, 30);
  r = applyClockEvent(r.intervals, { kind: "clock_out", at: "2026-09-14T16:00:00.000Z", gps: { lat: 3, lng: 4 }, eventId: "e3" });
  const f = clockFields(r.intervals);
  assert.equal(f.Actual_Start__c, "2026-09-14T15:00:00.000Z");
  assert.equal(f.Actual_End__c, "2026-09-14T16:00:00.000Z");
  assert.equal(f.Duration_Minutes__c, 60);
  assert.equal(f.Clock_In_Latitude__c, 3); // the arrival fix, not the departure
  assert.equal(f.Clock_Out_Longitude__c, 4);
  assert.deepEqual(JSON.parse(f.Clock_Intervals__c)[0].ids, ["e1", "e2", "e3"]);
  // reopen: a second interval, Actual_End moves
  r = applyClockEvent(r.intervals, { kind: "clock_in", at: "2026-09-14T16:30:00.000Z" });
  assert.equal(r.intervals.length, 2);
  assert.equal(clockFields(r.intervals).Actual_End__c, null);
  r = applyClockEvent(r.intervals, { kind: "clock_out", at: "2026-09-14T16:45:00.000Z" });
  assert.equal(clockFields(r.intervals).Duration_Minutes__c, 75);
  assert.equal(applyClockEvent(r.intervals, { kind: "clock_out", at: "2026-09-14T17:00:00.000Z" }).changed, false);

  // days in Phoenix (no DST): 2026-09-14 is 07:00Z → 07:00Z next day
  assert.deepEqual(dayBounds("2026-09-14", "America/Phoenix"), { from: "2026-09-14T07:00:00.000Z", to: "2026-09-15T07:00:00.000Z" });
  assert.equal(dayBounds("2026-13-40", "America/Phoenix"), null);
  assert.equal(localDate(new Date("2026-09-15T05:00:00Z"), "America/Phoenix"), "2026-09-14");
  // and a DST-crossing day in New York is 25 hours long
  const ny = dayBounds("2026-11-01", "America/New_York");
  assert.equal((Date.parse(ny.to) - Date.parse(ny.from)) / 3600000, 25);

  // notes are append-only and stamped
  const n1 = appendStamped(null, { name: "Jake Dorsey", at: "2026-09-14T16:05:00Z", timeZone: "America/Phoenix", body: "Replaced the breaker." });
  assert.equal(n1, "── Jake Dorsey · Sep 14, 2026, 9:05 AM\nReplaced the breaker.");
  const n2 = appendStamped(n1, { name: "Jake Dorsey", at: "2026-09-14T16:30:00Z", timeZone: "America/Phoenix", body: "Tested." });
  assert.ok(n2.startsWith(n1 + "\n\n── Jake Dorsey"));

  // the checklist: auto items follow the record; the gate lists what is missing
  const empty = checklistFor({ Work_Notes__c: null, Photos_Count__c: 0, Checklist_State__c: null });
  assert.deepEqual(empty.missing, ["work_notes", "photos", "walkthrough", "tools"]);
  const ready = checklistFor({ Work_Notes__c: "did things", Photos_Count__c: 2, Checklist_State__c: JSON.stringify({ walkthrough: { done: true, at: "x" }, tools: true }) });
  assert.equal(ready.complete, true);
  assert.equal(ready.items.find((i) => i.key === "review").done, false); // optional, not blocking
  assert.equal(DEFAULT_CHECKLIST.items.filter((i) => i.required).length, 4);

  // geofence: within 250 m of the job OR the shop; a tag, never a gate
  assert.equal(haversineMeters({ lat: 33.4484, lng: -112.074 }, { lat: 33.4484, lng: -112.074 }), 0);
  const near = geofenceCheck({ lat: 33.4490, lng: -112.074 }, [{ label: "job", point: { lat: 33.4484, lng: -112.074 } }, { label: "shop", point: { lat: 33.6, lng: -111.9 } }], 250);
  assert.equal(near.verified, true);
  assert.equal(near.against, "job");
  assert.ok(near.distanceMeters > 50 && near.distanceMeters < 100);
  const far = geofenceCheck({ lat: 34, lng: -112 }, [{ label: "job", point: { lat: 33.4484, lng: -112.074 } }], 250);
  assert.equal(far.verified, false);
  assert.equal(geofenceCheck(null, [{ label: "job", point: { lat: 1, lng: 1 } }], 250).verified, false);
  assert.equal(geofenceCheck({ lat: 1, lng: 1 }, [{ label: "job", point: null }], 250).distanceMeters, null);

  assert.equal(onMyWayText({ customerName: "Cy Diaz", techFirstName: "Jake", brandName: "Harmon Electric", jobNumber: "SVC-00003" }), "Hi Cy, Jake from Harmon Electric is on the way to you now. (Job SVC-00003) Reply to this text if anything changes.");
  assert.equal(photoPrefix("SVC1", "SC1"), "SUNDIAL/SVC1/photos/SC1/");
});

test("the tech SELECT names no field twice (Salesforce refuses a duplicate; the 2026-09-25 tech-day 500)", () => {
  const all = `${CALL_SELECT}, ${TECH_CALL_EXTRA}`.split(",").map((s) => s.trim()).filter(Boolean);
  const dupes = all.filter((f, i) => all.indexOf(f) !== i);
  assert.deepEqual(dupes, [], `duplicate field(s) in the tech call query: ${dupes.join(", ")}`);
  for (const list of [TECH_JOB_SELECT, TECH_ESTIMATE_SELECT, TECH_CUSTOMER_SELECT, CALL_SELECT]) {
    const fields = list.split(",").map((s) => s.trim());
    assert.equal(new Set(fields).size, fields.length, `duplicate in: ${list.slice(0, 60)}…`);
  }
});

test("GET /service/tech/day: only my calls that day (+ anything I'm mid-way through); the board itself is off limits to a tech", async () => {
  const w = fakeWorld();
  const h = makeHandler(w, JAKE);
  const r = await call(h, "GET", "/service/tech/day", null, { date: "2026-09-14" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.tech.name, "Jake Dorsey");
  assert.deepEqual(r.body.calls.map((c) => c.number), ["SC-00001"]);
  assert.equal(r.body.calls[0].customerName, "Cy Diaz");
  assert.equal(r.body.calls[0].clock.state, "idle");
  assert.equal(r.body.calls[0].checklist.missing.length, 4);
  assert.equal(r.body.calls[0].estimateId, "EST000000000000003");
  assert.equal(r.body.activeCallId, null);
  // defaults to today in the tenant's zone
  const today = await call(h, "GET", "/service/tech/day");
  assert.equal(today.body.date, "2026-09-14");
  // Larry sees his own (next week, so nothing today)
  const larry = await call(makeHandler(w, LARRY), "GET", "/service/tech/day", null, { date: "2026-09-14" });
  assert.deepEqual(larry.body.calls, []);
  // …but the phone is told where his work is (an empty day is not a broken app)
  assert.deepEqual(larry.body.next, { date: "2026-09-20", start: "2026-09-20T16:00:00.000Z", count: 1 });
  assert.equal(r.body.next, null, "Jake has nothing after the 14th in the fixture");
  // the dispatch board is not a tech route
  const board = await call(h, "GET", "/service/board", null, { from: "2026-09-14T07:00:00Z", to: "2026-09-15T07:00:00Z" });
  assert.equal(board.status, 403);
  // the office can look at a tech's day
  const office = await call(makeHandler(w), "GET", "/service/tech/day", null, { date: "2026-09-14", techId: "USR000000000000001" });
  assert.deepEqual(office.body.calls.map((c) => c.number), ["SC-00001"]);
  const badDate = await call(h, "GET", "/service/tech/day", null, { date: "yesterday" });
  assert.equal(badDate.body.code, "DATE_INVALID");
  // A cancelled call on my day is not on my phone (2026-12-17, Paige: SVC-02645 sat under a
  // cancelled visit in the same slot). The office still sees it on the job page.
  w.store.Sundial_Service_Call__c.push({ Id: "SC0000000000000019", Client__c: TENANT, Name: "SC-00019", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000003", Tech__c: "USR000000000000001", Scheduled_Start__c: "2026-09-14T14:00:00.000Z", Scheduled_End__c: "2026-09-14T16:00:00.000Z", Status__c: "Cancelled", Cancel_Reason__c: "Customer rescheduled", SystemModstamp: "2026-09-12T10:00:00Z", CreatedDate: "2026-09-12T10:00:00Z" });
  const withCancelled = await call(h, "GET", "/service/tech/day", null, { date: "2026-09-14" });
  assert.deepEqual(withCancelled.body.calls.map((c) => c.number), ["SC-00001"], "a cancelled call is off the tech's day");
  const officeView = await call(makeHandler(w), "GET", "/service/tech/day", null, { date: "2026-09-14", techId: "USR000000000000001" });
  assert.deepEqual(officeView.body.calls.map((c) => c.number), ["SC-00001"]);
});

test("GET /service/tech/calls/{id}: the whole call page; another tech's call is a 404, the office may read it", async () => {
  const w = fakeWorld();
  w.photos.push({ key: "SUNDIAL/SVC000000000000003/photos/SC0000000000000001/a.jpg", fileName: "a.jpg", publicUrl: "https://x/a.jpg", size: 10, lastModified: "2026-09-14T15:00:00Z" });
  const r = await call(makeHandler(w, JAKE), "GET", "/service/tech/calls/SC0000000000000001");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.address, "3 Elm St, Phoenix");
  assert.equal(r.body.call.phone, "602-555-0100");
  assert.deepEqual(r.body.otherTechs.map((t) => t.techName), ["Larry Ng"]);
  assert.equal(r.body.photos.length, 1);
  assert.equal(r.body.estimate.number, "EST-00003");
  assert.equal(r.body.estimate.lines.length, 2);
  assert.equal(r.body.estimate.lines[1].addedByThisCall, true);
  assert.equal(r.body.geofenceMeters, 250);
  const notMine = await call(makeHandler(w, LARRY), "GET", "/service/tech/calls/SC0000000000000001");
  assert.equal(notMine.status, 404);
  const office = await call(makeHandler(w), "GET", "/service/tech/calls/SC0000000000000001");
  assert.equal(office.status, 200);
  const otherTenant = await call(makeHandler(w, { ...JAKE, tenantId: OTHER, access: { ...JAKE.access, tenantId: OTHER } }), "GET", "/service/tech/calls/SC0000000000000001");
  assert.equal(otherTenant.status, 404);
});

test("the day in the field: on my way (texts, closes the other clock) → clock in (geofence, job In Progress) → complete gated by the checklist → complete", async () => {
  const w = fakeWorld();
  // Jake is still on the clock at another job from earlier (In Progress, one open interval).
  w.store.Sundial_Service_Call__c.push({ Id: "SC0000000000000005", Client__c: TENANT, Name: "SC-00005", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000001", Tech__c: "USR000000000000001", Scheduled_Start__c: "2026-09-14T13:00:00.000Z", Scheduled_End__c: "2026-09-14T15:00:00.000Z", Status__c: "In Progress", Actual_Start__c: "2026-09-14T13:05:00.000Z", Clock_Intervals__c: JSON.stringify([{ in: "2026-09-14T13:05:00.000Z", out: null, kind: "on_site", arrived: "2026-09-14T13:05:00.000Z", ids: [] }]), SystemModstamp: "2026-09-14T13:05:00Z", CreatedDate: "2026-09-12T10:00:00Z" });
  const h = makeHandler(w, JAKE);
  const id = "SC0000000000000001";

  // 0. Still on the clock at SC-00005: neither "on my way" nor "clock in" here is allowed
  //    (Harmon, 2026-09-30 — a block, not a warning). The call page says which call.
  let r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "En Route", at: "2026-09-14T14:58:00Z", eventId: "ev-0" });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "CLOCKED_IN_ELSEWHERE");
  assert.equal(r.body.other.id, "SC0000000000000005");
  assert.equal(r.body.other.jobNumber, "SVC-00001");
  assert.match(r.body.message, /still clocked in on SVC-00001/);
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "In Progress", at: "2026-09-14T14:58:00Z", eventId: "ev-0b" });
  assert.equal(r.body.code, "CLOCKED_IN_ELSEWHERE");
  r = await call(h, "GET", `/service/tech/calls/${id}`);
  assert.equal(r.body.onTheClock.id, "SC0000000000000005");
  assert.equal(w.texts.length, 0, "no text went out for a refused tap");
  // The office closes that clock from the board (or the tech completes it): now it is a
  // call he was merely en route to, never arrived — leaving for the next job is fine and
  // puts that one back to Scheduled.
  Object.assign(w.store.Sundial_Service_Call__c.find((c) => c.Id === "SC0000000000000005"), { Status__c: "En Route", Clock_Intervals__c: JSON.stringify([{ in: "2026-09-14T13:05:00.000Z", out: null, kind: "en_route", ids: [] }]) });
  r = await call(h, "GET", `/service/tech/calls/${id}`);
  assert.equal(r.body.onTheClock, null);

  // 1. On my way (the phone's tap time is a minute ago; queued offline and replayed)
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "En Route", at: "2026-09-14T14:59:00Z", gps: { lat: 33.6, lng: -111.9, accuracy: 12 }, eventId: "ev-1" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.status, "En Route");
  assert.equal(r.body.call.clock.state, "en_route");
  assert.equal(r.body.text.sent, true);
  assert.equal(r.body.text.to, "(602) 555-0100");
  assert.equal(w.texts.length, 1);
  assert.equal(w.texts[0].msg.to, "+16025550100");
  assert.equal(w.texts[0].msg.body, "Hi Cy, Jake from harmon is on the way to you now. (Job SVC-00003) Reply to this text if anything changes.");
  assert.equal(w.smsRows[0].job_sf_id, "SVC000000000000003");
  assert.equal(w.smsRows[0].sent_by_name, "Jake Dorsey");
  // the earlier call's en-route clock was closed and it went back to Scheduled (never arrived)
  assert.deepEqual(r.body.closedOthers, [{ id: "SC0000000000000005", status: "Scheduled" }]);
  const prev = w.store.Sundial_Service_Call__c.find((c) => c.Id === "SC0000000000000005");
  assert.equal(JSON.parse(prev.Clock_Intervals__c)[0].out, "2026-09-14T14:59:00.000Z");
  assert.equal(prev.Actual_End__c, undefined);
  // replaying the same event is a no-op
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "En Route", at: "2026-09-14T14:59:00Z", eventId: "ev-1" });
  assert.equal(r.body.duplicate, true);
  assert.equal(w.texts.length, 1);
  // a tap from before the last event is refused (the office corrects time, not the app)
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "In Progress", at: "2026-09-14T14:00:00Z" });
  assert.equal(r.body.code, "AT_OUT_OF_ORDER");

  // 2. Clock in at the door: geocoded lazily, within the fence
  w.now = new Date("2026-09-14T15:20:00Z");
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "In Progress", at: "2026-09-14T15:19:30Z", gps: { lat: 33.4486, lng: -112.0741 }, eventId: "ev-2" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.status, "In Progress");
  assert.equal(r.body.call.clock.state, "on_site");
  assert.equal(r.body.geofence.verified, true);
  assert.equal(r.body.geofence.against, "job");
  assert.equal(r.body.jobStatusChanged, "In Progress");
  assert.equal(w.fetches.length, 1);
  assert.ok(w.fetches[0].includes("3%20Elm%20St"));
  const job = w.store.Sundial_Service_Job__c.find((j) => j.Id === "SVC000000000000003");
  assert.equal(job.Geocode_Status__c, "Geocoded");
  assert.equal(job.Geocode_Lat__c, 33.4484);
  const rec = () => w.store.Sundial_Service_Call__c.find((c) => c.Id === id);
  assert.equal(rec().Geofence_Verified__c, true);
  assert.equal(rec().Actual_Start__c, "2026-09-14T14:59:00.000Z"); // drive time counts toward this call
  assert.equal(rec().Clock_In_Latitude__c, 33.4486);

  // 3. Complete is gated: nothing is done yet
  w.now = new Date("2026-09-14T16:30:00Z");
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "Complete", eventId: "ev-3" });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "CHECKLIST_INCOMPLETE");
  assert.deepEqual(r.body.missing, ["work_notes", "photos", "walkthrough", "tools"]);
  assert.equal(rec().Status__c, "In Progress");

  // notes (stamped, appended), a photo (presign → confirm), two ticks
  r = await call(h, "POST", `/service/tech/calls/${id}/notes`, { body: "Replaced the 20A breaker; tested under load.", at: "2026-09-14T16:20:00Z", eventId: "n-1" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(rec().Work_Notes__c.startsWith("── Jake Dorsey · Sep 14, 2026, 9:20 AM\nReplaced the 20A breaker"));
  r = await call(h, "POST", `/service/tech/calls/${id}/notes`, { body: "Replaced the 20A breaker; tested under load.", at: "2026-09-14T16:20:00Z", eventId: "n-1" });
  assert.equal(r.body.duplicate, true);
  r = await call(h, "POST", `/service/tech/calls/${id}/notes`, { body: "Customer's dog bites.", private: true });
  assert.ok(rec().Private_Notes__c.includes("Customer's dog bites."));
  assert.ok(!rec().Work_Notes__c.includes("dog"));
  assert.equal(w.activity.filter((a) => a.event === "service_call_note").length, 2);

  r = await call(h, "POST", `/service/tech/calls/${id}/photos`, { fileName: "IMG 0042.jpg", contentType: "image/jpeg", size: 1200 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.key.startsWith("SUNDIAL/SVC000000000000003/photos/SC0000000000000001/"), r.body.key);
  assert.ok(r.body.key.endsWith("-IMG_0042.jpg"));
  assert.ok(r.body.uploadUrl.includes("image%2Fjpeg"));
  const notImage = await call(h, "POST", `/service/tech/calls/${id}/photos`, { fileName: "notes.pdf", contentType: "application/pdf" });
  assert.equal(notImage.body.code, "NOT_AN_IMAGE");
  w.photos.push({ key: r.body.key, fileName: r.body.key.split("/").pop(), publicUrl: r.body.publicUrl, size: 1200, lastModified: "2026-09-14T16:25:00Z" });
  r = await call(h, "POST", `/service/tech/calls/${id}/photos/confirm`, { key: r.body.key, size: 1200, contentType: "image/jpeg", caption: "New breaker" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.photosCount, 1);
  assert.equal(r.body.checklist.items.find((i) => i.key === "photos").done, true);
  assert.equal(w.fileRows.length, 1);
  assert.equal(w.fileRows[0].subfolder, "photos/SC0000000000000001");
  assert.equal(w.fileRows[0].sf_record_id, "SVC000000000000003");
  assert.equal(w.fileRows[0].category, "photo");
  const badKey = await call(h, "POST", `/service/tech/calls/${id}/photos/confirm`, { key: "SUNDIAL/SVC000000000000001/photos/SC0000000000000001/x.jpg" });
  assert.equal(badKey.body.code, "KEY_INVALID");

  r = await call(h, "POST", `/service/tech/calls/${id}/checklist`, { key: "walkthrough", done: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.checklist.items.find((i) => i.key === "walkthrough").by, "Jake Dorsey");
  r = await call(h, "POST", `/service/tech/calls/${id}/checklist`, { key: "tools", done: true });
  assert.deepEqual(r.body.checklist.missing, []);
  const auto = await call(h, "POST", `/service/tech/calls/${id}/checklist`, { key: "photos", done: true });
  assert.equal(auto.body.code, "ITEM_AUTOMATIC");

  // 4. Complete
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "Complete", at: "2026-09-14T16:29:00Z", gps: { lat: 33.4486, lng: -112.0741 }, eventId: "ev-3" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.status, "Complete");
  assert.equal(r.body.call.clock.state, "idle");
  assert.equal(r.body.call.durationMinutes, 90); // 14:59 → 16:29, drive time included
  assert.equal(rec().Actual_End__c, "2026-09-14T16:29:00.000Z");
  assert.equal(rec().Clock_Out_Latitude__c, 33.4486);
  assert.equal(r.body.jobStatusChanged, null); // Larry's SC-00002 is still open on the job
  // The tech's notes rolled up onto the job: work → Notes_for_Summary__c, private → Notes_From_Service_Calls__c (replay ids stripped).
  assert.equal(job.Notes_for_Summary__c, "— SC-00001 · Sep 14, 2026 · Jake Dorsey\n── Jake Dorsey · Sep 14, 2026, 9:20 AM\nReplaced the 20A breaker; tested under load.");
  assert.ok(!job.Notes_for_Summary__c.includes("n-1"), "the zero-width replay id never reaches the job");
  assert.ok(job.Notes_From_Service_Calls__c.startsWith("— SC-00001 · Sep 14, 2026 · Jake Dorsey\n── Jake Dorsey"));
  assert.ok(job.Notes_From_Service_Calls__c.endsWith("Customer's dog bites."));
  // The office's view of the same call carries the phone's GPS per tap.
  const onBoard = r.body.call.clock;
  assert.equal(onBoard.state, "idle");
  const rolled = callToBoard(rec());
  assert.equal(rolled.clockLog.intervals.length, 1);
  assert.deepEqual(rolled.clockLog.intervals[0].gps.out, { lat: 33.4486, lng: -112.0741 });
  assert.equal(rolled.clockLog.geofenceVerified, true);
  // A note added after completion re-rolls that call's block (still one block).
  r = await call(h, "POST", `/service/tech/calls/${id}/notes`, { body: "Forgot: also tightened the lugs.", at: "2026-09-14T16:31:00Z", eventId: "n-9" });
  assert.equal(r.status, 200);
  assert.equal(job.Notes_for_Summary__c.split("— SC-00001").length, 2, "one block for the call");
  assert.ok(job.Notes_for_Summary__c.endsWith("Forgot: also tightened the lugs."));
  assert.equal(w.activity.filter((a) => a.event === "service_call_clock").length, 4); // other-closed, en route, in, out
  assert.ok(w.broadcasts.some((b) => b.event === "board" && b.payload.via === "tech" && b.payload.call.id === id));
  assert.ok(w.stale.some((s) => s.ids.includes(id)));

  // 5. Reopen: clock in again on a Complete call (a new interval; the log never edits)
  w.now = new Date("2026-09-14T16:40:00Z");
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "In Progress", eventId: "ev-4" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.intervals.length, 2);
  assert.equal(rec().Actual_End__c, null);
  // can't complete from Scheduled; can't go en route from In Progress
  const larryH = makeHandler(w, LARRY);
  const notStarted = await call(larryH, "POST", "/service/tech/calls/SC0000000000000002/status", { status: "Complete" });
  assert.equal(notStarted.body.code, "CALL_NOT_STARTED");
  const noShow = await call(larryH, "POST", "/service/tech/calls/SC0000000000000002/status", { status: "No-Show" });
  assert.equal(noShow.body.code, "NOTE_REQUIRED");
  const noShowOk = await call(larryH, "POST", "/service/tech/calls/SC0000000000000002/status", { status: "No-Show", note: "Nobody home, no answer." });
  assert.equal(noShowOk.body.call.status, "No-Show");
  assert.ok(w.store.Sundial_Service_Call__c.find((c) => c.Id === "SC0000000000000002").Private_Notes__c.includes("No-show: Nobody home"));
});

test("on my way without a mobile number skips the text silently; textCustomer:false skips it on purpose; a custom message is used", async () => {
  const w = fakeWorld();
  // SC-00002 (Larry) is on the same job — use Jake's, but strip the phone
  const job = w.store.Sundial_Service_Job__c.find((j) => j.Id === "SVC000000000000003");
  delete job.Primary_Phone_at_Creation__c;
  w.store.Sundial_Customer__c = w.store.Sundial_Customer__c.filter((c) => c.Id !== "CUS000000000000003");
  const h = makeHandler(w, JAKE);
  let r = await call(h, "POST", "/service/tech/calls/SC0000000000000001/status", { status: "En Route" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.call.status, "En Route");
  assert.deepEqual(r.body.text, { sent: false, reason: "NO_PHONE", detail: "No mobile number on this job." });
  assert.equal(w.texts.length, 0);

  const w2 = fakeWorld();
  const h2 = makeHandler(w2, JAKE);
  r = await call(h2, "POST", "/service/tech/calls/SC0000000000000001/status", { status: "En Route", textCustomer: false });
  assert.deepEqual(r.body.text, { sent: false, reason: "SKIPPED" });
  // back to Scheduled via the board, then en route with a custom message
  await call(makeHandler(w2), "PATCH", "/service/calls/SC0000000000000001", { status: "Scheduled" });
  r = await call(h2, "POST", "/service/tech/calls/SC0000000000000001/status", { status: "En Route", message: "Running 10 min late, on my way now." });
  assert.equal(w2.texts[0].msg.body, "Running 10 min late, on my way now.");
});

test("clock-in without GPS or without a geocode is simply unverified; a failed geocode is remembered, a Google error is not", async () => {
  const w = fakeWorld();
  const h = makeHandler(w, JAKE);
  let r = await call(h, "POST", "/service/tech/calls/SC0000000000000001/status", { status: "In Progress" });
  assert.equal(r.status, 200);
  assert.equal(r.body.geofence.verified, false);
  assert.equal(w.fetches.length, 0); // no GPS → no reason to geocode

  const w2 = fakeWorld();
  w2.geocode = { status: "ZERO_RESULTS", results: [] };
  r = await call(makeHandler(w2, JAKE), "POST", "/service/tech/calls/SC0000000000000001/status", { status: "In Progress", gps: { lat: 33.4486, lng: -112.0741 } });
  assert.equal(r.body.geofence.verified, false);
  assert.equal(w2.store.Sundial_Service_Job__c[2].Geocode_Status__c, "Failed");

  const w3 = fakeWorld();
  w3.geocode = { status: "REQUEST_DENIED" };
  r = await call(makeHandler(w3, JAKE), "POST", "/service/tech/calls/SC0000000000000001/status", { status: "In Progress", gps: { lat: 33.6001, lng: -111.9 } });
  assert.equal(r.body.geofence.verified, true); // the shop is 250 m away at most
  assert.equal(r.body.geofence.against, "shop");
  assert.equal(w3.store.Sundial_Service_Job__c[2].Geocode_Status__c, undefined); // still pending, tried again next time
});

test("GET /service/tech/price-book?q=: active items of this tenant matching name / code / description", async () => {
  const w = fakeWorld();
  const h = makeHandler(w, JAKE);
  let r = await call(h, "GET", "/service/tech/price-book", null, { q: "brk" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.items.map((i) => i.code), ["BRK-20"]);
  assert.equal(r.body.items[0].price, 45);
  r = await call(h, "GET", "/service/tech/price-book", null, { q: "20a" });
  assert.deepEqual(r.body.items.map((i) => i.name), ["Breaker 20A single pole"]);
  r = await call(h, "GET", "/service/tech/price-book");
  assert.equal(r.body.items.length, 2);
  // The match is in the Lambda, not SOQL (Description__c is a Long Text Area, which
  // Salesforce refuses to LIKE — the 2026-09-21 "nothing comes up" bug): the query it
  // sends has no LIKE at all, a description word still matches, and so does a number.
  assert.ok(!w.calls.queries.some((s) => s.includes("Sundial_Price_Book_Item__c") && s.includes("LIKE")), "no LIKE on the price book");
  r = await call(h, "GET", "/service/tech/price-book", null, { q: "diagnostic" });
  assert.deepEqual(r.body.items.map((i) => i.code), ["LAB-DIAG"]);
  r = await call(h, "GET", "/service/tech/price-book", null, { q: "troubleshooting" });
  assert.deepEqual(r.body.items.map((i) => i.code), ["LAB-DIAG"], "a word only in the description matches");
  r = await call(h, "GET", "/service/tech/price-book", null, { q: "20" });
  assert.deepEqual(r.body.items.map((i) => i.code), ["BRK-20"]);
  r = await call(h, "GET", "/service/tech/price-book", null, { q: "breaker pole" });
  assert.deepEqual(r.body.items.map((i) => i.code), ["BRK-20"]);
  assert.deepEqual((await call(h, "GET", "/service/tech/price-book", null, { q: "zzz" })).body.items, []);
  // The office may use it too (desktop fallback), and can ask for the whole book.
  const office = makeHandler(w);
  r = await call(office, "GET", "/service/tech/price-book", null, { limit: "2000" });
  assert.equal(r.status, 200);
  assert.equal(r.body.items.length, 2);
  assert.equal((await call(office, "GET", "/service/tech/price-book", null, { limit: "1" })).body.items.length, 1);
});

test("read-only lists for the tech app: jobs (open by default, searchable), estimates (no templates), customers — tenant-wide, action service.tech.read", async () => {
  const w = fakeWorld();
  const h = makeHandler(w, JAKE);
  // Jobs: open ones only unless searching or asked for a status; Closed SVC-00004 hidden; other tenant never.
  let r = await call(h, "GET", "/service/tech/jobs");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.jobs.map((j) => j.number).sort(), ["SVC-00001", "SVC-00002", "SVC-00003"]);
  r = await call(h, "GET", "/service/tech/jobs", null, { q: "cy" });
  assert.deepEqual(r.body.jobs.map((j) => j.number), ["SVC-00003"]);
  r = await call(h, "GET", "/service/tech/jobs", null, { status: "Closed" });
  assert.deepEqual(r.body.jobs.map((j) => j.number), ["SVC-00004"]);
  // One job: header + calls (mine flagged) + estimate with lines.
  r = await call(h, "GET", "/service/tech/jobs/SVC000000000000003");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.job.customerName, "Cy Diaz");
  assert.equal(r.body.job.address, "3 Elm St, Phoenix");
  assert.equal(r.body.job.remoteDiagnosis, "Inverter offline since Tuesday; likely the AC disconnect.");
  assert.equal(r.body.job.streetViewUrl, "https://sfsolproj.s3.us-west-1.amazonaws.com/SUNDIAL/SVC000000000000003/street-view-20260914T120000Z-ab12.jpg");
  assert.deepEqual(r.body.calls.map((c) => [c.techName, c.isMine]), [["Jake Dorsey", true], ["Larry Ng", false]]);
  // The tech's own call view carries the same two (the call page shows the house + the office's diagnosis).
  const tc = await call(h, "GET", "/service/tech/calls/SC0000000000000001");
  assert.equal(tc.body.call.remoteDiagnosis, "Inverter offline since Tuesday; likely the AC disconnect.");
  assert.ok(tc.body.call.streetViewUrl.endsWith("-ab12.jpg"));
  assert.equal(r.body.estimate.number, "EST-00003");
  assert.equal(r.body.estimate.lines.length, 2);
  assert.equal((await call(h, "GET", "/service/tech/jobs/SVC000000000000099")).status, 404); // other tenant
  // Estimates: templates never listed; a template id is a 404.
  r = await call(h, "GET", "/service/tech/estimates");
  assert.deepEqual(r.body.estimates.map((e) => e.number), ["EST-00003"]);
  r = await call(h, "GET", "/service/tech/estimates/EST000000000000003");
  assert.equal(r.body.estimate.total, 450);
  assert.equal(r.body.estimate.lines[1].description, "Breaker 20A");
  assert.equal((await call(h, "GET", "/service/tech/estimates/EST000000000000008")).status, 404);
  // Customers: search, then the hub with their jobs + estimates.
  r = await call(h, "GET", "/service/tech/customers", null, { q: "555-0100" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.customers.map((c) => c.name), ["Cy Diaz"]); // the other tenant's Cy is not ours
  assert.equal(r.body.customers[0].address, "3 Elm St, Phoenix, AZ, 85001");
  assert.equal(r.body.customers[0].customerType, "Solar;Service");
  // ?type= narrows to a Customer_Type__c value (multi-select INCLUDES); an unknown value is ignored.
  r = await call(h, "GET", "/service/tech/customers", null, { type: "service" });
  assert.equal(r.body.type, "Service");
  assert.deepEqual(r.body.customers.map((c) => c.name), ["Cy Diaz"]);
  r = await call(h, "GET", "/service/tech/customers", null, { type: "Roofing" });
  assert.deepEqual(r.body.customers, []);
  r = await call(h, "GET", "/service/tech/customers", null, { type: "bogus" });
  assert.equal(r.body.type, null);
  assert.equal(r.body.customers.length, 2);
  r = await call(h, "GET", "/service/tech/customers/CUS000000000000003");
  assert.deepEqual(r.body.jobs.map((j) => j.number), ["SVC-00003"]);
  assert.deepEqual(r.body.estimates.map((e) => e.number), ["EST-00003"]);
  // A sales rep (own scope) has none of this.
  const rep = makeHandler(w, { user: { id: "USR000000000000003" }, access: { scope: "own", level: "Sales Rep", tenantId: TENANT, userId: "USR000000000000003", dealerId: "DLR000000000000001" } });
  assert.equal((await call(rep, "GET", "/service/tech/jobs")).status, 403);
});

// ---------------------------------------------------------------------------
// The office's time corrections (2026-09-17)
// ---------------------------------------------------------------------------

test("applyCorrection: edits stamp who/when/why, removed rows stay in the log but count for nothing, nothing reopens", () => {
  const by = { id: "USR000000000000003", name: "Beth Office" };
  const now = "2026-09-14T20:00:00.000Z";
  let log = applyClockEvent([], { kind: "en_route", at: "2026-09-14T15:00:00.000Z", eventId: "e1" }).intervals;
  log = applyClockEvent(log, { kind: "clock_in", at: "2026-09-14T15:20:00.000Z", eventId: "e2" }).intervals;
  log = applyClockEvent(log, { kind: "clock_out", at: "2026-09-14T16:00:00.000Z", eventId: "e3" }).intervals;
  log = applyClockEvent(log, { kind: "clock_in", at: "2026-09-14T16:30:00.000Z", eventId: "e4" }).intervals; // forgot to clock out
  assert.equal(sumMinutes(log, now), 60 + 210);

  // The dialog sends the rows back: close the forgotten one at 17:00, trim the first one's arrival.
  const rows = annotateLog(log).map((r) => ({ index: r.index, in: r.in, arrived: r.arrived, out: r.out }));
  rows[0].arrived = "2026-09-14T15:25:00.000Z";
  rows[1].out = "2026-09-14T17:00:00.000Z";
  const r = applyCorrection(log, rows, { now, by, reason: "forgot to clock out" });
  assert.equal(r.error, undefined, JSON.stringify(r.error));
  assert.equal(r.changed, true);
  assert.deepEqual([r.changes.corrected.length, r.changes.added, r.changes.removed], [2, 0, 0]);
  assert.equal(r.intervals[1].out, "2026-09-14T17:00:00.000Z");
  assert.equal(r.intervals[1].corrections[0].by.name, "Beth Office");
  assert.equal(r.intervals[1].corrections[0].from.out, null);
  assert.equal(r.intervals[0].corrections[0].from.arrived, "2026-09-14T15:20:00.000Z");
  assert.deepEqual(r.intervals[1].ids, ["e4"]); // the phone's event ids survive a correction
  const f = clockFields(r.intervals);
  assert.equal(f.Actual_End__c, "2026-09-14T17:00:00.000Z");
  assert.equal(f.Duration_Minutes__c, 90);

  // Remove the second interval entirely: it stays in the JSON, flagged, and stops counting.
  const rm = applyCorrection(r.intervals, [{ index: 0, in: rows[0].in, arrived: rows[0].arrived, out: rows[0].out }], { now, by, reason: "double tap" });
  assert.equal(rm.changes.removed, 1);
  assert.equal(rm.intervals.length, 2);
  assert.equal(rm.intervals[1].removed.reason, "double tap");
  assert.equal(liveIntervals(rm.intervals).length, 1);
  assert.equal(clockFields(rm.intervals).Duration_Minutes__c, 60);
  assert.equal(openIntervalIndex(rm.intervals), -1);
  assert.equal(hasClockEvent(rm.intervals, "e4"), true); // a replay of the removed tap is still a duplicate
  assert.equal(lastClockTime(rm.intervals), "2026-09-14T16:00:00.000Z");
  assert.deepEqual(parseIntervals(JSON.stringify(rm.intervals)).map((i) => !!i.removed), [false, true]);

  // Add a missed interval (office-added rows carry no ids and an `added` stamp).
  const add = applyCorrection(rm.intervals, [{ index: 0, in: rows[0].in, arrived: rows[0].arrived, out: rows[0].out }, { in: "2026-09-14T17:30:00.000Z", out: "2026-09-14T18:00:00.000Z" }], { now, by, reason: "second visit not clocked" });
  assert.equal(add.changes.added, 1);
  assert.equal(liveIntervals(add.intervals).length, 2);
  assert.equal(add.intervals[add.intervals.length - 1].added.by.id, by.id);
  assert.equal(add.intervals[add.intervals.length - 1].kind, "on_site");
  assert.equal(clockFields(add.intervals).Duration_Minutes__c, 90);

  // Same rows back = nothing to do.
  const same = applyCorrection(add.intervals, annotateLog(add.intervals).filter((i) => !i.removed).map((i) => ({ index: i.index, in: i.in, arrived: i.arrived, out: i.out })), { now, by, reason: "x" });
  assert.equal(same.changed, false);
  assert.equal(same.intervals, add.intervals);

  // Refusals.
  const bad = (rows2, code) => assert.equal(applyCorrection(add.intervals, rows2, { now, by, reason: "x" }).error?.[0], code, code);
  bad("nope", "INTERVALS_REQUIRED");
  bad([{ index: 9, in: now }], "INDEX_INVALID");
  bad([{ index: 1, in: now }], "INDEX_INVALID"); // the removed row cannot be edited
  bad([{ index: 0, in: rows[0].in, out: rows[0].out }, { index: 0, in: rows[0].in, out: rows[0].out }], "INDEX_DUPLICATE");
  bad([{ index: 0, in: "when?", out: rows[0].out }], "TIME_INVALID");
  bad([{ index: 0, in: rows[0].in, out: "2026-09-15T20:00:00.000Z" }], "TIME_FUTURE");
  bad([{ index: 0, out: rows[0].out }], "IN_REQUIRED");
  bad([{ in: "2026-09-14T18:30:00.000Z" }], "OUT_REQUIRED");
  bad([{ index: 0, in: rows[0].in, out: null }], "NO_REOPEN");
  bad([{ index: 0, in: rows[0].out, out: rows[0].in }], "ORDER_INVALID");
  bad([{ index: 0, in: rows[0].in, arrived: "2026-09-14T14:00:00.000Z", out: rows[0].out }], "ORDER_INVALID");
  bad([{ index: 0, in: rows[0].in, out: rows[0].out }, { in: "2026-09-14T15:30:00.000Z", out: "2026-09-14T15:45:00.000Z" }], "OVERLAP");
  const open = applyClockEvent([], { kind: "clock_in", at: "2026-09-14T18:30:00.000Z" }).intervals;
  assert.equal(applyCorrection(open, [{ index: 0, in: "2026-09-14T18:30:00.000Z", out: null }, { in: "2026-09-14T19:00:00.000Z", out: "2026-09-14T19:30:00.000Z" }], { now, by, reason: "x" }).error[0], "OPEN_NOT_LAST");
});

test("GET/POST /service/calls/{id}/clock: the office closes a forgotten clock, the actuals follow the log, complete:true finishes the call and settles the job", async () => {
  const w = fakeWorld();
  const office = makeHandler(w);
  const techH = makeHandler(w, { user: { id: "USR000000000000001", firstName: "Jake", lastName: "Dorsey" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000001" } });
  const id = "SC0000000000000001";
  // Jake clocks in at 9:05 and never clocks out.
  w.now = new Date("2026-09-14T16:05:00Z");
  let r = await call(techH, "POST", `/service/tech/calls/${id}/status`, { status: "In Progress", eventId: "t1", textCustomer: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(w.store.Sundial_Service_Job__c[2].Status__c, "In Progress");

  // Next morning the office opens the dialog: the log is numbered, GPS rides along, it came from the phone.
  w.now = new Date("2026-09-15T14:00:00Z");
  r = await call(office, "GET", `/service/calls/${id}/clock`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.log.length, 1);
  assert.deepEqual([r.body.log[0].index, r.body.log[0].out, r.body.log[0].fromPhone, r.body.log[0].kind], [0, null, true, "on_site"]);
  assert.equal(r.body.call.clock.state, "on_site");
  assert.equal(r.body.timeZone, "America/Phoenix");
  // A tech cannot reach the office's route.
  assert.equal((await call(techH, "GET", `/service/calls/${id}/clock`)).status, 403);
  assert.equal((await call(techH, "POST", `/service/calls/${id}/clock`, { reason: "x", intervals: [] })).status, 403);

  // A reason is required; a stale stamp is a 409; the tech's rules apply (no future times).
  assert.equal((await call(office, "POST", `/service/calls/${id}/clock`, { intervals: [] })).body.code, "REASON_REQUIRED");
  assert.equal((await call(office, "POST", `/service/calls/${id}/clock`, { reason: "x", intervals: [], baseModstamp: "2000-01-01T00:00:00Z" })).body.code, "CALL_CONFLICT");
  assert.equal((await call(office, "POST", `/service/calls/${id}/clock`, { reason: "x", intervals: [{ index: 0, in: "2026-09-14T16:05:00.000Z", out: "2026-09-16T00:00:00.000Z" }] })).body.code, "TIME_FUTURE");
  // Completing with the interval still open is refused.
  assert.equal((await call(office, "POST", `/service/calls/${id}/clock`, { reason: "x", intervals: [{ index: 0, in: "2026-09-14T16:05:00.000Z", out: null }], complete: true })).body.code, "STILL_OPEN");

  // Close it at 11:00 yesterday and mark the call complete.
  const before = w.calls.updates.length;
  r = await call(office, "POST", `/service/calls/${id}/clock`, { reason: "Jake forgot to clock out", intervals: [{ index: 0, in: "2026-09-14T16:05:00.000Z", out: "2026-09-14T18:00:00.000Z" }], complete: true, baseModstamp: w.store.Sundial_Service_Call__c[0].SystemModstamp });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.changes, { corrected: [{ index: 0, from: { in: "2026-09-14T16:05:00.000Z", arrived: "2026-09-14T16:05:00.000Z", out: null }, to: { in: "2026-09-14T16:05:00.000Z", arrived: "2026-09-14T16:05:00.000Z", out: "2026-09-14T18:00:00.000Z" } }], added: 0, removed: 0 });
  const rec = w.store.Sundial_Service_Call__c[0];
  assert.equal(rec.Status__c, "Complete");
  assert.equal(rec.Actual_Start__c, "2026-09-14T16:05:00.000Z");
  assert.equal(rec.Actual_End__c, "2026-09-14T18:00:00.000Z");
  assert.equal(rec.Duration_Minutes__c, 115);
  assert.equal(r.body.call.clock.state, "idle");
  assert.equal(r.body.log[0].corrections[0].reason, "Jake forgot to clock out");
  assert.equal(r.body.log[0].corrections[0].by.name, "Beth Office");
  assert.equal(r.body.laborFromClock, false); // not billable
  assert.equal(r.body.jobStatusChanged, null); // Larry's SC-00002 is still open on the job
  assert.equal(w.calls.updates.length, before + 1);
  const row = w.activity.filter((a) => a.event === "service_call_clock").pop();
  assert.equal(row.details.via, "dispatch");
  assert.equal(row.details.reason, "Jake forgot to clock out");
  assert.deepEqual(row.details.fields.Duration_Minutes__c, { from: null, to: 115 });
  assert.equal(w.broadcasts.at(-1).payload.call.status, "Complete");
  assert.ok(w.stale.some((s) => s.ids.includes(id)));

  // The phone's view of the call agrees, and the tech never sees a removed row.
  r = await call(office, "POST", `/service/calls/${id}/clock`, { reason: "double tap", intervals: [{ index: 0, in: "2026-09-14T16:05:00.000Z", out: "2026-09-14T18:00:00.000Z" }, { in: "2026-09-14T19:00:00.000Z", out: "2026-09-14T19:30:00.000Z" }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.changes.added, 1);
  assert.equal(w.store.Sundial_Service_Call__c[0].Duration_Minutes__c, 145);
  r = await call(office, "POST", `/service/calls/${id}/clock`, { reason: "never happened", intervals: [{ index: 0, in: "2026-09-14T16:05:00.000Z", out: "2026-09-14T18:00:00.000Z" }] });
  assert.equal(r.body.changes.removed, 1);
  assert.equal(r.body.log.length, 2);
  assert.equal(r.body.log[1].removed.reason, "never happened");
  assert.equal(w.store.Sundial_Service_Call__c[0].Duration_Minutes__c, 115);
  const phone = await call(techH, "GET", `/service/tech/calls/${id}`);
  assert.equal(phone.body.call.intervals.length, 1);
  assert.equal(phone.body.call.clock.minutes, 115);
  // Nothing changed → says so, writes nothing.
  const n = w.calls.updates.length;
  r = await call(office, "POST", `/service/calls/${id}/clock`, { reason: "x", intervals: [{ index: 0, in: "2026-09-14T16:05:00.000Z", out: "2026-09-14T18:00:00.000Z" }] });
  assert.equal(r.body.unchanged, true);
  assert.equal(w.calls.updates.length, n);
  // A completed call cannot be completed again from here; a cancelled one is untouchable.
  assert.equal((await call(office, "POST", `/service/calls/${id}/clock`, { reason: "x", complete: true })).body.code, "CALL_STATE");
  assert.equal((await call(office, "POST", "/service/calls/SC0000000000009999/clock", { reason: "x", intervals: [] })).status, 404);

  // An En Route call whose drive is closed off without an arrival goes back to Scheduled.
  const id2 = "SC0000000000000002";
  const larry = makeHandler(w, { user: { id: "USR000000000000002", firstName: "Larry", lastName: "Ng" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000002" } });
  w.now = new Date("2026-09-20T15:30:00Z");
  r = await call(larry, "POST", `/service/tech/calls/${id2}/status`, { status: "En Route", eventId: "t2", textCustomer: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  w.now = new Date("2026-09-20T20:00:00Z");
  r = await call(office, "POST", `/service/calls/${id2}/clock`, { reason: "truck broke down, rescheduling", intervals: [{ index: 0, in: "2026-09-20T15:30:00.000Z", out: "2026-09-20T15:50:00.000Z" }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(w.store.Sundial_Service_Call__c[1].Status__c, "Scheduled");
  assert.equal(w.store.Sundial_Service_Call__c[1].Actual_End__c, null);
  assert.equal(w.store.Sundial_Service_Call__c[1].Duration_Minutes__c, null);
  // Completing a call with no clocked time at all is sent to the status menu instead.
  r = await call(office, "POST", `/service/calls/${id2}/clock`, { reason: "x", intervals: [], complete: true });
  assert.equal(r.body.code, "NO_CLOCK");
});

// ---------------------------------------------------------------------------
// Every field a tech route SELECTs must exist in the deployed object metadata.
// 2026-09-17: `Job_Type__c` (a price-book field) and `Sent_At__c` (it is
// `Last_Sent_At__c`) were in the jobs / estimates SELECTs; Salesforce refused both
// queries, the Lambda answered 502, and the phone showed "Loading…" forever. The fake
// SOQL in these tests cannot catch a bad column — this reads the repo's own .object
// files instead, so the next typo fails here, not on a phone.
// ---------------------------------------------------------------------------
test("tech SELECTs only name fields that exist in the object metadata", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = join(here, "..", "..", "salesforce");
  const dirs = ["service-objects", "service-delta-2026-09-15", "tech-day-2026-09-28"].map((d) => join(root, d, "objects"));
  const fieldsOf = (obj) => {
    const found = new Set();
    for (const d of dirs) {
      const p = join(d, `${obj}.object`);
      if (!existsSync(p)) continue;
      for (const m of readFileSync(p, "utf8").matchAll(/<fullName>([A-Za-z0-9_]+__c)<\/fullName>/g)) found.add(m[1]);
    }
    return found;
  };
  const custom = (select) => select.split(",").map((f) => f.trim()).filter((f) => /^[A-Za-z0-9_]+__c$/.test(f));
  for (const [obj, select] of [
    ["Sundial_Service_Job__c", TECH_JOB_SELECT],
    ["Sundial_Estimate__c", TECH_ESTIMATE_SELECT],
    ["Sundial_Tech_Day__c", DAY_SELECT], // D-076: the day clock's own package
  ]) {
    const have = fieldsOf(obj);
    assert.ok(have.size > 10, `${obj}: metadata not found under salesforce/`);
    const missing = custom(select).filter((f) => !have.has(f));
    assert.deepEqual(missing, [], `${obj}: SELECT names fields the org does not have`);
  }
  // The customer hub predates the service package (its metadata lives in the org, not
  // this folder) — pin the exact list instead, so a change here is a deliberate one.
  assert.equal(TECH_CUSTOMER_SELECT, "Id, Name, First_Name__c, Last_Name__c, Is_Company__c, Company_Name__c, Street__c, City__c, State__c, Postal_Code__c, Primary_Email__c, Primary_Phone__c, Requested_Project_Types__c, Customer_Type__c, CreatedDate"); // Customer_Type__c: 2026-09-19, in salesforce/service-objects as a delta field; Is_Company__c / Company_Name__c: D-081 Setup fields, describe-confirmed 2026-10-07
});

test("tech customer list: a company by its company name, a person by First + Last (D-081)", () => {
  assert.equal(customerToView({ Id: "1", Name: "C-0042", Is_Company__c: true, Company_Name__c: "APS", First_Name__c: "Jane", Last_Name__c: "Doe" }).name, "APS");
  assert.equal(customerToView({ Id: "2", Name: "Haughn Residence", First_Name__c: "Mark", Last_Name__c: "Haughn" }).name, "Mark Haughn");
  assert.equal(customerToView({ Id: "3", Name: "Haughn Residence" }).name, "Haughn Residence");
});

// ---------------------------------------------------------------------------
// The job's photos + files, for the office and for every tech on the job (2026-09-18)
// ---------------------------------------------------------------------------
test("job photos: grouped by call (office at the top), the office adds at the top level only, a tech reads all groups + the job's files", async () => {
  const w = fakeWorld();
  const office = makeHandler(w);
  const techH = makeHandler(w, { user: { id: "USR000000000000001", firstName: "Jake", lastName: "Dorsey" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000001", actions: ["service.tech.self", "service.tech.read"] } });
  const jobId = "SVC000000000000003";
  const at = (n) => `2026-09-1${n}T10:00:00.000Z`;
  w.photos.push(
    { key: `SUNDIAL/${jobId}/photos/SC0000000000000001/20260914-a.jpg`, fileName: "x", publicUrl: "u1", size: 1, lastModified: at(4) },
    { key: `SUNDIAL/${jobId}/photos/SC0000000000000002/20260920-b.jpg`, fileName: "x", publicUrl: "u2", size: 1, lastModified: at(5) },
    { key: `SUNDIAL/${jobId}/photos/SC0000000000000001/20260914-c.jpg`, fileName: "x", publicUrl: "u3", size: 1, lastModified: at(6) },
    { key: `SUNDIAL/${jobId}/utility-bill.pdf`, fileName: "x", publicUrl: "u4", size: 1, lastModified: at(1) },
    { key: `SUNDIAL/EST000000000000003/estimate-v1.pdf`, fileName: "x", publicUrl: "u5", size: 1, lastModified: at(2) },
  );

  // Pure grouping.
  const calls = w.store.Sundial_Service_Call__c.map((c) => ({ ...c, Tech__r: { First_Name__c: c.Tech__c === "USR000000000000001" ? "Jake" : "Larry", Last_Name__c: c.Tech__c === "USR000000000000001" ? "Dorsey" : "Ng" } }));
  const groups = groupJobPhotos(w.photos.filter((p) => p.key.includes("/photos/")), `SUNDIAL/${jobId}/photos/`, calls);
  assert.deepEqual(groups.map((g) => [g.callId, g.techName, g.photos.length]), [["SC0000000000000002", "Larry Ng", 1], ["SC0000000000000001", "Jake Dorsey", 2]]);
  assert.equal(groups[1].photos[0].fileName, "20260914-c.jpg"); // newest first inside a group
  assert.match(groups[0].label, /Larry Ng · Sep 20/);
  // The HCP migration's folder (2026-10-05): its own group, labelled, after the calls.
  const withHcp = groupJobPhotos([...w.photos.filter((p) => p.key.includes("/photos/")), { key: `SUNDIAL/${jobId}/photos/hcp/IMG_0001.jpeg`, fileName: "x", publicUrl: "u9", size: 1, lastModified: "2026-03-01T10:00:00.000Z" }], `SUNDIAL/${jobId}/photos/`, calls);
  assert.deepEqual(withHcp.map((g) => [g.callId, g.label]), [["SC0000000000000002", "Larry Ng · Sep 20"], ["SC0000000000000001", "Jake Dorsey · Sep 14"], ["hcp", "Housecall Pro"]]);
  assert.equal(withHcp[2].photos[0].fileName, "IMG_0001.jpeg");

  // The office's route.
  let r = await call(office, "GET", `/service/jobs/${jobId}/photos`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.total, 3);
  assert.equal(r.body.groups.length, 2);
  // The office adds one at the top: presign under photos/ directly, confirm registers it, and it shows as the Office group.
  r = await call(office, "POST", `/service/jobs/${jobId}/photos`, { fileName: "panel.jpg", contentType: "image/jpeg", size: 1000 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.key, new RegExp(`^SUNDIAL/${jobId}/photos/\\d{8}T\\d{6}Z-panel\\.jpg$`));
  assert.equal((await call(office, "POST", `/service/jobs/${jobId}/photos`, { fileName: "notes.pdf", contentType: "application/pdf" })).body.code, "NOT_AN_IMAGE");
  assert.equal((await call(office, "POST", `/service/jobs/${jobId}/photos/confirm`, { key: `SUNDIAL/${jobId}/photos/SC0000000000000001/sneaky.jpg` })).body.code, "KEY_INVALID");
  w.photos.push({ key: r.body.key, fileName: "x", publicUrl: "u6", size: 1000, lastModified: at(7) });
  r = await call(office, "POST", `/service/jobs/${jobId}/photos/confirm`, { key: r.body.key, contentType: "image/jpeg", size: 1000, caption: "Main panel" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.groups[0].callId, null);
  assert.equal(r.body.groups[0].label, "Office");
  assert.equal(w.fileRows.at(-1).subfolder ?? w.fileRows.at(-1).sub_folder ?? "photos", "photos");
  assert.ok(w.activity.some((a) => a.event === "service_call_photo" && a.details.via === "office" && a.record_type === "job"));

  // A tech reads the same groups and the job's files (the estimate's PDF included, the photos excluded).
  r = await call(techH, "GET", `/service/tech/jobs/${jobId}/photos`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.total, 4);
  r = await call(techH, "GET", `/service/tech/jobs/${jobId}/files`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.files.map((f) => [f.source, f.key.split("/").pop()]), [["estimate", "estimate-v1.pdf"], ["job", "utility-bill.pdf"]]);
  // A tech cannot use the office's routes; a rep has none of it; another tenant's job is a 404.
  assert.equal((await call(techH, "GET", `/service/jobs/${jobId}/photos`)).status, 403);
  assert.equal((await call(techH, "POST", `/service/jobs/${jobId}/photos`, { fileName: "a.jpg", contentType: "image/jpeg" })).status, 403);
  const rep = makeHandler(w, { user: { id: "USR000000000000003" }, access: { scope: "own", level: "Sales Rep", tenantId: TENANT, userId: "USR000000000000003", dealerId: "DLR000000000000001" } });
  assert.equal((await call(rep, "GET", `/service/tech/jobs/${jobId}/files`)).status, 403);
  assert.equal((await call(office, "GET", "/service/jobs/SVC000000000000099/photos")).status, 404);
});

test("deleting a photo (2026-09-30): a tech removes one from their own call only, the office any under the job; S3 + metadata + the call's count + the log; the phone writes the Summary of work on a job it has a call on", async () => {
  const w = fakeWorld();
  const office = makeHandler(w);
  const jake = makeHandler(w, { user: { id: "USR000000000000001", firstName: "Jake", lastName: "Dorsey" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000001", actions: ["service.tech.self", "service.tech.read"] } });
  const jobId = "SVC000000000000003";
  const mine = `SUNDIAL/${jobId}/photos/SC0000000000000001/a.jpg`;
  const larrys = `SUNDIAL/${jobId}/photos/SC0000000000000002/b.jpg`;
  const offices = `SUNDIAL/${jobId}/photos/c.jpg`;
  w.photos.push(
    { key: mine, fileName: "a.jpg", publicUrl: "u1", size: 1, lastModified: "2026-09-14T10:00:00.000Z" },
    { key: `SUNDIAL/${jobId}/photos/SC0000000000000001/a2.jpg`, fileName: "a2.jpg", publicUrl: "u1b", size: 1, lastModified: "2026-09-14T10:01:00.000Z" },
    { key: larrys, fileName: "b.jpg", publicUrl: "u2", size: 1, lastModified: "2026-09-15T10:00:00.000Z" },
    { key: offices, fileName: "c.jpg", publicUrl: "u3", size: 1, lastModified: "2026-09-16T10:00:00.000Z" },
  );
  w.fileRows.push({ id: "file-x", s3_key: mine }, { id: "file-y", s3_key: offices });
  w.store.Sundial_Service_Call__c[0].Photos_Count__c = 2;

  // Jake may not delete Larry's photo (the key is outside his call's folder), nor a traversal.
  assert.equal((await call(jake, "DELETE", `/service/tech/calls/SC0000000000000001/photos`, null, { key: larrys })).body.code, "KEY_INVALID");
  assert.equal((await call(jake, "DELETE", `/service/tech/calls/SC0000000000000001/photos`, null, { key: `SUNDIAL/${jobId}/photos/SC0000000000000001/../c.jpg` })).body.code, "KEY_INVALID");
  assert.equal((await call(jake, "DELETE", `/service/tech/calls/SC0000000000000002/photos`, null, { key: larrys })).status, 404, "not his call");
  // His own: gone from S3, the metadata row gone, the count recounted, logged.
  let r = await call(jake, "DELETE", `/service/tech/calls/SC0000000000000001/photos`, null, { key: mine });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.photosCount, 1);
  assert.deepEqual(r.body.photos.map((p) => p.fileName), ["a2.jpg"]);
  assert.deepEqual(w.s3Deleted, [mine]);
  assert.ok(!w.fileRows.some((f) => f.s3_key === mine));
  assert.equal(w.store.Sundial_Service_Call__c[0].Photos_Count__c, 1);
  const ev = w.activity.find((a) => a.event === "service_photo_deleted");
  assert.equal(ev.details.via, "tech");
  assert.equal(ev.details.callId, "SC0000000000000001");

  // The office: any key under the job — Larry's, and its own (no call to recount).
  r = await call(office, "DELETE", `/service/jobs/${jobId}/photos`, null, { key: larrys });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.total, 2);
  assert.equal(w.store.Sundial_Service_Call__c[1].Photos_Count__c, 0);
  r = await call(office, "DELETE", `/service/jobs/${jobId}/photos`, null, { key: offices });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.total, 1);
  assert.ok(!w.fileRows.some((f) => f.s3_key === offices));
  assert.equal((await call(office, "DELETE", `/service/jobs/${jobId}/photos`, null, { key: `SUNDIAL/SVC000000000000001/photos/x.jpg` })).body.code, "KEY_INVALID");
  // A tech cannot use the office's delete.
  assert.equal((await call(jake, "DELETE", `/service/jobs/${jobId}/photos`, null, { key: offices })).status, 403);

  // The Summary of work from the phone: Jake has a call on SVC-00003, none on SVC-00001.
  r = await call(jake, "POST", `/service/tech/jobs/${jobId}/summary`, { summary: "Replaced the failed breaker; array producing again." });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(w.store.Sundial_Service_Job__c.find((j) => j.Id === jobId).Customer_Summary__c, "Replaced the failed breaker; array producing again.");
  const upd = w.activity.find((a) => a.event === "job_updated" && a.details.via === "tech");
  assert.equal(upd.details.fields.Customer_Summary__c.to, "Replaced the failed breaker; array producing again.");
  assert.equal((await call(jake, "POST", `/service/tech/jobs/${jobId}/summary`, { summary: "Replaced the failed breaker; array producing again." })).body.unchanged, true);
  assert.equal((await call(jake, "POST", `/service/tech/jobs/SVC000000000000001/summary`, { summary: "x" })).status, 404, "no call of his on that job");
  assert.equal((await call(jake, "POST", `/service/tech/jobs/${jobId}/summary`, {})).body.code, "SUMMARY_REQUIRED");
  assert.equal((await call(office, "POST", `/service/tech/jobs/SVC000000000000001/summary`, { summary: "office can" })).status, 200);
});

// ---------------------------------------------------------------------------
// The day clock, the techs' locations, the payroll report (D-076, day.js)
// ---------------------------------------------------------------------------

test("day helpers: weeks are Mon–Sun, spans union, the log derives the day, the report buckets hours by job and outside calls", () => {
  assert.equal(weekMonday("2026-09-14"), "2026-09-14"); // a Monday
  assert.equal(weekMonday("2026-09-20"), "2026-09-14"); // the Sunday after it
  assert.equal(weekMonday("2026-09-21"), "2026-09-21");
  assert.equal(weekMonday("2026-13-01"), null);
  const wk = weekBounds("2026-09-14", "America/Phoenix");
  assert.deepEqual([wk.monday, wk.sunday, wk.from, wk.to], ["2026-09-14", "2026-09-20", "2026-09-14T07:00:00.000Z", "2026-09-21T07:00:00.000Z"]);
  assert.equal(unionMs([[0, 10], [5, 15], [20, 25]]), 20);

  const log = parseDayLog(JSON.stringify([{ kind: "start", at: "2026-09-14T13:00:00.000Z", gps: { lat: 33.6, lng: -111.9 }, eventId: "d1" }, { kind: "note", at: "2026-09-14T23:00:00.000Z", note: "parts run" }, { kind: "end", at: "2026-09-14T23:30:00.000Z", eventId: "d2" }]));
  const dd = dayFromLog(log);
  assert.equal(dd.start.at, "2026-09-14T13:00:00.000Z");
  assert.equal(dd.end.at, "2026-09-14T23:30:00.000Z");
  const f = dayFields(log);
  assert.equal(f.Status__c, "Closed");
  assert.equal(f.House_Notes__c, "parts run");
  assert.equal(f.Start_Latitude__c, 33.6);
  assert.equal(f.End_Latitude__c, null);
  // a start after the end reopens the day
  assert.equal(dayFields([...log, { kind: "start", at: "2026-09-15T01:00:00.000Z" }]).Status__c, "Open");

  // The report: Jake worked 8:00–16:30 Phoenix on Monday (13:00Z–23:30Z), two calls on two jobs
  // (90 min on SVC-00003 with drive time, 60 min on SVC-00001), a call that crosses midnight
  // Sunday→Monday, and Tuesday with call time but no day row.
  const techs = [{ id: "T1", name: "Jake" }, { id: "T2", name: "Idle" }];
  const days = [{ Tech__c: "T1", Work_Date__c: "2026-09-14", Day_Start__c: "2026-09-14T13:00:00.000Z", Day_End__c: "2026-09-14T23:30:00.000Z", Start_Kind__c: "Warehouse", House_Notes__c: "parts run" }];
  const job = (Id, Name, cust) => ({ Id, Name, Customer_Name_at_Creation__c: cust });
  const calls = [
    { Id: "C1", Tech__c: "T1", Sundial_Service_Job__c: "J3", Sundial_Service_Job__r: job("J3", "SVC-00003", "Cy"), Clock_Intervals__c: JSON.stringify([{ in: "2026-09-14T14:59:00.000Z", out: "2026-09-14T16:29:00.000Z", kind: "en_route", arrived: "2026-09-14T15:20:00.000Z", ids: [] }]) },
    { Id: "C2", Tech__c: "T1", Sundial_Service_Job__c: "J1", Sundial_Service_Job__r: job("J1", "SVC-00001", "Ann"), Clock_Intervals__c: JSON.stringify([{ in: "2026-09-14T17:00:00.000Z", out: "2026-09-14T18:00:00.000Z", kind: "on_site", ids: [] }, { in: "2026-09-14T20:00:00.000Z", out: "2026-09-14T20:30:00.000Z", kind: "on_site", ids: [], removed: { at: "x", by: "y", reason: "z" } }]) },
    { Id: "C3", Tech__c: "T1", Sundial_Service_Job__c: "J1", Sundial_Service_Job__r: job("J1", "SVC-00001", "Ann"), Clock_Intervals__c: JSON.stringify([{ in: "2026-09-14T06:30:00.000Z", out: "2026-09-14T07:30:00.000Z", kind: "on_site", ids: [] }]) }, // Sunday 23:30 → Monday 00:30 Phoenix
    { Id: "C4", Tech__c: "T1", Sundial_Service_Job__c: "J3", Sundial_Service_Job__r: job("J3", "SVC-00003", "Cy"), Clock_Intervals__c: JSON.stringify([{ in: "2026-09-15T15:00:00.000Z", out: "2026-09-15T17:00:00.000Z", kind: "on_site", ids: [] }]) }, // Tuesday, no day row
  ];
  const rep = buildPayroll({ techs, days, calls, week: wk, timeZone: "America/Phoenix", now: "2026-09-16T12:00:00.000Z" });
  const jake = rep.techs[0];
  assert.deepEqual(jake.jobs.map((j) => [j.jobNumber, j.minutes, j.calls]), [["SVC-00003", 210, 2], ["SVC-00001", 90, 2]]); // 90 + 120; 60 + the 30 min of C3 inside the week (removed interval ignored)
  const mon = jake.days.find((x) => x.date === "2026-09-14");
  assert.equal(mon.callMinutes, 180, "Monday: 30 (C3 after midnight) + 90 + 60");
  assert.equal(mon.spanMinutes, 630);
  assert.equal(mon.outsideMinutes, 480, "10.5 h span minus the 150 min of calls inside it");
  assert.equal(mon.note, "parts run");
  const tue = jake.days.find((x) => x.date === "2026-09-15");
  assert.equal(tue.flag, "no_day_clock");
  assert.equal(tue.outsideMinutes, 0);
  assert.equal(jake.totals.callMinutes, 300);
  assert.equal(jake.totals.outsideMinutes, 480);
  assert.equal(jake.totals.totalHours, 13);
  assert.equal(jake.totals.outsideHours, 8);
  assert.deepEqual(rep.techs[1].jobs, []);
  assert.deepEqual(rep.techs[1].days, []);
  assert.equal(rep.totals.totalMinutes, 780);
  // a forgotten clock-out on a past day ends at the last call clock-out of that day
  const forgot = buildPayroll({ techs: [techs[0]], days: [{ ...days[0], Day_End__c: null }], calls, week: wk, timeZone: "America/Phoenix", now: "2026-09-16T12:00:00.000Z" }).techs[0].days[0];
  assert.equal(forgot.flag, "no_clock_out");
  assert.equal(forgot.end, "2026-09-14T18:00:00.000Z");
  assert.equal(forgot.outsideMinutes, 150, "13:00→18:00 is 300 min, 150 of them on calls");

  // last locations: the newest GPS-bearing event wins, day rows included
  const spots = lastLocations({ techs, calls: [{ Id: "C9", Name: "SC-9", Tech__c: "T1", Sundial_Service_Job__c: "J3", Sundial_Service_Job__r: job("J3", "SVC-00003", "Cy"), Clock_Intervals__c: JSON.stringify([{ in: "2026-09-14T14:59:00.000Z", in_gps: { lat: 1, lng: 1 }, arrived: "2026-09-14T15:20:00.000Z", arrived_gps: { lat: 2, lng: 2 }, out: "2026-09-14T16:29:00.000Z", out_gps: { lat: 3, lng: 3 }, kind: "en_route", ids: [] }]) }], days: [{ Tech__c: "T1", Day_Start__c: "2026-09-14T13:00:00.000Z", Start_Latitude__c: 9, Start_Longitude__c: 9 }] });
  assert.deepEqual(spots[0].gps, { lat: 3, lng: 3 });
  assert.equal(spots[0].kind, "clock_out");
  assert.equal(spots[0].jobNumber, "SVC-00003");
  assert.equal(spots[1].gps, null);
});

test("the day clock on the phone: a call clock-in starts the day; clocking out for the day is refused while a call is open; the note lands on the report; Admin-only payroll", async () => {
  const w = fakeWorld();
  const h = makeHandler(w, JAKE);
  const id = "SC0000000000000001";
  const dayRow = () => w.store.Sundial_Tech_Day__c.find((r) => r.Day_Key__c === "USR000000000000001:2026-09-14");

  // nothing yet
  let r = await call(h, "GET", "/service/tech/day", null, { date: "2026-09-14" });
  assert.equal(r.body.day.state, "none");
  // ending a day that never started
  r = await call(h, "POST", "/service/tech/day/end", { eventId: "de-0" });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "DAY_NOT_STARTED");

  // clocking in on the call starts the day (Start_Kind Call)
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "In Progress", at: "2026-09-14T14:59:00Z", gps: { lat: 33.4486, lng: -112.0741 }, eventId: "ev-1" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.day.state, "open");
  assert.equal(r.body.day.startKind, "Call");
  assert.equal(dayRow().Start_Call__c, id);
  assert.equal(dayRow().Day_Start__c, "2026-09-14T14:59:00.000Z");
  assert.equal(dayRow().Start_Latitude__c, 33.4486);
  // a second "start my day" tap is a no-op, not a second row
  r = await call(h, "POST", "/service/tech/day/start", { at: "2026-09-14T15:00:00Z", eventId: "ds-1" });
  assert.equal(r.body.alreadyStarted, true);
  assert.equal(w.store.Sundial_Tech_Day__c.length, 1);

  // clock out for the day while the call is on the clock → refused, naming the call
  w.now = new Date("2026-09-14T16:30:00Z");
  r = await call(h, "POST", "/service/tech/day/end", { at: "2026-09-14T16:30:00Z", eventId: "de-1" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, "DAY_CALL_OPEN");
  assert.equal(r.body.jobNumber, "SVC-00003");
  assert.ok(!dayRow().Day_End__c);

  // finish the call (checklist done), then the day ends with the house note
  const rec = w.store.Sundial_Service_Call__c.find((c) => c.Id === id);
  Object.assign(rec, { Work_Notes__c: "done", Photos_Count__c: 1, Checklist_State__c: JSON.stringify({ walkthrough: { done: true, at: "x" }, tools: true }) });
  r = await call(h, "POST", `/service/tech/calls/${id}/status`, { status: "Complete", at: "2026-09-14T16:29:00Z", gps: { lat: 33.4486, lng: -112.0741 }, eventId: "ev-3" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.day, undefined, "a clock-out does not touch the day");
  w.now = new Date("2026-09-14T23:30:00Z");
  r = await call(h, "POST", "/service/tech/day/end", { at: "2026-09-14T23:30:00Z", gps: { lat: 33.6, lng: -111.9 }, eventId: "de-2", note: "Picked up breakers at the supply house, then shop time." });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.day.state, "closed");
  assert.equal(r.body.day.minutes, 511, "14:59 → 23:30");
  assert.equal(r.body.outsideMinutes, 421, "511 minus the 90 on the call");
  assert.equal(dayRow().Status__c, "Closed");
  assert.equal(dayRow().Outside_Minutes__c, 421);
  assert.equal(dayRow().House_Notes__c, "Picked up breakers at the supply house, then shop time.");
  assert.equal(dayRow().End_Longitude__c, -111.9);
  // replayed from the offline queue → a no-op
  r = await call(h, "POST", "/service/tech/day/end", { at: "2026-09-14T23:30:00Z", eventId: "de-2" });
  assert.equal(r.body.duplicate, true);
  // the note can be rewritten later (latest wins; the log keeps both)
  r = await call(h, "POST", "/service/tech/day/note", { note: "Supply house run + shop time (inverter bench test).", date: "2026-09-14", eventId: "dn-1" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(dayRow().House_Notes__c, "Supply house run + shop time (inverter bench test).");
  assert.equal(JSON.parse(dayRow().Day_Log__c).filter((e) => e.kind === "note").length, 2);
  // GET /service/tech/day reports it
  r = await call(h, "GET", "/service/tech/day", null, { date: "2026-09-14" });
  assert.equal(r.body.day.state, "closed");
  assert.equal(r.body.day.note, "Supply house run + shop time (inverter bench test).");

  // the next morning: "Start my day" at the warehouse, no call yet
  w.now = new Date("2026-09-15T14:00:00Z");
  r = await call(h, "POST", "/service/tech/day/start", { at: "2026-09-15T13:58:00Z", gps: { lat: 33.6, lng: -111.9 }, eventId: "ds-2", kind: "Warehouse" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.day.state, "open");
  assert.equal(r.body.day.startKind, "Warehouse");
  assert.equal(w.store.Sundial_Tech_Day__c.length, 2);

  // the office map: Jake's last clocked spot is the day-end at the warehouse… now superseded by this morning's start
  const office = makeHandler(w);
  r = await call(office, "GET", "/service/techs/locations");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const jake = r.body.techs.find((t) => t.id === "USR000000000000001");
  assert.deepEqual([jake.location.lat, jake.location.lng, jake.location.kind], [33.6, -111.9, "day_start"]);
  assert.equal(jake.dayOpen.date, "2026-09-15");
  assert.equal(jake.onCall, null);
  assert.equal(r.body.techs.find((t) => t.id === "USR000000000000002").location, null);
  // a tech may not read it
  assert.equal((await call(h, "GET", "/service/techs/locations")).status, 403);

  // payroll: Admin sees the week; a Manager (tenant scope, not payroll) is refused; a tech is refused
  r = await call(office, "GET", "/service/payroll", null, { week: "2026-09-16" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.week.monday, "2026-09-14");
  const row = r.body.techs.find((t) => t.tech.id === "USR000000000000001");
  assert.deepEqual(row.jobs.map((j) => [j.jobNumber, j.minutes, j.hours]), [["SVC-00003", 90, 1.5]]);
  assert.equal(row.days[0].outsideMinutes, 421);
  assert.equal(row.days[0].note, "Supply house run + shop time (inverter bench test).");
  assert.equal(row.days[1].date, "2026-09-15");
  assert.equal(row.days[1].open, true);
  assert.equal(row.totals.callHours, 1.5);
  // the job row names its calls, so the Payroll tab's Fix time can open the right one (2026-10-12)
  assert.equal(row.jobs[0].callDetails.length, 1);
  assert.deepEqual([row.jobs[0].callDetails[0].id, row.jobs[0].callDetails[0].number, row.jobs[0].callDetails[0].date, row.jobs[0].callDetails[0].minutes, row.jobs[0].callDetails[0].open], [id, "SC-00001", "2026-09-14", 90, false]);
  assert.equal(row.days[0].corrected, false);
  // GET /service/calls/{id}: the board's view of one call (the Fix time editor's input)
  r = await call(office, "GET", `/service/calls/${id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.call.id, id);
  assert.equal(r.body.call.jobNumber, "SVC-00003");
  assert.equal((await call(office, "GET", "/service/calls/SC0000000000000099")).status, 404);
  const manager = makeHandler(w, { user: { id: "USR000000000000002", firstName: "Larry", lastName: "Ng" }, access: { scope: "tenant", level: "Manager", tenantId: TENANT, userId: "USR000000000000002" } });
  assert.equal((await call(manager, "GET", "/service/payroll")).status, 403);
  assert.equal((await call(h, "GET", "/service/payroll")).status, 403);
  assert.equal((await call(office, "GET", "/service/payroll", null, { week: "soon" })).body.code, "WEEK_INVALID");

  // The office fixes the day clock from the Payroll tab (2026-10-12): a forgotten clock-out on
  // 09-14 is set to 4:30 PM; the correction is on the day's log with who / why / what it was;
  // Time Outside Calls recomputes from the corrected span; a Manager may not; a past day must end.
  const dayBefore = { ...dayRow() }; // a copy: the fake store mutates in place
  assert.ok(dayBefore.Day_End__c, "the test day was clocked out by the phone");
  r = await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-14", start: "2026-09-14T14:00:00Z", end: "2026-09-14T23:30:00Z" });
  assert.equal(r.body.code, "REASON_REQUIRED");
  r = await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-14", start: "2026-09-14T23:30:00Z", end: "2026-09-14T14:00:00Z", reason: "typo" });
  assert.equal(r.body.code, "END_BEFORE_START");
  r = await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-13", start: "2026-09-13T14:00:00Z", end: null, reason: "forgot" });
  assert.equal(r.body.code, "END_REQUIRED", "a past day must end");
  r = await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-14", start: "2026-09-15T14:00:00Z", end: "2026-09-15T15:00:00Z", reason: "wrong day" });
  assert.equal(r.body.code, "START_NOT_ON_DAY");
  r = await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-14", start: "2026-09-14T14:00:00Z", end: "2026-09-14T23:30:00Z", reason: "Started at the shop at 7, forgot to clock out at 4:30" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.unchanged, false);
  assert.deepEqual(r.body.from, { start: dayBefore.Day_Start__c, end: dayBefore.Day_End__c });
  assert.equal(r.body.day.start, "2026-09-14T14:00:00.000Z");
  assert.equal(r.body.day.end, "2026-09-14T23:30:00.000Z");
  assert.equal(r.body.day.corrected, true);
  const after = dayRow();
  assert.equal(after.Day_Start__c, "2026-09-14T14:00:00.000Z");
  assert.equal(after.Day_End__c, "2026-09-14T23:30:00.000Z");
  assert.equal(after.Status__c, "Closed");
  const logNow = JSON.parse(after.Day_Log__c);
  const corr = logNow[logNow.length - 1];
  assert.equal(corr.kind, "correction");
  assert.equal(corr.by.name, "Beth Office");
  assert.equal(corr.reason, "Started at the shop at 7, forgot to clock out at 4:30");
  assert.equal(corr.from.start, dayBefore.Day_Start__c);
  assert.ok(logNow.some((e) => e.kind === "start" && !e.corrected), "the phone's own taps stay in the log");
  // the same values again is a no-op, not a second log entry
  r = await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-14", start: "2026-09-14T14:00:00Z", end: "2026-09-14T23:30:00Z", reason: "again" });
  assert.equal(r.body.unchanged, true);
  assert.equal(JSON.parse(dayRow().Day_Log__c).length, logNow.length);
  // the report: the span is 9.5 h, calls 1.5 h → outside 8 h, and the day says corrected
  r = await call(office, "GET", "/service/payroll", null, { week: "2026-09-16" });
  const fixed = r.body.techs.find((t) => t.tech.id === "USR000000000000001");
  assert.equal(fixed.days[0].corrected, true);
  assert.equal(fixed.days[0].correction.by.name, "Beth Office");
  assert.equal(fixed.days[0].start, "2026-09-14T14:00:00.000Z");
  assert.equal(fixed.days[0].outsideMinutes, 570 - 90);
  assert.equal(fixed.totals.outsideMinutes, fixed.days.reduce((n, dd) => n + dd.outsideMinutes, 0));
  // a day the tech never started (no row) is created by the correction
  r = await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-12", start: "2026-09-12T14:00:00Z", end: "2026-09-12T16:00:00Z", reason: "Warehouse day, never started on the phone" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const made = w.store.Sundial_Tech_Day__c.find((x) => x.Day_Key__c === "USR000000000000001:2026-09-12");
  assert.equal(made.Start_Kind__c, "Other");
  assert.equal(made.Day_End__c, "2026-09-12T16:00:00.000Z");
  // a day that has not happened yet is refused
  assert.equal((await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-20", start: "2026-09-20T14:00:00Z", end: "2026-09-20T16:00:00Z", reason: "no" })).body.code, "DATE_FUTURE");
  assert.equal((await call(manager, "POST", "/service/payroll/day", { techId: "USR000000000000001", date: "2026-09-14", start: "2026-09-14T14:00:00Z", end: "2026-09-14T23:30:00Z", reason: "no" })).status, 403);
  assert.equal((await call(office, "POST", "/service/payroll/day", { techId: "USR000000000000009", date: "2026-09-14", start: "2026-09-14T14:00:00Z", end: "2026-09-14T23:30:00Z", reason: "no" })).status, 404);
});

test("the phone's Schedule and Timecard (2026-09-29): every tech's day read-only; my own week's clock lines, never editable", async () => {
  const w = fakeWorld();
  // Larry's Monday call, Jake's, and one cancelled one that must not show.
  w.store.Sundial_Service_Call__c.push(
    { Id: "SC0000000000000007", Client__c: TENANT, Name: "SC-00007", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000001", Tech__c: "USR000000000000002", Scheduled_Start__c: "2026-09-14T16:00:00.000Z", Scheduled_End__c: "2026-09-14T18:00:00.000Z", Status__c: "Scheduled", SystemModstamp: "2026-09-12T10:00:00Z", CreatedDate: "2026-09-12T10:00:00Z" },
    { Id: "SC0000000000000008", Client__c: TENANT, Name: "SC-00008", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000002", Tech__c: "USR000000000000001", Scheduled_Start__c: "2026-09-14T20:00:00.000Z", Scheduled_End__c: "2026-09-14T22:00:00.000Z", Status__c: "Cancelled", SystemModstamp: "2026-09-12T10:00:00Z", CreatedDate: "2026-09-12T10:00:00Z" },
    // Jake's finished call last week with two clock intervals, for the timecard.
    { Id: "SC0000000000000009", Client__c: TENANT, Name: "SC-00009", Visit_Type__c: "Service", Sundial_Service_Job__c: "SVC000000000000003", Tech__c: "USR000000000000001", Scheduled_Start__c: "2026-09-08T15:00:00.000Z", Scheduled_End__c: "2026-09-08T17:00:00.000Z", Status__c: "Complete", Actual_Start__c: "2026-09-08T14:59:00.000Z", Actual_End__c: "2026-09-08T17:30:00.000Z", Clock_Intervals__c: JSON.stringify([{ in: "2026-09-08T14:59:00.000Z", arrived: "2026-09-08T15:20:00.000Z", out: "2026-09-08T16:29:00.000Z", kind: "en_route", ids: [] }, { in: "2026-09-08T17:00:00.000Z", out: "2026-09-08T17:30:00.000Z", kind: "on_site", ids: [], corrections: [{ at: "x", by: "Beth", reason: "forgot" }] }]), SystemModstamp: "2026-09-08T18:00:00Z", CreatedDate: "2026-09-01T10:00:00Z" },
  );
  w.store.Sundial_Tech_Day__c.push({ Id: "TD0000000000000001", Client__c: TENANT, Tech__c: "USR000000000000001", Work_Date__c: "2026-09-08", Day_Key__c: "USR000000000000001:2026-09-08", Day_Start__c: "2026-09-08T14:00:00.000Z", Day_End__c: "2026-09-08T23:00:00.000Z", Status__c: "Closed", House_Notes__c: "Parts run", Day_Log__c: "[]" });
  const h = makeHandler(w, JAKE);
  // Schedule: both techs' calls on the 14th, the cancelled one left out, mine flagged.
  let r = await call(h, "GET", "/service/tech/schedule", null, { date: "2026-09-14" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.calls.map((c) => [c.number, c.techName, c.isMine]).sort(), [["SC-00001", "Jake Dorsey", true], ["SC-00007", "Larry Ng", false]]);
  assert.equal(r.body.calls.find((c) => c.number === "SC-00007").customerName, "Ann Lee");
  assert.deepEqual(r.body.techs.map((t) => t.name).sort(), ["Jake Dorsey", "Larry Ng"]);
  assert.equal((await call(h, "GET", "/service/tech/schedule", null, { date: "nope" })).body.code, "DATE_INVALID");
  // Timecard: last week (Mon 9/7 – Sun 9/13), Jake's two clock lines and the day's outside time.
  r = await call(h, "GET", "/service/tech/timecard", null, { week: "2026-09-10" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.week.monday, "2026-09-07");
  assert.equal(r.body.tech.name, "Jake Dorsey");
  assert.deepEqual(r.body.entries.map((e) => [e.date, e.jobNumber, e.minutes, e.kind, e.corrected]), [["2026-09-08", "SVC-00003", 90, "en_route", false], ["2026-09-08", "SVC-00003", 30, "on_site", true]]);
  assert.deepEqual(r.body.jobs.map((j) => [j.jobNumber, j.minutes]), [["SVC-00003", 120]]);
  const day = r.body.days.find((x) => x.date === "2026-09-08");
  assert.equal(day.callMinutes, 120);
  assert.equal(day.outsideMinutes, 420, "14:00 → 23:00 is 540 min, 120 on calls");
  assert.equal(day.note, "Parts run");
  assert.equal(r.body.totals.totalMinutes, 540);
  // Only the caller's own: Larry's week has no lines from Jake's calls.
  const larry = await call(makeHandler(w, LARRY), "GET", "/service/tech/timecard", null, { week: "2026-09-10" });
  assert.deepEqual(larry.body.entries, []);
  assert.equal((await call(h, "GET", "/service/tech/timecard", null, { week: "soon" })).body.code, "WEEK_INVALID");
});


// ---------------------------------------------------------------------------
// D-078 — the company name in customer texts and appointment emails is the TENANT'S
// ---------------------------------------------------------------------------
test("D-078: SERVICE_BRAND_NAME names the PRIMARY tenant only — another tenant's texts and emails carry its own name (or none), and its texts need its own number", async () => {
  // A Lambda whose env names the primary tenant, as production's does.
  process.env.SERVICE_BRAND_NAME = "Harmon Electric";
  const { createHandler: createNamed } = await import("./index.js?d078=brand-name-set");
  delete process.env.SERVICE_BRAND_NAME;

  const run = async ({ tenantSlug, brand, twilio }) => {
    const w = fakeWorld();
    const reads = [];
    w.deps.getSecret = async (name) => {
      reads.push(name);
      if (name === "sundial/twilio") return { accountSid: "AC1", authToken: "tok", fromNumber: "+16025550000", defaultTenant: "harmon", ...(twilio || {}) };
      if (name === "sundial/brand") return { default: { accentColor: "#111111" }, harmon: { companyName: "Harmon Service (secret)", jobNoun: "Work Order" }, ...(brand ? { [tenantSlug]: brand } : {}) };
      return {};
    };
    const as = (identity) => createNamed({ ...w.deps, resolveIdentity: async () => ({ ...identity, tenantSlug }) });
    const office = { tenantId: TENANT, user: { id: "USR000000000000003", firstName: "Beth", lastName: "Office" }, access: { scope: "tenant", level: "Admin", tenantId: TENANT, userId: "USR000000000000003" } };
    const sched = await call(as(office), "POST", "/service/jobs/SVC000000000000001/calls", { techId: "USR000000000000001", start: "2026-09-15T16:00:00Z", notifyCustomer: true });
    assert.equal(sched.status, 201, JSON.stringify(sched.body));
    const omw = await call(as(JAKE), "POST", "/service/tech/calls/SC0000000000000001/status", { status: "En Route", at: "2026-09-14T14:59:00Z", eventId: "ev-d078" });
    assert.equal(omw.status, 200, JSON.stringify(omw.body));
    return { w, reads, omw, email: w.emails[0] };
  };

  // The primary tenant: the Lambda's own NAME, exactly as before — the secret's companyName is
  // never used for it. Since 2026-12-18 the brand secret IS read on this path, for one thing
  // only: the tenant's word for a service job (jobNoun, lib/job-noun.js) — Harmon's is
  // "Work Order", and only the brand block can say so (D-078 amendment, see DECISIONS).
  const primary = await run({ tenantSlug: "harmon" });
  assert.equal(primary.w.texts[0].msg.body, "Hi Cy, Jake from Harmon Electric is on the way to you now. (Work Order SVC-00003) Reply to this text if anything changes.");
  assert.ok(primary.email.text.includes("(Work Order SVC-00001)"), primary.email.text);
  assert.equal(primary.w.texts[0].msg.from, "+16025550000", "and the shared line is still its line");
  assert.ok(primary.email.subject.startsWith("Your service appointment from Harmon Electric — "), primary.email.subject);
  assert.ok(!primary.w.texts[0].msg.body.includes("Harmon Service (secret)"), "the primary tenant's name never comes from the secret");
  // run() builds two handlers (the office's, then the tech's), each with its own five-minute
  // brand cache: at most one read each, however many times the word is printed.
  assert.ok(primary.reads.filter((r) => r === "sundial/brand").length <= 2, "the brand is read at most once per handler — the loader's cache serves the rest");

  // Another tenant with a name and a number of its own.
  const demo = await run({ tenantSlug: "conops-demo", brand: { companyName: "Constructive Operations" }, twilio: { tenantNumbers: { "conops-demo": "+16025550142" } } });
  assert.equal(demo.w.texts[0].msg.body, "Hi Cy, Jake from Constructive Operations is on the way to you now. (Job SVC-00003) Reply to this text if anything changes.");
  assert.equal(demo.w.texts[0].msg.from, "+16025550142");
  assert.ok(demo.email.subject.startsWith("Your service appointment from Constructive Operations — "), demo.email.subject);
  assert.ok(!(demo.w.texts[0].msg.body + demo.email.subject + demo.email.text).includes("Harmon"));

  // …with no companyName configured: its own slug in the text (the old fallback), no name in the email — never the primary tenant's.
  const bare = await run({ tenantSlug: "conops-demo", twilio: { tenantNumbers: { "conops-demo": "+16025550142" } } });
  assert.equal(bare.w.texts[0].msg.body, "Hi Cy, Jake from conops-demo is on the way to you now. (Job SVC-00003) Reply to this text if anything changes.");
  assert.ok(bare.email.subject.startsWith("Your service appointment — "), bare.email.subject);
  assert.ok(!(bare.w.texts[0].msg.body + bare.email.subject + bare.email.text).includes("Harmon"));

  // …and with no number of its own: the tap still works, the text is simply not sent — never from the shared line.
  const noNumber = await run({ tenantSlug: "conops-demo", brand: { companyName: "Constructive Operations" } });
  assert.equal(noNumber.omw.body.call.status, "En Route");
  assert.equal(noNumber.omw.body.text.sent, false);
  assert.equal(noNumber.omw.body.text.reason, "NOT_CONFIGURED");
  assert.equal(noNumber.w.texts.length, 0, "Twilio is never called");
});

test("job status follows the call (2026-10-22): a day-of In Progress job goes back to Scheduled when its call moves off today — never once a tech clocked in; unschedule from In Progress → Ready to Schedule", async () => {
  const w = fakeWorld();
  const job = w.store.Sundial_Service_Job__c[2]; // SVC-00003: SC1 today 9 am Phoenix, SC2 on the 20th
  job.Status__c = "In Progress"; // as the day-of sweep leaves it
  const h = makeHandler(w);
  const moved = await call(h, "PATCH", "/service/calls/SC0000000000000001", { start: "2026-09-15T16:00:00.000Z", end: "2026-09-15T18:00:00.000Z" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.jobStatusChanged, "Scheduled");
  assert.equal(job.Status__c, "Scheduled");
  assert.equal(w.activity.filter((a) => a.event === "job_updated").at(-1).details.fields.Status__c.to, "Scheduled");

  // Clocked in on the job (a previous call) → a date move never undoes In Progress.
  job.Status__c = "In Progress";
  w.store.Sundial_Service_Call__c[1].Actual_Start__c = "2026-09-13T16:00:00Z";
  const kept = await call(h, "PATCH", "/service/calls/SC0000000000000001", { start: "2026-09-16T16:00:00.000Z", end: "2026-09-16T18:00:00.000Z" });
  assert.equal(kept.body.jobStatusChanged, null);
  assert.equal(job.Status__c, "In Progress");

  // A move that stays on today keeps the job where it is.
  w.store.Sundial_Service_Call__c[1].Actual_Start__c = null;
  const sameDay = await call(h, "PATCH", "/service/calls/SC0000000000000001", { start: "2026-09-14T20:00:00.000Z", end: "2026-09-14T22:00:00.000Z" });
  assert.equal(sameDay.body.jobStatusChanged, null);

  // Unschedule the last open call from In Progress → Ready to Schedule.
  w.store.Sundial_Service_Call__c[1].Status__c = "Cancelled";
  job.Status__c = "In Progress";
  const off = await call(h, "POST", "/service/calls/SC0000000000000001/unschedule", {});
  assert.equal(off.body.jobStatusChanged, "Ready to Schedule");

  // A PATCH that clears the window is still refused (CLAUDE.md: unschedule has its own route).
  const cleared = await call(h, "PATCH", "/service/calls/SC0000000000000002", { start: null, end: null });
  assert.equal(cleared.body.code, "WINDOW_INVALID");
});

test("photo thumbnails (2026-10-22): made at the office's upload (when the Lambda has the memory), listed as thumbUrl; the backfill route makes the rest in rounds; originals untouched; a tech cannot run it", async () => {
  const { makeThumb: _m, thumbKey, THUMB_PREFIX } = await import("../../lib/photo-thumbs.js");
  const jpeg = (await import("jpeg-js")).default;
  const jpg = (w, h) => new Uint8Array(jpeg.encode({ data: new Uint8Array(w * h * 4).fill(90), width: w, height: h }, 90).data);
  const w = fakeWorld();
  const jobId = "SVC000000000000003";
  const bytes = new Map();
  const puts = [];
  w.deps.getObject = async ({ key }) => ({ bytes: bytes.get(key) });
  w.deps.putObject = async ({ key, body, contentType }) => {
    puts.push({ key, contentType });
    w.photos.push({ key, fileName: key.split("/").pop(), publicUrl: `https://s3/${key}`, size: body.length, lastModified: "2026-09-14T15:00:00.000Z" });
  };
  w.deps.thumbInline = true; // stands for AWS_LAMBDA_FUNCTION_MEMORY_SIZE >= 1024
  // Two photos from before thumbnails (one HCP), one PNG.
  for (const [k, b] of [[`SUNDIAL/${jobId}/photos/hcp/old1.jpg`, jpg(1200, 900)], [`SUNDIAL/${jobId}/photos/SC0000000000000001/old2.jpg`, jpg(1000, 800)], [`SUNDIAL/${jobId}/photos/drawing.png`, new Uint8Array([1])]]) {
    bytes.set(k, b);
    w.photos.push({ key: k, fileName: k.split("/").pop(), publicUrl: `https://s3/${k}`, size: b.length, lastModified: "2026-09-13T15:00:00.000Z" });
  }
  const office = makeHandler(w);
  // The office uploads one: the confirm makes its thumb.
  const key = `SUNDIAL/${jobId}/photos/20260914T150000Z-panel.jpg`;
  bytes.set(key, jpg(1600, 1200));
  w.photos.push({ key, fileName: "panel.jpg", publicUrl: `https://s3/${key}`, size: 1, lastModified: "2026-09-14T15:00:00.000Z" });
  let r = await call(office, "POST", `/service/jobs/${jobId}/photos/confirm`, { key, contentType: "image/jpeg", size: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(puts.map((p) => p.key), [thumbKey(jobId, key)]);
  assert.ok(puts.every((p) => p.key.startsWith(THUMB_PREFIX) && p.contentType === "image/jpeg"), "only thumbs written");

  // The list: the new photo has its thumb, the old ones not yet — and the thumbs are not photos of the job.
  r = await call(office, "GET", `/service/jobs/${jobId}/photos`);
  const all = r.body.groups.flatMap((g) => g.photos);
  assert.equal(r.body.total, 4);
  assert.ok(all.find((p) => p.key === key).thumbUrl.includes("/SUNDIAL/_cache/photo-thumbs/"));
  assert.equal(all.find((p) => p.key.endsWith("old1.jpg")).thumbUrl, null);

  // The backfill: the two old JPEGs get thumbs, the PNG is skipped, the new one is already done.
  r = await call(office, "POST", `/service/jobs/${jobId}/photos/thumbs`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.made, 2);
  assert.equal(r.body.already, 1);
  assert.equal(r.body.skipped, 1);
  assert.equal(r.body.remaining, 0);
  r = await call(office, "GET", `/service/jobs/${jobId}/photos`);
  assert.equal(r.body.groups.flatMap((g) => g.photos).filter((p) => p.thumbUrl).length, 3);
  // Again: nothing left to do.
  assert.equal((await call(office, "POST", `/service/jobs/${jobId}/photos/thumbs`, {})).body.made, 0);
  // A tech reads thumbs but cannot run the backfill.
  const tech = makeHandler(w, { user: { id: "USR000000000000001" }, access: { scope: "tech", level: "Technician", tenantId: TENANT, userId: "USR000000000000001" } });
  assert.ok((await call(tech, "GET", `/service/tech/jobs/${jobId}/photos`)).body.groups.flatMap((g) => g.photos).some((p) => p.thumbUrl));
  assert.equal((await call(tech, "POST", `/service/jobs/${jobId}/photos/thumbs`, {})).status, 403);

  // Without the memory (256 MB, no override), an upload makes no thumb inline — the backfill does it later.
  const w2 = fakeWorld();
  w2.deps.getObject = w.deps.getObject;
  const puts2 = [];
  w2.deps.putObject = async (o) => puts2.push(o);
  w2.deps.env = { ...w2.deps.env, AWS_LAMBDA_FUNCTION_MEMORY_SIZE: "256" };
  w2.photos.push({ key, fileName: "panel.jpg", publicUrl: "u", size: 1, lastModified: "2026-09-14T15:00:00.000Z" });
  assert.equal((await call(makeHandler(w2), "POST", `/service/jobs/${jobId}/photos/confirm`, { key, contentType: "image/jpeg", size: 1 })).status, 200);
  assert.equal(puts2.length, 0);
});
