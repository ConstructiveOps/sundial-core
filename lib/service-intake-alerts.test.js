// lib/service-intake-alerts.js — who hears about a new Service intake, an unowned Service customer
// and an assignment (2026-10-02; D-074 amendment 5, 2026-12-15).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SERVICE_INTAKE_CATEGORY,
  alertAssigned,
  alertNewIntake,
  alertUnassignedCustomer,
  customerLabel,
  isIntakeDefaultAudience,
  isPartnerWorkOrder,
  NOT_AN_INTAKE,
  PARTNER_BILL_TO_TYPES,
  isServiceCustomer,
  notifyDefaultsFor,
  serviceManagerIds,
} from "./service-intake-alerts.js";
import { CATEGORIES, OFFICE_CATEGORIES, TECH_CATEGORIES, prefAllows } from "./notify.js";

const T = "a1WTENANT000000001";
const NOW = new Date("2026-10-02T17:30:00Z");
const fakeNotifier = () => {
  const sent = [];
  return {
    sent,
    toUsers: async (n) => (sent.push(n), { inserted: n.userSfIds.length, skipped: 0, pushed: 0 }),
    toAudience: async (n) => (sent.push(n), { inserted: n.defaultUserSfIds.filter((id) => !n.exceptUserSfIds.includes(id)).length, skipped: 0, pushed: 0 }),
  };
};
const users = [
  { Id: "U-admin", Access_Level__c: "Admin", Default_Department__c: "Service", Active__c: true },
  { Id: "U-mgr", Access_Level__c: "Manager", Default_Department__c: "Service", Active__c: true },
  { Id: "U-exec", Access_Level__c: "Executive", Default_Department__c: "Service", Active__c: true },
  { Id: "U-sales-mgr", Access_Level__c: "Manager", Default_Department__c: "Residential Solar", Active__c: true },
  { Id: "U-gone", Access_Level__c: "Admin", Default_Department__c: "Service", Active__c: false },
  { Id: "U-tech", Access_Level__c: "Technician", Default_Department__c: "Service", Active__c: true },
];
/** A SOQL fake just good enough for the one query this module makes. */
const sfQuery = async (soql) => {
  assert.match(soql, /FROM Sundial_User__c WHERE Client__c = '/);
  assert.match(soql, /Active__c = true/);
  assert.match(soql, /Access_Level__c IN \('Admin', 'Manager', 'Executive'\)/);
  assert.match(soql, /Default_Department__c = 'Service'/);
  return users.filter((u) => u.Active__c && ["Admin", "Manager", "Executive"].includes(u.Access_Level__c) && u.Default_Department__c === "Service").map((u) => ({ Id: u.Id }));
};

test("assigned-to-you is always on: not in either Settings list, and a missing pref means ON", () => {
  assert.equal(SERVICE_INTAKE_CATEGORY, "service_intake");
  assert.equal(CATEGORIES.SERVICE_INTAKE, "service_intake");
  assert.ok(!TECH_CATEGORIES.includes("service_intake"));
  assert.ok(!OFFICE_CATEGORIES.includes("service_intake"));
  assert.equal(prefAllows({ money: false }, "service_intake"), true);
});

test("serviceManagerIds: active Admin / Manager / Executive in the Service department, nobody else", async () => {
  assert.deepEqual(await serviceManagerIds(sfQuery, T), ["U-admin", "U-mgr", "U-exec"]);
  assert.deepEqual(await serviceManagerIds(sfQuery, null), []);
});

test("isServiceCustomer + customerLabel", () => {
  assert.equal(isServiceCustomer({ Customer_Type__c: "Solar;Service" }), true);
  assert.equal(isServiceCustomer({ Customer_Type__c: "Solar" }), false);
  assert.equal(isServiceCustomer({}), false);
  assert.equal(customerLabel({ Name: "Ivy Intake" }), "Ivy Intake");
  assert.equal(customerLabel({ First_Name__c: "Ivy", Last_Name__c: "Intake" }), "Ivy Intake");
  assert.equal(customerLabel({}), "A customer");
});

test("new Service customer (D-074 am. 5): its own switchable category, the intake audience minus the actor; old dedupe key; nothing when assigned or when anything throws", async () => {
  const n = fakeNotifier();
  const r = await alertUnassignedCustomer({ notifier: n, sfQuery, tenantId: T, customer: { Id: "C1", Name: "Ivy Intake" }, reason: "created", actorUserSfId: "U-admin", now: NOW });
  assert.equal(r.inserted, 2);
  assert.equal(n.sent.length, 1);
  const sent = n.sent[0];
  assert.deepEqual(sent.defaultUserSfIds, ["U-admin", "U-mgr", "U-exec"], "the Service department's Admin / Manager / Executive start ON");
  assert.deepEqual(sent.exceptUserSfIds, ["U-admin"], "the admin who created it is left out");
  assert.equal(sent.category, "service_new_customer");
  assert.ok(OFFICE_CATEGORIES.includes(sent.category), "it has a switch now");
  assert.equal(sent.kind, "customer_unassigned");
  assert.equal(sent.title, "New Service customer — nobody assigned");
  assert.equal(sent.body, "Ivy Intake was added with no one in Assigned To.");
  assert.equal(sent.url, "/service/customers/C1", "the Service view, whatever the reader's department (2026-10-07)");
  assert.equal(sent.recordType, "customer");
  assert.equal(sent.recordSfId, "C1");
  assert.equal(sent.dedupeKey, "service_intake:unassigned:C1:created:2026-10-02T17:30", "the pre-2026-12-15 key: a replay across the deploy rings nobody twice");
  const back = await alertUnassignedCustomer({ notifier: n, sfQuery, tenantId: T, customer: { Id: "C1", Name: "Ivy Intake" }, reason: "unarchived", now: NOW });
  assert.equal(back.inserted, 3, "nobody did it from the office → all three");
  assert.equal(n.sent[1].title, "Ivy Intake is back in Service — nobody assigned");
  assert.match(n.sent[1].body, /was un-archived and has no one in Assigned To/);
  // assigned already → nothing
  assert.equal((await alertUnassignedCustomer({ notifier: n, sfQuery, tenantId: T, customer: { Id: "C2", Assigned_To__c: "U-tech" }, now: NOW })).reason, "assigned");
  // no default users: the opt-ins may still hear it, so the notifier is still asked
  await alertUnassignedCustomer({ notifier: n, sfQuery: async () => [], tenantId: T, customer: { Id: "C3" }, now: NOW });
  assert.deepEqual(n.sent[2].defaultUserSfIds, []);
  // the notifier or Salesforce blowing up never reaches the caller
  const boom = { toAudience: async () => { throw new Error("supabase down"); } };
  assert.equal((await alertUnassignedCustomer({ notifier: boom, sfQuery, tenantId: T, customer: { Id: "C4" }, now: NOW })).reason, "threw");
  assert.equal((await alertUnassignedCustomer({ notifier: n, sfQuery: async () => { throw new Error("soql"); }, tenantId: T, customer: { Id: "C5" }, now: NOW })).reason, "threw");
  assert.equal(n.sent.length, 3);
});

test("new Service intake (D-074 am. 5): only when the request WROTE an intake answer; links what the popup made; one key per request", async () => {
  const n = fakeNotifier();
  const customer = { Id: "C1", Name: "Ivy Intake" };
  // No answers written (the APS bulk work orders) → not an intake, nobody asked.
  assert.equal((await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: { type: "job", id: "J1" }, answered: [], now: NOW })).reason, "no_answers");
  assert.equal((await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: { type: "job", id: "J1" }, now: NOW })).reason, "no_answers");
  assert.equal(n.sent.length, 0);
  // A quick-create job with one answer.
  await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: { type: "job", id: "J1" }, answered: ["description"], actorUserSfId: "U-mgr", exceptUserSfIds: ["U-exec"], now: NOW });
  const job = n.sent[0];
  assert.equal(job.category, "service_new_intake");
  assert.equal(job.kind, "intake");
  assert.equal(job.title, "New Service intake: Ivy Intake");
  assert.equal(job.body, "nobody is assigned yet.");
  assert.equal(job.url, "/service/jobs/J1");
  assert.equal(job.recordType, "job");
  assert.equal(job.recordSfId, "J1");
  assert.equal(job.dedupeKey, "service_new_intake:C1:J1");
  assert.deepEqual(job.exceptUserSfIds, ["U-mgr", "U-exec"], "the actor and the person just rung as assignee");
  assert.deepEqual(job.defaultUserSfIds, ["U-admin", "U-mgr", "U-exec"]);
  // An estimate, with its number, on an assigned customer.
  await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer: { ...customer, Assigned_To__c: "U-tech" }, record: { type: "estimate", id: "E1", number: "EST-00042" }, answered: ["typeOfService"], now: NOW });
  assert.equal(n.sent[1].url, "/service/estimates/E1");
  assert.equal(n.sent[1].body, "EST-00042 — someone is in Assigned To.");
  assert.equal(n.sent[1].dedupeKey, "service_new_intake:C1:E1");
  // Add to Service: the customer, per minute.
  await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: { type: "customer", id: "C1" }, answered: ["propertyType"], now: NOW });
  assert.equal(n.sent[2].url, "/service/customers/C1");
  assert.equal(n.sent[2].recordType, "customer");
  assert.equal(n.sent[2].dedupeKey, "service_new_intake:C1:customer:2026-10-02T17:30");
  // A job / estimate with no id is not rung.
  assert.equal((await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: { type: "job" }, answered: ["description"], now: NOW })).reason, "no_record");
  // Never throws.
  assert.equal((await alertNewIntake({ notifier: { toAudience: async () => { throw new Error("x"); } }, sfQuery, tenantId: T, customer, record: { type: "job", id: "J2" }, answered: ["description"], now: NOW })).reason, "threw");
});

