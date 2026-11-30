// lib/cache-read.js getCacheColumns (2026-11-30): one sundial_cache_columns() read per
// container, the OpenAPI document only when the function does not exist, a failed read
// forgotten. Through the REAL supabase-js client and the real timed fetch; only the
// network is a stand-in.
//
// Run with:  node --experimental-test-module-mocks --test lib/cache-read.test.js

import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { createTimedFetch, isUpstreamTimeout, newRequestStore, runWithRequest, inflightSnapshot } from "./upstream.js";

const URL_ = "https://x.supabase.co";
const net = { calls: [], rpc: null, openapi: null };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = async (url, init = {}) => {
  const path = new URL(String(url)).pathname;
  net.calls.push(`${init.method || "GET"} ${path}`);
  return path === "/rest/v1/rpc/sundial_cache_columns" ? net.rpc(init) : net.openapi(init);
};
mock.module("./supabase.js", {
  namedExports: {
    getSupabaseConfig: async () => ({ url: URL_, serviceRoleKey: "svc" }),
    getSupabaseClient: async () => createClient(URL_, "svc", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: createTimedFetch(50) },
    }),
  },
});

const RPC = "POST /rest/v1/rpc/sundial_cache_columns";
const OPENAPI = "GET /rest/v1/";
const MAP = { sundial_job_cache: ["sf_id", "name"], sundial_dealer_customer_view: ["journey_solar_sf_id", "sf_id"] };
const SPEC = { definitions: { sundial_job_cache: { properties: { sf_id: {}, name: {} } } } };
const MISSING = { code: "PGRST202", message: "Could not find the function public.sundial_cache_columns without parameters in the schema cache", details: null, hint: null };

let n = 0;
/** A cold container: cache-read.js with empty module state. */
async function coldContainer() {
  net.calls = [];
  net.rpc = async () => json(200, MAP);
  net.openapi = async () => { throw new Error("the OpenAPI document must not be read"); };
  return (await import(`./cache-read.js?container=${++n}`)).getCacheColumns;
}
async function captureWarnings(fn) {
  const real = console.warn;
  const warns = [];
  console.warn = (...a) => warns.push(a.join(" "));
  try { await fn(); } finally { console.warn = real; }
  return warns;
}

test("from the function: a Set in order, a view too, ONE read per container", async () => {
  const get = await coldContainer();
  const [job, view] = await Promise.all([get("sundial_job_cache"), get("sundial_dealer_customer_view")]);
  assert.ok(job instanceof Set);
  assert.deepEqual([...job], ["sf_id", "name"]);
  assert.deepEqual([...view], ["journey_solar_sf_id", "sf_id"]);
  await get("sundial_job_cache");
  assert.deepEqual(net.calls, [RPC]);
});

test("an unknown table is an empty Set (a prototype name too)", async () => {
  const get = await coldContainer();
  assert.deepEqual([...(await get("nope"))], []);
  assert.deepEqual([...(await get("constructor"))], []);
});

test("the function does not exist: the OpenAPI document, ONE warning, the same contract", async () => {
  const get = await coldContainer();
  net.rpc = async () => json(404, MISSING);
  net.openapi = async () => json(200, SPEC);
  const warns = await captureWarnings(async () => {
    assert.deepEqual([...(await get("sundial_job_cache"))], ["sf_id", "name"]);
    assert.deepEqual([...(await get("nope"))], []);
  });
  assert.equal(warns.length, 1);
  assert.match(warns[0], /sundial_cache_columns\(\) not found.*2026-11-30_cache_columns\.sql/);
  assert.deepEqual(net.calls, [RPC, OPENAPI]);
});

test("a permission or database error does NOT fall back, and is not remembered", async () => {
  for (const [status, code, message] of [[403, "42501", "permission denied for function sundial_cache_columns"], [500, "57014", "canceling statement due to statement timeout"]]) {
    const get = await coldContainer();
    net.rpc = async () => json(status, { code, message, details: null, hint: null });
    await assert.rejects(get("sundial_job_cache"), new RegExp(message));
    net.rpc = async () => json(200, MAP);
    assert.deepEqual([...(await get("sundial_job_cache"))], ["sf_id", "name"]);
    assert.deepEqual(net.calls, [RPC, RPC]);
  }
});

test("an empty answer is an error, never remembered as \"no columns\"", async () => {
  for (const body of [{}, null, []]) {
    const get = await coldContainer();
    net.rpc = async () => json(200, body);
    await assert.rejects(get("sundial_job_cache"), /returned no tables/);
    net.rpc = async () => json(200, MAP);
    assert.equal((await get("sundial_job_cache")).size, 2);
  }
});

test("a timed-out read: the label, one attempt, no fallback, a recognised timeout, not remembered", async () => {
  const get = await coldContainer();
  let inflight = null;
  const store = newRequestStore();
  net.rpc = (init) => new Promise((_, reject) => {
    inflight = inflightSnapshot(store).map((c) => c.call);
    const keepAlive = setTimeout(() => {}, 5000);
    init.signal.addEventListener("abort", () => { clearTimeout(keepAlive); reject(init.signal.reason); });
  });
  await runWithRequest(store, async () => {
    await assert.rejects(get("sundial_job_cache"), (e) => isUpstreamTimeout(e));
  });
  assert.deepEqual(inflight, ["Supabase POST rpc sundial_cache_columns"]);
  assert.deepEqual(store.timedOut, ["Supabase POST rpc sundial_cache_columns"]);
  assert.deepEqual(net.calls, [RPC]);
  net.rpc = async () => json(200, MAP);
  assert.equal((await get("sundial_job_cache")).size, 2);
});
