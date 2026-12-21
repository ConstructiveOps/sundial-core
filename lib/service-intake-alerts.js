// lib/service-intake-alerts.js — the Service intake bells (Harmon, 2026-10-02; D-074 amendment 5, 2026-12-15).
//
//   1. "New Service intakes" (`service_new_intake`, switchable): a Service popup / Add to Service
//      request that wrote at least one intake answer on the customer, new or existing customer —
//      and the website's call-me and online booking (sundial-service-estimate club.js).
//   2. "New Service customers" (`service_new_customer`, switchable — was always-on
//      `service_intake` until 2026-12-15): a Service customer appears with nobody in Assigned To
//      (created, first tagged Service, or brought back from the archive).
//   3. "Assigned to you" (`service_intake`, NO switch — on for anyone with notifications): someone
//      is put in Assigned To → that person (not when they assigned themselves).
//
// WHO HEARS 1 AND 2 (D-074 am. 5). The intake audience: every ACTIVE Admin / Manager / Executive
// whose default department is Service hears them unless they switch them off (a missing key is
// ON); everyone else in the office hears them only after switching them ON in Settings. The
// person who did it is left out. `notifyDefaultsFor` is the same rule for ONE signed-in user —
// what GET /notify/config tells the portal, so the portal never copies the rule.
//
// WHY NOT THE WHOLE APS BATCH. The leasing partner's bulk work orders are keyed in through the
// New Job popup with no intake answers (91 jobs in the 30 days to 2026-12-11, 0 with "Tell us
// more"), so rule 1 stays silent for them — only answers sent IN the request count, never what
// the customer record already held (old imported Acumatica text sits in Description__c).
// Customer-page edits of the intake answers are not intakes (sundial-sf-update never calls 1).
//
// PARTNER AND INTERNAL WORK ORDERS NEVER RING (D-074 am. 6, 2026-12-17, Paige): a job or estimate
// whose Bill To TYPE is anything but Customer (Leasing Partner, Other, Manufacturer, Internal
// Warranty) is somebody else's work order — silent for bell 1 even if an intake answer was saved,
// and silent for bell 2 even if it created a customer. The TYPE decides, never the payer's name
// (APS is filed under both Leasing Partner and Other) and never Intake_Channel__c (the popup
// defaults it to Phone, so every partner job says Phone). No Bill To at all (Add to Service, the
// website) still counts. A job whose "Came in by" is Internal (Intake_Channel__c = "Internal",
// added in Setup 2026-12-17) is the office's own follow-up: silent for bell 1.
//
// NEVER TWO BELLS FOR ONE REQUEST. When 1 rings, the caller skips 2 for the same request, and the
// person who was just rung by 3 is left out of 1.
//
// Emitted from the estimate Lambda (the popups, Add to Service, the website) and from
// sundial-sf-update (the customer page's own edits: Assigned To, Archive / Unarchive, a generic
// create). Best-effort like every notification: never a reason to fail the write.

import { CATEGORIES, recordPath } from "./notify.js";

export const SERVICE_INTAKE_CATEGORY = CATEGORIES.SERVICE_INTAKE; // "Assigned to you" — always on
export const SERVICE_NEW_INTAKE_CATEGORY = CATEGORIES.SERVICE_NEW_INTAKE;
export const SERVICE_NEW_CUSTOMER_CATEGORY = CATEGORIES.SERVICE_NEW_CUSTOMER;
/** Who hears new intakes / customers by default: these levels, in this department. */
export const SERVICE_MANAGER_LEVELS = Object.freeze(["Admin", "Manager", "Executive"]);
export const SERVICE_DEPARTMENT = "Service"; // Default_Department__c — "Service Operations" on the screen

/** Bill To types that are somebody else's work order (anything but the job's own customer). */
export const PARTNER_BILL_TO_TYPES = Object.freeze(["Leasing Partner", "Other", "Manufacturer", "Internal Warranty"]);
/** Intake_Channel__c value for a job the office made for itself (D-074 am. 6). */
export const INTERNAL_INTAKE_CHANNEL = "Internal";
/** alertNewIntake's skip reasons that mean "not an intake" — the caller may still consider bell 2. */
export const NOT_AN_INTAKE = Object.freeze(["no_answers", "no_record", "partner_work_order", "internal_work_order"]);

const s = (v) => (v == null ? "" : String(v).trim());

/**
 * Is this a partner work order? The Bill To TYPE is set and is not Customer. Blank / missing
 * (Add to Service, the website, an estimate with no payer picked) = not a partner.
 */
