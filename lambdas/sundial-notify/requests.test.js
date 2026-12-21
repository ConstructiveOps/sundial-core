// node --test lambdas/sundial-notify/requests.test.js — "Request a change" (D-098) through the
// REAL router (index.js createHandler) with fakes for identity, Supabase, S3, SES.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "./index.js";
import { matchRequestRoute, pictureInput, requestEmail } from "./requests.js";
import { fakeSupabase } from "../../lib/notify.test-fakes.js";

const T = "a1W7y000007AszBEAS";
const T2 = "a1W7y00000OTHERTEN";
const PORTAL = "https://sundial.harmonelectric.net";
const person = (n, first, over = {}) => ({
  tenantId: T, tenantSlug: "harmon", authUserId: `uuid-${n}`, authEmail: `${n}@harmon.example`,
  user: { id: `a0U-${n}`, firstName: first, lastName: "Test", superAdmin: false, accessLevel: "Admin", email: `${n}@harmon.example` },
  access: { level: "Admin", scope: "tenant", userId: `a0U-${n}`, tenantId: T },
  ...over,
});
const as = (p, user, access) => ({ ...p, user: { ...p.user, ...user }, access: { ...p.access, ...access } });
const BETH = as(person("beth", "Beth"), { superAdmin: true });
const PAIGE = as(person("paige", "Paige"), { superAdmin: true, accessLevel: "Manager" }, { level: "Manager" });
const OTHER = { ...as(person("omar", "Omar"), { superAdmin: true }), tenantId: T2, tenantSlug: "conops-demo" };
const TIM = person("tim", "Tim", { authEmail: "tim@constructiveoperations.com" }); // a reviewer, not a Super Admin
const REFUSED = {
  "Admin, not a Super Admin": person("adam", "Adam"),
  "Executive, not a Super Admin": as(person("eve", "Eve"), { accessLevel: "Executive" }, { level: "Executive" }),
  Technician: as(person("larry", "Larry"), { accessLevel: "Technician" }, { level: "Technician", scope: "tech" }),
  "Sales Rep": as(person("rita", "Rita"), { accessLevel: "Sales Rep" }, { level: "Sales Rep", scope: "own" }),
  "Sales Dealer": as(person("dan", "Dan"), { accessLevel: "Sales Dealer" }, { level: "Sales Dealer", scope: "dealer" }),
  "the reviewer's address only in the Salesforce field": as(person("fake", "Fake"), { email: "tim@constructiveoperations.com" }),
  'superAdmin "true" (a string)': as(person("str", "Str"), { superAdmin: "true" }),
};
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);
const dataUrl = (b, t = "jpeg") => `data:image/${t};base64,${b.toString("base64")}`;
const BODY = { text: "Move this button", image: dataUrl(JPEG), cleanImage: dataUrl(PNG, "png"), marks: [{ tool: "box", color: "#f00", points: [[0, 0], [1, 1]] }], context: { path: "/service/jobs/J1", route: "/service/jobs/:id", recordType: "job", recordId: "J1" } };