test("the default audience and GET /notify/config's defaults: Service department Admin / Manager / Executive at tenant scope, nobody else", () => {
  assert.equal(isIntakeDefaultAudience({ accessLevel: "Manager", defaultDepartment: "Service" }), true);
  assert.equal(isIntakeDefaultAudience({ accessLevel: "Executive", defaultDepartment: "Residential Solar" }), false, "Paige: opt-in");
  assert.equal(isIntakeDefaultAudience({ accessLevel: "Manager", defaultDepartment: null }), false, "a blank department: opt-in");
  assert.equal(isIntakeDefaultAudience({ accessLevel: "Technician", defaultDepartment: "Service" }), false);
  assert.equal(isIntakeDefaultAudience({ accessLevel: "Admin", defaultDepartment: "Service", scope: "tech" }), false);
  const id = (level, dept, scope = "tenant") => ({ user: { accessLevel: level, defaultDepartment: dept }, access: { scope } });
  assert.deepEqual(notifyDefaultsFor(id("Admin", "Service")), { service_new_intake: true, service_new_customer: true });
  assert.deepEqual(notifyDefaultsFor(id("Executive", "Residential Solar")), { service_new_intake: false, service_new_customer: false });
  assert.deepEqual(notifyDefaultsFor(id("Sales Rep", "Service", "own")), { service_new_intake: false, service_new_customer: false });
  assert.deepEqual(notifyDefaultsFor(null), { service_new_intake: false, service_new_customer: false });
});

