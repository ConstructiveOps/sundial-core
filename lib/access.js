// Sundial access model — the single authority for row and action authorization.
//
// D-064 (docs/access-model.md §1.3, §3). Every Lambda that reads, writes, or acts on a
// record calls into here; NONE re-implement the rules. That is the whole point: the
// system this replaces spread its one authorization decision across a hardcoded rep
// name in sundial-sf-query, a 403 in sundial-list-files, and a rail-id list in the
// browser, and the three disagreed.
//
// WIRED AND SERVING as of Phase 3 (2026-08-28): sundial-sf-query applies rowFilter /
// userFilter to every read when ACCESS_MODEL_MODE=enforce. Phase 1 built and tested this
// module; Phase 2 ran it in shadow against live traffic for the evidence; Phase 3 serves
// it. What a sales role sees is now decided HERE, and nowhere else.
//
// ---------------------------------------------------------------------------
// EVERY DEFAULT IN THIS FILE IS "DENY", AND THAT IS THE CHANGE
// ---------------------------------------------------------------------------
// The TEMP guard it replaces defaults OPEN: `repRestrictFor()` returns null -- meaning
// no restriction -- for any hierarchy value it does not recognize. Measured consequence
// (Phase 0, scripts/verify-access-matrix.mjs): a Technician sees all 31,638 customers,
// every solar project, roofing, POs and Solar files, because "Technician" is not the one
// string the guard matches on.
//
// So: an unknown access level resolves to `none`. A null level resolves to `none`. A
// sales role with no dealer resolves to `none`. A sales role whose dealer is inactive
// resolves to `none`. An unknown object key is denied. An unknown action key is denied.
// A malformed AccessContext is denied. There is no branch in this file that grants
// access because it did not recognize its input.
//
// Value-safety: pure functions over plain objects. No I/O, no secrets, no logging.

// ---------------------------------------------------------------------------
// Scopes
// ---------------------------------------------------------------------------

/** The four row-visibility classes (§1.2). Ordered widest to narrowest. */
export const SCOPES = Object.freeze({
  TENANT: "tenant",
  DEALER: "dealer",
  OWN: "own",
  // A technician (2026-09-15, the tech app): NOT a row-visibility class over the
  // objects below — a tech reads nothing through the generic /sf routes — but a scope
  // that may perform the `service.tech.*` actions, each of which checks that the call
  // is THEIR call (Tech__c = the user) in the Lambda. Kept distinct from `none` so the
  // difference between "a technician" and "nobody set a level" survives into
  // /auth/me, the profile columns and the logs.
  TECH: "tech",
  NONE: "none",
});

/**
 * Access_Level__c -> scope. THE ONLY input to role resolution (§1.1).
 *
 * Hierarchy_Level__c, Roles__c and Parent_User__c are deliberately absent: the first is
 * a derived, unread value after Phase 0 (§10), the second has zero code references in
 * either repo, and the third is superseded by Sundial_User__c.Dealer__c.
 *
 * `Manager` here is an OFFICE manager -- Harmon staff -- not a sales manager. A dealer's
 * sales manager is `Sales Dealer`. That distinction is the difference between seeing the
 * whole tenant and seeing one dealer's book, so it is worth stating where the table is.
 */
export const SCOPE_BY_ACCESS_LEVEL = Object.freeze({
  Executive: SCOPES.TENANT,
  Admin: SCOPES.TENANT,
  Manager: SCOPES.TENANT,
  "Sales Dealer": SCOPES.DEALER,
  "Sales Rep": SCOPES.OWN,
  // Phase II (Service, 2026-09-15): a Technician gets the `tech` scope — the tech app's
  // own routes, nothing through the generic object reads. Before the tech app existed
  // this was `none` (a deliberate narrowing from the Phase 0 finding that a Technician
  // saw everything); `tech` keeps that narrowing for every object and opens exactly the
  // service.tech.* actions.
  Technician: SCOPES.TECH,
});

/** The scopes that mean "a sales role" -- row-limited rather than tenant-wide. */
export const SALES_SCOPES = Object.freeze(new Set([SCOPES.DEALER, SCOPES.OWN]));

// ---------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------

/**
 * Per-object row filter columns, and which scopes may reach the object at all (§3.1).
 *
 * `repColumn`/`repField` is the `own` filter; `dealerColumn`/`dealerField` is the
 * `dealer` filter. An object with `salesScopes: false` is denied to BOTH sales scopes
 * outright -- the module gate -- regardless of whether it happens to carry the columns.
 *
 * The cache column names are not chosen here: they are what `sfFieldToColumn()` in
 * sundial-cache-sync produces for those Salesforce fields (a `reference` field becomes
 * its lowercased name plus `_sf_id`). Writing them out again is how a rename in one
 * place fails visibly in the other instead of silently filtering on a column of nulls.
 */
