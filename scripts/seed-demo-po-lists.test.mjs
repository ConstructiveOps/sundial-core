// The demo's invented vendors and PO items, against a fake (nothing real is touched).
import test from "node:test";
import assert from "node:assert/strict";
import { runSeedDemoPoLists, demoRows, ITEM_TABLE } from "./seed-demo-po-lists.mjs";
import { VENDOR_TABLE } from "../lib/acumatica-vendors.js";

function world(env = {}) {
  const w = { out: [], writes: [], opened: 0 };
  w.io = { env, log: (l) => void w.out.push(l), now: () => new Date("2026-12-28T00:00:00Z"), getSupabase: async () => (w.opened++, { from: (table) => ({ upsert: async (rows, o) => (w.writes.push({ table, rows, ...o }), { error: null }) }) }) };
  return w;
}

test("dry run writes nothing; --apply upserts both lists under the demo slug, every id DM-", async () => {
  const dry = world();
  assert.equal(await runSeedDemoPoLists(["--tenant", "conops-demo"], dry.io), 0);
  assert.equal(dry.opened, 0);
  const w = world();
  assert.equal(await runSeedDemoPoLists(["--apply", "--tenant", "conops-demo"], w.io), 0);
  assert.deepEqual(w.writes.map((x) => [x.table, x.onConflict, x.rows.length]), [[VENDOR_TABLE, "tenant,vendor_id", 10], [ITEM_TABLE, "tenant,item_code", 4]]);
  for (const x of w.writes) for (const r of x.rows) assert.ok(r.tenant === "conops-demo" && (r.vendor_id ?? r.item_code).startsWith("DM-"));
  const { vendors, items } = demoRows("conops-demo", "t");
  assert.equal(vendors.filter((v) => !v.is_active).length, 1);
  assert.equal(items.filter((i) => !i.subaccount).length, 1);
});

test("refuses Harmon, any other tenant, a demo slug made primary, no tenant, an unknown flag: nothing opened", async () => {
  for (const [argv, env] of [[["--tenant", "harmon", "--apply"]], [["--tenant", "someone", "--apply"]], [["--tenant", "conops-demo", "--apply"], { SUNDIAL_PRIMARY_TENANT: "conops-demo" }], [["--apply"]], [["--tenant", "conops-demo", "--apply", "--x"]]]) {
    const w = world(env);
    assert.notEqual(await runSeedDemoPoLists(argv, w.io), 0);
    assert.equal(w.opened, 0);
  }
});
