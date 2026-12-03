// sql/2026-12-03_search_speed.sql on a REAL Postgres (PGlite + its pg_trgm contrib), loading
// the actual file: it runs twice cleanly, skips a column a table lacks, a search filter of the
// shape searchOrExpr builds uses the trigram indexes, and its column list is SEARCH_FIELDS.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { SEARCH_FIELDS } from "../lib/cache-read.js";

const sql = await readFile(new URL("./2026-12-03_search_speed.sql", import.meta.url), "utf8");

// The five global-search objects and their cache tables (sundial-sf-query OBJECT_ALLOWLIST).
const TABLES = {
  customer: "sundial_customer_cache",
  solar: "sundial_solar_cache",
  roofing: "sundial_roofing_cache",
  job: "sundial_service_job_cache",
  estimate: "sundial_estimate_cache",
};
const indexName = (table, col) => `trgm_${table.slice("sundial_".length)}_${col}`;

const db = new PGlite({ extensions: { pg_trgm } });
// Every search column on every table EXCEPT solar.address (a project with no such column — a
// new client's — must be skipped, not fail), plus a non-text search column to skip, plus the
// columns the search query below filters and orders on.
const tableDdl = Object.entries(TABLES).map(([obj, table]) => {
  const cols = SEARCH_FIELDS[obj].cache
    .filter((c) => !(table === "sundial_solar_cache" && c === "address"))
    .map((c) => (table === "sundial_roofing_cache" && c === "first_name" ? `${c} integer` : `${c} text`));
  return `create table public.${table} (sf_id text primary key, client_sf_id text, created_date timestamptz, ${cols.join(", ")});`;
}).join("\n");
await db.exec(`create schema extensions; ${tableDdl}`);

const first = await db.exec(sql);
const second = await db.exec(sql); // idempotent
const check = second.at(-1).rows;

async function trgmIndexes() {
  const { rows } = await db.query(
    `select c.relname as idx, t.relname as tbl
       from pg_index i join pg_class c on c.oid = i.indexrelid join pg_class t on t.oid = i.indrelid
       join pg_am am on am.oid = c.relam
      where am.amname = 'gin' and c.relname like 'trgm\\_%' order by 1`
  );
  return rows;
}

test("the file runs twice cleanly and ends with the check, every table ok", () => {
  assert.ok(first.at(-1).rows.length === 5, "first run ends with the check query");
  assert.equal(check.length, 5);
  for (const row of check) assert.equal(row.ok, true, `${row.cache_table}: ${row.missing}`);
  assert.ok(check.every((r) => r.pg_trgm), "pg_trgm installed");
});

test("one trigram index per existing text search column — nothing more, nothing twice", async () => {
  const have = (await trgmIndexes()).map((r) => r.idx).sort();
  const want = Object.entries(TABLES).flatMap(([obj, table]) =>
    SEARCH_FIELDS[obj].cache
      .filter((c) => !(table === "sundial_solar_cache" && c === "address"))
      .filter((c) => !(table === "sundial_roofing_cache" && c === "first_name"))
      .map((c) => indexName(table, c))
  ).sort();
  assert.deepEqual(have, want);
});

test("a missing column and a non-text column are skipped and reported, not failed", () => {
  const solar = check.find((r) => r.cache_table === "sundial_solar_cache");
  assert.equal(solar.skipped, "address");
  assert.equal(solar.ok, true);
  const roofing = check.find((r) => r.cache_table === "sundial_roofing_cache");
  assert.equal(roofing.skipped, "first_name");
  assert.equal(roofing.expected, SEARCH_FIELDS.roofing.cache.length - 1);
});

test("a two-word search with the phone alternative plans on the trigram indexes", async () => {
  // The shape searchOrExpr builds for "smith main": every word in some column, OR the phone
  // digits. enable_seqscan off: a near-empty table would otherwise always plan a seq scan.
  const cols = SEARCH_FIELDS.customer.cache;
  const group = (w) => `(${cols.map((c) => `${c} ilike '%${w}%'`).join(" or ")})`;
  const where = `client_sf_id = 'T' and ((${group("smith")} and ${group("main")}) or primary_phone ilike '%602%555%0100%')`;
  await db.exec("set enable_seqscan = off");
  try {
    const { rows } = await db.query(`explain (format json) select sf_id from sundial_customer_cache where ${where}`);
    const plan = JSON.stringify(rows[0]["QUERY PLAN"]);
    assert.match(plan, /Bitmap Index Scan/);
    assert.match(plan, /trgm_customer_cache_/);
    assert.doesNotMatch(plan, /Seq Scan/);
  } finally {
    await db.exec("reset enable_seqscan");
  }
});

// Drift guard: the file's column lists (the DO block AND the check query) are SEARCH_FIELDS.
function pairsIn(text) {
  return [...text.matchAll(/\('(sundial_[a-z_]+_cache)', '([a-z_]+)'\)/g)].map((m) => `${m[1]}.${m[2]}`).sort();
}
const expectedPairs = Object.entries(TABLES).flatMap(([obj, t]) => SEARCH_FIELDS[obj].cache.map((c) => `${t}.${c}`)).sort();

test("drift guard: the index list and the check list are SEARCH_FIELDS for the five tables", () => {
  const [, doBlock, rest] = sql.split(/^do \$\$$/m);
  const checkPart = sql.slice(sql.indexOf("with wanted"));
  assert.ok(doBlock && rest && checkPart, "file shape changed — update this test");
  assert.deepEqual(pairsIn(doBlock), expectedPairs, "DO block list != SEARCH_FIELDS");
  assert.deepEqual(pairsIn(checkPart), expectedPairs, "check query list != SEARCH_FIELDS");
});

test("drift guard: the five tables are the global search's legs", async () => {
  const src = await readFile(new URL("../lambdas/sundial-sf-query/index.js", import.meta.url), "utf8");
  const legs = JSON.parse(src.match(/const GLOBAL_SEARCH_OBJECTS = (\[[^\]]*\]);/)[1]);
  assert.deepEqual([...legs].sort(), Object.keys(TABLES).sort());
});