export function isPartnerWorkOrder(billToType) {
  const t = s(billToType);
  return t !== "" && t !== "Customer";
}
const esc = (v) => s(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const SKIP = (reason) => ({ inserted: 0, skipped: 0, pushed: 0, reason });

/** Is this customer the Service module's (Customer_Type__c includes Service)? */
export function isServiceCustomer(customer) {
  return s(customer?.Customer_Type__c).split(";").map((x) => x.trim()).includes("Service");
}

/** Is one user in the intake audience by default? (Level + department; tenant scope only.) */
export function isIntakeDefaultAudience({ accessLevel, defaultDepartment, scope = "tenant" } = {}) {
  return scope === "tenant" && SERVICE_MANAGER_LEVELS.includes(s(accessLevel)) && s(defaultDepartment) === SERVICE_DEPARTMENT;
}

/**
 * Where the two switchable Service switches START for one signed-in user (D-074 am. 5) — the
 * same rule the senders use. Read by GET /notify/config; the portal shows a switch as
 * `notify_prefs[key] ?? defaults[key]` and never derives the default itself. Anyone outside the
 * office (tech, dealer, rep) gets false: they are never in the audience.
 */
export function notifyDefaultsFor(identity) {
  const on = isIntakeDefaultAudience({
    accessLevel: identity?.user?.accessLevel,
    defaultDepartment: identity?.user?.defaultDepartment,
    scope: identity?.access?.scope ?? null,
  });
  return { [SERVICE_NEW_INTAKE_CATEGORY]: on, [SERVICE_NEW_CUSTOMER_CATEGORY]: on };
}

/** The Sundial_User__c ids in the default audience, for one tenant. */
export async function serviceManagerIds(sfQuery, tenantId) {
  if (!tenantId) return [];
  const levels = SERVICE_MANAGER_LEVELS.map((l) => `'${esc(l)}'`).join(", ");
  const rows = await sfQuery(
    `SELECT Id FROM Sundial_User__c WHERE Client__c = '${esc(tenantId)}' AND Active__c = true ` +
      `AND Access_Level__c IN (${levels}) AND Default_Department__c = '${esc(SERVICE_DEPARTMENT)}'`,
  );
  return (rows || []).map((r) => r.Id).filter(Boolean);
}

/** The customer's name for a title: the hub Name, else first + last, else "A customer". */
export function customerLabel(customer) {
  return s(customer?.Name) || [s(customer?.First_Name__c), s(customer?.Last_Name__c)].filter(Boolean).join(" ") || "A customer";
}

/**
 * Ring the intake audience with one notification (any category). Guarded: never throws.
 * `exceptUserSfIds` — the actor, and anyone already rung for this request.
 */
export async function notifyIntakeAudience({ notifier, sfQuery, tenantId, exceptUserSfIds = [], ...n }) {
  try {
    if (!notifier?.toAudience || !tenantId) return SKIP("no_notifier");
    const defaults = await serviceManagerIds(sfQuery, tenantId);
    return await notifier.toAudience({ tenantId, defaultUserSfIds: defaults, exceptUserSfIds, ...n });
  } catch (e) {
    console.error("service intake audience threw:", e?.message || e);
    return SKIP("threw");
  }
}

/**
 * THE rule for "is this a real new Service intake" (2026-12-18, Paige's brief): null when it is,
 * else the reason it is not (one of NOT_AN_INTAKE). The bell (alertNewIntake) and the customer's
 * stage (serviceStageForIntake, set by the estimate Lambda) both ask this, so a partner or
 * Internal work order stays out of both. `website: true` = the public call-me / online booking,
 * which are intakes without popup answers (they have no Bill To and no answers list).
 */
export function intakeSkipReason({ customer, record = null, answered = [], billToType = null, intakeChannel = null, website = false } = {}) {
  if (isPartnerWorkOrder(billToType)) return "partner_work_order";
  if (s(intakeChannel) === INTERNAL_INTAKE_CHANNEL) return "internal_work_order";
  if (!customer?.Id) return "no_answers";
  if (website) return null;
  if (!Array.isArray(answered) || answered.length === 0) return "no_answers";
  const type = record?.type === "job" || record?.type === "estimate" ? record.type : "customer";
  if (type !== "customer" && !s(record?.id)) return "no_record";
  return null;
}

/** The Service stages a new intake moves to New (besides blank): the request was finished. */
export const REOPENED_BY_INTAKE_STAGES = Object.freeze(["Resolved", "Closed"]);
/**
 * Where a real new intake puts the customer's Service_Stage__c: "New" when the stage is blank,
 * Resolved or Closed; null (leave it alone) for every open working stage — Contact Attempt Made,
 * In Progress, Waiting on…, Estimate Created, On Hold, New itself, or anything added later.
 * `reopen` = the stage was a finished one (its Resolution / Resolved Date are then cleared).
 */
export function serviceStageForIntake(current) {
  const v = s(current);
  if (!v) return { to: "New", reopen: false };
  if (REOPENED_BY_INTAKE_STAGES.some((x) => x.toLowerCase() === v.toLowerCase())) return { to: "New", reopen: true };
  return null;
}

/**
 * Bell 1 — a new Service intake from a popup / Add to Service. `answered` = the intake keys this
 * request WROTE on the customer (nothing written → no bell). `billToType` / `intakeChannel` =
 * the job's or estimate's (a partner or Internal work order → no bell). `record` = what the popup made:
 * { type: "job" | "estimate" | "customer", id, number? } — the bell opens it.
 * @returns the notifier's result, or a skip with `reason` ("no_answers" means: not an intake).
 */
export async function alertNewIntake({ notifier, sfQuery, tenantId, customer, record, answered = [], billToType = null, intakeChannel = null, actorUserSfId = null, exceptUserSfIds = [], now = new Date() }) {
  const notIntake = intakeSkipReason({ customer, record, answered, billToType, intakeChannel });
  if (notIntake) return SKIP(notIntake);
  const type = record?.type === "job" || record?.type === "estimate" ? record.type : "customer";
  const id = type === "customer" ? customer.Id : s(record?.id);
  const name = customerLabel(customer);
  const number = s(record?.number);
  const assigned = !!s(customer.Assigned_To__c);
  return notifyIntakeAudience({
    notifier,
    sfQuery,
    tenantId,
    exceptUserSfIds: [actorUserSfId, ...exceptUserSfIds],
    category: SERVICE_NEW_INTAKE_CATEGORY,
    kind: "intake",
    title: `New Service intake: ${name}`,
    body: `${number ? `${number} — ` : ""}${assigned ? "someone is in Assigned To." : "nobody is assigned yet."}`,
    url: type === "customer" ? recordPath("servicecustomer", customer.Id) : recordPath(type, id),
    recordType: type === "customer" ? "customer" : type,
    recordSfId: id,
    // One bell per request: the job / estimate it made, or (Add to Service) the customer per minute.
    dedupeKey: type === "customer" ? `service_new_intake:${customer.Id}:customer:${now.toISOString().slice(0, 16)}` : `service_new_intake:${customer.Id}:${id}`,
  });
}

/**
 * Bell 2. `reason` is "created" | "unarchived". `billToType` = the job's / estimate's when a
 * popup made one (a partner work order → no bell; D-074 am. 6). Returns the notifier's result (or a skip).
 * Guarded: a notifier failure is logged, never thrown. The dedupe key keeps its pre-2026-12-15
 * `service_intake:unassigned:` prefix so a replay across the change never rings twice.
 */
export async function alertUnassignedCustomer({ notifier, sfQuery, tenantId, customer, reason = "created", billToType = null, actorUserSfId = null, now = new Date() }) {
  if (isPartnerWorkOrder(billToType)) return SKIP("partner_work_order"); // D-074 am. 6
  if (!notifier || !customer?.Id || s(customer.Assigned_To__c)) return SKIP("assigned");
  const name = customerLabel(customer);
  const title = reason === "unarchived" ? `${name} is back in Service — nobody assigned` : `New Service customer — nobody assigned`;
  const body = reason === "unarchived" ? `${name} was un-archived and has no one in Assigned To.` : `${name} was added with no one in Assigned To.`;
  return notifyIntakeAudience({
    notifier,
    sfQuery,
    tenantId,
    exceptUserSfIds: [actorUserSfId],
    category: SERVICE_NEW_CUSTOMER_CATEGORY,
    kind: "customer_unassigned",
    title,
    body,
    url: recordPath("servicecustomer", customer.Id), // the Service view (2026-10-07) — the alert is about service
    recordType: "customer",
    recordSfId: customer.Id,
    dedupeKey: `service_intake:unassigned:${customer.Id}:${reason}:${now.toISOString().slice(0, 16)}`,
  });
}

/**
 * Bell 3. `assignedToSfId` is the Sundial_User__c now in Assigned To; the actor assigning
 * themselves hears nothing (they just did it). Always on (`service_intake`, no switch).
 */
export async function alertAssigned({ notifier, tenantId, customer, assignedToSfId, actorUserSfId = null, actorName = null, now = new Date() }) {
  try {
    if (!notifier || !customer?.Id || !s(assignedToSfId)) return SKIP("no_assignee");
    if (assignedToSfId === actorUserSfId) return SKIP("self");
    const name = customerLabel(customer);
    return await notifier.toUsers({
      tenantId,
      userSfIds: [assignedToSfId],
      category: SERVICE_INTAKE_CATEGORY,
      kind: "customer_assigned",
      title: `${name} was assigned to you`,
      body: actorName ? `${actorName} put you in Assigned To on this Service customer.` : "You are now in Assigned To on this Service customer.",
      url: recordPath("servicecustomer", customer.Id), // the Service view (2026-10-07) — the alert is about service
      recordType: "customer",
      recordSfId: customer.Id,
      dedupeKey: `service_intake:assigned:${customer.Id}:${assignedToSfId}:${now.toISOString().slice(0, 16)}`,
    });
  } catch (e) {
    console.error("service intake alert (assigned) threw:", e?.message || e);
    return SKIP("threw");
  }
}
