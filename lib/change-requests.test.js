// node --test lib/change-requests.test.js — the rules of "Request a change" (D-098).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PICTURE_BYTES, changeRequestRights, decodePicture, isPortalPath, normalizeRequest, normalizeText, reviewerEmails } from "./change-requests.js";

const ENV = { CHANGE_REQUEST_REVIEWERS: "Tim@ConstructiveOperations.com, brad@constructiveoperations.com" };
const who = (superAdmin, authEmail, accessLevel) => ({ user: { superAdmin, accessLevel, email: "tim@constructiveoperations.com" }, authEmail });
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const url = (bytes, type = "jpeg") => `data:image/${type};base64,${bytes.toString("base64")}`;
const good = (over = {}) => ({ text: "Make it blue", marks: [], context: { path: "/service/jobs/J1" }, ...over });
const code = (body) => normalizeRequest(body).code ?? "ok";

test("rights: the flag must be literally true; the level never matters; reviewers by the token's email only; no env = nobody", () => {
  assert.deepEqual(changeRequestRights(who(true, "beth@h.net", "Manager"), ENV), { canCreate: true, canReview: false, canRead: true });
  for (const flag of [false, null, undefined, "true", 1]) assert.equal(changeRequestRights(who(flag, "beth@h.net", "Executive"), ENV).canRead, false);
  assert.deepEqual(changeRequestRights(who(false, "TIM@constructiveoperations.com"), ENV), { canCreate: false, canReview: true, canRead: true });
  assert.equal(changeRequestRights(who(false, null), ENV).canReview, false, "user.email (Salesforce) is not looked at");
  assert.equal(changeRequestRights(who(false, "tim@constructiveoperations.com"), {}).canReview, false);
  assert.equal(changeRequestRights(who(false, ""), { CHANGE_REQUEST_REVIEWERS: " , " }).canReview, false);
  assert.deepEqual(changeRequestRights(null, ENV), { canCreate: false, canReview: false, canRead: false });
  assert.deepEqual(reviewerEmails({ CHANGE_REQUEST_REVIEWERS: "a@b.c; A@B.C  d@e.f junk" }), ["a@b.c", "d@e.f"]);
});

test("text: required, 1 to 4,000", () => {
  for (const t of [undefined, null, "", "   ", 5]) assert.equal(normalizeText(t).code, "TEXT_REQUIRED");
  assert.equal(normalizeText("x".repeat(4000)).ok, true);
  assert.equal(normalizeText("x".repeat(4001)).code, "TEXT_TOO_LONG");
});

test("path: one leading slash, never an origin or something a browser reads as one", () => {
  for (const p of ["/", "/service/jobs/J1?tab=files"]) assert.equal(isPortalPath(p), true, p);
  for (const p of ["https://x.y/z", "service", "", "//evil.example/x", "/\\evil.example", "/a\nb", null, "/" + "a".repeat(2000)]) assert.equal(isPortalPath(p), false, String(p));
  assert.equal(code(good({ context: { path: "https://sundial.harmonelectric.net/customers" } })), "PATH_INVALID");
});

test("marks: at most 50, known tools, bounded in size; context: an object, at most 20 KB", () => {
  const mark = { tool: "box", color: "#f00", points: [[0.1, 0.2], [0.3, 0.4]], fields: ["Bill_To_Type__c"] };
  assert.deepEqual(normalizeRequest(good({ marks: [mark] })).value.marks, [mark]);
  assert.equal(code(good({ marks: Array(50).fill(mark) })), "ok");
  assert.equal(code(good({ marks: Array(51).fill(mark) })), "TOO_MANY_MARKS");
  assert.equal(code(good({ marks: undefined })), "ok");
  for (const m of ["x", [null], [{ tool: "erase", points: [] }], [{ tool: "draw" }]]) assert.equal(code(good({ marks: m })), "MARKS_INVALID");
  assert.equal(code(good({ marks: [{ tool: "draw", points: Array(40000).fill([0.12345, 0.12345]) }] })), "MARKS_TOO_LARGE");
  for (const c of [undefined, null, [], "x"]) assert.equal(code(good({ context: c })), "CONTEXT_INVALID");
  assert.equal(code(good({ context: { path: "/", consoleErrors: ["é".repeat(10240)] } })), "CONTEXT_TOO_LARGE", "bytes, not characters");
});

test("what is stored: the contract's columns; NUL characters (Postgres refuses them) are dropped everywhere", () => {
  const v = normalizeRequest(good({ text: " a\u0000b ", context: { path: "/x", route: "/x", recordType: "job", recordId: "J1", consoleErrors: ["e\u0000"] } })).value;
  assert.deepEqual(v, { text: "ab", path: "/x", route: "/x", record_type: "job", record_id: "J1", marks: [], context: { path: "/x", route: "/x", recordType: "job", recordId: "J1", consoleErrors: ["e"] } });
});

test("pictures: optional; JPEG or PNG by their BYTES; 4 MB of picture", () => {
  for (const none of [undefined, null, ""]) assert.deepEqual(decodePicture(none), { ok: true, picture: null });
  assert.equal(decodePicture(url(JPEG)).picture.contentType, "image/jpeg");
  assert.equal(decodePicture(url(PNG, "jpeg")).picture.contentType, "image/png", "the label is not trusted");
  for (const bad of [url(Buffer.from("<svg/>")), url(JPEG, "svg+xml"), url(JPEG, "gif"), "https://x/y.jpg", 5, {}, "data:image/jpeg;base64,"]) assert.equal(decodePicture(bad).code, "PICTURE_INVALID", String(bad).slice(0, 40));
  const big = Buffer.alloc(MAX_PICTURE_BYTES + 1);
  JPEG.copy(big);
  assert.equal(decodePicture(url(big)).code, "PICTURE_TOO_LARGE");
  assert.equal(decodePicture(url(big.subarray(0, MAX_PICTURE_BYTES))).ok, true);
});
