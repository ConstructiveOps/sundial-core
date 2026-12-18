// sundial-service-board — the dispatch board's backend (D-072, docs/dispatch-board-design.md).
//
//   GET   /service/board?from=<iso>&to=<iso>     techs + the calls in the window + the
//                                                 unscheduled tray, in one read
//   GET   /service/jobs/{id}/calls               one job's calls (the job page's card)
//   POST  /service/jobs/{id}/calls               schedule a tech onto a job (tray drop)
//   PATCH /service/calls/{id}                    move / resize / reassign / status / notes
//   POST  /service/calls/{id}/cancel             { reason } → Cancelled
//   GET   /service/jobs/{id}/photos              the job's photos grouped by call, each with thumbUrl
//   POST  /service/jobs/{id}/photos/thumbs       the thumbnail backfill, in ~20 s rounds (2026-10-22)
//   /service/tech/*                              the technician app — see tech.js
//
// A service call is ONE tech × ONE appointment on a job (D-072). Multi-tech jobs are
// parallel calls under the same job, so "add a tech" is just another POST.
//
// ALWAYS FRESH. Scheduling commits read Salesforce directly (caching-architecture.md's
// always-fresh list) — the board must never move a block based on a stale cache row.
// The board READ is fresh too: 7 techs × ~10 calls a day is a trivial query, and a
// dispatcher who moves a block and sees it snap back because the cache lagged will
// stop trusting the board on day one.
//
// CONCURRENCY (design §4): optimistic, the server is the referee. Every board mutation
// may carry `baseModstamp` (the SystemModstamp the block was rendered from); a fresh
// read that disagrees is a 409 CALL_CONFLICT carrying the current state, and nothing
// is written. Beth is the only full-time dispatcher — conflicts are rare, but a
// silently clobbered move is the one thing this board must never do.
//
// JOB STATUS FOLLOWS THE CALLS (the only automation here, all in one place):
//   first call scheduled          job New/Triaging/Remote Inv./Ready/Awaiting Parts → Scheduled
//   a call goes In Progress       job Scheduled → In Progress
//   last open call Complete       job In Progress/Scheduled → Awaiting Office Review
//   last open call Cancelled /    job Scheduled / In Progress → Ready to Schedule
//     taken off the schedule        (In Progress with a Complete call → Awaiting Office Review)
//   a call moved off today        job In Progress → Scheduled, only if nobody clocked in
//   a tech reopens a Complete     job Awaiting Office Review → In Progress
//   (the call's day itself, Scheduled → In Progress, is the notify sweep's "day_of")
// One table for this Lambda and the sweep: lib/job-status.js nextJobStatus.
// Nothing else on the job is touched; anything more opinionated is a per-tenant rule
// added on request (D-072 rule 5).
//
// After every write: activity row (best-effort), cache rows flagged stale, one
// Realtime broadcast on tenant:{tenantId}:sundial_service:list so other open boards
// patch themselves, and — when the dispatcher asked — a customer email with the window
// (SMS when Twilio lands). None of those can fail the write.
//
// TENANT ISOLATION: tenantId only from resolveIdentity; every read is Client__c-bound;
// cross-tenant ids are 404. Dependencies are injectable (createHandler) for test.js.

import { resolveIdentity as realResolveIdentity } from "../../lib/identity.js";
import {
  sfQuery as realSfQuery,
  sfCreateRecord as realSfCreateRecord,
  sfUpdateRecord as realSfUpdateRecord,
  soqlEscapeString,
} from "../../lib/salesforce.js";
import { getSupabaseClient as realGetSupabaseClient } from "../../lib/supabase.js";
import { sendEmail as realSendEmail, isEmailConfigured as realIsEmailConfigured } from "../../lib/email.js";
import { broadcast as realBroadcast, recordChannel } from "../../lib/realtime.js";
import { alwaysEnforcedAccess, assertAction } from "../../lib/access-enforce.js";
import { EVENTS, recordActivity } from "../../lib/service-activity.js";
import { corsHeaders, normalizeHeaders, jsonResponse, mapIdentityError, parseJsonBody, httpMethod } from "../../lib/http.js";
import { getSecret as realGetSecret } from "../../lib/secrets.js";
import { createSmsSender } from "../../lib/sms-send.js";
import { applyClockEvent, clockFields, createTechHandlers, liveIntervals, parseIntervals, realDeleteObject, realGetObject, realListPhotos, realPresignPut, realPutObject } from "./tech.js";
import { createDayHandlers } from "./day.js";
import { eventOccurrences, MAX_OCCURRENCES, REPEATS } from "./events.js";
import { syncCallNotesToJob } from "./job-notes.js";
import { CATEGORIES, createNotifier, fmtWhen, jobLabel } from "../../lib/notify.js";
import { DEFAULT_JOB_WORDS } from "../../lib/job-noun.js";
import { createTenantSettings } from "../../lib/tenant-settings.js";
import { OPEN_CALL_STATUSES, UNSCHEDULED_JOB_STATUSES, localDay, nextJobStatus } from "../../lib/job-status.js";

export const CALL_SF_OBJECT = "Sundial_Service_Call__c";
export const JOB_SF_OBJECT = "Sundial_Service_Job__c";
export const USER_SF_OBJECT = "Sundial_User__c";
export const CUSTOMER_SF_OBJECT = "Sundial_Customer__c";

const CACHE = Object.freeze({ call: "sundial_service_call_cache", job: "sundial_service_job_cache" });

// "Unscheduled" (2026-09-15): a call that exists before it has a window. It sits in the
// dispatch tray as its own card, keeps its tech / notes, and becomes Scheduled the moment
// a window is set (drop on the board or the schedule form). It is not "open" for the
// job-status rules — a job with only an unscheduled call is still Ready to Schedule.
export const CALL_STATUSES = Object.freeze(["Unscheduled", "Scheduled", "En Route", "In Progress", "Complete", "Cancelled", "No-Show"]);
export const STARTED_CALL_STATUSES = Object.freeze(["In Progress", "Complete"]);
export const SUB_TYPES = Object.freeze(["On-Site", "Remote", "Office Work", "In-Field", "Travel", "Prep"]);

// The open call statuses and the tray's job statuses belong to the job-status rule
// (lib/job-status.js); re-exported so existing imports keep working.
export { OPEN_CALL_STATUSES, UNSCHEDULED_JOB_STATUSES };
const PRIORITY_RANK = { Emergency: 0, High: 1, Standard: 2, Low: 3 };

// Tenant config placeholders (service-workflows.md §12): default block length, the
// hours the board shows, the timezone customer emails are written in.
export const DEFAULTS = Object.freeze({
  callMinutes: 120,
  maxWindowDays: 42, // the portal's month view is a fixed 6-week grid = 42 days
  timeZone: process.env.SERVICE_TIMEZONE || "America/Phoenix",
  brandName: process.env.SERVICE_BRAND_NAME || "",
});

export const CALL_SELECT =
  "Id, Name, Client__c, Visit_Type__c, Visit_Sub_Type__c, Sundial_Service_Job__c, Tech__c, Scheduled_Start__c, " +
  "Scheduled_End__c, Status__c, Cancel_Reason__c, Actual_Start__c, Actual_End__c, Duration_Minutes__c, Work_Notes__c, " +
  "Private_Notes__c, Geofence_Verified__c, Photos_Count__c, Billable_to_Customer__c, Billable_Hours__c, Bill_Rate__c, " +
  "Clock_Intervals__c, SystemModstamp, CreatedDate, " +
  // Events (2026-10-01): a call with Visit_Type__c = Event, no job — a meeting, training,
  // a warehouse day. The name is what payroll shows as the "customer"; both are optional on
  // any other call. salesforce/service-events-2026-10-01 adds them; the handler strips them
  // from every SELECT until the org has them (see createHandler).
  "Event_Name__c, Event_Details__c, " +
  "Tech__r.First_Name__c, Tech__r.Last_Name__c, " +
  "Sundial_Service_Job__r.Name, Sundial_Service_Job__r.Status__c, Sundial_Service_Job__r.Priority__c, " +
  "Sundial_Service_Job__r.Service_Type__c, Sundial_Service_Job__r.Customer_Name_at_Creation__c, " +
  "Sundial_Service_Job__r.Address_at_Creation__c, Sundial_Service_Job__r.Primary_Phone_at_Creation__c, " +
  // The tray / board search matches on email too (2026-10-09): the job's snapshot, else the
  // customer's current one. (Was in the tech app's TECH_CALL_EXTRA; moved here, never twice.)
  "Sundial_Service_Job__r.Primary_Email_at_Creation__c, Sundial_Service_Job__r.Sundial_Customer__r.Primary_Email__c, " +
  "Sundial_Service_Job__r.Bill_To_Type__c, Sundial_Service_Job__r.Sundial_Customer__c, " +
  // The hover card + the invoice border on the dispatch board (2026-09-23).
  "Sundial_Service_Job__r.Issue_Description__c, Sundial_Service_Job__r.Payment_Status__c, " +
  // The office's remote diagnosis on the card (2026-10-16): read here, saved through the
  // job's own write (PATCH /sf/job/{id}), as the job page does — no board write route.
  "Sundial_Service_Job__r.Initial_Remote_Diagnosis__c";

export const INVOICE_SF_OBJECT = "Sundial_Service_Invoice__c";

