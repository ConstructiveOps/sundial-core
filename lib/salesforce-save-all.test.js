// sfSaveAll (D-099): one all-or-nothing request, a refusal that names codes and never values.
import test from "node:test";
import assert from "node:assert/strict";
import { sfSaveAll } from "./salesforce.js";

const NODES = [
  { ref: "po", method: "POST", sfObject: "Sundial_PO__c", fields: { Notes__c: "n" } },
  { ref: "gone", method: "DELETE", sfObject: "Sundial_PO_Line__c", id: "a1" },
  { ref: "cover", method: "PATCH", sfObject: "Sundial_Service_Line__c", id: "a2", fields: { Covered_By_PO__c: "@{po.id}" } },
];
const getToken = async ({ forceRefresh }) => ({ access_token: forceRefresh ? "new" : "old", instance_url: "https://example.my.salesforce.com" });
function answers(t, ...list) {
  const real = globalThis.fetch;
  const calls = [];
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    const [status, body] = list.shift();
    return { status, ok: status < 300, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
  };
  return calls;
}
const graph = (isSuccessful, compositeResponse) => ({ graphs: [{ graphId: "save", isSuccessful, graphResponse: { compositeResponse } }] });

test("one graph, in order; ids come back by reference", async (t) => {
  const calls = answers(t, [200, graph(true, [{ referenceId: "po", httpStatusCode: 201, body: { id: "NEW" } }, { referenceId: "gone", httpStatusCode: 204, body: null }, { referenceId: "cover", httpStatusCode: 204, body: null }])]);
  assert.deepEqual(await sfSaveAll(NODES, { getToken }), { po: "NEW", gone: null, cover: null });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/services\/data\/v[\d.]+\/composite\/graph$/);
  const [{ compositeRequest: r }] = calls[0].body.graphs;
  assert.deepEqual(r.map((n) => [n.method, n.referenceId, n.url.split("/sobjects/")[1], n.body ?? null]), [
    ["POST", "po", "Sundial_PO__c", { Notes__c: "n" }], ["DELETE", "gone", "Sundial_PO_Line__c/a1", null], ["PATCH", "cover", "Sundial_Service_Line__c/a2", { Covered_By_PO__c: "@{po.id}" }],
  ]);
});

test("a refusal inside a 200 throws, naming the cause and no message text", async (t) => {
  answers(t, [200, graph(false, [{ referenceId: "po", httpStatusCode: 400, body: [{ errorCode: "PROCESSING_HALTED", message: "rolled back" }] }, { referenceId: "cover", httpStatusCode: 400, body: [{ errorCode: "DUPLICATE_VALUE", message: "secret 19.99" }] }])]);
  await assert.rejects(sfSaveAll(NODES, { getToken }), (e) => {
    assert.deepEqual([e.sfStatus, e.sfErrors], [400, [{ ref: "cover", code: "DUPLICATE_VALUE" }]]);
    assert.doesNotMatch(JSON.stringify({ ...e, m: e.message }), /19\.99/);
    return true;
  });
});

test("401 is sent again once with a new token; nothing else is ever repeated", async (t) => {
  const ok = [200, graph(true, [{ referenceId: "po", body: { id: "NEW" } }])];
  const calls = answers(t, [401, "[]"], ok);
  await sfSaveAll(NODES.slice(0, 1), { getToken });
  assert.deepEqual(calls.map((c) => c.auth), ["Bearer old", "Bearer new"]);
  for (const bad of [[500, "<html>"], [400, [{ errorCode: "JSON_PARSER_ERROR", message: "x" }]], [200, "not json"]]) {
    const again = answers(t, bad);
    await assert.rejects(sfSaveAll(NODES, { getToken }), /Salesforce save refused/);
    assert.equal(again.length, 1);
  }
});

test("nothing to save, or too much", async () => {
  assert.deepEqual(await sfSaveAll([]), {});
  await assert.rejects(sfSaveAll(Array(501).fill(NODES[0])), /at most 500/);
});