export const OBJECT_ACCESS = Object.freeze({
  customer: Object.freeze({
    sfObject: "Sundial_Customer__c",
    cacheTable: "sundial_customer_cache",
    salesScopes: true,
    repField: "Sales_Rep__c",
    repColumn: "sales_rep_sf_id",
    dealerField: "Dealer__c",
    dealerColumn: "dealer_sf_id",
  }),
  solar: Object.freeze({
    sfObject: "Sundial_Solar__c",
    cacheTable: "sundial_solar_cache",
    salesScopes: true,
    repField: "Sales_Rep__c",
    repColumn: "sales_rep_sf_id",
    dealerField: "Dealer__c",
    dealerColumn: "dealer_sf_id",
  }),
  // Roofing CARRIES both columns and is still denied to sales roles. The module gate is
  // a separate decision from whether the data model could support a filter, and
  // conflating them is how "we added the column, so it must be open" happens.
  roofing: Object.freeze({
    sfObject: "Sundial_Roofing__c",
    cacheTable: "sundial_roofing_cache",
    salesScopes: false,
    repField: "Sales_Rep__c",
    repColumn: "sales_rep_sf_id",
    dealerField: "Dealer__c",
    dealerColumn: "dealer_sf_id",
  }),
  commercial: Object.freeze({
    sfObject: "Sundial_Commercial__c",
    cacheTable: "sundial_commercial_cache",
    salesScopes: false,
  }),
  po: Object.freeze({
    sfObject: "Sundial_PO__c",
    cacheTable: "sundial_po_cache",
    salesScopes: false,
  }),
  po_credit: Object.freeze({
    sfObject: "Sundial_PO_Credit__c",
    cacheTable: "sundial_po_credit_cache",
    salesScopes: false,
  }),
  po_line: Object.freeze({
    sfObject: "Sundial_PO_Line__c",
    cacheTable: "sundial_po_line_cache",
    salesScopes: false,
  }),
  // Service Operations (Phase 2, D-072 - seven objects): an office/tech module. salesScopes false -
  // sales roles and dealers have no service surface (same reasoning as roofing:
  // the module gate is a separate decision from what the data model could filter;
  // revisit only when Ralph's commissioned service-rep model lands, deliberately).
  estimate: Object.freeze({
    sfObject: "Sundial_Estimate__c",
    cacheTable: "sundial_estimate_cache",
    salesScopes: false,
  }),
  job: Object.freeze({
    sfObject: "Sundial_Service_Job__c",
    cacheTable: "sundial_service_job_cache",
    salesScopes: false,
  }),
  servicecall: Object.freeze({
    sfObject: "Sundial_Service_Call__c",
    cacheTable: "sundial_service_call_cache",
    salesScopes: false,
  }),
  pricebookitem: Object.freeze({
    sfObject: "Sundial_Price_Book_Item__c",
    cacheTable: "sundial_price_book_item_cache",
    salesScopes: false,
  }),
  serviceline: Object.freeze({
    sfObject: "Sundial_Service_Line__c",
    cacheTable: "sundial_service_line_cache",
    salesScopes: false,
  }),
  serviceinvoice: Object.freeze({
    sfObject: "Sundial_Service_Invoice__c",
    cacheTable: "sundial_service_invoice_cache",
    salesScopes: false,
  }),
  servicepayment: Object.freeze({
    sfObject: "Sundial_Service_Payment__c",
    cacheTable: "sundial_service_payment_cache",
    salesScopes: false,
  }),
  // Service Club (D-073): the catalog and the memberships. Office (tenant) only, like
  // the rest of the Service module; a tech reads neither.
  serviceplan: Object.freeze({
    sfObject: "Sundial_Service_Plan__c",
    cacheTable: "sundial_service_plan_cache",
    salesScopes: false,
  }),
  membership: Object.freeze({
    sfObject: "Sundial_Membership__c",
    cacheTable: "sundial_membership_cache",
    salesScopes: false,
  }),
  // `user` is reachable by sales scopes but NOT by a row filter of this shape -- §3.5
  // returns "your own dealer's people plus Harmon staff", a union, not an equality.
  // rowFilter() therefore refuses it explicitly rather than returning something that
  // looks like an answer. userFilter() below is the pair that answers it.
  user: Object.freeze({
    sfObject: "Sundial_User__c",
    cacheTable: "sundial_user_cache",
    salesScopes: true,
    unionFilter: true,
  }),
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Action key -> the scopes allowed to perform it (§3.6). One table, so a Lambda's only
 * job is `canAction("budget.recalc", access)`.
 *
 * Only ONE action is open to sales roles: `aurora.design_request`. Tim's call
 * (§12.2) -- a rep sending a design request is the job, and the dealer's name and the
 * stamped rep flow into the Aurora project. It is still gated on the record being
 * visible, which `canAction` cannot know: the caller must ALSO call
 * assertVisibleRecord(). An action key that is allowed is not a record that is visible.
 */
export const ACTION_SCOPES = Object.freeze({
  "customer.create": Object.freeze([SCOPES.TENANT, SCOPES.DEALER, SCOPES.OWN]),
  "aurora.design_request": Object.freeze([SCOPES.TENANT, SCOPES.DEALER, SCOPES.OWN]),

  "files.customer.list": Object.freeze([SCOPES.TENANT, SCOPES.DEALER, SCOPES.OWN]),
  "files.customer.download": Object.freeze([SCOPES.TENANT, SCOPES.DEALER, SCOPES.OWN]),
  "files.customer.upload": Object.freeze([SCOPES.TENANT, SCOPES.DEALER, SCOPES.OWN]),
  "files.customer.delete": Object.freeze([SCOPES.TENANT]),

  // All four Solar file routes, including list-related-files, which is ungated today.
  "files.solar.list": Object.freeze([SCOPES.TENANT]),
  "files.solar.related": Object.freeze([SCOPES.TENANT]),
  "files.solar.upload": Object.freeze([SCOPES.TENANT]),
  "files.solar.delete": Object.freeze([SCOPES.TENANT]),
  "files.copy_to_solar": Object.freeze([SCOPES.TENANT]),

  // Roofing and PO files — tenant only, like the modules themselves. These two keys
  // were in lib/file-access.js's allowlist from the start but never had action rows,
  // so the Files tab on a Roofing project answered 403 to everyone (found 2026-09-11
  // while adding the service keys; the gate denies an unknown action by design).
  "files.roofing.list": Object.freeze([SCOPES.TENANT]),
  "files.roofing.related": Object.freeze([SCOPES.TENANT]),
  "files.roofing.upload": Object.freeze([SCOPES.TENANT]),
  "files.roofing.delete": Object.freeze([SCOPES.TENANT]),
  "files.po.list": Object.freeze([SCOPES.TENANT]),
  "files.po.related": Object.freeze([SCOPES.TENANT]),
  "files.po.upload": Object.freeze([SCOPES.TENANT]),
  "files.po.delete": Object.freeze([SCOPES.TENANT]),

  // Service module files (D-072): the estimate PDF per send, job documents, service-call
  // photos. Office/tech module → tenant scope; sales roles have no service surface.
  "files.estimate.list": Object.freeze([SCOPES.TENANT]),
  "files.estimate.related": Object.freeze([SCOPES.TENANT]),
  "files.estimate.upload": Object.freeze([SCOPES.TENANT]),
  "files.estimate.delete": Object.freeze([SCOPES.TENANT]),
  "files.job.list": Object.freeze([SCOPES.TENANT]),
  "files.job.related": Object.freeze([SCOPES.TENANT]),
  "files.job.upload": Object.freeze([SCOPES.TENANT]),
  "files.job.delete": Object.freeze([SCOPES.TENANT]),
  "files.servicecall.list": Object.freeze([SCOPES.TENANT]),
  "files.servicecall.related": Object.freeze([SCOPES.TENANT]),
  "files.servicecall.upload": Object.freeze([SCOPES.TENANT]),
  "files.servicecall.delete": Object.freeze([SCOPES.TENANT]),

  "project.create": Object.freeze([SCOPES.TENANT]),
  "budget.recalc": Object.freeze([SCOPES.TENANT]),
  "budget.push": Object.freeze([SCOPES.TENANT]),
  "budget.attributes_sync": Object.freeze([SCOPES.TENANT]),
  "acumatica.sync": Object.freeze([SCOPES.TENANT]),
  "commission.po": Object.freeze([SCOPES.TENANT]),

  // Service module writes (D-072; lambdas/sundial-service-estimate). Office only —
  // tenant scope. The tech PWA gets its own deliberate actions when it lands.
  "service.estimate.write": Object.freeze([SCOPES.TENANT]),
  "service.estimate.send": Object.freeze([SCOPES.TENANT]),
  "service.job.create": Object.freeze([SCOPES.TENANT]),
  "service.pricebook.write": Object.freeze([SCOPES.TENANT]),
  // Dispatch board (lambdas/sundial-service-board): read the board / a job's calls;
  // schedule, move, reassign, progress, cancel a call. Office only for now — the tech
  // PWA gets its own narrower actions (own calls, clock events) when it lands.
  "service.board.read": Object.freeze([SCOPES.TENANT]),
  "service.call.write": Object.freeze([SCOPES.TENANT]),
  // Money (D-072.6 / .1; invoice.js inside sundial-service-estimate): issue / send /
  // void the job's invoice and record payments against it. Reads ride on
  // service.estimate.write. Its own key because "who may take money" is a question a
  // tenant will answer differently from "who may edit an estimate".
  "service.invoice.write": Object.freeze([SCOPES.TENANT]),
  // Customer texting (D-072 amendment 6; lambdas/sundial-sms): send an SMS to the job's
  // customer from the tenant's number. Reading the thread rides on
  // service.estimate.write like the other job reads. Its own key because "who may text
  // customers" is a tenant policy question (A2P rules, tone) separate from editing.
  // A tech may text the customer too (the tech app's Communications panel, amendment 7
  // follow-up): the same number, the same thread, the office sees every message.
  "service.sms.send": Object.freeze([SCOPES.TENANT, SCOPES.TECH]),
  // The tech app (D-072 amendment 7): a technician's own day — their calls, clock in /
  // out, notes, photos, checklist, field estimate lines. Every route re-checks that the
  // call belongs to the caller; the office (tenant scope) may use the same routes, e.g.
  // a manager standing in for a tech, and sees any call.
  "service.tech.self": Object.freeze([SCOPES.TECH, SCOPES.TENANT]),
  // The tech app's READ-ONLY look at the rest of the Service module (amendment 7
  // follow-up, 2026-09-16): jobs, estimates, customers and the job's Communications
  // (texts + activity) across the whole tenant — a tech at a house needs the customer's
  // history and the estimate whether or not the call is theirs. Reads only: every write
  // a tech can make is still service.tech.self (+ texting under service.sms.send), and
  // this key is what the sms / estimate Lambdas check on their read routes alongside
  // service.estimate.write.
  "service.tech.read": Object.freeze([SCOPES.TECH, SCOPES.TENANT]),
  // The Service Club (D-073; club.js inside sundial-service-estimate): see the plans,
  // memberships and the report (read); send a join link, cancel through Stripe, edit a
  // plan, resend the SolarFacts hand-off (write). Office only — a tech never touches
  // memberships. Its own keys because "who may sell or cancel a membership" is a
  // tenant policy question apart from editing estimates.
  "service.club.read": Object.freeze([SCOPES.TENANT]),
  "service.club.write": Object.freeze([SCOPES.TENANT]),
  // The weekly payroll report (2026-09-28, D-076): every tech's hours by job plus the
  // hours outside calls, from the clock logs. Tenant scope AND an access level in
  // ACTION_LEVELS — the first action that is not "the office" but "the people who run
  // payroll"; a Manager sees the board, not what the techs are paid for.
  "service.payroll.read": Object.freeze([SCOPES.TENANT]),
  // The office's weekly Time Outside Calls (2026-10-12, Harmon): typed over the arithmetic
  // with a reason, from the Payroll tab. Same people as the report — tenant scope AND
  // Admin / Executive.
  "service.payroll.write": Object.freeze([SCOPES.TENANT]),
  // Charging a customer's card on file for an amount the office types (D-072 amendment 11,
  // 2026-09-28): tenant scope AND Admin / Executive / Manager (Managers since 2026-10-16). Issuing an invoice with "charge the
  // card" stays service.invoice.write — that charge is the bill's own balance, not a number
  // someone chose.
  "service.card.charge": Object.freeze([SCOPES.TENANT]),
  // Job costing (2026-10-05, Harmon): what a job COST — the techs' burdened pay for their
  // clocked hours, the lines' internal costs — against what it billed, and the techs' cost
  // rates themselves. Pay rates are payroll's business: tenant scope AND Admin / Executive,
  // like service.payroll.read. `write` sets a tech's Hourly_Cost_Rate__c.
  "service.costing.read": Object.freeze([SCOPES.TENANT]),
  "service.costing.write": Object.freeze([SCOPES.TENANT]),
  // Service purchase orders (D-099, 2026-12-28): create / edit a draft, send it to Acumatica,
  // settle a Needs Check, record a credit. A PO is all cost, and D-072 amendment 13 keeps cost
  // from Managers, so: tenant scope AND Admin / Executive. Letting Managers in is Harmon's call.
  "service.po.write": Object.freeze([SCOPES.TENANT]),
  // Notifications (D-074, 2026-09-21; sundial-notify): turn push on / off for THIS
  // device, read the VAPID public key, send yourself a test. Every signed-in scope but
  // `none` — it only ever touches the caller's own rows (the recipient is the verified
  // JWT subject, never request input), so there is nothing here for scope to protect.
  "notify.self": Object.freeze([SCOPES.TENANT, SCOPES.DEALER, SCOPES.OWN, SCOPES.TECH]),
  // The dealer shell (dealer module step 3, 2026-10-23; lambdas/sundial-dealer): the
  // customer list and the customer + solar page a Sales Dealer / Sales Rep works from.
  // Tenant scope too, so Harmon staff can open a dealer's view. NOT a row grant: every
  // read is still rowFilter("customer") on the customer, and the solar is read THROUGH
  // that customer (D-086's rule, record_visible_for v4) — never by its own Dealer__c.
  "dealer.read": Object.freeze([SCOPES.TENANT, SCOPES.DEALER, SCOPES.OWN]),
  // Reports (D-088, R1a, 2026-11-03; lambdas/sundial-reports): run a report definition
  // against the cache, read the report types and the caller's catalog. Every tenant-scope
  // level (= TENANT_ACCESS_LEVELS: Executive / Admin / Manager) and nobody else — v1 is the
  // office portal (docs/reporting-module.md §2). NO ACTION_LEVELS row: tenant scope already
  // IS that level set, so a row would be a second copy of it (and could not name
  // TENANT_ACCESS_LEVELS, which is defined below). Cost columns inside a report are a
  // separate gate (service.costing.read, lib/cost-gate.js), applied per column.
  "reports.read": Object.freeze([SCOPES.TENANT]),
  // Saved reports (D-089, R1b, 2026-11-04; lambdas/sundial-reports saved.js).
  //   reports.write — create a saved report and edit / delete YOUR OWN. Every tenant-scope
  //                   level, like reports.read (and, like it, no ACTION_LEVELS row).
  //   reports.share — share YOUR OWN report with the tenant (sharing "tenant"). Every
  //                   tenant-scope level — Managers share too (Tim, 2026-11-04); no
  //                   ACTION_LEVELS row. Setting your own back to private needs nothing more.
  // Editing / deleting SOMEONE ELSE'S report (shared or private) is R2's reports.admin
  // (Admin / Executive), not here: until then a report is changed only by its owner.
  "reports.write": Object.freeze([SCOPES.TENANT]),
  "reports.share": Object.freeze([SCOPES.TENANT]),
  // Scheduled delivery (D-091, R3, 2026-11-10; lambdas/sundial-reports schedule.js). A schedule
  // on YOUR OWN report is reports.write; its recipients are the tenant's active Executive /
  // Admin / Manager users. Any other address — a sales rep, a tech, anyone outside — is an
  // OUTSIDE address and needs this action (Admin / Executive: the ACTION_LEVELS row). It is
  // re-checked at every send: an owner who loses it stops sending to outside addresses.
  "reports.schedule.external": Object.freeze([SCOPES.TENANT]),
  // The report assistant (D-092, R4, 2026-11-10; lambdas/sundial-reports assist.js): plain
  // English in, a report DEFINITION out (never rows, never SQL). Every tenant-scope level,
  // like reports.read — no ACTION_LEVELS row. Spending is bounded per tenant per month and per
  // user per day (sundial_report_assist_claim), not by level.
  "reports.ai": Object.freeze([SCOPES.TENANT]),
  // Dashboards (D-094, R2, 2026-12-16; lambdas/sundial-reports dashboards.js). The office's
  // own dashboard: every tenant-scope level, like reports.read — no ACTION_LEVELS row. A
  // dealer, a rep or a tech gets 403 MODULE_FORBIDDEN.
  "dashboards.read": Object.freeze([SCOPES.TENANT]),
  // Marketing spend (the month x lead-source grid behind cost per lead / per acquisition):
  // READ is a catalog column gate (sundial_marketing_spend.amount), WRITE the PUT route. Both
  // Admin / Executive (ACTION_LEVELS) — a Manager sees CPL / CPA as "not available".
  "dashboards.spend.read": Object.freeze([SCOPES.TENANT]),
  "dashboards.spend.write": Object.freeze([SCOPES.TENANT]),
});

/** Denial codes, so callers do not invent their own spellings (§3.1, §3.4). */
export const DENY = Object.freeze({
  MODULE_FORBIDDEN: "MODULE_FORBIDDEN",
  ACTION_FORBIDDEN: "ACTION_FORBIDDEN",
  RECORD_NOT_FOUND: "RECORD_NOT_FOUND",
  FIELD_FORBIDDEN: "FIELD_FORBIDDEN",
});

// ---------------------------------------------------------------------------
// resolveScope
// ---------------------------------------------------------------------------

const nonEmpty = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/**
 * Turn a resolved Sundial_User__c identity into the AccessContext every helper takes.
 *
 * @param {object} user - the `user` half of resolveIdentity()'s return, plus `dealer`
 *   (the Dealer__r sub-object) when one is present.
 * @param {string|null} tenantId - the Client__c record id (the isolation key).
 * @returns {{level, scope, userId, dealerId, tenantId, dealerActive, dealerInternal}}
 *
 * The four ways this returns `none`, and why each is a rule rather than an accident:
 *
 *   1. NO ACCESS LEVEL. A user record with a blank Access_Level__c has never been given
 *      a role. Granting one by default is how the TEMP guard ended up showing a
 *      Technician the whole org.
 *   2. UNKNOWN ACCESS LEVEL. A picklist value nobody has mapped -- a new role added in
 *      Salesforce before the code knows about it. The safe reading of "a role I do not
 *      recognize" is "no access", and the loud failure that follows is the point.
 *   3. SALES ROLE, NO DEALER. §1.2: a null Dealer__c resolves to `none`, NOT to "all
 *      dealers". This is the one people get wrong, because a null foreign key reads as
 *      "unfiltered" in SQL. A rep with no dealer is a rep nobody has attributed yet.
 *   4. SALES ROLE, INACTIVE DEALER. §2.1. Deactivating a dealer is how their access is
 *      switched off; if that only stopped NEW users, it would not be an off switch.
 *
 * Tenant-wide roles never read the dealer at all, so Harmon staff with a null Dealer__c
 * are correctly unaffected by 3 and 4.
 */
export function resolveScope(user, tenantId = null) {
  const level = nonEmpty(user?.accessLevel);
  const userId = nonEmpty(user?.id);
  const dealer = user?.dealer ?? null;
  const dealerId = nonEmpty(dealer?.id ?? user?.dealerId);
  const dealerActive = dealer ? dealer.active === true : null;
  const dealerInternal = dealer ? dealer.isInternal === true : null;

  const base = {
    level,
    userId,
    dealerId,
    tenantId: nonEmpty(tenantId),
    dealerActive,
    dealerInternal,
  };

  const mapped = level === null ? undefined : own(SCOPE_BY_ACCESS_LEVEL, level);
  if (mapped === undefined) return { ...base, scope: SCOPES.NONE };

  if (SALES_SCOPES.has(mapped)) {
    // A sales role with nothing to scope BY is a sales role with no scope.
    if (dealerId === null) return { ...base, scope: SCOPES.NONE };
    // `dealerActive === null` means the identity query returned a Dealer__c id but no
    // Dealer__r sub-object -- the caller did not select Dealer__r.Active__c. Treat that
    // as "cannot confirm the dealer is active" and deny, rather than assuming. A missing
    // field in a SELECT list must never read as a permission.
    if (dealerActive !== true) return { ...base, scope: SCOPES.NONE };
    // An `own`-scope user filters on their own id, so a missing one is unfilterable.
    if (mapped === SCOPES.OWN && userId === null) return { ...base, scope: SCOPES.NONE };
  }

  return { ...base, scope: mapped };
}

/**
 * Actions that are narrower than a scope (2026-09-28): the scope table above admits the
 * ROLE CLASS; this table, when it names an action, additionally requires one of these
 * Access_Level__c values. An action absent here is level-blind, as every action was
 * before. A level is compared as the picklist value, never mapped — "Admin" here is
 * Salesforce's "Admin", and Super_Admin__c is a different switch (Manage Users), not a
 * level, so it grants nothing here.
 */
export const ACTION_LEVELS = Object.freeze({
  "service.payroll.read": Object.freeze(["Admin", "Executive"]),
  "service.payroll.write": Object.freeze(["Admin", "Executive"]),
  // Managers run billing (2026-10-16, Harmon): they may charge a card on file. Cost and
  // payroll stay Admin / Executive.
  "service.card.charge": Object.freeze(["Admin", "Executive", "Manager"]),
  "service.costing.read": Object.freeze(["Admin", "Executive"]),
  "service.costing.write": Object.freeze(["Admin", "Executive"]),
  "service.po.write": Object.freeze(["Admin", "Executive"]),
  // D-091: a scheduled report goes to an outside address (anyone but an active Executive /
  // Admin / Manager of the tenant) only on an Admin's or an Executive's schedule.
  "reports.schedule.external": Object.freeze(["Admin", "Executive"]),
  // D-094: marketing spend is Admin / Executive to see (CPL / CPA) and to write.
  "dashboards.spend.read": Object.freeze(["Admin", "Executive"]),
  "dashboards.spend.write": Object.freeze(["Admin", "Executive"]),
});

// ---------------------------------------------------------------------------
// canReadObject / canAction
// ---------------------------------------------------------------------------

/**
 * Own-property lookup on a frozen table.
 *
 * ⚠️ NOT a stylistic preference. `OBJECT_ACCESS["__proto__"]` returns Object.prototype,
 * which is truthy — so a plain `table[key]` check made `canReadObject("__proto__", …)`
 * return TRUE for tenant scope. Found by the fail-closed test below, not by reading the
 * code. Every inherited key on Object.prototype (`constructor`, `toString`, …) is the
 * same hazard, and object keys reach these functions straight from a URL path segment.
 */
function own(table, key) {
  if (typeof key !== "string") return undefined;
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** Normalize whatever a caller passes as an AccessContext. Anything unusable -> none. */
function ctx(access) {
  const scope = access?.scope;
  if (scope !== SCOPES.TENANT && scope !== SCOPES.DEALER && scope !== SCOPES.OWN && scope !== SCOPES.TECH) {
    // Covers `none`, undefined, null, a typo, and a whole missing object.
    return { scope: SCOPES.NONE, userId: null, dealerId: null, tenantId: null };
  }
  return {
    scope,
    level: nonEmpty(access.level),
    userId: nonEmpty(access.userId),
    dealerId: nonEmpty(access.dealerId),
    tenantId: nonEmpty(access.tenantId),
  };
}

/**
 * The module gate (§3.1): may this scope reach this object AT ALL?
 *
 * An unknown object key is denied. sundial-sf-query has its own OBJECT_ALLOWLIST and
 * would 404 first, but this function is called by other Lambdas too and must not depend
 * on somebody else having checked.
 */
export function canReadObject(objectKey, access) {
  const a = ctx(access);
  // `tech` reads no object through the generic routes — the tech app has its own
  // (service.tech.self), each scoped to the caller's calls.
  if (a.scope === SCOPES.NONE || a.scope === SCOPES.TECH) return false;
  const def = own(OBJECT_ACCESS, objectKey);
  if (!def) return false;
  if (a.scope === SCOPES.TENANT) return true;
  return def.salesScopes === true;
}

/**
 * May this scope perform this action (§3.6)?
 *
 * ⚠️ THIS IS NOT A RECORD CHECK. `canAction("aurora.design_request", repAccess)` is true
 * for every rep; whether THIS rep may act on THAT customer is assertVisibleRecord()'s
 * question, and the caller must ask both. Conflating them would let a rep fire a design
 * request at any customer id in the tenant.
 *
 * An unknown action key is denied, so a typo in a Lambda fails closed rather than
 * silently authorizing.
 */
export function canAction(actionKey, access) {
  const a = ctx(access);
  if (a.scope === SCOPES.NONE) return false;
  const allowed = own(ACTION_SCOPES, actionKey);
  if (!allowed) return false;
  if (!allowed.includes(a.scope)) return false;
  const levels = own(ACTION_LEVELS, actionKey);
  return !levels || (a.level !== null && levels.includes(a.level));
}

/** Every object key this scope may read -- for the `access.modules` block on /auth/me. */
export function modulesFor(access) {
  return Object.keys(OBJECT_ACCESS).filter((k) => canReadObject(k, access));
}

/** Every action key this scope may perform -- for `access.actions` on /auth/me. */
export function actionsFor(access) {
  return Object.keys(ACTION_SCOPES).filter((k) => canAction(k, access));
}

// ---------------------------------------------------------------------------
// rowFilter
// ---------------------------------------------------------------------------

/**
 * The row filter, in both dialects (§3.2).
 *
 * @returns {{deny: true, code: string} | {deny: false, cache: Array<{column,value}>, soql: string, soqlParams: object}}
 *
 * `cache` is a list of column/value equalities for the PostgREST query; `soql` is the
 * same predicate as a WHERE fragment with values ALREADY ESCAPED via soqlEscapeString-
 * equivalent quoting (see escapeSoqlValue below).
 *
 * ⚠️ THE TENANT CLAUSE IS ALWAYS PRESENT, in every branch including `tenant` scope. The
 * row filter and the tenant filter are the same object here on purpose: making the
 * caller remember to AND `client_sf_id` separately is how a refactor drops it. A context
 * with no tenantId is DENIED rather than filtered on the rep alone -- an unscoped query
 * that happens to be rep-filtered is still a cross-tenant query the day a second tenant
 * exists.
 *
 * ⚠️ THIS IS APPLIED FIRST AND EVERY CALLER FILTER IS ANDed AFTER IT (§1.3). No request
 * input -- `?q=`, `?parentId=`, `field/value` -- can widen it, because none of them can
 * reach inside a conjunction.
 */
export function rowFilter(objectKey, access) {
  const a = ctx(access);
  if (!canReadObject(objectKey, a)) {
    return { deny: true, code: DENY.MODULE_FORBIDDEN };
  }
  const def = own(OBJECT_ACCESS, objectKey);

  if (a.tenantId === null) {
    // No isolation key = no query. Never fall back to "just the rep clause".
    return { deny: true, code: DENY.MODULE_FORBIDDEN };
  }

  const cache = [{ column: "client_sf_id", value: a.tenantId }];
  const soql = [`Client__c = '${escapeSoqlValue(a.tenantId)}'`];

  if (a.scope === SCOPES.DEALER || a.scope === SCOPES.OWN) {
    if (def.unionFilter) {
      // `user` is a union, not an equality (§3.5). Refuse rather than return a filter
      // that would be wrong in a way the caller cannot see.
      return { deny: true, code: DENY.MODULE_FORBIDDEN };
    }
    const column = a.scope === SCOPES.OWN ? def.repColumn : def.dealerColumn;
    const field = a.scope === SCOPES.OWN ? def.repField : def.dealerField;
    const value = a.scope === SCOPES.OWN ? a.userId : a.dealerId;

    // The column must EXIST for the filter to mean anything. §3.3: until the cache
    // column is there the endpoint must DENY, not fall back to unfiltered -- the
    // opposite of the `created_date` "column absent -> stable order" tolerance, because
    // here absence means the filter cannot be applied at all.
    if (!column || !field || value === null) {
      return { deny: true, code: DENY.MODULE_FORBIDDEN };
    }
    cache.push({ column, value });
    soql.push(`${field} = '${escapeSoqlValue(value)}'`);
  }

  return { deny: false, cache, soql: soql.join(" AND ") };
}

// ---------------------------------------------------------------------------
// userFilter
// ---------------------------------------------------------------------------

/**
 * The access levels that mean "Harmon staff" -- the tenant-wide half of the §3.5 union.
 *
 * DERIVED from SCOPE_BY_ACCESS_LEVEL rather than written out again, so a level added to
 * the scope table is automatically part of the union and the two cannot drift. A
 * hand-maintained copy is how "we made Executive Assistant a tenant role" becomes "the
 * dealer's mention picker stopped showing half of Harmon" six months later.
 */
export const TENANT_ACCESS_LEVELS = Object.freeze(
  Object.keys(SCOPE_BY_ACCESS_LEVEL).filter(
    (k) => SCOPE_BY_ACCESS_LEVEL[k] === SCOPES.TENANT
  )
);

/**
 * PostgREST or-expression values are comma/parenthesis delimited and optionally
 * double-quoted. Rather than escape, this REFUSES anything outside a conservative
 * alphabet -- Salesforce ids are alphanumeric and the access levels are our own
 * constants, so a value that fails this is not a value we recognize, and the filter
 * denies rather than emitting an expression whose parse we would be guessing at.
 */
const PG_SAFE = /^[A-Za-z0-9 _-]+$/;

/**
 * The `user` object filter (§3.5) -- a UNION, which is why it is not rowFilter().
 *
 *   tenant        every user in the tenant (today's behavior)
 *   dealer / own  (Dealer__c = mine) UNION (Access_Level__c in the tenant-wide set)
 *   none          deny
 *
 * @returns {{deny:true, code:string} | {deny:false, union:boolean, cache:Array<{column,value}>, cacheOr:string|null, soql:string}}
 *
 * `cache` is the AND-ed equality list (the tenant clause, and only that); `cacheOr` is
 * the PostgREST or-expression for the union half, or null for tenant scope. BOTH must be
 * applied. The OR group can only narrow, because it sits inside a conjunction with the
 * tenant clause.
 *
 * ⚠️ THE UNION IS WHY rowFilter() REFUSES `user`. A single column equality cannot express
 * "my dealer's people plus Harmon staff", and rowFilter returning the dealer equality
 * alone would silently hide every Harmon employee from a dealer's @-mention picker -- a
 * filter that is wrong in a way the caller cannot see. OBJECT_ACCESS.user carries
 * `unionFilter: true` for exactly that reason; these two functions are the pair.
 *
 * ⚠️ `dealer` AND `own` GET THE SAME UNION. `own` narrows RECORDS, not colleagues: a rep
 * who could only mention themselves could not ask anyone anything.
 *
 * ⚠️ ACTIVE-ONLY IS NOT AN ACCESS DECISION and is deliberately absent. GET /sf/users
 * returns active users because a dropdown of departed staff is useless, not because an
 * inactive user is protected. The caller keeps its own `Active__c` / `active` clause;
 * folding it in here would make an endpoint's presentation rule look like a security
 * control, and the next caller that legitimately wants inactive users would have to work
 * around the authorization module to get them.
 */
export function userFilter(access) {
  const a = ctx(access);
  if (a.scope === SCOPES.NONE) return { deny: true, code: DENY.MODULE_FORBIDDEN };
  // Same rule as rowFilter: no isolation key, no query. Never a dealer clause alone.
  if (a.tenantId === null) return { deny: true, code: DENY.MODULE_FORBIDDEN };
  if (!PG_SAFE.test(a.tenantId)) return { deny: true, code: DENY.MODULE_FORBIDDEN };

  const cache = [{ column: "client_sf_id", value: a.tenantId }];
  const tenantSoql = `Client__c = '${escapeSoqlValue(a.tenantId)}'`;

  if (a.scope === SCOPES.TENANT || a.scope === SCOPES.TECH) {
    // No narrowing beyond the tenant -- identical to what the endpoint serves today,
    // which is what makes the tenant-scope shadow comparison free (no second query).
    // A tech is staff: the directory is the @-mention list in the tech app's
    // Communications panel, and everyone in the tenant is fair to tag (amendment 7).
    return { deny: false, union: false, cache, cacheOr: null, soql: tenantSoql };
  }

  if (a.dealerId === null) return { deny: true, code: DENY.MODULE_FORBIDDEN };
  if (!PG_SAFE.test(a.dealerId)) return { deny: true, code: DENY.MODULE_FORBIDDEN };
  // An empty tenant-wide set would silently reduce the union to the dealer half. That
  // can only happen if the scope table is edited into nonsense, and the right answer to
  // nonsense here is the same as everywhere else in this file.
  if (TENANT_ACCESS_LEVELS.length === 0) return { deny: true, code: DENY.MODULE_FORBIDDEN };
  if (!TENANT_ACCESS_LEVELS.every((l) => PG_SAFE.test(l))) {
    return { deny: true, code: DENY.MODULE_FORBIDDEN };
  }

  const levels = TENANT_ACCESS_LEVELS.map((l) => `"${l}"`).join(",");
  const cacheOr = `dealer_sf_id.eq."${a.dealerId}",access_level.in.(${levels})`;
  const soqlLevels = TENANT_ACCESS_LEVELS.map((l) => `'${escapeSoqlValue(l)}'`).join(", ");

  return {
    deny: false,
    union: true,
    cache,
    cacheOr,
    soql:
      `${tenantSoql} AND (Dealer__c = '${escapeSoqlValue(a.dealerId)}' ` +
      `OR Access_Level__c IN (${soqlLevels}))`,
  };
}

/**
 * SOQL string-literal escaping, identical in behaviour to lib/salesforce.js's
 * soqlEscapeString. Duplicated deliberately: lib/access.js is a PURE module with no
 * imports, so it can be unit-tested and reasoned about without a Salesforce client, and
 * an authorization predicate should not depend on a module that does network I/O.
 * The two are four lines each and pinned by a test that asserts they agree.
 */
export function escapeSoqlValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

// ---------------------------------------------------------------------------
// assertVisibleRecord
// ---------------------------------------------------------------------------

/**
 * "May this context see this specific record?" -- as a SOQL existence check.
 *
 * Returns the SOQL to run, or a denial. The caller runs it and treats zero rows as
 * 404 RECORD_NOT_FOUND. This module does no I/O, so it builds the query rather than
 * executing it; that keeps the authorization logic unit-testable without a Salesforce
 * client and keeps every caller asking the same question the same way.
 *
 * @returns {{deny:true, code:string} | {deny:false, soql:string}}
 *
 * ⚠️ A DENIAL AND A MISS BOTH BECOME 404, NEVER 403. A record you may not see must be
 * indistinguishable from one that does not exist -- exactly as cross-tenant reads behave
 * today. A 403 on a record id confirms the record exists, which turns any detail
 * endpoint into an enumeration oracle for a rep who wants to know how big the tenant is.
 * (List and CREATE denials are 403 MODULE_FORBIDDEN, because "this module is closed to
 * you" leaks nothing about any particular record. §3.1.)
 */
export function assertVisibleRecord(objectKey, recordId, access) {
  const id = nonEmpty(recordId);
  if (id === null) return { deny: true, code: DENY.RECORD_NOT_FOUND };

  const filter = rowFilter(objectKey, access);
  if (filter.deny) return { deny: true, code: DENY.RECORD_NOT_FOUND };

  const def = own(OBJECT_ACCESS, objectKey);
  return {
    deny: false,
    soql:
      `SELECT Id FROM ${def.sfObject} ` +
      `WHERE Id = '${escapeSoqlValue(id)}' AND ${filter.soql} LIMIT 1`,
  };
}

/**
 * Does a CACHE ROW satisfy the row filter? The in-memory equivalent of rowFilter, for
 * the single-read cache shortcut (§3.2, "Single read (cache shortcut)").
 *
 * The TEMP guard SKIPS the cache shortcut for a restricted rep, because the field it
 * filtered on was not cached. Once `sales_rep_sf_id` and `dealer_sf_id` are columns, the
 * shortcut can check the row it already has -- which is what removes the live-SOQL
 * bypass and, with it, the 2000-row OFFSET cap that truncates deep pages today.
 *
 * A row missing the filter column returns FALSE, not true: an un-backfilled row is not
 * a visible row.
 */
export function rowMatchesFilter(objectKey, access, row) {
  const filter = rowFilter(objectKey, access);
  if (filter.deny) return false;
  if (!row || typeof row !== "object") return false;
  return filter.cache.every((c) => row[c.column] === c.value);
}

/**
 * Does a `sundial_user_cache` ROW satisfy the §3.5 union? The in-memory twin of
 * userFilter(), for the single-read cache shortcut.
 *
 * rowMatchesFilter() cannot answer for `user`: it delegates to rowFilter(), which refuses
 * the object outright. Asking it anyway would return false for every user row and blank
 * the mention picker's single reads -- a denial produced by the wrong function, not by a
 * rule. So the union gets its own row check, and rowVisible() below is what callers use
 * so they never have to know which is which.
 *
 * A row missing `access_level` is not Harmon staff (the column is null for a user whose
 * Access_Level__c is unset, which resolves to `none` anyway). A row missing
 * `dealer_sf_id` is not in my dealer. Both fail closed.
 */
export function userRowMatches(access, row) {
  const f = userFilter(access);
  if (f.deny) return false;
  if (!row || typeof row !== "object") return false;
  if (!f.cache.every((c) => row[c.column] === c.value)) return false;
  // Tenant scope has no union half -- the tenant clause above is the whole filter.
  if (!f.union) return true;
  const a = ctx(access);
  if (row.dealer_sf_id != null && row.dealer_sf_id === a.dealerId) return true;
  return TENANT_ACCESS_LEVELS.includes(row.access_level);
}

/**
 * "May this context see this cache ROW of this object?" -- the ONE row check callers use.
 *
 * Dispatches on the object's own shape (`unionFilter`) so no Lambda has to remember that
 * `user` is answered by a different function. Forgetting that is not a hypothetical: it
 * is the exact mistake that would silently deny every user row on the cache shortcut.
 */
export function rowVisible(objectKey, access, row) {
  const def = own(OBJECT_ACCESS, objectKey);
  if (!def) return false;
  return def.unionFilter
    ? userRowMatches(access, row)
    : rowMatchesFilter(objectKey, access, row);
}

// ---------------------------------------------------------------------------
// The /auth/me access block
// ---------------------------------------------------------------------------

/** Sundial_User__c.Portal_Experience__c's one value that opens the dealer app. */
export const DEALER_APP_EXPERIENCE = "Dealer App";

/**
 * Which shell a login lands in (2026-10-28): 'dealer' (the /dealer app) or 'office' for
 * a sales scope, null for every other scope (tenant / tech / none have one home each).
 *
 * ⚠️ NOT A ROLE. It changes no scope, manifest, action or RLS — a sales user in the
 * office portal sees exactly the rows they would see in the dealer app. It only answers
 * "which app opens", and only for dealer / own.
 *
 * 'dealer' ONLY on an exact 'Dealer App'. Blank (every user from before the field) and
 * 'Office Portal' both mean office, so nobody's portal moves under them; the dealer app
 * is opt-in per user (new sales users are stamped 'Dealer App' by sundial-user-admin).
 */
export function shellFor(scope, portalExperience) {
  if (scope !== SCOPES.DEALER && scope !== SCOPES.OWN) return null;
  return portalExperience === DEALER_APP_EXPERIENCE ? "dealer" : "office";
}

/**
 * The `access` object returned by GET /auth/me (§1.3) and mirrored into the
 * server-owned columns on public.profiles.
 *
 * The client REFLECTS this and never decides from it (§4.5): it hides navigation and
 * buttons the server would refuse anyway, so a rep does not meet a 403 in normal use.
 * A stale client is therefore safe -- it can only render a subset of what the server
 * already agreed to send. That is why this block is safe to ship before the enforcement
 * that backs it, and why Phase 1 ships it while Phase 2/3 do the enforcing.
 *
 * `shell` (2026-10-28) is where the login lands — see shellFor. It is passed in rather
 * than read by resolveScope because it is NOT part of the access decision.
 */
export function accessBlock(scopeCtx, { portalExperience = null } = {}) {
  const a = ctx(scopeCtx);
  return {
    level: scopeCtx?.level ?? null,
    scope: a.scope,
    shell: shellFor(a.scope, portalExperience),
    userId: a.userId,
    dealerId: a.dealerId,
    tenantId: a.tenantId,
    dealerActive: scopeCtx?.dealerActive ?? null,
    dealerInternal: scopeCtx?.dealerInternal ?? null,
    modules: modulesFor(a),
    actions: actionsFor(a),
  };
}

/** The three server-owned scope columns on public.profiles (§5.2). */
export function profileScopeColumns(scopeCtx) {
  const a = ctx(scopeCtx);
  return {
    access_scope: a.scope,
    access_level: scopeCtx?.level ?? null,
    dealer_sf_id: a.dealerId,
  };
}