test("alert 2: the assignee hears it with the actor's name; assigning yourself is silent; no assignee → nothing", async () => {
  const n = fakeNotifier();
  const r = await alertAssigned({ notifier: n, tenantId: T, customer: { Id: "C1", Name: "Ivy Intake" }, assignedToSfId: "U-tech", actorUserSfId: "U-admin", actorName: "Paige King", now: NOW });
  assert.equal(r.inserted, 1);
  const sent = n.sent[0];
  assert.deepEqual(sent.userSfIds, ["U-tech"]);
  assert.equal(sent.kind, "customer_assigned");
  assert.equal(sent.title, "Ivy Intake was assigned to you");
  assert.equal(sent.body, "Paige King put you in Assigned To on this Service customer.");
  assert.equal(sent.url, "/service/customers/C1", "the Service view, whatever the reader's department (2026-10-07)");
  assert.equal(sent.dedupeKey, "service_intake:assigned:C1:U-tech:2026-10-02T17:30");
  assert.equal((await alertAssigned({ notifier: n, tenantId: T, customer: { Id: "C1" }, assignedToSfId: "U-admin", actorUserSfId: "U-admin", now: NOW })).reason, "self");
  assert.equal((await alertAssigned({ notifier: n, tenantId: T, customer: { Id: "C1" }, assignedToSfId: "", now: NOW })).reason, "no_assignee");
  const noName = await alertAssigned({ notifier: n, tenantId: T, customer: { Id: "C9", First_Name__c: "Bo", Last_Name__c: "Ng" }, assignedToSfId: "U-mgr", now: NOW });
  assert.equal(noName.inserted, 1);
  assert.equal(n.sent[1].body, "You are now in Assigned To on this Service customer.");
  assert.equal(n.sent[1].title, "Bo Ng was assigned to you");
});

