// sql/2026-12-21_change_requests.sql (D-098) on a REAL Postgres (PGlite), loading the actual
// file: idempotent, closed to the browser, the indexes, and the limits it holds by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const sql = await readFile(new URL("./2026-12-21_change_requests.sql", import.meta.url), "utf8");
const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role;`);
const P = "00000000-0000-4000-8000-000000000001";
const add = async (over = {}) => {
  const row = { client_sf_id: "T1", requester_profile_id: P, text: "hi", path: "/x", ...over };
  const keys = Object.keys(row);
  return (await db.query(`insert into public.sundial_change_requests (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, Object.values(row))).rows[0];
};

test("applies twice; its own check query says closed; the service role can write", async () => {
  await db.exec(sql);
  const results = await db.exec(sql);
  assert.deepEqual(results.at(-1).rows, [
    { table_name: "sundial_change_request_messages", rls: true, policies: 0, anon_can_read: false, authenticated_can_read: false },
    { table_name: "sundial_change_requests", rls: true, policies: 0, anon_can_read: false, authenticated_can_read: false },
  ]);
  const r = (await db.query(`select has_table_privilege('service_role', 'public.sundial_change_requests', 'insert') as a, has_table_privilege('service_role', 'public.sundial_change_request_messages', 'insert') as b`)).rows[0];
  assert.deepEqual(r, { a: true, b: true });
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query(`select * from public.sundial_change_requests`), /permission denied/);
    await db.exec(`reset role`);
  }
});

test("the two indexes asked for exist", async () => {
  const defs = (await db.query(`select indexdef from pg_indexes where tablename = 'sundial_change_requests'`)).rows.map((r) => r.indexdef).join("\n");
  assert.match(defs, /\(client_sf_id, created_at DESC\)/);
  assert.match(defs, /\(requester_profile_id\)/);
});

test("defaults and limits: status new, text 1–4,000, a path with no origin, closed statuses, keys under _requests only", async () => {
  const r = await add();
  assert.equal(r.status, "new");
  assert.deepEqual([r.marks, r.context, r.image_key], [[], {}, null]);
  for (const bad of [{ text: "" }, { text: "x".repeat(4001) }, { path: "https://x/y" }, { status: "lost" }, { marks: "{}" }, { context: "[]" }, { image_key: "SUNDIAL/a1c/x.jpg" }, { image_key: "SUNDIAL/Xrequests/x.jpg" }]) {
    await assert.rejects(add(bad), /check/, JSON.stringify(bad).slice(0, 50));
  }
  await add({ image_key: "SUNDIAL/_requests/T1/r/marked.jpg", clean_image_key: "SUNDIAL/_requests/T1/r/clean.jpg" });
});

test("a message belongs to a request and goes with it", async () => {
  const r = await add();
  const ins = (id) => db.query(`insert into public.sundial_change_request_messages (request_id, author_profile_id, body) values ($1, $2, 'ok')`, [id, P]);
  await ins(r.id);
  await assert.rejects(ins(P), /foreign key/);
  await db.query(`delete from public.sundial_change_requests where id = $1`, [r.id]);
  assert.equal((await db.query(`select count(*)::int as n from public.sundial_change_request_messages`)).rows[0].n, 0);
});