function world({ env, prefs = [], putFails, emailFails, insertFails } = {}) {
  const profile = (p) => ({ id: p.authUserId, tenant_id: p.tenantId, sundial_user_id: p.user.id, email: p.authEmail, access_scope: "tenant" });
  const store = { profiles: [profile(BETH), profile(PAIGE), profile(OTHER), { ...profile(TIM), email: "Tim@ConstructiveOperations.com" }], user_preferences: prefs, sundial_notifications: [], sundial_push_subscriptions: [], sundial_change_requests: [], sundial_change_request_messages: [] };
  const puts = [], emails = [];
  let who = null, tick = 0;
  const handler = createHandler({
    resolveIdentity: async () => { if (!who) throw Object.assign(new Error("no"), { code: "AUTH_NO_TOKEN" }); return who; },
    getSupabaseClient: async () => fakeSupabase(store, { failInsert: insertFails }),
    sfQuery: async (soql) => (soql.includes(T2) ? [{ Name: "conops-demo" }] : [{ Name: "harmon" }]),
    getSecret: async (n) => (n === "sundial/brand" ? { "conops-demo": { portalUrl: "https://sundial.constructiveoperations.com" } } : {}),
    broadcast: async () => ({ ok: true }),
    sendPush: async () => ({ ok: true }),
    now: () => new Date(Date.UTC(2026, 11, 21, 12, 0, tick++)),
    env: { CHANGE_REQUEST_REVIEWERS: "tim@constructiveoperations.com", ...env },
    sendEmail: async (m) => { if (emailFails) throw new Error("SES down"); emails.push(m); return { ok: true }; },
    putPicture: async (p) => { if (putFails) throw new Error("denied"); puts.push(p); },
    signPicture: async (key) => `signed:${key}`,
  });
  const call = async (p, method, path, body, query) => {
    who = p;
    const r = await handler({ httpMethod: method, path, headers: { authorization: "Bearer t" }, queryStringParameters: query ?? null, body: body === undefined ? null : JSON.stringify(body) });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  };
  const create = async (p = BETH, body = BODY) => (await call(p, "POST", "/requests", body)).body.request;
  const reset = () => { emails.length = 0; store.sundial_notifications.length = 0; };
  return { store, puts, emails, call, create, reset, bells: () => store.sundial_notifications };
}

test("routes: with or without the stage in the path; nothing else matches", () => {
  assert.deepEqual(matchRequestRoute("POST", "/prod/requests"), { name: "create", id: null });
  assert.deepEqual(matchRequestRoute("GET", "/requests/"), { name: "list", id: null });
  assert.deepEqual(matchRequestRoute("PATCH", "/requests/x"), { name: "setStatus", id: "x" });
  assert.deepEqual(matchRequestRoute("POST", "/requests/x/messages"), { name: "addMessage", id: "x" });
  for (const [m, p] of [["DELETE", "/requests/x"], ["GET", "/requests/x/messages"], ["GET", "/notify/config"], ["GET", "/requestsx"]]) assert.equal(matchRequestRoute(m, p), null, p);
});

test("the pictures are KMS-encrypted (the bucket is public) and never at a record's folder", () => {
  assert.deepEqual(pictureInput({ key: "k", bytes: JPEG, contentType: "image/jpeg" }), { Bucket: "sfsolproj", Key: "k", Body: JPEG, ContentType: "image/jpeg", ServerSideEncryption: "aws:kms" });
});

test("POST /requests: a Super Admin's request is stored under THEIR identity with both pictures", async () => {
  const w = world();
  const r = await w.call(BETH, "POST", "/requests", { ...BODY, client_sf_id: T2, requesterId: "x", status: "done" });
  assert.equal(r.status, 201);
  const [row] = w.store.sundial_change_requests;
  assert.deepEqual([row.client_sf_id, row.requester_profile_id, row.requester_name, row.requester_level, row.status, row.path, row.record_type, row.record_id], [T, "uuid-beth", "Beth Test", "Admin", "new", "/service/jobs/J1", "job", "J1"]);
  const folder = `SUNDIAL/_requests/${T}/${row.id}`;
  assert.deepEqual(w.puts.map((p) => [p.key, p.contentType]), [[`${folder}/marked.jpg`, "image/jpeg"], [`${folder}/clean.jpg`, "image/png"]]);
  assert.deepEqual(w.puts[0].bytes, JPEG);
  assert.equal(r.body.request.imageUrl, `signed:${folder}/marked.jpg`);
  assert.equal(r.body.request.cleanImageUrl, `signed:${folder}/clean.jpg`);
  assert.deepEqual(r.body.request.marks, BODY.marks);
});

test("a Super Admin who is a Manager may send too: the level does not matter; no picture is fine", async () => {
  const w = world();
  const r = await w.call(PAIGE, "POST", "/requests", { text: "x", context: { path: "/" } });
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.request.imageUrl, r.body.request.hasImage, w.puts.length], [null, false, 0]);
});

