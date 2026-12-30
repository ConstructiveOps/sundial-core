// sql/2026-12-30_service_po_attempts.sql on a real Postgres (PGlite), over the table as it is live.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const read = (f) => readFile(new URL(f, import.meta.url), "utf8");
const [first, change] = await Promise.all([read("./2026-12-28_service_po.sql"), read("./2026-12-30_service_po_attempts.sql")]);
const db = new PGlite();
await db.exec("create role anon; create role authenticated; create role service_role;");
const at = first.indexOf("create table if not exists public.sundial_service_po_attempts");
await db.exec(first.slice(at, first.indexOf("-- 6. sundial_report_catalog")));

const add = (po, outcome = "sending", nbr = null, tenant = "T") =>
  db.query("insert into public.sundial_service_po_attempts (client_sf_id, po_sf_id, vendor_ref, outcome, order_nbr) values ($4, $1, 'PO-1', $2, $3) returning id", [po, outcome, nbr, tenant]).then((r) => r.rows[0].id);

test("applies twice, and its check row says so", async () => {
  const want = { new_columns: 4, one_order: true, one_po: true, old_rule_gone: true, browser_can_read: false, attempts: 0 };
  for (let i = 0; i < 2; i++) assert.deepEqual((await db.exec(change)).at(-1).rows, [want]);
});

test("one PO, one order: sending, unknown, sent and adopted all block another; rejected and not_found do not", async () => {
  for (const outcome of ["sending", "unknown", "sent", "adopted"]) {
    await add(`P-${outcome}`, outcome);
    await assert.rejects(add(`P-${outcome}`), /uq_sundial_service_po_attempts_one_order/, outcome);
  }
  for (const outcome of ["rejected", "not_found"]) {
    await add(`P-${outcome}`, outcome);
    await add(`P-${outcome}`);
  }
});

test("an Acumatica order number settles one attempt per tenant", async () => {
  await add("Q1", "sent", "N1");
  await assert.rejects(add("Q2", "adopted", "N1"), /uq_sundial_service_po_attempts_order_nbr/);
  await add("Q3", "sent", "N1", "OTHER");
});

test("the stamp is taken once, and an attempt that never left can only be taken back unstamped", async () => {
  const id = await add("S1");
  const stamp = () => db.query("update public.sundial_service_po_attempts set put_started_at = now() where id = $1 and outcome = 'sending' and put_started_at is null returning id", [id]);
  assert.deepEqual([(await stamp()).rows.length, (await stamp()).rows.length], [1, 0]);
  assert.equal((await db.query("update public.sundial_service_po_attempts set outcome = 'rejected' where id = $1 and outcome in ('sending') and put_started_at is null returning id", [id])).rows.length, 0);
});
