// sql/2026-11-30_cache_columns.sql on a REAL Postgres (PGlite), loading the actual file.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const sql = await readFile(new URL("./2026-11-30_cache_columns.sql", import.meta.url), "utf8");
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  grant usage on schema public to anon, authenticated, service_role;
  create table public.sundial_customer_cache (sf_id text, zeta text, gone text, "Mixed Case" text, alpha text);
  alter table public.sundial_customer_cache drop column gone;
  alter table public.sundial_customer_cache add column added_last text;
  create view public.sundial_dealer_customer_view as select alpha, sf_id from public.sundial_customer_cache;
  create materialized view public.mv as select zeta from public.sundial_customer_cache;
  create table public.part (k int, v text) partition by range (k);
  create sequence public.some_sequence;
  create schema private;
  create table private.app_config (secret text);
`);
await db.exec(sql);
await db.exec(sql); // idempotent
const map = (await db.query("select public.sundial_cache_columns() as m")).rows[0].m;

test("a table's columns in order, without a dropped one, a later one last", () => {
  assert.deepEqual(map.sundial_customer_cache, ["sf_id", "zeta", "Mixed Case", "alpha", "added_last"]);
});

test("a view, a materialized view and a partitioned table are described too", () => {
  assert.deepEqual(map.sundial_dealer_customer_view, ["alpha", "sf_id"]);
  assert.deepEqual(map.mv, ["zeta"]);
  assert.deepEqual(map.part, ["k", "v"]);
});

test("an unknown name is absent; so are other schemas and sequences", () => {
  assert.deepEqual(Object.keys(map).sort(), ["mv", "part", "sundial_customer_cache", "sundial_dealer_customer_view"]);
  assert.equal(map.no_such_table, undefined);
});

test("only service_role can execute it, and it sees everything without table grants", async () => {
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query("select public.sundial_cache_columns()"), /permission denied/, role);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  assert.deepEqual((await db.query("select public.sundial_cache_columns() as m")).rows[0].m, map);
  await db.exec("reset role");
});
