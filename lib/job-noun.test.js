// lib/job-noun.test.js — the per-tenant word for a service job (2026-12-18, Harmon "Work Order").
import test from "node:test";
import assert from "node:assert/strict";
import { cleanJobNoun, DEFAULT_JOB_WORDS, jobWords } from "./job-noun.js";
import { mergeBrand, sanitizeBrand } from "./brand.js";
import { buildJobReportModel, normalizeReportSections } from "./job-report-document.js";
import { buildPhotoReportModel, normalizePhotoReport } from "./photo-report-document.js";
import { jobLabel } from "./notify.js";
import { phoneOptions } from "./send-to.js";
import { createTenantSettings } from "./tenant-settings.js";

test("jobWords: Harmon's Work Order in every form; blank, junk and nothing are Job", () => {
  assert.deepEqual({ ...jobWords("Work Order") }, { noun: "Work Order", sentence: "Work order", lower: "work order", a: "a work order" });
  assert.deepEqual({ ...jobWords({ jobNoun: "Work Order" }) }, { ...jobWords("Work Order") }, "a brand works as well as the noun");
  for (const v of [null, undefined, "", "   ", "<b>x</b>", "x".repeat(41), {}, { jobNoun: "" }]) assert.equal(jobWords(v).noun, "Job", JSON.stringify(v));
  assert.deepEqual({ ...DEFAULT_JOB_WORDS }, { noun: "Job", sentence: "Job", lower: "job", a: "a job" });
  assert.equal(jobWords("Appointment").a, "an appointment");
  assert.equal(cleanJobNoun("  Work   Order "), "Work Order");
});

test("brand: jobNoun is a brand key, cleaned, and inherited per tenant", () => {
  assert.equal(sanitizeBrand({ jobNoun: "Work Order" }).jobNoun, "Work Order");
  assert.equal(sanitizeBrand({ jobNoun: "<script>" }).jobNoun, undefined);
  const secret = { default: {}, harmon: { jobNoun: "Work Order" }, "conops-demo": {} };
  assert.equal(jobWords(mergeBrand({ secret, tenantSlug: "harmon" })).noun, "Work Order");
  assert.equal(jobWords(mergeBrand({ secret, tenantSlug: "conops-demo" })).noun, "Job", "another tenant keeps Job");
});

test("documents: the job report and photo report print the tenant's word; the default is unchanged", () => {
  const job = { Name: "SVC-00009", Customer_Name_at_Creation__c: "Ann Lee" };
  const harmon = buildJobReportModel({ job, report: { sections: [] }, brand: { jobNoun: "Work Order" } });
  assert.equal(harmon.title, "Work order report SVC-00009");
  assert.equal(harmon.docLabel, "Work order report");
  assert.equal(harmon.meta[0].label, "Work Order");
  const plain = buildJobReportModel({ job, report: { sections: [] }, brand: {} });
  assert.equal(plain.title, "Job report SVC-00009");
  assert.equal(plain.meta[0].label, "Job");
  const photo = buildPhotoReportModel({ job, report: null, brand: { jobNoun: "Work Order" } });
  assert.equal(photo.meta[0].label, "Work Order");
});

test("validation errors and labels speak the tenant's word", () => {
  const w = jobWords("Work Order");
  assert.match(normalizeReportSections({ sections: [{ photoKey: "elsewhere/x.jpg" }] }, { words: w }).error, /not a photo on this work order\./);
  assert.match(normalizeReportSections({ sections: [{ photoKey: "elsewhere/x.jpg" }] }).error, /not a photo on this job\./);
  assert.match(normalizePhotoReport({ cover: { coverPhotoKey: "SUNDIAL/a1Bxx0000000001AAA/photos/x.jpg" } }, { jobId: "a1Bxx0000000002AAA", words: w }).error, /on this work order\./);
  assert.equal(jobLabel({}, w), "a work order");
  assert.equal(jobLabel({}), "a job");
  assert.equal(phoneOptions({ snapshot: { phone: "602-555-0142", name: "Ann" }, words: w })[0].label, "On the work order: Ann");
  assert.equal(phoneOptions({ snapshot: { phone: "602-555-0142", name: "Ann" } })[0].label, "On the job: Ann");
});

