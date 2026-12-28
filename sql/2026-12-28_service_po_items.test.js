// sql/2026-12-28_service_po_items.sql on a real Postgres (PGlite), loading the actual file.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const sql = await readFile(new URL("./2026-12-28_service_po_items.sql", import.meta.url), "utf8");
const db = new PGlite();
await db.exec("create role anon; create role authenticated; create role service_role;");

test("applies twice and keeps the rows; empty at first; closed to the browser; its check row says so", async () => {
  const first = await db.exec(sql);
  assert.deepEqual(first.at(-1).rows, [{ rls: true, policies: 0, browser_can_read: false, server_can_write: true, item_rows: 0 }]);
  await db.query("insert into public.sundial_service_po_items (tenant, item_code, label, subaccount) values ('demo', 'DM-A', 'A', '007')");
  assert.equal((await db.exec(sql)).at(-1).rows[0].item_rows, 1);
  assert.deepEqual((await db.query("select subaccount, is_active, sort_order from public.sundial_service_po_items")).rows, [{ subaccount: "007", is_active: true, sort_order: 0 }]);
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select * from public.sundial_service_po_items"), /permission denied/);
  await db.exec("reset role");
});

test("a code or tenant pasted with a stray space or capital is refused, not stored as a near-miss", async () => {
  const add = (tenant, code) => db.query("insert into public.sundial_service_po_items (tenant, item_code, label) values ($1, $2, 'x')", [tenant, code]);
  for (const [t, c] of [["demo", " DM-B"], ["demo", ""], ["Demo", "DM-B"], ["demo ", "DM-B"]]) await assert.rejects(add(t, c), /check constraint/);
  await assert.rejects(add("demo", "DM-A"), /duplicate key/);
  await add("other", "DM-A");
});
