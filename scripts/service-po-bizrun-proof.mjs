// The BizRun proof of sending service POs (D-099 am. 5). BizRun ONLY: it refuses to run unless
// the credential names BizRun AND Acumatica has the vendor that exists only there.
// Runbook: docs/integrations/service-po-push-runbook.md
//
//   node scripts/service-po-bizrun-proof.mjs --marker <VendorID> --check [--specimen <OrderNbr>]     reads only
//   node scripts/service-po-bizrun-proof.mjs --marker <VendorID> --inactive <VendorID> --send        creates test POs
//   node scripts/service-po-bizrun-proof.mjs --marker <VendorID> --read <OrderNbr>                   one order, after a bill or a cancel
//
// It reads our item table and writes nothing to Salesforce or Supabase. One call at a time, and
// it stops at the first 406. Its output holds real codes: never paste it into the repo.

import { getSecret } from "../lib/secrets.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { primaryTenantSlug } from "../lib/tenant-guard.js";
import { createAcumatica } from "../lambdas/sundial-service-po/acumatica.js";
import {
  SANDBOX_SECRET, Stop, checkCredential, checkHour, checkMarker, compareItem, missingFields, orderDetail, readItem, readyItems, runSendTests, stopAt406, vendorLine,
} from "./service-po-proof.mjs";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : null; };
const has = (name) => args.includes(name);
const say = (s) => console.log(s);

async function main() {
  const marker = opt("--marker");
  if (!marker || [has("--check"), has("--send"), has("--read")].filter(Boolean).length !== 1) throw new Stop("give --marker <VendorID> and one of --check, --send, --read <OrderNbr>.");
  checkHour();
  const { tenant } = await checkCredential(getSecret);
  // Only now, and only for this process, may lib/acumatica.js read the BizRun secret.
  process.env.SUNDIAL_ACUMATICA_SECRET_NAME = SANDBOX_SECRET;
  const { getAcumaticaEntity, sendAcumaticaOnce, acumaticaTenant } = await import("../lib/acumatica.js");
  if ((await acumaticaTenant()) !== tenant) throw new Stop("the Acumatica client did not take the BizRun credential.");
  const wire = stopAt406({ get: getAcumaticaEntity, send: sendAcumaticaOnce });
  const acumatica = createAcumatica(wire);
  const vendor = await checkMarker(acumatica, marker);
  say(`tenant: ${tenant} (named by the credential, confirmed by its marker vendor)`);
  say(vendorLine(vendor));

  if (has("--read")) {
    const o = await acumatica.byNumber(opt("--read") ?? "");
    if (!o) throw new Stop("BizRun has no order with that number.");
    orderDetail(o).forEach(say);
    return;
  }

  const supabase = await getSupabaseClient();
  const { data: rows, error } = await supabase.from("sundial_service_po_items").select("item_code, account, subaccount, tax_category, uom").eq("tenant", primaryTenantSlug()).eq("is_active", true).order("sort_order").order("item_code");
  if (error) throw new Stop(`the item table could not be read: ${error.message}`);

  if (has("--check")) {
    const sw = await wire.get("swagger.json", undefined, { timeoutMs: 60_000 });
    const missing = sw.ok ? missingFields(sw.data) : ["(the field list could not be read)"];
    say(`\nfields the send needs that this endpoint does not list: ${missing.join(", ") || "none"}`);
    const problems = [];
    for (const row of rows) {
      const { lines, problems: p } = compareItem(row, await readItem(wire.get, row.item_code));
      say(`\nitem ${row.item_code}`);
      lines.forEach(say);
      problems.push(...p);
    }
    const none = await acumatica.byVendorRef("ZZ-NO-SUCH-PO", marker);
    say(`\nsearch for a PO number that does not exist: ${none.length} found ${none.length ? "<-- MUST BE 0" : "(right)"}`);
    const spec = opt("--specimen");
    if (spec) {
      const o = await acumatica.byNumber(spec);
      say(o ? "\nthe PO finance typed by hand:" : "\nthat hand-typed PO is not in BizRun");
      if (o) orderDetail(o).forEach(say);
    }
    say(problems.length ? `\nTO SETTLE BEFORE A SEND:\n- ${problems.join("\n- ")}` : "\nEvery item matches.");
    return;
  }

  const inactive = opt("--inactive");
  if (!inactive) throw new Stop("--send also needs --inactive <VendorID>.");
  const iv = await acumatica.vendor(inactive);
  if (!iv || iv.active) throw new Stop("the --inactive vendor is missing, or it is active.");
  if (vendor.emails !== false) throw new Stop("the marker vendor emails its orders, or Acumatica does not say. Nothing was sent.");
  const items = readyItems(rows);
  const stampNow = new Date(Date.now() - 7 * 3600_000).toISOString();
  const { made, failed } = await runSendTests({
    acumatica, items, vendorId: marker, inactiveVendorId: inactive, prefix: `ZZT-${stampNow.slice(5, 16).replace(/\D/g, "")}`, today: stampNow.slice(0, 10), say, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  });
  say(`\norders made in BizRun: ${made.join(", ")}`);
  say(failed.length ? `\n${failed.length} FAILED:\n- ${failed.join("\n- ")}` : "\nALL PASSED. Next: finance bills one, you cancel the others, then --read each.");
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`\nSTOPPED: ${e instanceof Stop ? e.message : `${e?.name}: ${e?.message}`}`);
  if (e?.made?.length) console.error(`orders already made in BizRun: ${e.made.join(", ")}`);
  process.exitCode = 1;
});