/**
 * Where the job's money stands, for the card's border (2026-09-23): `not_invoiced` (red),
 * `invoiced` (issued, not yet sent — amber), `sent` (amber), `paid` (green). The job's own
 * status (`settleMoney` moves it Invoiced ↔ Paid) and Payment_Status__c answer without an
 * invoice row in hand; the live invoice's status, when the board looked it up, says
 * whether it went out. Void invoices are not live and are never passed here.
 */
export function invoiceStateFor({ jobStatus, paymentStatus, invoiceStatus }) {
  if (jobStatus === "Paid" || paymentStatus === "Paid" || invoiceStatus === "Paid") return "paid";
  if (invoiceStatus === "Sent" || invoiceStatus === "Partially Paid") return "sent";
  if (invoiceStatus === "Issued" || invoiceStatus === "Draft" || jobStatus === "Invoiced") return "invoiced";
  return "not_invoiced";
}

export const JOB_SELECT =
  "Id, Name, Client__c, Status__c, Priority__c, Service_Type__c, Customer_Name_at_Creation__c, Address_at_Creation__c, " +
  "Primary_Phone_at_Creation__c, Primary_Email_at_Creation__c, Issue_Description__c, Sundial_Customer__c, Estimate__c, " +
  "Estimate_Total__c, Bill_To_Type__c, Customer_Summary__c, Geocode_Lat__c, Geocode_Lon__c, Geocode_Status__c, CreatedDate, SystemModstamp, " +
  "Sundial_Customer__r.Primary_Email__c";

const SF_ID_RE = /^[a-zA-Z0-9]{15,18}$/;

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------
const strOrNull = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};
const isoOrNull = (v) => {
  const s = strOrNull(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
/**
 * The board's grid is 15 minutes (2026-10-09). A start / end that is not on a quarter hour —
 * a hand-typed 10:07 through the API — is rounded to the NEAREST quarter hour (10:07 → 10:00,
 * 10:08 → 10:15) before it reaches Salesforce. The portal never sends one. Every UTC quarter
 * hour is a Phoenix quarter hour, so rounding in UTC is rounding on the wall clock.
 */
export const SLOT_MS = 15 * 60000;
export const snapToSlot = (iso) => (iso ? new Date(Math.round(Date.parse(iso) / SLOT_MS) * SLOT_MS).toISOString() : iso);
/** The email a card can be searched by: the job's snapshot, else the customer's current one. */
export const jobEmail = (job) => strOrNull(job?.Primary_Email_at_Creation__c) ?? strOrNull(job?.Sundial_Customer__r?.Primary_Email__c);
/** SOQL datetime literal: unquoted, no fractional seconds (Salesforce rejects millis). */
export const soqlDateTime = (iso) => new Date(iso).toISOString().replace(/\.\d{3}Z$/, "Z");
const techName = (r) => [r?.First_Name__c, r?.Last_Name__c].filter(Boolean).join(" ").trim() || r?.Email__c || r?.Id || null;

/**
 * The board shape of one call — what the portal renders and what the broadcast carries.
 * `invoiceByJob` (the board read only) maps job id → the live invoice's status; a
 * broadcast of one call derives the state from the job alone, which is right whenever
 * the job's status has settled (Invoiced / Paid) and "not invoiced" otherwise.
 */
/** An event is a call with no job: Visit_Type__c = Event (2026-10-01). */
export const isEventCall = (c) => c?.Visit_Type__c === "Event";
export { callSubject } from "./day.js";

export function callToBoard(c, invoiceByJob = null) {
  const job = c.Sundial_Service_Job__r || {};
  const invoiceStatus = invoiceByJob?.get?.(c.Sundial_Service_Job__c) ?? null;
  const event = isEventCall(c);
  return {
    id: c.Id,
    number: c.Name ?? null,
    // An event wears the job's clothes so every card, list and report shows it without
    // special cases: jobNumber "Event", the name as the customer, the details as the issue.
    isEvent: event,
    eventName: event ? c.Event_Name__c ?? null : null,
    eventDetails: event ? c.Event_Details__c ?? null : null,
    jobId: c.Sundial_Service_Job__c ?? null,
    jobNumber: event ? "Event" : job.Name ?? null,
    jobStatus: job.Status__c ?? null,
    customerId: job.Sundial_Customer__c ?? null,
    customerName: event ? c.Event_Name__c ?? null : job.Customer_Name_at_Creation__c ?? null,
    address: job.Address_at_Creation__c ?? null,
    phone: job.Primary_Phone_at_Creation__c ?? null,
    customerEmail: event ? null : jobEmail(job),
    issueDescription: event ? c.Event_Details__c ?? null : job.Issue_Description__c ?? null,
    remoteDiagnosis: event ? null : job.Initial_Remote_Diagnosis__c ?? null,
    paymentStatus: job.Payment_Status__c ?? null,
    invoiceStatus,
    invoiceState: invoiceStateFor({ jobStatus: job.Status__c ?? null, paymentStatus: job.Payment_Status__c ?? null, invoiceStatus }),
    priority: job.Priority__c ?? null,
    serviceType: job.Service_Type__c ?? null,
    billToType: job.Bill_To_Type__c ?? null,
    techId: c.Tech__c ?? null,
    techName: c.Tech__r ? techName(c.Tech__r) : null,
    visitType: c.Visit_Type__c ?? null,
    subType: c.Visit_Sub_Type__c ?? null,
    start: c.Scheduled_Start__c ?? null,
    end: c.Scheduled_End__c ?? null,
    status: c.Status__c ?? null,
    cancelReason: c.Cancel_Reason__c ?? null,
    actualStart: c.Actual_Start__c ?? null,
    actualEnd: c.Actual_End__c ?? null,
    durationMinutes: c.Duration_Minutes__c ?? null,
    workNotes: c.Work_Notes__c ?? null,
    privateNotes: c.Private_Notes__c ?? null,
    billable: c.Billable_to_Customer__c === true,
    billableHours: c.Billable_Hours__c ?? null,
    billRate: c.Bill_Rate__c ?? null,
    // The clock as the office sees it on the job page (2026-09-19): every live interval
    // with the phone's GPS at each tap, plus the geofence tag. Removed intervals stay in
    // the correction dialog (GET /clock) — this is the plain reading, not the audit.
    clockLog: clockSummary(c),
    createdAt: c.CreatedDate ?? null,
    modstamp: c.SystemModstamp ?? null,
  };
}

/** { intervals: [{ kind, in, arrived, out, gps: { in, arrived, out } }], geofenceVerified } */
export function clockSummary(c) {
  const live = liveIntervals(parseIntervals(c.Clock_Intervals__c));
  return {
    intervals: live.map((i) => ({
      kind: i.kind ?? (i.arrived ? "on_site" : "en_route"),
      in: i.in,
      arrived: i.arrived ?? null,
      out: i.out ?? null,
      gps: { in: i.in_gps ?? null, arrived: i.arrived_gps ?? null, out: i.out_gps ?? null },
    })),
    geofenceVerified: c.Geofence_Verified__c === true,
  };
}

/** The tray shape of one unscheduled job. */
export function jobToTray(j, now) {
  const created = j.CreatedDate ? Date.parse(j.CreatedDate) : NaN;
  return {
    jobId: j.Id,
    jobNumber: j.Name ?? null,
    status: j.Status__c ?? null,
    priority: j.Priority__c ?? null,
    serviceType: j.Service_Type__c ?? null,
    customerId: j.Sundial_Customer__c ?? null,
    customerName: j.Customer_Name_at_Creation__c ?? null,
    address: j.Address_at_Creation__c ?? null,
    phone: j.Primary_Phone_at_Creation__c ?? null,
    customerEmail: jobEmail(j),
    issue: j.Issue_Description__c ?? null,
    estimateTotal: j.Estimate_Total__c ?? null,
    ageDays: Number.isFinite(created) ? Math.max(0, Math.floor((now.getTime() - created) / 86400000)) : null,
    defaultDurationMin: DEFAULTS.callMinutes,
  };
}

/** Tray order: emergencies first, then by how long the job has waited. */
export function sortTray(rows) {
  return [...rows].sort((a, b) => {
    const pa = PRIORITY_RANK[a.priority] ?? 9;
    const pb = PRIORITY_RANK[b.priority] ?? 9;
    if (pa !== pb) return pa - pb;
    return (b.ageDays ?? 0) - (a.ageDays ?? 0);
  });
}

/**
 * Which users are techs. A user marked Technician, or anyone whose home department
 * is Service, so a working manager (Larry) rides the board too. Until the tenant has
 * marked anyone, every active user is a column — an empty board on day one would look
 * broken, and the dispatcher can still schedule.
 */
export function pickTechs(users) {
  // The explicit list wins (2026-09-30, Harmon's "these seven, in this order"): once any
  // active user has Dispatch_Board__c ticked, the board is exactly the ticked users in
  // Dispatch_Order__c (blank after the numbered, then by last name — the query's order).
  // Not tied to the access level: an Admin field manager stays a column, an office worker
  // in the Service department comes off, a "Subcontractors" placeholder can be a column.
  const ticked = users.filter((u) => u.Dispatch_Board__c === true);
  if (ticked.length) {
    const order = (u) => (u.Dispatch_Order__c == null || u.Dispatch_Order__c === "" ? Number.POSITIVE_INFINITY : Number(u.Dispatch_Order__c));
    const sorted = ticked.map((u, i) => ({ u, i })).sort((a, b) => order(a.u) - order(b.u) || a.i - b.i).map((x) => x.u);
    return { source: "dispatch-board", techs: sorted.map((u) => ({ id: u.Id, name: techName(u), level: u.Access_Level__c ?? null })) };
  }
  const marked = users.filter((u) => u.Access_Level__c === "Technician" || u.Default_Department__c === "Service");
  const chosen = marked.length ? marked : users;
  return {
    source: marked.length ? "technicians" : "all-users",
    techs: chosen.map((u) => ({ id: u.Id, name: techName(u), level: u.Access_Level__c ?? null })),
  };
}

/** Human window in the tenant's timezone, for the customer email. */
export function formatWindow(startIso, endIso, timeZone = DEFAULTS.timeZone) {
  const s = new Date(startIso);
  const e = new Date(endIso);
  const day = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "long", day: "numeric" }).format(s);
  const t = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
  // Newer ICU puts a narrow no-break space before AM/PM; plain spaces read the same
  // in every mail client and keep the string stable across Node versions.
  return `${day}, ${t.format(s)} – ${t.format(e)}`.replace(/\u202f/g, " ");
}