test("tenant settings: jobWordsFor reads the brand for every tenant (the primary one included); no slug is Job", async () => {
  const getSecret = async () => ({ harmon: { jobNoun: "Work Order" } });
  const ts = createTenantSettings({ getSecret, env: { SUNDIAL_PRIMARY_TENANT: "harmon" } });
  assert.equal((await ts.jobWordsFor("harmon")).noun, "Work Order");
  assert.equal((await ts.jobWordsFor("conops-demo")).noun, "Job");
  assert.equal((await ts.jobWordsFor(null)).noun, "Job");
  const broken = createTenantSettings({ getSecret: async () => { throw new Error("down"); }, env: {} });
  assert.equal((await broken.jobWordsFor("harmon")).noun, "Job", "an unreadable secret is Job, never a throw");
});

test("report labels: Service Job wording becomes the tenant's noun; a default tenant's text is untouched", async () => {
  const { relabelServiceJob, relabelLabels } = await import("./job-noun.js");
  const w = jobWords("Work Order");
  assert.equal(relabelServiceJob("Service Job", w), "Work Order");
  assert.equal(relabelServiceJob("Service jobs", w), "Work orders");
  assert.equal(relabelServiceJob("Payment link,Service job link", w), "Payment link,Work order link");
  assert.equal(relabelServiceJob("One row per service job", w), "One row per work order");
  assert.equal(relabelServiceJob("Harmon Job #", w), "Harmon Job #", "solar wording is never touched");
  assert.equal(relabelServiceJob("Service Job", DEFAULT_JOB_WORDS), "Service Job");
  const types = [{ key: "service_jobs", label: "Service jobs", base: { alias: "job", label: "Service job" }, joins: [{ alias: "job", label: "Service job", object: "job" }] }];
  const out = relabelLabels(types, w);
  assert.deepEqual([out[0].key, out[0].label, out[0].base.label, out[0].joins[0].label, out[0].joins[0].object], ["service_jobs", "Work orders", "Work order", "Work order", "job"]);
  assert.equal(relabelLabels(types, DEFAULT_JOB_WORDS), types, "default: the same object back");
});

test("dashboards: a service widget's title, labels and reason speak the tenant's word; solar and default tenants are untouched", async () => {
  const { relabelJobWord, relabelServiceWidget } = await import("./job-noun.js");
  const w = jobWords("Work Order");
  assert.equal(relabelJobWord("Jobs untouched for two weeks", w), "Work orders untouched for two weeks");
  assert.equal(relabelJobWord("Revenue and labor hours per job", w), "Revenue and labor hours per work order");
  assert.equal(relabelJobWord("Job", w), "Work Order");
  assert.equal(relabelJobWord("No jobs were invoiced in this period.", w), "No work orders were invoiced in this period.");
  const svc = { metricKey: "service.untouched_jobs", title: "Jobs untouched for two weeks", label: "Jobs untouched for two weeks", data: { columns: [{ key: "name", label: "Job" }] }, drill: { definition: { label: "Service job" } } };
  const out = relabelServiceWidget(svc, w);
  assert.deepEqual([out.title, out.label, out.data.columns[0].label, out.data.columns[0].key], ["Work orders untouched for two weeks", "Work orders untouched for two weeks", "Work Order", "name"]);
  assert.equal(out.drill, svc.drill, "the drill definition is passed through untouched");
  const solar = { metricKey: "residential.gp_after_install", title: "GP per job a month after install" };
  assert.equal(relabelServiceWidget(solar, w), solar, "a solar widget is never touched");
  assert.equal(relabelServiceWidget(svc, DEFAULT_JOB_WORDS), svc, "a default tenant gets the same widget back");
});