test("nobody else: every route is 403 NOT_SUPER_ADMIN and nothing is written, read or sent", async () => {
  const w = world();
  const { id } = await w.create();
  w.reset();
  for (const [label, p] of Object.entries(REFUSED)) {
    for (const [m, path, body] of [["POST", "/requests", BODY], ["GET", "/requests"], ["GET", `/requests/${id}`], ["POST", `/requests/${id}/messages`, { body: "x" }], ["PATCH", `/requests/${id}`, { status: "done" }]]) {
      const r = await w.call(p, m, path, body);
      assert.deepEqual([r.status, r.body.code], [403, "NOT_SUPER_ADMIN"], `${label}: ${m} ${path}`);
    }
  }
  assert.equal(w.store.sundial_change_requests.length, 1);
  assert.equal(w.store.sundial_change_request_messages.length, 0);
  assert.deepEqual([w.emails.length, w.bells().length], [0, 0]);
  assert.equal((await w.call(null, "GET", "/requests")).status, 401);
  assert.equal((await w.call({ ...BETH, tenantId: null }, "GET", "/requests")).body.code, "NO_TENANT");
});

test("a reviewer who is not a Super Admin reads and sets statuses but cannot send", async () => {
  const w = world();
  assert.deepEqual((await w.call(TIM, "POST", "/requests", BODY)).body.code, "NOT_SUPER_ADMIN");
  const { id } = await w.create();
  assert.equal((await w.call(TIM, "GET", `/requests/${id}`)).status, 200);
});

test("only a reviewer may PATCH: a Super Admin, the requester included, gets NOT_REVIEWER", async () => {
  const w = world();
  const { id } = await w.create();
  for (const p of [BETH, PAIGE]) assert.deepEqual([(await w.call(p, "PATCH", `/requests/${id}`, { status: "done" })).status, (await w.call(p, "PATCH", `/requests/${id}`, { status: "done" })).body.code], [403, "NOT_REVIEWER"]);
  assert.equal(w.store.sundial_change_requests[0].status, "new");
});

test("a Super Admin sees their tenant's requests (each other's too), never another tenant's; a reviewer sees all", async () => {
  const w = world();
  const mine = await w.create(BETH);
  const theirs = await w.create(OTHER);
  const ids = async (p, q) => (await w.call(p, "GET", "/requests", undefined, q)).body.requests.map((r) => r.id);
  assert.deepEqual(await ids(BETH), [mine.id]);
  assert.deepEqual(await ids(PAIGE), [mine.id]);
  assert.deepEqual(await ids(OTHER), [theirs.id]);
  assert.deepEqual(await ids(TIM), [theirs.id, mine.id], "newest first");
  for (const [m, path, body] of [["GET", `/requests/${theirs.id}`], ["POST", `/requests/${theirs.id}/messages`, { body: "x" }], ["GET", `/requests/${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}`], ["GET", "/requests/not-an-id"]]) {
    const r = await w.call(BETH, m, path, body);
    assert.deepEqual([r.status, r.body.code], [404, "REQUEST_NOT_FOUND"], path);
  }
  assert.equal((await w.call(TIM, "GET", `/requests/${theirs.id}`)).status, 200);
  assert.equal(w.store.sundial_change_request_messages.length, 0);
});

test("GET /requests: a status filter, pages by nextBefore, and no picture links or context in the list", async () => {
  const w = world();
  for (let i = 0; i < 3; i++) await w.create(BETH, { ...BODY, text: `r${i}` });
  w.store.sundial_change_requests[0].status = "done";
  const list = async (q) => (await w.call(BETH, "GET", "/requests", undefined, q)).body;
  assert.deepEqual((await list({ status: "done" })).requests.map((r) => r.text), ["r0"]);
  const p1 = await list({ limit: "2" });
  assert.deepEqual(p1.requests.map((r) => r.text), ["r2", "r1"]);
  const p2 = await list({ limit: "2", before: p1.nextBefore });
  assert.deepEqual([p2.requests.map((r) => r.text), p2.nextBefore], [["r0"], null]);
  assert.deepEqual(Object.keys(p1.requests[0]), ["id", "clientId", "requesterId", "requesterName", "requesterLevel", "text", "status", "path", "route", "recordType", "recordId", "hasImage", "createdAt", "updatedAt"]);
  assert.equal((await list({ status: "lost" })).code, "STATUS_INVALID");
  assert.equal((await list({ before: "yesterdayish" })).code, "BEFORE_INVALID");
});

