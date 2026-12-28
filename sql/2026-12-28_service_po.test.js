// sql/2026-12-28_service_po.sql (D-099) on a REAL Postgres (PGlite), loading the actual file:
// idempotent, closed to the browser, the double-send guard, and in step with the package and
// the committed report catalog.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { OBJECTS } from "../salesforce/service-po-2026-12/generate.mjs";
import { sfFieldToColumn } from "../lib/cache-row.js";
import { CATALOG } from "../lib/report-catalog/index.js";

const read = async (f) => (await readFile(new URL(f, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const sql = await read("./2026-12-28_service_po.sql");
const seed = await read("./2026-11-03_report_catalog.sql");
const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role;
  create table public.sundial_po_cache (sf_id text primary key, client_sf_id text, tenant_id text, status text, total_amount numeric, linked_service_ticket_sf_id text);`);
await db.exec(await read("./sundial_service_line_cache.sql"));
await db.exec(seed);
const columns = async (t) => new Set((await db.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [t])).rows.map((r) => r.column_name));

test("applies twice; its own check row says what the file promises", async () => {
  await db.exec(sql);
  const results = await db.exec(sql);
  assert.deepEqual(Object.values(results.at(-1).rows[0]).map(Number), [11, 0, 3, 0]);
  await db.exec("set role authenticated");
  for (const t of ["sundial_po_line_cache", "sundial_acumatica_vendors", "sundial_service_po_attempts"]) await assert.rejects(db.query(`select * from public.${t}`), /permission denied/);
  await db.exec("reset role");
});

test("every field in the Salesforce package has its cache column, so the sync carries it", async () => {
  const table = { Sundial_PO__c: "sundial_po_cache", Sundial_PO_Line__c: "sundial_po_line_cache", Sundial_Service_Line__c: "sundial_service_line_cache" };
  for (const [object, fields] of Object.entries(OBJECTS)) {
    const cols = await columns(table[object]);
    for (const f of fields.filter((x) => !x.existing && !x.notCached)) {
      const col = sfFieldToColumn({ name: f.api, type: f.to ? "reference" : "string" });
      assert.ok(cols.has(col), `${object}.${f.api} -> ${col}`);
    }
  }
});

test("the catalog rows are the committed catalog's: running this file changes nothing the seed says", async () => {
  const rows = async () => (await db.query("select * from public.sundial_report_catalog order by table_name, column_name")).rows;
  const after = await rows();
  await db.exec(seed);
  assert.deepEqual(after, await rows());
  assert.equal(after.length, Object.values(CATALOG).reduce((n, c) => n + c.fields.length, 0));
});

test("one unsettled attempt per PO: a second send is refused until the first is settled", async () => {
  const add = (po, outcome = "sending") => db.query("insert into public.sundial_service_po_attempts (client_sf_id, po_sf_id, vendor_ref, outcome) values ('T', $1, 'PO-00001', $2) returning id", [po, outcome]);
  const id = (await add("A")).rows[0].id;
  await assert.rejects(add("A"), /uq_sundial_service_po_attempts_unsettled/);
  await db.query("update public.sundial_service_po_attempts set outcome = 'unknown' where id = $1", [id]);
  await assert.rejects(add("A"), /uq_sundial_service_po_attempts_unsettled/, "no clear answer still blocks");
  await add("B"); // another PO is not held up
  await db.query("update public.sundial_service_po_attempts set outcome = 'rejected' where id = $1", [id]);
  await add("A"); // a clear refusal may be retried
  await assert.rejects(add("C", "maybe"), /check constraint/);
});
