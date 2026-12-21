// lib/cache-write-through.js — the saved values reach the cache row at once (2026-12-18).
// Run with: npm test

import test from "node:test";
import assert from "node:assert/strict";
import { writeThroughPatch, writeThroughCache, catalogHasColumn, WRITE_THROUGH_OBJECTS, WRITE_THROUGH_EXCLUDED, STAMP_MODIFIED_OBJECTS } from "./cache-write-through.js";
import job from "./report-catalog/job.json" with { type: "json" };

const NOW = new Date("2026-12-18T20:00:00Z");
const ID18 = "a1P7y00000AmyXCEAZ";

test("maps saved Salesforce fields to their catalog columns; is_stale stays true; the save time for job / estimate / servicecall", () => {
  const r = writeThroughPatch("job", { Status__c: "Closed", Archived__c: false, Sundial_Customer__c: ID18 }, { now: NOW });
  assert.deepEqual(r.patch, { status: "Closed", archived: false, sundial_customer_sf_id: ID18, lastmodifieddate: NOW.toISOString(), is_stale: true });
  for (const o of STAMP_MODIFIED_OBJECTS) assert.ok(catalogHasColumn(o, "lastmodifieddate"), o);
  assert.equal(writeThroughPatch("customer", { Service_Stage__c: "New" }, { now: NOW }).patch.lastmodifieddate, undefined);
});

test("blank → null; 15-character ids, unknown fields and bad numbers are skipped (left to the sync)", () => {
  const num = job.fields.find((f) => f.type === "number");
  const r = writeThroughPatch("job", { Priority__c: "", Sundial_Customer__c: "a1P7y00000AmyXC", Bogus__c: 1, [num.sfField]: "abc" }, { now: NOW });
  assert.equal(r.patch.priority, null);
  assert.equal("sundial_customer_sf_id" in r.patch, false);
  assert.equal(r.patch[num.column], undefined);
  assert.deepEqual(r.skipped.sort(), ["Bogus__c", "Sundial_Customer__c", num.sfField].sort());
});

test("the customer's sales Stage__c is never written (the dealer push trigger); Service_Stage__c is", () => {
  assert.deepEqual(WRITE_THROUGH_EXCLUDED.customer, ["Stage__c"]);
  const r = writeThroughPatch("customer", { Stage__c: "Sold", Service_Stage__c: "New" });
  assert.equal(r.patch.stage, undefined);
  assert.equal(r.patch.service_stage, "New");
  assert.ok(r.skipped.includes("Stage__c"));
});

test("covers job, estimate, servicecall and customer only; every column it can write is in the catalog", () => {
  assert.deepEqual([...WRITE_THROUGH_OBJECTS].sort(), ["customer", "estimate", "job", "servicecall"]);
  assert.equal(writeThroughPatch("solar", { Stage__c: "x" }), null);
  for (const o of WRITE_THROUGH_OBJECTS) {
    const r = writeThroughPatch(o, { Name: "X" }, { now: NOW });
    for (const c of r.columns) assert.ok(catalogHasColumn(o, c), `${o}.${c}`);
  }
});

function fakeSupabase(script) {
  const calls = [];
  return {
    calls,
    client: { from: (table) => ({ update: (p) => ({ eq: (a, b) => ({ eq: async (c, d) => { calls.push({ table, p, f: { [a]: b, [c]: d } }); return script(calls.length, p); } }) }) }) },
  };
}
const quiet = { error: () => {} };

test("writeThroughCache: values first; refused → the flag alone; a dead client never throws", async () => {
  let s = fakeSupabase(() => ({ error: null }));
  let r = await writeThroughCache({ getSupabaseClient: async () => s.client, table: "sundial_service_job_cache", objectKey: "job", recordId: ID18, tenantId: "T", fields: { Status__c: "Closed" }, now: NOW, log: quiet });
  assert.equal(r.mode, "values");
  assert.deepEqual(s.calls[0].f, { sf_id: ID18, client_sf_id: "T" });

  s = fakeSupabase((n) => ({ error: n === 1 ? { message: "invalid input syntax" } : null }));
  r = await writeThroughCache({ getSupabaseClient: async () => s.client, table: "t", objectKey: "job", recordId: ID18, tenantId: "T", fields: { Status__c: "Closed" }, log: quiet });
  assert.equal(r.mode, "flag");
  assert.deepEqual(s.calls[1].p, { is_stale: true });

  s = fakeSupabase(() => ({ error: null }));
  r = await writeThroughCache({ getSupabaseClient: async () => s.client, table: "sundial_po_cache", objectKey: "po", recordId: ID18, tenantId: "T", fields: { Status__c: "x" }, log: quiet });
  assert.equal(r.mode, "flag", "an object not covered: the old stale flag");
  assert.deepEqual(s.calls[0].p, { is_stale: true });

  r = await writeThroughCache({ getSupabaseClient: async () => { throw new Error("down"); }, table: "t", objectKey: "job", recordId: ID18, tenantId: "T", fields: {}, log: quiet });
  assert.equal(r.mode, "failed");
  s = { client: { from: () => ({ update: () => ({ eq: () => ({ eq: async () => { throw new Error("boom"); } }) }) }) } };
  r = await writeThroughCache({ getSupabaseClient: async () => s.client, table: "t", objectKey: "job", recordId: ID18, tenantId: "T", fields: { Status__c: "x" }, log: quiet });
  assert.equal(r.mode, "failed");
});