test("a new request: each reviewer gets an email with two links and no picture, and a bell", async () => {
  const w = world({ env: { CHANGE_REQUEST_REVIEWERS: "tim@constructiveoperations.com, nologin@constructiveoperations.com" } });
  const { id } = await w.create(BETH, { ...BODY, text: "Line one\n<b>two</b>" });
  assert.deepEqual(w.emails.map((m) => m.to), ["tim@constructiveoperations.com", "nologin@constructiveoperations.com"]);
  const [m] = w.emails;
  assert.equal(m.subject, "Change request from Beth Test: Line one <b>two</b>");
  for (const part of ["Beth Test (harmon)", `${PORTAL}/requests/${id}`, `${PORTAL}/service/jobs/J1`]) assert.ok(m.text.includes(part), part);
  assert.ok(m.html.includes("&lt;b&gt;two&lt;/b&gt;") && !m.html.includes("<b>"), "the words are escaped");
  assert.ok(!/<img|signed:|_requests/.test(m.html + m.text) && !m.attachments, "never the picture");
  assert.deepEqual(w.bells().map((b) => [b.profile_id, b.category, b.kind, b.url]), [["uuid-tim", "requests", "new_request", `/requests/${id}`]]);
});

test("a reviewer's reply and a status change ring and email the requester only", async () => {
  const w = world();
  const { id } = await w.create();
  w.reset();
  const r = await w.call(TIM, "POST", `/requests/${id}/messages`, { body: "Which blue?", image: dataUrl(JPEG) });
  assert.equal(r.status, 201);
  assert.equal(r.body.message.imageUrl, `signed:SUNDIAL/_requests/${T}/${id}/msg-${r.body.message.id}.jpg`);
  assert.equal((await w.call(TIM, "PATCH", `/requests/${id}`, { status: "question" })).body.request.status, "question");
  assert.deepEqual(w.emails.map((m) => m.to), ["beth@harmon.example", "beth@harmon.example"]);
  assert.deepEqual(w.bells().map((b) => [b.profile_id, b.kind, b.title]), [["uuid-beth", "request_message", "Tim Test replied on your change request"], ["uuid-beth", "request_status", "Your change request: Question for you"]]);
  const again = await w.call(TIM, "PATCH", `/requests/${id}`, { status: "question" });
  assert.deepEqual([again.status, again.body.changed, w.emails.length], [200, false, 2], "the same status tells nobody");
  assert.equal((await w.call(TIM, "PATCH", `/requests/${id}`, { status: "approved" })).body.code, "STATUS_INVALID");
  const read = (await w.call(BETH, "GET", `/requests/${id}`)).body.request;
  assert.deepEqual([read.messages.map((m) => [m.authorName, m.body]), read.status], [[["Tim Test", "Which blue?"]], "question"]);
  assert.ok(read.updatedAt > read.createdAt);
});

test("a Super Admin's reply tells the reviewers, not the requester", async () => {
  const w = world();
  const { id } = await w.create();
  for (const p of [BETH, PAIGE]) {
    w.reset();
    assert.equal((await w.call(p, "POST", `/requests/${id}/messages`, { body: "Navy" })).status, 201);
    assert.deepEqual([w.emails.map((m) => m.to), w.bells().map((b) => b.profile_id)], [["tim@constructiveoperations.com"], ["uuid-tim"]]);
  }
});