export function buildAppointmentEmail({ kind, jobNumber, customerName, window, techFirstName, brandName, reason, words = DEFAULT_JOB_WORDS }) {
  const who = brandName ? ` from ${brandName}` : "";
  const first = customerName ? customerName.split(" ")[0] : "there";
  let subject;
  let body;
  if (kind === "cancelled") {
    subject = `Your service appointment${who} has been cancelled`;
    body = `Hi ${first},\n\nYour service appointment (${window}) has been cancelled${reason ? ` — ${reason}` : ""}. We'll be in touch to reschedule.`;
  } else {
    subject = `${kind === "updated" ? "Updated: your" : "Your"} service appointment${who} — ${window}`;
    body = `Hi ${first},\n\n${kind === "updated" ? "Your service appointment has been updated. " : ""}${
      techFirstName ? `${techFirstName} is scheduled to visit ` : "A technician is scheduled to visit "
    }on ${window}.${jobNumber ? ` (${words.noun} ${jobNumber})` : ""}\n\nIf that time no longer works, just reply to this email or give us a call.`;
  }
  const html = `<p>${body.replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>")}</p>`;
  return { subject, text: body, html };
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
const ROUTES = [
  ["GET", /^\/service\/board\/?$/, "board"],
  ["GET", /^\/service\/jobs\/([^/]+)\/calls\/?$/, "jobCalls"],
  ["POST", /^\/service\/jobs\/([^/]+)\/calls\/?$/, "createCall"],
  ["POST", /^\/service\/events\/?$/, "createEvent"], // a meeting / training / warehouse day on the board (2026-10-01)
  ["PATCH", /^\/service\/calls\/([^/]+)\/?$/, "patchCall"],
  ["POST", /^\/service\/calls\/([^/]+)\/cancel\/?$/, "cancelCall"],
  ["POST", /^\/service\/calls\/([^/]+)\/unschedule\/?$/, "unscheduleCall"],
  // The office's time corrections (tech.js — same clock engine as the phone).
  ["GET", /^\/service\/calls\/([^/]+)\/clock\/?$/, "clockGet"],
  ["POST", /^\/service\/calls\/([^/]+)\/clock\/?$/, "clockCorrect"],
  // The job's photos (2026-09-18): the office reads + adds at the top level; a tech reads.
  ["GET", /^\/service\/jobs\/([^/]+)\/photos\/?$/, "jobPhotos"],
  ["POST", /^\/service\/jobs\/([^/]+)\/photos\/confirm\/?$/, "jobPhotoConfirm"],
  ["POST", /^\/service\/jobs\/([^/]+)\/photos\/thumbs\/?$/, "jobPhotoThumbs"], // the thumbnail backfill (2026-10-22) — before "photos"
  ["POST", /^\/service\/jobs\/([^/]+)\/photos\/?$/, "jobPhotoPresign"],
  ["DELETE", /^\/service\/jobs\/([^/]+)\/photos\/?$/, "jobPhotoDelete"],
  ["GET", /^\/service\/tech\/jobs\/([^/]+)\/photos\/?$/, "techJobPhotos"],
  ["GET", /^\/service\/tech\/jobs\/([^/]+)\/files\/?$/, "techJobFiles"],
  // The techs' last clocked spots for the dispatch map, and the Admin payroll report (day.js, D-076).
  ["GET", /^\/service\/techs\/locations\/?$/, "techLocations"],
  ["GET", /^\/service\/payroll\/?$/, "payroll"],
  // The office fixes a tech's day clock from the Payroll tab (2026-10-12).
  ["POST", /^\/service\/payroll\/day\/?$/, "payrollDayCorrect"],
  // One call as the board sees it (2026-10-12): the Payroll tab's Fix time opens the clock editor from here.
  ["GET", /^\/service\/calls\/([^/]+)\/?$/, "callGet"],
  // The technician app (tech.js). Order matters: "photos/confirm" before "photos", "day/start" before "day".
  ["POST", /^\/service\/tech\/day\/start\/?$/, "techDayStart"],
  ["POST", /^\/service\/tech\/day\/end\/?$/, "techDayEnd"],
  ["POST", /^\/service\/tech\/day\/note\/?$/, "techDayNote"],
  ["GET", /^\/service\/tech\/day\/?$/, "techDay"],
  ["GET", /^\/service\/tech\/schedule\/?$/, "techSchedule"], // every tech's day, read-only (2026-09-29)
  ["GET", /^\/service\/tech\/timecard\/?$/, "techTimecard"], // my own week (day.js, 2026-09-29)
  ["GET", /^\/service\/tech\/price-book\/?$/, "techPriceBook"],
  ["GET", /^\/service\/tech\/jobs\/?$/, "techJobs"],
  ["GET", /^\/service\/tech\/jobs\/([^/]+)\/?$/, "techJob"],
  ["GET", /^\/service\/tech\/estimates\/?$/, "techEstimates"],
  ["GET", /^\/service\/tech\/estimates\/([^/]+)\/?$/, "techEstimate"],
  ["GET", /^\/service\/tech\/customers\/?$/, "techCustomers"],
  ["GET", /^\/service\/tech\/customers\/([^/]+)\/?$/, "techCustomer"],
  ["GET", /^\/service\/tech\/calls\/([^/]+)\/?$/, "techCall"],
  ["POST", /^\/service\/tech\/calls\/([^/]+)\/status\/?$/, "techStatus"],
  ["POST", /^\/service\/tech\/calls\/([^/]+)\/notes\/?$/, "techNote"],
  ["POST", /^\/service\/tech\/calls\/([^/]+)\/checklist\/?$/, "techChecklist"],
  ["POST", /^\/service\/tech\/calls\/([^/]+)\/photos\/confirm\/?$/, "techPhotoConfirm"],
  ["POST", /^\/service\/tech\/calls\/([^/]+)\/photos\/?$/, "techPhotoPresign"],
  ["GET", /^\/service\/tech\/calls\/([^/]+)\/photos\/?$/, "techPhotos"],
  ["DELETE", /^\/service\/tech\/calls\/([^/]+)\/photos\/?$/, "techPhotoDelete"],
  ["POST", /^\/service\/tech\/jobs\/([^/]+)\/summary\/?$/, "techJobSummary"],
];
export function matchRoute(method, path) {
  const p = (path || "").replace(/^\/[^/]+(?=\/service\/)/, "");
  for (const [m, re, name] of ROUTES) {
    if (m !== method) continue;
    const hit = p.match(re);
    if (hit) return { name, params: hit.slice(1).map((x) => decodeURIComponent(x)) };
  }
  return null;
}
const ACTION_FOR = Object.freeze({
  board: "service.board.read",
  jobCalls: "service.board.read",
  createCall: "service.call.write",
  createEvent: "service.call.write",
  patchCall: "service.call.write",
  cancelCall: "service.call.write",
  unscheduleCall: "service.call.write",
  clockGet: "service.board.read",
  clockCorrect: "service.call.write",
  jobPhotos: "service.board.read",
  jobPhotoPresign: "files.job.upload",
  jobPhotoConfirm: "files.job.upload",
  jobPhotoThumbs: "files.job.upload", // the office's backfill; writes only under SUNDIAL/_cache/
  jobPhotoDelete: "files.job.delete",
  techJobPhotos: "service.tech.read",
  techJobFiles: "service.tech.read",
  techDay: "service.tech.self",
  techDayStart: "service.tech.self",
  techDayEnd: "service.tech.self",
  techDayNote: "service.tech.self",
  techTimecard: "service.tech.self",
  techSchedule: "service.tech.read",
  techLocations: "service.board.read",
  payroll: "service.payroll.read", // Admin / Executive only (lib/access.js ACTION_LEVELS)
  payrollDayCorrect: "service.payroll.write", // Admin / Executive only
  callGet: "service.board.read",
  techPriceBook: "service.tech.self",
  techCall: "service.tech.self",
  techStatus: "service.tech.self",
  techNote: "service.tech.self",
  techChecklist: "service.tech.self",
  techPhotoConfirm: "service.tech.self",
  techPhotoPresign: "service.tech.self",
  techPhotos: "service.tech.self",
  techPhotoDelete: "service.tech.self",
  techJobSummary: "service.tech.self",
  // Read-only, tenant-wide (2026-09-16).
  techJobs: "service.tech.read",
  techJob: "service.tech.read",
  techEstimates: "service.tech.read",
  techEstimate: "service.tech.read",
  techCustomers: "service.tech.read",
  techCustomer: "service.tech.read",
});

function bad(cors, code, message, extra = {}) {
  return jsonResponse(400, cors, { error: "bad_request", code, message, ...extra });
}
function notFound(cors) {
  return jsonResponse(404, cors, { error: "not_found", code: "RECORD_NOT_FOUND" });
}
function sfError(cors, err, where) {
  console.error(`service-board ${where}:`, err?.sfStatus, err?.sfBody || err?.message || err);
  return jsonResponse(502, cors, {
    error: "salesforce_error",
    code: "SALESFORCE_ERROR",
    where,
    message: err?.sfBody ? String(err.sfBody).slice(0, 500) : err?.message || "Salesforce write failed",
  });
}

// ---------------------------------------------------------------------------
// Handler factory
// ---------------------------------------------------------------------------
export function createHandler(deps = {}) {
  // Until salesforce/service-events-2026-10-01 is deployed the org has no Event_* fields: a
  // SELECT that names them is refused outright. Rather than fail every board read, the first
  // such refusal strips the two columns and retries, and every later query goes without them
  // (events then simply cannot be created). Remembered per warm instance; a redeploy re-checks.
  let eventFields = null;
  const rawSfQuery = deps.sfQuery ?? realSfQuery;
  const stripEventFields = (soql) => soql.replace(/Event_Name__c, Event_Details__c, /g, "").replace(/, Event_Name__c, Event_Details__c/g, "");
  async function guardedSfQuery(soql, ...rest) {
    if (eventFields === false) return rawSfQuery(stripEventFields(soql), ...rest);
    try {
      const r = await rawSfQuery(soql, ...rest);
      if (eventFields === null && /Event_Name__c/.test(soql)) eventFields = true;
      return r;
    } catch (e) {
      if (eventFields !== null || !/Event_(Name|Details)__c/.test(String(e?.sfBody ?? e?.message ?? ""))) throw e;
      eventFields = false;
      return rawSfQuery(stripEventFields(soql), ...rest);
    }
  }
  const d = {
    resolveIdentity: realResolveIdentity,
    sfQuery: guardedSfQuery,
    sfCreateRecord: realSfCreateRecord,
    sfUpdateRecord: realSfUpdateRecord,
    getSupabaseClient: realGetSupabaseClient,
    sendEmail: realSendEmail,
    isEmailConfigured: realIsEmailConfigured,
    broadcast: realBroadcast,
    getSecret: realGetSecret,
    fetchUrl: (url, init) => fetch(url, { signal: AbortSignal.timeout(8000), ...(init || {}) }),
    sendSms: undefined, // lib/twilio.js's real send unless a test injects one
    presignPut: realPresignPut,
    listPhotos: realListPhotos,
    deleteObject: realDeleteObject,
    getObject: realGetObject, // photo thumbnails (2026-10-22): read the original…
    putObject: realPutObject, // …and write the ~400 px copy under SUNDIAL/_cache/photo-thumbs/
    now: () => new Date(),
    env: process.env,
    ...deps,
    sfQuery: guardedSfQuery,
  };
  // The tech's "on my way" text goes through the same sender as the office's panel.
  const sms = createSmsSender({ getSecret: d.getSecret, getSupabaseClient: d.getSupabaseClient, sfQuery: d.sfQuery, broadcast: d.broadcast, now: d.now, env: d.env, ...(d.sendSms ? { sendSms: d.sendSms } : {}) });
  // Notifications (D-074): the tech's bell / phone when the office changes their board.
  // Best-effort like every other side effect here; never a reason to fail the write.
  const notifier = d.notifier ?? createNotifier({ getSupabaseClient: d.getSupabaseClient, getSecret: d.getSecret, broadcast: d.broadcast, now: d.now, env: d.env });
  // THE COMPANY NAME IN CUSTOMER TEXTS AND APPOINTMENT EMAILS (D-078). SERVICE_BRAND_NAME
  // (DEFAULTS.brandName) is one value per Lambda and it is the PRIMARY tenant's name: the
  // primary tenant gets exactly that, with nothing new read. Any other tenant gets the
  // companyName of its own block in Secrets Manager `sundial/brand` (lib/tenant-settings.js),
  // or none — never "… from <the primary tenant>" on a text to somebody else's customer.
  const tenantSettings = d.tenantSettings ?? createTenantSettings({ getSecret: d.getSecret, env: d.env });
  const brandNameFor = async (ctx) => (await tenantSettings.companyNameFor(ctx?.tenantSlug, DEFAULTS.brandName)) || "";
  // What this tenant calls a service job in what people read (2026-12-18, lib/job-noun.js) —
  // "Job" unless its sundial/brand block says otherwise (Harmon: "Work Order"). Read only on
  // the paths that print the word; never a reason to fail one.
  const wordsFor = async (ctx) => {
    try {
      return await tenantSettings.jobWordsFor(ctx?.tenantSlug);
    } catch {
      return DEFAULT_JOB_WORDS;
    }
  };
  /**
   * Tell a tech about their call. kind: scheduled | moved | reassigned_away | cancelled.
   * The dedupe key carries the call's modstamp-ish `stamp` so a genuine second move rings
   * again while a retried request does not.
   */
  async function notifyTech(ctx, { kind, techId, call, job, stamp, suffix = "" }) {
    if (!techId) return;
    const when = call?.Scheduled_Start__c ? fmtWhen(call.Scheduled_Start__c, DEFAULTS.timeZone) : null;
    const label = (isEventCall(call) ? `Event · ${call.Event_Name__c ?? ""}`.trim() : jobLabel(job ?? call?.Sundial_Service_Job__r, await wordsFor(ctx))) + suffix;
    const title =
      kind === "scheduled" ? `New call${when ? ` ${when}` : ""}: ${label}` :
      kind === "moved" ? `Moved to ${when ?? "a new time"}: ${label}` :
      kind === "reassigned_away" ? `Taken off your board: ${label}` :
      `Cancelled${when ? ` (${when})` : ""}: ${label}`;
    await notifier.toUsers({
      tenantId: ctx.tenantId,
      userSfIds: [techId],
      category: CATEGORIES.SCHEDULE,
      kind,
      title,
      body: [job?.Address_at_Creation__c ?? call?.Sundial_Service_Job__r?.Address_at_Creation__c, kind === "cancelled" && call?.Cancel_Reason__c ? `Reason: ${call.Cancel_Reason__c}` : null].filter(Boolean).join(" · ") || null,
      url: kind === "reassigned_away" || kind === "cancelled" ? "/tech" : `/tech/calls/${call.Id}`,
      recordType: "servicecall",
      recordSfId: call?.Id ?? null,
      dedupeKey: `schedule:${kind}:${call?.Id}:${techId}:${stamp ?? ""}`,
    });
  }

  // --- side effects, all best-effort ---------------------------------------------
  async function markStale(table, ids, tenantId) {
    const list = (ids || []).filter(Boolean);
    if (!list.length) return;
    try {
      const supabase = await d.getSupabaseClient();
      const { error } = await supabase.from(table).update({ is_stale: true }).in("sf_id", list).eq("client_sf_id", tenantId);
      if (error) console.error(`cache stale-flag error (${table}):`, error.message);
    } catch (e) {
      console.error(`cache stale-flag threw (${table}):`, e?.message || String(e));
    }
  }
  async function act(ctx, entry) {
    return recordActivity(d.getSupabaseClient, {
      tenantId: ctx.tenantId,
      tenantSlug: ctx.tenantSlug,
      actor: ctx.actor,
      at: d.now().toISOString(),
      ...entry,
    });
  }
  async function announce(ctx, payload) {
    try {
      await d.broadcast(recordChannel(ctx.tenantId, "sundial_service", "list"), "board", { at: d.now().toISOString(), ...payload });
    } catch (e) {
      console.error("board broadcast threw:", e?.message || String(e));
    }
  }
  /** Email the customer about a scheduled/updated/cancelled window. Returns { notified, detail }. */
  async function notifyCustomer(ctx, { kind, job, call, tech, reason }) {
    if (!d.isEmailConfigured()) return { notified: false, detail: "EMAIL_FROM is not set on this Lambda (SES not wired)." };
    let email = strOrNull(job?.Primary_Email_at_Creation__c);
    if (!email && job?.Sundial_Customer__c) {
      try {
        const rows = await d.sfQuery(
          `SELECT Id, Primary_Email__c FROM ${CUSTOMER_SF_OBJECT} WHERE Id = '${soqlEscapeString(job.Sundial_Customer__c)}' ` +
            `AND Client__c = '${soqlEscapeString(ctx.tenantId)}' LIMIT 1`
        );
        email = strOrNull(rows?.[0]?.Primary_Email__c);
      } catch (e) {
        console.error("notify: customer lookup failed:", e?.message || e);
      }
    }
    if (!email) return { notified: false, detail: "The customer has no email address on file." };
    const msg = buildAppointmentEmail({
      kind,
      jobNumber: job?.Name,
      customerName: job?.Customer_Name_at_Creation__c,
      window: formatWindow(call.Scheduled_Start__c, call.Scheduled_End__c),
      techFirstName: tech?.First_Name__c ?? null,
      brandName: await brandNameFor(ctx),
      reason,
      words: await wordsFor(ctx),
    });
    const sent = await d.sendEmail({ to: email, subject: msg.subject, text: msg.text, html: msg.html });
    return sent.ok ? { notified: true, detail: null, recipient: email } : { notified: false, detail: `Email failed: ${sent.error}` };
  }

  // --- tenant-scoped reads --------------------------------------------------------
  async function loadJob(id, tenantId) {
    if (!SF_ID_RE.test(id || "")) return null;
    const rows = await d.sfQuery(
      `SELECT ${JOB_SELECT} FROM ${JOB_SF_OBJECT} WHERE Id = '${soqlEscapeString(id)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
    );
    return rows?.[0] ?? null;
  }
  async function loadCall(id, tenantId) {
    if (!SF_ID_RE.test(id || "")) return null;
    const rows = await d.sfQuery(
      `SELECT ${CALL_SELECT} FROM ${CALL_SF_OBJECT} WHERE Id = '${soqlEscapeString(id)}' AND Client__c = '${soqlEscapeString(tenantId)}' LIMIT 1`
    );
    return rows?.[0] ?? null;
  }
  async function loadTech(id, tenantId) {
    if (!SF_ID_RE.test(id || "")) return null;
    const rows = await d.sfQuery(
      `SELECT Id, First_Name__c, Last_Name__c, Email__c, Access_Level__c, Default_Department__c FROM ${USER_SF_OBJECT} ` +
        `WHERE Id = '${soqlEscapeString(id)}' AND Client__c = '${soqlEscapeString(tenantId)}' AND Active__c = true LIMIT 1`
    );
    return rows?.[0] ?? null;
  }
  // Whether the org has the two dispatch-board fields (salesforce/dispatch-board-2026-09-30).
  // Remembered per warm instance; a redeploy re-checks. Before the package lands the board
  // keeps its old rule rather than failing on an unknown field.
  let dispatchFields = null;
  async function loadTechs(tenantId) {
    const base = `FROM ${USER_SF_OBJECT} WHERE Client__c = '${soqlEscapeString(tenantId)}' AND Active__c = true ORDER BY Last_Name__c, First_Name__c`;
    const cols = "Id, First_Name__c, Last_Name__c, Email__c, Access_Level__c, Default_Department__c";
    let rows = null;
    if (dispatchFields !== false) {
      try {
        rows = await d.sfQuery(`SELECT ${cols}, Dispatch_Board__c, Dispatch_Order__c ${base}`);
        dispatchFields = true;
      } catch (e) {
        if (!/Dispatch_(Board|Order)__c|INVALID_FIELD/i.test(String(e?.sfBody ?? e?.message ?? ""))) throw e;
        dispatchFields = false;
      }
    }
    if (rows === null) rows = await d.sfQuery(`SELECT ${cols} ${base}`);
    return pickTechs(rows || []);
  }
  /** job id → the live (non-void) invoice's status, for the jobs given. Never throws. */
  async function loadInvoiceStatuses(tenantId, jobIds) {
    const ids = [...new Set((jobIds || []).filter((id) => SF_ID_RE.test(id || "")))];
    const map = new Map();
    if (!ids.length) return map;
    try {
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        const rows = await d.sfQuery(
          `SELECT Service_Job__c, Status__c FROM ${INVOICE_SF_OBJECT} WHERE Client__c = '${soqlEscapeString(tenantId)}' ` +
            `AND Service_Job__c IN (${chunk.map((id) => `'${soqlEscapeString(id)}'`).join(", ")}) AND Status__c != 'Void' ORDER BY CreatedDate`
        );
        // Several live rows for one job should not happen (one invoice per job, D-072 am. 5); the latest wins.
        for (const r of rows || []) if (r.Service_Job__c) map.set(r.Service_Job__c, r.Status__c ?? null);
      }
    } catch (e) {
      console.error("board: invoice lookup failed:", e?.message || e);
    }
    return map;
  }

  async function loadJobCalls(jobId, tenantId) {
    return (
      (await d.sfQuery(
        `SELECT ${CALL_SELECT} FROM ${CALL_SF_OBJECT} WHERE Sundial_Service_Job__c = '${soqlEscapeString(jobId)}' ` +
          `AND Client__c = '${soqlEscapeString(tenantId)}' ORDER BY Scheduled_Start__c NULLS LAST, CreatedDate`
      )) || []
    );
  }

  /** The job-status automation described in the header. Returns the new status or null. */
  // The DECISION is lib/job-status.js nextJobStatus (one table, shared with the day-of
  // sweep in sundial-notify); this function does the write, the activity row, the stale mark.
  async function settleJobStatus(ctx, job, trigger, callsAfter) {
    const next = nextJobStatus(job.Status__c, trigger, callsAfter, { today: localDay(d.now().toISOString(), DEFAULTS.timeZone), timeZone: DEFAULTS.timeZone });
    if (!next) return null;
    try {
      await d.sfUpdateRecord(JOB_SF_OBJECT, job.Id, { Status__c: next, Status_Changed_At__c: d.now().toISOString() });
    } catch (e) {
      console.error(`job status follow-up failed for ${job.Id}:`, e?.sfBody || e?.message || e);
      return null;
    }
    await act(ctx, {
      event: EVENTS.JOB_UPDATED,
      recordType: "job",
      recordSfId: job.Id,
      jobSfId: job.Id,
      estimateSfId: job.Estimate__c ?? null,
      details: { fields: { Status__c: { from: job.Status__c, to: next } }, via: "dispatch" },
    });
    await markStale(CACHE.job, [job.Id], ctx.tenantId);
    job.Status__c = next;
    return next;
  }

  /** What job-notes.js needs to roll a Complete call's notes onto its job. */
  const notesDeps = { JOB_SF_OBJECT, DEFAULTS, CACHE, EVENTS, markStale, act };

  const H = {
    // --- the board ------------------------------------------------------------
    async board({ ctx, query }) {
      const { tenantId, cors } = ctx;
      const from = isoOrNull(query?.from);
      const to = isoOrNull(query?.to);
      if (!from || !to || Date.parse(to) <= Date.parse(from)) return bad(cors, "WINDOW_INVALID", "from and to must be ISO datetimes with to after from.");
      if (Date.parse(to) - Date.parse(from) > DEFAULTS.maxWindowDays * 86400000) return bad(cors, "WINDOW_TOO_WIDE", `The window is capped at ${DEFAULTS.maxWindowDays} days.`);
      const techFilter = strOrNull(query?.techId);
      if (techFilter && !SF_ID_RE.test(techFilter)) return bad(cors, "TECH_INVALID", "techId must be a Salesforce id.");

      const [{ techs, source }, calls, unscheduled, unscheduledCalls] = await Promise.all([
        loadTechs(tenantId),
        d.sfQuery(
          // Cancelled calls are off the board (2026-10-01, Harmon): they were covering live
          // calls in the same window. They are still on the job page and in the activity.
          `SELECT ${CALL_SELECT} FROM ${CALL_SF_OBJECT} WHERE Client__c = '${soqlEscapeString(tenantId)}' ` +
            `AND Scheduled_Start__c >= ${soqlDateTime(from)} AND Scheduled_Start__c < ${soqlDateTime(to)} AND Status__c != 'Cancelled'` +
            (techFilter ? ` AND Tech__c = '${soqlEscapeString(techFilter)}'` : "") +
            ` ORDER BY Scheduled_Start__c`
        ),
        d.sfQuery(
          `SELECT ${JOB_SELECT} FROM ${JOB_SF_OBJECT} WHERE Client__c = '${soqlEscapeString(tenantId)}' ` +
            `AND Status__c IN (${UNSCHEDULED_JOB_STATUSES.map((s) => `'${s}'`).join(", ")}) ORDER BY CreatedDate LIMIT 200`
        ),
        // Calls created without a window (any date — they have none). Their own tray cards.
        d.sfQuery(
          `SELECT ${CALL_SELECT} FROM ${CALL_SF_OBJECT} WHERE Client__c = '${soqlEscapeString(tenantId)}' ` +
            `AND Status__c = 'Unscheduled'` + (techFilter ? ` AND Tech__c = '${soqlEscapeString(techFilter)}'` : "") + ` ORDER BY CreatedDate LIMIT 200`
        ),
      ]);
      const now = d.now();
      // A job whose next step already exists as an unscheduled call shows as THAT card,
      // not twice.
      const jobsWithCalls = new Set((unscheduledCalls || []).map((c) => c.Sundial_Service_Job__c));
      // The live invoice per job in the window (2026-09-23): one query, void ones left out,
      // so the card's border can say not invoiced / sent / paid. Best-effort: a failed
      // lookup leaves the state to the job's own status.
      const invoiceByJob = await loadInvoiceStatuses(tenantId, [...(calls || []), ...(unscheduledCalls || [])].map((c) => c.Sundial_Service_Job__c));
      return jsonResponse(200, cors, {
        window: { from, to },
        techs,
        techsSource: source,
        calls: (calls || []).map((c) => callToBoard(c, invoiceByJob)),
        unscheduled: sortTray((unscheduled || []).filter((j) => !jobsWithCalls.has(j.Id)).map((j) => jobToTray(j, now))),
        unscheduledCalls: (unscheduledCalls || []).map((c) => callToBoard(c, invoiceByJob)),
        defaults: { callMinutes: DEFAULTS.callMinutes, timeZone: DEFAULTS.timeZone },
      });
    },

    async jobCalls({ ctx, params }) {
      const { tenantId, cors } = ctx;
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      const [calls, { techs }] = await Promise.all([loadJobCalls(job.Id, tenantId), loadTechs(tenantId)]);
      const geocode = job.Geocode_Lat__c != null && job.Geocode_Lon__c != null ? { lat: job.Geocode_Lat__c, lng: job.Geocode_Lon__c, status: job.Geocode_Status__c ?? null } : null;
      return jsonResponse(200, cors, { jobId: job.Id, jobStatus: job.Status__c ?? null, geocode, calls: calls.map(callToBoard), techs, defaults: { callMinutes: DEFAULTS.callMinutes } });
    },

    // --- schedule -------------------------------------------------------------
    async createCall({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const job = await loadJob(params[0], tenantId);
      if (!job) return notFound(cors);
      if (["Closed", "Paid", "Invoiced"].includes(job.Status__c)) {
        return jsonResponse(409, cors, { error: "job_closed", code: "JOB_CLOSED", status: job.Status__c, message: `This ${(await wordsFor(ctx)).lower} is billed or closed; reopen it before scheduling.` });
      }
      const techId = strOrNull(body?.techId);
      const start = snapToSlot(isoOrNull(body?.start));
      const end = snapToSlot(isoOrNull(body?.end)) ?? (start ? new Date(Date.parse(start) + DEFAULTS.callMinutes * 60000).toISOString() : null);
      // `unscheduled: true` (or simply no start) creates the call without a window: it
      // goes to the dispatch tray and is scheduled from there. A tech is optional then.
      const unscheduled = body?.unscheduled === true || !start;
      if (!unscheduled && !techId) return bad(cors, "TECH_REQUIRED", "Pick a technician.");
      if (!unscheduled && Date.parse(end) <= Date.parse(start)) return bad(cors, "WINDOW_INVALID", "end must be after start.");
      const subType = SUB_TYPES.includes(body?.subType) ? body.subType : "On-Site";
      const tech = techId ? await loadTech(techId, tenantId) : null;
      if (techId && !tech) return bad(cors, "TECH_INVALID", "That technician is not an active user in this tenant.");

      const fields = {
        Client__c: tenantId,
        Visit_Type__c: "Service",
        Visit_Sub_Type__c: subType,
        Sundial_Service_Job__c: job.Id,
        Tech__c: tech?.Id ?? null,
        Scheduled_Start__c: unscheduled ? null : start,
        Scheduled_End__c: unscheduled ? null : end,
        Status__c: unscheduled ? "Unscheduled" : "Scheduled",
        Private_Notes__c: strOrNull(body?.privateNotes),
      };
      for (const k of Object.keys(fields)) if (fields[k] === null) delete fields[k];
      let created;
      try {
        created = await d.sfCreateRecord(CALL_SF_OBJECT, fields);
      } catch (e) {
        return sfError(cors, e, "service call create");
      }
      const call = await loadCall(created.id, tenantId);
      await act(ctx, {
        event: EVENTS.SERVICE_CALL_CREATED,
        recordType: "servicecall",
        recordSfId: created.id,
        jobSfId: job.Id,
        estimateSfId: job.Estimate__c ?? null,
        details: { techId: tech?.Id ?? null, techName: tech ? techName(tech) : null, start: unscheduled ? null : start, end: unscheduled ? null : end, subType, unscheduled },
      });
      const calls = await loadJobCalls(job.Id, tenantId);
      const jobStatus = unscheduled ? null : await settleJobStatus(ctx, job, "scheduled", calls);
      await markStale(CACHE.call, [created.id], tenantId);
      let notify = { notified: false, detail: null };
      if (body?.notifyCustomer === true && !unscheduled) notify = await notifyCustomer(ctx, { kind: "scheduled", job, call: call || fields, tech });
      const shaped = call ? callToBoard(call) : { id: created.id, jobId: job.Id, techId: tech?.Id ?? null, start: unscheduled ? null : start, end: unscheduled ? null : end, status: fields.Status__c };
      await announce(ctx, { kind: "call", action: "created", call: shaped, jobStatus: job.Status__c });
      if (tech && !unscheduled) await notifyTech(ctx, { kind: "scheduled", techId: tech.Id, call: call || { Id: created.id, ...fields }, job, stamp: start });
      return jsonResponse(201, cors, { success: true, call: shaped, jobStatus: job.Status__c, jobStatusChanged: jobStatus, ...notify });
    },

    /**
     * An event on the board (2026-10-01, Harmon): a meeting, a training, a warehouse day —
     * anything the techs attend that is not a customer's job. It is a Service Call with
     * Visit_Type__c = Event and no job, one per tech (the same shape as a multi-tech job), so
     * the dispatch board, the phone, the clock and the payroll report all already know how to
     * carry it. No customer, no estimate, no email; the tech hears about it like any call.
     * Payroll shows it as a job called "Event" with the event's name as the customer.
     */
    async createEvent({ ctx, body }) {
      const { tenantId, cors } = ctx;
      const name = strOrNull(body?.name);
      if (!name) return bad(cors, "NAME_REQUIRED", "Give the event a name (it is what the techs and the payroll report see).");
      const details = strOrNull(body?.details);
      const start = snapToSlot(isoOrNull(body?.start));
      if (!start) return bad(cors, "START_REQUIRED", "start must be an ISO datetime.");
      const end = snapToSlot(isoOrNull(body?.end)) ?? new Date(Date.parse(start) + DEFAULTS.callMinutes * 60000).toISOString();
      if (Date.parse(end) <= Date.parse(start)) return bad(cors, "WINDOW_INVALID", "end must be after start.");
      // A range (2026-10-05): `untilDate` + `repeat` → the same window on each matching day.
      const expanded = eventOccurrences({ start, end, repeat: strOrNull(body?.repeat), untilDate: strOrNull(body?.untilDate), timeZone: DEFAULTS.timeZone });
      if (expanded.problem) {
        const why = {
          REPEAT_INVALID: `repeat must be one of ${REPEATS.join(", ")}.`,
          UNTIL_INVALID: "untilDate must be a YYYY-MM-DD date.",
          UNTIL_BEFORE_START: "The through date is before the event's first day.",
          TOO_MANY: `That is more than ${MAX_OCCURRENCES} days per tech — shorten the range.`,
          NO_DATES: "No day in that range matches the repeat pattern.",
          WINDOW_INVALID: "end must be after start.",
        }[expanded.problem];
        return bad(cors, expanded.problem, why ?? "The event's dates are invalid.");
      }
      const techIds = [...new Set((Array.isArray(body?.techIds) ? body.techIds : [body?.techId]).map(strOrNull).filter(Boolean))];
      if (!techIds.length) return bad(cors, "TECH_REQUIRED", "Pick at least one technician.");
      const techs = [];
      for (const id of techIds) {
        const t = await loadTech(id, tenantId);
        if (!t) return bad(cors, "TECH_INVALID", "One of the technicians is not an active user in this tenant.");
        techs.push(t);
      }
      const created = [];
      const failures = [];
      const many = expanded.occurrences.length > 1;
      for (const tech of techs) {
        for (const occ of expanded.occurrences) {
          const fields = {
            Client__c: tenantId,
            Visit_Type__c: "Event",
            Visit_Sub_Type__c: "On-Site",
            Tech__c: tech.Id,
            Scheduled_Start__c: occ.start,
            Scheduled_End__c: occ.end,
            Status__c: "Scheduled",
            Event_Name__c: name.slice(0, 100),
            Event_Details__c: details ? details.slice(0, 32000) : null,
          };
          for (const k of Object.keys(fields)) if (fields[k] === null) delete fields[k];
          let rec;
          try {
            rec = await d.sfCreateRecord(CALL_SF_OBJECT, fields);
          } catch (e) {
            if (!created.length) return sfError(cors, e, "event create");
            failures.push({ techId: tech.Id, techName: techName(tech), start: occ.start, message: String(e?.sfBody ?? e?.message ?? e).slice(0, 300) });
            continue;
          }
          const call = (await loadCall(rec.id, tenantId)) || { Id: rec.id, ...fields, Tech__r: tech };
          await act(ctx, {
            event: EVENTS.SERVICE_CALL_CREATED,
            recordType: "servicecall",
            recordSfId: rec.id,
            jobSfId: null,
            details: { event: true, name, techId: tech.Id, techName: techName(tech), start: occ.start, end: occ.end, ...(many ? { series: { untilDate: body.untilDate, repeat: body.repeat ?? "daily", days: expanded.occurrences.length } } : {}) },
          });
          await markStale(CACHE.call, [rec.id], tenantId);
          const shaped = callToBoard(call);
          await announce(ctx, { kind: "call", action: "created", call: shaped, jobStatus: null });
          // A multi-day event tells the tech once, about the first day, not once per day.
          if (occ === expanded.occurrences[0]) await notifyTech(ctx, { kind: "scheduled", techId: tech.Id, call, job: { Name: "Event", Customer_Name_at_Creation__c: name }, stamp: occ.start, suffix: many ? ` (${expanded.occurrences.length} days)` : "" });
          created.push(shaped);
        }
      }
      return jsonResponse(201, cors, { success: true, calls: created, failures, days: expanded.occurrences.length });
    },

    // --- move / resize / reassign / status ---------------------------------------
    async patchCall({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const call = await loadCall(params[0], tenantId);
      if (!call) return notFound(cors);
      const base = strOrNull(body?.baseModstamp);
      if (base && call.SystemModstamp && base !== call.SystemModstamp) {
        return jsonResponse(409, cors, { error: "conflict", code: "CALL_CONFLICT", message: "This call changed since you loaded it — take another look.", call: callToBoard(call) });
      }
      const fields = {};
      const changes = {};
      const has = (k) => body && Object.prototype.hasOwnProperty.call(body, k);

      // Window / tech: a move. Refused once the tech has started the work.
      const moving = has("start") || has("end") || has("techId");
      if (moving && STARTED_CALL_STATUSES.includes(call.Status__c)) {
        return jsonResponse(409, cors, { error: "started", code: "CALL_ALREADY_STARTED", status: call.Status__c, message: "This call has already started; it can't be moved." });
      }
      const wasUnscheduled = call.Status__c === "Unscheduled";
      if (has("start") || has("end")) {
        // `end` alone is a resize (the board's drag-to-resize): the start and the tech stay.
        // Only what was SENT is snapped to the quarter hour — a stored value is never
        // rewritten as a side effect.
        const start = has("start") ? snapToSlot(isoOrNull(body.start)) : call.Scheduled_Start__c;
        // An unscheduled call being given a start gets the default length unless told.
        const end = has("end") ? snapToSlot(isoOrNull(body.end)) : call.Scheduled_End__c ?? (start ? new Date(Date.parse(start) + DEFAULTS.callMinutes * 60000).toISOString() : null);
        if (!start || !end) return bad(cors, "WINDOW_INVALID", "start and end must be ISO datetimes.");
        if (Date.parse(end) <= Date.parse(start)) return bad(cors, "WINDOW_INVALID", "end must be after start.");
        if (start !== call.Scheduled_Start__c) { fields.Scheduled_Start__c = start; changes.Scheduled_Start__c = { from: call.Scheduled_Start__c, to: start }; }
        if (end !== call.Scheduled_End__c) { fields.Scheduled_End__c = end; changes.Scheduled_End__c = { from: call.Scheduled_End__c, to: end }; }
        // Giving an unscheduled call a window IS scheduling it.
        if (wasUnscheduled && !has("status")) { fields.Status__c = "Scheduled"; changes.Status__c = { from: "Unscheduled", to: "Scheduled" }; }
      }
      let tech = null;
      if (has("techId")) {
        const techId = strOrNull(body.techId);
        if (!techId) return bad(cors, "TECH_REQUIRED", "Pick a technician.");
        tech = await loadTech(techId, tenantId);
        if (!tech) return bad(cors, "TECH_INVALID", "That technician is not an active user in this tenant.");
        if (tech.Id !== call.Tech__c) { fields.Tech__c = tech.Id; changes.Tech__c = { from: call.Tech__c, to: tech.Id, toName: techName(tech) }; }
      }
      if (has("subType")) {
        if (!SUB_TYPES.includes(body.subType)) return bad(cors, "SUBTYPE_INVALID", `subType must be one of ${SUB_TYPES.join(", ")}.`);
        if (body.subType !== call.Visit_Sub_Type__c) { fields.Visit_Sub_Type__c = body.subType; changes.Visit_Sub_Type__c = { from: call.Visit_Sub_Type__c, to: body.subType }; }
      }
      if (has("status")) {
        const status = body.status;
        if (!CALL_STATUSES.includes(status)) return bad(cors, "STATUS_INVALID", `status must be one of ${CALL_STATUSES.join(", ")}.`);
        if (status === "Cancelled") return bad(cors, "USE_CANCEL", "Cancel through POST /service/calls/{id}/cancel so a reason is recorded.");
        if (status !== "Unscheduled" && !(fields.Scheduled_Start__c || call.Scheduled_Start__c)) {
          return bad(cors, "CALL_NOT_SCHEDULED", "Give the call a start time before moving it past Unscheduled.");
        }
        if (status !== call.Status__c) {
          fields.Status__c = status;
          changes.Status__c = { from: call.Status__c, to: status };
          // The office marking progress by hand moves the SAME clock the phone writes, so the
          // log, the actuals and the tech's app all agree: In Progress opens an interval (if none
          // is open), Complete / No-Show closes the open one, and the actuals are derived from
          // the log — never stamped beside it. A call that was never clocked and is marked
          // Complete keeps the old behaviour: the end is now.
          const now = d.now().toISOString();
          const log = parseIntervals(call.Clock_Intervals__c);
          if (status === "In Progress") {
            const ev = applyClockEvent(log, { kind: "clock_in", at: now });
            if (ev.changed) Object.assign(fields, clockFields(ev.intervals), { Actual_End__c: null, Duration_Minutes__c: null });
          } else if (status === "Complete" || status === "No-Show") {
            const ev = applyClockEvent(log, { kind: "clock_out", at: now });
            if (ev.changed) Object.assign(fields, clockFields(ev.intervals));
            if (status === "Complete" && !fields.Actual_End__c && !call.Actual_End__c) fields.Actual_End__c = now;
            if (status === "No-Show") { delete fields.Actual_End__c; delete fields.Duration_Minutes__c; }
          }
        }
      }
      for (const [key, api] of [["workNotes", "Work_Notes__c"], ["privateNotes", "Private_Notes__c"]]) {
        if (has(key)) {
          const v = strOrNull(body[key]);
          if (v !== (call[api] ?? null)) { fields[api] = v; changes[api] = { from: call[api] ?? null, to: v }; }
        }
      }
      if ((fields.Status__c === "Scheduled" || (changes.Status__c && changes.Status__c.to !== "Unscheduled")) && !(fields.Tech__c || call.Tech__c)) {
        return bad(cors, "TECH_REQUIRED", "Pick a technician to schedule this call.");
      }
      if (Object.keys(fields).length === 0) {
        return jsonResponse(200, cors, { success: true, unchanged: true, call: callToBoard(call) });
      }
      try {
        await d.sfUpdateRecord(CALL_SF_OBJECT, call.Id, fields);
      } catch (e) {
        return sfError(cors, e, "service call update");
      }
      const after = (await loadCall(call.Id, tenantId)) || { ...call, ...fields };
      await act(ctx, {
        event: EVENTS.SERVICE_CALL_UPDATED,
        recordType: "servicecall",
        recordSfId: call.Id,
        jobSfId: call.Sundial_Service_Job__c ?? null,
        details: { fields: changes, via: "dispatch" },
      });
      await markStale(CACHE.call, [call.Id], tenantId);
      // A Complete call's notes live on the job too (job-notes.js): when the office marks it
      // Complete from the status menu, or edits the notes of a call that is already Complete.
      if (after.Status__c === "Complete" && (changes.Status__c || changes.Work_Notes__c || changes.Private_Notes__c)) {
        await syncCallNotesToJob({ d, h: notesDeps, ctx, call: after, techName: after.Tech__r ? techName(after.Tech__r) : null, at: after.Actual_End__c ?? d.now().toISOString() });
      }

      // Job status follows the call.
      let jobStatusChanged = null;
      let job = null;
      if (call.Sundial_Service_Job__c && (changes.Status__c || moving)) {
        job = await loadJob(call.Sundial_Service_Job__c, tenantId);
        if (job && changes.Status__c) {
          const calls = await loadJobCalls(job.Id, tenantId);
          if (changes.Status__c.to === "Scheduled" && wasUnscheduled) jobStatusChanged = await settleJobStatus(ctx, job, "scheduled", calls);
          // Back to In Progress from Complete / No-Show is a reopen (2026-09-30: the office
          // re-opens a call from the board card) — the job follows the way the phone's reopen does.
          else if (changes.Status__c.to === "In Progress") jobStatusChanged = await settleJobStatus(ctx, job, ["Complete", "No-Show"].includes(call.Status__c) ? "reopened" : "in_progress", calls);
          else if (["Complete", "No-Show"].includes(changes.Status__c.to)) jobStatusChanged = await settleJobStatus(ctx, job, "complete", calls);
        } else if (job && changes.Scheduled_Start__c && job.Status__c === "In Progress") {
          // The day-of sweep put the job In Progress and its call just moved off today: back to
          // Scheduled — unless a tech has clocked in on the job (lib/job-status.js "moved").
          jobStatusChanged = await settleJobStatus(ctx, job, "moved", await loadJobCalls(job.Id, tenantId));
        }
      }
      let notify = { notified: false, detail: null };
      if (body?.notifyCustomer === true && moving) {
        job = job || (call.Sundial_Service_Job__c ? await loadJob(call.Sundial_Service_Job__c, tenantId) : null);
        notify = await notifyCustomer(ctx, { kind: wasUnscheduled ? "scheduled" : "updated", job, call: after, tech: tech || after.Tech__r });
      }
      const shaped = callToBoard(after);
      await announce(ctx, { kind: "call", action: "updated", call: shaped, jobStatus: job?.Status__c ?? null });
      // The tech's board changed under them (D-074): a new tech hears "new call", the old
      // one "taken off", a window change "moved". Only for calls that are actually on the
      // board — an Unscheduled call's tech has nothing to be told yet.
      if (after.Status__c !== "Unscheduled" && (changes.Tech__c || changes.Scheduled_Start__c || changes.Scheduled_End__c || (changes.Status__c && wasUnscheduled))) {
        const jobForNote = job || (call.Sundial_Service_Job__c ? await loadJob(call.Sundial_Service_Job__c, tenantId) : null);
        const stamp = after.Scheduled_Start__c ?? d.now().toISOString();
        if (changes.Tech__c) {
          if (changes.Tech__c.from) await notifyTech(ctx, { kind: "reassigned_away", techId: changes.Tech__c.from, call: after, job: jobForNote, stamp });
          await notifyTech(ctx, { kind: "scheduled", techId: changes.Tech__c.to, call: after, job: jobForNote, stamp });
        } else if (wasUnscheduled) {
          await notifyTech(ctx, { kind: "scheduled", techId: after.Tech__c, call: after, job: jobForNote, stamp });
        } else {
          await notifyTech(ctx, { kind: "moved", techId: after.Tech__c, call: after, job: jobForNote, stamp });
        }
      }
      return jsonResponse(200, cors, { success: true, call: shaped, changed: Object.keys(changes), jobStatusChanged, ...notify });
    },

    async cancelCall({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const call = await loadCall(params[0], tenantId);
      if (!call) return notFound(cors);
      if (call.Status__c === "Cancelled") return jsonResponse(200, cors, { success: true, alreadyCancelled: true, call: callToBoard(call) });
      if (call.Status__c === "Complete") return jsonResponse(409, cors, { error: "complete", code: "CALL_ALREADY_COMPLETE", message: "A completed call can't be cancelled." });
      const base = strOrNull(body?.baseModstamp);
      if (base && call.SystemModstamp && base !== call.SystemModstamp) {
        return jsonResponse(409, cors, { error: "conflict", code: "CALL_CONFLICT", message: "This call changed since you loaded it — take another look.", call: callToBoard(call) });
      }
      const reason = strOrNull(body?.reason);
      if (!reason) return bad(cors, "REASON_REQUIRED", "Give a reason for the cancellation.");
      try {
        await d.sfUpdateRecord(CALL_SF_OBJECT, call.Id, { Status__c: "Cancelled", Cancel_Reason__c: reason.slice(0, 255) });
      } catch (e) {
        return sfError(cors, e, "service call cancel");
      }
      await act(ctx, {
        event: EVENTS.SERVICE_CALL_CANCELLED,
        recordType: "servicecall",
        recordSfId: call.Id,
        jobSfId: call.Sundial_Service_Job__c ?? null,
        details: { reason, fields: { Status__c: { from: call.Status__c, to: "Cancelled" } }, via: "dispatch" },
      });
      await markStale(CACHE.call, [call.Id], tenantId);
      let jobStatusChanged = null;
      let job = null;
      if (call.Sundial_Service_Job__c) {
        job = await loadJob(call.Sundial_Service_Job__c, tenantId);
        if (job) jobStatusChanged = await settleJobStatus(ctx, job, "cancelled", await loadJobCalls(job.Id, tenantId));
      }
      let notify = { notified: false, detail: null };
      if (body?.notifyCustomer === true) notify = await notifyCustomer(ctx, { kind: "cancelled", job, call, tech: call.Tech__r, reason });
      const shaped = callToBoard({ ...call, Status__c: "Cancelled", Cancel_Reason__c: reason });
      await announce(ctx, { kind: "call", action: "cancelled", call: shaped, jobStatus: job?.Status__c ?? null });
      if (call.Tech__c && call.Status__c !== "Unscheduled") await notifyTech(ctx, { kind: "cancelled", techId: call.Tech__c, call: { ...call, Cancel_Reason__c: reason }, job, stamp: d.now().toISOString() });
      return jsonResponse(200, cors, { success: true, call: shaped, jobStatusChanged, ...notify });
    },

    /**
     * Take a call OFF the schedule (2026-09-29): the window is cleared and the call goes back
     * to Unscheduled — its own dashed card in the tray, tech kept, so it can be dropped on
     * the board again later. Not a cancel (no reason, nothing is closed) and not a move: a
     * call that has started, is Complete or Cancelled stays where it is. The job follows
     * through settleJobStatus, the tech hears "taken off your board".
     */
    async unscheduleCall({ ctx, params, body }) {
      const { tenantId, cors } = ctx;
      const call = await loadCall(params[0], tenantId);
      if (!call) return notFound(cors);
      if (call.Status__c === "Unscheduled") return jsonResponse(200, cors, { success: true, alreadyUnscheduled: true, call: callToBoard(call) });
      if (STARTED_CALL_STATUSES.includes(call.Status__c)) {
        return jsonResponse(409, cors, { error: "started", code: "CALL_ALREADY_STARTED", status: call.Status__c, message: "This call has already started; it can't be taken off the schedule." });
      }
      if (call.Status__c === "Cancelled" || call.Status__c === "No-Show") {
        return jsonResponse(409, cors, { error: "closed", code: "CALL_CLOSED", status: call.Status__c, message: `A ${call.Status__c.toLowerCase()} call can't be put back in the tray.` });
      }
      const base = strOrNull(body?.baseModstamp);
      if (base && call.SystemModstamp && base !== call.SystemModstamp) {
        return jsonResponse(409, cors, { error: "conflict", code: "CALL_CONFLICT", message: "This call changed since you loaded it — take another look.", call: callToBoard(call) });
      }
      const fields = { Status__c: "Unscheduled", Scheduled_Start__c: null, Scheduled_End__c: null };
      try {
        await d.sfUpdateRecord(CALL_SF_OBJECT, call.Id, fields);
      } catch (e) {
        return sfError(cors, e, "service call unschedule");
      }
      const changes = {
        Status__c: { from: call.Status__c, to: "Unscheduled" },
        Scheduled_Start__c: { from: call.Scheduled_Start__c ?? null, to: null },
        Scheduled_End__c: { from: call.Scheduled_End__c ?? null, to: null },
      };
      await act(ctx, {
        event: EVENTS.SERVICE_CALL_UPDATED,
        recordType: "servicecall",
        recordSfId: call.Id,
        jobSfId: call.Sundial_Service_Job__c ?? null,
        details: { fields: changes, via: "dispatch", unscheduled: true },
      });
      await markStale(CACHE.call, [call.Id], tenantId);
      let jobStatusChanged = null;
      let job = null;
      if (call.Sundial_Service_Job__c) {
        job = await loadJob(call.Sundial_Service_Job__c, tenantId);
        if (job) jobStatusChanged = await settleJobStatus(ctx, job, "unscheduled", await loadJobCalls(job.Id, tenantId));
      }
      const shaped = callToBoard((await loadCall(call.Id, tenantId)) || { ...call, ...fields });
      await announce(ctx, { kind: "call", action: "updated", call: shaped, jobStatus: job?.Status__c ?? null });
      // The tech had this on their board; now they don't. Same words as a reassignment.
      if (call.Tech__c) await notifyTech(ctx, { kind: "reassigned_away", techId: call.Tech__c, call, job, stamp: d.now().toISOString() });
      return jsonResponse(200, cors, { success: true, call: shaped, changed: Object.keys(changes), jobStatusChanged });
    },
  };
  // The day clock + locations + payroll (day.js); the tech handlers get its `ops` so a call
  // clock-in can start the day and GET /service/tech/day can report it.
  const days = createDayHandlers(d, { CALL_SF_OBJECT, CALL_SELECT, DEFAULTS, loadTech, loadTechs, techName, soqlDateTime, jsonResponse, bad, sfError });
  Object.assign(H, days.handlers);
  // One call, as the board sees it (2026-10-12) — the Payroll tab's Fix time starts here.
  H.callGet = async ({ ctx, params }) => {
    const row = await loadCall(params[0], ctx.tenantId);
    if (!row) return notFound(ctx.cors);
    return jsonResponse(200, ctx.cors, { call: callToBoard(row) });
  };
  Object.assign(
    H,
    createTechHandlers(d, {
      CALL_SF_OBJECT, JOB_SF_OBJECT, USER_SF_OBJECT, CALL_SELECT, DEFAULTS, CACHE,
      callToBoard, techName, soqlDateTime, loadTech, loadTechs, loadJob, loadJobCalls, settleJobStatus, act, markStale, announce, sms, notifier, brandNameFor, wordsFor,
      jsonResponse, bad, notFound, sfError, notesDeps, days: days.ops,
    })
  );
  H.techJobPhotos = H.jobPhotos; // the tech's route: same handler, different action gate

  return async function handler(event) {
    const method = httpMethod(event);
    const headers = normalizeHeaders(event?.headers);
    const cors = corsHeaders(headers["origin"]);
    if (method === "OPTIONS") return { statusCode: 204, headers: cors, body: "" };

    const route = matchRoute(method, event?.rawPath || event?.path || "");
    if (!route) return jsonResponse(404, cors, { error: "not_found", code: "ROUTE_NOT_FOUND" });

    let identity;
    try {
      identity = await d.resolveIdentity(headers["authorization"]);
    } catch (err) {
      const m = mapIdentityError(err?.code);
      if (m) return jsonResponse(m.status, cors, m.body);
      console.error("identity error:", err?.message || err);
      return jsonResponse(500, cors, { error: "server_error" });
    }
    const tenantId = identity?.tenantId;
    if (!tenantId) return jsonResponse(403, cors, { error: "no_tenant", code: "NO_TENANT" });
    const denied = assertAction(ACTION_FOR[route.name], alwaysEnforcedAccess(identity));
    if (denied) return jsonResponse(denied.status, cors, denied.body);

    let body = {};
    if (method !== "GET") {
      const parsed = parseJsonBody(event);
      if (!parsed.ok && event?.body) return bad(cors, "INVALID_BODY", "Body must be JSON.");
      body = parsed.ok ? parsed.data : {};
    }
    try {
      const u = identity?.user ?? {};
      const ctx = {
        tenantId,
        tenantSlug: identity?.tenantSlug ?? null,
        userId: u.id ?? null,
        scope: identity?.access?.scope ?? null,
        actor: { id: u.id ?? null, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || null },
        cors,
      };
      return await H[route.name]({ ctx, params: route.params, body, query: event?.queryStringParameters || {} });
    } catch (err) {
      // the stack, not just the message: a TypeError deep in a view function is otherwise a
      // bare "Cannot read properties of undefined" in CloudWatch (2026-09-25, the tech day 500)
      console.error(`service-board ${route.name} error:`, err?.sfBody || err?.stack || err?.message || err);
      return jsonResponse(500, cors, { error: "server_error", route: route.name });
    }
  };
}

export const handler = createHandler();