test("partner and Internal work orders never ring (D-074 am. 6, 2026-12-17): the Bill To TYPE decides; blank or Customer still counts", async () => {
  for (const type of PARTNER_BILL_TO_TYPES) assert.equal(isPartnerWorkOrder(type), true, type);
  assert.equal(isPartnerWorkOrder("Customer"), false);
  assert.equal(isPartnerWorkOrder(""), false, "no Bill To (Add to Service, the website) is not a partner");
  assert.equal(isPartnerWorkOrder(null), false);
  assert.equal(isPartnerWorkOrder("Some Future Type"), true, "anything but Customer is somebody else's work order");
  const n = fakeNotifier();
  const customer = { Id: "C1", Name: "Ivy Intake" };
  const job = { type: "job", id: "J1" };
  // Bell 1: an answer WAS saved, still silent for every partner type.
  for (const billToType of PARTNER_BILL_TO_TYPES) {
    assert.equal((await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: job, answered: ["description"], billToType, now: NOW })).reason, "partner_work_order", billToType);
  }
  // Internal "Came in by" is silent even when the Bill To is the customer.
  assert.equal((await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: job, answered: ["description"], billToType: "Customer", intakeChannel: "Internal", now: NOW })).reason, "internal_work_order");
  // Bell 2: a partner job that created a customer stays silent too.
  for (const billToType of PARTNER_BILL_TO_TYPES) {
    assert.equal((await alertUnassignedCustomer({ notifier: n, sfQuery, tenantId: T, customer: { Id: "C2" }, reason: "created", billToType, now: NOW })).reason, "partner_work_order", billToType);
  }
  assert.equal(n.sent.length, 0, "nobody was rung");
  // The same request with Bill To Customer / blank rings as before.
  await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: job, answered: ["description"], billToType: "Customer", intakeChannel: "Phone", now: NOW });
  await alertNewIntake({ notifier: n, sfQuery, tenantId: T, customer, record: { type: "estimate", id: "E1" }, answered: ["description"], billToType: null, now: NOW });
  await alertUnassignedCustomer({ notifier: n, sfQuery, tenantId: T, customer: { Id: "C3" }, reason: "created", billToType: "Customer", now: NOW });
  assert.deepEqual(n.sent.map((x) => x.category), ["service_new_intake", "service_new_intake", "service_new_customer"]);
  // The skip reasons the caller treats as "not an intake" (bell 2 is still considered).
  assert.deepEqual([...NOT_AN_INTAKE].sort(), ["internal_work_order", "no_answers", "no_record", "partner_work_order"]);
});


// --- 2026-12-18: one "is this an intake" rule for the bell AND the customer's stage --------------
import { intakeSkipReason, serviceStageForIntake, REOPENED_BY_INTAKE_STAGES } from "./service-intake-alerts.js";

test("intakeSkipReason: answers written = an intake; partner / Internal / no answers / no record are not; the website is", () => {
  const customer = { Id: "C1" };
  assert.equal(intakeSkipReason({ customer, answered: ["description"] }), null);
  assert.equal(intakeSkipReason({ customer, answered: ["description"], record: { type: "job", id: "J1" }, billToType: "Customer", intakeChannel: "Phone" }), null);
  for (const t of PARTNER_BILL_TO_TYPES) assert.equal(intakeSkipReason({ customer, answered: ["x"], billToType: t }), "partner_work_order");
  assert.equal(intakeSkipReason({ customer, answered: ["x"], intakeChannel: "Internal" }), "internal_work_order");
  assert.equal(intakeSkipReason({ customer, answered: [] }), "no_answers");
  assert.equal(intakeSkipReason({ customer, answered: ["x"], record: { type: "job" } }), "no_record");
  assert.equal(intakeSkipReason({ customer, website: true }), null);
  assert.equal(intakeSkipReason({ customer: null, website: true }), "no_answers");
  for (const r of ["partner_work_order", "internal_work_order", "no_answers", "no_record"]) assert.ok(NOT_AN_INTAKE.includes(r));
});

test("serviceStageForIntake: blank / Resolved / Closed → New; every open working stage stays", () => {
  assert.deepEqual(serviceStageForIntake(null), { to: "New", reopen: false });
  assert.deepEqual(serviceStageForIntake("  "), { to: "New", reopen: false });
  for (const s of REOPENED_BY_INTAKE_STAGES) assert.deepEqual(serviceStageForIntake(s), { to: "New", reopen: true });
  assert.deepEqual(serviceStageForIntake("resolved"), { to: "New", reopen: true });
  for (const s of ["New", "Contact Attempt Made", "In Progress", "Waiting on Customer", "Waiting on Other Department", "Estimate Created", "On Hold", "Something New"]) assert.equal(serviceStageForIntake(s), null, s);
});