test("a reviewer on their own request is not told about their own reply or status", async () => {
  const w = world();
  const TIM_SA = as(TIM, { superAdmin: true });
  const { id } = await w.create(TIM_SA);
  assert.equal(w.emails.length, 1, "a new request goes to every reviewer, even the sender");
  w.reset();
  await w.call(TIM_SA, "POST", `/requests/${id}/messages`, { body: "note" });
  await w.call(TIM_SA, "PATCH", `/requests/${id}`, { status: "done" });
  assert.deepEqual([w.emails.length, w.bells().length], [0, 0]);
});

test("another tenant's request is linked to THAT tenant's portal, for the reviewer and the requester", async () => {
  const w = world();
  const { id } = await w.create(OTHER);
  const base = "https://sundial.constructiveoperations.com";
  assert.ok(w.emails[0].text.includes(`${base}/requests/${id}`) && !w.emails[0].text.includes(PORTAL));
  assert.equal(w.bells()[0].url, `${base}/requests/${id}`, "the reviewer belongs to harmon, so the bell is absolute");
  w.reset();
  await w.call(TIM, "PATCH", `/requests/${id}`, { status: "done" });
  assert.equal(w.emails[0].to, "omar@harmon.example");
  assert.ok(w.emails[0].text.includes(`${base}/requests/${id}`));
  assert.equal(w.bells()[0].url, `/requests/${id}`);
});

test("the requests switch silences the bell, not the email", async () => {
  const w = world({ prefs: [{ user_id: "uuid-tim", notify_prefs: { requests: false } }] });
  await w.create();
  assert.deepEqual([w.emails.length, w.bells().length], [1, 0]);
});

test("a failed email never fails the request; no reviewers configured is still a saved request", async () => {
  for (const w of [world({ emailFails: true }), world({ env: { CHANGE_REQUEST_REVIEWERS: "" } })]) {
    assert.equal((await w.call(BETH, "POST", "/requests", BODY)).status, 201);
    assert.equal(w.store.sundial_change_requests.length, 1);
  }
});

test("a picture that cannot be saved: 502, nothing recorded, nobody told; a refused insert is a 500", async () => {
  const w = world({ putFails: true });
  const r = await w.call(BETH, "POST", "/requests", BODY);
  assert.deepEqual([r.status, r.body.code, w.store.sundial_change_requests.length, w.emails.length], [502, "PICTURE_SAVE_FAILED", 0, 0]);
  const x = world({ insertFails: true });
  assert.equal((await x.call(BETH, "POST", "/requests", BODY)).status, 500);
  assert.equal(x.emails.length, 0);
});

test("refusals are 400 with a code, before anything is stored", async () => {
  const w = world();
  const code = async (over) => { const r = await w.call(BETH, "POST", "/requests", { ...BODY, ...over }); return [r.status, r.body.code]; };
  assert.deepEqual(await code({ text: " " }), [400, "TEXT_REQUIRED"]);
  assert.deepEqual(await code({ marks: Array(51).fill(BODY.marks[0]) }), [400, "TOO_MANY_MARKS"]);
  assert.deepEqual(await code({ context: { path: "https://x.example/" } }), [400, "PATH_INVALID"]);
  assert.deepEqual(await code({ image: dataUrl(Buffer.from("GIF89a")) }), [400, "PICTURE_INVALID"]);
  assert.deepEqual(await code({ cleanImage: dataUrl(Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024)])) }), [400, "PICTURE_TOO_LARGE"]);
  assert.deepEqual([w.puts.length, w.store.sundial_change_requests.length], [0, 0]);
  const { id } = await w.create();
  assert.equal((await w.call(BETH, "POST", `/requests/${id}/messages`, { body: "" })).body.code, "TEXT_REQUIRED");
  assert.equal((await w.call(BETH, "POST", `/requests/${id}/messages`, { body: "x", image: "nope" })).body.code, "PICTURE_INVALID");
});

test("an email with no portal address has no dead links", () => {
  assert.equal(requestEmail({ heading: "H", words: "w", links: [{ label: "Open", url: null }] }).text, "H\n\nw\n");
});
