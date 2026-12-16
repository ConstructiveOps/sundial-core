// scripts/generate-report-catalog.mjs — the report field catalog (D-088, R1a;
// docs/reporting-module.md §6.1). READ-ONLY against Salesforce and Supabase.
//
//   node scripts/generate-report-catalog.mjs           # write lib/report-catalog/*.json + index.js + the SQL seed
//   node scripts/generate-report-catalog.mjs --check   # write nothing; exit 1 if any output would change
//
// Per reportable object (scripts/lib/report-sources.mjs OBJECTS — the same list R0's
// generate-report-columns.mjs reads) it gathers the live describe, the live cache columns and
// the workbook, asks lib/report-columns.js planTable() which columns exist, and hands the
// answer to lib/report-catalog-build.js. Nothing here decides anything; nothing here types a
// column name.
//
// Outputs (deterministic — an unchanged state is an empty diff):
//   lib/report-catalog/<objectKey>.json   the catalog the sundial-reports Lambda carries
//   lib/report-catalog/index.js           imports them all
//   sql/2026-11-03_report_catalog.sql     public.sundial_report_catalog + its rows
//
// WHEN TO RE-RUN: after any cache column is added (an R0 follow-on SQL file), then run the
// SQL file again and redeploy sundial-reports, so the Lambda and the database agree. Until
// then a new column simply is not reportable.

import fs from "node:fs";
import path from "node:path";
import { getRawDescribe, getQueryableFields } from "../lib/sf-describe.js";
import { planTable } from "../lib/report-columns.js";
import {
  buildCatalogObject, renderCatalogSql, renderCatalogJson, renderCatalogIndex, CATALOG_SQL_FILE, localCatalogObjects,
} from "../lib/report-catalog-build.js";
import { OPENAPI_FORMAT } from "../lib/report-columns.js";
import { ROOT, OBJECTS, readSheet, loadCacheSpec, sourceOf } from "./lib/report-sources.mjs";

const CHECK = process.argv.includes("--check");
// --include-planned (D-094): treat the columns R0's generator would ADD (its SQL not run yet)
// as live, with the type it would give them, so the catalog seed can be run in the SAME SQL
// session as the column file. Never use it unless that column file is run first, in order.
// It names that file, and only the columns the file adds (per table) are taken — never a
// column R0 refused (a formula the sync cannot keep fresh is "planned" here but not there).
const PLANNED_ARG = process.argv.includes("--include-planned") ? process.argv[process.argv.indexOf("--include-planned") + 1] : null;
const PLANNED = new Map(); // table → Set(column)
if (process.argv.includes("--include-planned")) {
  if (!PLANNED_ARG || !fs.existsSync(path.resolve(ROOT, PLANNED_ARG))) {
    console.error("--include-planned needs the column SQL file it assumes has run (e.g. sql/2026-12-16_dashboard_cache_columns.sql).");
    process.exit(2);
  }
  for (const m of fs.readFileSync(path.resolve(ROOT, PLANNED_ARG), "utf8").matchAll(/^alter table public\.(\w+) add column if not exists (\w+) /gm)) {
    if (!PLANNED.has(m[1])) PLANNED.set(m[1], new Set());
    PLANNED.get(m[1]).add(m[2]);
  }
}
const INCLUDE_PLANNED = PLANNED.size > 0;
const OUT_DIR = path.join(ROOT, "lib", "report-catalog");

const columnsOf = await loadCacheSpec();
const catalogs = [];
for (const spec of OBJECTS) {
  const meta = await getRawDescribe(spec.sfObject);
  const { fields: queryable } = await getQueryableFields(spec.sfObject);
  const queryableNames = new Set(queryable.map((f) => f.name.toLowerCase()));
  const liveColumns = new Map(columnsOf(spec.cacheTable));
  const workbookRows = spec.workbook ? await readSheet(spec) : null;
  let plan = planTable({
    objectKey: spec.key, sfObject: spec.sfObject, cacheTable: spec.cacheTable, source: sourceOf(spec),
    workbookRows, describeFields: meta.fields || [], queryableNames, extraFields: spec.extraFields ?? [], existingColumns: liveColumns,
  });
  const planned = INCLUDE_PLANNED ? plan.add.filter((a) => PLANNED.get(spec.cacheTable)?.has(a.column)) : [];
  if (!plan.tableMissing && planned.length) {
    for (const a of planned) liveColumns.set(a.column, OPENAPI_FORMAT[a.pgType]);
    plan = planTable({
      objectKey: spec.key, sfObject: spec.sfObject, cacheTable: spec.cacheTable, source: sourceOf(spec),
      workbookRows, describeFields: meta.fields || [], queryableNames, extraFields: spec.extraFields ?? [], existingColumns: liveColumns,
    });
    console.log(`${spec.key.padEnd(15)} + planned: ${[...liveColumns.keys()].filter((c) => !columnsOf(spec.cacheTable).has(c)).join(", ")}`);
  }
  if (plan.tableMissing) {
    console.log(`${spec.key.padEnd(15)} NO CACHE TABLE — skipped`);
    continue;
  }
  const catalog = buildCatalogObject({ spec, plan, describeFields: meta.fields || [], workbookRows, liveColumns });
  catalogs.push(catalog);
  const gated = catalog.fields.filter((f) => f.gate).length;
  const reportable = catalog.fields.filter((f) => f.reportable).length;
  console.log(`${spec.key.padEnd(15)} columns ${String(catalog.fields.length).padStart(3)}  reportable ${String(reportable).padStart(3)}  gated ${gated}`);
}

// The local objects (D-094): declared in lib/report-catalog-build.js, not read from Salesforce.
for (const local of localCatalogObjects()) {
  catalogs.push(local);
  console.log(`${local.objectKey.padEnd(15)} columns ${String(local.fields.length).padStart(3)}  (local table ${local.table})`);
}

const outputs = [
  ...catalogs.map((c) => [path.join(OUT_DIR, `${c.objectKey}.json`), renderCatalogJson(c)]),
  [path.join(OUT_DIR, "index.js"), renderCatalogIndex(catalogs)],
  [path.join(ROOT, CATALOG_SQL_FILE), renderCatalogSql(catalogs)],
];
const same = (file, text) => fs.existsSync(file) && fs.readFileSync(file, "utf8") === text;
if (CHECK) {
  const changed = outputs.filter(([f, t]) => !same(f, t)).map(([f]) => path.relative(ROOT, f));
  if (changed.length) {
    console.log(`\nWould change: ${changed.join(", ")}`);
    process.exit(1);
  }
  console.log("\nNo change.");
  process.exit(0);
}
fs.mkdirSync(OUT_DIR, { recursive: true });
console.log("");
for (const [file, text] of outputs) {
  fs.writeFileSync(file, text, "utf8");
  console.log(`wrote ${path.relative(ROOT, file)}`);
}
console.log(`Nothing was run against the database. Run ${CATALOG_SQL_FILE} in the Supabase SQL editor (TASKS.md, Reporting R1a).`);
