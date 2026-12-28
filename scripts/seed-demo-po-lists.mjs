// Seed INVENTED vendors and PO items for the DEMO tenant (D-099 am. 3, slug conops-demo).
//
// Acumatica is Harmon's (D-078), so the demo's PO form gets its own made-up lists, under its own
// slug. Every id starts DM-, so a demo row can never pass for a real one. The daily vendor
// refresh writes the primary tenant's rows only and never sees these.
//
// Dry run by default. Refuses every tenant but the demo. Safe to run again (upserts).
//   node scripts/seed-demo-po-lists.mjs --tenant conops-demo            # dry run
//   node scripts/seed-demo-po-lists.mjs --tenant conops-demo --apply    # write
// Needs sql/2026-12-28_service_po.sql and sql/2026-12-28_service_po_items.sql.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_TENANT_SLUG } from "./demo-seed/policy.js";
import { isPrimaryTenant } from "../lib/tenant-guard.js";
import { VENDOR_TABLE } from "../lib/acumatica-vendors.js";

export const ITEM_TABLE = "sundial_service_po_items";

// [id, name, class, status]: one is inactive, to show it is never offered.
const VENDORS = [
  ["DM-V001", "Example Solar Supply", "MATERIAL", "Active"],
  ["DM-V002", "Sample Electric Wholesale", "MATERIAL", "Active"],
  ["DM-V003", "Placeholder Inverter Co", "MATERIAL", "Active"],
  ["DM-V004", "Demo Roofing Materials", "MATERIAL", "Active"],
  ["DM-V005", "Made-Up Racking Systems", "MATERIAL", "Active"],
  ["DM-V006", "Pretend Battery Partners", "MATERIAL", "Active"],
  ["DM-V007", "Fictional Lift Rentals", "RENTAL", "Active"],
  ["DM-V008", "Example Hardware Store", "MATERIAL", "Active"],
  ["DM-V009", "Sample Crane Service", "SUBCONTRACT", "Active"],
  ["DM-V010", "Closed Demo Vendor", "MATERIAL", "Inactive"],
];
// The last one has no account or subaccount, to show "not ready to send".
const ITEMS = [
  { item_code: "DM-INVERTER", label: "Inverter", account: "0000", subaccount: "DEMO", tax_category: "RETAIL", uom: "EACH" },
  { item_code: "DM-MODULE", label: "Solar module", account: "0000", subaccount: "DEMO", tax_category: "RETAIL", uom: "EACH" },
  { item_code: "DM-ELECTRICAL", label: "Electrical parts", account: "0000", subaccount: "DEMO", tax_category: "RETAIL", uom: "EACH" },
  { item_code: "DM-ROOFING", label: "Roofing material", account: null, subaccount: null, tax_category: null, uom: "EACH" },
];

export function demoRows(tenant, syncedAt) {
  return {
    vendors: VENDORS.map(([vendor_id, vendor_name, vendor_class, status]) => ({ tenant, vendor_id, vendor_name, vendor_class, status, is_active: status === "Active", synced_at: syncedAt })),
    items: ITEMS.map((i, n) => ({ tenant, ...i, is_active: true, sort_order: (n + 1) * 10 })),
  };
}

/** @returns {Promise<number>} exit code */
export async function runSeedDemoPoLists(argv, io) {
  const log = io.log ?? console.log;
  const args = [...argv];
  const apply = args.includes("--apply") && Boolean(args.splice(args.indexOf("--apply"), 1));
  const i = args.indexOf("--tenant");
  const slug = i >= 0 ? String(args.splice(i, 2)[1] ?? "").trim().toLowerCase() : "";
  if (args.length) return log(`Unknown argument(s): ${args.join(" ")}`), 2;
  if (!slug) return log("--tenant is required (conops-demo). Nothing written."), 2;
  if (slug !== DEFAULT_TENANT_SLUG || isPrimaryTenant(slug, io.env ?? process.env)) {
    return log(`REFUSED: "${slug}" is not the demo tenant (${DEFAULT_TENANT_SLUG}). Nothing written.`), 1;
  }
  const { vendors, items } = demoRows(slug, (io.now ? io.now() : new Date()).toISOString());
  log(`${apply ? "APPLY" : "DRY RUN"}: ${vendors.length} invented vendors, ${items.length} invented items for ${slug}`);
  for (const r of vendors) log(`  ${r.vendor_id}  ${r.vendor_name} (${r.status})`);
  for (const r of items) log(`  ${r.item_code}  ${r.label}${r.subaccount ? "" : " (no subaccount: not ready to send)"}`);
  if (!apply) return log("Dry run: nothing written. Add --apply to write."), 0;
  const supabase = await io.getSupabase();
  for (const [table, rows, onConflict] of [[VENDOR_TABLE, vendors, "tenant,vendor_id"], [ITEM_TABLE, items, "tenant,item_code"]]) {
    const { error } = await supabase.from(table).upsert(rows, { onConflict });
    if (error) return log(`${table}: ${error.message}. Has its SQL file been run?`), 1;
    log(`written: ${table} ${rows.length}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { getSupabaseClient } = await import("../lib/supabase.js");
  process.exitCode = await runSeedDemoPoLists(process.argv.slice(2), { getSupabase: getSupabaseClient });
}
