// sql/2026-12-16_dashboards.sql on a REAL Postgres (PGlite), loading the actual file twice.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const sql = await readFile(new URL("./2026-12-16_dashboards.sql", import.meta.url), "utf8");
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  grant usage on schema public to anon, authenticated, service_role;
  create table public.sundial_reports (id uuid primary key);
  create table public.sundial_service_job_cache (sf_id text primary key, client_sf_id text, tenant_id text);
  create table public.comments (id uuid primary key default gen_random_uuid(), tenant_id text, record_id text,
    record_object text, body text, created_at timestamptz default now(), is_private boolean default false);
`);
await db.exec(sql);
await db.exec(sql); // idempotent

const T = "a1W7y000007AszBEAS";
const OTHER = "a1W7y000008UvsHEAS";
const q = async (s, p) => (await db.query(s, p)).rows;

test("a dashboard, its assignments and widgets; one dashboard per target", async () => {
  const [{ id }] = await q("insert into sundial_dashboards (client_sf_id, name) values ($1, 'Executive overview') returning id", [T]);
  await q("insert into sundial_dashboard_assignments (client_sf_id, dashboard_id, kind, value) values ($1, $2, 'user', 'a1O7y00000sTY0nEAG'), ($1, $2, 'user', 'a1O7y00000sTY2PEAW'), ($1, $2, 'access_level', 'Executive')", [T, id]);
  await assert.rejects(q("insert into sundial_dashboard_assignments (client_sf_id, dashboard_id, kind, value) values ($1, $2, 'access_level', 'Executive')", [T, id]), /unique/);
  await assert.rejects(q("insert into sundial_dashboard_assignments (client_sf_id, dashboard_id, kind, value) values ($1, $2, 'team', 'x')", [T, id]), /check/);
  // A child can never sit in another tenant than its dashboard.
  await assert.rejects(q("insert into sundial_dashboard_assignments (client_sf_id, dashboard_id, kind, value) values ($1, $2, 'access_level', 'Admin')", [OTHER, id]), /foreign key/);
  await q("insert into sundial_dashboard_widgets (client_sf_id, dashboard_id, x, y, w, h, type, title, source, metric_key) values ($1, $2, 0, 0, 3, 2, 'tile', 'Revenue', 'metric', 'service.revenue')", [T, id]);
  await assert.rejects(q("insert into sundial_dashboard_widgets (client_sf_id, dashboard_id, x, y, w, h, type, title, source, metric_key) values ($1, $2, 10, 0, 3, 2, 'tile', 'Too wide', 'metric', 'service.revenue')", [T, id]), /check/);
  await assert.rejects(q("insert into sundial_dashboard_widgets (client_sf_id, dashboard_id, x, y, w, h, type, title, source) values ($1, $2, 0, 0, 3, 2, 'tile', 'Nothing', 'metric')", [T, id]), /check/);
  await assert.rejects(q("insert into sundial_dashboard_widgets (client_sf_id, dashboard_id, x, y, w, h, type, title, source, metric_key) values ($1, $2, 0, 0, 3, 2, 'pie', 'Pie', 'metric', 'service.revenue')", [T, id]), /check/);
  // A widget on a deleted saved report keeps its row (report_id set null).
  const [{ id: rid }] = await q("insert into sundial_reports (id) values (gen_random_uuid()) returning id");
  await q("insert into sundial_dashboard_widgets (client_sf_id, dashboard_id, x, y, w, h, type, title, source, report_id) values ($1, $2, 3, 0, 3, 2, 'table', 'Saved', 'report', $3)", [T, id, rid]);
  await q("delete from sundial_reports where id = $1", [rid]);
  const [w] = await q("select report_id, source from sundial_dashboard_widgets where title = 'Saved'");
  assert.equal(w.report_id, null);
  assert.equal(w.source, "report");
  // Deleting the dashboard takes its children.
  await q("delete from sundial_dashboards where id = $1", [id]);
  assert.equal((await q("select count(*)::int n from sundial_dashboard_widgets"))[0].n, 0);
  assert.equal((await q("select count(*)::int n from sundial_dashboard_assignments"))[0].n, 0);
});

test("marketing spend: the year's grid replaced atomically; shape re-checked", async () => {
  const put = (year, rows) => q("select public.sundial_marketing_spend_put($1, $2, $3::jsonb, 'test') r", [T, year, JSON.stringify(rows)]);
  let [{ r }] = await put(2026, [
    { month: "2026-11-01", leadSource: "Angi", amount: 1200 },
    { month: "2026-12-01", leadSource: "Angi", amount: 900.555, notes: "December" },
  ]);
  assert.deepEqual(r, { upserted: 2, deleted: 0 });
  [{ r }] = await put(2026, [{ month: "2026-12-01", leadSource: "Angi", amount: 950 }]);
  assert.deepEqual(r, { upserted: 1, deleted: 1 });
  const rows = await q("select month::text, lead_source, amount::text, sf_id = id::text as key_ok from sundial_marketing_spend");
  assert.deepEqual(rows, [{ month: "2026-12-01", lead_source: "Angi", amount: "950.00", key_ok: true }]);
  // Unchanged values are not re-written.
  [{ r }] = await put(2026, [{ month: "2026-12-01", leadSource: "Angi", amount: 950 }]);
  assert.deepEqual(r, { upserted: 0, deleted: 0 });
  await assert.rejects(put(2026, [{ month: "2025-12-01", leadSource: "Angi", amount: 1 }]), /not the first of a month in 2026/);
  await assert.rejects(put(2026, [{ month: "2026-12-15", leadSource: "Angi", amount: 1 }]), /not the first of a month/);
  await assert.rejects(put(2026, [{ month: "2026-12-01", leadSource: "Angi", amount: -1 }]), /bad amount/);
  await assert.rejects(put(2026, [{ month: "2026-12-01", leadSource: "", amount: 1 }]), /bad lead source/);
  await assert.rejects(put(2026, [{ month: "2026-12-01", leadSource: "Angi", amount: 1 }, { month: "2026-12-01", leadSource: "Angi", amount: 2 }]), /listed twice/);
  // A failed call changed nothing.
  assert.equal((await q("select amount::text a from sundial_marketing_spend"))[0].a, "950.00");
  // Another tenant's year is untouched by this tenant's grid.
  await q("select public.sundial_marketing_spend_put($1, 2026, '[{\"month\":\"2026-12-01\",\"leadSource\":\"Angi\",\"amount\":5}]'::jsonb, 'x')", [OTHER]);
  await put(2026, []);
  assert.deepEqual(await q("select client_sf_id from sundial_marketing_spend"), [{ client_sf_id: OTHER }]);
});

test("job comment activity: job comments only, the job's tenant, never the text", async () => {
  await q("insert into sundial_service_job_cache values ('JOB1', $1, 'harmon'), ('JOB2', $2, 'conops-demo')", [T, OTHER]);
  await q(`insert into comments (tenant_id, record_id, record_object, body) values
    ($1, 'JOB1', 'job', 'secret'), ($1, 'CUS1', 'customer', 'x'), ($2, 'JOB1', 'job', 'wrong tenant')`, [T, OTHER]);
  const rows = await q("select * from sundial_job_comment_activity");
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["client_sf_id", "created_at", "job_sf_id", "sf_id"]);
  assert.equal(rows[0].client_sf_id, T);
  assert.equal(rows[0].job_sf_id, "JOB1");
});

test("service role only: anon and authenticated hold nothing", async () => {
  const objs = ["sundial_dashboards", "sundial_dashboard_assignments", "sundial_dashboard_widgets", "sundial_marketing_spend", "sundial_job_comment_activity"];
  for (const role of ["anon", "authenticated"]) {
    for (const o of objs) {
      const [{ ok }] = await q(`select has_table_privilege($1, $2, 'select') ok`, [role, `public.${o}`]);
      assert.equal(ok, false, `${role} ${o}`);
    }
    const [{ ok }] = await q(`select has_function_privilege($1, 'public.sundial_marketing_spend_put(text, integer, jsonb, text)', 'execute') ok`, [role]);
    assert.equal(ok, false, role);
  }
  const [{ rls }] = await q("select bool_and(relrowsecurity) rls from pg_class where relname in ('sundial_dashboards','sundial_dashboard_assignments','sundial_dashboard_widgets','sundial_marketing_spend')");
  assert.equal(rls, true);
});
