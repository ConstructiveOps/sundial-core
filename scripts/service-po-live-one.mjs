// The ONE real service PO sent on live before the gate opens (D-099 am. 5, Part 7). It runs the
// Lambda's own code from this computer. NOT to be run without Tim's go for that PO.
//
//   node scripts/service-po-live-one.mjs --po PO-12345                        reads and prints; sends nothing
//   node scripts/service-po-live-one.mjs --po PO-12345 --by "Name" --apply    asks for each line, then sends
//
// It refuses once any service PO has been sent: after that, the portal is the way.
// Its output holds real codes and prices: never paste it into the repo.

import { createInterface } from "node:readline/promises";
import { getSecret } from "../lib/secrets.js";
import { sfQuery, soqlEscapeString } from "../lib/salesforce.js";
import { getSupabaseClient } from "../lib/supabase.js";
import { primaryTenantSlug } from "../lib/tenant-guard.js";
import { getAcumaticaEntity, sendAcumaticaOnce, acumaticaSecretName, acumaticaTenant } from "../lib/acumatica.js";
import { createAcumatica } from "../lambdas/sundial-service-po/acumatica.js";
import { createService } from "../lambdas/sundial-service-po/index.js";
import { missingToSend } from "../lambdas/sundial-service-po/rules.js";
import { LIVE_SECRET, SANDBOX_TENANT, Stop, approve, checkHour, compareItem, readItem, stopAt406, vendorLine } from "./service-po-proof.mjs";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : null; };
const say = (s) => console.log(s);
const stop = (why) => { throw new Stop(why); };

async function main() {
  const number = opt("--po");
  const by = opt("--by");
  const apply = args.includes("--apply");
  if (!/^PO-\d+$/.test(number ?? "")) stop("give the Sundial PO: --po PO-12345");
  if (apply && (!by || !process.stdin.isTTY)) stop('--apply needs --by "Name", and a person at the keyboard.');
  checkHour();
  if (acumaticaSecretName() !== LIVE_SECRET) stop("SUNDIAL_ACUMATICA_SECRET_NAME is set. Clear it: this script is for live.");
  await getSecret(LIVE_SECRET);
  const tenant = await acumaticaTenant();
  if (!tenant || tenant === SANDBOX_TENANT) stop(`the live secret names "${tenant}".`);
  say(`tenant: ${tenant}. THIS IS LIVE.`);

  const slug = primaryTenantSlug();
  const [t] = await sfQuery(`SELECT Id FROM Sundial_Tenant__c WHERE Name = '${soqlEscapeString(slug)}' LIMIT 1`);
  if (!t) stop("the tenant record was not found.");
  const ctx = { tenantId: t.Id, slug, actor: { id: null, name: by } };
  const own = `Client__c = '${soqlEscapeString(t.Id)}' AND Service_Job__c != null`;
  const sent = await sfQuery(`SELECT Id FROM Sundial_PO__c WHERE ${own} AND Acumatica_PO_Id__c != null LIMIT 1`);
  if (sent.length) stop("a service PO has already been sent. This script is for the first one only.");
  const [hit] = await sfQuery(`SELECT Id FROM Sundial_PO__c WHERE ${own} AND Name = '${soqlEscapeString(number)}' LIMIT 1`);
  if (!hit) stop(`${number} was not found.`);

  const wire = stopAt406({ get: getAcumaticaEntity, send: sendAcumaticaOnce });
  const acumatica = createAcumatica(wire);
  let approved = null;
  let event = null;
  const service = createService({
    acumatica, gate: { enabled: true },
    // What was saved to be sent must be what was approved, or it goes back to Draft unsent.
    invokeSelf: async (e) => {
      const supabase = await getSupabaseClient();
      const { data } = await supabase.from("sundial_service_po_attempts").select("sent").eq("id", e.attemptId).eq("client_sf_id", ctx.tenantId).limit(1);
      if (canonical(data?.[0]?.sent) !== canonical(approved)) throw new Error("it changed after it was approved");
      event = e;
    },
  });
  const row = await service.loadPo(ctx, hit.Id);
  const job = await service.loadJob(ctx, row.Service_Job__c);
  const full = await service.fullPo(ctx, hit.Id, row);
  if (full.view.status !== "Draft") stop(`${number} is ${full.view.status}, not a draft.`);
  const missing = missingToSend(full.view);
  if (missing.length) stop(`${number} is missing: ${missing.join(", ")}`);
  const order = await service.prepare(ctx, job, row, full.lines);

  const vendor = await acumatica.vendor(order.vendorId);
  if (!vendor) stop("the vendor is not in Acumatica.");
  say(vendorLine(vendor));
  if (!vendor.active || vendor.emails !== false) stop("the vendor must be Active, and Acumatica must say it does not email orders to it.");
  const problems = [];
  for (const code of new Set(order.lines.map((l) => l.itemCode))) {
    const l = order.lines.find((x) => x.itemCode === code);
    const { lines, problems: p } = compareItem({ item_code: code, account: l.account, subaccount: l.subaccount, tax_category: l.taxCategory, uom: l.uom }, await readItem(wire.get, code));
    say(`\nitem ${code}`);
    lines.forEach(say);
    problems.push(...p);
  }
  if (problems.length) stop(`settle these first:\n- ${problems.join("\n- ")}`);
  if (!apply) {
    say(`\nReady. Nothing was sent. Order as it would go:\n${JSON.stringify(order, null, 2)}`);
    return;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await approve({ order, ask: (q) => rl.question(q), say });
  } finally {
    rl.close();
  }
  approved = order;
  await service.push(ctx, hit.Id, { baseModstamp: row.SystemModstamp });
  const out = await service.sendTask(event, null);
  const view = await service.readView(ctx, hit.Id);
  say(`\nresult: ${out.result}\n${number}: ${view.status} / ${view.pushStatus}\nAcumatica order: ${view.acumatica?.orderNumber ?? "none"} (${view.acumatica?.status ?? "-"})${view.pushError ? `\n${view.pushError}` : ""}`);
  if (view.pushStatus !== "Sent") process.exitCode = 1;
}

/** JSON with its keys in order: the database does not keep ours. */
function canonical(x) {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (x && typeof x === "object") return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(",")}}`;
  return JSON.stringify(x ?? null);
}

main().catch((e) => {
  console.error(`\nSTOPPED: ${e instanceof Stop ? e.message : `${e?.code ?? e?.name}: ${e?.message}`}`);
  process.exitCode = 1;
});
