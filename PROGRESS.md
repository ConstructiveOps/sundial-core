# Sundial — Progress Log

## 2026-12-31 — Estimate approval check and hidden markup (D-072 am. 24) — live, live check passed

**Built** on `fix/estimate-approval-and-markup`.
- **`lib/estimate-print.js`**: `spreadMarkup` (the markup shared over the printed lines, exact to the cent) and `estimateFingerprint`.
- **Public page**: the GET returns `seen`; accept refuses a changed estimate with `409 ESTIMATE_CHANGED` before any write. The approval's activity row keeps the fingerprint. The PDF link shows only while the PDF says what the page says.
- **Send** stores the fingerprint in the version log. **Invoice issue** hands the markup to the first PDF.
- Printing only: `totals.js`, stored amounts and the Acumatica numbers are unchanged.

**Proof that documents with no markup did not change.** 3,040 made-up estimates, invoices, job reports and photo reports (240 of them PDFs), including ones whose stored totals do not add up, made by the old and the new code: all identical.

**Tests.** Full suite 2,557: 2,555 pass, 2 fail. Both also fail on untouched `master` and are in TASKS: `growth.test.js` "(c) --apply --customers 150" and the `hcp-import.test.js` dry-run test. A new worktree needs `npm ci` and a copy of the git-ignored `migration/demo/probe.json`, or 47 more demo tests fail.

**Live, on Tim's go** (same day). Merged (`ceedab3`), full suite again: 2,555 of 2,557, the same two failures. Live code saved first, both copies matching what AWS was running. Deployed `sundial-service-estimate` at 2:22 PM and `sundial-service-public` at 2:23 PM Arizona. Nothing else.

**After the deploy.** Both functions start and answer: an unknown estimate link gives 404, an office route without a login gives 401. No errors in the logs in the first eight minutes, but those two requests were the only traffic. The check on a ZZ estimate followed later that day.

**Live check, ZZ estimate EST-03394, all passed** (made-up amounts, 10% discount, 10% markup, sent with via Manual only).
- First send: the page and the PDF both print $218.00 + $130.80 = $348.80, less $32.00 = $316.80, the stored total. No original price and no markup amount on either.
- After a price change: new `seen`, PDF link gone, new total $366.30. Accept with the old `seen`: `409 ESTIMATE_CHANGED`, the estimate and its lines unchanged, no approval in the activity, no notification.
- Sent again: the PDF link is back and version 2 matches the page.
- Tax was $0.00, because the test customer has no city. Tax together with a markup is covered by the automated tests only.
- No accept that could succeed was sent. The estimate is archived. No errors in either log since the deploy.

## 2026-12-30 — The first vendor refresh, and the daily one (D-099 am. 3)

**The first Acumatica call of the PO work**, on Tim's go: one manual run of `sundial-cache-sync` `{ "task": "vendors" }` at 11:48 AM Arizona, no `force`, AWS CLI retries off. No tax or vendor run had been refused in the hour before. It came back `ok` in 6 seconds: 950 vendors read, 548 active, none unreadable, none marked inactive. The table holds the same counts.

**The daily copy is on.** `wire-vendor-refresh.ps1 -ManualRunWasOk`: rule `sundial-cache-sync-vendors`, 5:20 AM Arizona, enabled, one target. Its first scheduled run is 2026-12-31. No Acumatica write, no other Acumatica read, no Lambda deploy.

## 2026-12-28 — Service purchase orders, Phase 2 Part 3: the draft routes (D-099 am. 4) — live

**Built.**
- **`lambdas/sundial-service-po`:** list, create, read, edit and cancel a draft PO on a work order, plus the vendor and item pickers. The four Acumatica routes exist and refuse; there is no Acumatica code in the bundle.
- **`sfSaveAll`** (`lib/salesforce.js`): several records in one all-or-nothing Salesforce request.
- **`Request_Id__c`** on the PO: a double click or a lost answer cannot make a second PO.
- Three activity events, never with an amount. The contract for the portal: `docs/integrations/service-po-api.md`. Scripts to create the Lambda and wire the routes.

**Live, on Tim's go** (same day), in this order: merged (`82f689d`); `Request_Id__c` deployed from a copy of the package without `destructiveChangesPre.xml` (validation created that one field and deleted nothing); `sundial-service-po` created with the shared role and two time limits; `sundial-auth-proxy` deployed, sign-in checked at once; routes wired. No Acumatica call. `sundial-reports` untouched.

**Live check, ZZ work order SVC-02402, all passed.**
- Create with two lines covering one estimate line; the same `requestId` again gave the same PO.
- An edit that changed one line, deleted one and added one: Salesforce holds exactly those lines. The all-or-nothing delete works.
- Two refused saves, one with only the last of five writes bad: nothing changed, down to the modstamps.
- `PO_CHANGED`, `LINE_COVERED`, the closed gate on all four routes, and 403 for a Manager on every route.
- Job costing: every figure the same with the draft, and after the cancel. Its list names the PO, marked as not counted; the API doc now says so.
- Canceled; the covered line is free. `PO-10000` stays in Salesforce as Cancelled.

**Tests.** Full suite 2,541: 2,538 pass; the 3 failures are the ones already failing on `master`, named in TASKS (D-098).

## 2026-12-28 — Service purchase orders, Phase 2 Part 1: the shared cost rule (D-099 am. 1) — costing card live, dashboard rolled back

**Built.** `lib/service-material.js`, used by the job costing card and the dashboard margin. New report type `service_pos`; the margin's drill has a second list (purchase orders) and its detail counts the POs that cover no line, with their cost. The costing card reads POs by work order, with or without an estimate.

**Deployed.** Merged and pushed (`d94444e`). `sundial-service-estimate`: live. `sundial-reports`: deployed, then **rolled back to `cffa419`**, so `master` is ahead of what runs.

**Proof, with 0 purchase orders in the cache.**
- Costing card, the 25 most recently changed paid work orders, minutes before and after: every existing field identical. Only the three new keys were added, at zero.
- Margin arithmetic, old and new code on the same live lines, four periods: identical.
- The margin tile itself was already "not available" before the deploy (88% to 94% of line revenue has no cost; the limit is 20%), so it had no number to compare.

**Why the rollback.** After the deploy, margin, average ticket and hours per job timed out (8 s a tile); the margin did on 10 of 13 loads. Before it, 8 of 8 test loads had no timeout. The new code adds two engine reads (27 to 29). **The cause is not settled:** each query alone takes 0.1 to 0.4 s in both versions, and the rolled-back version then had timeouts too, on 2 of 16 loads and later the margin on all four periods of one run. Repeated test loads slow the database for everyone, so part of this is the testing itself.

**Later the same day.** The logs show the old version timing out at 1:11 PM too, on 27 reads, before the Part 1 deploy, so the new code is not proven to be the cause. Two portal screens timed out at 1:46 and 2:00 PM while the test loads ran: no more repeated loads in the working day. Tim's decision: `sundial-reports` stays on `cffa419` for now.

**The margin asks before it reads POs** (D-099 am. 2, merged, not deployed). No PO counts → the same 27 engine reads as `cffa419`. One does → 29, the POs after the lines. A failed check → the margin is not available.

**A deleted estimate line now leaves the cache** (`dropCachedLine`, used by `deleteLine` and `saveLabor`). The sync never sees a hard delete, so the row stayed and the dashboard margin kept counting it. If the cache delete fails, the row is flagged stale and the user's action still succeeds. Deployed `sundial-service-estimate`; one read of the margin's lines before and one after: identical. A single dry run of the service line reconcile: 43 of 6,856 cached lines no longer exist in Salesforce. Nothing was purged. Suite: 2,490 of 2,493, the same 3 known failures.

**Part 2 built on `feature/service-po-lists`, stopped at its SQL** (D-099 am. 3). The daily vendor copy (`lib/acumatica-vendors.js`, `sundial-cache-sync` `{ "task": "vendors" }`), the items table (`sql/2026-12-28_service_po_items.sql`), the demo's invented lists, the wiring script and the runbook. Tested with fakes only: nothing merged, deployed or run, and no Acumatica call.

**Part 2 deployed, leftover lines removed** (same day). Tim ran the items SQL; `feature/service-po-lists` merged, `sundial-cache-sync` deployed, the demo's lists seeded (10 vendors, 4 items). The next 5-minute sync (6 objects) and 30-minute sync (10 objects) both finished clean. No Acumatica call and no vendor refresh.

The service line reconcile found 43 of 6,857 cached lines gone from Salesforce and removed all 43 (dry run, then once for real, no force). The margin's lines, read once afterward, dropped as expected in every period. The figures went to Tim, not into this public repo.

**Tests.** Full suite 2,489: 2,486 pass; the 3 failures are the ones already failing on `master`, named in TASKS (D-098).

## 2026-12-28 — Service purchase orders, Phase 1 is live (D-099)

Tim ran `sql/2026-12-28_service_po.sql` (check 11, 0, 3, 0). Merged to `master` (`ff1fea8`).

**Deployed, in this order:** sundial-sf-update, sundial-sf-query, sundial-cache-sync, sundial-reports. `wire-cache-sync-schedule.ps1 -SkipResync` put `po_line` in the 30-minute rule. No Acumatica call.

**Live checks (ZZ test users, no record created).**
- PATCH and POST on `po`, `po_line` and `po_credit` as the ZZ admin and the ZZ manager: all 12 refused, `400 PO_READ_ONLY`. The three objects still hold 0 rows.
- `GET /sf/po` and `/sf/po_line` answer 200 for both; a manager filtering POs by an amount gets `403 COSTING_FORBIDDEN`, an admin does not.
- Work order SVC-02908 (ZZ PORTAL TEST): full read 200, status New → Triaging → New, confirmed in Salesforce each time.
- One cold sync run by hand: all 10 objects ok, `po_line` included (0 rows).
- Every report type's catalog and `/dashboards/me` answer 200 for both users.
- `verify-demo-isolation.mjs --after-sync`: passed, POs and PO lines counted as tenant rows (0 and 0).

**Coverage doc.** The generator refused to refresh it: 8 columns "missing". Six were Salesforce's own system fields on the PO line, left out on purpose (`systemFields: false` now says so). Two are the Wi-Fi network name on Customer and Solar, whose cache SQL is still an open D-095 task; `--doc-only` writes the doc and marks them as waiting.

## 2026-12-28 — Service purchase orders, Phase 1: the foundation (D-099) — built on `feature/service-po-foundation`

**Asked (Harmon, via Tim).** The office writes a PO on the work order, Sundial creates it in Acumatica, and its cost shows on the work order. This phase is the foundation only: no route, no Acumatica call.

**Built.**
- **Salesforce, live** (`salesforce/service-po-2026-12/`): `Sundial_PO__c.Client__c` now points at the tenant (it pointed at a user, so POs could not be isolated); the retired ticket lookup is gone; work order, vendor and push fields; new `Sundial_PO_Line__c`; `Covered_By_PO__c` on the service line. Deployed with zero PO and credit rows, granted to the integration user, confirmed by a describe as that user.
- **`sql/2026-12-28_service_po.sql`:** PO columns, the PO line cache, the vendor list, the push ledger, and the report catalog rows.
- **Code:** PO amounts behind the cost gate, in reads and reports; `service.po.write` (Admin / Executive); generic writes to POs, lines and credits refused; POs and lines synced and readable; the demo isolation check treats both as tenant rows.

**Found on the way.** Hiding a cost column was not enough: a Manager could still filter by it and learn the value. Closed for POs, and for the price book and service lines, which had the same gap. `verify-isolation.test.js` was not in `npm test`; it is now.

**Corrected.** `service-workflows.md` §7.5, D-065 and the discovery doc said an Acumatica PO push shipped in Phase 1. Only the commission engine exists. The 406 outage of this morning is in the commission PO runbook.

**Tests.** Full suite 2,479: 2,476 pass; the 3 failures are the ones already failing on `master`, named in TASKS (D-098).

## 2026-12-21 — "Request a change": the Harmon pilot's backend (D-098) — on `feature/change-requests`, not deployed

**Asked (Tim).** A Super Admin photographs the page, marks it up, says what they want, and it reaches Constructive Operations. Intake only. The contract is `docs/sundial-template/CHANGE-REQUESTS.md` section 4, so the module ports to the template.

**Built.**
- `sql/2026-12-21_change_requests.sql`: two tables, service role only.
- `lib/change-requests.js`: the access rule (`changeRequestRights`), validation, picture decoding by the actual bytes. `lambdas/sundial-notify/requests.js`: the five routes, pictures, emails and bells.
- `lib/identity.js`: `authEmail`, the verified token's email. `/auth/me`: `changeRequests: { canCreate, canReview }`. `lib/notify.js`: the `requests` office category.
- `scripts/wire-change-request-routes.ps1`. No IAM step.

**Found on the way.** `sfsolproj` was publicly listable and readable (listing closed the same day, below), so the pictures are KMS-encrypted and served by 15-minute links (Harmon only; the template has a private bucket). `sundial-notify` had no env vars, so it needs the email ones. Lambda's 6 MB request limit means the portal must shrink the pictures. Checking the encryption with a KMS DescribeKey appears to have made AWS create its standard `aws/s3` key in the account (no monthly fee).

**Tests.** 31 new tests: every route, every access rule (an Admin and an Executive who are not Super Admins, a technician, a rep and a dealer are all refused), the SQL on PGlite. Full suite 2,418: 2,415 pass; the 3 failures are the ones already failing on `master`, named in TASKS.

**Bucket policy narrowed (2026-12-21).** `sfsolproj` went from public `s3:List*` + `s3:Get*` on the bucket and its objects to public `s3:GetObject` on objects only (`PublicReadObjectByLink`). Verified: anonymous listing is refused, a file still opens by its link. Files stay readable by anyone holding the link, as Tim wants; request pictures stay KMS-encrypted.

**Lifecycle rule changed (2026-12-21).** The `sfsolproj` rule `archive-old-files` (prefix `SUNDIAL/`, 365 days) went from `GLACIER` to `GLACIER_IR` (Glacier Instant Retrieval), so files older than a year stay openable by link.

**Not done yet.** Nothing is deployed, the SQL has not been run, and that S3 refuses an anonymous read of these pictures has not been seen live: TASKS step 8 checks it.

**Done since: live, verified 2026-12-30.** TASKS steps 1 to 8 are complete: both tables exist with RLS on and 0 policies, both Lambdas have `CHANGE_REQUEST_REVIEWERS`, the routes answer (401 without a sign-in), and a request picture's plain S3 address is refused (HTTP 400 InvalidArgument, because the object is KMS-encrypted; not the AccessDenied wording in step 8, same outcome).

## 2026-12-21 — Dashboards: Executives get the overview first; a fuller Residential dashboard (D-094 am. 1)

- **Who gets which dashboard.** `pickAssignment` is now user → (an Executive's) access level → department → access level (`LEVELS_BEFORE_DEPARTMENT`). On Harmon 9 Executives move to the Executive overview (8 from Residential, plus Beth Butts from Service); Beth Butts keeps Service by a new user override; Admins and Managers are unchanged. conops-demo: its Executive moves from Residential to the overview.
- **Residential dashboard**, nine widgets: Cycle time · Budget GP % · Projects sold (count + contract $, Sales $'s definition) · Installs completed; Open projects by stage (bar, the picklist's order); Installs per month (12 months); Open projects with no change in 14 days (list; Billing and Billing Complete - Pending Closeout left out and said in the note; oldest first; linked); Labor hours vs budget and GP a month after install at half width. Every new widget has a drill. Coverage on Harmon's solar cache: contract date 85% of all projects (~99% of those created in 2026), contract amount on all but one of the last 12 months' contracts, stage 4,576 of 4,582, last modified 100%, install complete 81% of the open post-install projects.
- No new index (the untouched cutoff is not a period filter — named in the index test); no SQL to run.
- Glossary: install complete / the dashboard's open projects / untouched projects (regenerated).
- **Tests:** full suite 2,387: 2,384 pass; the 3 failures are already in TASKS and fail on the untouched `master` too — the two `scripts/demo-seed/growth.test.js` cases and `scripts/hcp-import.test.js`. Dashboard tests 54 of 54.
- **Deployed** `sundial-reports`; seed dry run → Harmon: Residential's 9 widgets + Beth Butts; conops-demo: Residential's 9 widgets; applied; a re-plan finds nothing. **`verify-dashboards.mjs`: 73 checks, ALL PASSED** (a new R section: the nine Residential widgets answer, every drill runs, projects sold / installs / open by stage / untouched equal their drills, contract $ = Sales $).
- **Overview timing:** the verify's run and a second check right after the deploy were slow (median 2.1 s; 8–23 s with gross margin / hours per job TIMED_OUT twice) — the Service line / call / invoice reads, not the new widgets; re-measured a few minutes later at 0.6–1.7 s with an occasional 5–7 s run. Not changed by this work; watch it (TASKS).

## 2026-12-21 — Service bug fixes (Paige, Dec 18): the saved values reach the cache at once; a new intake reopens the customer (D-097, D-074 am. 7)

**Asked (Paige King via Tim).** (1) SVC-00006, closed in the portal by Beth (Scheduled → Closed, Dec 17 23:29 UTC), stayed on "Work Orders untouched for two weeks" until the next sync: `sundial-sf-update` only flagged the row `is_stale`, and the dashboards / reports read the cache columns as they are. (2) A real new Service intake on a customer whose Service stage is blank, Resolved or Closed should put them back in New.

**Built.**
- `lib/cache-write-through.js` (new): after a successful PATCH, `sundial-sf-update` writes the saved values into the cache row — job, estimate, servicecall, customer only, mapped through the generated report catalog (sfField → column), blank → null, 15-character ids / unknown fields left to the sync, `is_stale` stays true, `lastmodifieddate` = the save time for job / estimate / servicecall. **The customer's sales `Stage__c` is never written** (the dealer / rep push trigger on that column); solar is not covered for the same reason. Refused values fall back to `{ is_stale: true }`; nothing fails the save.
- `sundial-sf-update`: a job PATCH that really changes `Status__c` stamps `Status_Changed_At__c` (compared with the pre-read; the same status or a failed pre-read stamps nothing; kept out of the activity diff; the report-date move is unchanged).
- `lib/service-intake-alerts.js`: `intakeSkipReason` — ONE "is this an intake" rule for the bell and the stage (partner Bill To, Came in by = Internal, no answers are not); `serviceStageForIntake` — blank / Resolved / Closed → New, every open working stage stays.
- `sundial-service-estimate`: `reopenServiceStage` on all five paths that ring the intake bell — Add to Service, New Estimate, New Job, the website call-me (`clubRequest`) and online booking (`clubTruckRoll`, at checkout start). Re-reads the stage; describe-guarded; best-effort; a reopen (Resolved / Closed → New) clears `Service_Resolution__c` / `Service_Resolved_Date__c` in the same write, the old values on the `customer_tagged` activity row (`via: "intake"`, `cleared`). Tim: yes to the clearing, no backfill, a1P7y00000CejdpEAB left alone.
- Not covered (named in the plan): writers that only flag stale (the dispatch board / tech app, the estimate Lambda's own writes incl. invoices and Stripe, the notify day-of sweep), new records, Flow / Setup edits, formula columns — they still wait for the sync.

**Tests.** `lib/cache-write-through.test.js` (new, 5), sf-update `rules.test.js` (+5), `lib/service-intake-alerts.test.js` (+2), the estimate Lambda's `test.js` (+5, all five paths). Full `npm test`: 2,382 tests, 2,379 pass, 3 fail — the 2 known demo-seed tests and `scripts/hcp-import.test.js` line 219, which fails the same way on the untouched `master` (TASKS).

**Deployed 2026-12-21** (esbuild inputs confirmed): sundial-sf-update, sundial-service-estimate, sundial-notify (bundles the alerts file only). No Salesforce or Supabase change.

**Live check (ZZ only).** SVC-02908 (`a1c7y00000Y03OzAAJ`, archived, no calls, under "ZZ PORTAL TEST — DO NOT USE") through `PATCH /sf/job/{id}` as the ZZ admin test user: New → Triaging → back to New. Right after each save the cache row had the new status, `lastmodifieddate` and `status_changed_at` at the save time, `is_stale` true and `last_synced_at` still Dec 17 — from the write, not a sync. Nothing in our code rings on a job status change (sf-update notifies only for customer edits; the only cache trigger is on the customer cache); Salesforce Flows cannot be inspected by the integration user.

## 2026-12-18 — "Service Job" is "Work Order" for Harmon; inverter budget labels (D-096, D-078 amendment 1)

**Asked (Tim).** Harmon calls a service job a "Work Order". Display text only — no API name, table, column, route, JSON key or Acumatica mapping changes. And on the Budget tab (Customer + Solar): "Microinverter/String Inverter Unit Cost" with help text, "Microinverter/String Inverter Qty"; defaults and math unchanged.

**Salesforce (org-wide, Tim's call: conops-demo and Constructive Ops see it too).** `salesforce/work-order-labels-2026-12-18/`, retrieved live and edited in place: the object's label / plural ("Work Order(s)"), its Name field ("Work Order Number"), the four lookups labelled "Service Job", eight related-list labels, and the two inverter fields on both objects. No list views, tab, screen flow or email template mentioned a service job. The first validation ran the org's local tests and two unrelated Apex tests failed (TASKS); NoTestRun is refused in production; validated with RunSpecifiedTests FileStorageAuditTest (`0Af7y0000038oHFCAY`, 17/17, 1/1) and quick-deployed (`0Af7y0000038oIrCAI`). Describe confirms every label; the help text is on both Unit Cost fields; Solar defaults still 109.93 / 0, Customer has none.

**Backend — per tenant (D-096).** `lib/job-noun.js` + `jobNoun` in `sundial/brand` ("Job" when blank; Harmon "Work Order", set 2026-12-18, no other key touched):
- Documents: the job report's title / label / meta row, the photo report's and the invoice's "Job" row.
- Customer messages: the job-report email subject + text, the appointment email's and the "on my way" text's "(Job SVC-…)".
- Notifications: money received / failed, the approved-online note, the overrun reminder, inbound texts, `jobLabel`'s fallback.
- Error messages the portal shows (no estimate, already invoiced, no tax zone, billed or closed, photo / key not on this job, no mobile number, …) and the send box's "On the job" phone option.
- Reports: type / catalog / run-column labels, CSV and scheduled-email headers say the tenant's word (`relabelServiceJob` at the reports Lambda's edge; the generated catalog is unchanged). Dashboards: `service.*` widgets only (`relabelServiceWidget`); solar titles untouched. The report assistant got one line that "work order" and "service job" are the same record.
- Left alone (Tim): the sf-update tax-zone refusal, the "Job Report" Files category, solar "job" text, every API name.

**D-078 amendment 1.** Harmon now reads `sundial/brand` on the paths that print the word (cached five minutes per Lambda); the D-078 board test asserts at most one read per handler and that the primary tenant's NAME still never comes from the secret.

**Tests.** 2,362 / 2,364 — the two known `scripts/demo-seed/growth.test.js` failures (a local, git-ignored `migration/demo/plan.json`). New `lib/job-noun.test.js`.

**Deployed (2026-12-18).** sundial-service-estimate, sundial-service-board, sundial-service-public, sundial-notify, sundial-sms, sundial-reports; and, because they bundle the changed `lib/` files (esbuild inputs checked), sundial-comment-notify, sundial-sf-update, sundial-auth-proxy, sundial-user-admin.

## 2026-12-17 — Paige's Dec 15 answers: partner work orders never ring; estimate follow-ups and a send message (D-074 am. 6, D-072 am. 23)

**Asked (Tim, from Paige King, 2026-12-15).** The intake bell covers new requests from the intake questions or the website; Beth, Ellen and Yvonne get it; internal and partner work orders (APS) never ring it. On the Service Estimates board, "First Follow-Up" and "Second Follow-Up" after Sent, and a message on send / resend. Tim's answers (2026-12-17): Manufacturer silent too; "New Service customers" skips partner jobs too; Hand to Sales not this round; "Internal" added to `Intake_Channel__c` in Setup; the two reminder fields relabeled "First / Second Follow-Up Sent At".

**Checked first (read-only, 30 days).** The Bill To TYPE separates partner jobs (145 Leasing Partner, 15 Other, 8 Internal Warranty, 1 Manufacturer, 26 Customer); `Intake_Channel__c` cannot (every popup job says Phone). Rule A and the final rule both give 64 bells, 0 partner; under 7fcc4a5 no partner job rang. `Reminder_1/2_Sent_At__c` were empty on all 982 estimates.

**Changed.**
- `lib/service-intake-alerts.js`: `isPartnerWorkOrder`, `PARTNER_BILL_TO_TYPES`, `INTERNAL_INTAKE_CHANNEL`, `NOT_AN_INTAKE`. `alertNewIntake` skips `partner_work_order` / `internal_work_order`; `alertUnassignedCustomer` skips `partner_work_order`.
- `sundial-service-estimate`:
  - `intakeAlerts` takes the job's / estimate's `billToType` and the job's `intakeChannel`.
  - `sendEstimate`: `message` (≤ 500, `400 MESSAGE_TOO_LONG`) and `followUp` 1 / 2 (`409 FOLLOW_UP_NOT_SENT`, `409 FOLLOW_UP_ORDER`, `400 FOLLOW_UP_INVALID`), checked before anything is recorded; the date stamped in the send's write; `followUp` / `message` on the Version_Log entry (only when used) and the activity row; the response adds `followUp`, `firstFollowUpAt`, `secondFollowUpAt`.
  - `buildEstimateEmail` / `buildEstimateText` take `message`; blank = byte-for-byte today's.
  - `fields.js`: `ESTIMATE_SELECT` reads both dates (shared with sundial-service-public).
- `sundial-sf-query`: the estimate list projection adds `reminder_1_sent_at`, `reminder_2_sent_at`, `last_viewed_at` (pinned in `list-projection.test.js`).
- `docs/Sundial_Estimate_Fields_by_Section.xlsx`: the two relabels, and five descriptions brought up to the catalog's (they had been hand-edited into the JSON in D-072 am. 19 / 21, so every regeneration rolled them back). Report catalog regenerated (also picks up live picklist values: "Internal", two dealer names, the APS financing values; the catalog SQL is unchanged — nothing to run). Glossary: follow-up terms; `lib/report-glossary.js` regenerated.
- `sql/2026-12-15_intake_bells_ellen_yvonne.sql` (committed, **not run** — Tim runs it after the deploy).
- Docs: DECISIONS (D-074 am. 6, D-072 am. 23), CLAUDE.md, `docs/api-endpoints.md`, `docs/integrations/push-notifications.md`, `docs/service-workflows.md`, `docs/service-data-model.md`, `docs/reporting-glossary.md`, TASKS (Hand to Sales open).

**Tests.** `lib/service-intake-alerts.test.js` (every partner type silent for both bells, Internal, Customer / blank still ring). `lambdas/sundial-service-estimate/test.js`: the popups with each partner Bill To (new customer + an answer: no bell), a partner estimate, an Internal job, a Customer job still rings; the send: Draft refused, too long refused, blank message identical, message placement and escaping, the text's layout, order and once-each, Manual follow-up, Approved refused. Full suite 2357 tests: 2355 pass; the 2 failures are `scripts/demo-seed/growth.test.js`, which fails on master without this change too.

**Deployed (2026-12-17).** By bundle (esbuild metafile of every Lambda): `lib/service-intake-alerts.js` → sundial-service-estimate, sundial-sf-update, sundial-notify; `sundial-service-estimate/fields.js` → sundial-service-estimate, sundial-service-public; `sundial-sf-query/index.js` → sundial-sf-query; the report catalog + glossary → sundial-reports. sundial-service-public also carries the D-095 Wi-Fi code, which was already live before this deploy (fields in the org, `sundial-wifi-form-tick` enabled, the sweep running in `test` mode since at least 19:49 UTC); this deploy changed nothing about it. No route, no SQL, no Setup from this change.

**harmon-crm needs list (7fcc4a5 + this change).**
1. *(7fcc4a5)* Job page → Card on file → Text link: a dropdown from `phoneOptions` + "Enter another number", the number editable and prefilled from `sendDefaults.phone`, sent as `toPhone`; the email box editable the same way; show `RECIPIENT_INVALID` / `NO_PHONE` messages.
2. *(7fcc4a5)* Settings → Notifications: "New Service intakes" (`service_new_intake`) and "New Service customers" (`service_new_customer`) in `lib/notify-api.ts`; each shows `notify_prefs[key] ?? defaults[key]` from `GET /notify/config` (never a portal-side default); bell icon / label for kinds `intake` and `customer_unassigned`.
3. `NewServiceModal.tsx` "Came in by": add **Internal** (sent as `intakeChannel: "Internal"`).
4. `components/service/types.ts` + `ServiceEstimatesPage.tsx`: the estimate row gets `reminder_1_sent_at`, `reminder_2_sent_at`, `last_viewed_at`; the board column is derived — Sent / Viewed with `reminder_2_sent_at` → **Second Follow-Up**, with `reminder_1_sent_at` → **First Follow-Up**, else the status; order Draft, Sent, First Follow-Up, Second Follow-Up, Viewed, Approved, Declined, Expired, Invoiced; a follow-up card shows "Viewed {date}" when viewed; the status filter offers both follow-ups; a table "Follow-up" column ("1st · Dec 18"). Never send these as a status.
5. The estimate's Send box: a message box with a counter out of 500; a tick "Count this as the First follow-up" (Second once the first is done), **unticked by default, shown only on Sent / Viewed**, usable with Via = Manual for a phone follow-up; show `MESSAGE_TOO_LONG`, `FOLLOW_UP_NOT_SENT`, `FOLLOW_UP_ORDER` as returned.
6. `service-api.ts` `sendEstimate`: `message?`, `followUp?: 1 | 2`; response `followUp`, `firstFollowUpAt`, `secondFollowUpAt`.
7. Estimate page: "First Follow-Up Sent At" / "Second Follow-Up Sent At" (the read returns `Reminder_1_Sent_At__c` / `Reminder_2_Sent_At__c`). If a generated estimate field config carries the old "Reminder 1 / 2 Sent At" labels, regenerate it from the workbook.
8. `docs/portal-feature-inventory.md`: rows for the two Settings switches, the card Text-link box, the follow-up columns and the send message; then conops-demo.

## 2026-12-17 — Homeowner Wi-Fi for battery installs: fields, rule, form backend, emailed link (D-095)

**Asked (Tim, after the 2026-12-16 meeting with Harmon's residential ops).** A form at sundialcrm.com, emailed automatically after the Solar project is created and before Audit; Wi-Fi fields on Customer and Solar, copied at create.

- **Salesforce package** `salesforce/wifi-fields-2026-12-17`: 8 fields, rule `WiFi_Required_Before_Audit`, permission set `Sundial_WiFi_Fields`; README has the deploy steps. Collision check: no Wi-Fi field existed on either object. **Not deployed yet (Tim).**
- **`lib/wifi-form.js`** (tokens, validation, send switch, the email) and **`lambdas/sundial-service-public/wifi.js`** (view, submit, sweep), wired into `index.js`. `wifi.test.js` (9 tests: routes via the real router, CORS, 404/410, the GET never returns saved values, submit writes the Customer and only its open projects, nothing secret in the logs, sweep test/off/live, tenant gate, the email). In `npm test`.
- **`scripts/wire-wifi-form.ps1`**: routes, email settings + `WIFI_FORM_SEND_MODE=test`, `ses:SendEmail`, the 15-minute rule. **Not run (AWS change, Tim's yes).**
- Not deployed: `sundial-service-public` waits on the package (the sweep's query needs the fields).

## 2026-12-17 — Dashboards: ZZ test overrides for the portal; marketing-spend PUT response documented (D-094)

- **`docs/api-endpoints.md`:** `PUT /dashboards/marketing-spend` returns counts, never the saved rows — `rows` = how many the request sent (what the year now holds), `upserted` = inserted or changed, `deleted` = dropped; with a worked example. Re-read the grid with `GET`.
- **Portal test coverage (Harmon, ZZ TEST users only):** `scripts/seed-dashboards.mjs` now keeps zz-manager (`a1O7y00000tT2tBEAS`, Manager) → **Service** and zz-exec (`a1O7y00000sfFDhEAM`, Executive) → **Sales** as user overrides, so the Dashboard page can be exercised on both without a live login. Dry run → 2 to write, 9 right; applied; a re-plan finds 11 right.
- **`scripts/verify-dashboards.mjs`** reworked around them: zz-admin is the overview-by-level user (and the timing run); the Manager's GATED margin is read on its own Service dashboard, the Executive's cost per lead on its own Sales; a seeded override it moves for a check (zz-manager → Sales for the GATED cost per lead) is put back in the same run and at cleanup (a re-seed also restores it), and the end checks both are intact. **52 checks, all pass**; overview median 680 ms.
- No Lambda change, nothing deployed.

## 2026-12-17 — Tech app: cancelled calls off the tech's day (`fix/tech-day-hide-cancelled`)

**Asked (Paige King, Harmon, 2026-12-16).** Cancelled appointments stay on the techs' schedules; Harmon wants them off the tech's active schedule while the office keeps the history.

**Cause.** `techDay` (`GET /service/tech/day`, the phone's Today list) read every call on the tech's day with no status filter, so a cancelled call stayed on the card list. The Schedule tab, the "next day" lookup and the office board already left Cancelled out. On SVC-02645 a cancelled Building A visit sat above the live Building D one in the same 7–9 slot on Jake's phone.

**Fixed.** The day query adds `Status__c != 'Cancelled'`. History is untouched: the call stays in Salesforce, on the job page and in reports. Test: a cancelled call on Jake's day is not in the tech's or the office's view of it. Service-board suite passes (fails without the change).

**Deployed.** `sundial-service-board` (bundled as `deploy.ps1` does; the deployed bundle matched `master` except the additive D-094 access keys). Front-end side: harmon-crm `fix/tech-cancelled-and-address-wrap`.

## 2026-12-16 — Dashboards: drill links; Sales → Ralph Romano, overview → Julie King (D-094)

- **Drill links.** Every metric widget in `GET /dashboards/me` (but the two placeholders) carries `drill: { definition }` — the main report behind its number, filtered to the widget's period with typed dates, validated with the viewer's gates and stripped of what they cannot see (`lib/dashboard-metrics.js` `DRILLS` / `drillRange` / `drillFor`). Tests run every drill on the engine (PGlite) and check that the revenue, leads and sales $ drills' totals equal their figures; the route test checks the period, the Manager's cost-free margin drill and no drill on a placeholder. Docs: `docs/api-endpoints.md`, `docs/reporting-module.md` §7 / §7.3, inventory R12 (the Dashboard page, being built in harmon-crm).
- **Assignments (Harmon).** Looked up among active users (exactly one match each): Ralph Romano `a1O7y00000r889yEAA` (Executive, Residential Solar) → **Sales**; Julie King `a1O7y00000sduxhEAA` (Executive, Residential Solar) → **Executive overview**, explicitly. Both are user overrides in `scripts/seed-dashboards.mjs`, which now also refuses an inactive override user.
- Full suite 2,346: all pass but the two known `scripts/demo-seed/growth.test.js` cases (TASKS).
- **Deployed** `sundial-reports`; seed applied (Harmon: 2 assignments written, 7 already right; a re-plan finds nothing). **`node scripts/verify-dashboards.mjs`: 45 checks, all pass** — now also: every Service widget's drill runs through `/reports/run` (200), the revenue drill's total equals the figure, the Manager's margin drill has no cost column, a placeholder has no drill. Overview round trips 0.7–2.2 s (median 1.0 s).

## 2026-12-16 — Reporting R2: office dashboards (D-094, `feat/r2-dashboards`)

**Asked (Tim, Harmon's dashboard list).** Permanent dashboards by department and access level with a per-user override, every widget on the report engine over the cache, office roles only, field permissions as reports apply them, "not available" with a reason instead of a zero, Harmon's four dashboards seeded with the Executive overview for Dan King and Paige King. Plan reviewed; Tim's eleven answers are D-094.

**Built.**
- **Cache + catalog.** `LastModifiedDate` on the job, call, estimate and invoice caches (`sql/2026-12-16_dashboard_cache_columns.sql`; the R0 generator gained `extraFields`, the catalog generator `--include-planned <sql>`). Two local catalog objects, `marketingspend` (amount gated `dashboards.spend.read`) and `jobcomment` (the view `sundial_job_comment_activity` — job id + time, never the text). Catalog seed 1,364 rows.
- **Tables** (`sql/2026-12-16_dashboards.sql`): dashboards, assignments (user / department / access level), widgets, marketing spend + `sundial_marketing_spend_put`; composite tenant FKs; RLS on, service role only. PGlite test runs the file twice.
- **Report types:** `memberships`, `marketing_spend`; `service_jobs` rollups `calls`, `invoices_all`, `comments`; `service_calls` + `estimate_lines` reach the job's newest non-Void invoice; `service_calls.solar`. Assistant descriptions + glossary (the funnel definitions, Service Club, spend, "last touched").
- **`lib/dashboards.js`** (resolution, periods, comparisons), **`lib/dashboard-metrics.js`** (20 metrics, every one a report definition with the viewer's gates), **`sundial-reports/dashboards.js`** (`GET /dashboards/me`, `GET` / `PUT /dashboards/marketing-spend`). `lib/access.js`: `dashboards.read`, `dashboards.spend.read` / `.write`.
- **Seed:** `scripts/seed-dashboards.mjs` — Executive overview (13 widgets), Service (8), Sales (7), Residential (4) for Harmon and conops-demo; levels Executive / Admin / Manager → Executive overview, Service → Service, Residential Solar → Residential, Sales unassigned, Dan + Paige overrides (Harmon only). Dry run, then `--apply`; a re-plan finds nothing to change.
- **Tests:** 51 new (periods / resolution, the 20 metrics + the index coverage on the real engine in PGlite, the routes, the SQL, the seed, access, the new joins). Full suite 2,344: all pass except the two `scripts/demo-seed/growth.test.js` cases, which fail on untouched `master` too — they compare against the local, git-ignored `migration/demo/plan.json` (already in TASKS; not this change).

**Deployed.** `sundial-reports`, `sundial-auth-proxy`; `wire-reports-routes.ps1 -Yes` added `/dashboards/me` and `/dashboards/marketing-spend`.

**Verified live** (`node scripts/verify-dashboards.mjs`, ZZ users only): **34 checks, all pass** — office 200 / rep, Sales Dealer, tech 403; spend Admin / Executive only; the three office users resolve by access level, a user override wins; the Manager's margin and CPL are `GATED`, the Executive's never; last month / QTD / YTD / custom, a backwards custom 400; Service revenue equals a `/reports/run` of the same definition; the spend grid round trip in 2001 (written, unchanged on repeat, emptied).

**Executive overview timing (zz-exec, MTD, live cache).** Without date indexes: **7–22 s** a call (five runs: 6.3, 11.8, 21.3, 11.6, 22.3 s; then 9.8, 9.6, 2.6 s), with widgets timing out at 8 s. The Service dashboard took ~1 s. The same 27 engine calls run from a workstation took 0.5 s at six at a time — inside the Lambda the customer reads took 3.6–5.9 s each in the database (`sundial_report_run` mean 1.0 s, max 17.8 s, pg_stat_statements): full scans of the 39,742-row customer cache, six at once. Fix: `sql/2026-12-16_dashboard_indexes.sql` (six `(client_sf_id, date)` indexes), run by Tim the same day. **With the indexes: 1.0–4.4 s a call** (five runs: 4.4, 1.0, 3.3, 1.2, 1.3 s round trip from a workstation; 0.7–3.1 s inside the Lambda, 27 engine calls), **no widget timed out.** The slowest calls are now the Service line / call / invoice reads (0.3–1.6 s); no result cache needed.

**Department resolution, live** (Tim's request, ZZ manager only): `Default_Department__c` set to Service → `/dashboards/me` returned the Service dashboard, `resolvedBy: department` (gross margin `GATED` for a Manager, the other seven ok); set back to blank → Executive overview, `resolvedBy: access_level`. Done with a one-off script that refused any record other than the ZZ manager's and restored the blank in a `finally`.

**What the live data says (2026-12-16).** Gross margin is not available (95% of December's line revenue has no cost). Labor vs budget is not available (0 calls linked to a solar project). Appointment → sale shows coverage "4 of 7 appointments marked Ran or Completed". CPL / CPA are not available until spend is entered. GP % coverage 15 of 15 December contracts.

## 2026-12-15 — Paige King's two Service asks: the card link to the payer (D-072 am. 22) and a switchable intake bell (D-074 am. 5)

**Asked (Harmon, Paige King, 2026-12-11).** (1) Text the card-on-file link to the Bill To party, choosing from the numbers on file or typing one. (2) A separate, switchable bell for new Service intakes.

**Checked first (read-only).** SVC-02845's card text went to `+10000000000`: the payer record is the job's own customer and its phone is `000-000-0000`; Twilio refused it (21211). The same placeholder would have been prefilled and texted by the estimate, invoice and photo-report boxes. Over the 30 days to 2026-12-11, the "nobody assigned" bell rang 579 times for 196 customers to 3 people. All 91 APS work orders rang it, with no intake answers.

**Changed.**
- `lib/twilio.js`: `isTextablePhone` / `textableE164` (`toE164` unchanged).
- `lib/send-to.js`: sendDefaults / resolveRecipients skip a placeholder on file and refuse a typed one. New `phoneOptions` and `PHONE_OPTION_FIELDS`.
- `lib/sms-send.js`:
  - `customerPhoneFor` skips placeholders.
  - `sendText` refuses a typed `to` that cannot take a text, with the new code `RECIPIENT_INVALID`.
- `sundial-service-estimate/stripe.js`:
  - `GET …/card` adds `sendDefaults` and `phoneOptions`.
  - `POST …/card-link` takes `toPhone` (`to` still accepted). Invalid → 400 `RECIPIENT_INVALID`; no textable number → 409 `NO_PHONE`, nothing sent. A typed email is validated too.
- `lib/notify.js`:
  - Categories `service_new_intake` and `service_new_customer` in `OFFICE_CATEGORIES`, and `OPT_IN_CATEGORIES`.
  - `prefOptedIn`; `deliver` honours `optIn` recipients.
  - `notifier.toAudience`.
- `lib/service-intake-alerts.js`: `alertNewIntake`, `notifyIntakeAudience`, `isIntakeDefaultAudience`, `notifyDefaultsFor`. `alertUnassignedCustomer` moves to `service_new_customer` and the audience; the dedupe key is unchanged.
- `sundial-service-estimate`:
  - `resolveCustomer` returns `intakeAnswered`.
  - `intakeAlerts` rings in this order: assigned → intake → otherwise nobody-assigned.
  - The intake bell links the estimate / job / customer.
  - `club.js`: call-me and booking go to `service_new_intake` and the audience, with the same keys.
- `sundial-notify`: `GET /notify/config` returns `defaults` (each caller's start for the two switches).
- `package.json`: `lib/service-intake-alerts.test.js` joins `npm test` (it was never run there).
- Docs: DECISIONS (D-072 am. 22, D-074 am. 5), CLAUDE.md, `docs/api-endpoints.md`, `docs/integrations/push-notifications.md` (the audience, and why Yvonne / Ellen are not re-departmented).

**Tests.**
- `lib/twilio` cases (in the sms suite).
- `lib/send-to.test.js`: placeholders and `phoneOptions`.
- `lambdas/sundial-sms/test.js`: a placeholder on file → `NO_PHONE` with Twilio untouched; a typed one → `RECIPIENT_INVALID`.
- `lib/notify.test.js`: categories, `prefOptedIn`, `toAudience` (default / opted-out / opted-in / excepted / other tenant, dedupe).
- `lib/service-intake-alerts.test.js`: the intake rule, the keys, the audience and defaults.
- `lambdas/sundial-notify/test.js`: `defaults` on config.
- `lambdas/sundial-service-estimate/test.js`:
  - an SVC-02845-shaped job: placeholder → 409 and no text; typed number → sent and recorded; dropdown order and labels on a partner job; a payer placeholder never falls back to the homeowner
  - the popup / Add to Service / archived / job flows: one bell each
  - the website bells on the new category

Full suite 2289 tests: 2287 pass. The 2 failures are the demo-seed plan tests (`scripts/demo-seed/run.test.js`), which fail identically on master without this change.

## 2026-12-14 — Service leads by Lead Source: a blank source reads "Not recorded"

**Asked (Harmon, Ralph Romano).** A monthly view of which marketing channels bring Service leads, for cost per lead and cost per deal, on the existing `Lead_Source__c` — no new fields, no portal change. Two saved reports, owned by Tim, shared with Harmon, scheduled monthly on the 1st at 07:00 Arizona to Ralph and Tim: "Service leads by Lead Source" (`customers`) and "Service jobs by Lead Source" (`service_jobs`). Tim creates them by hand on the Reports page; nothing was written to `sundial_reports`.

**Checked first (read-only).** Both definitions pass `normalizeDefinition` (no gate strips anything). November 2026 on the live cache: 75 new Service customers, 49 with no lead source; 176 jobs ($76,976.78 invoiced, $25,441.42 paid), 106 with no lead source. **120 of the 176 jobs belong to customers created before November**, so a job's lead source is the customer's ORIGINAL one (often a solar dealer) — now in the glossary. `customer.created_date` is `Sunbase_Last_Updated__c` → `Sunbase_Created_Date__c` → `CreatedDate`: HCP-only imports carry Sep 2026 (7,447), HCP customers matched to Sunbase carry Sunbase's dates (1,971, 2023 – Jul 2026); none fall in November or later, so no archived or HCP filter (an HCP delta run stamps `HCP_Id__c` on matched existing customers, which would drop real leads). `Lead_Date__c` is set only by the TCD webhook (5 of 75). Ralph is an active Executive user (his `+dealer` user is a separate Sales Dealer).

**Changed.**
- `lib/report-groups.js`: `BLANK_GROUP_LABELS` (`customer.lead_source` → "Not recorded") and `blankGroupLabel`; `groupLabel` uses it, so the screen, the CSV subtotal and the email heading say "Not recorded". Every other field keeps "(blank)". Display only.
- `lib/report-csv.js` `createSummaryCsv`: a blank group's detail rows carry its label in the first cell (was empty).
- Glossary: the lead source of a job is the customer's original source (`lib/report-glossary.js` regenerated). `docs/reporting-module.md` §6.4 / §6.7.

**Tests.** `lib/report-groups.test.js` (the map, other fields and aliases stay "(blank)", the key untouched), `lib/report-csv.test.js` (a Not recorded group's rows and subtotal; the existing summary test's blank row now carries "(blank)").

## 2026-12-11 — Equipment is a labor + material bundle again (D-072 am. 21)

**Asked (Harmon).** Amendment 19 dropped what Product meant. Equipment must stay a labor + material bundle: one item carries a Labor price and a Material price, the line price is their sum, and each half counts in its own subtotal. Reverse only that; keep the name, Equipment Rental and the approvals work.

**Checked first (read-only).** The cache has 0 Equipment price-book items and 3 Equipment lines, none with a labor or material price. Unsplit Equipment is all material under both rules, so no stored total moves. The server never stripped a price half: only the arithmetic (`totals.js`, `hcp-import.js`) and comments changed in am. 19. **The portal does:** harmon-crm's `PriceBookItemModal` shows one Material price for Equipment, and `itemPrefillFromLine` puts an Equipment price in Material only.

**Changed.**
- `lib/service-kinds.js`: `BUNDLE_KINDS = ["Equipment"]`, `isBundleKind`, `bundleParts` (labor = qty × unit labor price, capped at the line total, never below 0; material = the rest; mirrored for a credit line). Equipment stays in `MATERIAL_KINDS` (tax, HCP cost).
- `totals.js`: Equipment splits between the labor and material buckets. Every `lineTotals` row gains `laborPart` / `materialPart`. Discount math is unchanged: a scope reaches its half through the subtotals.
- `hcp-import.js`: `lineTotals` uses the same rule; `lineFields` snapshots an Equipment item's two prices (`scripts/hcp-import.mjs` now selects them).
- `pricebook.js`: comments only (both halves were always kept).
- Docs: DECISIONS am. 21, CLAUDE.md, glossary (+ regenerated `lib/report-glossary.js`), `docs/service-data-model.md`, `docs/api-endpoints.md` (`laborPart` / `materialPart`), report catalog descriptions, the generator + committed XML descriptions and the cache SQL column comments (text only — no Setup, no SQL to run).

**Worked examples.** qty 2 of a $150 labor + $350 material item → line $1,000, labor $300 / material $700. A 10% Labor discount takes $30, Material $70, Both $100. RETAIL 8% → $80 on the whole line. The $500 + $1,000 item priced at $300 → labor $300 / material $0 (capped). Priced at $1,800 → labor $500 / material $1,300.

**Tests.** New: split, unsplit and overridden (down and up) Equipment lines; Labor / Material / Both / Amount discounts on a split line; `laborPart` / `materialPart` on every kind; `bundleParts` edge cases; HCP `lineFields` snapshot + `lineTotals` split and cap. Updated: the mixed-kinds totals test (labor 700 / material 699.98, discount 70). **Full suite: 2,272 tests, 2,270 pass, 2 known `scripts/demo-seed/growth.test.js` failures** (identical on the unchanged code).

**Still to do (harmon-crm).** Equipment items with both Labor and Material price boxes; `itemPrefillFromLine` carrying both; the line grid drawing `laborPart` / `materialPart`; the two tests that assert "Material price only".

## 2026-12-08 — Equipment Rental kind, NONTAXABLE tax category, "Exclude Listed Taxes" (D-072 am. 20)

**Asked (Harmon, Phase 2 of 3).** A line kind for equipment rentals that is counted with Material and never taxed, using Acumatica's exempt category NONTAXABLE.

**Checked first (read-only).** NONTAXABLE = one tax, `OTHER NT`, 0% since 2021-01-01, `exclude_listed` off. 0% in all 143 Harmon zones: the 63 contracting zones list OTHER NT at 0%, the 78 retail zones don't carry it. Salesforce describe after Tim's Setup: both Kind picklists `Labor | Material | Equipment | Equipment Rental | Fee`, both Tax Category picklists `… RESALE | NONTAXABLE`, all restricted.

**Changed.**
- `lib/service-kinds.js`: `Equipment Rental` in `KINDS` + `MATERIAL_KINDS`, default `NONTAXABLE`; a test makes every kind carry a real default.
- `lib/tax-zones.js`: `NONTAXABLE` in `TAX_CATEGORIES`. `categoryRate` honours `exclude_listed` (on = the zone's taxes minus the listed ones); `tablesFromRows` carries it. No Harmon category uses it, so no rate moves.
- No code change needed in `totals.js`, `pricebook.js`, `invoice.js`, `line-tax-backfill.js` or `hcp-import.js`: they read the shared lists.
- Report catalog JSON (kind + tax_category picklists), glossary (+ regenerated `lib/report-glossary.js`), `gen-service-objects.py` and its committed XML (Kind only; Tax_Category__c was made in Setup), docs.

**Tests.** New: both exclude_listed modes + the builder carrying the flag; NONTAXABLE at 0% in retail and contracting zones (live-shaped rows) and with no category; an estimate in Mesa with a $500 rental + $100 Material (tax only on the $100, Material discount reaches the rental, issue freezes NONTAXABLE, the Invoices report lists `NONTAXABLE: 500`). Kinds test covers the warranty rule for rentals.

**Still to do (harmon-crm).** Equipment Rental in the Kind selects; `NONTAXABLE` with a label in `components/service/tax.ts` (+ the `TaxCategory` union and `types.ts` list); `tax.ts`'s default still says Material/Product → RETAIL (an Equipment line shows LABSERV on screen until fixed).

## 2026-12-08 — Service estimates: Customer/Partner approvals, "Customer approvals & declines" switch, Product → Equipment (D-072 am. 19, D-074 am. 4)

**Asked (Harmon, Phase 1 of 3).** Tell the customer's / partner's approvals apart from the office's; give them their own notification switch; rename the line kind Product to Equipment, a plain item. Phase 2 (Equipment Rental) is planned for, not built.

**Changed.**
- **Approvals.** `lib/approval-methods.js` (new): `Online` = the public page only (the Customer/Partner group), office = Verbal / Signed / Deposit Paid, club = `Online Booking`. `approveEstimate` refuses Online / Online Booking (recorded as Verbal); `club.js` truck-roll writes `Online Booking`. Checked first (read-only): all 58 `Online` approvals in the activity log came from the public page, none from a club booking — no backfill.
- **List API.** `sundial-sf-query` `LIST_PROJECTION.estimate` + `approval_method`, `approved_at` (the cache column already existed; `f[approval_method]=Online` filters). No SQL.
- **Notifications.** `lib/notify.js` `CATEGORIES.CUSTOMER_APPROVAL` in `OFFICE_CATEGORIES`; the public accept AND decline moved from `money` (dedupe keys unchanged).
- **Equipment.** `lib/service-kinds.js` (new) is the one home for kinds. `totals.js`: Material + Equipment = material, the Product split and the unsplit bucket removed. `tax-zones.js`: defaults from the map; the warranty RETAIL exception now covers Equipment. `pricebook.js`, `hcp-import.js`, `line-tax-backfill.js` read the shared lists; `Product` is accepted and written as `Equipment`. Report catalog JSON, glossary (+ regenerated `lib/report-glossary.js`), `gen-service-objects.py` and its committed XML (`Equipment`, `Online Booking`, descriptions — hand-synced: openpyxl is not installed here), cache SQL comments, docs.
- **Salesforce (Tim, Setup, before the deploy):** Kind renamed Product → Equipment on both objects; `Online Booking` added to Approval Method.
- **Cache:** `sql/2026-12-08_equipment_kind_cache.sql` (two UPDATEs; a picklist rename may not touch modstamps).
- **Found on the way:** pdf-lib's JPEG reader ignores a Uint8Array's `byteOffset`; a small pooled Node Buffer embeds as garbage ("SOI not found"). The photo-report tests passed only by where the fixture landed in the pool, and moved when unrelated modules loaded. `lib/photo-report-pdf.js` and `lib/job-report-pdf.js` now copy an offset view before embedding.

**Totals of the two lines.** EST-03185 (Sent, $1,490 Equipment, no category): its stored totals are shown until an edit; then Material = $1,490 (was 0 — it sat in the unsplit bucket), subtotal / tax $119.20 / total $1,609.20 unchanged. EST-03070 (Invoiced, $135 explicit WARRANTY): frozen, unchanged.

**Tests.** New `lib/service-kinds.test.js`; new / updated cases in the estimate, public, notify, tax-zones, hcp-import (lib + script), line-tax-backfill, glossary and list-projection tests. **Full suite: 2,262 tests, 2,260 pass, 2 known `scripts/demo-seed/growth.test.js` failures** (fail identically on master: they compare against the local, git-ignored `migration/demo/plan.json`).

**Still to do.** harmon-crm: the "Customer approvals & declines" row in `lib/notify-api.ts`, the Estimates column + Customer/Partner filter, the Kind selects (Equipment), the office approve menu without Online. Redeploy `sundial-reports` for the glossary / catalog text. Run the cache SQL.

## 2026-12-03 — sf-query alarm #4: cache search on trigram indexes (SQL, tests, docs — no Lambda change)

**What happened.** `sundial-sf-query-upstream-timeouts` fired 4 times (UTC 12-02 17:11, 12-03 14:30, 15:45, 18:15). Monday's fix (356b05c) held, with no OpenAPI fallbacks; the new cause is search speed. The Customers search sends a request about every 0.5 s while someone types and nothing cancels the stale ones, and each customer search took 1.5 s or more, so 6 to 8 overlapped and hit the 10 s `SUPABASE_FETCH_TIMEOUT_MS`. At 12-03 15:43 about 10 global searches in 10 s (1.5 to 8 s each) and another user's list reads (solar, roofing, job, membership, the pipeline RPC) timed out together.

**Why (measured on the live project, read-only).** `ILIKE '%word%'` over 11 customer columns cannot use any index: "smith main" rejected 39,586 rows in 3,305 ms, all from memory. `count: "exact"` makes PostgREST filter twice. pg_stat_statements: the customer search statements averaged 3,457 / 2,761 / 1,228 ms (max 71 s since the June reset). Not bloat (2,175 dead of 39,735; 93% HOT updates) and not missing tenant / date indexes (2 tenants; Harmon is nearly every row). The instance reads as Micro (`max_connections` 60, `shared_buffers` 224 MB): a plain index pass over the table took 749 ms.

**Changed.**
- **`sql/2026-12-03_search_speed.sql`** — `pg_trgm` (schema `extensions`), then one GIN trigram index per `SEARCH_FIELDS` column of the customer, solar, roofing, job and estimate caches, created only where the column exists as text; `analyze`; `pg_stat_statements_reset()` in its own guarded block; a check query (per table: expected vs present-and-valid). `statement_timeout = 10min` at the top: the postgres role has none of its own, so the server's 2 min would apply to the DO block that builds every index. `lock_timeout = 60s`.
- The search code is unchanged: Postgres combines the per-column indexes for "every word in some column, or the phone digits", so what a search finds, who may see it, the ordering and the exact `total` all stay as they were. `count: "exact"` kept (the portal shows it: "Showing N of M", "M matches").
- **Not done (Tim, 2026-12-03):** the statement-timeout cap for abandoned searches. A pre-request hook runs on every Data API request in the project; it waits until we see whether deadline lines continue after the indexes and the portal debounce.

**Tests.** New `sql/2026-12-03_search_speed.test.js` (PGlite + its `pg_trgm` contrib, in `npm test`): the file runs twice cleanly; a missing column and a non-text column are skipped and reported; a two-word search with the phone alternative plans as Bitmap Index Scans on the trigram indexes (with `enable_seqscan = off`); drift guards: both column lists in the file equal `SEARCH_FIELDS`, and the five tables are `GLOBAL_SEARCH_OBJECTS`. **Full suite: 2,255 tests, 2,253 pass, 2 known `scripts/demo-seed/growth.test.js` failures** (they compare against the local, git-ignored `migration/demo/plan.json`).

**Docs.** `docs/multi-client-deployment.md` (new-client checklist), `docs/api-endpoints.md` (`GET /sf/search` speed note), CLAUDE.md (caching section), TASKS (the paste, the after-check, the follow-ups).

## 2026-12-02 — Tech app photos upload in the background (harmon-crm; docs here)

Portal-only change (harmon-crm PROGRESS 2026-12-02): the tech app's photos have their own upload lane — the camera tap returns at once, the upload runs on any screen with progress, a stall watchdog and a backoff retry, and a waiting photo never holds a clock tap back (Harmon: techs in spotty coverage were stuck on the photo screen and could not clock out). No Lambda or route changed. `docs/pwa-architecture.md` (the two lanes) and inventory row T4 updated here.

## 2026-11-30 — sf-query alarm #3: cold containers read a small SQL function instead of PostgREST's OpenAPI document; a list timeout is a 503, never an empty list

**What happened.** `sundial-sf-query-upstream-timeouts` fired, 16:53:40 → 16:54:07 UTC. One user's search sent five per-object `?q=` list searches about once a second while another loaded the Sales page: 48 requests in 10 s, 25 of them cold starts. Every cold container GETs PostgREST's whole OpenAPI document (`getCacheColumns`) before its list query, and for about 20 s every Supabase call took 10 to 17 s. 7 requests logged `req:"deadline"` cause `call` (5 on `Supabase GET (schema)`, 2 on `Supabase GET sundial_customer_cache`). **2 more answered 200 with ZERO rows**: a failed list read looked like an ordinary empty filtered page, so the user saw an empty list and the alarm saw nothing. That the OpenAPI reads caused the stall fits the logs; it was not load-tested.

**Changed.**
- **`sql/2026-11-30_cache_columns.sql`** — `public.sundial_cache_columns()`: jsonb `{ relation: [columns in order] }` for every public table, view and materialized view, from `pg_catalog`; service role only.
- **`lib/cache-read.js` `getCacheColumns`** reads it once per container through the timed client (`Supabase POST rpc sundial_cache_columns`). `PGRST202` (not run yet) → the old OpenAPI read and one warning; **no other error falls back**. A failed or empty read is forgotten.
- **`handleListRead`**: an upstream timeout on the page, a later chunk, or the tenant probe → `503 UPSTREAM_TIMEOUT` + the line. A later chunk failing any other way → 500 (was a partial 200). `PGRST103` (offset past the end) → an empty page with the real total (a head count with the same filters), no Salesforce. Any other first-chunk error → the Salesforce fallback as before, never the empty 200.
- **`handleCacheSearch`** throws an upstream timeout; **global search** writes ONE `req:"deadline"` line when any leg timed out, its 200 unchanged.
- **`isUpstreamTimeout`** knows `TimeoutError: The operation was aborted due to timeout` — a budget that runs out while the BODY is read. Such a line has an empty `timedOut`.
- Left as is: `PGRST003` (pool exhausted) still takes the Salesforce fallback; single reads still fall through to Salesforce; `lib/cache-row.js`, `sundial-cache-sync` and `sundial-welcome-call` keep their own OpenAPI readers; `sundial-dealer` gets the cheaper read only (no deadline line). It now has `SUPABASE_FETCH_TIMEOUT_MS=10000` (set 2026-11-30 19:36 UTC).

**Tests.** New `sql/2026-11-30_cache_columns.test.js` (PGlite), `lib/cache-read.test.js` (real supabase-js client), and cases in `deadline.test.js` / `lib/upstream.test.js`; each new guard was removed in turn and a test failed. **Full suite: 2,249 tests, 2,247 pass, 2 known `scripts/demo-seed` failures** (stub fix `5b4bb01`; before: 2,214 / 2,212 / 2). `global-search.test.js` joined `npm test` today; its Supabase stub needed an `rpc`.

## 2026-11-25 — sf-query alarm #2: a budget on every Supabase call and every describe, a 26 s request deadline (503 UPSTREAM_TIMEOUT), the typed single filter — DEPLOYED (sundial-sf-query)

**What happened.** `sundial-sf-query-errors` fired again on 2026-11-25. **17:12:15 → 17:15:46 UTC, 60 invocations died at the 30 s Lambda timeout** (Errors/min 15, 22, 16, 7). None logged `UPSTREAM_TIMEOUT`, although `SF_FETCH_TIMEOUT_MS=25000` was set. Requests that finished just before had identity ~200 ms and respond 5–27 s, on every route (customer, job, solar, roofing, search). Both `sundial-cache-sync` runs in the window fetched 0 rows but took 151 s and 171 s (normally 4–9 s), and both finished at **17:15:46.15, the moment sf-query recovered**. So a SHARED upstream stalled for ~3.5 minutes. The logs could not say which, because the two candidates had no budget: the **Supabase cache calls** (none at all) and the **Salesforce describe** (`describeObject`, `lib/sf-describe.js` — a bare `fetch`).

**Found in the code (beyond the alarm).**
- **supabase-js (postgrest-js 2.108) retries a GET up to 3 more times, with backoff, after any fetch error.** A slow Supabase could cost one request four slow attempts, and a timeout added naively would multiply the same way. The new timeout is thrown as an `AbortError`, which postgrest-js never retries (proved with the real client: one attempt).
- **`lib/cache-read.js` `getOpenApiSpec` (the cache column list)** had no budget AND kept a rejected promise. One stalled or failed read on a cold start broke every later request on that container for its whole life. Now it has the budget, and a failed read is forgotten.
- **The ~30 a day `cold-cache count error … (400)` (TASKS 2026-11-09):** the single list filter `?field=&value=` quoted every value, so `Is_Template__c = 'true'` on `Sundial_Estimate__c` came back `400 INVALID_FIELD` ("must be of type boolean and should not be enclosed in quotes") on the COUNT and the SELECT, a 500 in the portal. It reached Salesforce at all because, unlike `f[]`, an EMPTY page under the single filter was treated as a cold cache: the estimate templates list, on a tenant with no templates, went to Salesforce on every open.
- **The cold path swallowed a COUNT timeout and then spent a second budget on the SELECT.** It now stops at the COUNT.

**Built.**
- **`lib/upstream.js` (new)**, the one home for upstream budgets:
  - `fetchWithTimeout` / `sfFetchTimeoutMs` moved here from `lib/salesforce.js` (re-exported there, so callers are unchanged).
  - `createTimedFetch()` is the Supabase budget: env **`SUPABASE_FETCH_TIMEOUT_MS`**, **60 s when unset**, so `sundial-cache-sync`'s long upserts and the scripts are unchanged. On timeout it throws `AbortError` with code `UPSTREAM_TIMEOUT` and message `"Supabase request timed out after N s"`; supabase-js reports it as `{ error: { message: "AbortError: Supabase request timed out after 10 s" } }`.
  - **The per-request in-flight list** (`AsyncLocalStorage`): every timed Salesforce and Supabase call is listed while it waits, by LABEL only (`"Salesforce query"`, `"Salesforce describe"`, `"Supabase GET sundial_job_cache"`, `"Supabase POST rpc sundial_solar_pipeline"`) — never a URL, query string or record id. **Each request gets a fresh store.** Work cut off by the deadline keeps its OLD store. When it resumes during the container's next request, its late finishes, late calls and late timeouts land in that old store, so they never appear in the new request's line. Outside a request (cache-sync, scripts) tracking is a no-op.
- **`lib/supabase.js`:** the service-role client is built with `global: { fetch: createTimedFetch() }`, so every Lambda that uses it gets the budget on its next deploy (60 s by default, which changes nothing for them).
- **`lib/salesforce.js` `describeObject` and `lib/sf-describe.js` `getRawDescribe`** are on `fetchWithTimeout("Salesforce describe", …, sfFetchTimeoutMs())`, like `sfQuery`.
- **`sundial-sf-query` — the request deadline.**
  - The handler takes `(event, context)` and races the request against **min(26 s, remaining Lambda time − 2.5 s)**. When the deadline wins, it answers **`503 { error: "upstream_timeout", code: "UPSTREAM_TIMEOUT" }`**, which reaches the browser because 26 s is under API Gateway's 29 s.
  - **A single call that ran out of its budget answers the same 503.** That covers a thrown `UPSTREAM_TIMEOUT`, a Supabase `{error}` a route rethrew (recognised by its "timed out after N s" message), and a route's own 500 after a call on THIS request timed out.
  - **Both write exactly one line of the same shape**, cause `"deadline"` or `"call"`:
    `{"req":"deadline","cause":"deadline","route":"GET /sf/job/{id}","phase":"route:single","elapsedMs":26003,"inflight":[{"call":"Supabase GET sundial_service_job_cache","ms":25890}],"timedOut":[]}`
  - Phases: `identity` → `prepare` → `route:<kind>` (single / list / search / pipeline / picklist / picklists / users). `inflight` names the upstream that was hanging, which is what this alarm's logs could not say.
  - Old work that finishes after its request was answered logs nothing.
  - Every route's response now passes through the slow-request line (the picklist / users / pipeline routes used to skip it).
- **The typed single filter (`lib/caller-filters.js` `singleFilterLiteral`)**, the same type rule as `f[]`:
  - checkbox `true`/`false` (lower-cased), numbers, `YYYY-MM-DD` dates and ISO datetimes go to SOQL **unquoted**;
  - every other type is quoted and escaped, as before;
  - a value that does not fit the field's type is **`400 INVALID_FILTER_VALUE`** before any cache or Salesforce query;
  - the cache path filters with the same value (PostgREST casts `"true"` to the boolean);
  - `op=includes` stays quoted;
  - **an empty page under the single filter now gets the same "does this tenant have rows?" probe as `f[]`**, so the templates list answers empty from the cache without asking Salesforce.
- **Tests:**
  - `lambdas/sundial-sf-query/deadline.test.js` (11):
    - the deadline arithmetic;
    - a stalled cache read → 503 + one line with route / phase / in-flight label and no record id;
    - a thrown call timeout → 503 with cause `call`, and the SELECT is not run after a timed-out COUNT;
    - a rethrown Supabase message → 503;
    - another error → 500 with no line;
    - **per-request isolation**: request 1 cut off; its work resumes during request 2, starts a late call and times out; request 2's line shows only its own call and no timeouts, and the old work writes nothing;
    - `Is_Template__c=true` on `Sundial_Estimate__c` unquoted on BOTH the COUNT and the SELECT;
    - the cache path's `eq("is_template","true")`;
    - bad checkbox / number / date values → 400;
    - numbers / dates unquoted, text quoted and escaped;
    - a warm tenant's empty filtered page makes no Salesforce call.
  - `lib/upstream.test.js` (8):
    - the Supabase budget and its env default;
    - the named `AbortError`;
    - **one attempt through the real supabase-js client**;
    - a caller's own abort signal still works;
    - labels carry no ids;
    - the store isolation;
    - both describes time out by name;
    - a failed schema read is retried.
  - `lib/salesforce-timeout.test.js` (from 11-09) was never in `npm test`; now it is.
  - **Full suite: 2,214 tests, 2,212 pass.** The 2 failures are the known `scripts/demo-seed` tests that compare against the local, git-ignored `migration/demo/plan.json` (TASKS line 34), unrelated.
- No SQL file.

**Deployed:** `.\deploy.ps1 sundial-sf-query` (2026-11-25). The 26 s deadline works without any env change. **Not done here, on purpose (to be applied separately):**

**1. Environment on `sundial-sf-query`** (both keep the existing variables; set together):

| Variable | Value | Was |
|---|---|---|
| `SF_FETCH_TIMEOUT_MS` | `15000` | `25000` |
| `SUPABASE_FETCH_TIMEOUT_MS` | `10000` | unset (= 60 s) |

Why these numbers: a single stalled call then fails by name well inside the 26 s deadline. A normal request is identity (~200 ms) + a few cache reads + at most one Salesforce query page. Leave both unset on `sundial-cache-sync` and every other Lambda.

**2. Keep the alarm seeing outages.** After this deploy, the 503s are HANDLED: the Lambda returns normally, so the `Errors` metric that `sundial-sf-query-errors` watches stays at 0 during exactly the kind of outage it was built for. The existing alarm stays as it is (it still catches crashes and true 30 s kills). Add:
- **Metric filter** on log group `/aws/lambda/sundial-sf-query`:
  - name `sundial-sf-query-upstream-timeouts`
  - pattern `{ $.req = "deadline" }` (counts both causes)
  - metric namespace `Sundial`, metric name `SfQueryUpstreamTimeouts`, value `1`, default value `0`
- **Alarm** `sundial-sf-query-upstream-timeouts`:
  - `Sum` of `Sundial/SfQueryUpstreamTimeouts`, period 300 s
  - threshold `>= 5`, 1 of 1 datapoints
  - treat missing data as `notBreaching`
  - actions = the same SNS topic as `sundial-sf-query-errors`
- **Optional wider net (not recommended alone; noisier):** an alarm on API Gateway `5XXError` for the sf-query API stage. It counts every 500 and 503 with no log parsing, but it also counts unrelated 500s.

**When the next one fires:** read the `"req":"deadline"` lines. `inflight[].call` names the upstream (Supabase table / RPC, or Salesforce query / describe / token) and `phase` names where the request was.

## 2026-11-19 — Harmon: a card on file on ANY Bill To (the payer's card), and job notes on the estimate before the job (D-072 amendment 18)

**Asked (Tim, 2026-11-19).** (1) On an estimate created before its job, group the current fields under **Estimate Notes** and add a **Job Notes** section with `Issue_Description__c`, `Initial_Remote_Diagnosis__c`, `Office_Notes__c`; when a job is created from the estimate, copy them onto the job and stop showing them on the estimate. (2) Let Harmon take a card deposit / payment on jobs whose Bill To is Partner or Other.

**Built — the card.**
- **`lib/bill-to.js`: `payerCustomerIdOf(src)` / `payerIsHomeowner(src)` / `payerRecordMissing(src)`** — WHO PAYS as a customer record: the job's own customer for Bill To = Customer (or blank), `Bill_To_Customer__c` for anything else; null for a Partner / Other job that names its payer by name only (pre-D-081). The homeowner is never the fallback.
- **`sundial-service-estimate/stripe.js`:** the three `NOT_CUSTOMER_PAY` refusals are gone. `cardOnFileFor`, the card page (`card-session`), the card link (`card-link`) and `chargeCard` all key on the payer record — the Stripe customer is created on it (a company payer by its company name) and remembered on ITS `Stripe_Customer_Id__c`; the link goes to the payer's phone / email (the job's snapshot only when the homeowner pays), the receipt email to the payer. A by-name-only payer is `409 PAYER_RECORD_REQUIRED` ("pick the paying company or person in Bill To first") on all three routes. `GET /service/jobs/{id}/card` adds `payer: { id, name } | null` and `payerRecordMissing`; `customerPays` now means the homeowner is the payer.
- **`sundial-service-public`:** `paymentSummary` no longer withholds every step from a partner-billed job — only from one with no payer record; the checkout's Stripe customer is the payer's (`loadPayer`), never the homeowner's details on a company's Stripe customer. `PUBLIC_JOB_SELECT` + `Bill_To_Customer__c`, `Bill_To_Name__c`.
- Tests: estimate suite +1 (a partner job: status names the payer, the card page / link / charge on the payer's record and phone / email, the homeowner's record untouched, by-name-only → 409 on every route); public suite's partner case rewritten (payer record → `balance`; by name only → nothing). Estimate suite 86 pass (6 photo-report tests fail here for want of the image library — the same 6 on the untouched copy; green on the device); public 12 / 12; `lib/bill-to.test.js` 10 / 10.

**Built — the job notes.** *(Follow-up the same day: `GET /service/estimates/{id}` carries the three fields while the estimate has no job — the first cut saved them but the read did not return them, so a reload showed blank boxes. Same guarded query as Create Job.)*
- **`salesforce/estimate-job-notes-2026-11-19/`** (+ `.zip` from `scripts/zip-package.mjs`): `Issue_Description__c`, `Initial_Remote_Diagnosis__c`, `Office_Notes__c` on `Sundial_Estimate__c` (the job's names, types and lengths) + permission set `Sundial_Estimate_Job_Notes`; the whole-object source in `salesforce/service-objects/` carries them too.
- **`createJobFromEstimate`** reads them with ONE describe-guarded query (`estimateJobNotes`; `ESTIMATE_SELECT` is shared with the public Lambda and does not name them) and `createJobRecord({ carry })` puts them on the job unless the request typed its own value; blanks are left alone; the estimate keeps its copy. An org without the fields creates its job exactly as before. Test +1.
- **harmon-crm:** the estimate page's notes card is **Estimate Notes**; **Job Notes** (three inline text areas, generic record PATCH like Internal notes) shows only while the estimate has no job. `JobCardOnFileCard`: the "partner gets the invoice, no customer card" branch is gone — the card names the payer ("Card for SunRun (Manufacturer)") and every button works; a payer by name only reads "pick the paying company or person in Bill To first". Tests +3.

**Docs.** DECISIONS D-072 amendment 18; CLAUDE.md (the card bullet); `docs/api-endpoints.md` (card routes, create-job); `docs/integrations/stripe.md`; `docs/service-data-model.md`; inventory S31 updated, S64 added.

**Tim, in order:** (1) deploy the field package (Workbench, check-only first — 4/4) and assign `Sundial_Estimate_Job_Notes` to the integration user; (2) `.\deploy.ps1 sundial-service-estimate` and `.\deploy.ps1 sundial-service-public`; (3) push harmon-crm `main`. Until (1) the Job Notes card cannot save (the fields do not exist) and Create Job carries nothing — nothing else is affected.

## 2026-11-13 — Reporting: picklist values read live from the describe (D-089 am. 2) — DEPLOYED

**Why.** The report catalog's picklist values were a snapshot from generation time, so a value added in Salesforce Setup did not reach the filter pickers or the report assistant until the catalog was regenerated and `sundial-reports` redeployed.

**Built.**
- `lib/report-live-picklists.js`: `overlayPicklists` (pure) and `liveCatalog` — the live describe's active values over the JSON's, per picklist / multipicklist field, by `sfField`; falls back to the JSON when the describe fails, times out (3 s) or lacks the field.
- `lib/report-catalog-build.js`: `activePicklistValues`, the one active-only rule, used by the generator and the overlay.
- `lambdas/sundial-reports/live-catalog.js` `liveCatalogForType`; `GET /reports/catalog` and the assistant (`runAssist` option `catalogForType` → `typeSystem` / `catalogBlock` / `proposeTool` take the catalog) use it.
- Tests: `lib/report-live-picklists.test.js` (8 — a new value appears, an inactive value is dropped, the describe failing / hanging falls back, the assistant's cached block changes with the values) + 1 route test with a mocked describe.
- Docs: `docs/reporting-module.md` §6.1 + the prompt-caching note, `docs/caching-architecture.md` (regenerating the catalog is for new fields and types only), DECISIONS D-089 am. 2.

**Result.** Suite 2,190 tests, 2,188 pass; the 2 failures are the demo-seed tests that need the local, git-ignored `migration/demo/plan.json` (unchanged on clean master).

## 2026-11-11 — Reporting: summary reports, `showDetails` (D-093, `feature/reports-summary`) — DEPLOYED, verified, merged

**Why.** A grouped report showed one line per group. Harmon reads Salesforce-style summary reports: each record under its group, with the group's subtotals and a grand total.

**Built.**
- **Definition** (`lib/report-def.js`): `showDetails` (boolean, only with a `groupBy` — `400 DETAILS_NEED_GROUP`). The columns are the user's own (the group may or may not be one), aggregates / `dateTrunc` / `limit` / `chart` unchanged. Sort is on shown columns only; a sort on an aggregate or the group field is `400 BAD_SORT` with a message saying ordering groups by a total is not available yet. A group field the caller's gate removes leaves a plain detail report. The wire is ungrouped (records kept) + `group: { alias, column, trunc? }` + `details: true`.
- **Engine** (`sql/sundial_report_run.sql`): rows ordered by the group value (the trunc period when there is one), blanks last, then the sort, then the record id. The same call returns `groups` — the groups ON THE PAGE, `{ key, first, shown, count, aggregates }`, count / aggregates over ALL their rows from one `GROUP BY` pass narrowed to the page's values — plus `groupCount` / `totalRows` (with totals). RAISES on `grouped` + `group`, a group without `details`, `details` without a group, a bad trunc.
- **One call, measured** (read-only, live cache, Harmon's 39,470 customers ⟕ rep): the 5,000-row detail page **231 ms**; a group pass **31 ms** hashed, **187 ms** when it had to sort and spill → ~0.3–0.45 s in the database. A second call would add a round trip and could straddle a cache sync.
- **Lambda** (`index.js`): the response adds `group`, `groups` (labelled by the new `lib/report-groups.js` — "November 2026", "Q4 2026", "Week of Nov 2, 2026", "(blank)"), `groupCount`, `totalRows`; grand totals stay `aggregates`. A function with no `groups` → `500 REPORT_ENGINE_OUTDATED`.
- **CSV** (`lib/report-csv.js` `summaryCsvHeader` / `createSummaryCsv`, `csv.js`): group first, columns, one trailing column per aggregate, links; `Subtotal: <label> (n records)` after each group's last row (one, even across a page break), `Grand total (n records)` last; the grand totals ride on page 1. A group cut by the cap keeps its full count.
- **Saved / scheduled**: stored unchanged (`stripDefinition` drops `showDetails` with a stripped group). The email draws the first 100 detail rows under their group headings with each group's full count, its subtotal and the grand total (`schedule.js` → `deliver.js` `bodyTable` → `lib/report-email.js`).
- **Assistant**: `propose_report` has a required boolean `showDetails`; the prompt's shape / sort rules and the glossary know "with the details" / "each project under its rep" (`lib/report-glossary.js` regenerated).
- **Verify**: `scripts/verify-report-run.mjs` section S — as zz-admin, solar by rep with details: first / shown tile the rows exactly, each count ≥ its shown, the grand totals = the ungrouped run's, an aggregate sort is 400; the summary CSV's header, one subtotal per group (carrying the run's counts), each before the next group, the grand total last.

**Tests.** New / extended: `sql/sundial_report_run.test.js` +7 (ordering, page groups, a capped run cutting a group with its full count, offset pages, tenant isolation, a `dateTrunc` month / quarter group, RAISEs), `lib/report-def.test.js` +5, `lib/report-csv.test.js` +4, `lib/report-groups.test.js` 2 (new), `lib/report-email.test.js` +1, `lib/saved-reports.test.js` +1, `lib/report-assist-schema.test.js` +1 (a summary proposal validates for all ten types), `lambdas/sundial-reports/test.js` +4, `schedule.test.js` +1. **Full suite 2,181: 2,179 pass, 2 fail** — `scripts/demo-seed` (`plan.test.js` (a), `growth.test.js` (c)), which fail identically on clean `master` (they compare against the local, git-ignored `migration/demo/plan.json`). The Lambda bundles with esbuild.

**Deployed + verified (2026-11-11).** Tim ran `sql/sundial_report_run.sql`; `sundial-reports` deployed; the glossary regenerated with no change. `node scripts/verify-report-run.mjs`: **152 checks, all pass**. Section S, live: solar by rep with details = 4,554 rows in 74 groups, every group on the page, first / shown tiling all 4,554 rows, the grand totals equal to the ungrouped run's (count 4,554; contract amount 121,444,815.41); the summary CSV (4,554 detail rows, 5.6 s) carries 74 subtotals with the run's counts and the grand total last.

**Fixed on the way (the verify script, not the product).** The first run failed one section-I check, "values: most frequent first, then by value": two solar stages were tied on count, and the check compared the tie with raw character codes while `sundial_report_values` orders by the database's collation (which `localeCompare` agrees with — checked without printing a value). The check now uses `localeCompare`. Unrelated to D-093; it surfaced because live counts happened to tie.

## 2026-11-10 — Demo tenant tax zones (`scripts/seed-demo-tax-zones.mjs`) + the isolation verifier checks the dealer cache — BUILT, not yet applied

**Why.** Every demo job showed "Tax zone needed" and invoice issue refused `TAX_ZONE_REQUIRED`: the D-083 tables are read by tenant slug and `conops-demo` had no rows (Harmon's are Acumatica's, D-078). Zones are never guessed, so the demo tenant gets its own invented set.

**Built.**
- **`scripts/seed-demo-tax-zones.mjs`** — one retail zone per demo city (`scripts/demo-seed/catalog.js` `CITIES`, 14 cities), codes `DM-PHX` … `DM-BUC`, labels "Phoenix (demo)" …, at exactly the catalog's per-city `taxRate` (what the seeded estimates carry in `Tax_Rate__c`): a county + state tax `DM-MCORT` 6.3 % plus a city tax per zone, RETAIL taxed, LABSERV / SOLAR / WARRANTY (0 % taxes of their own) and RESALE (none) untaxed — Harmon's category treatment. Aliases `CITY OF <CITY>` and `<CITY> AZ`; the city itself is the zone's `city_key`. Written through **`syncTaxTables`**, the daily refresh's own writer, fed an Acumatica-shaped payload, so the rows are identical in form to Harmon's. Dry run by default (the zone table, each category's rate, where every existing demo job's city lands and how many through an alias, exit 3 on an unmatched city); `--apply` writes; idempotent; `--tenant` required, validated against `Sundial_Tenant__c`, `harmon` / the primary tenant / any non-demo slug refused before any read. Table in `docs/demo-tenant-seed.md` → "Tax zones for the demo tenant".
- **`lib/tax-zones.js`** `syncTaxTables` takes an optional `cityMap` (default unchanged: Harmon's `lib/acumatica-tax-zones.js`) and refuses a missing tenant.
- **Refresh safety, verified:** `runTaxZoneRefresh` (`lambdas/sundial-cache-sync/index.js`) syncs `primaryTenantSlug()` only, and every read / upsert / prune in `syncTaxTables` is `.eq("tenant", tenant)` (`lib/tax-zones.js`, the prune block) — another slug's rows are never seen. Pinned by a test that runs Harmon's refresh with a shrunken payload over a project holding both tenants' rows.
- **`scripts/seed-demo-tax-zones.test.mjs`** (11, in `npm test`): dry run writes nothing and opens no Supabase client; apply writes under `conops-demo` only and Harmon's rows are byte-identical; idempotent; a stale `DM-` zone is pruned, Harmon's never; every demo city resolves (city_key + both aliases) and `planJobZones` matches every open blank demo job; rates equal the catalog's for every category; refusals; no secret in the output.
- **`scripts/demo-seed/verify-isolation.js` / `.test.js`** — the pre-existing failure is fixed: `CACHE_OBJECTS` now carries `dealer` → `sundial_dealer_cache` (so B1 / B2 check that a demo dealer's cache row carries the demo tenant), `SYNC_ONLY_OBJECTS = ["dealer"]` names the reports-only caches, and the test asserts cache-sync's allowlist = `CACHE_OBJECTS` and sf-query's = `CACHE_OBJECTS` minus those (D-089). The fake project gets the dealer cache table from `sql/sundial_dealer_cache.sql` (it postdates probe.json). A second drift fixed in the same test: the search's phone columns moved to `lib/cache-read.js` on 2026-10-23. Suite 39 / 39.

**Next (Tim):** `node scripts/seed-demo-tax-zones.mjs --tenant conops-demo`, then `--apply`, then `node scripts/backfill-job-tax-zones.mjs --tenant conops-demo` (dry run, then `--apply`) — exact commands and what success prints in `docs/demo-tenant-seed.md`.

## 2026-11-10 — Demo seed: the data set grows in batches (`--customers 150`) without touching the 620 records already seeded — BUILT, not yet applied

**Why.** The owner wants 50 more demo customers (→ 150) with the same mix under them, added to the SAME `conops-demo` tenant, with every existing record (ids, keys, field values) untouched, and `--freshen` covering all of it afterwards.

**Built** (`scripts/demo-seed/`):
- **`batches.js`** — the plan is a list of batches. Batch 0 is the original 100 customers, planned exactly as on 2026-09-30 (same random streams, same keys, same values). Each growth batch of 50 draws from its own streams (`growth<k>/…`), continues the key numbering (`customer:101`…, `roofing:011`…, `job:052` / `estimate:052`… after batch 0's last estimate) and takes a slice of the dispatch board no other batch uses (days −17…−11 and +8…+14 for batch 1). `--customers` must be 100 plus a multiple of 50.
- **One growth batch** = 25 solar projects spread over ~20 active stages (never "Sold - Pending Review" or "Archive"), 5 roofing-only customers (+1 re-roof when a project sits in "Re-Roof Needed"), 20 service-only customers (5 call-in only), 22 jobs over every status except the live "clocked in / on the way" pair (its In Progress jobs are "worked once, another visit booked"), 3 jobless estimates — ~300 Salesforce records, no new comments / texts / bell rows, ~450 activity rows.
- `plan-customers.js` `buildProfiles` takes the batch layout and keeps drawing from the one cast (so no name, street or phone repeats across batches); `plan-solar.js` `growthSolarStageList` + a `growth` switch; `plan-roofing.js` and `plan-service.js` take `firstNo` / a `batch` spec (`BASE_SERVICE_BATCH` is the old behaviour); `plan.js` composes the batches and merges the service models, batch 0 first, so every "first job that …" the Supabase / file planners pick is unchanged.
- `args.js` `--customers <n>`; `run.js` stores it with the first `--apply` that used it (id-map options + the run record in Secrets Manager), accepts a larger number on a later run (a note says what grows), refuses a smaller one, and prints a `Data set: … batches` block.
- `freshen.js`: when one week cannot hold every open call (71 at 150 customers), the board is laid out over 14 days (`FRESHEN_WIDE_HORIZON_DAYS`), with a `note:`; the `moved into … +N days` line and `summary.horizonDays` say which.
- **Proof.** At the applied setting, today's plan equals `migration/demo/plan.json` record for record (`growth.test.js` (a)); the only textual difference is the ORDER of the keys inside the 181 Service Line records — the estimate Lambda's `lineFromItem` now derives `Taxable__c` last (D-083) — same fields, same values. At 150, every batch-0 op is `deepEqual` to the base plan and keeps its write order; the Supabase comments / sms / notifications / files are identical; the fake `--apply` on a tenant seeded like the real one (same anchor minute and options → exactly the real id-map's 620 keys) skips 620 and creates 309; a fresh seed at 150 and a grown 100 → 150 hold the same records; `--freshen` then moves every open call of both batches.
- **Tests.** `scripts/demo-seed/growth.test.js` (5, in `npm test`); `plan.test.js` (c) now also asserts no Solar op writes a field the D-090 cleanup deleted (`salesforce/solar-field-cleanup-2026-11/fields.json`). Demo-seed suite 102 / 103 — the one failure is pre-existing and unrelated: `verify-isolation.test.js` "CACHE_OBJECTS is the OBJECT_ALLOWLIST of both Lambdas" fails since cache-sync gained `dealer` (D-089: `sundial_dealer_cache` is reports-only and deliberately not in sf-query's allowlist), so the two allowlists can no longer be equal; the probe has no `sundial_dealer_cache` columns to extend the checker with offline.

**Not done, reported for the owner's decision.** (1) Dealer app: the four demo sales users (Sam, Elena, Tyler, Nadia) carry `Dealer__c` and the derived `Hierarchy_Level__c`, and every demo customer / solar / roofing record carries `Sales_Rep__c` + the rep's `Dealer__c` — the dealer-scope rows are right — but they land in the OFFICE portal because `Sundial_User__c.Portal_Experience__c` (2026-10-28) is blank on them; `Dealer App` on those four user records is the one change needed (Manage Users or Setup; the seed does not rewrite a record, and the field postdates the probe). (2) Tax zones (D-083): demo jobs have no `Tax_Zone_Code__c` / `Tax_Zone_Label__c` — the resolver reads `sundial_tax_zones` / `_rates` / `_categories` by tenant slug and `conops-demo` has no rows, so every demo job shows "Tax zone needed" and invoice issue refuses `TAX_ZONE_REQUIRED`; the seeded estimates carry their own `Tax_Rate__c` / `Tax_Jurisdiction__c`, so stored totals and the seeded invoices are fine. Zones are never guessed, so the planner does not invent them; the demo tenant needs its own zone rows (copied from Harmon's, or a demo set) before an invoice can be issued in a demo.

**Next (Tim):** dry run `node scripts/seed-demo-tenant.mjs --customers 150`, read the `Data set` block and `Preflight passed`, then `--apply --customers 150`, the cache sync, and copy `id-map.json` (`docs/demo-tenant-seed.md`, "Growing the data set").

## 2026-11-10 — Reporting R4: the report assistant (D-092, `feature/reports-r4`) — BUILT; SQL + secret are Tim's, then deploy + verify

**Why.** D-087 promised an AI front door: an office user describes a report in plain English and gets a report DEFINITION the engine runs — never rows, never SQL. Tim's brief and his answers to the plan (2026-11-10) set every rule.

**Built.**
- **`POST /reports/assist`** (`lambdas/sundial-reports/assist.js` → `lib/report-assist.js`):
  - **build** — with no type, a small router call picks one of the ten (or asks);
  - **refine** — the definition open in the editor, validated first;
  - **explain** — a definition → one paragraph.
  - **Everything the model proposes goes through `normalizeDefinition` with the caller's gates** and comes back as `stripDefinition(def, stripped)`, the editor's own shape with relative tokens kept.
  - Two attempts: a refused proposal goes back once as an error tool result; the second failure becomes a question naming the problem.
  - Action **`reports.ai`** (every tenant level).
- **The tool is the rules** (`lib/report-assist-schema.js`). `propose_report` is generated per type and per caller:
  - field enums defined once in `$defs` (without them solar's schema was ~42k tokens; with them ~15k), with no non-reportable or gated field;
  - one filter branch per field family × operator group;
  - period groups and aggregates by type.

  A test runs **every field × operator × value shape the schema offers** through `normalizeDefinition`, for all ten types with and without the cost gate. `tool_choice: auto` + `strict` (Sonnet 5.5 refuses forced tool use); if the API refuses the strict schema, the call goes again non-strict, remembered per type and gates.
- **The prompt** (`lib/report-assist-prompt.js`): the rules + the glossary + the type's catalog, one line per field. It is a pure function of (type, gates), cached for 1 hour; today's date rides on the last user message.
  - Estimated cached prefix: customers ~25k tokens, service types ~28–48k, solar ~53k.
  - Model `claude-sonnet-5-5` (`REPORT_ASSIST_MODEL`), adaptive thinking at effort low, refusal fallback on, `maxRetries: 0`, a 26 s budget.
- **Key:** `lib/anthropic.js` reads `sundial/anthropic` `api_key` (`apiKey` accepted), never logs it, and answers `503 ASSIST_NOT_CONFIGURED` without it.
- **Budget + log** (`sql/2026-11-10_report_assist.sql`, PGlite-tested):
  - `sundial_report_assist_claim` counts the tenant's Arizona month and the user's Arizona day atomically, before the model is called. The limits come from `private.app_config` (500 / 40 by default; 0 = off).
  - `_release` gives the turn back after an upstream failure.
  - `sundial_report_assist_log` keeps 90 days of text, definition, outcome, codes and tokens — never rows. The 15-minute tick deletes older rows.
- **Relative periods** `today`, `this_week`, `last_week` (Monday), `last_quarter`, `this_year`, `last_year` (`RELATIVE_TOKENS`).
- **Glossary** `docs/reporting-glossary.md` (draft for Tim): sold, active, open job, unpaid, paid, revenue (ask), the stage families and status lists. The Lambda reads it through the generated `lib/report-glossary.js`; tests pin the copy, every field it names, the terminal stage line and every status value.
- **"Active" corrected (Tim).** The Dashboard's substring rule called "Inspection Completed" and "Go Back Items Complete" finished.
  - The rule is now the explicit `SOLAR_TERMINAL_STAGES` in `lib/stage-rules.js`, re-exported by `sundial-sf-query` and sent as `sundial_solar_pipeline`'s new `p_terminal_stages`.
  - The old 5-argument signature is dropped; the legacy arguments still work, so the deployed Lambda keeps working between the SQL and its redeploy.
  - **Measured on the live cache, 2026-11-10: Harmon 0 projects change category** (none sits at either stage); **conops-demo 3** (2 Inspection Completed, 1 Go Back Items Complete) move from finished to active. Every live stage value is a picklist value, so the explicit list equals the old result on everything else.
- **Scripts:** `scripts/wire-reports-routes.ps1` (+ `/reports/assist`), `scripts/verify-report-assist.mjs`, `scripts/generate-report-glossary.mjs`.
- **Tests:** 80 new — schema 25, assist 18, handler 11, SQL 10, glossary 5, stage rules 3, pipeline +4, periods +2, access +1. Full suite **2,139, all pass**.
- **Docs:** D-092; `docs/reporting-module.md` §6.3 / §6.5 (the budget is `private.app_config`, not `sundial/anthropic`) / §7.2 / §8; `docs/api-endpoints.md`; CLAUDE.md; `docs/multi-client-deployment.md`.

**Tim:** create `sundial/anthropic`, run `sql/2026-11-10_report_assist.sql` then `sql/sundial_solar_pipeline.sql` (TASKS.md, top section). — **Done 2026-11-10.**

**Live (2026-11-10).** `sundial-reports`, `sundial-sf-query` (the Dashboard on the explicit list) and `sundial-auth-proxy` (`reports.ai` on `/auth/me`) are deployed. `/reports/assist` is wired and deployed to `prod`. `node scripts/verify-report-assist.mjs` → **all checks passed** (third run; numbers below).
- **The five canned requests all came back as definitions that run:**
  - solar sold this quarter by rep → 10 rows;
  - open service jobs, oldest first → 441;
  - unpaid invoices by customer → 539;
  - calls per tech this month → 8;
  - customers with no dealer → 5,000, truncated.
- "Show me revenue for last month" came back as the glossary's three-way question.
- Refine moved the solar report to `last_quarter` and kept the rest. Explain wrote one accurate paragraph.
- zz-rep-a1 got 403. zz-admin's filled daily counter gave 429 `ASSIST_BUDGET_EXHAUSTED` (scope user) while the editor still ran reports, and the counter was restored.
- **Real tokens and latency** (warm cache):
  - router call: 110–121 in / 47–93 out, 5,949 cached, 1.1–1.9 s;
  - build call: 110–121 in / 335–383 out, 38,558 (customers) / 42,842 (service_calls) / 69,518 (invoices_payments) / 75,216 (service_jobs) / 79,579 (solar) cached, 2.0–2.8 s;
  - refine: 330 in / 352 out, 2.7 s; explain: 386 in / 176 out, 2.4 s;
  - **per turn as the caller saw it: median 3.96 s, max 4.98 s.**
  - Totals for 8 turns / 13 calls: input 1,963, output 2,653, cache read 496,202, cache write 0.
  - The earlier run's cold writes were 5,949 for the router and 38,558–79,579 per type (solar's prefix is ~80k real tokens; the character estimate said ~53k).
- **Cost** at Sonnet 5.5 prices: a warm turn ≈ $0.01; the first turn of an hour for solar adds ≈ $0.32 of cache write (≈ $0.15 for customers).
- **Strict mode:** the API refused the strict schema for every type, so every proposal went out non-strict. That is the designed fallback, and every one of the 15 proposals still validated on its FIRST attempt (no retries, no codes). The refusal reason is not logged yet — a follow-up.
- **Model choices worth knowing:**
  - "by rep" on solar grouped on `solar.sales_rep_name` (the project's own rep field, the one the Solar page counts), not the joined `rep.name`; the verify script accepts both;
  - "calls per tech" left out Cancelled calls, as the glossary says.
- The **first** run's first three requests got API Gateway's "Invalid key=value pair in Authorization header" 403: the just-created `prod` deployment had not reached the new resource yet. The same requests passed seconds later; no code changed.
- **Stage-category change (item 2), live:** Harmon 0 projects; conops-demo 3.

## 2026-11-10 — Reporting R3: scheduled delivery of saved reports (D-091, `feature/reports-r3`) — DEPLOYED, VERIFIED LIVE, merged to master

**Why.** Harmon wants saved reports to arrive by email on a schedule, without anyone opening the portal. Tim's brief and his answers to the plan (2026-11-10) set every rule. Dashboards (R2) stay deferred.

**Built.**
- **Group by period:** `groupBy: [{ field, dateTrunc }]` — day / week (Monday) / month / quarter / year on a date or datetime field, the group being the period's first day; a datetime is bucketed by its Arizona date. `lib/report-def.js` validates (`400 BAD_GROUP` naming the field); `sundial_report_run` builds `date_trunc(…, col at time zone 'America/Phoenix')::date` from a `trunc` on the wire column and RAISES on anything else. A plain string group is unchanged.
- **Storage:** `sql/2026-11-10_report_schedules.sql` — `schedule`, `next_run_at`, `last_run_at`, `last_run_status`, `last_run_error`, `consecutive_failures`, `last_export_id` on `sundial_reports` (partial index on enabled `next_run_at`); `delivery` on `sundial_report_exports`; `sundial_report_downloads` (token SHA-256, export, expiry, follow count). Service role only.
- **Routes** (`lambdas/sundial-reports/schedule.js`): `GET /reports/recipients` (active Executive / Admin / Manager users with an email, from the user cache), `GET` / `PUT` / `DELETE /reports/{id}/schedule` (owner; recipients shown to the owner only), `POST /reports/{id}/send-now` (saved recipients, or `{ toMe: true }`). `GET /reports` carries each report's schedule summary and last run. An outside address needs the new action **`reports.schedule.external`** (Admin / Executive).
- **The tick** (`{ task: "tick" }`): sweeps lost runs, reads ≤ 5 due schedules, claims each with one conditional update of `next_run_at`, and queues it down the existing CSV export path (`csv.js` `queueExport`, now shared by `startExport`) — one background worker per delivery. Each delivery runs **as the owner** (`resolveIdentityForProfile`, their gates, their right to outside addresses); an owner who is gone / inactive / not tenant-level turns the schedule off at once.
- **The email** (`deliver.js`, the worker's new `onFinished` hook; `lib/report-email.js`): one per recipient, Reply-To the owner, subject "<name> — <Mon D, YYYY>". Under 8 MB the CSV is attached; at 8 MB or more each recipient gets their own 7-day link (`GET /public/reports/download/{token}`: SHA-256 stored, 302 to a 15-minute S3 link, 20 follows then 429, 410 expired, logged by hash prefix only). A grouped report also draws its first 100 rows in the body. Per-recipient SES message ids on the export's `delivery`; counts on `GET /reports/csv/{exportId}`. Three failures in a row → disabled + one email to the owner.
- **`lib/identity.js`:** `resolveIdentityForProfile(profileId)`. The body of `resolveIdentity` after the token check moved, unchanged, into `identityForAuthUser`, which both call. Tim's condition — every existing Lambda byte-for-byte the same — is proved by the full suite (every Lambda test that drives identity, mocked or not, still passes) and by `lib/identity.test.js`: its 11 existing tests still drive `resolveIdentity` through the shared function, and 4 new ones pin that the two functions return **byte-identical JSON and the same SOQL for 8 different rows**, fail the same way (`NO_SUNDIAL_USER`, `USER_INACTIVE`), escape the id, and that a token with no subject is still `AUTH_INVALID_TOKEN` before any query.
- **Scripts:** `scripts/wire-reports-routes.ps1` (+ the R3 routes and the public route, + its invoke permission); new `scripts/wire-reports-schedule.ps1` (merges `EMAIL_FROM` / `EMAIL_REPLY_TO` / `EMAIL_CONFIG_SET` / `SES_REGION` from `sundial-comment-notify` into the Lambda's environment, inline policy `sundial-reports-schedule` = `ses:SendEmail`, EventBridge rule `sundial-reports-tick` `cron(0/15 * * * ? *)`); new `scripts/verify-report-schedule.mjs`.
- **Tests:** 46 new — `lambdas/sundial-reports/schedule.test.js` (16: picker, PUT rules incl. the Manager / outside-address refusal, owner-only views, send-now toMe + saved, two racing ticks claim once, runs with the owner's gates, owner gone → off, 3 failures → off + one notice, demoted owner skips outside addresses, lost run, 8 MB+ links / hash / 302 / 429 / 410 / 404 / no token in logs, grouped body, delivery status), `lib/report-schedule.test.js` (11: next_run_at for every cadence across month ends, leap years, the year boundary and the US DST dates), `lib/report-email.test.js` (5), `sql/2026-11-10_report_schedules.test.js` (4), +4 PGlite period tests, +2 definition tests, +4 identity tests. Full suite: **2,059 tests + 214 budget checks, all pass**.
- **Docs:** D-091; `docs/reporting-module.md` §6.3 (periods) and §7.1 (R3 as built — the sketch's `cron` / pdf / `deliver` replaced); `docs/api-endpoints.md` (routes, errors, env); CLAUDE.md item 11; `sql/sundial_reports.sql`'s stale "reports.share = Admin / Executive" comment corrected.

**Tim:** run `sql/2026-11-10_report_schedules.sql`, then `sql/sundial_report_run.sql` (TASKS.md, top section). — **Done 2026-11-10.**

**Live (2026-11-10).**
- `sundial-reports` deployed. The R3 routes and `/public/reports/download/{token}` are wired and deployed to `prod`. The `download` resource sits beside `sundial-service-public`'s existing `/public/reports/{token}`; API Gateway matches the fixed word first.
- `wire-reports-schedule.ps1` added `EMAIL_FROM` / `EMAIL_REPLY_TO` / `EMAIL_CONFIG_SET` to the Lambda (`ACCESS_MODEL_MODE` kept; `SES_REGION` is unset there and on the source Lambda, so both use the `us-west-1` default), the `ses:SendEmail` policy, and rule `sundial-reports-tick` `cron(0/15 * * * ? *)`, **ENABLED**.
- `node scripts/verify-report-schedule.mjs` → **38 checks, all passed**: send-now toMe and the ticked delivery both accepted by SES (message ids printed); two concurrent ticks claimed the forced-due schedule once (`claimed: 1` + `claimed: 0`); `next_run_at` advanced to 07:00 Arizona tomorrow; a Manager's outside address and a sales rep's address refused; 43 months of solar grouped by period adding up to the 4,551 total; the public route 404s an unknown link with no login.
- Its first run failed one check: it read the report the instant the email went out, but the worker records the outcome on the report a moment after recording the delivery on the export. The script now waits for the report to leave `running`; the second run passed everything.
- **Deploy note:** in a shell whose output is captured, `deploy.ps1` stops on esbuild's normal stderr summary (`$ErrorActionPreference = "Stop"`). `powershell -File .\deploy.ps1 <fn>` is unaffected; so is running it in a terminal.

## 2026-11-09 — Reports: record links on every row; distinct values for filters (D-089 amendment 1) — DEPLOYED (sundial-reports + the /reports/values route); SQL is Tim's

**Why.** A report's rows named records the user could not open, and a text filter made the user type a value blind. Both belong to the engine, so the portal keeps no page map and never reads the cache.

**Built.**
- **Catalog:** each object's describe `nameField` is `nameField: true` (solar's `Name` is not cached → `Project_Name__c`, `NAME_FIELD_FALLBACK`). The SQL seed now carries `long_text`. Regenerated from live (the generator's `--check` was clean first; still 1,353 rows).
- **Record links:** `lib/report-types.js` `RECORD_PATHS` / `LINK_VIA` / `recordLinkOf` — the one map; `GET /reports/types` returns `recordPath` / `linkVia` per alias. `normalizeDefinition` puts `records: [{ alias, column }]` on an UNGROUPED wire; `sundial_report_run` re-checks them and returns `records` parallel to `rows` (`{ alias: { sfId, name } | null }`, from the rows already joined — the tenant clause covers them). Not columns, not counted against the 50. `POST /reports/run` and `GET /reports/{id}/run` pass them through; grouped runs have none.
- **CSV:** an ungrouped export ends with "<alias label> link" columns (a linkVia alias keeps its label and opens the parent). The origin is the existing `lib/tenant-settings.js` `portalUrlFor` — no new tenant config was needed: Harmon is the primary tenant (`PORTAL_BASE_URL`, default `https://sundial.harmonelectric.net`, no secret read) and conops-demo already has `portalUrl` (`sundial.constructiveoperations.com`) in `sundial/brand`. Resolved at queue time and stored in the job; no address → no link columns.
- **Distinct values:** `sql/sundial_report_values.sql` (`public.sundial_report_values`, service role only, catalog-checked; refuses non-reportable / gated / id / long-text / non-text) and `GET /reports/values?type=&field=&q=` → `{ values: [{ value, count }], totalDistinct, partial }`. The catalog marks `valuesLookup: true` with the same `valuesLookupAllowed` rule the route uses.
- **Tests:** PGlite +9 (records in row order incl. desc sort, left-join and cross-tenant misses as null, latest's chosen child, absent when grouped, parallel when truncated, malformed lists RAISE; values ordering / search escaping / 200 cap / every refusal / grants), Lambda +8, report-csv +3, report-types +3, catalog-build +2.
- **Docs:** `docs/api-endpoints.md`, `docs/reporting-module.md` §6.1 / 6.2 / 6.4 / 6.5 / 6.7, D-089 amendment 1, CLAUDE.md item 11, feature inventory R5, `docs/multi-client-deployment.md` (`sundial/brand` row).

**Tim:** run `sql/2026-11-03_report_catalog.sql`, then `sql/sundial_report_run.sql`, then `sql/sundial_report_values.sql` (TASKS.md, top section). — **Done 2026-11-09, all three checks passed.**

**Verified live (2026-11-09):** `node scripts/verify-report-run.mjs` → 132 checks, **all passed**. Its first run failed one check — the script expected the CSV header to end at the data columns, and the live file correctly ends with `Customer link`. The script now derives the link titles from `GET /reports/types`, checks the first row's customer link is a `https://sundial.harmonelectric.net/customers/<id>` URL, and has a new section I: the page map, 200 rows with 200 records agreeing row by row (solar name = project name; customer null exactly where the row has none), no `records` on a grouped run, the catalog's `nameField` / `valuesLookup`, `GET /reports/values` on solar.stage (25 stages, counts identical to a grouped count), `q`, a joined alias, a number / an id refused, sales / tech 403. Counts only are printed.

## 2026-11-09 — Global search: one request instead of five (`GET /sf/search`)

**Why.** The header's "Search all records…" mounted `useServerSearch` five times (customers, solar, roofing, jobs, estimates) — five Lambda invocations per pause in typing. The alarm window on 2026-11-09 had 47 of 129 requests on those legs, and the 16:03 UTC burst was 40 cold starts at once, 36 of them timing out. Fewer invocations per keystroke is the structural fix; the budgets + timing lines in the drop before this one are what will say what the rest were.

**Built.**
- **`GET /sf/search?q=&objects=&limit=`** in `sundial-sf-query` (`handleGlobalSearch`): the five cache searches inside ONE invocation, in parallel (`Promise.all`), answered once as `groups` by object — each with `count`, exact `total`, `records`, or `forbidden: true` (module gate / row filter under enforce, no query run), or `error: true` (that leg failed; the others answer). `objects` picks the legs (the portal sends what the caller may read), `limit` is rows per group (default 5, max 20). Same composition as the per-object search — tenant, then `enforce` row filter, then the ILIKE group, then the field manifest's projection — through the same helpers (`searchOrExpr`, `applyEnforceToQuery`, `projectRow`). **Cache only**: no cold-cache Salesforce fallback on this route (that path is the one failing ~30×/day). The select is `GLOBAL_SEARCH_COLUMNS` (what a hit renders; a column the cache lacks is left out), never a long-text column. No shadow lines (five extra counts per keystroke would be the load being removed). A literal route like `/sf/users` (`extractRoute` kind `search`), exempt from the object allowlist gate.
- **`scripts/wire-global-search-route.ps1`** — the `/sf/search` resource (GET + OPTIONS → `sundial-sf-query`), idempotent, after `.\deploy.ps1 sundial-sf-query`.
- Tests: `lambdas/sundial-sf-query/global-search.test.js` (+5: the five groups tenant-scoped / ILIKE'd / narrow-selected / capped with exact totals; `objects=` + the 400 + the clamp; a failing leg; a Sales Rep under enforce — row filter ahead of the term, Service legs forbidden with no query; a `none` scope). sf-query + identity + timeout suites: 179 pass.
- **harmon-crm** (same day): `api.globalSearch`, `hooks/useGlobalSearch.ts` (the one debounced request, stale-while-revalidate, latest-wins), `GlobalSearch.tsx` on it — the panel is unchanged to the eye. Inventory row B2 updated.

**Tim:** `.\deploy.ps1 sundial-sf-query`, then `.\scripts\wire-global-search-route.ps1` (deploy the API when it asks), then push harmon-crm `main`. Until the route is wired the new portal build's search answers "Couldn't run that search" — deploy the backend first.

## 2026-11-09 — sf-query alarm: upstream time budgets + per-request timing (`sundial-sf-query-errors`)

**Why.** The CloudWatch alarm `sundial-sf-query-errors` fired on 2026-11-09 15:59 UTC (35 errors) — the third or fourth time in two weeks, with no complaint from Harmon. The logs for the window: 129 requests, **43 of them `Status: timeout`** (the full 30 s), 36 of those at 16:03 UTC on **40 cold starts that logged nothing at all** — the function hung before its first line (the Secrets Manager read, the Salesforce token request, or the first query never answered), so there was nothing to say which. 47 of the normal requests were the global search's five legs (customers, solar, roofing, jobs, estimates — one search = five requests). A 14-day sweep added ~430 requests a fortnight failing `cold-cache count error` + `Salesforce query failed (400)` (~30 a business day, the cold-cache path on a tenant with no cache rows — the body of Salesforce's answer was not logged, so which query is still unknown) and 12 `canceling statement due to statement timeout`.

**Built.**
- **`lib/salesforce.js` — every Salesforce call has a budget.** `fetchWithTimeout(label, url, init, ms)` (`AbortSignal.timeout`) turns a hung call into an error that names it — `"Salesforce token request timed out after 15 s"`, `code: "UPSTREAM_TIMEOUT"` — instead of the Lambda dying silently at 30 s. The token request: `SF_TOKEN_TIMEOUT_MS` = 15 s, fixed. A query page (`sfQuery`, `sfQueryPages`): `sfFetchTimeoutMs()` = env **`SF_FETCH_TIMEOUT_MS`**, **60 s when unset** (so the cache sync's long pages and the scripts are unchanged). **Set `SF_FETCH_TIMEOUT_MS=25000` on `sundial-sf-query`** — under API Gateway's 29 s, so a hung query answers a 500 with a reason rather than a bare timeout. `lib/salesforce-timeout.test.js` (+3).
- **`lib/secrets.js` — the Secrets Manager read has a budget** too: `SECRET_TIMEOUT_MS` = 10 s (`withTimeout`, same `UPSTREAM_TIMEOUT` code). The AWS SDK's own retries could otherwise sit past the Lambda's life on a cold start.
- **`lambdas/sundial-sf-query/index.js` — one line at the start of every request, one at the end of a slow one.** `requestTimer(event)`: `{"req":"start","route":"GET /sf/customer/{id}","cold":true}` is written **before** identity / secrets / token, so a request that hangs now leaves at least its route and whether it was a cold start (`globalThis.__sfQueryWarm`); `{"req":"slow",…,"totalMs","phases":{identity,…,respond}}` when the whole request took ≥ `SLOW_REQUEST_MS` (5 s) — which phase ate the time. Record ids in the route are blanked to `{id}` (the log-hygiene rule: no record id in a log line; `shadow.test.js` checks it). The 500 catch and `cold-cache count error` now log **Salesforce's own words** (`err.sfBody`, 400 chars) and `(upstream timeout)` — the next 400 says which query.
- Tests: the sf-query suites + `lib/identity.test.js` + cache-sync: **185 pass**; +3 timeout tests. Every Lambda that bundles `lib/salesforce.js` / `lib/secrets.js` picks the budgets up on its next deploy (the 60 s default changes nothing for them).

**Next (follow-on drop):** one cross-object search endpoint in `sundial-sf-query` so the global search is one request instead of five (`src/components/GlobalSearch.tsx` / `useServerSearch`); after the next alarm, read the `req: start` / `req: slow` lines and the `sfBody` to name the hung phase and the bad cold-cache query.

## 2026-11-05 — Reports API: owner names on the saved list, money / percent format in the catalog and every run; invoice_date resynced — DEPLOYED (sundial-reports)

**For the harmon-crm Reports page.**
- **`GET /reports` → `ownerName`** on every saved report: `profiles.full_name` by `owner_profile_id`, in ONE `profiles` read for the whole list (none when the list is empty). A profile that is gone, or has no name, reads `"former user"`. If the lookup itself fails the names are `null` and the list still answers (a label is never a reason to fail it). `lambdas/sundial-reports/saved.js` `ownerNames`.
- **`format`: `"currency"` | `"percent"` | `null`** from the Salesforce describe type on every catalog entry (`lib/report-catalog-build.js` `formatOf`; regenerated: 309 currency, 30 percent, 1,014 null). `GET /reports/catalog` passes it; `POST /reports/run` and `GET /reports/{id}/run` carry it on every column and aggregate (a count is null; sum / avg / min / max keep the field's format; a payments rollup's sums are currency). **JSON only:** the SQL seed has no format column, so `sql/2026-11-03_report_catalog.sql` is byte-identical and does not need re-running.
- Tests: +4 (the owner-name list incl. one lookup / former user / degraded; format through catalog, run, grouped run and saved run; `formatOf` + the committed catalog's formats). Suite 1,988 / 1,988. `docs/api-endpoints.md` updated.

**invoice_date (TASKS 2026-11-02).** The `sundial_service_invoice_cache.invoice_date` column was already in, and the deployed sf-query (2026-11-05) postdates 3a49fac. A full serviceinvoice resync (2,337 rows) took `invoice_date` from **15 rows to 2,070**. The 267 still blank are 257 Void and 10 live invoices with no `Invoice_Date__c` in Salesforce; the Invoices tab shows their issued date instead.

**TASKS:** every R1b step ticked (verified 2026-11-04, merged).

## 2026-11-05 — Reports heal sideways cached photos themselves — DEPLOYED (sundial-service-estimate)

**Why.** The orientation repair of the already-cached copies (`scripts/fix-photo-orientation.mjs`, entry below) takes hours. Until it reaches a job, that job's next report PDF — photo report AND old job report — would still embed the sideways cached copy.

**Fixed.** `lib/image-resize.js` `ORIENTATION_FIX_AT` (`2026-11-05T19:56:28Z`, the orientation fix's sundial-service-estimate deploy) + `cachedCopyNeedsRemake(lastModified, readOriginalHead)` — the one rule both reports call:
- a cached 1,600 px copy written at or after that moment (the fix's own copies, the repair script's) is trusted, nothing read;
- an older copy costs one 64 KB range read of the original (`getObjectHead`, the same read the repair script uses). Orientation ≠ 1 → treated as missing and re-made upright at the same key; orientation 1 → kept; a failed read keeps it.
- **Photo report:** `photoIndex` lists the cache with dates (`listObjects` → `lib/file-access.js` `listObjectsUnder`) and leaves the stale copies out of `cachedKeys`, so prepare / send / download / the worker re-make them and the preview shows the original meanwhile. The old copies are checked 16 at a time, once per request.
- **Old job report:** `reportImage` reads the copy's `lastModified` from `getObject` and sends a stale one down the uncached shrink path.
- An upright photo's old copy is never rewritten, so it costs that 64 KB read on every report request for its job. That is cheap, and accepted.
- **Follow-up (same day):** `scripts/fix-photo-orientation.mjs --apply` now TOUCHES such copies: an S3 copy-to-self with their own metadata (`lib/cache-touch.js`; bytes and ETag unchanged) bumps LastModified past `ORIENTATION_FIX_AT`, so the check stops reading the original. Only report copies are touched, because thumbnails are never checked. It is counted as "touched" in the summary and is resumable: a copy dated after the fix is skipped. Proved on the ZZ job: 2 upright copies touched, same ETags, a re-run touches 0. Tests +3 (`lib/cache-touch.test.js`). Suite 1,984 / 1,984.
- **Tests:** +4 (estimate Lambda: an old copy + turned original is re-made upright, for both reports; an old copy + upright original is kept; a copy newer than the constant is kept without reading the original. image-resize: the rule itself). All of them fail on the old code. Suite **1,981 / 1,981**.

## 2026-11-05 — Portrait photos come out upright in both report PDFs and the job-page thumbnails — DEPLOYED (sundial-service-estimate, sundial-service-board)

**The bug (found live).** Portrait phone photos were SIDEWAYS in the photo report's preview and PDF, in the OLD job report's PDF (**since 2026-10-12**, when the photo shrink arrived) and in the job page's thumbnails (since 2026-10-22), while upright in the browser. A phone stores a portrait photo as landscape pixels plus an EXIF orientation tag (0x0112); `lib/image-resize.js` decoded with jpeg-js (ignores the tag) and re-encoded without it, and pdf-lib's `embedJpg` ignores EXIF too. Nothing in the pipeline read the orientation.

**Fixed.**
- `lib/image-resize.js`: `jpegOrientation()` reads the tag from the APP1 segment (TIFF header, IFD0, both byte orders, SHORT or LONG) without decoding; `orientRgb()` turns the decoded pixels for orientations 2–8; `resizeJpegForReport` turns first, THEN box-filters and encodes; the output carries no EXIF. A small JPEG is returned untouched ONLY at orientation 1 — copied as-is, a turned photo is upright in a browser and sideways in a PDF. PNGs are unaffected.
- Every cache writer already goes through that one function (the 1,600 px report copies — both reports, prepare and the worker — and the 400 px thumbnails at upload and in the backfill); cache keys unchanged.
- Tests: `lib/image-resize.test.js` (+5: orientation parsing in both byte orders, 6 swaps dimensions and moves a known corner to the top-right, 3 and 8, orientation 1 unchanged, a small orientation-6 JPEG still turned, every orientation's mapping), `lib/photo-thumbs.test.js` (+1: a turned thumbnail), the estimate Lambda (+1: the photo-report PDF embeds the image at its upright 32 × 64 — fails on the old code). Fixtures in `lib/jpeg-test-fixtures.js`. Suite 1,977 / 1,977.

**The repair — `scripts/fix-photo-orientation.mjs`.** For every photo under `SUNDIAL/{jobId}/photos/` with a thumbnail or a report copy, it range-reads the first 64 KB of the original, parses the orientation, and when it is not 1 re-makes the EXISTING cached copies upright at the same keys, marking each with S3 metadata `sundial-orientation: upright` (that marker is what makes it resumable). Dry run by default; `--apply`, `--job <id>`, `--shard k/n` (decoding takes one core per process, so shards run side by side).
- ZZ job SVC-02279 first: 11 cached photos, 9 turned (orientation 6), 9 report copies re-made — now 1071 × 1428 portrait; a re-run finds them all done.
- Dry run over everything: **1,527 jobs, 35,223 cached photos scanned, 16,344 turned** (orientation 6: 14,561 · 3: 1,448 · 8: 335; 1: 18,879), **16,505 cache objects to re-make**, 0 failures. Far more than "most are upright": nearly half of the techs' and HCP's photos were taken in portrait.
- `--apply` over everything, 6 shards side by side: **stopped part-way** — Claude Code killed the run because the laptop ran low on memory (6 processes × 16 whole originals in flight). Before the stop: 94 of 1,527 jobs done, **673 cache objects re-made**, 34 failed (27 "aborted", 7 "ECONNABORTED" — network aborts under the same pressure, not bad photos; unmarked, so a re-run retries them). `--apply` now holds 4 photos at a time per process (a dry run still reads 16). **To finish:** `node scripts/fix-photo-orientation.mjs --apply --shard 1/2` and `--shard 2/2` in two PowerShell windows (or one plain `--apply`); done copies are skipped.

## 2026-11-05 — Job report PDFs get their Files rows; no file-metadata insert fails on the uploader id any more — DEPLOYED (sundial-service-estimate; sundial-service-board pending)

**Why.** The old job report's `registerFileMetadata` call never landed a row (found while building the photo report). The logs showed THREE causes, not one:
- **report.js** passed `objectKey` / `size` / `uploadedBy` / `uploadedByName` and no `tenantId` (`tenant_id` / `sf_object_type` are NOT NULL), and did not `await d.getSupabaseClient()` (`supabase.from is not a function`).
- **The uploader id.** `uploaded_by_user_id` is a uuid with a foreign key to **`public.portal_users` — 0 rows, and it must stay empty** (the load-bearing accident, DECISIONS A4 / access-model.md). The estimate and board Lambdas pass `ctx.userId` = the Sundial_User__c Salesforce id (`invalid input syntax for type uuid: "a1O…"`); a profile uuid fails the foreign key instead (tried first, proved live by a ZZ send). Either way Postgres refused the WHOLE row. Not one row in the table carries an uploader. It hit the photo report's two smoke-test sends, the invoice / estimate PDFs' calls (the "model" call too), and **the tech app's photo uploads** (the board Lambda's log has the same error for today's uploads).

**Fixed.**
- `lib/file-access.js` `registerFileMetadata` **never writes the uploader id** (the name carries who), for every caller, until the column points at `profiles` — a schema decision left to Tim.
- `report.js` uses the invoice call's key names + `tenantId` + `JOB_SF_OBJECT` and awaits the client.
- Tests: the job report test pins the exact Files row (every column; it fails on the old code); `lib/file-access.test.js` pins that no id is written.
- **Proved live:** a ZZ photo-report send after the deploy lands its Files row.

**Backfill.** `scripts/backfill-job-report-files.mjs` (dry run by default, `--apply` writes): the jobs that ever sent a report (Salesforce stamps + the activity log), their `SUNDIAL/{jobId}/job-report-{n}.pdf` in S3, a row for each with none — category "Job Report", tenant = the job's `Client__c`, the sender's name from the send's activity event, `uploaded_at` = the S3 LastModified. **Dry run: 51 PDFs missing a row on 42 jobs, all Harmon's** — exactly the 51 job-report sends in the activity log (the "~50" plus one sent today). **`--apply`: 51 registered, 0 skipped, 0 failed**, dated 2026-10-06 → 2026-11-05 with the senders' names. A second dry run: 0 missing.

**Not done here.** `sundial-service-board` picks up the uuid guard only when it is redeployed — until then the tech app's photo uploads keep failing their metadata insert (the photos are in S3 and listed from S3; any per-photo flag that rides on the row has no row to ride on). The board's past uploads, and invoice / estimate PDFs, have no backfill yet (TASKS).

## 2026-11-05 — The photo report: HCP's cover + sections of many photos, beside the job report (D-072 amendment 17, `feature/photo-report`) — DEPLOYED 2026-11-05

**Deployed + smoke-tested (2026-11-05).** Tim ran the SQL; `sundial-service-estimate`, `sundial-service-public` and `sundial-service-board` deployed; both wire scripts run (estimate Lambda timeout 29 → 300 s, memory 1,769 MB unchanged, async retries 0, the `sundial-service-estimate-self-invoke` policy; `/public/photo-reports/{token}` created). `node scripts/verify-photo-report.mjs` (new; ZZ users and ZZZ test jobs only): tech 403, admin 200; save, preview (customer name + address when the customer pays), stale `baseUpdatedAt` 409; the PDF inline (2.8 MB) with one image per picked photo + the logo and its title metadata "Photo report for …"; sent by email to a ZZ address with the PDF attached, `photo-report-{n}.pdf` in the job folder, the public page drawing the report as sent with the PDF link. A 15-photo partner job (SVC-00001) went through the BACKGROUND render: 202 after 18 s, the Lambda invoked itself, done at 38 s, a 4.6 MB PDF stored under `REPORTS/` and handed back as a presigned link; its preview shows the address and no homeowner name. **Not proven live:** `sendDefaults.source = billTo` — no ZZ job names a payer record (SVC-00001 is pre-D-081, `Bill_To_Customer__c` blank, so the defaults correctly fall back to the homeowner); the unit test covers it and `sendDefaults` is the same function the estimate / invoice sends have used live since 2026-10-16. A first PDF image-count failure in the smoke script was the script's (the logo PNG's transparency mask is a second image object), not the PDF's.

**Why.** Since day one Harmon has said the job report (one photo + one caption per section) is not what they had in Housecall Pro: a cover page, then sections that each hold many photos picked from big tiles, with an optional description per section and per photo. Tim's brief: build it beside the old report (both for a grace period, then the old one goes), in Supabase. Tim's amendment the same day:
- the PDF always contains every photo — no placeholder, ever;
- the email / text go out only once the PDF exists;
- attach up to 20 MB, with link text rather than URLs;
- the header is the customer's name + service address, or the address alone for any other payer;
- the bill-to party is the default recipient.

**Built.**
- **`sql/2026-11-05_job_photo_reports.sql`** (PGlite test, 4):
  - `sundial_job_photo_reports`: one row per job. `receipt` defaults false. `sent_report` holds the report AS SENT; the customer's link shows that, so a later edit or "start over" never changes it.
  - `sundial_job_photo_report_renders`: the background renders.
  - Both service-role only, RLS on, no policies.
- **`lib/photo-report-document.js`:**
  - `normalizePhotoReport` (version 2, the caps, keys under the job's photos);
  - `photoReportChoices` (the job page's groups, with thumbnail, cached-copy URL and `embeddable`);
  - `buildPhotoReportModel` and the HTML painter.
- **`lib/photo-report-pdf.js`:** list rows (photo at 45% with its words beside it, full width without), a three-across grid, a photo never split, a heading kept with its first row, a repeated photo embedded once. A missing photo throws `PhotoNotReadyError`; there is no placeholder path.
- **`lib/job-photos.js`:** `groupJobPhotos` / `jobPhotoPrefix` moved out of the board's `tech.js` (re-exported, behaviour unchanged).
- **`lambdas/sundial-service-estimate/photo-report.js`:** GET / PUT / DELETE, preview, pdf, prepare, send and renders/{id}, plus the self-invoked worker (`{ task: "photo-report-render" }`, the sundial-reports CSV pattern).
  - **Cache:** the PDF embeds only copies in the job report's own `_cache/report-images` cache. A JPEG is shrunk; a small JPEG or a PNG is copied as is; the bytes decide what a file is.
  - **Inline or background:** send / download prepare first (≤ 12 s). If every photo is cached and there are ≤ 60, the PDF is made in the request. Otherwise it returns 202 and the worker prepares, hands itself on when low on time, renders, and then sends.
  - **Email and text:** the email links "Click here for the report" and "Download the PDF" and attaches the PDF at ≤ 20 MB. `lib/email.js` is already SES v2 (40 MB a message), so it needed no change. The text is one short line with the hosted link.
  - **Downloads:** a download over 4 MB goes to `REPORTS/` with a signed link.
  - **Untouched:** the old report's code, routes and fields.
- **`sundial-service-public`:** `GET /public/photo-reports/{token}`.
- **Wire scripts:** the routes; on the estimate Lambda, timeout 29 → 300 s (memory stays 1,769 MB), no async retries, and the inline policy `sundial-service-estimate-self-invoke`.

**Measured.**
- A 300-photo PDF (busier-than-real 550 KB photos) is 162 MB, takes 0.7 s to draw, and peaks at 450 MB of memory. 60 photos: 32 MB, 0.2 s. Shrinking (~2 s a photo) is the slow part, about 120 photos per 300 s worker invocation.
- Photo-folder files in `sundial_file_metadata`: 32,590 JPEG, 124 PNG, 116 MP4, 2 AVIF, no HEIC.

**Found, not fixed (the brief freezes report.js).** The OLD job report's `registerFileMetadata` call uses the wrong key names: no `tenantId`, `objectKey` instead of `sfObjectType`, and the uploader / size keys are wrong too. `tenant_id` and `sf_object_type` are NOT NULL, so **every insert has failed**: 50 sends with a PDF in the activity log, 0 metadata rows. The PDFs are in S3, and any Files view that reads `sundial_file_metadata` does not list them. The photo report writes a correct row (tested). The old report's fix is two key names; it's Tim's call (TASKS).

**Tests.** `npm test` **1,969 / 1,969** (was 1,945):
- `lib/photo-report-document.test.js` (12);
- the SQL test (4);
- 7 route tests in the estimate Lambda: read / save / start over / old report untouched / tech 403; Email / SMS / Both and the recipient fallback, `RECIPIENT_REQUIRED`, `PHOTO_REPORT_EMPTY`, link text and no bare URL; partner `sendDefaults` and header; an uncached photo prepared, never a placeholder; the queued render and hand-on; the 20 MB boundary;
- 1 public route test.

## 2026-11-05 — Solar new fields: report catalog regenerated after the column SQL ran

Both columns were confirmed live first (`information_schema`: `extended_install_reason` text, `pto_approved_date` date). `sql/2026-11-05_solar_new_fields.sql` is now in `APPLIED_SQL_FILES` (`lib/report-columns.js`). Re-ran `generate-report-columns.mjs`: the coverage doc shows Solar 455 cached and 0 to add. Re-ran `generate-report-catalog.mjs`: the two columns are in `lib/report-catalog/solar.json` and `sql/2026-11-03_report_catalog.sql`, ungated and reportable. Solar has 457 catalog columns and the catalog **1,353** in all. `npm test` 1,945/1,945.

## 2026-11-05 — Two new Solar fields: Extended Install Reason (shown after 69 days to glass) and PTO Approved Date

**Why.** Harmon wants both fields. Tim created them in Setup after the D-090 cleanup made room (`Extended_Install_Reason__c` Text 255, `PTO_Approved_Date__c` Date). A read-only describe as the integration user confirmed both are createable and updateable, and that Solar has 478 custom fields.

**Built.**
- **The sheet** (`docs/Sundial_Solar_Fields_by_Section.xlsx`):
  - two rows inserted with ExcelJS, re-read to confirm every other row kept its order;
  - a new **Visible When** column, the Customer sheet's name for it;
  - Extended Install Reason sits after Days to Glass on Roof and carries `Days_to_Glass_on_Roof__c > 69`;
  - PTO Approved Date sits before Commission of System;
  - both are `hidden` for Sales Rep and Sales Dealer.
- **Which mechanism hides each role:**
  - **Rep and Dealer:** the sheet's role columns. The field manifest never grants a hidden field, so the server never selects it (`selectListFor`), strips it from records and list rows, and refuses a write (`canEditField`). `apply-dealer-visibility.mjs` OVERRIDES pins both, so a new sheet from Harmon cannot show them. Harmon's dealer sheet is unchanged; a field it does not list is not in the dealer app.
  - **Admin, Executive and Manager:** tenant scope, so no manifest restriction. Edit rights follow the describe.
  - There is no "Office" access level. Technicians have no Solar record access.
- **The manifest regenerated byte-identical,** because the version hash covers only what sales roles can see. So `sundial-auth-proxy`, `sundial-sf-update` and `sundial-dealer` need no deploy.
- **`sql/2026-11-05_solar_new_fields.sql`**, generated by `generate-report-columns.mjs --sql`: two `add column if not exists` statements. The coverage doc shows Solar's sync URI at 13,783 of 16,384 bytes. Nothing needed registering, because cache-sync maps by name.
- **`sundial-cache-sync`:** the cache's column list (the OpenAPI spec) now expires after 5 minutes, like the describe (D-090). A failed fetch is not cached. Before this, a column added while the container was warm went unfilled until it recycled.
- **Tests:**
  - `lib/field-manifest/internal-only-fields.test.js` (6): rep and dealer (read, select, strip, list, write), the sheet's own role cells, and Admin, Executive and Manager unrestricted. Scopes come from `SCOPE_BY_ACCESS_LEVEL`.
  - `lib/report-catalog-build.test.js` now compares the committed catalog SQL without CRs. Git's autocrlf checks it out with CRLF after a merge, and the test was failing on content that was identical.
  - `npm test` 1,945/1,945.
- **harmon-crm `ff12945`** (merged `46279ce`): the Solar page config is regenerated; Visible When gains `!=`, `>`, `>=`, `<` and `<=` through one parser and the one evaluator; 21 tests; 731/731 pass. Feature inventory row B5 is updated.

**Still to do (TASKS):**
1. Tim runs the column SQL.
2. Claude regenerates the catalog (expect 1,353 rows) and marks the SQL file applied.
3. Tim deploys cache-sync, sf-query and reports.
4. Tim runs a full Solar sync.

## 2026-11-04 — D-090 step 7: report catalog regenerated after the column drop

The 21 Solar cache columns were confirmed gone in Supabase first (`information_schema`: 0 of 21), and the drop SQL had already taken the live catalog to 1,351 rows. Re-ran `scripts/generate-report-catalog.mjs` and `scripts/generate-report-columns.mjs`:
- `lib/report-catalog/solar.json` and `sql/2026-11-03_report_catalog.sql`: exactly the 21 columns removed. Solar has 455 catalog columns and the whole catalog 1,351, which matches the live table. No other object changed.
- `docs/reporting-cache-coverage.md`: Solar 474 → 453 cached. The solar sync URI dropped from 14,278 to 13,725 of 16,384 bytes (room for about 75 more fields, was 60), updated in `docs/caching-architecture.md` and TASKS.
- No missing column, so no new R0 SQL file. `npm test` 1,939/1,939.

Tim still needs to run `sql/2026-11-03_report_catalog.sql` and deploy `sundial-reports`, so the Lambda's catalog matches the table.

## 2026-11-04 — D-090 amendment 1: `Sales_Rep_Email__c` stays on Sundial_Solar__c

Tim ran into too many problems in Salesforce removing `Sales_Rep_Email__c` and chose to keep it. It is out of `salesforce/solar-field-cleanup-2026-11/fields.json` and `destructiveChanges.xml`, and the Workbench zip was rebuilt (24 components; the zip is git-ignored, so it was rebuilt on disk only). The counts in the README, the drop SQL's header comment, D-090, CLAUDE.md, `docs/salesforce-schema.md` and TASKS now say 24. Nothing in code changes: the field was never in a sheet, a page config, the manifest or the cache. The README's zip-rebuild line now names `C:\Windows\System32\tar.exe`, because Git Bash's `tar` writes a TAR file with a .zip name. The audit files (`docs/audits/solar-fields-2026-11.*`) are left as the audit found things.

## 2026-11-04 — Solar field cleanup: 24 fields leave Sundial_Solar__c, references first (D-090, `feature/solar-field-cleanup`)

**Why.** Solar is at the 500-field cap and Harmon needs two new fields. From the audit below, Tim chose the A + B buckets minus `Attribute_Sync_Error__c` and the six NS Adder 4/5 cost fields: 25 fields, 24 after `Sales_Rep_Email__c` was kept (amendment above). This change takes every reference out first. The Salesforce delete and the column drop are Tim's steps (TASKS, D-090).

**Built.**
- **The list lives once:** `salesforce/solar-field-cleanup-2026-11/fields.json`.
- **`scripts/remove-sheet-fields.mjs`**: removes a row only when its "API Name" cell is exactly a listed field, and reports rows that merely mention one. It re-reads the file and fails on any difference. Results:
  - Fields-by-Section: 480 → 459 rows.
  - Dealer sheet: 217 → 212 rows.
  - Budget sheet: 0 rows (none of the fields are in it).
  - Only `NSA__c` also exists on Customer, and the Customer field stays.
- **Regenerated:**
  - `lib/field-manifest/*.json` (5 Solar fields gone);
  - `lib/report-catalog/*` and the catalog SQL (the 21 still appear, because the catalog keeps any field whose cache column exists; it is re-run after the drop);
  - `docs/reporting-cache-coverage.md`.
  - `apply-dealer-visibility.mjs` no longer names Permit Received 3/4, and its dry run shows 0 cell changes.
- **`sundial-cache-sync` describe TTL.** It cached the describe for the life of a warm container. A Lambda that runs every 5 minutes would have kept the deleted fields in every Solar SELECT (INVALID_FIELD). It now has the same 5-minute TTL as every other describe cache. 36/36 cache-sync tests pass.
- **`salesforce/solar-field-cleanup-2026-11/`**: an empty `package.xml`, `destructiveChanges.xml` with the 24 fields, a Workbench zip, and a README (Check Only first, the `sf` CLI equivalents, the 15-day restore window, and erasing to free the slots).
- **`sql/2026-11-04_drop_solar_columns.sql`**: drops the 21 columns and deletes their catalog rows in one transaction. Checked live first: no saved report and no view uses them.
- **harmon-crm** (`feature/solar-field-cleanup` → `main`):
  - the solar and dealer page configs were regenerated from the edited sheets (147 lines removed);
  - `NSA__c` is out of the customer → solar copy map;
  - two fields are out of the measured fixture.
  - tsc, build and 710/710 tests pass.
- **Tests:** sundial-core `npm test` 1,939/1,939.
- **Docs:** D-090, CLAUDE.md (the cap and the delete order), `docs/salesforce-schema.md`, TASKS.

## 2026-11-04 — Sundial_Solar__c field audit for deletion (read-only)

**Why.** Harmon is out of custom fields on `Sundial_Solar__c` (500 of 500). Before anything is deleted, every field needs its data, its last touch and every reference listed.

**Built.**
- **`scripts/audit-solar-fields.mjs`** (read-only: describe + SELECT only). Per field: type / formula / required / external id / lookup, count of records holding a value (booleans: ticked) + MAX(LastModifiedDate) of those records, token-matched references in both repos (API name, `__r`, and the cache column), the three xlsx sheets by sheet + row, and flags for cache sync, LIST_PROJECTION, the solar pipeline SQL, generated portal configs, Aurora / HCP, the report catalog and the customer → solar copy.
- **Output:** `docs/audits/solar-fields-2026-11.csv` (500 rows), `.md` (buckets), `-backup.csv` (the 38 values held by A/B fields). **A 2 · B 30 · C 468.** Tim's 12 Permit / Web Inspection 3–4 fields are all B (each is on the Solar page config + Fields-by-Section sheet).
- **Limits found:** the integration user cannot use the Tooling API (`INVALID_TYPE` on CustomField / MetadataComponentDependency), so created dates and Salesforce-side references are blank — "Where is this used?" in Setup on the shortlist. The integration user sees exactly 500 custom fields. Every "last touched" date is ≥ 2026-08-25 (the migration), so A means no data at all.

## 2026-11-04 — Julie's eight county tax-zone aliases; San Tan Valley waits for its own zone (D-083)

**Why.** Julie (Harmon CFO) gave the zones for eight of the unincorporated places the job backfill could not match. Each is a county-only retail zone. San Tan Valley has its own AZDOR tax since 2026-10-01, so it is not aliased; its zone will come from Acumatica.

**Built.**
- **`lib/acumatica-tax-zones.js`:** Arizona City → `12PINALCOR`; Waddell, Wittmann, New River, Sun Lakes, Morristown → `08MARICOPR`; Black Canyon City, Lake Montezuma → `14YAVAPAIR`. All three codes were verified in `sundial_tax_zones` as county-only retail zones.
- **Bug fixed in the builder** (`buildTaxTableRows`). Alias rows were made only from a zone's second and later map cities, because the first one is its `city_key`. County zones have no `city_key`, so a county's first city was silently dropped: Arizona City, Pinal's only city, would never have reached the resolver. Now every map city that is not its zone's `city_key` is an alias.
- **`newZonesAvailable` / `logNewZones`.** A retail city zone whose label is no city in the map, and whose code no city points at, is logged at info level by the daily refresh and the seed: `new zone available: <label> <code>`. County zones and the three reservation zones (`NOT_A_CITY_ZONES`) are excluded. Today that prints nothing.
- **`scripts/backfill-job-tax-zones.mjs` never overwrites a hand-picked zone.** This was already true at read time: the SOQL asks for `Tax_Zone_Code__c = null` and `planJobZones` skips a set zone. Now each batch of 100, and the canary, is also re-read right before it is written (`stillBlankJobs`), and a job zoned or closed in the meantime is skipped and listed.
- **Tests:** one per alias (push map + resolver), the county-alias builder rule, San Tan Valley unmatched, the new-zone notice, and the re-read guard. `lib/tax-zones.test.js` 33/33. The sync test now expects alias upserts, which is the bug fix showing.
- **Docs:** `docs/integrations/acumatica-tax.md` (the eight, their source, San Tan Valley, the notice, the backfill guard); TASKS has the deploy and the San Tan Valley follow-up.

## 2026-11-04 — Reporting R1b: dealer cache, ten report types, asynchronous CSV, saved reports (D-089, `feature/reports-r1b`)

**Why.** R1a proved the engine on one report type. R1b finishes R1: every report type Harmon needs, a CSV export of up to 50,000 rows, and saved reports that can be shared with the tenant. Tim reviewed the plan and answered every question (D-089).

**Built.**
- **The dealer cache** (`sql/sundial_dealer_cache.sql`, run by Tim). `dealer` is in `sundial-cache-sync` and on the cold 30-minute rule, and in the report sources. It is reports-only (never in sf-query's allowlist), with no new gate on redlines or vendor ids. The coverage doc and the catalog were regenerated from the live table: dealer adds 18 catalog rows (1,372 in all).
- **Three join kinds** (`lib/report-types.js`, `lib/report-def.js`, `sql/sundial_report_run.sql`):
  - `lookup`;
  - `latest`: the newest child, with a `where`;
  - `rollup`: declared measures, with `where` / `negateWhen`.

  Each yields at most one row per base row. `latest` / `rollup` are one pass over the child table followed by a hash join: measured live, a per-row LATERAL took 14 s for customers × solar, the single pass 0.7 s. The wire gained `offset` (0–49,999) and `totals`. Two new helpers, both service-role only: `sundial_report_join_where` and `sundial_report_ref` (a rollup count / sum reads 0, not blank).
- **Ten report types:** customers, customers_solar (the newest solar), solar (+ dealer), roofing (+ dealer, rep, `pm`), service_jobs (newest non-Void invoice + payments rollup by job), service_calls, estimates, estimate_lines, invoices_payments (payments rollup by invoice), **payments** (new). Payments count only when Succeeded, and a Refund subtracts.
- **The CSV export, asynchronous.** The first step was the timing:
  - **one 5,000-row customer page takes 0.4–0.8 s** end to end (12–50 columns);
  - **but the page at offset 34,000 takes 2.1 s** in Postgres with 50 columns, and 19 s with every column;
  - so a 50,000-row export is not safe inside 25 s, and per Tim's decision 9 it is asynchronous.

  How it works:
  - `POST /reports/csv` → 202 `{ exportId }`, and the Lambda invokes itself `{ task: "csv", exportId }`.
  - The worker claims the row once, pages the function and streams 8 MB multipart parts to **`sfsolproj/REPORTS/<client_sf_id>/<date>/<id>.csv`**, never SUNDIAL/.
  - `GET /reports/csv/{exportId}` → `{ status, url (15-minute presigned GET), rowCount, truncated, … }`.
  - The file has a BOM, CRLF, RFC 4180 quoting, "`<object>: <field>`" headers, the formula guard on text, and Arizona datetimes.
  - The Lambda is 1,024 MB / 300 s (set by the wire script), with async retries 0.
- **Saved reports** (`sql/sundial_reports.sql`: `sundial_reports` + `sundial_report_exports`; `lambdas/sundial-reports/saved.js`; rules in `lib/saved-reports.js`). `GET` / `POST /reports`, `GET` / `PATCH` / `DELETE /reports/{id}`, `/{id}/run` and `/{id}/csv`.
  - **Visible** = same tenant AND (owner OR shared). Anything else is 404 `RECORD_NOT_FOUND`, exports included.
  - **New actions:** `reports.write` and `reports.share`, both every tenant level (amended the same day: Managers can share). Only the owner edits or deletes; `reports.admin` (R2) will let Admin / Executive manage every report.
  - **The stored definition is the saver's visible one**, re-validated with the runner's gates.
- **Scripts:**
  - `wire-reports-routes.ps1`: the routes, the Lambda config and the narrow IAM policy `sundial-reports-export`.
  - **`add-reports-lifecycle.ps1`**: fetches, merges and prints before / after; it never replaces a rule. Today the bucket has one rule, `archive-old-files`, which it keeps.
  - `verify-report-run.mjs`: every type as zz-admin, a 12,000-row CSV downloaded and checked, the saved-report visibility both ways, 403 for the sales / tech users on every new route, and it cleans up after itself.

**Tests.** `npm test`: **1,927 / 1,927** pass (was 1,884), and the standalone budget check is 214 / 214. New and changed tests:
- `sql/sundial_report_run.test.js`: 17 → 27. Every type with its default columns, every join matched, latest = newest non-Void and never another tenant's, the rollup maths, offset pages partitioning 5,001 rows exactly, the new RAISEs.
- `lambdas/sundial-reports/test.js`: 10 → 20. CSV queue / worker / multipart / status / 404s; saved-report visibility, share, read-only, the runner's gates.
- `lib/report-types.test.js`: 4 → 7.
- `lib/report-def.test.js`: 13 → 16.
- `lib/report-csv.test.js`: 7, new.
- `lib/saved-reports.test.js`: 7, new.
- `lib/access.test.js`: +2.
- `lambdas/sundial-cache-sync/test.js`: +1.

**Found on the way.** The solar cache's customer index is on `(tenant_id, sundial_customer_sf_id)`, not `client_sf_id`, which is why a per-row join was slow. The single-pass join does not need it. **A gap, closed the same day:** with `reports.share` limited to Admin / Executive, nobody could share a Manager's report. Tim decided Managers can share. Sharing someone else's report never let anyone edit it: until `reports.admin`, only the owner changes a report. The verify script now shares as zz-manager through the API.

**Not run yet (Tim):** the three SQL files, three deploys, the two wire scripts, the dealer full sync, the lifecycle script and the verify script (TASKS.md, Reporting R1b, in order). There is no portal screen yet, so no feature-inventory row.

## 2026-11-03 — Reporting R1a: the report engine, solar type (D-088, `feature/reports-engine`)

**Why.** D-087 put every report on the Supabase cache and R0 made the cache reporting-grade. R1a is the engine spike: one report type end to end, and the shape the other eight will reuse. Tim's decisions (D-088): execution in plpgsql, 5,000 rows on screen, `reports.read` for every tenant-scope level, gated columns stripped before Postgres, dashboards on `Default_Department__c`, sharing private | tenant.

**Built.**
- **The catalog, generated** (`scripts/generate-report-catalog.mjs`, decisions in `lib/report-catalog-build.js`). For each of the 14 cached objects, `planTable()`'s live columns (+ `type_mismatch` with the live type, + `sf_id` as a join key, + `created_date`), with label / section / description from the workbook, type and picklist values from the describe, `gate` from `lib/cost-gate.js` and `reportable` / `longText`. This gives `lib/report-catalog/*.json` + `index.js` and **`sql/2026-11-03_report_catalog.sql`**: 1,354 rows; 7 gated columns, all `service.costing.read` (price-book / line costs, estimate markup). The workbook / OBJECTS / live-column code moved to `scripts/lib/report-sources.mjs` and R0's generator imports it (its `--check` is clean; the coverage doc's one diff is `invoice_date` moving from "Added" to "Already cached" now that its SQL has run).
- **`lib/report-types.js`.** The shape: base + aliased left joins with a structured `on`. **`solar` = solar ⟕ customer ⟕ user as rep.**
  - **No dealer join:** there is no dealer cache table yet (the first R1b item).
  - **No PM join:** the live describe shows `Project_Manager__c` on Solar is a multipicklist; the cache's `project_manager_sf_id` / `_name` are empty on all 4,595 rows and have no field behind them. Tim chose to drop the join; the PM is `solar.project_manager`.
- **`lib/report-def.js`** turns a definition into the wire form or a 400 that names the field:
  - operators per type (§6.3 + boolean / reference / multipicklist);
  - `neq` / `not_in` keep blanks;
  - relative dates in America/Phoenix, with whole Arizona days for datetimes;
  - one group level; count / sum / avg / min / max;
  - sort only on what is shown; ≤ 5,000 rows / 50 columns;
  - long text is filter-only;
  - gated columns are removed from everything and named in `stripped`.
- **`sql/sundial_report_run.sql`** (`sundial_report_run` + helper `sundial_report_column`, both service-role only):
  - It re-checks every table / alias / column / operator / aggregate / gate against `sundial_report_catalog` and RAISES otherwise.
  - Identifiers go through `%I`, values through `%L` (LIKE wildcards in values are escaped).
  - The tenant clause is on the base table and inside every ON.
  - The tiebreak sort is deterministic; it fetches `limit + 1` for `truncated`, and the grand totals cover every matching row.
- **`lambdas/sundial-reports`:** `POST /reports/run`, `GET /reports/types`, `GET /reports/catalog?type=`.
  - `reports.read` is always enforced; everyone else gets 403 `MODULE_FORBIDDEN` before any read.
  - The held gates come from `canAction`. `asOf` = the stalest joined object's last ok sync.
  - A function RAISE is `500 REPORT_CATALOG_MISMATCH`.
  - esbuild bundles the JSON catalog (1.5 MB).
- **Also:** `scripts/wire-reports-routes.ps1`; `scripts/verify-report-run.mjs` (three solar definitions as zz-exec / zz-admin / zz-manager, 403 for zz-rep-a1 / zz-mgr-a / zz-tech, refusals, the catalog).

**Tests.** `npm test`: **1,884 / 1,884** pass, and the standalone budget check is 214 / 214.
- **New:**
  - `lib/report-def.test.js` 13
  - `lib/report-types.test.js` 4
  - `lib/report-catalog-build.test.js` 7 (incl. "the committed SQL equals the committed JSON" and "every cost / markup column gated, nothing else")
  - `sql/sundial_report_run.test.js` 17 (PGlite, the real function + the real seed; tenant isolation incl. a cross-tenant join key, every operator, group / aggregate / totals, sort, the 5,000 cap, the RAISEs, the revokes)
  - `lambdas/sundial-reports/test.js` 10
- **Changed:** `lib/access.test.js` +1 (`reports.read` = exactly `TENANT_ACCESS_LEVELS`).

**Not run yet (Tim):** the two SQL files, the Lambda create + deploy, the routes, the auth-proxy deploy and the verify script (TASKS.md, Reporting R1a). No portal screen yet, so there's no feature-inventory row; that comes with the Reports page (R1b / R4).

## 2026-11-02 — The invoice date is the office's (Harmon): `Invoice_Date__c` on the card, the document and the report

**Ask.** Harmon often needs to change the date on an invoice; Sundial only had the instant of issue. Tim added `Invoice_Date__c` (Date) on `Sundial_Service_Invoice__c`.

**Built.** `INVOICE_SELECT` carries it. Issue takes `invoiceDate` (today in `SERVICE_TIMEZONE` when omitted) and counts `netDays` from it. **`PATCH /service/invoices/{id} { invoiceDate }`** (`updateInvoice`, `service.invoice.write`) changes it on an issued invoice — the stored PDF re-rendered so the document matches, an `invoice_updated` activity row (from → to), `409 INVOICE_VOID` on a void one. The invoice document's meta line is **Invoice date** (the field, else the issue day) instead of "Issued". **The report ranges and sorts by it:** `Invoice_Date__c` in [from, to], an undated (pre-field) invoice placed by its issue's local day; rows carry `invoiceDate` beside `issuedAt`. `scripts/backfill-invoice-date.mjs --tenant harmon [--apply]` stamps the issue's local day on the old rows (canary first). Wire script: PATCH on `/service/invoices/{id}`. Tests: estimate 79 (the lifecycle test: the default date, due from it, the PATCH + re-render + activity + validation, the report finding it by the new date and not the issue week, the undated fallback); the fake SOQL learned Date literals and `= null`.

**Portal (harmon-crm, same day).** `JobInvoiceCard`: an **Invoice date** box beside "Due in" on both Issue rows (today by default), and on the issued invoice "invoice date Oct 28, 2026" with a pencil → date box + save / cancel → `serviceApi.updateInvoice`; "issued" stays beside it. `invoiceExport.ts`: the **Invoice date** column is the field (the issue day for an undated one) and an **Issued date** column follows it; the sub-rows and totals are built by column name now. Tests: `JobInvoiceCard.test.tsx` 11 (+1), `invoiceExport.test.ts` 4.

**Not done (follow-up):** the Invoices tab's list still shows the issued date from the cache — `invoice_date` is not a cache column yet (`sql/sundial_service_invoice_cache.sql` + the sync's column map).

**Follow-up (2026-11-02, same day): `invoice_date` is a cache column.** Tim added `Dates | Invoice Date | Invoice_Date__c | Date` to the *Service Invoice Fields* sheet of `docs/Sundial_Service_Job_Fields_by_Section.xlsx`; `node scripts/generate-report-columns.mjs --sql sql/2026-11-02_report_columns_followon.sql` found exactly one missing column on any table — `invoice_date date` on `sundial_service_invoice_cache` — and nothing else changed (no refusal, no FLS gap; the serviceinvoice sync URI 725 → 746, solar still 14,278). The sync fills it with no code change once the column exists. `invoice_date` joins the serviceinvoice `LIST_PROJECTION` in `sundial-sf-query` so `?fields=list` carries it and the tab can sort by it (`list-projection.test.js`). Deploy: run the SQL, `.deploy.ps1 sundial-sf-query`, full-resync serviceinvoice. The portal still has to read it (harmon-crm).

**Deploy (Tim):** `.\deploy.ps1 sundial-service-estimate`; `.\scripts\wire-service-estimate-routes.ps1` (re-run; adds PATCH); `node scripts/backfill-invoice-date.mjs --tenant harmon` then `--apply`; harmon-crm `main`.

## 2026-10-30 — Invoice report for the GL: tax zone, amounts by tax category, any date range (Harmon — Heather)

**Ask.** Accounting keys every Service invoice into Acumatica from the Invoices tab's CSV and needs, per invoice, (1) the amount under each tax category (Labor/Services, Taxable Retail, Solar Materials, Warranty, Materials for Resale) for the GL accounts, (2) the job's tax zone, and (3) a report over any period, not one week.

**Built.** `invoice.js` `invoiceReport`: the select carries the job's `Estimate__c` / `Tax_Zone_Code__c` / `Tax_Zone_Label__c`; the lines behind every invoice in the range are read in one query per 200 estimates (`Stage__c != 'Removed'`, as issue did) and each invoice gets `taxCategories` — its lines' totals grouped by `effectiveTaxCategory` (the category frozen on the line at issue; the kind's default / the warranty rule for pre-D-083 rows), pre-discount so the five add up to the subtotal; `totals.taxCategories` over the live invoices; `taxCategories` lists the ids. The range was already any span ≤ 92 days — the portal just never offered it. Backend-only otherwise; no new route. Tests: estimate 79 (+ the report's zone / split / month range / 92-day refusal).

**Portal (harmon-crm, same day).** `invoiceExport.ts`: two new columns (Tax zone, Tax zone code), and under every live invoice row one sub-row per category carrying money (Status = "Tax category", the invoice #, job # and zone repeated, the label + amount in the two new last columns); the totals block ends with the same split. `ServiceInvoicesPage`: a From / To pair (native date inputs) with presets — this / last week, this / last month, last 7 / 30 days — validated against the 92-day cap (`exportRangeProblem` / `presetRange`); file `invoices-{from}-to-{to}.csv`. Tests: `invoiceExport.test.ts` 4.

**Deploy (Tim):** `.\deploy.ps1 sundial-service-estimate`; harmon-crm `main` (Vercel). Inventory row S36 updated.

## 2026-10-30 — Reporting R0: the reporting-grade cache (D-087, `feature/report-cache`) — DONE; SQL RUN, DEPLOYED AND RESYNCED 2026-11-02

- **Why:** reports run on the Supabase cache, never on Salesforce (D-087, `docs/reporting-module.md`). So the cache has to hold every field a detail layout shows, not just the ~20–50 columns the lists needed.
- **The generator.** `scripts/generate-report-columns.mjs` reads each object's field-design workbook (§4.1), a live describe as the integration user (`lib/sf-describe.js`), and the live cache columns and their types (PostgREST's OpenAPI document). For `po` / `user` / `membership` / `serviceplan` (no workbook) it takes every readable field. The decisions are in `lib/report-columns.js`: names only from `sfFieldToColumn` (imported), types from the §4.2 map, refusals reported and never guessed. It writes `sql/2026-10-30_report_columns.sql` and `docs/reporting-cache-coverage.md`, and never runs the SQL. A re-run produces the same bytes; `--check` confirmed no change.
- **What it found (live, 2026-10-30):** 962 columns to add across 14 tables (customer 287, solar 447, roofing 158, job 9, estimate 4, servicecall 6, serviceinvoice 2, servicepayment 4, serviceline 0, pricebookitem 2, po 11, user 17, membership 7, serviceplan 8). **No Read FLS gaps**: every workbook field is in the integration user's describe. Refused:
  - `Sundial_Solar__c.Active_Days__c` — a TODAY() formula the sync cannot keep fresh;
  - `Sundial_Solar__c.Number_of_Panels__c` — the column exists as `integer`, the describe says double (left alone);
  - `Utility_Password__c` (customer and solar), `Sundial_Estimate__c.Public_Token__c`, `Sundial_Service_Job__c.Report_Public_Token__c`, `Sundial_User__c.Hourly_Cost_Rate__c` — sensitive.
- **Two refusals beyond §4.3, added during the build (Tim to confirm):**
  1. **A new formula the incremental sync cannot keep fresh** (the `lib/formula-parents.js` rules). A stale number in a report is a wrong number.
  2. **Sensitive fields.** A cache column comes back on every cache read of its row. The public-page tokens are bearer credentials (whoever holds one opens the customer's estimate / report). `Hourly_Cost_Rate__c` is a pay rate, and `lib/cost-gate.js` gates only price-book / line costs, so `GET /sf/user` would have handed a cached copy to anyone who can read users. All of these stay live-only.
- **The query-length ceiling, measured.** `sfQuery` sends SOQL as a GET, and Salesforce refuses a URI over 16,384 bytes. The generator now reports each table's incremental-sync URI length once its new columns exist. Solar is the widest at **14,278** (customer 9,019, roofing 5,102, the rest under 2,000). It fits, with ~2 KB to spare for future solar fields: **the solar sync SELECT must be split into two queries before roughly 60 more solar fields are cached** (TASKS.md, Later).
- **The stale-row refresh, fixed before the SQL runs (2026-11-02).** `sundial-sf-query` `refetchByIds` sent `SELECT <every cache column> … AND Id IN (…200 Ids…)`. With the new columns, solar's SELECT is ~14,000 bytes encoded and 200 quoted Ids add ~6,000: every stale-row refresh of a Solar list would have been refused from the moment the SQL ran, before any resync (customer would sit near 14,300). The chunk is now computed per query by `lib/soql-budget.js`: max(1, floor((16,384 − the URI with an empty IN list − 256) / one encoded quoted Id + separator)), capped at 200, measured with the same `encodeURIComponent` sfQuery uses; concurrency and waves unchanged, and the freshness log's `soql` count is the real number of queries. A ~14 KB SELECT gets ~66 Ids per query; a narrow one still gets 200. No other place builds an `Id IN (…)` over a cache-column SELECT (`lib/cache-row.js`, `lib/full-read.js` and `sundial-dealer` read one Id; the cache-sync reconcile selects only `Id`). **Deploy `sundial-sf-query` before the SQL.** Tests: `lib/soql-budget.test.js` (5).
- **The sync streams.** `sundial-cache-sync` `syncObject` upserts each Salesforce page (≤ 2,000 records) before the next page is fetched, in full and incremental mode, through a new `lib/salesforce.js` `sfQueryPages(soql, onPage)`. `sfQuery` itself is unchanged, so no other Lambda moves. Kept: the watermark moves once, only after every page wrote cleanly (a failed page stops the run; already-written pages are harmless upserts); the zero-change run is one SOQL and no cache write; each row's `client_sf_id` comes from its own record's `Client__c`.
- **Tests:** `lib/report-columns.test.js` (15: the type map and every refusal, on fixtures). `sync-runs.test.js` +5 (pages interleave with upserts in full and incremental mode, a failed page stops the run and holds the watermark, per-record tenant across pages, an all-tenant-less page writes nothing). `test.js` mock gains `sfQueryPages`. Suite **1,826 / 1,826** (1,831 / 1,831 with the refetch-budget tests).
- **Docs:** D-087 in DECISIONS.md; CLAUDE.md Key UI Components item 11 replaced (here and in harmon-crm, whose "Last re-synced" line was updated); docs list; `docs/caching-architecture.md` "Reporting-grade cache (R0, 2026-10-30)"; TASKS.md has Tim's steps in order.
- **Not done, by instruction:** the SQL is not run, nothing was resynced, and `LIST_PROJECTION`, `lib/access.js` and the field manifests are untouched; the only Lambdas changed are `sundial-cache-sync` (streaming) and `sundial-sf-query` (the refetch budget).
- **Pipeline timings (2026-11-02):** customer pipeline **85 → 85 ms**; solar pipeline **22 → 179 ms** measured minutes after the full resync, then **32 ms** after `vacuum (analyze) public.sundial_solar_cache;` — the 179 was dead tuples left by the rewrite, not the width. **Decision: no sibling `sundial_<object>_report` table; the wide tables stand.**
- **Run 2026-11-02 (Tim):** `sundial-sf-query` deployed, then the SQL (963 columns reported by the editor; the file holds 962 `alter table` lines), `sundial-cache-sync` raised to 1,024 MB / 15 min and deployed; stage hook removed; all 14 full resyncs and all 14 reconciles ran; dealer view rebuilt; stage hook restored; the schedule re-enabled.
- **Finding 1 — every Lambda write had an 8-second ceiling.** The first customer full resync failed with `cache_upsert_failed` — "canceling statement due to statement timeout". `service_role` had no settings of its own and inherited `authenticator`'s `statement_timeout=8s` / `lock_timeout=8s`; a 200-row × ~330-column page upsert crossed it. Fixed live: `alter role service_role set statement_timeout = '120s'; alter role service_role set lock_timeout = '30s'; notify pgrst, 'reload config';` — now the idempotent runbook file `sql/2026-11-02_service_role_timeouts.sql`, referenced from `docs/multi-client-deployment.md` §6 (a new Supabase project needs it).
- **Finding 2 — a full resync is pause → resync → vacuum → enable.** Run it with the 5-minute rule paused (`aws events disable-rule --name sundial-cache-sync-incremental --region us-west-1` before, `enable-rule` after), and follow it with `vacuum (analyze) public.<table>;` on each rewritten table: the rewrite leaves a dead copy of every row until vacuum, and the pipeline functions read the whole tenant. Salesforce returns ~200-record pages for the wide customer and solar queries, so a full customer run is ~180 pages and about 7 minutes. Runbook: `docs/caching-architecture.md` "Running a full resync — the checklist" (the D-079 schedule section and R0 §4.5 point to it). Later (TASKS.md): retry a timed-out page upsert 3× with backoff, and make a full run resumable from the last written page.
- **Generator re-run (2026-11-02):** `node scripts/generate-report-columns.mjs` finds **no missing column on any table**, no new refusal, and the same URI lengths (solar 14,278 / 16,384). `Sundial_Service_Invoice__c.Invoice_Date__c` is NOT picked up: it is not on the invoice workbook sheet, and §4.1 adds workbook fields only — the TASKS "invoice_date as a cache column" item stays open with the steps. No follow-on SQL file was written (it would have been empty). The script changed so it can never rewrite an applied file: SQL goes only to a new file named with `--sql` (`APPLIED_SQL_FILES` in `lib/report-columns.js` lists what has run), with no `--sql` and columns missing it exits 1; the coverage report lists the SQL files in order. `docs/reporting-cache-coverage.md` regenerated (every R0 column now under "Already cached").

## 2026-10-30 — Harmon's first dealer-module feedback: a folded stage + hidden fields (`feature/harmon-feedback-1`) — DEPLOYED 2026-10-30

- **Why:** Harmon does not want dealers or reps to know a permit has been received, because they would demand an install date at once. They also do not want them to see Harmon's NS adder cost basis.
- **Folded stage.** `lib/dealer-journey.js` has a third table, `FOLDED = { "Permitting Received": "Permit Submitted" }`, plus `foldStage` / `isFoldedStage`.
  - "Permitting Received" is no longer a JOURNEY step (27 steps, 18 solar). `journeyFor` returns Permit Submitted's stage and index for it, with no flag.
  - No filter key names the folded value. **Choice to check:** the `permit-submitted` filter matches it server-side. If it did not, a dealer filtering on Permit Submitted would see fewer deals than the cards show, and the gap would give the permit away. To change that, delete the `FOLDED` loop in `stageFilterValues`.
- **`sundial-dealer`** (dealer / own scope): list `solar.stage` and detail `solar.Stage__c` are rewritten to the folded value. The folded value is also removed from `picklists.solar.Stage__c`, which would otherwise have listed it as an option. Tenant scope sees the raw value.
- **`sundial-notify/stage.js`:** a move into a folded stage sends nothing (`reason: "folded"`, logged `kind=folded`, checked before any read). A move out of one shows "Previously: Permit Submitted". Permitting Received → Permit Submitted counts as no visible change and sends nothing.
- **Hidden fields** (`OVERRIDES` in `scripts/apply-dealer-visibility.mjs`, new `hiddenForSalesRoles` helper), for both roles:
  - Solar only: `Permit_in_Office__c`, `Permit_Received__c` / `_2` / `_3` / `_4`, `Utility_Application_Approved_Date__c`, `Utility_Application_Revisions_Approved__c`. None of these exist in the Customer workbook.
  - Customer and Solar: `NS_Adder_{1..5}_Markup_Percent__c` / `_Material_Cost__c` / `_Labor_Hours__c`.
  - Dry run: 15 cell changes on Customer, 29 on Solar, no override misses. Applied, then manifests regenerated:

  | Manifest | Rep read | Dealer read | Rep listColumns | Dealer listColumns |
  |---|---|---|---|---|
  | Customer | 189 → 189 | 265 → 250 | 196 → 196 | 272 → 257 |
  | Solar | 141 → 134 | 216 → 194 | 149 → 142 | 224 → 202 |

  - Customer version `717b6d19…`, Solar `460629e9…`; Roofing unchanged.
  - Checked against the generated JSON: none of the 22 fields is in either role's `read` or `listColumns`, and all 10 NS description / price fields are still dealer `read`.
  - Both workbooks copied to harmon-crm `docs/` (hashes match).
- **Tests:** `lib/dealer-journey.test.js` (15, including "a solar in Permitting Received reports stage Permit Submitted, source solar, offPath null"), `lambdas/sundial-dealer/test.js` (32), `lambdas/sundial-notify/stage.test.js` (16). Suite **1,806 / 1,806**.
- **Docs:** access-model §13.1, §13.2, §13.4 and new §13.6; api-endpoints (dealer list / detail, stage webhook).
- **Known gap:** the Stage__c rewrite is in `sundial-dealer` only. A sales login in the office portal (`access.shell = office`) still reads the raw `Stage__c` through `sundial-sf-query` (`GET /sf/solar`, `?full=true`), where it is on both roles' Solar manifest. See TASKS.

## 2026-10-28 — Solar layout: `Alternate_Contact_Email__c` after Alternate Phone (`hotfix/solar-alternate-contact-email`) — DONE, NOT DEPLOYED

- **Why:** Tim created `Sundial_Solar__c.Alternate_Contact_Email__c` (Email). Describe as the integration user: present, createable, updateable (FLS OK).
- **`Sundial_Solar_Fields_by_Section.xlsx`, Customer/Site Details:** new row 17, right after `Alternate_Phone__c`: label "Alternate Contact Email", Type Email, description "Email for the alternate contact; copied from the Customer's Alternate_Contact_Email__c at Create Project.", Sales Rep / Sales Dealer = read / read (the Alternate Phone row's values). Visibility/Editability, Help Text and Highlight left blank, as on that row. Edited with ExcelJS, as on 10-23. A fresh re-read confirmed all 480 existing rows identical (rows after 16 shifted by one). No merges, validations or styles in the sheet. The Customer workbook and Harmon's dealer-portal sheet were not touched.
- `apply-dealer-visibility.mjs` dry run: **0 cell changes** on both workbooks. `generate-field-configs.mjs --apply`: the only manifest change is `Alternate_Contact_Email__c` in `read` (and `alternate_contact_email` in `listColumns`) for both roles on Solar. Solar read went from 140 to 141 (rep) and 215 to 216 (dealer). New solar version `b3e5be07…`; customer and roofing unchanged. The cache has no `alternate_contact_email` column, and that is fine: the record page reads `?full=true` from Salesforce, and list projection skips columns the cache lacks.
- Both workbooks copied to harmon-crm `docs/`, and the generator's drift warning cleared. Suite 1,795 / 1,795. Inventory row L10.
- **Not done here (harmon-crm):** `npm run generate:solar-config` so the portal's Solar page shows the field. Also, the Create Project copy described in the row does not exist yet: `customer-to-solar-map.ts` does not map Customer `Alternate_Contact_Email__c` to Solar.

## 2026-10-28 — SolarFax: `test` is always sent, "0" for a real user — BUILT, NOT DEPLOYED

- **Why:** SolarFax support says their API treats an absent `test` as ON (validate, do nothing), so omitting it — as we did outside test mode — never created a real user. A real call must send `"test": "0"`.
- `lib/solarfacts.js` `inviteBody` and `disconnectBody` always carry `test: cfg.test ? "1" : "0"`; header comment says why. Tests: `lib/solarfacts.test.js` (5 / 5 — "0" by default, "1" with the tenant's `test` on), `lambdas/sundial-service-estimate/test.js` (79 / 79 — the invite and the disconnect both send "0").
- Docs: `docs/integrations/service-club.md` step 5; `DECISIONS.md` D-073 amendment 1 item 3.
- **Deploy (Tim):** `.deploy.ps1 sundial-service-estimate`. Members joined before this deploy were sent to SolarFax in test mode — use the office's Resend on each after deploying.

## 2026-10-28 — SolarFax `sendEmailTemplate` is a plain string — BUILT, NOT DEPLOYED

- **Why:** SolarFax support says the invite field is `"sendEmailTemplate": "Monitoring Welcome Email"`, not `{ "Name": … }`. The object form was our reading of their docs.
- `lib/solarfacts.js` `inviteBody` sends the tenant’s `inviteTemplate` as the string itself. Tests: `lib/solarfacts.test.js` (5 / 5), `lambdas/sundial-service-estimate/test.js` (79 / 79).
- Docs: `docs/integrations/service-club.md` step 5; `DECISIONS.md` D-073 amendment 1 item 1 (corrected in place, noted).
- **Deploy (Tim):** `.\deploy.ps1 sundial-service-estimate`. Secrets Manager `sundial/service-club` → `tenants.harmon.solarFacts.inviteTemplate` must read exactly `Monitoring Welcome Email`.

## 2026-10-28 — Per-user shell for sales logins: `Portal_Experience__c` → `access.shell` (D-064 am. 2) — BUILT, NOT DEPLOYED

- **Why:** the 2026-10-27 hotfix lands every sales login in the office portal; the dealer app becomes opt-in per user. Tim created `Sundial_User__c.Portal_Experience__c` (restricted picklist `Dealer App` | `Office Portal`, no default).
- **`lib/identity.js`:** the identity SOQL selects `Portal_Experience__c`; `user.portalExperience`. Guarded: an INVALID_FIELD answer re-runs the query without it (remembered 5 min per container), so a missing field / field access never breaks sign-in — everyone gets `office`. No describe call on the hot path.
- **`lib/access.js`:** `shellFor(scope, portalExperience)` + `accessBlock(scopeCtx, { portalExperience })` → `access.shell`: `dealer` only for dealer / own scope with exactly `Dealer App`; `office` for any other sales user (blank included); `null` for tenant / tech / none. Touches no scope, manifest, action or RLS. `sundial-auth-proxy` passes it through unchanged (redeploy only — it bundles `lib/`).
- **`sundial-user-admin`:** GET returns `portalExperience` per user + `portalExperienceField`; POST / PATCH accept it for Sales Rep / Sales Dealer only (`400 PORTAL_EXPERIENCE_NOT_APPLICABLE`, judged on the resulting level). POST of a sales role with no value stamps `Dealer App`; PATCH never changes it unless named. Field not writable yet: our default is dropped and the user still created; an admin-chosen value is `400 PORTAL_EXPERIENCE_FIELD_MISSING`.
- Tests: `lib/access.test.js` +3, `lib/identity.test.js` +1, `lambdas/sundial-user-admin/handler.test.js` +11. Suite 1,795 / 1,795.
- Docs: `docs/access-model.md` §1.3, §3 (note), §13 + new §13.0; `docs/api-endpoints.md` (`/auth/me`, `/admin/users`); `DECISIONS.md` D-064 am. 2; CLAUDE.md (Key UI Components item 12).
- Portal (harmon-crm): not in this change — `ShellRouter` should read `user.access.shell`, and Manage Users needs the picker for sales users (+ the feature-inventory row with it).

## 2026-10-27 — Office deposits before the invoice (D-072 amendment 16) — BUILT, NOT DEPLOYED

- **Why (Harmon, Heather):** a check or ACH deposit could only be recorded on an invoice, so the office issued one just to hold the money and voided it later.
- **`POST /service/jobs/{id}/payments`** (`sundial-service-estimate`, `invoice.js` `recordJobDeposit`, action `service.invoice.write`): `{ type: Deposit, method: Check|ACH|Partner Remittance|Other, amount, receivedAt?, reference?, notes? }` → 201 `{ id, payments, depositsTotal, jobStatus, paymentStatus, warnings }`.
  - The row is the card deposit's shape: on the job, no `Invoice__c`, `Succeeded`, `Recorded_By__c` = caller. Validation is the invoice route's (`depositFieldsFromBody` wraps `paymentFieldsFromBody`); a Card method or a non-Deposit type is `400 PAYMENT_INVALID`.
  - `409 INVOICE_EXISTS` while a live invoice exists. `Payment_Status__c` through `settleJobWithoutInvoice` → `jobPaymentStatusFor` (`Deposit Paid`). Activity `payment_recorded`, `via: "office-deposit"`.
  - **Added beyond the brief:** the estimate's `Deposit_Paid_At__c` is stamped once the job's unattached money covers `Deposit_Amount__c`, as the card path does. Without it the customer's page (`sundial-service-public` `paymentSummary`) would keep offering a deposit the office already took. Short of the amount, a warning says so.
- **`GET /service/jobs/{id}/invoice`** always returns `depositsTotal` (unattached money, net of refunds). While the current invoice is Void, `payments` lists the unattached rows instead of an empty list.
- **Pinned with tests** (no code change needed): the card page's `owed` subtracts office deposits; issue adopts them (Paid to date / Balance due on the document); void leaves them on the job, unhooked; a reissue picks them up.
- Tests: 3 new + 2 route asserts in `lambdas/sundial-service-estimate/test.js`. Suite 1,780 / 1,780.
- Docs: `docs/api-endpoints.md`, `DECISIONS.md` (D-072 am. 16), `CLAUDE.md`, new `docs/integrations/acumatica.md` (a job-level Deposit = an AR Prepayment, applied by the invoice push; no code). `scripts/wire-service-estimate-routes.ps1` wires the route.
- Portal (harmon-crm): not in this change. The portal feature-inventory row goes in with the portal's "Record deposit" button.

## 2026-10-27 — `/auth/me` returns `access.manifestVersion` (dealer step 8 follow-up) — BUILT, NOT DEPLOYED

- **`sundial-auth-proxy`** imports `MANIFEST_VERSION` from `lib/field-manifest` and returns `user.access.manifestVersion` on `GET /auth/me`. The value is the same string the record reads advertise, e.g. `customer:e2162852/roofing:486658de/solar:385f7206`.
  - It is added at the response, not in `lib/identity.js`, so the shared identity (and the profile upsert that reads it) is not mutated. An identity with no access block still answers `access: null`.
  - Every other key is unchanged. This closes `scripts/verify-dealer-module.mjs` check E once deployed.
- Tests: new `lambdas/sundial-auth-proxy/me.test.js` (4: the version, pass-through of every other key and the `user` / `tenant` shape, no mutation, null access). It is in `npm test`. `forgot.test.js`'s D-078 shape test now expects the new key. Suite **1,777 / 1,777**. The test bundle builds (esbuild, the manifest JSON inlined).
- Docs unchanged on purpose (Tim): `docs/access-model.md` already describes this behaviour.

## 2026-10-27 — Dealer module step 8 of 9: end-to-end verification and the docs (`feature/dealer-verify`)

- **`scripts/verify-dealer-module.mjs`** (new; ZZ users from `sundial/test-users` only). Sections:
  - **A — lists.** zz-rep-a1's list = their own customers minus Service-only (computed from Salesforce), and the detail read returns the solar twin. zz-mgr-a's list = every dealer-A customer in Salesforce. zz-rep-b1 gets 404 on each dealer-A customer, and none is on their list.
  - **B — comments.** The rep reads the public customer and solar comments, not the private one. The rep's post lands on the customer with `context = 'dealer'`. Staff `set_comment_private` hides a row from the rep's next read. Four probe comments, each deleted by its author.
  - **C — stage push.** One canary `PATCH /sf/customer` of ZZ PORTAL TEST 2's `Stage__c` as zz-admin, with a `FIELDS(ALL)` re-read that aborts on drift. Then exactly one `stage` bell row for the record's own rep (zz-rep-a2 — the brief said zz-rep-a1, who does not own that record) and one for zz-mgr-a, none for zz-rep-a1, still one after a second `sundial-cache-sync`. Restored, and its bell rows marked read.
  - **D — tech app.** `/service/tech/*` is 403 for both sales logins.
  - **E — manifest.** The version the server advertises vs `MANIFEST_VERSION`.
  - `--skip-stage` runs A, B, D and E only, with no Salesforce write.
- **Run: 23 / 24.** Fixtures re-seeded after (`seed-access-test-fixtures.mjs --apply`), with the ZZ users' dealers intact. No product code changed.
  - **FAIL E:** `/auth/me` `user.access` has no `manifestVersion`. `sundial-auth-proxy` never imports `lib/field-manifest`, though access-model §1.3 / §4.5 say it does. harmon-crm never reads it. Reported, not fixed (TASKS).
  - The dealer detail read's `access.manifestVersion` matches the local manifest. `verify-field-manifest-live.mjs`: 44 / 44.
- **Found while building C:**
  - `sundial-sf-update` only flags the cache row `is_stale`, so the trigger fires at the next refresh: a single-record read (the push arrived within seconds of the office re-read) or the 5-minute sync.
  - A first run "failed" because the previous run's restore had not reached the cache yet. Moving the stage to the value the cache still held was correctly silent. The script now makes the cache agree with Salesforce before writing.
  - The `PATCH /sf/{object}/{id}` example in `docs/api-endpoints.md` showed a bare field map. The Lambda wants `{ "fields": … }` (400 `INVALID_BODY` otherwise, nothing written). Doc corrected.
- **Fixture fact:** the designated record carries `Customer_Type__c = Service` (from Service testing), so zz-rep-a1's dealer list is empty under the Service-only rule. Both scripts now say why, instead of showing an empty list.
- **`scripts/verify-access-matrix.mjs`:** the Technician fixture is scope `tech`. It gets 200 on `GET /sf/user` and `GET /sf/users` (the tech app's mention picker) and is still refused every sales surface (`noSales`). The "dealer list = /sf/customer set" check prints each excluded row's reason (Service-only, plus archived where it applies) and says when an empty list is explained. Run: **0 mismatches** for tech, rep-a1 and mgr-a (the full run before the change differed only on the two tech rows).
- **Docs:**
  - `docs/access-model.md`: new §13 The Dealer module (`dealer.read`, the Harmon sheet + `OVERRIDES`, D-086, stage pushes and their latency, the proof); §9 `zz-tech` row corrected.
  - `docs/pwa-architecture.md`: "Two shells, one worker, one manifest per shell"; stale step-6 lines fixed.
  - `docs/integrations/push-notifications.md`: when a stage push arrives. `docs/api-endpoints.md`: the PATCH body; the write marks the cache stale.
  - `docs/multi-client-deployment.md`: dealers + user `Dealer__c`; `sundial-dealer` / wire scripts only on a fresh stack; the shared `private.app_config` rows; the dealer app in the fork; a dealer verification step.
  - `docs/portal-feature-inventory.md`: step codes DEALER and DEALER-PWA; D2 / D7 / N7 dependency cells now say live; D8 rejoined to its table (a blank line had split it off); a verification note.
  - CLAUDE.md: Key UI Components item 12, the Dealer module (same item in harmon-crm's copy).
- **Live state checked for TASKS:** p11 Parts A + B applied (1,238 solar comments private); the dealer view carries `lastmodifieddate`, but 39,386 of 39,485 customer rows are still blank (full resync pending); one dealer push subscription (zz-rep-a2).

## 2026-10-27 — A SolarFax refusal keeps SolarFax's own answer, for support (`club.js` `postSolarFacts`) — DEPLOYED 2026-10-27 (`sundial-service-estimate`)

- **`SolarFacts_Last_Error__c`** on an API failure is now `<status>: <message> — <first 200 chars of JSON.stringify(SolarFax's body)>` (still 255 max; no dash part when SolarFax sent no body, e.g. unreachable = `0: SolarFax could not be reached: …`). The team email still quotes the short message. Hook / no-email failures unchanged.
- **Log line** `club: SolarFax answered {event, membershipId, status, body, request}` — the request body we sent with `user.email` masked (`a***@gmail.com`) so SolarFax support can match it. The key and token are headers and never on the error.
- **`lib/solarfacts.js`:** `SolarFactsError` carries `request`; new `maskEmail`, `maskedRequest` (copy, never mutates), `solarFactsErrorText`.
- Tests: `lib/solarfacts.test.js` +1 (format, 200 / 255 cuts, no body, masking, no credentials on the request); `sundial-service-estimate/test.js` SolarFax test asserts the exact stored error and the masked log line, and that no log line holds the key, token or full email. Docs: `docs/integrations/service-club.md`.

## 2026-10-26 — Dealers and reps get a push on every stage change of their deal (dealer module step 6 of 9, D-074 amendment 3, `feature/stage-notify`) — BUILT, NOT DEPLOYED, SQL NOT RUN

- **The hook is the cache, not a Lambda.** `sql/sundial_stage_notify.sql` (idempotent): `notify_stage_change()` (SECURITY DEFINER, pinned search_path, `private` schema-qualified) and three triggers — AFTER UPDATE OF stage on `sundial_customer_cache` and `sundial_solar_cache` WHEN the stage really changed, AFTER INSERT on `sundial_solar_cache` (a new project). Posts `{ object, sf_id, client_sf_id, old_stage, new_stage, modstamp, op }` through `pg_net` with `X-Sundial-Stage-Secret`, every failure swallowed (copied from `notify_comment_mention`). `op` was added to the requested body: without it a stage set on an OLD solar whose stage was blank would look like a new project. Config rows `stage_notify_url` / `stage_notify_secret` in `private.app_config`, documented in the file. Same file: `sundial_push_subscriptions` check now `app in ('office','tech','dealer')`.
- **No modstamp column existed** on either cache (cache-sync uses `SystemModstamp` only as its watermark; the customer cache got `lastmodifieddate` today for the dealer list, the solar cache had nothing). The file adds `lastmodifieddate` (Salesforce `LastModifiedDate`) to both — the sync fills a column by its existence — and the trigger sends `coalesce(lastmodifieddate, last_synced_at, now())`.
- **`sundial-notify` `POST /webhooks/stage-change`** (`stage.js`, routed before the JWT path): secret from Secrets Manager `sundial/stage-notify` (`secret`; env `STAGE_NOTIFY_SECRET` second), constant time, fail closed. Reads the cache row (tenant must match the post) and, for a solar, its customer row. Recipients in that tenant: the profile whose `sundial_user_id` = `sales_rep_sf_id` **only if its scope is own / dealer** (a staff rep is staff), plus every dealer-scope profile with the `dealer_sf_id`; a solar with neither uses its customer's. One `notifier.deliver`: category `stage`, kind customer / solar / solar_created, title `<customer display name> → <stage>` (`lib/customer-name.js`), body "Previously: <old>", url `/dealer/customers/{customerId}`, record type `dealercustomer`, dedupe `stage:{object}:{sf_id}:{new_stage}:{modstamp}`, push `app: 'dealer'`. Every skip (record_not_found, tenant_mismatch, no_recipients) is a 200.
- **`lib/notify.js`:** `CATEGORIES.STAGE`, `DEALER_CATEGORIES = ['stage','mention']`, `RECORD_PATHS.dealercustomer`, `deliver({ app })` → `pushPayload` carries `app` (not stored on the bell row). `POST /notify/subscriptions` keeps `app: 'dealer'` (was coerced to office). **`sundial-comment-notify`:** a dealer- / own-scope recipient's mention push carries `app: 'dealer'`.
- `scripts/wire-notify-routes.ps1`: `/webhooks/stage-change` POST + its invoke permission.
- Tests: `lambdas/sundial-notify/stage.test.js` (12: secret refusal ×3, bad body, recipients incl. staff excluded and other tenant / other dealer excluded, the parent fallback and own-values-win, replay silent + same stage later is news, solar_created, off-journey stage, tenant mismatch / missing row, a dealer's stage switch off); `sql/sundial_stage_notify.test.js` (7, PGlite with a stub `net.http_post`: idempotent, unconfigured posts nothing, exact body + header, unchanged stage / unrelated column / the sync's upsert post nothing, solar insert + update, cleared stage, `dealer` app accepted, browser roles cannot execute); `lib/notify.test.js` +1; comment-notify asserts `app`. Suite **1,772 / 1,772**.
- Docs: `docs/integrations/push-notifications.md` (dealer rows, setup step 6, the bulk-change off switch, security), `docs/api-endpoints.md`, `docs/portal-feature-inventory.md` §10 D7 updated + D8, DECISIONS D-074 amendment 3, CLAUDE.md.

## 2026-10-26 — The dealer list shows the rep's name and when the customer was last updated (dealer module steps 0 + 3 follow-up) — BUILT, NOT DEPLOYED, SQL NOT RUN

- **Rep name.** `Sales_Rep_Name__c` had **no row** in `docs/Sundial_Customer__c_Field_Design.xlsx`, so the OVERRIDES entry alone was skipped ("not in the workbook" — the script never invents rows). Added one row with ExcelJS at the end of the `(not shown)` section ("Sales Rep Name", Formula (Text), role cells `hidden`), checked that all 340 existing rows are unchanged. `(not shown)` because harmon-crm's `generate-customer-config.mjs` skips that section — the office record page does not get a second "Sales Rep" field — while the manifest generator reads every row.
- **`scripts/apply-dealer-visibility.mjs` OVERRIDES:** `Sales_Rep_Name__c` → `read` for Sales Dealer and Sales Rep (Tim: the owner needs it to tell reps apart; a rep's row filter means the only name they read is their own). `--apply`: exactly those 2 cells. `generate-field-configs.mjs --apply`: the only manifest change is `Sales_Rep_Name__c` in `read` (not `edit`) and **`sales_rep_name` in `listColumns` for both roles** (customer version `e2162852…`; solar / roofing unchanged). `sales_rep_name` is already a cache column and in the view, so list rows carry it once the Lambdas are redeployed. Customer workbook copied to harmon-crm `docs/` (drift warning cleared; the Solar workbook had no cell change and was left as it was).
- **Last updated.** The cache had **no Salesforce modification column** — only `created_date` and `last_synced_at` (Sundial's own copy time; a resync moves it for every row), checked on the live schema. New `sql/2026-10-26_customer_last_modified.sql` adds `sundial_customer_cache.lastmodifieddate` (Salesforce `LastModifiedDate`, not `SystemModstamp`, which also moves on system-only writes). No sync code change: cache-sync, sf-query's refresh and the write-through select a field when its column exists (`sfFieldToColumn`). After the SQL: re-run `sql/sundial_dealer_customer_view.sql`, then one full customer resync.
- **`sundial-dealer`:** list rows return **`updatedAt`** from `lastmodifieddate` (`UPDATED_AT_COLUMN`) for every role regardless of the manifest, and never the raw column; `null` (with a warning in the log) until the column is in the view.
- Tests: `lambdas/sundial-dealer/test.js` +3 (manifest: read-not-edit and list column for both roles; rep + dealer rows carry `sales_rep_name` and `updatedAt` = the Salesforce time, not `last_synced_at`; tenant scope too, null when the cache has none). Suite 1,752 / 1,752. Docs: `docs/api-endpoints.md` (`sales_rep_name`, `updatedAt`).

## 2026-10-23 — The dealer list filters on Hold / Cancelled too (dealer module step 4 follow-up) — BUILT, NOT DEPLOYED

- **`lib/dealer-journey.js`:** `FLOOR_FILTERS` (the off-path values anchored to CURRENT: Hold, Not Interested, DNQ, Wants for Free, Closed Lost, Cancelled, Cancelled - Awaiting Sales to Resell, each with a slug key) and `listFilterValues(key)`: a step's `stageFilterValues`, else that one floor value, else null. `stageFilterValues` is unchanged (`"hold"` is still null there).
- **`sundial-dealer`:** `GET /dealer/customers?stage=` goes through `listFilterValues`, so `stage=hold` lists the held deals (same or-group shape). The portal's `/dealer` stage chips (harmon-crm `feature/dealer-shell`) send these keys; until this is deployed they get `400 INVALID_STAGE`.
- Tests: `lib/dealer-journey.test.js` +1 (FLOOR_FILTERS = every CURRENT value, keys unique and never a step's, `listFilterValues` takes both kinds, an anchored value is not its own filter), `lambdas/sundial-dealer/test.js` +1 (`stage=hold` → `stageOrExpr(["Hold"])`; the 400 case now uses an unknown key). Docs: `docs/api-endpoints.md` (`stage`), `docs/portal-feature-inventory.md` §10 D1–D3.

## 2026-10-23 — The `/dealer` shell's backend: `sundial-dealer` (dealer module step 3 of 9, `feature/dealer-lambda`) — BUILT, NOT DEPLOYED, SQL NOT RUN

- **`lambdas/sundial-dealer`** — `GET /dealer/customers` (q, stage = journey key, limit 50 / max 200, offset, sort) and `GET /dealer/customers/{id}` (`{ customer, solar, solarCount, access: { customer: { visible, editable }, solar: { visible } | null, manifestVersion }, picklists: { customer: Stage__c + Status__c, solar: Stage__c }, journey }`). Action **`dealer.read`** (tenant, dealer, own), always on — not behind `ACCESS_MODEL_MODE`. Rows: `rowFilter("customer")` first; the solar is found by `Sundial_Customer__c` + tenant (never its own dealer / rep) and its full read is bound to that customer id. Service-only customers excluded like the Sales page. Detail = one SOQL with the row filter (404 otherwise), no separate `assertRecordVisible` round trip. List rows carry the full journey (`stage, source, index, offPath`), not only `stage` + `source`, so a card can show a Cancelled / Hold flag.
- **`sql/sundial_dealer_customer_view.sql`** (new, service-role only, `security_invoker`): the customer cache plus its LEADING solar (most recently created — the cache's `created_date` rule) and the solar count. Why a view, not the prompt's "one query on sundial_solar_cache": a journey-stage filter needs the solar's stage inside the customer query, or the page and the count are wrong; the off-path sets are too large to pass ids (2,915 Archive / 1,185 Cancelled solars, 4,695 New customers). Measured read-only on the live cache: ~200 ms for Harmon's whole tenant, ~290 ms with a stage filter; a per-customer LATERAL was 12.4 s. Journey columns come first so a re-run after a new customer cache column appends it. PGlite tests 6.
- **`lib/dealer-journey.js`** — `JOURNEY` (9 customer + 19 solar steps, keys are slugs), `OFF_PATH` (the plan's list), `journeyFor`, `stageFilterValues`. Solar leads whenever a solar exists (a blank-stage solar too — the Sold group is then never read). "current" anchors, unknown values and blanks are drawn at the deal's **floor** (Audit with a solar, New without) with `stage: null`, because no stage history exists to say more; no stage filter matches them. Unknown values logged once per cold start. Tests 12.
- **Shared code moved to `lib/`** (no copy-paste): `lib/cache-read.js` (search, `SEARCH_FIELDS`, `applyEnforceToQuery`, `fetchCacheRange`, the list-row payload rules, `getCacheColumns`), `lib/sf-describe.js` (describe with TTL, `decodeValidForIndices`, `buildPicklistEntry`), `lib/full-read.js` (`readFullRecord` — `?full=true`'s narrowed SELECT + `projectRecord` + the visible / editable block; sf-query's `handleSingleReadFull` now calls it), `lib/caller-filters.js` (moved; the old path re-exports). sf-query behaviour unchanged: its 338 tests pass untouched.
- `lib/access.js` `dealer.read`; access-model §3.6; `docs/api-endpoints.md`; `scripts/wire-dealer-routes.ps1`; `scripts/verify-access-matrix.mjs` gains three dealer surfaces and, per sales user, the same-set-as-`/sf/customer`, solar-twin, other-dealer-404 and solar-visible-⊆-manifest checks (not run — the routes are not live). Lambda tests 23. Full suite **1,747 / 1,747**.

## 2026-10-23 — `GET /sf/users` returns `staff: boolean` (dealer module follow-up to steps 1/2) — BUILT, NOT DEPLOYED

- `sundial-sf-query` `handleUsersRead` SELECTs `Access_Level__c` and each row gains `staff` (`toUserRow`; `STAFF_ACCESS_LEVELS` = `TENANT_ACCESS_LEVELS` + `Technician`). The level name is never returned — reps call this route. `userFilter` row filter unchanged. Portal `isStaffAuthor` falls back when `staff` is absent, so either deploy order works. Test `lambdas/sundial-sf-query/users.test.js` (added to `npm test`); `docs/api-endpoints.md` gains a `GET /sf/users` section. Suite 1,706 / 1,706.

## 2026-10-23 — Per-comment privacy; dealers / reps read their Customer + Solar public comments (D-086, dealer module step 1 of 9, `feature/comment-privacy`) — BUILT, NOT DEPLOYED, SQL NOT RUN

- **`sql/sundial_access_p11_comment_privacy.sql`** (idempotent, one transaction): `comments.is_private boolean not null default false`; `context` may be `dealer` (the inline check is found and replaced by a named `comments_context_check`); **`record_visible_for` v4** — own / dealer see a solar record when **its customer** passes the customer rule (A11's `false` reversed; tenant / tech / customer verbatim from p10); **`comment_readable_for(profile, object, id, is_private)`** = visible AND (public OR tenant / tech), NULL privacy = private; `comments_select_visible` / `comments_insert_visible` rebuilt **`to authenticated`** (anon keeps "0 rows, no error" without executing the argument-taking helper); a rep / dealer may only insert `is_private = false`; `mentions_insert_scoped` and a new 4-arg `mentionable_users(…, p_is_private)` (3-arg = public) call it; **`set_comment_private(comment, private)`** — definer, `authenticated` only, true only for a tenant / tech caller on a comment in their tenant on a record they can see whose author is tenant / tech; still no UPDATE policy; `replica identity full`. Every new function revoked from PUBLIC **and anon**. Optional Part B (commented out) makes existing solar comments + system lines private. V1–V11 (V8–V10 Tim only). No new index — `idx_comments_tenant_record` already narrows to one thread.
- **`sql/sundial_access_p1b_comment_rls.sql`:** the no-UPDATE-policy note and V13 now name `set_comment_private` as `is_private`'s one write path (V13: seven verdicts).
- **`sundial-comment-notify`:** reads `is_private` (retried without it before the SQL runs) and the recipient's `access_scope`. A private comment to a dealer / own / none recipient → `private_comment` skip: no email, no bell, no push, not stamped; no profile scope → `comment_readable_for` RPC, a no or an error is a skip (fail closed). Dealer / own recipients link to `/dealer/customers/{customerId}` (a solar's customer from `sundial_solar_cache.sundial_customer_sf_id`; unknown → `/dealer/customers`), email and bell alike; `CONTEXT_PATHS.customer.dealer`. Tests 59 (was 47).
- **`lib/intake-comment.js`:** system lines insert `is_private: true`; an error naming `kind` or `is_private` drops that column and retries, in whichever order the database names them. Tests 10 (was 7).
- **`scripts/verify-comment-scope.mjs`** rewritten for D-086 (rep reads public solar via the customer; private customer comment 0 rows; rep private insert 42501; staff toggle on / off with the rep's read following; rep toggle false; staff cannot hide a rep's own comment; private mention 42501, public mention allowed; the picker agrees). **`scripts/verify-comment-rls.mjs`:** solar reads via the customer for rep-a1 and mgr-a, a §4b privacy block, a Realtime UPDATE check (private → public reaches the rep carrying `is_private=false`), and **zz-tech treated as `tech` scope** — it had still been asserted as `none`, stale since p10.
- Docs: DECISIONS D-086 (the request said D-085, already Dealer terms), access-model §5.3 / §5.4, CLAUDE.md, portal-feature-inventory N6 / N7 / S61 / baseline. Full suite **1,701 / 1,701**.
- **Open decision before running the SQL:** every existing solar comment defaults to public, so reps / dealers would read the staff comments already on their solar projects (V5 counts them). Part B keeps A11's promise for those.

## 2026-10-23 — Cache full resync after the v9 `Sales_Rep_Name__c` formula change

- A formula redefinition changes values without touching `SystemModstamp`, so the incremental cache sync never refreshed `sales_rep_name`. Ran the existing full-resync mode (`sundial-cache-sync` `{"objects":["customer","solar"],"mode":"full"}`, no code change): customer 39,463 / solar 4,587 rows upserted across tenants in ~90 s, status ok.
- Harmon, blank `sales_rep_name`: customer **25,151 → 25,115**, solar **1,218 → 1,197** — now equal to Salesforce's own `Sales_Rep_Name__c = null` counts. Every remaining blank has no `Sales_Rep__c` and no legacy name to fall back on.
- `docs/caching-architecture.md`: full resync is also the step after a formula definition changes.

## 2026-10-23 — Field-design workbooks: Sales Rep first, the dealer shown, legacy fields last — DONE, NOT DEPLOYED

- **`Sundial_Customer__c_Field_Design.xlsx`, Lead & Source:** `Sales_Rep__c` relabelled "Sales Rep (Required)" (a label, not a rule) and moved above `Sales_Company__c`; new row `Dealer_Display_Name__c` "Dealer (based on Sales Rep)", Formula (Text), help "Set automatically from the Sales Rep's dealer.", Sales Rep / Sales Dealer = read; `Dealer_Name__c` → "Legacy Dealer Name (Do Not Use)", bottom of the section. The second `Sales_Rep__c` (Integration & System) untouched.
- **`Sundial_Solar_Fields_by_Section.xlsx`, Sale/Contract Details:** `Sales_Rep__c` → "Sales Rep"; `Dealer_Display_Name__c` after it (read / read); `Sales_Representative__c`, `Sales_Company_Harmon_Solar_or_Third__c`, `Third_Party_Sales_Representative__c` → "Legacy Sales Representative" / "Legacy Sales Company" / "Legacy Third-Party Sales Rep", moved to the bottom in that order, role cells unchanged.
- Edited with ExcelJS (the tool `apply-dealer-visibility.mjs` writes with); the edit checked that every row outside the section is identical, shifted by one. Harmon's dealer-portal sheet not touched.
- `apply-dealer-visibility.mjs` dry run: **0 cell changes** (customer 340 rows, solar 480). `generate-field-configs.mjs --apply`: the only manifest change is `Dealer_Display_Name__c` in `read` (and `dealer_display_name` in `listColumns`) for both roles on both objects; new versions customer `f97d4629…`, solar `385f7206…`. The cache tables have no `dealer_display_name` column — fine: record pages read `?full=true` from Salesforce, and list projection skips columns the cache lacks.
- Copied both workbooks to harmon-crm `docs/` (generator drift warnings cleared). Suite 1,688 / 1,688.

## 2026-10-23 — Commission-PO updates: never overwrite a hand edit, frozen M1 moves M2, Open POs held to be edited (D-057 am. 2, `feature/dealer-terms`) — BUILT, NOT DEPLOYED, hold gate CLOSED

- **Investigation first (read-only):** 27 Failed projects carried "PO … was updated but no longer matches". Every one was an Open, Hold = false PO; the one update ever proven (runbook Step 7) was On Hold. Harmon had corrected all 27 by hand in Acumatica; 28 of 29 Open POs already held the ruled amount (SOL-10134 one cent over). Probe: `scripts/probe-commission-po-update.mjs` (`--all-failed` grades each PO against the ruling).
- **Tim's rulings:** M2 = commission − M1's LIVE amount when M1 is frozen (am. 1); the engine never overwrites a PO amount that differs from what Sundial last wrote (am. 2).
- **`sundial-acumatica-commission-po`:**
  - **Manual-edit guard, always on:** live ≠ `Commission_PO_M{n}_Amount__c` → `reconciled` (= ruled: adopted, status back to M1 Raised / Both Raised, error cleared) or `manually_set` (adopted, no write; status `Manually Set`, shown `Frozen` until the picklist value is deployed — `MANUALLY_SET_PICKLIST`). The marker in `Commission_PO_Error__c` is read back by the next run (`manualSetMarkers`).
  - **Frozen** = off `Open`/`On Hold` **or** a receipt on the line (`QtyOnReceipts`, `ReceivedAmount`, Completed, Cancelled — `frozenReason`). M2 = commission − M1 live (`m2AmountAfter`); ≤ 0 → `skip_m2_covered_by_m1`. A frozen M1 that M2 absorbed no longer marks the record Frozen.
  - **`HOLD_UPDATE_GATE` (committed closed):** open, an Open PO goes Hold → amount → verify → release → verify; failures name the `step` and leave the PO On Hold; release into Pending Approval = `approvalReentered`. Hold is set as a FIELD: the Default/25.200.001 swagger has no PurchaseOrder hold / release action (Subcontract only).
  - **Logging:** every update PUT and its echo (`commission-po UPDATE` / `UPDATE-ECHO`, `$expand=Details`), ids and amounts only.
  - Reconcile mode (`reconcileOnly`): no create, no PUT, no vendor check; a vendor refusal still adopts the amounts and leaves the record Failed with that reason.
- **`sundial-acumatica-budget-push`:** the worker SELECT adds `commissionPoFieldNames()` (stored amounts, status, error — without them every PO would read hand-edited); new direct payload `{ reconcilePos: true, recordId, dryRun }` (`runCommissionPoReconcile`, dry run unless `dryRun: false`).
- **`lib/acumatica.js`:** `SUNDIAL_ACUMATICA_SECRET_NAME` override (`acumaticaSecretName()`, scripts only) and `acumaticaTenant()` — D-058 am. 1. `connected-app` is LIVE; no sandbox secret exists.
- **Scripts:** `probe-po-hold-update.mjs` (sandbox-only four-step proof; refuses the live pointer and a placeholder secret before any request — checked), `reconcile-commission-pos.mjs` (dry run default, `--apply` canary-first, `--local`).
- **Dry run, 2026-10-23, all 33 Failed (read-only):** 15 → Both Raised; 12 → amounts adopted, still Failed for `dealer_missing` (post-cutover, no `Dealer__c`); SOL-10134 Manually Set; 6 never had POs (`needs_push`). Zero Acumatica writes.
- **Tests:** commission-PO 109 (was 76), budget-push 100. Docs: runbook (built table, clearing the Failed records, Step 10), api-endpoints (outcomes + payload), DECISIONS D-057 am. 2 / D-058 am. 1, CLAUDE.md, TASKS.

## 2026-10-22 — The backend reads the dealer, one rule everywhere (D-085 amendment 1, `feature/dealer-terms`) — BUILT, NOT DEPLOYED

- **`lib/dealer-terms.js` `resolveDealerTerms`.** `Dealer__c` set → `source "dealer"` (`Is_Internal__c`, `Acumatica_Vendor_ID__c`, `Name`). Else the cutover date (the Customer's `CreatedDate` when linked, else the record's own; GMT date, like the formula's `DATEVALUE`) before 2026-09-04 → `source "legacy"` (the picklist, unchanged). Else `DEALER_MISSING`. A dealer id with no readable row, or no readable date, is `DEALER_TERMS_UNAVAILABLE` — never silently "legacy". `dealerTermsFieldNames(object)` is the one SELECT list.
- **`sundial-budget`:** routes Internal / External through the rule. `DEALER_MISSING` is a 422 whose message names the record and says to set the Sales Rep; `SALES_COMPANY_MISSING` is legacy-only. `budgetCalc.js` (CommonJS) `require`s the ESM helper — Node 24 and esbuild both handle it (bundle checked).
- **`sundial-acumatica-commission-po`:** `resolveCommissionVendor` — the dealer's vendor id, refusing `vendor_missing` / `vendor_internal` / `dealer_missing`; the D4 CSV only for the legacy source. Before any CREATE, `lib/acumatica-vendor-check.js` GETs the Vendor: missing or Inactive → `vendor_not_in_acumatica` (names the id), no answer → `vendor_lookup_failed`. Update-only runs skip the check (the re-read already verifies the vendor). `PO_NUMBER_FIELDS` untouched; a test pins one M1 ever.
- **SALESPERSO** = the rule's `salesCompanyName`. The attribute is free text in Acumatica (hand-proof step 8, D24), so a dealer Name needs no value list; no legacy fallback was needed. Omitted (not `""`) for a post-cutover deal with no dealer.
- **`sundial-acumatica-budget-push`:** `downstreamFieldNames()` adds the PO engine's dealer fields (deduped); both stages get the same row.
- **`sundial-sf-update`:** a tenant-scope `POST /sf/solar` with `Sundial_Customer__c` and no or a blank `Sales_Rep__c` takes the Customer's `Dealer__c` (tenant-scoped read, `DEALER_FROM_CUSTOMER` log, wins over a body value; a Customer with no dealer changes nothing). The blank-rep case mattered: the Create Project map sends a blank rep for a rep-less customer, which the old path turned into a null dealer.
- **`sundial-aurora-inbound`:** the auto-created customer gets `Dealer__c` from the Aurora **partner** name — exact Name (compared in code; SOQL `=` ignores case), then `dealer-aliases.csv`; duplicates or no match → null + warning + a notes line. `Lead_Source__c` = the dealer's Name (else the partner name), written when the picklist has it or is unrestricted, else match-or-skip. The aliases reach the Lambda through a generated `lib/dealer-aliases.js` (`scripts/generate-dealer-aliases.mjs`, staleness test) — the CSV stays the source.
- **Scripts:** `verify-dealer-vendor-coverage.mjs` rewritten for dealers (run: Heavenly Power, Property Upgrades, Suzuki Solar OK in Acumatica; Invictus, Sunlink and the 2 ZZ dealers have no vendor id). `list-failed-commission-pos.mjs` new (run: 32 Failed — 26 an amount-update re-read mismatch unrelated to dealers, 6 unmapped).
- **Read-only probes, 2026-10-22:** 6 pre-cutover Solar records where dealer and picklist disagree on internal (none calculated); post-cutover Solar: 20 dealer = Customer's, 18 neither, 1 Solar-null-Customer-set, 13 with a rep whose user has no dealer.
- Suite **1,650 / 1,650**.

## 2026-10-22 — Dealer terms live on `Sundial_Dealer__c` (D-085, `feature/dealer-terms`) — BUILT, NOT DEPLOYED

- **Package `salesforce/v9-dealer-terms/`** (same shape as v3: `generate.mjs`, `verify.mjs`, objects, package.xml, zip via `scripts/build-zips.mjs`):
  - `Sundial_Dealer__c`: `Redline_PPW__c`, `Redline_LightReach_PPW__c` (Currency 14,4), `Acumatica_Vendor_ID__c` (Text 20), `Acumatica_Vendor_Name__c` (Text 80).
  - Customer + Solar: `Commission_Redline_PPW__c` replaced. A deal created on/after 2026-09-04 takes the dealer's rate; earlier deals keep the legacy picklist rates. Every other attribute is carried over from v8's files.
  - `Sales_Rep_Name__c` coalesces with the legacy text fields. The live name-join is kept as-is (`+`, its spacing).
  - New `Dealer_Display_Name__c` ("Dealer (based on Sales Rep)").
  - Permission set `Sundial_Dealer_Terms`: Read on every new field, Edit on the four dealer fields so the backfill can write them.
- **Live describe, 2026-10-22:**
  - The org's Customer redline has an `Invictus Energy` branch on `Sales_Company__c` that the repo's v8 lacks. It can never be true: that picklist holds only Harmon Solar / Third-Party Dealer, active and inactive. 55 Customers carry `Constructive Solar`, which is not in the picklist; they stay "external".
  - `Lightreach` (Customer `Financing_Partner__c`) and `LightReach` (Solar `Sales_Type_Partner__c`) are both correct API values.
  - The live `Sales_Rep_Name__c` uses `+`, not `&`. Its description cannot be read (no Tooling access), so the deploy writes a new one.
- **`verify.mjs`, 81 checks.** It uses a small formula parser rather than v3's regex transpiler, because the formulas now need dates, AND / NOT, relationship paths and a cross-object formula.
  - Parity: the LIVE formulas (captured from the describe) and the new ones are evaluated over the same grid. 120 Customer and 125 Solar pre-cutover cases match.
  - A mutation run (a legacy rate changed, the no-dealer NULL removed) fails 4 checks.
- **Compiled size:** worst estimate is Solar `Commission_Total_PPW__c` at 4,149 of 5,000, so the legacy branch is not split out. Splitting would not shrink the compiled size anyway, because Salesforce inlines referenced formulas.
- **`scripts/probe-dealer-terms-cutover.mjs`** (read-only), run 2026-10-22. On deploy, **91 Customer** redlines go number → blank (none has a rep; 68 are Harmon Solar), and **18 Solar**. 2 Customers go blank → number. There are 0 LightReach disagreements between Solar and its Customer.
- **`scripts/backfill-dealer-terms.mjs`**: dry run by default, canary first, fills only blank fields.
  - A dry run against the live dealers (new-field reads stubbed out) gives all 59 dealers rates and 37 of them vendors.
  - 8 CSV rows reach no dealer.
  - Harmon Solar (internal) and Derek Anderson (inactive vendor) are deliberately left blank.
- **Not deployed.** Nothing changed in any Lambda. Three of them still read the Solar picklist (TASKS.md).

## 2026-10-22 — Dealer module step 0: field visibility from Harmon's dealer-portal sheet (`feature/dealer-visibility`)

- **`scripts/apply-dealer-visibility.mjs`** applies `docs/Dealer Portal Field Visibility from Harmon.xlsx` (Ralph's sheet; the file name has spaces; it lives only in sundial-core) to the `Sales Rep` / `Sales Dealer` columns of `docs/Sundial_Customer__c_Field_Design.xlsx` and `docs/Sundial_Solar_Fields_by_Section.xlsx`. Rules, in `docs/access-model.md` §4.1a:
  - A listed field is authoritative: Y → `read` (an existing `edit` stays `edit`, `edit` is never added), blank → `hidden`.
  - **An unlisted field is unchanged.**
  - A conflicting duplicate → the stricter answer, reported. An unknown name → reported, skipped.
  - Rule 7: the Solar adder mirror takes the dealer's Customer answer.
  - `OVERRIDES` run last: the commission fields are `read` for Sales Dealer and hidden for Sales Rep, both objects.
  - The default is a dry run; `--apply` writes.
- **Revised the same day (Tim).** The first version hid every unlisted field, which took `Stage__c` (a rep's stage picklist → 404; `shadow.test.js` failed), `Status__c`, the Solar name / address snapshot and `Customer_Name_at_Creation__c`. "Unlisted = unchanged" restores them all.
  - `Sold_Date__c` only looked hidden: the hidden copy was **Solar** row 81. Harmon lists `Sold_Date__c` under Contract & Financing, which is a Customer section, so the Solar copy was "not on the sheet". It is now `read` on both objects.
  - Re-applied from the pre-step-0 workbooks, not from the first run's output.
- **Rule 7, derived from the mirror rather than typed.** The selection is harmon-crm `customer-solar-mirror.ts`'s, read from the Solar workbook (Adders, Commissions, Budget `ADDER_OUTPUT` fields, plus Budget Inputs).
  - It is filtered to the names Harmon marked Dealer-Y on Customer: 73 fields, including `Total_Adder_Price__c` and `Battery_Unit_Price__c`, which Tim named.
  - The mirror's other **70 fields are internal cost / margin** (`Adder_*_Cost__c`, the Budget roll-ups, every commission amount, the Budget Inputs cost basis). They are not opened to dealers, and the dry run lists them.
  - The rep copies the Customer rep answer: hidden for adders, `read` for `Contract_Amount__c`. A fixed "rep hidden" would have removed the rep's Solar contract amount.
  - `Tesla_Expansion_Pack_Qty__c` does not exist on Solar. `System_Size_Watts__c` is not in the mirror. Both are left as the workbook says.
- **Customer base workbook.** The harmon-crm copy had 3 rows this repo lacked (`Is_Company__c`, `Company_Name__c`, `Warranty_Notes__c`, D-081, harmon-crm `9a730d7`) and no other difference. It is the base, so copying back loses nothing. Its `Company_Name__c` row was already `edit` / `edit`, so **both sales roles can now edit `Company_Name__c`**. That is the only edit-set change, and it comes from that row, not from Harmon's sheet.
- **Applied:** 79 Customer + 225 Solar role cells changed versus the pre-step-0 workbooks; no other cell changed (checked cell by cell); a second `--apply` dry run changes 0. Manifests regenerated. Both workbooks copied to harmon-crm `docs/`; no drift. The Harmon sheet was not copied.

  | read / edit | Sales Rep | Sales Dealer |
  |---|---|---|
  | Customer | 237 / 146 → 187 / 147 | 241 / 146 → 263 / 147 |
  | Solar | 121 / 0 → 139 / 0 | 124 / 0 → 214 / 0 |
- **Tests:** 1,608 / 1,608. `shadow.test.js` "the picklist MODULE gate closes" passes again, with the test unchanged. `verify-field-manifest-live.mjs` was not run: it checks the deployed Lambdas against the local manifest, so it only means something after the redeploy.
- **Not deployed.** No change to `lib/access.js`, RLS or Lambda code. Redeploys: see TASKS.md.

## 2026-10-22 — October 22 batch: report dates → Ready to Bill, job status on the day, follow-up flag, the server's lines in the customer feed, estimate PDF + line reorder, photo thumbnails (`feature/oct22-batch`)

Describe first (read-only, 2026-10-21): the three job Date fields exist and are updateable (`Report_Uploaded_to_Partner_Portal__c`, `Report_Sent_to_Customer__c`, `Notes_Reported__c`); `Ready to Bill` is in the job's status picklist; `Follow_Up_Needed__c` / `Next_Follow_Up_Date__c` / `Sort_Order__c` exist.

- **A5 / A6 — report dates (D-081 amendment 3).** `sql/2026-10-22_job_report_dates.sql` adds the three date columns to `sundial_service_job_cache` (`lib/cache-row.js` maps by name — nothing to register; not in the list projection). `sundial-sf-update`'s job PATCH: one of the three going from blank to a date on a job before Ready to Bill writes `Status__c = Ready to Bill` + `Status_Changed_At__c` in the same update, a `job_updated` activity row `via: "report_date"`, the response says `jobStatusChanged`. Never backwards, clearing does nothing, a PATCH that sets `Status__c` itself wins. No estimate-Lambda path writes the dates (sending the report does not stamp one — Tim's call).
- **A7 — the job's status follows the call (D-072 amendment 15, D-074 amendment 2).** The decisions moved into `lib/job-status.js` `nextJobStatus` (the board's `settleJobStatus` and the sweep call it; one table). New: the notify sweep's **day-of** move (Scheduled job + Scheduled call on today's local date, from `DAY_OF_HOUR`, default 0 → In Progress, activity `via: "day_of"`, cache staled, nobody notified, one move per job); unschedule / cancel the last open call from **In Progress** → Ready to Schedule (Awaiting Office Review if a call is Complete); a call **moved** off today on an In Progress job → back to Scheduled only when no call on the job has `Actual_Start__c`. `PATCH /service/calls/{id}` still refuses empty dates (CLAUDE.md); the generic `PATCH /sf/servicecall/{id}` now refuses `Scheduled_Start__c` / `Scheduled_End__c` / `Status__c` (`400 CALL_SCHEDULE_READ_ONLY`) — it bypassed `settleJobStatus`. The full table is `docs/service-workflows.md` §2a.
- **A8 — follow-up date → Follow-up needed** (`lib/follow-up.js`): `sundial-sf-update` customer PATCH / POST (Sales and Service) and the estimate Lambda's `POST /service/customers` (`request.nextFollowUp`). A new non-blank date writes the flag true in the same update, beating a `false` sent with it; clearing the date leaves the flag. **A Salesforce Flow?** Unknown: the integration user cannot read `FlowDefinitionView`, and `salesforce/flows/` holds no Flow that sets `Follow_Up_Needed__c` (the portal's config only calls the date "the reminder Flow's anchor"). If one exists the Lambda's write is the same value — harmless and idempotent.
- **A9 — the server's lines in the customer's feed (D-084, `lib/intake-comment.js`).** After the Salesforce write, best-effort: ONE `comments` row "Intake updated by <actor> on <Mon D, YYYY h:mm AM> (Arizona): <question> — <answer>; …" for the intake fields that write set or changed (portal labels, mirrored and pinned by a test against harmon-crm's `service-customer-config.ts`), and one "Assigned to <name> by <actor> on …" / "Unassigned by …" when `Assigned_To__c` changes. Written by `sundial-sf-update` (customer PATCH + POST) and `sundial-service-estimate` (`resolveCustomer` — every popup, new and existing customers — and `POST /service/customers`' assignee / description). `kind: 'system'` (new column; the insert retries without it until the SQL runs), no mentions — and `sundial-comment-notify`'s trigger is on `comment_mentions`, so it needs no change and no deploy.
- **A10 — `GET /service/estimates/{id}/pdf`** (`service.estimate.write`): the estimate as it stands through the send path's own `buildEstimateModel` → PDF painter, watermark DRAFT (Draft / template) or PREVIEW; nothing stored, no version, no status. **JSON `{ fileName, contentType, base64 }`, not a stream**: the REST API (`5sktfwldh1`) has no `binaryMediaTypes` (checked), so a raw PDF would arrive mangled and adding one is an API-wide change; a signed URL would need a stored file.
- **A11 — `POST /service/estimates/{id}/lines/reorder`** `{ lineIds }`: every line once (`400 REORDER_INVALID`), `Sort_Order__c` 1..n, no recompute, the estimate's SystemModstamp moved by a same-value write, activity `estimate_updated` `reordered: true`, 409 when invoiced. **Every consumer already honoured `Sort_Order__c NULLS LAST, CreatedDate`** — the office read and the invoice / report / version log all go through `loadLines`, the hosted page through sundial-service-public's own sorted query, both builders keep the order they are given; nothing to fix. The test's fake Salesforce now models that ORDER BY, and a test pins that every line query asks for it.
- **A12 — photos (measured).** `GET /service/jobs/{id}/photos` **never presigned anything** — it lists S3 and returns public URLs. On the biggest job (`a1c7y00000RwICvAAN`, 475 photos) the listing is one page, ~2.8 s from a laptop including the AWS CLI's own start-up. **What held the page hostage was the browser loading 1.45 GB of originals** (~3 MB each). `GET /sf/job/{id}` touches neither S3 nor file metadata (checked — no bug). So: **thumbnails**, `lib/photo-thumbs.js` — ≤ 400 px JPEG q80 at `SUNDIAL/_cache/photo-thumbs/{jobId}/{sha1}-400.jpg` (outside record folders), `thumbUrl` on every photo the board Lambda returns (null until made). A real 4.7 MB 4032×3024 photo → **34 KB** 366×274 in **1.5 s** — for the 475-photo job, ~1.45 GB → ~16 MB. Made at upload by both photos/confirm routes when the Lambda has ≥ 1,024 MB (it has 256 — Tim's step; below that it skips safely), and by the backfill: `POST /service/jobs/{id}/photos/thumbs` (~20 s rounds, office) or `scripts/backfill-photo-thumbs.mjs` (1,410 jobs with photos in the dry run, HCP photos included). No batch-presign route — there is nothing to presign.
- **Tests:** new `lib/job-status.test.js` (6), `lib/intake-comment.test.js` (7), `lib/follow-up.test.js` (1), `lib/photo-thumbs.test.js` (3), `lambdas/sundial-sf-update/rules.test.js` (9: each date → Ready to Bill, Paid unchanged, blank/cleared unchanged, the call side door, the follow-up three cases + create, two intake fields → one comment, unchanged → none, assignment, create-with-intake); board +2 (moved / clocked-in / same-day / unschedule-from-In-Progress / empty-dates refusal; thumbnails at upload, listing, backfill, tech 403, no inline below 1,024 MB); notify +1 (day-of once, logged, nobody rung, tomorrow / In Progress / before `DAY_OF_HOUR` untouched); estimate +3 (PDF: DRAFT / PREVIEW / nothing stored / 403 tech / 404; reorder: bad lists 400, order through read + PDF model + issued invoice, every line query sorted, 409 once invoiced; popup feed lines + follow-up flag). **Full suite: 1,608 pass, 0 fail.**
- **Deploy:** `sundial-service-board`, `sundial-notify`, `sundial-sf-update`, `sundial-service-estimate`. Wire: `wire-service-estimate-routes.ps1`, `wire-service-tech-routes.ps1`. SQL: `sql/2026-10-22_job_report_dates.sql`. See TASKS.md.

## 2026-10-21 — The payer's name on the Jobs list; "are you still at the job?" to the tech (D-074 amendment 1)

- **`bill_to_name` on the job list.** `sundial-sf-query` `LIST_PROJECTION.job` gains `bill_to_name` (cache and cold-cache paths alike — the live path maps every describe field, the projection narrows both), so the Jobs list and the dispatch board's job cards can show who pays. The job gets its first sort allowlist (`SORT_ALLOWLIST.job = ["created_date", "bill_to_name"]`): `sort=bill_to_name:asc|desc`, blanks last, `sf_id` tie-break; the cold path orders by `Bill_To_Name__c`. The column already existed in `sundial_service_job_cache` — no SQL.
- **Overrun push** (`sundial-notify` sweep, fourth kind `reminder/overrun`): an In Progress call the tech clocked into and never out, 2+ hours past its `Scheduled_End__c` (within 12 h) → one push to the tech ("SVC-01234 was scheduled to end 2 hours ago" / "Are you still at Ann Lee, 1 Main St, Phoenix? Tap to clock out or keep going." → `/tech/calls/{id}`), key `overrun:{call}`; the office is not told; the call is not changed. **One addition to the brief:** besides a blank `Actual_End__c` the call must have an OPEN interval in `Clock_Intervals__c` — a tech who left for the next job has the old call's clock closed but its end left blank (paused, `tech.js`), and would otherwise be asked whether they are still there. Constants `OVERRUN_AFTER_MIN = 120`, `OVERRUN_LOOKBACK_HOURS = 12`; the summary / log line carry `overrun`.
- Tests: sf-query +1 (job sort by `bill_to_name`, the "no allowlist" test moved to estimate) and the list-projection coverage row; notify +2 (2h05m → one push with the title / body / url / key, next sweep zero, clocked out none, never clocked in none (the office's late alert instead), 13 h none, paused none, 1h50m none; the 3-hour title; `stillOnClock`).
- **Deploy:** `sundial-sf-query`, `sundial-notify`. No wire script — the `sundial-notify-sweep` rule already runs it.

## 2026-10-19 — Hotfix: issuing an invoice never charges the card on file (D-072 amendment 14, Harmon)

**What Harmon saw.** Issuing an invoice charged the customer's card on file. The cause was a feature, not a bug in the charge: `POST /service/jobs/{id}/invoice` honoured `chargeCard: true` (amendment 11) and the portal's Issue row ticked "Charge the card on file now" **by default** whenever a card was on file — so the charge happened unless someone unticked it.

**Fix.** `invoice.js` `issueInvoice` no longer charges, whatever the body says: the flag yields `charge: { ok: false, code: "NOT_AT_ISSUE" }` + a warning, the invoice issues, no PaymentIntent, no Payment row (`chargeInvoice` is no longer handed to the invoice handlers). The portal's tick, its state and the `chargeCard` field are gone (`JobInvoiceCard.tsx`, `service-api.ts`). Money moves only through Charge card, a recorded payment, or the customer paying. Tests: estimate 73 (the deposit test now proves an issue with the old flag creates no PaymentIntent and the Charge card route still charges the 150 balance; the level test's FORBIDDEN case became NOT_AT_ISSUE), portal `JobInvoiceCard.test.tsx` 5.

**Deploy (Tim):** `.\deploy.ps1 sundial-service-estimate`; harmon-crm `main` (Vercel). The server fix alone stops the charges even before the portal deploys (an old portal's tick is ignored with a warning).

## 2026-10-16 — Hotfix: a line's description is never cut (Harmon — EST-02769's scope line ended mid-sentence on the invoice)

**Why.** `Sundial_Service_Line__c.Description__c` was Text(255) and every line builder in the estimate Lambda (`pricebook.js` `lineFromItem` / `adHocLine` / `linePatchFields`) sliced the text to 255 to fit — silently. A 300-character scope line lost its last sentence on the estimate, the invoice and the PDF; nothing in the portal or the painters was at fault (both wrap).

**Fix.** The field is a **Long Text Area (32768)** (Tim, Setup — the `.object` in `salesforce/service-objects/` says so too, so a redeploy cannot shrink it back). The Lambda reads the field's live length from the describe (`lineDescriptionMax()`, cached with the other describes; `LINE_DESCRIPTION_FALLBACK_MAX = 255` only when the describe cannot be read) and the builders take `descriptionMax`: a catalog description is copied whole, and typed text over the limit is **refused** (`400 LINE_INVALID` "description is N characters; this field holds M — shorten it or split the line"), never trimmed. The PDF painter's line table (`lib/document-pdf.js` `drawLineTable`) now flows a long description across a page break — the amounts on the row's first line, the band redrawn on the new page — instead of needing the whole row to fit. **Backend only — nothing in harmon-crm changed.** Tests: estimate 73 (+1 unit on the three builders; the lifecycle test stores a 370-character scope whole and, on a Text(255) org, is refused with the count), `lib/estimate-pdf.test.js` 6 (+1: a 2,600-character line printed in full across pages).

**Deploy (Tim):** change the field type in Setup FIRST (Object Manager → Sundial Service Line → Description → Change Field Type → Text Area (Long), 32,768), then `.\deploy.ps1 sundial-service-estimate`. Lines saved before the change are cut for good (the text was never stored) — EST-02769's needs re-typing.

## 2026-10-16 (night) — The estimate's markup is hidden like cost (D-072 amendment 13, item 4)

- Harmon: the markup is a margin number. For anyone without `service.costing.read` every response `sundial-service-estimate` sends a signed-in user drops `Markup_Type__c`, `Markup_Value__c`, `Markup_Amount__c` and `totals.markupAmount` (any spelling, any depth — `stripMarkup` in `lib/cost-gate.js`, applied once in the handler as `withoutMarkup`): the estimate read, add-line / patch / recalculate / club / labor responses. Totals, subtotal and line prices are unchanged — the markup is still applied.
- Writes: `markupType` / `markupValue` from anyone without `service.costing.write` on estimate PATCH and on New Estimate / New Job's `estimate` block — blank is ignored (a blank-only PATCH answers `200 { unchanged: true }`), a value (0 included) is `403 COSTING_FORBIDDEN`.
- Tests: estimate Lambda +1 (Manager read has no markup key anywhere, Admin does, same totals; Manager PATCH `markupValue: 10` → 403, `""` → 200 unchanged; a Manager's New Estimate with markup → 403), `cost-gate` +1.
- **Not covered:** `sundial-sf-query` still serves the estimate cache's `markup_type` / `markup_value` / `markup_amount` columns (the estimate templates list reads full rows); `sundial-sf-update`'s generic estimate PATCH could still set `Markup_*__c`. Both are a one-line addition to `lib/cost-gate.js` if wanted.
- **Deploy:** `sundial-service-estimate`.

## 2026-10-16 (evening) — October batch: estimate Bill To, the send box, Managers bill / cost hidden, remote diagnosis on the board, Lead Source — MERGED to `master` (`df6a14f`) and DEPLOYED

- **A1 Bill To on estimates (D-081 amendment 2).** Describe checked first: the three fields exist on `Sundial_Estimate__c`, picklist = the job's. Estimate create / PATCH go through `resolveBillTo` (same 400s, name derived, `billToName` rejected). Create Job inherits the estimate's Bill To unless the request names one; quick-create gives the estimate the job's; then independent — the invoice still snapshots the job's. `billToBlocks()` in `lib/estimate-document.js` now draws the payer block for the invoice AND the estimate (PDF, preview, hosted page — the payer read live). `GET /service/estimates/{id}` → `billTo`, `sendDefaults`. `sql/2026-10-16_estimate_bill_to.sql`; estimate list projection + payer-name search in `sundial-sf-query`.
- **A2 Send box (D-072 amendment 12).** `lib/send-to.js`: box → payer → customer → snapshot, per address; `400 RECIPIENT_REQUIRED` / `RECIPIENT_INVALID` before anything is recorded. Estimate SMS is real (`d.sms.sendText`, the job's thread); the "SMS is not live" stub, its comments and the test pinning it are gone. Invoice send: same body and resolution, SMS too, the partner-email message gone. `sendDefaults` on the estimate, invoice and job-invoice reads.
- **A3 Manager bills, cost stays Admin / Executive (D-072 amendment 13).** `service.card.charge` admits Manager. `lib/cost-gate.js`: cost columns removed from `sundial-sf-query` reads (pricebookitem / serviceline, every path, fail-safe) and the estimate read; a BLANK cost key from a non-costing user is dropped (stored cost untouched), a value is `403 COSTING_FORBIDDEN` — estimate Lambda price-book routes and `sundial-sf-update`'s generic route. No "Office" access level exists — the denial is tested with a level-less tenant user, a Technician and a Sales Rep.
- **A4** `GET /service/board`: `remoteDiagnosis` (the job's `Initial_Remote_Diagnosis__c`) on every call; `jobId` was already there. The tech app's SELECT no longer repeats the field (Salesforce refuses a duplicate).
- **A5** `customer.new.leadSource` → `Lead_Source__c` (case-insensitive, org spelling), `400 LEAD_SOURCE_INVALID`; values from the existing `GET /sf/meta/customer/picklists`.
- **Tests:** full suite 1,569 (from 1,552): `lib/cost-gate.test.js`, `lib/send-to.test.js`, two estimate-document snapshots (homeowner pays / company with contact), estimate Lambda +4 (cost incl. Manager `laborCost: ""` → 200 unchanged and `12` → 403, Bill To, invoice send, Lead Source), the send test rewritten for real SMS, the Stripe test (Manager charges, a level-less user is refused), sf-query +2, sf-update +1, board +1, access.
- **Deploy:** `sundial-service-estimate`, `sundial-service-public`, `sundial-service-board`, `sundial-auth-proxy`, `sundial-sf-query`, `sundial-sf-update`.

## 2026-10-16 — Intake notes that would not save: the Acumatica project description gets its own field (Harmon — Geovanna, Blake Stoddard / Erin McNamara)

**What Harmon saw.** "Tell us more about your issue" typed on an existing customer (the popup, then Edit on the customer page) came back as `Blake Stoddard - Arizona Public Service Company Other Lease` / `Erin McNamara - Salt River Project Mosaic Loan` — `Name - Utility Partner Type`, nobody's typing. Every Sundial path writes `Description__c` outright and the page re-reads live, so the value was being replaced INSIDE Salesforce: Tim's record-triggered Flow composes the Acumatica project description into `Description__c` on every save of a sold solar customer (fresh service-only customers have no utility / financing, which is why intake notes stuck on those). `scripts/probe-customer-description.mjs` (read-only; `--test-write` on the ZZ test record only) shows the field, who last wrote it, the composed-pattern check and the field history.

**Fix (the right way, Tim's call).** New field `Sundial_Customer__c.Acumatica_Project_Description__c` (Setup); the Flow now writes THAT. `sundial-acumatica-push` reads it for the project's `Description` (`CUSTOMER_FIELDS`), never `Description__c`; blank → omitted + `warnings: [{ code: "project_description_missing" }]` (the Flow fills it on the next save, and "Sync to Acumatica" follows a save of the project id). `Description__c` is the Service intake's text and nothing else — CLAUDE.md, `docs/salesforce-schema.md`, `docs/api-endpoints.md`. Tests: acumatica-push 39 (+1: the intake notes never reach Acumatica; blank field → no Description + the warning). Geovanna's two sets of notes were overwritten — they are in the records' comments and need re-entering once this is deployed.

**Deploy (Tim):** grant the integration user's permission set read on `Acumatica_Project_Description__c`; `.\deploy.ps1 sundial-acumatica-push`.

## 2026-10-16 (later) — Shown estimates keep their stored totals; the ticked-material pass (`--taxed-lines`)

Evidence from the live site: EST-02686 (Draft) 6,466.14 → 6,990.29 and EST-02629 (Approved) 2,030.00 → 2,066.40, because their ticked material lines now tax as RETAIL. Before D-083 a ticked line was taxed only when the estimate also had a typed rate.

- **Sent / Viewed / Approved / Invoiced estimates show their STORED totals** (`STORED_TOTAL_STATUSES`, `showsStoredTotals`, `withStoredTotals` in `totals.js`). This covers the office read, the preview, the PDF on (re)send, the job costing, and the hosted page / pay link, together with the stored printed rate. Draft, Declined, Expired and a template compute live.
  - `recomputeAndStore(est, tenantId, { live })`: **only an edit passes `live: true`**. That means a line add / edit / delete, a template apply, an estimate PATCH, a zone change, labor billing, the club discount, and every create. Send, approve, Create Job and Recalculate keep a shown estimate's money (the approve stamps the shown total). The invoice issue still computes live.
- **`scripts/backfill-line-tax-categories.mjs --taxed-lines`**: on non-invoiced estimates, a ticked blank material line → SOLAR when the estimate stored no tax, and is left RETAIL and listed when it stored some (`planTaxedLineBackfill`, +1 test).
  - **Dry run (harmon):** 20 lines → SOLAR (Declined 7, Sent 6, Approved 6, Draft 1; EST-02686 and EST-02629 among them).
  - **Listed:** EST-02611 (Approved, 109.45 stored = Tempe 8.1% recomputed), plus 4 on archived jobs, listed only: EST-02294 / 02426 / 02442 / 02473. Their job has no zone, and the HCP import carried their tax as a Labor line, so the stored Total includes it.
- **Tests:** the status gate (unit + estimate endpoint + public page). Full suite 1,551.
- **Deploy** `sundial-service-estimate` and `sundial-service-public`; after `--apply`, a full cache-sync of `serviceline`.

## 2026-10-16 — URGENT: restore the pre-D-083 tax on existing lines; invoiced estimates read their snapshot

D-083 made a blank `Tax_Category__c` on a Material line mean RETAIL, so materials Harmon had left untaxed began to be taxed on every open estimate, and an invoiced estimate's read (and the hosted page, which is the pay link) recomputed it too.

- **The old flag survived.** `Taxable__c` was never rewritten by the recalc. Only a D-083 line PATCH that touches kind or category, an issue, or a void derives it, and since the deploy (07:34 UTC) that has touched one material line, a ZZ test line.
- **`scripts/backfill-line-tax-categories.mjs`** (dry run default, `--apply` canary first then batches of 200 through the new `sfUpdateMany`). An untaxed blank Material / Product → `SOLAR`, a taxed one stays blank (RETAIL), Labor / Fee are never written, and the same applies to every price-book item version. Every estimate status is covered. ZZ records and lines on archived jobs are never touched. The decision table is `lib/line-tax-backfill.js` (+6 tests).
  - **Dry run (harmon):** 173 lines → SOLAR (Approved 91, Sent 28, Declined 26, Invoiced 21, Viewed 4, Draft 3); 25 taxed materials and 1,043 labor / fee lines left; 12 ZZ and 4,451 archived-job lines skipped; 96 price-book items → SOLAR (95 active).
- **An Invoiced estimate shows its stored totals** (`withStoredTotals`, `totals.js`). These are the estimate Lambda's reads, the job costing, and the hosted estimate / pay page. The issue alone computes live (`live: true`). The invoice card, the invoice PDF / preview and the job-report receipt already read the invoice's frozen `Tax_Amount__c`. +1 endpoint test.
- **Deploy** `sundial-service-estimate` and `sundial-service-public`; after `--apply`, run full cache-sync for `serviceline` and `pricebookitem`.

## 2026-10-16 — D-083 follow-up: the Jobs list carries the job's tax zone; portal inventory S51

The portal's Jobs list asks `GET /sf/job?fields=list`, and `LIST_PROJECTION.job` (`sundial-sf-query`) did not name the new `tax_zone_code` / `tax_zone_label` cache columns. Without them the "Tax zone needed" flag would have shown on every row. Added both, with a `list-projection.test.js` line. **Deploy `sundial-sf-query`** for the flag to be right. `docs/portal-feature-inventory.md`: S51 (the harmon-crm tax UI), S3 no longer lists the typed tax, and S42 is retired.

## 2026-10-15 — Service sales tax from Acumatica's own tables (D-083) — `feature/tax-zones`, awaiting review

**Why.** The estimate's tax rate was a tenant-wide default or typed by hand, and a line was simply taxable or not. Arizona tax is per city, per county and per category, it changes on dates, and Harmon remits through Acumatica. Julie's exports never came, so we pulled the tables from Acumatica directly.

**Part A — the pull** (`scripts/acumatica-pull-tax.mjs`, read-only, live tenant "Harmon Electric").
- **Counts:** 143 zones (78 retail, 63 contracting, plus `20HCP` and `TEMP`), 151 taxes, 10 categories.
- **Categories:** all are "only the listed taxes". The four used for Service are LABSERV, RETAIL, SOLAR and WARRANTY (plus RESALE).
- **Rate changes:** ten rates change on 2026-11-01.
- **Drift:**
  - Six retail zones whose city tax is in no category (Sierra Vista, Tombstone, Coolidge, Dewey-Humboldt, GRIC, SRIC).
  - Apache Junction carries Pinal County *Contracting*.
  - Yuma and Willcox were missing from `lib/acumatica-tax-zones.js` (now added).

**Part B — built.** Tim's decisions, same day:
- **Copy Acumatica exactly; the refresh is the fix path.** `sql/sundial_tax_zones.sql` adds four tables, the CFO's four aliases and the cache columns. Each tax's full rate schedule is stored.
- **The rule** (`lib/tax-zones.js`): Σ rates of the taxes in both the zone and the line's category, as of the date. `totals.js` taxes per category.
- **The zone.** A job is stamped from the customer's city by the resolver. A city it can't match leaves the zone blank ("Tax zone needed"). Issue refuses with `400 TAX_ZONE_REQUIRED`. `POST /service/jobs/{id}/tax-zone` is the only write path; `sundial-sf-update` refuses the fields. `GET /service/tax-zones` is the picker.
- **The estimate.** Its rate and jurisdiction are written from the zone, and the tenant default is retired.
- **Line categories** with the kind defaults and the warranty rule. The price-book item's default is snapshotted, and `Taxable__c` follows the category.
- **The daily refresh:** `sundial-cache-sync` `{ task: "taxzones" }` on its own rule, logging a `cache_sync_runs` row and the drift report.
- **Documents** print "<Jurisdiction> (<rate>%)" even at $0.
- **The public estimate page** uses the same tax context.

**Tests.** `lib/tax-zones.test.js` 17, estimate Lambda +4 routes (60 → 64; three older tests moved from the typed rate to the zone), cache-sync +2, sf-update +1, invoice document +1, public page fixtures. Full suite **1,535 pass**. All four changed Lambdas bundle.

**Docs.** D-083, `docs/integrations/acumatica-tax.md`, `docs/api-endpoints.md`, CLAUDE.md, the multi-client checklist, TASKS (Tim's steps).

**Review round (same day, Tim).**
- **Material / Product lines default to RETAIL, always.** SOLAR comes only from the price-book item's `Tax_Category__c` or an explicit choice.
- **`Taxable__c` is read-only and derived** (RETAIL = ticked) on lines and items. `taxable` in a request is rejected; exempting is a category choice.
  - Consequence: open estimates whose material lines were unticked will gain tax at their next recalculation (an invoiced estimate never changes).
- **Issue freezes each line's effective category** (after the warranty rule) onto the line. The invoiced estimate ignores the job's Bill To, and a void restores the lines from the `invoice_issued` activity row. The test covers both directions plus void → reissue.
- **`scripts/backfill-job-tax-zones.mjs`** with its pure planner in `lib/tax-zones.js` (`planJobZones`, `cityFromAddressLine`): a dry run by default, exact matches only, canary first. Cache preview: 864 of 892 open jobs match, 28 don't.
- **Tests:** tax-zones 20, estimate 65.

## 2026-10-14 — HCP lead customers get their notes back (`scripts/hcp-restore-lead-notes.mjs`)

**Why.** Harmon (Ben): some customers "migrated without the historical notes". The import's leads phase (`leadFields`, `lib/hcp-import.js`) wrote the lead block (`HCP lead #… · status`, tags, job type, + the archive line) into `Sundial_Customer__c.Description__c` and replaced the customer's own HCP notes, which the customers phase had just written there.

**Fixed in the import.** `leadBlock()` / `leadJobTypeName()` / `customerNotesText()` are pulled out, and `leadDescription(notes, block, disposition)` gives notes ⏎⏎ block ⏎ archive line. The leads phase passes the customer's notes on a record the import created; a linked record gets none. The HCP lead object has no notes field of its own (checked against the pull), so only the customer's notes exist.

**The repair.** `lib/hcp-lead-notes.js` (pure) plans it: a customer the import created (`id-map.json` `created: true`, by `HCP_Id__c`; customers carry no migration marker in a notes field), whose `Description__c` is still exactly one of its leads' blocks (+ the archive line), with non-blank HCP notes not already in it, gets the notes prepended. Anything else is left alone: a hand edit is listed in `lead-notes-edited.csv` and never written. The script is a dry run by default (counts, a sample of 10, three CSVs). `--apply` writes `Description__c` only: canary first (abort if a watched field moved), then batches of 200, with each batch re-read just before its write.

**Dry run (2026-10-14, Harmon, 9,443 customers with `HCP_Id__c`):** **206 to restore**, 0 edited by a person, 0 too long, 348 lead customers with blank HCP notes, 8,680 not a lead block, **209 linked Sales records** whose `Description__c` the lead block also replaced. The pull can't restore those (it was Sales's text), and `Description__c` has no field history. They're listed in `lead-notes-linked.csv`, with a TASKS item. Apply count: pending, Tim runs `--apply`.

**Linked records, fixed for re-runs (same day, Tim).** On a customer the import linked to a Sales record, the leads phase now keeps Sales's text and adds the lead block below it after a blank line (`appendLeadBlock`; the import's customer read now selects `Description__c`). A block left at the end by an earlier run is swapped for the current one, never stacked. It's recognised as starting a line, naming one of this customer's leads, and running to the end with no blank line inside. Text typed after a block means the new block is appended, so nothing typed is lost. The restore script is unchanged: it never writes a linked record.

**Tests.** `lib/hcp-lead-notes.test.js` 13 (+3 for `appendLeadBlock`: kept + below, re-run swaps without stacking incl. CRLF, typed text / another customer's block / an inline mention kept). Full suite 1,510. Originally 10 (the fixed `leadFields`, exact-match rule incl. CRLF, prepend keeps block + archive line, hand edit listed, idempotent, blank notes, linked, shared household, notes only on the lead's embedded customer, too long). Docs: `docs/migration.md` "Lead customers' notes — the 2026-10-14 restore".

## 2026-10-14 — Cache sync writes nulls: a field cleared in Salesforce now clears in the portal

**Why.** Harmon removed a customer's Next Follow-Up Date and the overdue flag stayed. The cause was platform-level: every copy of `mapSfRecordToCacheRow` (`lib/cache-row.js`, `sundial-cache-sync`, `sundial-sf-query`) did `if (val === undefined || val === null) continue;`, so a value Salesforce returned as null never reached the upsert and the cache kept the old one until a full resync (and a bulk upsert cleared it only by accident, when a sibling row in the batch had a value for that column).

**Fix.** Salesforce is authoritative when it is the source: every field it returned is written, null included. The one exception is now explicit — a field absent from the record (`undefined`: not in the SELECT) leaves its column alone. The nested-relationship skip now excludes null (`typeof null === "object"`). `sundial-sf-update` needed no change: it sends the null to Salesforce and flags the row stale, so the next read refreshes it through the fixed mapper. cache-sync's copy is now exported and joins the drift test. The list response still omits null keys (payload), unchanged.

**Tests.** `lib/cache-row.test.js` 10 (+6: per copy, a cleared date syncs to null; an un-SELECTed column is left alone; the three copies map the fixture identically). Full suite 1,497 pass. Docs: `docs/caching-architecture.md` "A null from Salesforce is a value".

**Deploy (Tim):** `sundial-cache-sync`, `sundial-sf-query`, `sundial-lead-intake`; then one full resync of `customer` and `job` (TASKS.md) to clear values that went stale before today.

## 2026-10-14 — Welcome Call: "Callback Requested" and "Call Answered - Incomplete" (D-082 amendment 1)

**Why.** On `a1P7y00000BWpPFEA1` (2026-10-13) a customer who answered and asked for a callback (`call_c4c6d67630a941afdaf67ae11e1`) and one who hung up after 17 s before giving a name (`call_f0d27ed3b7b17f5701bcaad22dc`) were both logged `Verified - Exceptions` — sales read that as a verification, and the terminal status stopped the retries. Tim added both values to the restricted `Welcome_Call_Status__c` picklist; a live describe confirmed both, active.

**Built (`sundial-welcome-call`).** `callback_requested` → `Callback Requested`, the new analysis value `incomplete` → `Call Answered - Incomplete`. Safety net in `resolveCallStatus`: a connected call labelled `partial` / `failed` with zero confirmations and no mismatches is `Call Answered - Incomplete`; one confirmation or one mismatch stays Exceptions. Both are retryable (`RETRYABLE_STATUSES` in `format.js`, with No Answer): the guard dials from them, ≥ 5 attempts → `Failed - Max Attempts`. Precedence slots them between Failed - Max Attempts and No Answer, Callback above Incomplete. Describe guard (`fields.js` `hasPicklistValue`): an org without a value falls back to `Verified - Exceptions` with a WARN. Log headers: `Result: Callback Requested — customer asked for after 5 PM` (time/day lifted from `follow_up_notes` by `callbackWhen()`), `Result: Call Answered - Incomplete (connected 0:17, verification not completed)`. Both result paths (webhook, rep-form backfill) share it.

**Tests.** 12 new (mappings, safety net both ways, ceiling, eligibility, precedence, describe guard unit + end to end, Verified kept, headers); welcome-call 153, full suite 1,491 pass. Docs: runbook mapping table, precedence table, state machine, eligibility note, picklist list, retry Flow; DECISIONS D-082 amendment 1; CLAUDE.md.

**Not repaired:** `a1P7y00000BWpPFEA1` is already `Verified` (precedence held it); its two earlier `Result: Verified - Exceptions` lines predate the new statuses and are left as written.

## 2026-10-12 (evening) — Hotfix: the job report's photos are shrunk for the PDF (Harmon's "internal server error" / "timeout" on send)

**What Harmon saw.** Two sends of the photo report on job `a1c7y00000SPocwAAD` failed — once "internal server error", once a timeout. CloudWatch was not reachable from this session (no AWS credentials on the device VM); the send path says why on its own: `sendReport` read every section's photo from S3 and embedded the bytes untouched (pdf-lib's `embedJpg` stores the JPEG as-is). A tech's phone photo — and every HCP-migrated one — is 3–7 MB and 12 megapixels, so a report with a handful of them was ~50 MB read into the Lambda, a ~50 MB PDF built in memory and written back, and no attachment (over the 8 MB cap). Memory → a crash (the 500); time → API Gateway's 29-second ceiling (the timeout). The hosted page was never affected (it shows the photos by URL).

**Fix.** `lib/image-resize.js` (pure JS — the Lambda is one esbuild bundle, no native sharp; dependency `jpeg-js`): `jpegDimensions` reads the size from the header, `shrinkFactor` picks the integer factor that brings the long edge under 1,600 px, `boxDownscaleRgb` averages the pixels down, `resizeJpegForReport` decodes / shrinks / re-encodes at quality 80 (~2 s and ~150–250 KB per 12 MP photo; a small photo, a PNG or an undecodable file is returned untouched). `report.js` `reportImages()`: one photo at a time — the shrunk copy from `SUNDIAL/_cache/report-images/{jobId}/…` when it exists, else the original shrunk now and cached (outside every record's folder: not a job file, not an XFiles path), else — past `RESIZE_BUDGET_MS` (16 s from the request) or not a JPEG — the original when ≤ 3 MB, otherwise left to the hosted page (the painter's placeholder). A re-send is instant and the PDF now fits the email. Tests: `lib/image-resize.test.js` 4; estimate 59 (+1: first send shrinks + caches both photos and attaches the PDF, the second send reads the cache and never re-reads the originals, no resizer + a 4 MB original = a PDF with placeholders, still sent).

**Round 2, the same evening (hotfix41).** The fix worked but Harmon's 11-photo report lost its last five to the send's 16-second budget ("photo — see the online report"; the attachment was 2 MB, so size was never the limit — time was). **`POST /service/jobs/{id}/report/prepare`** shrinks the report's photos in rounds of ≤ 21 s and reports `{ total, ready, pending, done }`; the portal's Send (`JobReportCard`) calls it until `done`, showing "Preparing photos 6 of 14…" on the button, then sends — every photo is cached before the PDF is built, however many there are, and no single request outlives API Gateway. `reportImage()` is the shared per-photo step (cache → shrink + cache → original if small → placeholder). Tests: estimate 60 (+1: rounds with a slow shrink, the send reads only the cache), portal `JobReportCard.test.tsx` 5 (+1: three rounds then the send).

**Deploy (Tim):** `npm install` (jpeg-js), `.\deploy.ps1 sundial-service-estimate`, `.\scripts\wire-service-estimate-routes.ps1` (re-run; it adds `/report/prepare`), merge / push harmon-crm `main`; and in the Lambda console set `sundial-service-estimate` **Memory to 1769 MB** (a full vCPU — the shrink is CPU-bound) and **Timeout to 29 s**.

## 2026-10-12 — The Payroll tab fixes its own numbers: Fix time on every job row, Fix day on every day row

**Why.** Harmon corrects call times AND Time Outside Calls often, and only when running payroll — not as each job completes — so the fix was a trip to the dispatch board per call, and a forgotten day clock-out could not be fixed at all (the report ends such a day at the last call clock-out, which is right for nobody who drove back to the shop). Tim (2026-10-12): a Fix time button on each Payroll row, and a way for Admins / Executives to fix the hours outside calls. **The first cut (morning) was a weekly number typed over the arithmetic** (`sundial_payroll_adjustments`, `PUT/DELETE /service/payroll/outside`); Harmon then said they would rather fix each day's clock-in / clock-out so the report is right by day, not patched at the week — the weekly override was removed the same afternoon and replaced by the day correction below.

**Built (backend).** `GET /service/payroll` job rows carry `callDetails` (the tech's calls on that job in the week — id, number, date, clock in / out, minutes, open, corrected) so the portal can pick the right call; `GET /service/calls/{id}` (`callGet`, `service.board.read`) gives the board's view of one call for the editor. **The day correction:** `POST /service/payroll/day { techId, date, start, end, reason }` (`service.payroll.write` — tenant scope AND Admin / Executive, new in `lib/access.js`) appends a `correction` entry to the day's append-only `Day_Log__c` — who / when / why, `from` what it was, `to` the new span — and `dayFromLog` applies it in log order (start / end set outright, the phone's own taps kept; a later tap still counts). `Day_Start__c` / `Day_End__c` / `Status__c` follow; a day the tech never started is created (`Start_Kind__c = Other`); `Outside_Minutes__c` is restored for a closed day; `end` may be null only for today. The report's day rows carry `corrected` + `correction` and Time Outside Calls recomputes from the corrected span — nothing stored, nothing to drift. Validation: the clock-in must fall on the day, a past day must end, end after start, ≤ 24 h, never in the future. Wire script `scripts/wire-payroll-fix-routes.ps1`; `sql/2026-10-12_payroll_adjustments_drop.sql` removes the morning's table. Tests: board 32 (the payroll test covers callDetails, GET call, the correction's validation, log entry, no-op re-send, the recomputed outside minutes, a created day, the 403 for a Manager, the 404 for a stranger's tech).

**Built (portal, drop39).** `PayrollPage`: a **Fix time** outline button on every job row (`service.call.write`) → `PayrollFixTimeModal` (`components/service/PayrollFixModals.tsx`): one call opens straight into the SAME `ClockCorrectionPanel` the board uses (read fresh through `getCall`), several show a picker (date, clock, hours, "corrected before"); a **Fix day** outline button on every day row (`service.payroll.write`) → `PayrollDayModal`: the day's current clock and flags, the calls that day, Clock-in / Clock-out (`QuarterHourInput`, exact minutes, local time like the call editor), a required Reason, Save. A fixed day shows "fixed" beside its clock (title = who and why); the CSV's Day row says `Fixed by …: reason` in Flag. Both fixes reload the report and toast. Tests: `PayrollPage.fix.test.tsx` 4, `payroll.test.ts` 4; portal 460. Inventory row S50.

**Deploy (Tim):** the drop SQL, `.\deploy.ps1 sundial-service-board` + `.\deploy.ps1 sundial-auth-proxy`, `.\scripts\wire-payroll-fix-routes.ps1`, then merge / push `main`.

## 2026-10-12 — Hotfix: the office's card charge was refused by Stripe (`off_session` on the create)

**Harmon's first live charge** (job page → Card on file → Charge card) failed with Stripe's `The parameter 'off_session' cannot be passed when creating a PaymentIntent unless 'confirm' is set to true.` `chargeCard()` creates the PaymentIntent unconfirmed on purpose (the Pending row is written BEFORE any money moves — D-072 amendment 11) and was passing `off_session: true, confirm: false` on that create; Stripe only accepts `off_session` together with `confirm: true`. **Fix:** `off_session` dropped from the create; it stays on the separate `/confirm` call, which is where the off-session charge of the stored card actually happens. No row was written for the failed attempts (the create itself was refused, before the Pending row). Tests pinned both ways (create carries no `off_session`; confirm carries `off_session=true`); estimate suite 58. **Deploy:** `.\deploy.ps1 sundial-service-estimate`.

## 2026-10-09 — Dispatch board: `customerEmail` on every card, `end`-only resize confirmed, times snap to 15 minutes

For the portal's tray search and drag-to-resize (`sundial-service-board`).

- **`customerEmail`** on every `TrayJob` (`unscheduled`) and every `BoardCall` (`calls`, `unscheduledCalls`, broadcasts): the job's `Primary_Email_at_Creation__c`, else the customer's current `Primary_Email__c` (`jobEmail()`), else `null`; `null` on an event. Read in the same queries (`Sundial_Service_Job__r.Sundial_Customer__r.Primary_Email__c` in `CALL_SELECT`, `Sundial_Customer__r.Primary_Email__c` in `JOB_SELECT`) — no extra Salesforce call. `Sundial_Service_Job__r.Primary_Email_at_Creation__c` moved from the tech app's `TECH_CALL_EXTRA` into `CALL_SELECT` (Salesforce refuses a field named twice — the 2026-09-25 tech-day 500; the duplicate test still guards it).
- **`PATCH /service/calls/{id}` with `end` alone** already worked (start and tech kept); now pinned by a test. `end <= start` is `400 WINDOW_INVALID` (the existing code, so the portal's handling is unchanged), nothing written.
- **Quarter-hour snap on the server** (`snapToSlot`): `start` / `end` on `POST /service/jobs/{id}/calls`, `PATCH /service/calls/{id}` and `POST /service/events` are rounded to the NEAREST 15 minutes before the write (`:07` → `:00`, `:08` → `:15`); the `end > start` check runs after rounding. Only times sent are snapped — a stored value is never rewritten.

Tests: 2 new in `lambdas/sundial-service-board/test.js` (the fake Salesforce now nests `Sundial_Customer__r` under the job). Full suite 1,473 pass. Docs: `docs/api-endpoints.md` (BoardCall / TrayJob shapes, the snap, the resize). Deploy: `.\deploy.ps1 sundial-service-board`. Backend-only — the portal side's inventory row comes with the harmon-crm change.

## 2026-10-09 — The feature inventory corrected from harmon-crm's check

harmon-crm checked `docs/portal-feature-inventory.md` against `main` @ `a9abd1e` (its PROGRESS.md, 2026-10-09: all 115 rows present, all 44 hashes exist) and sent corrections, applied here. **Fixed:** the logo import count is 13, not 14 (inventory, `multi-client-deployment.md`, D-025 amendment 1, TASKS); S29 names `ListView.tsx` for `SortableHead` / `ViewToggle` / `StatusBoard`; S36 names the week picker; T6 / L7's Customer Type "chips" are a filter. **Added:** S49, the desktop price-book picker's live-Salesforce fallback + load errors (`7079e9c`); and *Baseline features named individually* B1–B12 — change password, header search, active-users-only dropdowns, per-Status Sales columns, `visibleWhen`, the Solar mirror tabs on the customer, the top scrollbar, the partial-load banner, the section rail, the ranked mention picker, the Coming-soon pages, the Dashboard page (dated to its creation `e1782ac` 06-30; harmon-crm cited the shell commit `9973554`). **TASKS:** "make `client-config.ts` honest before the first fork" replaces the earlier client-config item. Documentation only.

## 2026-10-09 — The portal feature inventory, the new-client checklist as built, D-025 amendment 1

**Why.** Four weeks of Service-module work (harmon-crm 2026-09-10 → 10-07, ~50 commits) existed only in harmon-crm, and nothing listed it. The one fork, `conops-demo` (copied at harmon-crm `7647e2e`, 2026-09-30), already lacks everything after that commit, and several features carry a setup step nobody had written down — **Download all as zip** is client-side code but `fetch()`es every photo from S3, so it needs the `sfsolproj` bucket's own CORS to allow the portal origin (live check 2026-10-09: `AllowedOrigins: ["*"]` for GET / PUT / POST / HEAD, so fine today; the moment it is narrowed, uploads, downloads and the zip break for any origin not on it). The "Spinning Up a New Client" checklist still described the D-025 design.

**Built (documentation only — no code, no deploy).**
- **`docs/portal-feature-inventory.md`** — the manifest. ~100 rows across the Service office screens, dispatch board + events, the tech app, photos, the hosted pages, the Service Club, notifications + mention links, the server-side lists (D-079 / D-080), company customers + Bill To (D-081), the HCP-style documents, archived records, global search, sortable lists, users / sign-in; each with its harmon-crm commit + files, the sundial-core dependency (route → Lambda, SQL, secret block, EventBridge rule, S3 CORS), Platform / Config / Code, and the new-client step (codes ORIGIN, BRAND, TWILIO, STRIPE, CLUB, PUSH, GMAPS-B, TENANT-ROW, USERS, PICKLIST, PRIMARY-ONLY). A baseline table for everything before 2026-09-10, backend-only capabilities, and the Harmon leftovers a fork must touch.
- **`docs/multi-client-deployment.md`** — *Spinning Up a New Client* rewritten against the code: decide the slug (load-bearing) and integrations; one `Sundial_Tenant__c` + users + price book (no sharing rules, no per-client fields); the per-slug blocks in `sundial/brand` / `twilio` / `stripe` / `service-club` / `lead-webhooks` (and what is shared or primary-only); the origin in the six-file CORS allowlist, Supabase Auth's redirect list, the bucket's CORS and the Maps browser key; Twilio / Stripe / club consoles; **nothing** to deploy in Lambdas and nothing to create in Supabase, with what sharing them means (same `VITE_SUPABASE_*`, a login works at any portal until the fork has a tenant lock, one-value-per-Lambda settings); the fork walked row by row against the inventory; Vercel; the cache-sync kick after a bulk load; a 10-point verification. The stale design sections (Supabase per client, NPM package, S3 prefix, `sundial-template`) are marked *design — not built*.
- **CLAUDE.md** — the standing rule (a PROGRESS entry that adds a platform-level portal feature adds its inventory row in the same change; the inventory is what a fork is checked against), the doc in the docs list, "harmon-crm IS the template" under Multi-Client Architecture.
- **DECISIONS.md** — D-025 amendment 1: harmon-crm is the template; the inventory + each fork's `CLIENT_DIVERGENCE.md` are the mechanism.

**Found on the way (TASKS.md → Template debt):** harmon-crm has no tenant lock (`conops-demo` does); its `client-config.ts` is mostly unread; 14 files import Harmon's logo; `VITE_TENANT_ID` is read by nothing; `SERVICE_TIMEZONE`, `SERVICE_SHOP_LATLNG`, `REMINDER_HOUR`, `EMAIL_REPLY_TO` are one value per Lambda.

## 2026-10-07 (evening) — HCP "Address Notes" → the Customer's Warranty Notes; where the photo migration stands

**Harmon's question.** The field under the address in HCP labelled **Address Notes** should land in Sundial's **Warranty Notes** on the Customer. Was it captured? **No.** HCP keeps two notes on a customer: the customer-level Notes came through the public API (`customer.notes`, 8,664 of 9,524) and the import put it in `Description__c`; Address Notes is a separate per-ADDRESS field (the Edit Address dialog) that the public API never returns — every `customer.addresses[]` row in the pull has exactly `id, type, street, street_line_2, city, state, zip, country, latitude, longitude`. Nothing was dropped; there was nothing to map.

**Reconnaissance** (Claude-in-Chrome on Ben's HCP session, read-only; one Edit Address dialog opened and cancelled): the web app's `GET /api/customers/{cus}/addresses` returns `{ object: "list", data: [...] }` with `notes` on every row — the customer LIST endpoint does not carry it, so it is one call per customer. 40 sampled customers → 4 with address notes, 23–78 characters (gate codes, access lines) → ≈ 900–1,000 of Harmon's customers.

**Built.** `lib/hcp-media.js` → `listCustomerAddresses({ customerId })` + `addressFromRow` on the same cookie client (same `SESSION_EXPIRED` / 404 rules). `lib/hcp-address-notes.js` (pure): `addressNotesText` (one noted address → as typed; several → one line per address headed by the street + unit), `planWarrantyNotes(existing, text)` → set / append (kept text, blank line, HCP text) / skip-present (whitespace- and case-insensitive, so a re-run is silent) / skip-empty / skip-too-long (32,768). **`scripts/hcp-address-notes.mjs`**: pull (one GET per matched customer, every answer in `migration\hcp\address-notes\pull.jsonl`, resumable, `--refresh`), plan (`plan.csv`, counts by action), apply (canary first — `Name` / `Description__c` / `Service_Stage__c` / `Archived__c` / `Status__c` / `Outreach_Notes__c` watched — then batches of 200; `--limit`, `--only`). Runs on Tim's PowerShell; no Lambda; nothing writes HCP. Tests: `lib/hcp-address-notes.test.js` (4). Runbook `docs/migration.md` → "Address Notes" + "The run".

**Where the photo / document migration stands (checked on the PC).** Code committed on `master`; `migration\hcp\media\` holds only a `SUMMARY.txt` from a dry run on the device VM (no AWS credentials → batch 1 failed → 0 jobs) and no `ledger.jsonl`: **nothing has been copied yet.** The Lambda has not been created and `webCookie` is not in the secret. The combined run is TASKS → "TIM: HCP media + address-notes run".

## 2026-10-07 — Welcome Call writes: one writer per record, status precedence, call-time log order (D-082) — DEPLOYED, Dora repaired

**The bug (production).** Dora Tolle (`a1P7y00000BOqojEAD`) had two rep-form calls the night of 10-06: a voicemail (`call_ed9f93cf2772525f274dd174d17`, 6:43 pm) and a connected, verified call (`call_85dddbbe46a420febc8c31ccaaf`, 6:52 pm). The 08:15 sweep on 10-07 sent orphan-match for both. **CloudWatch confirmed the overlap:** two containers, `e1909751…` 15:15:17.230 → 22.396 UTC (connected → Verified) and `ccd211a7…` 15:15:17.605 → 22.300 (voicemail → No Answer). Each read the record at its start, merged its own call into the whole `Welcome_Call_Log__c` / `Welcome_Call_Status__c`, and wrote back; the voicemail's PATCH landed last. The record held only the voicemail entry and No Answer.

**Built (D-082).**
- **A per-record lock** around every status / log read → merge → write (`lockedWelcomeCallUpdate`): the webhook result, the rep-form backfill, the match note, the recording correction, the dialer's "Call placed" and skip notes. The record is re-read AFTER the lock. The primitive is a Supabase lock row (`sql/2026-10-07_record_locks.sql`: `sundial_record_locks` + acquire / release functions, one atomic `INSERT … ON CONFLICT … WHERE expired`, service role only — no advisory lock, PostgREST pools its connections; no DynamoDB in the stack), TTL 90 s > the 60 s Lambda timeout, `lib/record-lock.js` waits up to 30 s with backoff then refuses: orphan-match **409 `RECORD_LOCKED`** (nothing written, holding recording kept, the Zap retries), webhook **503 `RECORD_LOCKED`** (Retell retries 5xx). Fails closed when the lock cannot be asked for. Slow work (Zapier forward, recording copy / download, Retell re-read) stays outside the lock.
- **Status precedence** replaces the terminal rule on both result paths: Verified > Verified - Exceptions > Refused > Failed - Max Attempts > No Answer > Calling > Queued > Not Started; a result never downgrades (the webhook used to write its status unconditionally). Attempts ceiling unchanged. Entry marked `(status kept: …)` when a higher status stays. Behaviour change to note: a later Verified / Verified - Exceptions now lifts Refused / Failed - Max Attempts.
- **Log in call-time order:** result headers end `· call_at=<ISO>` and carry the call's stamp; `insertLogEntryByTime` places each entry by call time (newest call on top), every call kept; idempotency on `call_id`, now a whole-id match. A pre-fix entry (no `call_at`) gets the token appended — nothing else — when orphan-match is re-run for its call.

**Deploy.** Tim ran the SQL (check: false, false, false, false; verified read-only: table + 2 functions, service role can execute, anon cannot). `.\deploy.ps1 sundial-welcome-call` 17:04 UTC (the first attempt failed only because PowerShell's `2>&1` turned esbuild's size summary on stderr into an error; rerun in a child process without the redirect). Post-deploy CloudWatch: no errors, no lock timeouts; no lock rows left.

**Dora repaired.** Orphan-match for the voicemail (already logged → its header gained `call_at=2026-10-07T01:43:51.353Z`), then for the connected call (backfilled). Now: **status Verified**; the log has the connected call on top (`2026-10-06 18:52 MST · rep-form call · Result: Verified`, full analysis, `Recording: …call_85dddbbe….mp3 · Duration: 2:18`) and the voicemail entry preserved below it; both recordings in `SUNDIAL/a1P7y00000BOqojEAD/` (6.6 MB and 0.9 MB), metadata already registered.

**Tests.** Welcome-call 142 (parallel orphan-match and parallel webhook races — both verified to FAIL with the lock switched off; voicemail-after-success; success-after-voicemail; a later voicemail; lock timeout → 409 / 503 with no write; out-of-order log insertion; precedence table; Dora's exact state replayed), `lib/record-lock` 6, the SQL on PGlite 4. Suite 1467, all passing.

## 2026-10-07 (later) — A Service popup can create a company; warranty notes on the intake; the tech app names a company by its company name (D-081 amendment 1)

**Why.** The portal half of D-081 (harmon-crm `feature/company-customers`) puts a "This is a company" toggle on the Service popups and a Warranty question on the intake — but the popups' create path (`customer.js`) still refused a record without a first or last name and dropped anything else, and `INTAKE_FIELDS` had no warranty key, so both would have failed silently or loudly. Found while reading the contract for the portal prompt.

**Built (branch `feature/company-customer-create`, from `master`).**
- `customer.js`: `NEW_CUSTOMER_FIELDS` gains `isCompany` / `companyName`; `normalizeNewCustomer` — a company needs `companyName` (`missing: ["companyName"]`), its first / last optional; a person as before (a company name without the box is ignored); `buildNewCustomerFields` writes `Is_Company__c`, `Company_Name__c` and `Name` = the company name; a duplicate candidate's `name` is `customerDisplayName`.
- `index.js` `INTAKE_FIELDS`: `warrantyNotes` → `Warranty_Notes__c`, right after the inverter, free text like `Description__c` (no picklist check). `CUSTOMER_INVALID` message mentions the company name.
- `sundial-service-board/tech.js`: `TECH_CUSTOMER_SELECT` + `Is_Company__c`, `Company_Name__c`; `customerToView` names by `customerDisplayName` (was `Name` first — a person whose record Name is "Haughn Residence" now reads "Mark Haughn", the one rule); the tech search also matches `Company_Name__c`.
- Docs: `docs/api-endpoints.md` customer block; the fixtures / `customer-name.js` pointers now name harmon-crm `src/lib/customer-name.ts` (which runs a copy of the fixtures).

- `sundial-sf-update/access.test.js` +2: a company created with `Customer_Type__c: null` gets no type (the portal's "New company…" payer: no Service tag, stage or alert, and not the Solar default); a create naming no type still defaults to Solar. No code change — the behaviour existed; the portal now depends on it.

**Tests.** estimate Lambda 58 (+3: company normalize, company field map, candidate name; the intake handler test asserts `Warranty_Notes__c`), board 30 (+1 `customerToView`; the pinned `TECH_CUSTOMER_SELECT` updated). **Deploy:** `.deploy.ps1 sundial-service-estimate`, `.deploy.ps1 sundial-service-board` — BEFORE the portal branch merges (until then a company from a Service popup is refused with "needs a name").

## 2026-10-07 — The payer is a Customer record, and the invoice looks like Harmon's HCP invoice (D-081)

**Why.** A partner job's payer was a typed name (`Bill_To_Name__c`) — 414 of Harmon's jobs named 13 payers that way and none was a record, so the invoice to SunRun could print the name and nothing else, and "Sunrun Inc" was a different payer from "sunrun". Harmon also sent the HCP invoice it uses today as the layout to match, and its company name was missing under the logo (the PDF printed the name only when there was no logo).

**Describe first (read-only, 2026-10-07).** All six fields Tim created exist with the expected types: `Sundial_Customer__c.Is_Company__c` (boolean), `Company_Name__c` (string 255), `Warranty_Notes__c` (textarea 32768); `Bill_To_Customer__c` (reference → `Sundial_Customer__c`) on the job and the invoice; `Sundial_Service_Invoice__c.Bill_To_Address__c` (string 255). The job has no completed-date field, so SERVICE DATE = the latest Complete call's `Actual_End__c`, else `First_Scheduled_Start__c`, as a Phoenix calendar day. `sundial/brand` read (read-only): `harmon.companyName` is **"Harmon Service"**, not "Harmon Electric" — Tim changes it (TASKS step 0); no `websiteUrl` / `paymentTerms` yet.

**Built (branch `feature/bill-to-customer`, from `master` — Solar is parked; built in a separate worktree because the main checkout had another session's uncommitted work).**
- **`lib/bill-to.js` `resolveBillTo`** — type Customer → no payer record, no name; any other type → `Bill_To_Customer__c` required (`400 BILL_TO_CUSTOMER_REQUIRED`), tenant-scoped (`BILL_TO_CUSTOMER_NOT_FOUND` for another tenant's id), `Bill_To_Name__c` derived. Called by the estimate Lambda's New Job / Create Job (before anything is created) and by `sundial-sf-update` on `PATCH` / `POST /sf/job` (judged against the job as it is, one write). `billToName` / `Bill_To_Name__c` from a caller is ignored and logged.
- **`lib/customer-name.js`** — `customerDisplayName` (company name for a company, else First + Last, else `Name`), `customerContactName` ("Attn:"), `customerAddressLine` (site, else mailing), `addressLines` (one stored line → street + "City, ST ZIP"). `lib/customer-name.fixtures.json` pins the rule for the portal's TS copy and for the SQL. Every name snapshot the estimate / job / Club paths write uses it (`CANDIDATE_SELECT` gains `Is_Company__c`, `Company_Name__c`).
- **Invoice issue** snapshots `Bill_To_Customer__c` / `Bill_To_Name__c` / `Bill_To_Address__c` (the `-2` reissue re-snapshots; a void never rewrites). A pre-D-081 partner job still issues by name, with a warning. The weekly invoice report carries `billToCustomerId`, `billToAddress`. Acumatica sentence on the report's stop-gap comment and in the Acumatica questionnaire doc.
- **One document frame for all three customer documents** — `lib/document-html.js` + `lib/document-pdf.js` (the PDF primitives moved there; `estimate-pdf.js` re-exports them): logo with **the company name under it**, the payer / customer block top-left with no label, a bordered meta box (INVOICE · SERVICE DATE · PAYMENT TERMS · DUE DATE · ISSUED · STATUS, then AMOUNT DUE), SERVICE ADDRESS + CONTACT US under it, an accent-band table, a narrow totals box (Total tax with the jurisdiction and rate indented beneath, Balance due largest), footer notes · tagline · "See our Terms & Conditions (url)" · Club link, and on every page `Harmon Electric | 280246 KB1` · website · `n of N`. The homeowner-pays invoice collapses to one block (no SERVICE ADDRESS). Estimate meta: ESTIMATE · VERSION · SENT · VALID THROUGH · ESTIMATE TOTAL; job report: JOB · SERVICE DATE · SERVICE TYPE · SENT · STATUS. Brand keys `websiteUrl` (https) and `paymentTerms` ("Upon receipt" when blank). Fixed on the way: the invoice's HTML footer printed the estimate's "Prices are valid through…" note instead of its own paid / balance note. Checked by rendering sample PDFs to PNG (company payer; paid homeowner) and comparing with the HCP structure block by block.
- **Cache** `sql/2026-10-07_company_customers.sql`: the six columns, `(client_sf_id, is_company)` index, and **`display_name_sort`** — a generated column (`customerDisplayName` in SQL, `||` because `concat_ws` is not immutable) so the Customer header can sort companies by company name: **PostgREST cannot order by a COALESCE expression, so the database computes the key**; the cold-cache SOQL path has no field for it and falls back to the default order. `company_name` joins customer search; the projections gain `is_company`, `company_name` (customer), `bill_to_customer_sf_id` (job), `bill_to_customer_sf_id`, `bill_to_address` (invoice). Sort key: `?sort=display_name_sort`.
- **`scripts/backfill-bill-to-customers.mjs`** (+ `lib/bill-to-backfill.js`, pure): exact-name match (trimmed, any case) to a company in the tenant; dry run prints matched / unmatched / ambiguous names with counts; `--apply` canary-first, the lookup only. **Dry run against the live org:** 414 jobs, 13 names, 0 companies — the list is in TASKS step 4.

**Tests.** New: `customer-name` 6, `bill-to` 10, `bill-to-backfill` 2, `invoice-document` 10 (the four snapshots on both painters — homeowner, company + contact, company + reference, Paid — reading the PDF's drawn text back out of the inflated streams), the SQL on PGlite 4 (idempotent, SQL = JS on the fixtures, sort order), sf-update +6, estimate Lambda +3, sf-query +2, brand +1. Updated: four layout assertions ("Tax (Phoenix)" → "Total tax" + jurisdiction; the job report's `customerLines` / `metaLines` → `left` / `meta`). Suite **1345: 1337 pass, 8 fail — the same `demo-seed --freshen` tests that fail on clean `master`** (they need `migration/demo/`, which a fresh worktree lacked until copied in; they still fail with it — not this change). All four touched Lambdas bundle with esbuild.

**Noticed, not changed:** both cache mappers skip null values, so clearing a field in Salesforce (e.g. a job's `Bill_To_Customer__c` going back to Customer) may leave the old value in the cache column until a full resync. Pre-existing; worth its own look.

## 2026-10-07 — Mention links follow the comment's origin; search matches every word, by phone digits, across every status

**Harmon: a Service tag on a customer sent a Solar-default user to the Sales view.** A customer's comment thread is shared by both pages, so the mention alert could not tell where the comment was written. `sql/2026-10-07_comment_context.sql` adds `comments.context` (sales | service | solar | roofing); the portal's composer stamps the page it is on; `sundial-comment-notify` `content.js` `recordLink(…, context)` → `CONTEXT_PATHS` (customer + service → `/service/customers/{id}`), else `RECORD_PATHS` as before — email and bell alike. The intake alerts link to the Service view outright (`lib/notify.js` `servicecustomer`). Portal: `CommentsPanel`/`CommentThread`/`insertComment` carry `context`; `MentionsFeed` applies the same rule (and gains job / roofing routes); the Service customer page sends a reader without the Service module to `/customers/{id}?from=service`, where a banner says why. **Harmon: "search misses customers / jobs by address, and duplicates."** The term was matched as ONE substring; a customer's street and city are separate columns and a job's address snapshot has commas, so "123 Main St Phoenix" never matched anything. `sundial-sf-query` `searchWords` + `searchOrExpr`: every word must appear in some column (`and(or(…),or(…))`), the phone digit pattern an alternative beside it; same rule on the live SOQL path; `customer` searches `alternate_contact_email` too, `solar` / `roofing` their address / phone / email snapshots, `serviceinvoice` the bill-to name. Tech app (`tech.js searchWhere`): words + phone digits, email, first / last name, city, ZIP, alternate phone. Duplicate guard (`customer.js`): last SEVEN digits on both phone fields, both email fields, same house number in the same ZIP, `ORDER BY CreatedDate DESC LIMIT 200` (was 25 unordered — the twin could fall off). Portal: the Jobs / Estimates pages show every status while searching (the default "Open" / "Active" hid Paid / Closed / Invoiced HCP history — the real "missing job"); the Service lists show "N matches" / the cap notice; the `CustomerPicker` shows up to 50 (was 12, silently) with the count, the full address + ZIP, both phones, tags, archived; `GlobalSearch` searches Service jobs + estimates too and opens a Service-only customer in the Service view. Tests: comment-notify 49, sf-query 125, board 29 + 5, estimate 52, intake 11; portal CustomerPicker 2, ServiceJobsPage +1, ServiceCustomerDetailPage +1. Deploy: `sundial-comment-notify`, `sundial-sf-query`, `sundial-service-board`, `sundial-service-estimate`, `sundial-sf-update`; SQL once.

## 2026-10-06 — GET /sf/solar/pipeline: the Solar page's counts and the Dashboard's stats in one call (D-080 amendment 1)

**Why.** The Solar Projects page and the Dashboard each downloaded every solar record (`listAllRecords('solar')`, 4,523 rows) to count stages, fill two dropdowns and add up four numbers. The Sales page stopped doing that in D-080; this is the same pattern, second object. Backend only — the portal moves over in Prompt B.

**Built.** `sql/sundial_solar_pipeline.sql` — `by_stage {stage: n}` (no status level; blank under `""`), `pms` / `reps` `[value, n]` tuples, and a `stats` block for the Dashboard: `total_projects`, `in_progress`, `contract_total` (Σ `contract_amount`), `system_size_kw_total` (Σ `system_size` — the column the Dashboard summed; `system_size_kw` is empty on all 4,522 Harmon rows), `recent` (6 newest by `last_synced_at`, with the page's customer-name fallback). Counts and stats cover the same rows: access filter AND narrowing (`f[stage|project_manager|sales_rep_name]`). Same security as the customer function (SECURITY DEFINER, revoked from PUBLIC / anon / authenticated, fail closed on unknown keys). `sundial-sf-query`: `PIPELINE_OBJECTS` → a **`PIPELINE` registry** (rpc, narrowing columns, extra args, response shape per object); not in the registry = `400 PIPELINE_UNSUPPORTED`; customer's response is byte-for-byte unchanged. **Solar sort allowlist**: every `ProjectsTable` header — Project `project_name`, Customer `customer_name`, Address `address`, Harmon Job # `harmon_job_number`, Contract Type `contract_type`, Stage `stage`, System Size `system_size` (numeric), AHJ `authority_having_jurisdiction`, Utility `utility_company`, Project Manager `project_manager`, Sales Rep `sales_rep_name`. `parseSort` gains **composite keys** (`SORT_COMPOSITE`): `customer_name` = `first_name`, `last_name`, each NULLS LAST, then `sf_id`; the cold SOQL path is all-or-nothing (a textarea such as `Address__c` falls back to the default order).

**Sort unavailable until cached: none** — every header's column is in the cache. **Approximations, measured 2026-10-06:** (1) **Customer: 267 projects have only a last name** (no first name); the table shows them as "Kim" among the K's, the server's `first_name, last_name` sort puts them at the end (NULLS LAST). No row needs the snapshot-name fallback. Exact fix if it matters: a stored generated sort column in the cache (the sync's writes would have to skip it). (2) Address: 1 row has only `address_at_creation`; it sorts last. (3) System Size: the table reads `system_size_kw ?? system_size`; `system_size_kw` is empty everywhere, so `system_size` is exact today — revisit if it is ever populated. (4) Text sorts by the database collation (`en_US`), not the browser's numeric-aware compare; Harmon's job numbers (`130665` … `S231117`) order the same either way.

**The Dashboard's "Active Projects" rule changed (Tim, 2026-10-06).** The old `isTerminalStage()` was a substring match on `complete` / `cancel` / `pto` / `closed`: **Archive** (2,913 of 4,523) never matched, so it counted as active, and **Billing Complete - Pending Closeout** (34, still open work) matched "complete" and counted as done. New rule: + `archive`, with `Billing Complete - Pending Closeout` as an exact-stage exception — `TERMINAL_STAGE_TERMS` / `NOT_TERMINAL_STAGES` in `sundial-sf-query`, passed to the SQL. **Parity proof, live, 2026-10-06 19:05 UTC** (the function's `term` logic run as a read-only SELECT over `sundial_solar_cache`, both lists): Harmon **old list 3,300** (= the browser rule's own count, 3,300) → **new list 421**; the second tenant 44 → 43. Also pinned in `sql/sundial_solar_pipeline.test.js` (the old list reproduces the page's JS rule on the seeded rows). ⚠️ **Correction:** the plan said "~2,420 → ~500"; that was my arithmetic error (Archive subtracted wrongly). The real numbers are 3,300 → 421.

**Indexes (EXPLAIN ANALYZE on the live table).** The pipeline's GROUP BY is a sequential scan of 4.5k rows (76 ms cold) — the right plan, no index. A board column in default order: `stage = 'Archive'` first 500 walks `idx_solar_cache_client_created` and filters, **1.4 ms warm** (257 ms cold); `stage = 'Permitting'` uses `idx_solar_cache_stage` (keyed on `tenant_id`, not `client_sf_id`) + a sort. **Added one:** `(client_sf_id, stage, created_date desc nulls last, sf_id)` — honestly a small gain at this size; it keeps a rare stage from walking the whole tenant. **Not added:** one per sort column (a sort covers at most one stage's rows — 2,913 — with a top-N heapsort). The Supabase MCP connection is read-only, so the "after" plan is a check in the index file for Tim to run.

**Route.** `/sf/{object}/pipeline` is already wired (verified in API Gateway 2026-10-06: GET + OPTIONS), so solar needed no wiring change.

**Tests.** SQL (PGlite) 15 — counts, tuples, stats, NULL sums, the terminal rule (substring, case, the exception, old vs new list), the access filter on the stats, narrowing, fail-closed, grants. Handler 24 (+8) — the solar RPC + its terminal lists, rep scope into `p_filters`, solar's own narrowing columns, the registry's 400 for job / roofing, customer's keys unchanged, composite sort on the cache and cold paths. caller-filters 23 (+4) — every header maps to a real column, the composite, solar-only keys. Suite **1392**, all green.

## 2026-10-05 (late) — HCP photos and documents into the job's S3 folder: the attachments gap closed

**Reconnaissance** (Claude-in-Chrome on Ben's HCP session, read-only): the web app lists a job's attachments at `GET /api/customers/{cus}/attachments?attachable_uuid={job}&attachable_type=Job` with just the login cookie, each row carrying a 1-hour signed S3 URL (fetchable with no cookie; CORS open). Tech photos are plain attachments. 40 random jobs → 551 files / 1.6 GB → ≈ 31,000 files / ≈ 90 GB over the 2,265 imported jobs. **Built:** `lib/hcp-media.js` (`createHcpWebClient` — cookie, paginated, 429-retried, 401 = `SESSION_EXPIRED`; `planKeys` — photos to `SUNDIAL/{job}/photos/hcp/`, documents to the job root, duplicate names suffixed; `copyJobMedia` — HeadObject-skip, download → PutObject, `sundial_file_metadata` row once; `copyJobsMedia` — a batch with a deadline and `remaining`), **`lambdas/sundial-hcp-media`** (plain invoke `{ tenant, jobs[], dryRun }`, bytes S3 → S3 inside AWS, stops 90 s before timeout), **`scripts/hcp-media-pull.mjs`** (the driver: jobs.json + id-map.json → batches of 25 to the Lambda, `ledger.jsonl`, resume / `--retry-failed` / `--limit` / `--via local`), and `groupJobPhotos` shows the `hcp` folder as the **"Housecall Pro"** group (last). The cookie goes into Secrets Manager `sundial/hcp` → `webCookie` (Tim copies it from DevTools; never a file, never logged). Tests: lib 4, Lambda 1, board 29. Runbook in `docs/migration.md`. **Tim:** create the `sundial-hcp-media` function (Node 22, the board's role, 2048 MB, 15 min), deploy, add the cookie, dry run → `--limit 3` → everything.

## 2026-10-05 (night) — Harmon's seven: invoice from the estimate, the tenant's tax, "Ad hoc" explained, burden rate + job costing, multi-day events, the HCP notes and Bill-To fix-up

**Harmon's 2026-10-05 email, seven items.** (1) **Invoice from the estimate page** — portal only: an **Issue invoice** button in the estimate header creates the job first when the estimate has none (`createJobFromEstimate`) then `issueInvoice`, and lands on the job page with "Invoice issued." (2) **Tax** — every new estimate had `Tax_Rate__c = null` (no tenant default existed), so a taxable material line produced $0 tax. `Sundial_Tenant__c.Default_Tax_Rate__c` (Percent) + `Default_Tax_Jurisdiction__c` (Text), Setup fields read through `tenantSettings()` (describe-guarded, cached), stamped on every new non-template estimate that does not pass its own; the estimate page gains a **taxable / not taxable** toggle on every line (PATCH `taxable`, which already existed). Explained for Harmon: HCP computed tax by city jurisdiction (a `tax` line item named "Phoenix" / "Maricopa County"); 49 of 2,265 HCP jobs charged any tax; Harmon's own price book marks 91 of 93 materials non-taxable; labor Time lines are never taxable. (3) **"Ad hoc"** — the line chip read `Price_Book_Item__c ? 'Price book' : 'Ad hoc'`, so Time and Migration lines said Ad hoc too; now `lineSourceLabel()` reads `Source__c`: Price book / Billed time / Migrated from HCP / From template / Added by the tech / Service Club / Ad hoc (typed in). (4) **Burden rate + job costing** — `Sundial_User__c.Hourly_Cost_Rate__c` (Currency, Setup) is the tech's pay; `Sundial_Tenant__c.Labor_Burden_Percent__c` (Percent, Setup) the burden; `labor.js` selects the cost field when the org has it, `laborRow` gains `techCostRate` / `costRate` (burdened) / `costHours` / `cost`, `laborLineFields` records the burdened rate in `Unit_Labor_Cost__c`, and a new `jobCosting()` sums material cost + price-book labor cost + every Complete call's clock hours × burdened rate (billable or not; never the Time lines) against the invoice total (or the estimate's) → margin $ / %. Routes `GET /service/jobs/{id}/costing`, `POST /service/labor/cost-rate`, `GET /service/labor/rates`; actions **`service.costing.read` / `service.costing.write`** (tenant scope AND Admin / Executive, like payroll) — the labor rows' cost columns are **blanked for everyone else**. Portal: **Job costing** card on the job page (Admin), "$72/h burdened cost" + **bill at cost** on the Labor card (fills the bill rate — Harmon's warranty billing), **Tech rates** table on the Payroll page (bill rate + cost rate per tech, saves on blur). (5) **Multi-day events** — `POST /service/events` takes `untilDate` + `repeat` (daily / weekdays / weekly); `events.js` `eventOccurrences()` rebuilds the same local wall-clock window on each matching date (DST-safe, ≤ 66 days per tech), one call per tech per day, the tech told once ("Event · PTO (5 days)"); `EventModal` gains **Through** + **On**. (6) **Notes** — HCP's job `notes` is a list of `{ id, content }`; the import wrote `[object Object]`. `lib/hcp-bill-to.js` `jobNotesText()`, `jobFields` puts the notes in `Office_Notes__c` and under the title in `Issue_Description__c`. (7) **Bill To** — HCP has no Bill-To; the payer is in the job's title. `billToFromTitle()` → Leasing Partner (SunRun, Spruce) / Other (Omnidian, ChargePoint, APS) / Manufacturer (RMA + brand) / Internal Warranty / Customer, plus `Service_Type__c`. **The fix-up for the records already imported** is `scripts/hcp-backfill-notes-billto.mjs` (`lib/hcp-backfill.js`, pure): the smallest write per record, the office's edits kept, estimates' `Tax_Rate__c` derived from tax ÷ taxable lines and the HCP city into `Tax_Jurisdiction__c`; dry run → `bill-to-review.csv` + `backfill-plan.csv`; `--apply` canary-first. **Setup fields Tim adds:** `Sundial_Tenant__c.Default_Tax_Rate__c`, `Default_Tax_Jurisdiction__c`, `Labor_Burden_Percent__c`; `Sundial_User__c.Hourly_Cost_Rate__c` (one field at a time, never a whole-object deploy). Tests: estimate 52, board 29 + events 4, lib 463 total; portal 308 (+ `EstimateDetailPage.invoice.test.tsx`, JobLaborCard "bill at cost"). Deploy: `sundial-service-estimate`, `sundial-service-board`; `wire-service-estimate-routes.ps1` (costing, cost-rate, rates).

## 2026-10-05 (evening) — Three more sortable customer columns for the server-side Sales table

The portal's Sales table moves to server-side paging (harmon-crm `feature/sales-server-side`), so a header click becomes `?sort=`. Three of its columns had no server sort: **Address, Phone, Requested Types**. `SORT_ALLOWLIST.customer` gains `street`, `primary_phone`, `requested_project_types` (`lambdas/sundial-sf-query/caller-filters.js`). Checked in the describe first: `Street__c` (string) and `Primary_Phone__c` (phone) are SOQL-sortable; **`Requested_Project_Types__c` is a multi-select picklist, `sortable: false`** — on the live cold-cache path that sort falls back to the default order (`SOQL_UNSORTABLE_TYPES` in `index.js`) instead of a SOQL error; the cache path, which serves every normal read, sorts it as text. No index: a sort runs over one status's rows (≤ ~18k). Tests +2 (caller-filters, handler incl. both cold-path cases). **Must be deployed (`.\deploy.ps1 sundial-sf-query`) before harmon-crm's `feature/sales-server-side` merges** — until then those three headers would answer `400 INVALID_SORT`.

## 2026-10-05 (later) — The Sales page can stop downloading the customer object: a pipeline endpoint for counts, and filtered, sorted pages (D-080)

**Why.** After D-079 a page is fast but the Sales page still pulls all ~39k customers (~8 s) because the tabs' badges, the Stage / Rep / Source options, the board's columns and "hide empty", the 500-row table and the Service-only exclusion are all worked out in the browser from the full set. This is the backend half; the portal rewrite is Prompt 3 (target: first paint under 2 s).

**Built (branch `feature/sales-pipeline-endpoint`).**
- **`GET /sf/customer/pipeline`** → `public.sundial_customer_pipeline` (`sql/sundial_customer_pipeline.sql`): `by_status`, `by_stage`, `reps` and `sources` per status, reps / sources as tuples. Run against the live cache (as a plain read-only query — the Supabase connection here is read-only, so the function itself was not installed): **18,313 bytes, ~47 ms**, Lead 17,970 · Opportunity 7,739 · Past Customer 3,693 · Customer 368 (the same counts an independent query gave). `SECURITY DEFINER`, EXECUTE revoked from PUBLIC / anon / authenticated. Access filter from `enforce` (rep / dealer equalities; anything else 403), the caller's `f[stage|sales_rep_name|lead_source]` narrowing kept separate for the board's counts.
- **List: `f[col]=v`** (repeat = any of, empty = blank), **`not[col]=v`** (exact, null-safe), **`sort=col:dir`** (customer allowlist), on the page, the count, `?q=` search and the cold path; tenant / access columns ignored. An empty filtered page answers from the cache instead of going live to Salesforce.
- **Two traps, both measured live and pinned in comments, tests and D-080:** `customer_type <> 'Service'` / PostgREST `neq` drops the 29,749 NULL-typed customers (21 rows returned where 29,770 are right) → `IS DISTINCT FROM` / `or(is.null,neq)`; API Gateway keeps only the last value of a repeated query key → `multiValueQueryStringParameters`. Also checked live: two `.or()` groups AND correctly (7,667 = SQL truth); quoted values (`Clean Energy Experts "B"`) match exactly.
- `scripts/wire-sales-pipeline-route.ps1` (its own `/sf/{object}/pipeline` resource), `sql/2026-10-05_sales_pipeline_indexes.sql`, `docs/api-endpoints.md`.
- **Correction (same day):** the first draft warned Prompt 3 about a Lambda concurrency quota of 10, copied from a stale note in `docs/api-endpoints.md`. Verified live: quota `L-B99A9384` = **1000** (raised 2026-08-18), account limit 1000 all unreserved, no reserved cap on `sundial-sf-query`, `ConcurrentExecutions` daily max over the last 7 days 7–25, **0 throttles**. Fixed in the API doc (both notes), TASKS.md (the Prompt-3 note, and the G2b "raise the quota" item still marked open) and D-080.

**Tests.** `sql/sundial_customer_pipeline.test.js` (12, the real SQL file in PGlite — counts, Service-only out / NULL and `Solar;Service` in, rep and dealer scopes, narrowing, fail-closed keys, **anon / authenticated refused**), `caller-filters.test.js` (18), `pipeline.test.js` (15, through the handler: same access filter on counts and lists, access columns ignored, 400s, 403 parity, repeated keys, `total` unchanged by `fields=list`, empty filtered page stays on the cache). Suite **1347**, all passing. New devDependency `@electric-sql/pglite`.

## 2026-10-05 — The Sales list stops re-reading Salesforce: the cache trusts the scheduled sync, list rows get narrow, responses get gzipped (D-079)

**The complaint.** Harmon: the Sales list "takes forever". **Why, measured before changing anything:**

| Before (CloudWatch `sundial-sf-query`, 2026-09-21 → 10-05, 2,975 customer pages of 5,000 rows) | |
|---|---|
| Pages that re-fetched from Salesforce | 1,304 (44%) — **11.9 s p50, 16.8 s p90**, 37 at ≥ 25 s, max **30.0 s = the timeout** (a failed page) |
| Pages served from the cache alone | 1,671 — 3.3 s p50, 6.1 s p90 |
| A whole Sales screen (8 pages in parallel ≈ the slowest page) | **~12–25 s** when the cache had aged, ~4–7 s when not |
| SOQL per stale Sales load | **~197** (39,316 rows ÷ 200 per query); ≈ **2,300 SOQL / day** for the customer list on the period's average |
| Cache right now (Supabase, 2026-10-05 05:25 UTC) | 39,316 Harmon customer rows, **0** inside the 10-minute window; all carry the same `last_synced_at` (a full resync at 05:13) — the next load was certain to refetch every row |
| Bytes | **767 bytes/row**, 3.84 MB per page, **~30 MB per Sales load**, uncompressed |

The refresh upserts themselves cannot be counted from the logs — `sundial-sf-query` logged nothing on success; the split above is the page-duration bimodality, which is unambiguous. It logs one line per request now (below), so the "after" is a direct count. Mechanism: `sundial-cache-sync` was on no schedule, a row was trusted only for 10 minutes after something touched it, and the Sales page loads the whole customer object.

**What changed (sundial-core, branch `feature/cache-freshness-from-sync`).**
- **Freshness from the sync job** — `lambdas/sundial-sf-query/freshness.js`: while the object's latest ok incremental run (`public.cache_sync_runs`, `sql/sundial_cache_sync_runs.sql`) finished within 3 × its own schedule interval, a row is fresh unless flagged `is_stale`; otherwise exactly the old 10-minute rule. Memoised 60 s; list read and single read alike; one log line per request `{"freshness":"sync"|"ttl",…,"stale","soql","refetchMs","fields"}`. `CACHE_TTL_MS` / `CACHE_SYNC_HEALTHY_MS` env-overridable.
- **The sync on a schedule** — `scripts/wire-cache-sync-schedule.ps1`: `sundial-cache-sync-incremental` every 5 min (customer, solar, job, estimate, servicecall, serviceinvoice), `-cold` every 30 min (the other eight), each passing `{ objects, intervalMinutes }`; offers the one-time full resync of customer / solar / roofing **before** creating the rules. Every run writes a `cache_sync_runs` row per object (ok or not; 14-day prune). Zero-change run = one SOQL, no cache write (pinned). **~2,112 SOQL/day** when nothing changes.
- **Formula columns** — found while planning: the job's `estimate_total` / `estimate_status` / `estimate_approved_amount` / `estimate_deposit_amount` and customer/solar `sales_rep_name` are cross-object formulas, which never move the child's `SystemModstamp`; the 10-minute TTL had been hiding that. The incremental query now also takes rows whose parent changed (`OR Estimate__r.SystemModstamp > wm`, parents derived from the describe by `lib/formula-parents.js`; checked live against the org — 2,265 jobs / 9,459 customers on a 3-day window, same as the plain query). `scripts/check-cache-formula-coverage.mjs` reports all of them covered, none uncoverable.
- **`?fields=list`** — `LIST_PROJECTION` for customer, solar, roofing, job, estimate, serviceinvoice: every column the harmon-crm list screens read (traced through tables, boards, filters, sorts and helpers; evidence in `list-projection.test.js`), narrowing the SELECT and the response after the access projection. **Customer 767 → 391 bytes/row.** Not `pricebookitem` — its edit modal saves the list row back. Four roofing columns the Roofing list reads (`first_name`, `last_name`, `contract_presented_amount`, `total_proposal_cost`) are not cache columns — blank on that page before and after; listed so they flow once added.
- **Compression** — an API Gateway setting (TASKS.md step 4); the Lambda already returns plain JSON and never sets `isBase64Encoded`. Customer **767 → 77 bytes/row gzipped, 40 with `?fields=list`** — a Sales load **~30 MB → ~1.6 MB**.

**harmon-crm (branch `feature/list-fields-projection`):** `ListParams.fields`, `listPage` / `listAllRecords` pass it; the eight list callers (Sales, Service Customers, Dashboard, Solar, Roofing, Jobs, Estimates, Invoices) ask for `fields: 'list'`; the two price-book callers do not. tsc clean, 50 files / 270 tests (one assertion updated); the 5 eslint errors in the touched files pre-date the change.

**Tests.** `freshness.test.js` (12: both branches, the per-object bar, the memo, env), `list-projection.test.js` (18: the rule through the handler — healthy = 0 SOQL, flagged row only, unhealthy = old behaviour — plus `?fields=list` and each screen's column list), `sync-runs.test.js` (10: run rows on success and failure, zero-change = 1 SOQL / 0 cache writes, the object list, the parent OR, a watermark that never rewinds, the prune), `lib/formula-parents.test.js` (9). Suite **1302**, all passing.

**After** (Tim, TASKS.md step 5 — the Sales page opened twice, 12 minutes apart, seconds from the browser's Network tab):
- First load: ___ s  ·  second load (12 min later): ___ s
- CloudWatch: `filter freshness = "sync" and object = "customer" | stats sum(soql), avg(refetchMs), count(*)` → ___ SOQL per Sales load (expected 0 unless rows were flagged).

## 2026-10-02 (evening) — Intake questions on every popup, Existing customer first, and two always-on alerts

**Harmon's 11th-hour portal asks.** (1) New Customer / New Estimate / New Job open on **Existing customer** (the New Customer popup used to open on New). (2) An **Intake** section under the customer block on all three popups — eight questions Harmon added as fields on `Sundial_Customer__c` (`System_Ownership__c`, `Property_Type__c`, `Existing_Harmon_System__c`, `Inverter_Manufacturer__c`, `Type_of_Service__c`, `Description__c`, `Next_Step__c`, `Service_Club_Interest__c`; `INTAKE_FIELDS` in the portal's `service-customer-config.ts`); every picklist takes the org's values, nothing is required, and the answers travel as `intake` on `POST /service/customers` · `/estimates` · `/jobs` (`INTAKE_FIELDS` in the estimate Lambda, describe-guarded, a value the org lacks is a warning) and land on the customer — the one created or the one picked. The customer page gets an **Intake** tab with the same eight (`Description__c` moved there from Request, `Property_Type__c` from Property). (3) **Two alerts with no switch** — `lib/service-intake-alerts.js`, category `service_intake`, on neither Settings list so it rides on notifications being on at all: a Service customer created / un-archived / first tagged Service with nobody in Assigned To → every active Admin / Manager / Executive whose `Default_Department__c` is Service, minus whoever did it; someone put in Assigned To → that person (self-assignment is silent). Emitted after the write by the estimate Lambda (`intakeAlerts` after the three popups' routes) and by `sundial-sf-update` (the customer page's own Assigned To / Unarchive edits, and a Service customer made through the generic create). Tests: lib 5, estimate +1 scenario (51), portal `NewServiceCustomerModal.test.tsx` (2) + the detail page's Intake tab; 50 files / 270.

## 2026-10-02 — What is active: the HCP import learns Archived__c, real lead stages, and the lists hide what Harmon is not working

**The complaint.** After the first import the Service Customers list was ~9,500 deep, the board was a wall of "New" (and a "No stage" column of thousands), Open Jobs held ~800 of which ~600 were finished jobs whose HCP invoice sits open because Harmon bills in Acumatica, and the Estimates list carried 69 "Approved" quotes that had in fact become jobs. HCP's API has no archived flag; the pull does carry the signals: a lead's `status` (open / won / lost — 91 open, exactly Harmon's "about 100"), a job's `work_status` + `deleted_at` (HCP's own archive), the `invoiced M/D` tag Harmon puts on a job when the invoice goes to accounting, dates on everything.

**`lib/hcp-disposition.js`** (pure, 17 tests) turns them into three things the import writes (rules in `docs/migration.md` → *What is active*; decisions Tim + Harmon, 2026-10-02): **`Archived__c`** — a plain checkbox Tim adds in Setup on `Sundial_Customer__c` / `Sundial_Estimate__c` / `Sundial_Service_Job__c` (the import refuses to run until the three exist; `sql/2026-10-02_archived.sql` gives the cache its `archived` column). Jobs: cancelled; complete + paid or $0; complete + unpaid **and tagged invoiced** (the untagged ~45 stay visible as Invoiced for the office to check); **stale** — scheduled > 90 days back and never started, or needs-scheduling untouched 90 days (`--stale-days`, default 90), listed in `stale-jobs.csv` for Monday with the status untouched and a line in `Office_Notes__c`. The reason sits next to the flag on every object: jobs `Office_Notes__c`, standalone estimates `Internal_Notes__c`, customers the trailing line of `Description__c` (the job and estimate pages now show those two fields — `Internal_Notes__c` joined `ESTIMATE_SELECT` for it). Estimates: converted / cancelled / declined / expired / untouched 90 days. Customers: **every job-less customer — a Lead by the import's `Status__c` rule — is archived, open HCP lead or not** (Harmon's 11th-hour ask the same evening: Sundial opens with a clean Lead / Opportunity pipeline; `--keep-leads` restores the softer rule); a customer with jobs is archived when nothing is open and nothing happened in 90 days — created / refreshed customers only, never a linked Sales record (the dry run counts Sales's linked Leads / Opportunities for Tim). **Real stages** — an open lead's `pipeline_status` maps to the stage it means (First / Second / Third Contact → Contact Attempt Made with `Call_Attempts__c`; Waiting on Customer; Waiting on Service/Quote → In Progress; On Hold → On Hold once the org has it), the lead's HCP job type → `Service_Request_Type__c` when the org has the value; won → Resolved · Job Created / Estimate Created (dated from the job); lost → Closed · Lost (Not Interested until the org has it). A "New" the first run left is cleared on a refresh when HCP has no open lead. `picklist-gaps.csv` lists every value the org lacks, with counts, for Tim to add. **The option-id bug:** a job's `original_estimate_id` is the estimate's OPTION id (`est_…`), the estimate's own id is `csr_…` — 0 of 77 ever matched, so 69 converted quotes came in as live standalone Approved estimates. `claimedEstimates()` walks the option ids back; those estimates are their own archived record ("converted to HCP job #…") and the job keeps `job:{id}:estimate` (the 09-28 run gave every job that one, with its lines — a job never has two). On the 2026-09-26 pull: 209 of 2,222 jobs, 64 of 272 estimates, 864 of ~9,600 customers stay visible.

**The lists** (harmon-crm): a blank stage is no longer "open" (`isOpenStage`), "No stage" is its own filter and the board shows that column only for it / All stages; every Service list and board hides archived rows until **Show archived** (count in the label); search never hides them; an Archived tag on rows and cards; **Archive / Unarchive** on the customer, job and estimate pages (the generic record PATCH). **`resolveCustomer`** in the estimate Lambda un-archives a customer a popup reuses (New Estimate / New Job / Add to Service), describe-guarded, read-before-write. Tests: core lib 17 + 11, import e2e 1 (re-run clears New, keeps Sales's stage, re-stamps HCP's), estimate 51; portal 266.

## 2026-10-01 — Events on the board (no job), cancelled calls off it, the email box off by default, the week's invoices as a CSV

**Events.** Harmon wanted meetings / trainings / warehouse days on the schedule, assignable to techs, clocked like a call, and on payroll as a "job" called Event — without a new object. Done on `Sundial_Service_Call__c`: `Visit_Type__c` gains `Event`, two new fields `Event_Name__c` / `Event_Details__c` (`salesforce/service-events-2026-10-01`, 3 fields + a permission set; `sql/2026-10-01_service_events.sql` for the cache), `POST /service/events` makes one call per attending tech. `callToBoard` dresses an event as a job (`jobNumber "Event"`, the name as the customer, the details as the issue) so every card, list and phone page already renders it; `day.js` `callSubject()` groups it on payroll and the timecard as Event / name; `checklistFor` is trivially complete for an event. The board Lambda strips the two fields from every SELECT until the org has them (one refusal, remembered). **Cancelled calls are off the board** — the board query excludes them (they remain on the job page and in the activity). **Emails:** verified that a board drag never sends `notifyCustomer` (pinned in both test suites); the Schedule and Reschedule dialogs' email boxes now default off. **Invoice export:** `GET /service/invoices/report?from&to` — every invoice issued in a date range with the job's details and totals; the Invoices tab's **Export week (CSV)** (a Mon–Sun picker like payroll) builds the file for accounting until Acumatica carries invoices. `wire-service-board-routes.ps1` adds `/service/events`, `wire-service-estimate-routes.ps1` adds `/service/invoices/report`. Board 29, estimate 51.

## 2026-09-30 (evening) — The invoiced estimate can be reopened (with a copy of the invoice kept); Download PDF; the job's status on the call card; re-open a Complete call from the board

**Unlock.** `POST /service/estimates/{id}/unlock` (invoice.js): renders the live invoice as it stands to `SUNDIAL/{jobId}/{INV}-before-edit-{stamp}.pdf` (Files row, category Invoice), then the estimate goes back to Approved / Sent / Draft by the void rule so every edit route works; the invoice and the job are untouched — a changed total is still void + re-issue. If the copy cannot be stored the estimate stays locked. The portal's lock banner gains **Edit anyway…** → an in-place warning naming what happens → **Save a copy of the invoice and edit**. `wire-service-estimate-routes.ps1` adds `unlock`. Estimate suite 49. **Download PDF** on the invoice card: fetched as a blob and saved under the invoice number (a new tab if the bucket refuses the script). **Job status** on the call card beside the call's, and the hover card's row relabelled "Job status" (it was "Service stage", which read as the customer's pipeline). **Re-open from the board**: the progress buttons stay on a Complete / No-Show call — Re-open (In Progress), Back to Scheduled, Complete / No-show as apply; `patchCall` now settles the job with the `reopened` trigger when In Progress comes from Complete / No-Show, the same rule the phone's reopen uses.

## 2026-09-30 (night) — The demo tenant's tooling: a read-only org probe and a seed script (nothing run against the org yet)

Two scripts for the `conops-demo` tenant (the Constructive Operations marketing demo; its portal is the new `conops-demo` repo, a scrubbed copy of harmon-crm). **`scripts/probe-demo-prereqs.mjs`** — read-only: describes every Sundial object (fields, createable, required, picklists with their dependencies decoded), counts records per tenant, and records the KEY NAMES (never a value) of the Twilio / brand / Stripe / Service Club secrets and the Supabase tables' columns, into git-ignored `migration/demo/probe.json`. Run 2026-09-30: one tenant (`harmon`); `Sundial_Roofing__c.Stage__c` still holds only `Stage 1` (the roofing-revamp stages are not deployed); `sundial/twilio` has no `tenantNumbers`; Stripe and Service Club secrets are already in the `tenants` shape. **`scripts/seed-demo-tenant.mjs`** (+ `scripts/demo-seed/`, `docs/demo-tenant-seed.md`) — creates the tenant, 3 dealers, 11 logins (`tim+demo-<firstname>@constructiveoperations.com`, passwords in Secrets Manager `sundial/demo-users`), 100 customers, 50 solar projects across the live stage list, 10 roofing jobs, a 28-item price book, 51 estimates / 45 jobs / ~95 calls / invoices / payments / tech days, plus Supabase rows (comments, activity, texts, bell items) and optional sample PDFs. Entirely fictional: `555-01xx` phones, `example.com` emails, invented dealers and reps, round made-up budget rates. Dry run by default; `--apply` writes; live preflight against describe before any write; canary on the first record of every object AND of every Customer / Solar stage; resumable through `migration/demo/id-map.json` (a second copy of the run's anchor and seed is kept in the secret); refuses the primary tenant; `--freshen` re-anchors the dispatch board and payroll to the current week before a demo. The integration user cannot delete most Service objects, so removal is an admin Data Loader job (documented). Tested offline only, against a fake org built from the probe (59 seed tests; suite 1249 with D-078) — the real Salesforce / Supabase / Secrets Manager / S3 calls have never run. **Order matters: deploy the D-078 guards first, then seed.**

**The demo portal's address is `https://sundial.constructiveoperations.com`** (Tim's own domain, a Vercel custom domain). A custom domain is refused by the CORS allowlist until it is named, so the origin was added to all six copies (`lib/http.js` and the inline lists in `sundial-auth-proxy`, `sundial-sf-query`, `sundial-sf-update`, `sundial-aurora-push`, `sundial-acumatica-push`); new `lib/http.test.js` pins the allowed and refused origins and fails if an inline copy drifts from `lib/http.js`. Nothing changes for Harmon's origin. The redeploy list grows from eleven to nineteen functions (every Lambda a browser calls); suite 1252.

## 2026-09-30 (later) — Photos can be deleted, the summary is written from the phone, the Service menu stays put, overlapping calls sit side by side

**Delete a photo** (both apps): `DELETE /service/tech/calls/{id}/photos?key=` for a tech's own call (also used from the phone's job page for the tech's own visits) and `DELETE /service/jobs/{id}/photos?key=` for the office (any photo on the job). One `removePhoto()` in `tech.js`: S3 object, `sundial_file_metadata` row, the call's `Photos_Count__c` recounted, `service_photo_deleted` logged with who / which. Keys are checked against the folder (`KEY_INVALID` for anything outside it or with `..`). The phone gets a two-tap confirm on the tile (`PhotoTile`), the desktop card a hover trash + in-place confirm, both gated on the action. **Summary of work from the phone**: `POST /service/tech/jobs/{id}/summary` writes `Customer_Summary__c` (a tech with a call on the job, or the office); `SummarySection` on the tech job page. `JOB_SELECT` gained the field. Board 27 (+1). **Service menu** (`ServiceTabs`) now on the job, estimate and customer detail pages. **Overlaps**: the day view lays each tech column out with the phone's `layoutDay` (side by side, a lone call full width); the week cell puts an overlap cluster in one row (`layoutDay` now labels clusters). `wire-service-tech-routes.ps1` adds the DELETEs and `/summary`.

## 2026-09-30 — Who is on the dispatch board (and in what order); one call on the clock at a time; an Admin field manager keeps the phone

**The board's columns are a setting, not a side effect of the access level.** Two fields on `Sundial_User__c` (`salesforce/dispatch-board-2026-09-30`: `Dispatch_Board__c`, `Dispatch_Order__c`), edited in Settings → Manage users (the user-admin Lambda lists / creates / patches `dispatchBoard` + `dispatchOrder`, `dispatchFields:false` while the package is missing, `400 DISPATCH_FIELDS_MISSING` on a write that names them early). `pickTechs()`: once any active user is ticked, the columns are exactly the ticked users in order (blank order after the numbered); nobody ticked → the old Technician-or-Service rule; `loadTechs` falls back to the old SELECT when the org lacks the fields. Harmon's ask: Gabe King and Dalton Butts off (they left), Beth Butts and Heather Spray off (office), a "Harmon Subcontractors" placeholder on, order Larry · Jake · Vincent · Chad · Derrick · Mario · Subcontractors. The same list feeds the phone's Schedule, payroll and the map. Board 26, user-admin 50 (+3).

**One call on the clock at a time.** The phone had been closing the previous call's clock when the tech tapped "on my way" / "clock in" on the next one — a convenience Harmon now wants refused outright. `tech.js` `onTheClockElsewhere()`: En Route and In Progress answer `409 CLOCKED_IN_ELSEWHERE { other }` while the tech has another call In Progress with an open interval; a call he was merely en route to still closes and goes back to Scheduled. `GET /service/tech/calls/{id}` carries `onTheClock` so the app greys the two buttons with a link to the blocking call before the tap; a stale tap shows the server's words and re-reads. The office can still close a forgotten clock from the board.

**Larry as an Admin.** Nothing to change on the backend: `service.tech.self` / `service.tech.read` already admit tenant scope, `actingTech` resolves the caller's own `Sundial_User__c`, and the board seat is now the checkbox. Portal: Settings gear → **Field app (phone view)**; the phone's More sheet → **Office view (desktop)** for an office login; `ProtectedRoute` → `LoginPage` now returns to the path that was asked for, so the Home-Screen app (start URL `/tech`) lands in the tech app after sign-in instead of on the dashboard.

**Request types from the org.** The New Customer popup and the Customers filter listed a hardcoded `SERVICE_REQUEST_TYPES`; they now read `Service_Request_Type__c`'s active values from the describe (`useActivePicklistValues`), the built-in list standing in until it answers. The detail page's edit already did.

## 2026-09-29 (night) — The primary-tenant rule: a second tenant on the same Lambdas can no longer reach Harmon's integrations, phone line, name or portal address (D-078)

Branch `feature/primary-tenant-guards`, not deployed. A demo tenant (`conops-demo`) is about to be added on the SAME Lambdas, Salesforce org and Supabase project as Harmon. Records were already isolated by `Client__c`; what was not is everything that exists as one value — and every one of those values is Harmon's. The rule (`lib/tenant-guard.js`): a single-credential integration and an un-keyed fallback serve the **primary tenant** (`SUNDIAL_PRIMARY_TENANT`, default `harmon`) and nobody else; any other tenant needs its own per-slug entry or that integration's `SUNDIAL_<NAME>_TENANTS`, and otherwise gets a clean refusal. A missing slug is never the primary tenant.

**Guarded integrations.** `sundial-acumatica-push`, `sundial-acumatica-budget-push` (the push route, `attributes-sync`, and the worker that runs the commission-PO stage) and `sundial-aurora-push` answer `403 INTEGRATION_NOT_ENABLED` right after identity, before any Salesforce read or external call. `sundial-welcome-call` has no caller, so it reads `Client__r.Name` on the SELECT it already makes and skips a record whose tenant is not enabled — no Retell call, nothing written to the record.

**Narrowed fallbacks.** The shared texting line is the primary tenant's and `defaultTenant`'s (either — see the review follow-ups below): another tenant without `tenantNumbers[slug]` gets "texting isn't set up" instead of sending from a line whose replies ring Harmon's office. A flat `sundial/stripe` or `sundial/service-club` secret serves the primary tenant only (production already uses the `tenants` shape). `SERVICE_BRAND_NAME` names the primary tenant only.

**A tenant's own addresses and name.** `sundial/brand` gains `portalUrl` and `publicUrl` (https only, the tenant's own block only); `lib/tenant-settings.js` hands the primary tenant exactly what its Lambda computed before — without reading the secret — and any other tenant its block's value or null. Converted: invites and resends (`sundial-user-admin`), forgot password (`sundial-auth-proxy`: a request from Harmon's own portal is untouched; any other origin looks up the login's tenant first), @-mention emails (`sundial-comment-notify`: the slug comes off the cache row the label already reads), the estimate / invoice / report / card / club links and Stripe return URLs (`sundial-service-estimate`, `sundial-service-public`), appointment emails and the "on my way" text (`sundial-service-board`). No address → `PORTAL_URL_NOT_CONFIGURED`, or the message goes without a link; password-mode user creation needs none.

**One email = one login = one tenant.** `POST /admin/users` refuses (`409 EMAIL_IN_USE_OTHER_TENANT`) to reuse a login that is linked to a user record in another tenant — `resolveIdentity` picks by `Supabase_User_Id__c` with `LIMIT 1`, so a login in two tenants would land in either. `GET /auth/me` now returns `tenant.slug` so a portal build can check who signed in.

**Found on the way.** `sundial-service-public` was not on the list: its Stripe Checkout sent customers back to `SERVICE_PUBLIC_BASE_URL` and named `SERVICE_BRAND_NAME` on Stripe's page — converted. `sundial-comment-notify` read the label row by record id alone, so a comment written against another tenant's record id would have put that tenant's customer name in a subject line — the row is now ignored when it belongs to a different tenant. `lib/notify.js` needed no change: notification URLs are relative portal paths (`absoluteUrl()` has no caller). `sundial-notify` and `sundial-sms` carry no address or name of their own. Still open: a PENDING invite in another tenant is re-issued by Supabase rather than refused (the "already registered" reuse path never runs for it) — see TASKS.md. *(2026-09-30: closed for a non-primary caller; see the review follow-ups below.)*

**Review follow-ups (2026-09-30, same branch) — where the first draft could have cost Harmon something, Harmon now wins.** (1) *Forgot password:* without `EMAIL_FROM` every origin gets Supabase's own reset email with the primary redirect again (the draft sent nothing unless the Origin was exactly the primary portal); with SES, the tenant lookup is retried once and a lookup that still fails, a login with no user record or a record with no tenant gets the **primary** link, as before D-078 — only a person positively identified as another tenant's user with no `portalUrl` gets nothing; the lookup prefers an active record, then the oldest; an Origin equal to the in-code default address counts as the primary portal even if `PORTAL_BASE_URL` differs. (2) *User admin:* resend-invite refuses (`409 EMAIL_IN_USE_OTHER_TENANT`) to re-point a record at a login that belongs to another tenant's user; user records with no tenant are ignored by the check (no false 409 for Harmon); a NON-primary tenant is refused up front, on create and resend, when another tenant already has a user record with that email — the pending-invite gap, closed from the demo side only so Harmon's create path keeps its single query. (3) *Texting:* the shared line may be used by the primary tenant AND `defaultTenant` (either), so a mis-set `defaultTenant` / `SMS_DEFAULT_TENANT` can never switch off Harmon's texts. (4) *Public pages:* when the brand cannot be loaded, `SERVICE_BRAND_NAME` is printed only for a tenant known to be the primary one; if the tenant lookup itself failed the page prints no name. (5) *Recorded:* the tenant slug is now load-bearing for integrations and fallbacks — never rename a `Sundial_Tenant__c.Name` without setting `SUNDIAL_PRIMARY_TENANT` / re-keying the per-slug secrets; three more "not solved" items in D-078 (`sundial-aurora-inbound`'s lookup and its own slug knob, the Supabase-native email fallback's Site URL, the shared Google Maps key). Tests 1190.

**For Harmon nothing changes:** no new Secrets Manager read and no new Salesforce query on its paths, the same responses, emails and links (tests pin each). Tests 1181 (was 1113), every function still bundles. Deploy (eleven functions, from the esbuild metafiles): `sundial-acumatica-budget-push`, `sundial-acumatica-push`, `sundial-aurora-push`, `sundial-auth-proxy`, `sundial-comment-notify`, `sundial-service-board`, `sundial-service-estimate`, `sundial-service-public`, `sundial-sms`, `sundial-user-admin`, `sundial-welcome-call`.

## 2026-09-29 (evening) — The Cool Down's leads arrive by webhook; TCD gets a 6 AM report (D-077)

New Lambda `sundial-lead-intake` (branch `feature/tcd-lead-intake`, not deployed). **Intake:** `POST /webhooks/leads/tcd/{token}` creates a `Sundial_Customer__c` from TCD's web form. There is no authentication: the only guard is the URL slug, compared constant-time to `sundial/lead-webhooks`. A wrong or missing slug is a bare 404 with an empty body, and the tenant is pinned in the secret. The record is a Lead / `New` (Stage read from describe's dependent picklist) / Solar / Lead Source `TCD`, with `Lead_Date__c` today in Arizona and the payload block in `Outreach_Notes__c`. The same email (or phone, when there is no email) within 30 days returns `duplicate: true`. Its cache row is written at once through the new `lib/cache-row.js`, the sf-query mapper moved into `lib/` (sf-query and cache-sync are not switched over yet; `lib/cache-row.test.js` pins the copies together).

**Report:** EventBridge `sundial-tcd-daily-report` at 13:00 UTC (6:00 AM Arizona) emails TCD a cumulative CSV of every TCD lead since `TCD_REPORT_SINCE`: 11 columns, BOM + CRLF, header-only when there are no rows. `dryRun` returns the CSV instead of sending it. Test records (`Last_Name__c` / `Name` starting `ZZ`) are excluded in the query; the clause was checked read-only against the live org. The wiring script creates the rule DISABLED and enables it only on the prod-deploy "y".

**Found in the org (describe, 2026-09-29):** the spec's `Email__c` / `Phone__c` / `Zip_Code__c` do not exist; the portal's fields are `Primary_Email__c` / `Primary_Phone__c` / `Postal_Code__c`. `TCD` was already a Lead Source value. `Install_Complete__c` is a Date and is the install column. "Appointment Disposition" uses the existing `Appointment_Outcome__c` instead of a new field. 23 new tests; full suite green.

## 2026-09-29 (later) — Calls come off the schedule; search finds phones, emails and addresses; the "New" stage is cleared

**Off the schedule.** `POST /service/calls/{id}/unschedule` on the board Lambda: a Scheduled / En Route call loses its window and goes back to `Unscheduled` — its own dashed tray card, tech kept, so a drop puts it back. Not a cancel (no reason, nothing closes); a started, Complete, Cancelled or No-Show call is refused (409). The job settles through `settleJobStatus` with the new trigger `unscheduled` (same rule as a cancel: last open call gone → Ready to Schedule); the tech hears "taken off your board". Route in `wire-service-board-routes.ps1`. Board suite 26 (+1). Portal: drag a board block onto the Unscheduled tray, or **Remove from schedule** on the call card; dragging between slots / days / techs already moved the time (PATCH) and is unchanged.

**Search.** The Service module's boxes promised phone / email / address but `sundial-sf-query` searched name columns only. `SEARCH_FIELDS` now covers email, primary + alternate phone, street, city and ZIP on `customer`, and the address / phone / email snapshots on `estimate` and `job`; the sanitizer keeps `@ + _ # /`; a term of 7+ digits also matches the phone columns on `%602%555%0100%` (`phonePattern()`), so `6025550100` finds `(602) 555-0100`. Same on the live SOQL path. `search.test.js` (2). The global search, every tab's box and the New Estimate / New Job customer picker all go through the same route, so one deploy fixes them all.

**Service Stage "New".** The HCP import stamped ~7,400 stage-less service customers `New`, which filled the Service board and list. `lib/hcp-import.js` no longer writes `New` — a customer without a job gets no stage, and an open HCP lead gets none either (Closed / Estimate Created still land); `scripts/clear-new-service-stage.mjs --tenant harmon` lists them, writes the DataLoader CSV (`Id, Service_Stage__c` blank; "Insert null values"), and with `--apply` blanks them through the API — canary first, then batches of 200 by `Id`. `POST /service/customers` (the office's own Add to Service) still opens at `New` on purpose. Also: the job page's "Coming next on this page" box is gone.

## 2026-09-29 — The phone's Inbox, Schedule and Timecard

Two read-only routes on the board Lambda: `GET /service/tech/schedule?date=` (every tech's calls that day, `service.tech.read`) and `GET /service/tech/timecard?week=` (the caller's own week — `buildPayroll` for one tech plus one line per clock interval, `corrected` when the office edited it, `service.tech.self`). Wire script `scripts/wire-service-tech-routes.ps1` gained the two resources. Board suite 25 (+1).

## 2026-09-29 — Live switch: a restricted live key read as "test"

Tim's first live-key attempt showed a "Stripe test mode" badge and an Invalid-API-Key error. Two separate things. (1) `stripeConfigFor` decided the mode with `startsWith("sk_live_")`, so the **restricted** live key the runbook asks for (`rk_live_…`) counted as test — the badge lied, and worse, every live webhook event would have been logged `ignored` as a livemode mismatch. Now `/^(sk|rk)_live_/`, and both secrets are trimmed (a trailing space or newline pasted into Secrets Manager went to Stripe verbatim). (2) "Invalid API Key provided" is Stripe not recognising the key string at all — a paste that lost or gained a character, or a key rolled since; the runbook now says how to tell that apart from a permissions error. `lib/stripe.test.js` pins both.

## 2026-09-28 (evening) — A card over the phone, the Admin charge, pay links on the bill (D-072 amendment 11)

Ahead of the live-key switch. `stripe.js` grew the office's side of the card on file: `GET /service/jobs/{id}/card` reads the default card from Stripe (brand / last 4 / expiry — the job's flag is corrected to match), `POST …/card-session` is a Stripe Checkout in setup mode the office opens in a new tab to type the card the customer reads out (the no-Stripe.js rule holds — the number lands on Stripe's page, not ours), `POST …/card-link` texts or emails the estimate page (its token minted on first use by `money.customerLinkFor`), and `POST …/charge` charges any amount up to what is owed — `chargeCard()` generalises the balance charge: before an invoice a Deposit on the job, after one a Payment through `settleMoney`; Pending row first, confirm second, a decline is a Failed row in Stripe's words. Charging a stored card is `service.card.charge`, the second level-gated action (Admin / Executive): the invoice-balance charge and the issue-time tick moved under it too (the invoice still issues; the tick just says "Admin action"). The public page offers "Keep a card on file" as soon as a job exists (a quick-created job's estimate is a Draft). The invoice PDF and email carry "Pay this invoice" / "Pay $X online" while the customer owes money; the estimate email says a card can be kept on the page. `docs/integrations/stripe.md` gained the **Going LIVE** section (the three values that change, the live webhook, the club's live products, the one-dollar proof). Tests: estimate 49 (+1 end-to-end office flow), public 8, access 178.

## 2026-09-28 — The day clock, Time Outside Calls, the payroll report, the dispatch map (D-076)

Harmon pays techs for the day, not only the call minutes, so the per-call clock (D-072 am. 7) gets a day around it. `Sundial_Tech_Day__c` (`salesforce/tech-day-2026-09-28/`) is one row per tech per day with an append-only `Day_Log__c` — the same idempotent, tap-time-carrying discipline as `Clock_Intervals__c`; `lambdas/sundial-service-board/day.js` owns it: `POST /service/tech/day/start|end|note`. Two rules Tim chose: a call clock-in starts the day by itself (`days.autoStart` after the call's write, best-effort), and "clock out for the day" is `409 DAY_CALL_OPEN` while a call is on the clock. The end takes the tech's note on the house hours. `GET /service/payroll?week=` (Mon–Sun) is arithmetic over the calls' clock logs and the day rows — `buildPayroll()`: hours by job (an interval belongs to the local day it started on, clipped to the week), Time Outside Calls = the day's span minus the union of its call intervals, decimal hours over the minutes, a forgotten clock-out ending at the last call clock-out and flagged, call time without a day flagged. Nothing is stored, so a board correction is on the report at once. It is the first level-gated action: `service.payroll.read` needs tenant scope AND Admin / Executive (`ACTION_LEVELS` in `lib/access.js`; `ctx()` now carries the level; a Manager is 403). `GET /service/techs/locations` gives the dispatch map each tech's newest GPS-bearing clock event (call or day) in 14 days — last clocked, never tracking. Wire script `scripts/wire-tech-day-routes.ps1`. Tests: board 24 (the phone flow end to end: auto-start, the refusal naming the job, the note, the replay, the Manager's 403, the map's list), access +1.

## 2026-09-25 (evening) — "Larry can't see Monday": a duplicate field in the tech-day query, since drop14

The red box on Larry's phone was a 500 from `GET /service/tech/day` — for every tech, every day, since the dispatch-board Lambda was deployed with the hover card on 2026-09-23. That change added `Sundial_Service_Job__r.Issue_Description__c` to the board's shared `CALL_SELECT`; the tech route's query is `CALL_SELECT` **plus** `TECH_CALL_EXTRA`, which already named the same field, and Salesforce refuses a SOQL that selects a field twice. The board and the tech Jobs list run different queries, so they kept working, and the fake Salesforce in the tests does not mind a duplicate, so the suite stayed green. Found with two new read-only scripts: `scripts/diagnose-tech-visibility.mjs` (the login → user link, Active, tenant, the profile row, every call that day, the day query per candidate user — all fine) and `scripts/probe-tech-day.mjs` (signs in as the ZZ test tech and calls the live routes as the phone does: `/auth/me` 200, `/service/tech/day` **500**, `/service/tech/jobs` 200; `--local` runs this repo's handler against the live org to print the real error). Fix: the field is named once; a test asserts every tech SELECT (and the combination) has no duplicate; the route error log carries the stack. Alongside it, the day route now also returns `next` — the tech's next day with work (`{ date, start, count }`, cancelled calls excluded) — and the Today page's empty state becomes "Next: Monday, September 28 · 3 calls", one tap. The other test call that day (SC-00019) is Cancelled, which is why it does not show. Also the HCP pull: a 400 on a child endpoint is that record's answer, not the endpoint's (Harmon: 356 × 400 on `/appointments` for jobs with no schedule had switched the endpoint off after 20 in a row, leaving 372 jobs without their appointments); refused / missing children are re-read on the next run; every 429 slows the whole run down a notch for good. Tests: board 21, portal +2 (TechTodayPage).

## 2026-09-25 (later) — Housecall Pro: the import, and Leads

The pull became an import the same day. `salesforce/hcp-migration-2026-09-25/` puts `HCP_Id__c` (Text 64, external id, unique) on the seven objects the migration writes, `lib/salesforce.js` gained `sfUpsertMany` (the sObject Collections upsert, 200 rows a call — ~27,000 rows in ~140 calls instead of hours), and `lib/hcp-import.js` holds every decision as a pure function: the customer match (HCP id first, then exact email, then normalised street + zip; a different email at a matching address, or two hits, is created new and written to `review.csv` — never guessed), the three customer write modes (create / refresh a customer the import made / fill only the blanks of a customer Sales already had, unioning `Customer_Type__c` with Service), leads as pipeline entries on the hub record (`Service_Stage__c` from `lost_at` / conversions / status), the approved-else-first estimate option, job status from HCP's `work_status` + the invoices' paid state, one call per tech per appointment with Arizona's fixed −07:00, invoices from the list record, payments and refunds as rows. `scripts/hcp-import.mjs` does the reading and writing: dry run by default (counts, `review.csv`, `tech-map.template.csv`), `--apply` writes canary-first (one record alone, read back, an update's untouched fields compared) then in batches, `--limit` for a trial, `id-map.json` remembers which customers it created so a re-run refreshes those and only fills blanks on the linked ones — the go-live delta is "pull again, import again". Tim's second probe found HCP's Leads (799: `number`, `customer`, `address`, `lead_source`, `status`, `pipeline_status`, `tags`, `assigned_employee`, `conversions`, `lost_at`), so `/leads` joined the pull. Also: the probe no longer calls `process.exit()` (a Windows libuv assertion after the useful output). Tests: hcp-import 9, the end-to-end import 1 (mocked Salesforce), pull 6.

## 2026-09-25 — Housecall Pro: the API pull behind the exports

Harmon's HCP exports (customers, estimates, jobs, invoices) are header rows only. The MAX-plan API reaches what sits underneath — the line items, the job notes, each visit with its techs, the invoice payments — and `scripts/hcp-pull.mjs` pulls it: `--probe` first (one page of everything plus one record's children; prints status + field names, writes `probe-report.json` with no customer data), then a resumable full pull into git-ignored `migration/hcp/` (`raw/` JSON per list and per job / estimate / invoice, `csv/` for Excel, `SUMMARY.txt`). `lib/hcp-api.js` is the read client — `Authorization: Token` with a one-time Bearer fallback, `page`/`page_size`, Retry-After / backoff, a child endpoint given up on after twenty refusals, cents → dollars in the CSVs. The key lives in Secrets Manager `sundial/hcp`. Tim ran the probe the same day (9,505 customers · 2,220 jobs · 269 estimates · 2,074 invoices): job line items, appointments (`dispatched_employees_ids` — names joined from the employee list) and estimate option line items answer; the invoice LIST already carries items, taxes, discounts, payments and refunds; `/jobs/{id}/notes` and `/invoices/{id}` are 404s, so the script stopped asking for them (≈ 5,000 requests, ~20 min) and gained `invoice-line-items.csv`. What the API cannot give: the photos / attachments (it only *adds* them) and the job notes feed — `docs/migration.md` lays out the two routes (HCP support export; the signed-in web app after a reconnaissance pass) and the import mapping onto D-072's objects. Tests: `lib/hcp-api.test.js` 5, `scripts/hcp-pull.test.js` 1 (probe → pull → resume → refresh against a fake HCP).

## 2026-09-24 — The brand on every customer document: logo, terms and the Service Club

The estimate, the invoice and the job report — hosted page and PDF — now carry the
tenant's identity from Secrets Manager `sundial/brand` (`lib/brand.js`, keyed by tenant
slug, cached five minutes; nothing Harmon-specific in code): the **logo** (shown by URL on
the page, embedded in the PDF from bytes the loader fetches once and keeps a day — a
failed fetch prints the company name instead), the tagline / address / phone / license
lines, and a footer block with **Terms & Conditions** and **Solar Service Club**, each a
label, a line of copy (the tenant's, else a generic default) and the link. One
`brandBlock()` in `lib/estimate-document.js` feeds all three builders; `drawLogo()` +
`footerLinkLines()` in `lib/estimate-pdf.js` serve both PDF painters. The estimate Lambda
warms the brand per request so `brandFor(ctx)` stays synchronous for its callers; the
public Lambda resolves the slug from the record's tenant. Tests: brand 5, estimate-pdf 5,
estimate 48 (an end-to-end: secret → logo on the preview and in the sent PDF), public 8.

## 2026-09-23 (later) — Dispatch board: the invoice border and a real hover card

Harmon's ask: see the job's money on the board without opening it, and more on hover.
`sundial-service-board`: the call select carries the job's `Issue_Description__c` and
`Payment_Status__c`; the board read looks up the live (non-void) invoice per job in the
window in one query; `invoiceStateFor()` turns job status / payment status / invoice
status into `not_invoiced` · `invoiced` · `sent` · `paid` (`BoardCall.invoiceState`, plus
`invoiceStatus`, `paymentStatus`, `issueDescription`). Board suite 21. Portal: the card's
border is the money (red / amber / green, `callCardInfo.ts`), the fill stays the call's
status; `CallHoverCard` replaces the browser's plain `title` tooltip — customer, job # ·
call #, call status, the job's stage (`jobStatus`), the invoice in words, time + tech,
address, the phone as a tel: link, and the issue's first line with "more" for the rest;
fixed-positioned from the card so the day grid's absolutely placed blocks are untouched.
Tests: hover card 5, portal 222.

## 2026-09-23 — The Customer in the Service module: its own tab, list, board and page (D-075)

Harmon's ask: the Customer as the **pre-estimate record** for Service — every call and
email lands there, stays a Lead until an estimate is warranted, is assigned to a person
in any department, and is tracked open / unresolved. The Sales page (the whole solar
pipeline) stays untouched. Built from the layout schema `docs/service-customer-layout.md`,
written first from the full field dump. **Salesforce:** four fields —
`Service_Stage__c` (the board: New → Contact Attempt Made → In Progress → Waiting on
Customer → Waiting on Other Department → Estimate Created → Resolved → Closed),
`Service_Request_Type__c`, `Service_Resolution__c`, `Service_Resolved_Date__c` — in
`salesforce/service-customer-2026-09-23/` with the permission set; `Stage__c` and
`Status__c` are left as they are. Everything else on the page is an existing field.
**Cache:** `sql/2026-09-23_service_customer.sql` adds the ten customer-cache columns the
list reads (the four + `assigned_to_sf_id`, dates, `description`); one full customer
resync. **Backend:** `sundial-sf-query` gains `?op=includes` (a multi-select membership
filter, cache + live + skipped by the shadow count; `includes.test.js`, 2) so the Service
list is the customers tagged Service; `sundial-service-estimate` gains
`POST /service/customers` (the popups' select-or-create, then `Service_Stage__c = New`
without overwriting a stage, plus the typed request — every Service field
describe-guarded; estimate suite 47) and `scripts/wire-service-customers-route.ps1`.
**Portal:** Service → **Customers** tab: `ServiceCustomersPage` (table / board by Service
stage; filters stage — default open — / assignee incl. "mine" and unassigned / status /
request type; search across the whole hub with "Not in Service yet" on an untagged row;
New Customer / New Estimate / New Job), `NewServiceCustomerModal` (the picker + the
request), `ServiceCustomerDetailPage` (header with Status + Service stage chips, the
member badge, DNC warnings, phone / email / maps links, the assignee's NAME, the
follow-up with overdue in red; **Create Estimate / Create Job** with the customer
pre-picked; **Add to Service** on an untagged customer; four side tabs from
`src/config/service-customer-config.ts` — Request, Contact, Property, System & Accounts —
plus Files; the persistent Comments panel; the related bar now with Estimates).
Tests: helpers 7, list 3, page 4; portal 215/215.

## 2026-09-22 (later) — The PDF attachment that would not open; the job from the tech's call; address lookup on customer create

Three from Tim's list. **The attachment:** every estimate / invoice / job-report email
carried a "PDF" a few KB long that no viewer would open. The bytes left the Lambda
intact (S3's copy was fine, the SDK base64-encodes `RawContent`); the SES v2 API
reference says an attachment's `ContentTransferEncoding` defaults to `BASE64`, and it
does not — SES applies `SEVEN_BIT` when the field is omitted and builds the MIME part as
7-bit text, so every byte above 0x7F became U+FFFD and every LF a CRLF (the delivered
`EST-00002-v1.pdf` showed exactly that). `lib/email.js` → `buildAttachments()` now
declares `BASE64` on every attachment; `lib/email.test.js` (new, 4) runs the real SDK
serializer against a capturing transport and pins that the declaration is there and
the bytes round-trip. One deploy of `sundial-service-estimate` fixes all three sends.
**The tech app:** the job number on the call page is a link and there is an explicit
"Open the job" under Directions / phone (`/tech/jobs/{id}` already existed; there was no
way to it from a call). **Address lookup** (Harmon's ask): `address.js` in the estimate
Lambda proxies Google Places API (New) — `GET /service/address/suggest` and
`GET /service/address/place/{placeId}`, key from `sundial/google-maps` server-side like
Street View, one Google session per address entry, US-only, optional territory bias in
the secret; `scripts/wire-address-lookup-routes.ps1`. Portal: `AddressLookup` replaces
the Street box in the New Estimate / New Job popup's "New customer" form — suggestions
as the office types, a pick fills street / city / state / ZIP, "unconfigured" makes it a
plain box, Google down keeps what was typed. Tests: estimate 46, email 4, portal 201.
Console step for Tim: enable **Places API (New)** on the key's Google Cloud project.

## 2026-09-22 — Invite and reset links that survive mail scanners; resend from Manage Users; forgot-password by Sundial

The "invite links arrive expired within minutes" report: the link was Supabase's
`/auth/v1/verify`, which spends the one-time token on a GET, and Microsoft's Safe Links
opens every link in a message minutes after delivery. The dashboard template that had
been avoiding it had reverted. The link shape now lives in code: `lib/auth-email.js`
mints the link with `auth.admin.generateLink` (Supabase sends nothing) and emails
`/reset-password?token_hash=…&type=invite|recovery` through SES — the page redeems it
only when a person submits a password. `sundial-user-admin` invites this way (fallback
to Supabase's email without `EMAIL_FROM`, logged) and `PATCH /admin/users/{id}
{ resendInvite: true }` re-issues a link — invite for the unfinished, recovery for the
finished — re-pointing `Supabase_User_Id__c` when the login had been deleted, so nothing
is ever deleted in Salesforce to re-invite. `sundial-auth-proxy` gains the public
`POST /auth/forgot` (always 200, per-IP / per-address limiter, SES, Supabase fallback)
and `createHandler(deps)` so it is testable without module mocks;
`scripts/wire-auth-forgot-route.ps1`. Portal: Manage Users "Send invite / Resend link",
the login page's Forgot password → `/auth/forgot` with the old call as fallback.
`sql/2026-09-21_user_delete_rules.sql` lets a login be deleted (comments SET NULL,
mentions CASCADE). Tests: auth-email 5, forgot 5, user-admin pure 9 + handler (+7,
module-mock suite), portal 197.

## 2026-09-21 — Notifications: the bell, browser pop-ups and push, for techs and the office (D-074)

One notifier for the whole backend (`lib/notify.js`): a row in Supabase
`sundial_notifications` (the bell — the browser reads its own rows under RLS and marks
them read), a Realtime broadcast on `user:{profile_id}:notify` (an open tab rings at
once, and shows a native pop-up when it is not in front), and Web Push through `web-push`
to every device the person turned on (VAPID pair in Secrets Manager `sundial/push`,
subscriptions written only by the new `sundial-notify` Lambda from the verified JWT).
Recipients are auth uuids; a call's `Tech__c` is translated through
`profiles.sundial_user_id`. Every emitter names a `dedupeKey`, so a replayed webhook, a
retried sweep or a double tap rings nobody twice. Best-effort throughout — never a reason
to fail the write.

Who hears what (Tim's scope): techs — a call scheduled / moved / taken off / cancelled on
their board (dispatch board + job page), a customer text on a job they are on today
(`sundial-sms` inbound), @-mentions, and the reminders from the `sundial-notify` sweep
(EventBridge every 5 minutes: one hour before each call, tomorrow's calls at 5 pm local);
the office — a tech clocking in / completing / no-show (tech taps only; "on my way" is
deliberately silent) and a call still `Scheduled` 30 minutes past its start, money +
approvals (approved / declined online, deposit / invoice paid, a failed card, club join /
ended / past due / cancellation scheduled), customer messages (inbound texts, website
call-me, online bookings — the club's team emails now ring the bell first), @-mentions
(regardless of the email switch). Each category switches off in
`user_preferences.notify_prefs`; a missing key is ON.

Backend: `lib/notify.js` (+ 6 tests), `lambdas/sundial-notify/index.js` (config /
subscribe / unsubscribe / test + the sweep; 8 tests), `sql/sundial_notifications.sql`,
`notify.self` in `lib/access.js` (every signed-in scope), emitters in the board, tech,
sms, public, stripe, club and comment-notify code, `scripts/wire-notify-routes.ps1`
(routes + the EventBridge rule), runbook `docs/integrations/push-notifications.md`.
Suites: board 20, sms 15, public 8, estimate 45, comment-notify (bell pinned), access 
updated. Portal: `NotificationsProvider`, the header `NotificationBell`, Settings →
Notifications (`NotificationSettingsModal`: push on this device, a test, the audience's
four switches, browser pop-ups) from the gear, the mobile More sheet and the tech app's
More sheet, the tech app's push banner, `public/sw.js` push + click handlers (offline
fallback narrowed to `/tech/*`), `src/lib/push.ts`, `src/lib/notify-api.ts`; the Service
jobs list's **Report** column ("Not sent" once the work is done, the sent date after).
Portal tests 190 (+11). Tim's item 7 from 09-19: there was none.

## 2026-09-19 (later) — The customer's job report + receipt (D-072 amendment 10)

The close-out document, built the way Tim asked: a **Create Report** popup on the job page
where the office picks any photo on the job (grouped by the visit it was taken on), writes
what it shows, "Add another section" — reorder, remove, text-only sections, an optional
opening line, the receipt toggle. Saved as JSON on the job (`Report_Sections__c` + the
send stamps; delta package `salesforce/service-delta-2026-09-19/`, which also carries the
notes fields and `Customer_Type__c`). The header merges the customer / job details and the
Summary of work; the receipt at the end is the invoice document's own rows, totals and
payments — left out when a partner pays. Editable after sending; **Send / Send again**
renders `job-report-{n}.pdf` (pdf-lib with the photos embedded from S3), emails the hosted
link + the PDF (linked instead of attached over 8 MB), texts the link on request through the
same SMS sender the board uses. The customer page is `/report/{token}` (public Lambda
`GET /public/reports/{token}`, sandboxed iframe like the estimate). The job page nudges when a
Paid / Closed / Awaiting-review job has no report sent; nothing sends itself.

Backend: `lib/job-report-document.js` (normalize, photo choices, model, HTML),
`lib/job-report-pdf.js` (photos embedded; a photo that cannot be read leaves a labelled
placeholder), `lambdas/sundial-service-estimate/report.js` (get / save / preview / send),
the public route, `EVENTS.JOB_REPORT_SENT`, S3 `getObject` + `listFiles` deps, the SMS
sender in the estimate Lambda, both wire scripts. The generator emits delta packages for
fields tagged `added=`. Tests: document + PDF 5 (new file), estimate 45 (+1 walking the whole
arc incl. partner payer + text), public 8 (+1). Portal: `JobReportCard`, `JobReportModal`,
`PublicReportPage`, `PreviewModal` reports; tests 176 (+6).

## 2026-09-19 — Six small fixes: GPS for the office, the house + diagnosis on the phone, Customer Type, the job's two notes fields, call notes rolled onto the job

Tim's list after the Service Club shipped (item 7 was cut off in his message — still open).

1. **Where the tech clocked, on the job page.** `callToBoard` now carries `clockLog` (every live
   interval with the phone's GPS at each tap + the geofence tag) and `GET /service/jobs/{id}/calls`
   carries the job's geocode; the portal's Service calls card shows a strip per call — "On the way
   7:58 → Arrived 8:31 → Clocked out 10:02", each tap a map pin, the distance from the house
   ("at the house" / "120 ft away" / "2.3 mi away"), "Geofence verified" or not
   (`CallClockStrip.tsx`, `geo.ts`). Removed intervals stay in the Fix-time dialog.
2. **The house on the phone.** `streetViewUrl` (the job's cached still) rides on the tech's job and
   call views; `HouseImage` sits at the top of both layouts. Not fetched yet → the app asks
   `GET /service/tech/jobs/{id}/street-view` once (new route on the ESTIMATE Lambda, action
   `service.tech.read`, refresh disabled; `wire-service-tech-routes.ps1` wires it).
3. **`Customer_Type__c`** (Tim's multi-select: Solar / Roofing / Commercial / Service). In the
   repo as a customer delta field in `salesforce/service-objects/` (+ FLS in the permission set),
   cache column `customer_type` (`sql/2026-09-19_customer_type_job_notes.sql`). Sales → New
   Customer shows it, defaulted to Solar, and `sundial-sf-update` defaults Solar server-side when
   the body is silent (describe-guarded). The Service module's `resolveCustomer` (New Estimate /
   New Job / Service Club join) sets `Service` on a new customer and union-adds it on an existing
   one — same picklist-guarded path as `Requested_Project_Types__c`. Tech app Customers list:
   chips All / Solar / Roofing / Commercial / Service (`?type=`, SOQL `INCLUDES`), the type on
   each row.
4. **Initial remote diagnosis on the phone** (`remoteDiagnosis` on the tech's job + call views;
   shown under "The issue"). The field is `Initial_Remote_Diagnosis__c` — Tim's "Internal" was
   read as that; there is no separate Internal field.
5. **`Notes_for_Summary__c` + `Notes_From_Service_Calls__c`** on the job (Tim's fields; now in the
   generator, whole-object package and permission set; cached). On the desktop job layout between
   Initial remote diagnosis and Summary of work.
6. **A Complete call's notes roll up onto the job** (D-072 amendment 9, `job-notes.js`): work
   notes → Notes for summary, private → Notes from service calls, one block per call headed
   `— SC-00012 · Sep 18, 2026 · Larry Ng`; a later edit replaces the block, emptied notes remove
   it, office text ahead of the blocks is kept; fires on the tech's Complete tap, the board's
   status menu, a time correction with `complete`, and on any later notes edit of a Complete
   call. Best-effort, never fails the tap, marks the job cache stale, logs `job_updated`. Not a
   Flow (the amendment says why).

Tests: board 19 (+ job-notes 5 new file: header / blocks / append-replace-remove / cap /
fields), estimate 44 (both tags), portal 170 (+ CallClockStrip 3, tech customers filter, the
house on the job page). Generator: `MultiselectPicklist` support; `Customer_Type__c` delta.

## 2026-09-18 (evening) — SolarFax by API, Salesforce sharing opened, Street View + Price Book side quests

**SolarFax (Solar Data Pros) is their REST API, not a Zapier hook** (D-073 amendment 1).
Their docs (solardatapros.crunch.help → API Docs) describe one endpoint, `POST /api/v1/users`
with `Api-Key` + `Access-Token` headers, that creates-or-updates a user + account, sends a
named email template, and takes a `disconnect` flag ("full disconnect and data deletion").
New `lib/solarfacts.js` (`solarFactsConfigFor`, `inviteBody`, `disconnectBody`,
`createSolarFactsClient` → `invite` / `disconnect`; fetch injectable; key + token never logged)
and `club.js`'s `postSolarFacts` now: on activation, create the member with the address, login
+ emails on, `newOnly` off, the tenant's white-labelled connect template — **SolarFax emails the
invite**; on `customer.subscription.deleted` (cancel or lapse — Past Due never disconnects),
`disconnect`. SolarFax's `account_id` / `user_id` are stamped on the membership (two new fields,
package regenerated, delta SQL extended). Refusal (`success:false`) or outage → `Failed` + the
message, named in the team email, never fails the webhook; Resend retries and now reports
`via: api | hook`. Config `tenants[slug].solarFacts = { apiKey, accessToken, inviteTemplate,
baseUrl?, test? }` in `sundial/service-club`; the Zapier hook stays as the fallback. Tests:
`lib/solarfacts.test.js` (4) and a new estimate test walking join → invite → delete → disconnect
→ refusal → resend against a fake SolarFax (estimate 44). Runbook rewritten: what to ask SolarFax
support for (key, token, template name, confirm `disconnect`), the secret's shape, the Stripe
"cancel on failed retries" setting that turns a lapse into the disconnect.

**Salesforce sharing: OWD Public Read/Write (internal), Private (external) on every `Sundial_*`
object.** The Price Book side quest: the DataLoader upsert succeeded twice, Sundial showed one
item. `scripts/diagnose-cache.mjs` (new: Salesforce count / active vs cache count, the owners
of what the integration user can see, the resync command) showed Salesforce itself returning
1 row — the imported rows are owned by Tim and the objects were Private, so the integration
user could not see them. Salesforce sharing is inert for Sundial (one integration user, every
decision in `lib/access.js`, D-064), so the OWD opens: the 7 service `.object` files, the 2 club
ones and both generators now emit `<sharingModel>ReadWrite</sharingModel>` so a redeploy can
never flip it back; the pricebook README's new "Sharing" section holds the reasoning and the
Setup steps (Tim's).

**Street View after an address edit.** The image was cached at a fixed key and the browser kept
the old bytes: keys are now stamped (`street-view-{stamp}-{4hex}.jpg`), the old object is deleted
best-effort on refresh, and the portal card re-fetches when the address changes (`<img key>`).

## 2026-09-18 (later) — The Service Club: memberships sold from Sundial, billed by Stripe (D-073)

Workstream S, pulled forward on 9/1, built end to end: solarserviceclub.com's "we'll email you
an invoice" becomes pick-a-plan → Stripe Checkout → a membership row that follows the
subscription. The catalog was read off the live site (Monitor $8.99/$99.99, Maintain
$19.99/$219.99, Clean $39.99/$439.99, Protect Coming Soon at $39.99/$439.99) and lives in
Salesforce, never in code.

**Salesforce (`scripts/gen-service-club.py` → `salesforce/service-club/`).** Two objects:
`Sundial_Service_Plan__c` (the catalog: kind Subscription / One-time, availability, prices,
features, the Stripe product / price ids, the member discount in the estimate's own scope /
type / value, tune-up + cleaning entitlements) and `Sundial_Membership__c` (MEM-#: customer,
plan, Pending → Active → Past Due → Cancelled | Expired, interval, price, source Online / Office /
Migrated, `Stripe_Subscription_Id__c` external id, period end, cancellation stamps, last /
lifetime payments, SolarFacts hand-off status, customer snapshot). `Active_Membership__c` on
the customer hub; `Membership__c` on the estimate. Permission set `Sundial_Service_Club`. Cache
tables + a delta SQL for the pointer columns and `membership_sf_id` on the Stripe ledger.
Registries (`sf-query`, `cache-sync`, `lib/access.js` OBJECTS) know `serviceplan` / `membership`.

**The catalog is data, Stripe is derived** (`scripts/seed-service-club.mjs --tenant harmon
--apply`): upserts the five rows by code and creates the Stripe Products / recurring Prices
from them, ids written back; a price change is a new Price and an archived old one
(`syncPlanPrices()` in `club.js`, shared with the office's PATCH).

**`lambdas/sundial-service-estimate/club.js`** — everything lives in the estimate Lambda
because the join, the truck roll and the "call me" reuse its customer / estimate / job code:

- Public, no login, `/public/club/{tenant}/…` (the slug in the URL like the webhook): `plans`,
  `join` (customer matched by email / phone / address or created + tagged, a Pending row, a
  `subscription`-mode Checkout with `allow_promotion_codes`), `joined` (the success page's
  read, polled), `truck-roll` (an Approved estimate + job with the plan's price as the deposit,
  paid through the existing deposit Checkout and webhook untouched), `request` ("call me": a
  job in Needs Intake Review), `manage` (emails a Stripe customer-portal link; always 200).
- The webhook's club branch, consulted before the payments branch: `checkout.session.completed`
  in subscription mode activates (subscription id, dates, the customer's pointer, the
  SolarFacts hook, the team email); `customer.subscription.updated / deleted`, `invoice.paid`,
  `invoice.payment_failed` keep the row current — Past Due on a failed renewal (team emailed
  once), Cancelled + `Ended_At__c` + pointer cleared + cancel hook + team email at the end. An
  unknown subscription is `ignored` — a membership is only ever born from our own join.
- Office (`service.club.read` / `.write`): memberships list, report (counts, MRR at
  1/12 of yearly, revenue from the ledger, members owed a tune-up / cleaning), one customer's
  membership, **create** (a Pending row + join link, optionally emailed — Ben's migration of
  the ~24 members: each enters their own card), cancel (through Stripe, at period end or now;
  a never-activated row becomes Expired), resend SolarFacts, plans GET / PATCH.
- Discounts: `createEstimateRecord` puts the member's plan discount on a new estimate
  (`Discount_Source__c = Service Plan`, `Membership__c`) unless the request set one;
  `POST /service/estimates/{id}/apply-plan-discount` for an existing one.
- Config per tenant in Secrets Manager `sundial/service-club` (`solarFactsHookUrl`,
  `solarFactsCancelHookUrl`, `teamEmail`) — superseded the same evening by the SolarFax API
  (see the entry above). `lib/stripe.js` gained `del` (immediate cancel).
  `lib/service-activity.js` gained the four `membership_*` events.

Tests: estimate 43 (+6: helpers, the whole join → webhook → discount → renewals → cancel arc,
hook failure + resend + manage, office create + plan price change + tech refused, truck roll +
call me), stripe lib 4, access 177 (matrix + 2 columns). `scripts/wire-service-club-routes.ps1`.
Runbook `docs/integrations/service-club.md`; D-073 in DECISIONS.md.

## 2026-09-18 — Addresses, related Service Jobs, the job's photos + files everywhere, GPS on the clock

Tim's list from the evening of the 17th, built as one block.

**The service address is correctable on both records.** On the job page the address in
the header is an inline field: click, type, Enter or blur saves through the generic
`PATCH /sf/job` — with `Geocode_Status__c` → Pending, the lat/lon and
`Street_View_Image_Key__c` cleared in the same write, so the tech's map and the house
re-fetch for the new address. On the estimate page it is `InlineText` on the same header
line, through `PATCH /service/estimates/{id}` (`address` is now in `ESTIMATE_PATCHABLE`,
locked once Invoiced like everything else). The customer hub is deliberately not touched:
a second property or a move is not a reason to rewrite the customer. **Tim's Flow mirrors
job ↔ estimate** (`Address_at_Creation__c` either way), so the two never disagree.

**Service Jobs in the customer's related-records bar.** `src/config/related-records.ts`
gained a `job` child (chips route to `/service/jobs/{id}`, the stage chip reads
`Status__c` through the new `stageApiField`), Roofing is switched on, and Commercial has
a note saying exactly what it needs (`commercial` object key + list route + `PARENT_FILTER`
entry — Phase 3). The bar now **hides an empty group** instead of printing "No linked
projects", so a customer with one solar project shows one group. The backend already
filtered `job` by `sundial_customer_sf_id`; nothing changed server-side.

**One photo folder per job, seen from everywhere.** Photos were already stored under the
job (`SUNDIAL/{jobId}/photos/{callId}/…`); now they are read as one set.
`groupJobPhotos()` in `tech.js` groups the listing by call ("Office" for keys straight
under `photos/`, "Mike R · Sep 16" for a visit; office first, then newest visit), and
three routes serve it: `GET /service/jobs/{id}/photos` for the office
(`service.board.read`), `GET /service/tech/jobs/{id}/photos` for a tech
(`service.tech.read`, same handler), and the office's upload
`POST /service/jobs/{id}/photos` → S3 PUT → `POST …/photos/confirm` (`files.job.upload`,
images only, 25 MB, key directly under `photos/` — a key inside a call's folder is
`KEY_INVALID`, the metadata row is `category: photo`, `subfolder: photos`, the activity
row is `SERVICE_CALL_PHOTO` via `office`). The job page has a **Photos** card
(`JobPhotosCard`, grouped, "Add photos"); the tech app's job page has a **Photos**
section (grouped, read-only — taking and adding photos stays on the tech's own call,
as Tim wanted) and a **Files** section (`GET /service/tech/jobs/{id}/files`: the job's
folder minus the photos plus the estimate's folder — the sent PDFs — read-only, so a
tech can open the utility bill or the estimate PDF the office attached). The file-list
Lambda's `assertRecordVisible` still denies techs — these reads go through the board
Lambda under `service.tech.read`, and `lib/access.js` is unchanged.

**GPS where the office can see it.** The clock correction dialog (Fix time) now shows
each tap's fix — "Left location / Arrived location / End location" as Google Maps links
under the row, nothing when the phone sent none. The live tech map on the dispatch board
stays in the tech-map block (TASKS: board follow-ups).

Tests: board 19 (grouping), portal 154 (`JobPhotosCard` 3, `RelatedRecordsBar` 2, tech
job page photos + files, GPS links). Routes: `scripts/wire-service-tech-routes.ps1`
(re-runnable) adds the five. Deploy: `sundial-service-estimate`, `sundial-service-board`.

## 2026-09-17 (evening) — Stripe: card on file, deposits, off-session charges, refunds (D-072 amendment 8)

Tim got a user on Harmon's Stripe account, so payments are built. The shape is the one D-065
decided (SetupIntent + off-session charge, Harmon's own account, a signed webhook that fails
closed) with one simplification that removed a whole class of risk: **the customer pays on
Stripe's hosted Checkout page**, so no card number, no Stripe.js and no publishable key ever
reach the portal — the page only holds a Checkout URL.

**`lib/stripe.js`** — a page of REST over `fetch` (customers, Checkout Sessions,
PaymentIntents, refunds), keys per tenant from `sundial/stripe` (`tenants[slug]`, flat
fallback), `verifyWebhookSignature` (HMAC-SHA256 over the raw body, 5-min tolerance,
constant-time, every refusal names its reason), `StripeError` with Stripe's own code /
decline code / message. 4 tests.

**Customer side (`sundial-service-public`).** `GET` returns `payment` — `paymentSummary()`
derives the ONE step to offer from the records: `deposit` (approved, required, unpaid),
`setup` (approved, no card), `balance` (a live invoice with a balance), never for a
partner-billed job, and `unavailable` text when Stripe is not set up. `POST …/checkout
{ kind }` refuses a step that is not due (409), finds-or-creates the Stripe customer
(remembered on `Sundial_Customer__c.Stripe_Customer_Id__c`), and mints the session (`setup`
mode, or `payment` mode with `setup_future_usage: off_session` so the deposit also keeps the
card). Never writes a Payment row. 7 tests.

**Stripe → Sundial (`sundial-service-estimate/stripe.js`).** `POST /webhooks/stripe/{tenant}`
sits in the estimate Lambda so it reaches `settleMoney` directly (`createMoneyCore()` is the
new shared core split out of `invoice.js`). The signature is the gate; the slug → tenant, the
event's `metadata.tenantId` and `livemode` must agree. Every accepted event is upserted into
**`sundial_stripe_events`** by Stripe's event id (`sql/sundial_stripe_events.sql`) with what
Sundial did: `checkout.session.completed` → Stripe customer on the hub, `Customer_Card_on_File__c`
on the job, Stripe's default card set; `payment_intent.succeeded` → ONE Payment row per intent
(Deposit / Payment, Card), `Deposit_Paid_At__c`, settle; `payment_failed` → the Pending row
goes Failed; `charge.refunded` → a Refund row per refund. **Deferred:** a deposit paid before
the job exists stamps the estimate and waits in the ledger; `create-job` applies it
(`stripeApplied` in its response). **The office's charge** (`POST /service/invoices/{id}/charge`,
and `chargeCard: true` on issue): PaymentIntent unconfirmed → Pending row → confirm, so the
webhook only updates; a decline is a 402 in Stripe's words with a Failed row. 3 new tests
(37 in the suite) cover the gate, idempotency across redeliveries and re-sent intents, the
deferred deposit landing on Create Job, the charge, the decline, the refund.

**Portal.** The hosted page offers the money step after Approve ("Pay the deposit — $100.00"
/ "Keep a card on file" / "Pay SVC-00042 — $440.07"), sends the customer to Stripe, and on
return shows the thank-you and re-reads until the webhook has landed. The job's Invoice card
shows "Charge the card on file now" at issue (ticked by default when there is one), "Charge
card on file $X" on the invoice, and Failed rows with Stripe's reason. 148/148.

**Runbook:** `docs/integrations/stripe.md` — the restricted key, the webhook endpoint + four
events, the secret's shape, `SERVICE_PUBLIC_BASE_URL` on the public Lambda, and a test-mode
walkthrough on the ZZ customer. Decision: D-072 amendment 8.

## 2026-09-17 (later) — Tech app: Jobs and Estimates tabs stuck on "Loading…"

Two fields that do not exist on the objects were in the tech app's SELECTs — `Job_Type__c`
on the job (it is a price-book field) and `Sent_At__c` on the estimate (it is
`Last_Sent_At__c`). Salesforce refused both queries, the Lambda answered 502, and the
phone — which treats a 5xx as "no signal, keep the cached copy" — had no copy, so it sat
on "Loading…". Customers worked because its SELECT was right. Fixed both names, and a new
board test reads the repo's own `.object` metadata and fails on any tech SELECT field the
org does not have (the fake SOQL in the tests cannot catch a bad column). Portal:
`loadError()` in `offline.ts` — a transient failure with a copy on the phone is still
silent, but with NO copy the page now says "Sundial couldn't answer just now…" / "Can't
reach Sundial…" instead of loading forever (all four tech pages). Tests: board 18,
portal 144. Deploy: `.\deploy.ps1 sundial-service-board`; portal `main`.

## 2026-09-17 — The office corrects the clock: time corrections on the dispatch board

The tech app's clock is an append-only log the phone can never edit (amendment 7); until
today nobody could fix a tech who forgot to clock out, tapped twice, or whose phone died
mid-visit — the office could only stamp `Actual_End__c` by hand, beside a log that still
said "on site". Tim put this first on the owed list.

**Backend (`sundial-service-board`, `tech.js`).** `GET /service/calls/{id}/clock`
(`service.board.read`) returns every row of the log, numbered, GPS and history included.
`POST /service/calls/{id}/clock` (`service.call.write`) takes **the office's version of the
live rows** with a required `reason`: a row with `index` edits that interval (only `in` /
`arrived` / `out`; GPS and the tap's event ids stay), a row without one is a new interval,
and a live interval left out is **removed** — kept in the JSON with `removed: { at, by,
reason }` and ignored everywhere else (its event ids still make a replayed tap a
duplicate). Every changed row gets a `corrections[]` entry (who / when / why / the previous
times). Nothing reopens. The actuals and `Duration_Minutes__c` are re-derived from the log;
end + duration only once the call is Complete. `complete: true` closes the loop (call →
Complete, job settles through `settleJobStatus` as always); an En Route call whose drive is
closed off without an arrival goes back to Scheduled. `applyCorrection` / `annotateLog` /
`liveIntervals` are pure and tested. Activity `service_call_clock` with `via: "dispatch"`.
**The board's own status menu now moves the same clock**: PATCH `In Progress` opens an
interval, `Complete` / `No-Show` close the open one, actuals derived — so the log, the
actuals and the tech's app never disagree again (`Clock_Intervals__c` moved into
`CALL_SELECT`). `laborFromClock` in the response tells the office to re-save the job's
Labor billing card when the call is billed from its clock. Tests: board 17.

**Portal.** "Fix time" on the call dialog (dispatch board and the job page's calls card):
one row per interval — day, start (or "left" / "arrived" on a drive), end — with Remove,
"Add on-site time", the reason, a "Mark this call Complete" tick (only once everything is
closed), the History of past corrections and removals, and the Labor-billing reminder. The
Activity feed reads the office's correction as "Time corrected by the office (1 edited) ·
115 min · marked complete — reason". Tests: portal 143.

**Deploy:** `.\deploy.ps1 sundial-service-board`, then `.\scripts\wire-service-board-routes.ps1`
(adds `/service/calls/{id}/clock`), portal `main`.

## 2026-09-16 (later) — Tech app round 2: read-only module, Communications for techs, the menu, photo library, staying signed in

Tim's first day with the app on a phone: tagging staff from the notes (or the whole
Communications feed), a photo picker that only opened the camera, no way to look up a
customer / job / estimate that is not today's, and a session that ended after an hour.

**Access.** `service.tech.read` (tech + tenant) — read-only, tenant-wide. `tech.js` gains
`GET /service/tech/jobs[/{id}]`, `/estimates[/{id}]`, `/customers[/{id}]` (Salesforce
direct, 50 newest, `q` search, closed jobs hidden unless searched; a job page carries its
calls with `isMine`, the estimate with lines; a customer page their jobs + estimates;
templates never). `assertAction` accepts a list, so `GET /service/jobs/{id}/sms` and
`GET /service/jobs/{id}/activity` admit `service.tech.read` next to `service.estimate.write`;
`service.sms.send` extends to a tech; `userFilter` serves a tech the tenant directory (the
@-mention list). **`sql/sundial_access_p10_tech_scope.sql`**: `private.resolve_access()`
learns the `tech` lane, `record_visible_for()` answers job / estimate / customer tenant-wide
for a tech (nothing else), `user_visible()` treats a tech as staff — the comments and
mentions policies follow without change. Tests: board 15 (a lists test), access 165 (three
expectations moved), estimate 34, sms 14. Wire script gains the three list resources.

**Portal.** Bottom bar → Today · Jobs · Estimates · Customers · More (sheet: refresh, sign
out, room for more). `TechListPages.tsx` (three searchable lists, debounced, cached on the
phone) and `TechDetailPages.tsx` (job with visits / estimate / **Communications**, estimate
with lines + totals, customer with history). The Communications panel is the office's own
component inside a `.dark` wrapper — on the job page and, on demand, on the visit page.
Photos: **Take photo** (camera, `capture`) and **Choose from library** (no `capture`) as two
inputs. `AuthContext` calls `getSession()` on resume / online so a suspended phone renews
its token instead of racing the timer; the Supabase-side settings that actually end a
session are written up in `docs/pwa-architecture.md` → "Staying signed in". Tests 137 →
**140**; tsc, lint (new files), build clean.

## 2026-09-16 — The technician app: /tech in the portal, the clock, on-my-way texts, photos, the offline queue (D-072 amendment 7)

**Access.** `lib/access.js` gains scope **`tech`** (`Access_Level__c = Technician`) with exactly one
action, **`service.tech.self`**; `canReadObject` / `rowFilter` / `userFilter` deny it outright,
so a tech's token reaches the `/service/tech/*` routes and nothing else. `access.test.js`
165/165 (four expectations updated: Technician was `own`).

**Backend — `lambdas/sundial-service-board/tech.js`** (mounted by `index.js`; `docs/pwa-architecture.md`):
`GET /service/tech/day` (the tech's calls that day in the tenant timezone + anything they are
mid-way through + unscheduled assignments; DST-safe day bounds), `GET /service/tech/calls/{id}`
(call + other techs on the job + S3 photo listing + read-only estimate), `POST …/status` — the
**clock engine** on `Clock_Intervals__c` (append-only; on-my-way opens `en_route` and closes the
tech's other clocks; clock-in continues it or opens `on_site`; complete runs the **checklist
gate** then closes and derives `Actual_Start/End__c` + `Duration_Minutes__c`; no-show needs a
note; reopen adds an interval and the job goes back to In Progress via the new `reopened`
trigger in `settleJobStatus`), the **"on my way" text** (skipped with a reason when there is no
mobile), the **geofence tag** (lazy Google geocode written to the job's `Geocode_*`; within
`SERVICE_GEOFENCE_METERS` of the job or `SERVICE_SHOP_LATLNG` → `Geofence_Verified__c`; never
blocks), tap-time validation (`AT_OUT_OF_ORDER` etc.) and `eventId` idempotency; `POST …/notes`
(stamped, append-only, replay-safe), `POST …/checklist` (the generic default list; auto items
read off the record), `POST …/photos` (presigned PUT into `SUNDIAL/{jobId}/photos/{callId}/`)
+ `…/photos/confirm` (metadata row on the job, `Photos_Count__c` from the listing),
`GET …/photos`, `GET /service/tech/price-book?q=`. Ownership: the call's tech or tenant scope,
else 404. New injectable deps `getSecret`, `fetchUrl`, `sendSms`, `presignPut`, `listPhotos`,
`env`; ctx gains `scope`. `EVENTS` gains `service_call_clock | _note | _photo`.
`lambdas/sundial-service-estimate` gains `POST /service/tech/calls/{id}/estimate-lines`
(Proposed, `Source__c = Field`, tagged with the call, appended after the office's lines).

**`lib/sms-send.js`** — the send half of `sundial-sms` (secret cache, tenant→number, Twilio
call, `sundial_sms_messages` row, broadcast) extracted into a shared `createSmsSender`, with
`customerPhoneFor` alongside; `sundial-sms/index.js` now calls it, and `lib/twilio.js` moved
out of the sms folder (a re-export shim stays). `sundial-sms/test.js` added to `npm test`.
`scripts/wire-service-tech-routes.ps1`. Tests: board 7 → **14** (helpers; the day; the call
page; the whole field day on-my-way → clock-in → gated complete → notes / photo / ticks →
complete → reopen + no-show; no-phone / skipped / custom text; geocode paths; price book),
estimate 33 → **34**, sms 14.

**Portal — `src/tech/`.** `/tech` (own `TechLayout`: header with offline / "N to send" /
failed-tap discard, bottom bar), **Today** (day cards, prev / next day, directions + call
links, the on-the-clock call pinned; cached copy shown when offline), the **call page**
(who / where / issue; the buttons for this moment — On my way with a "text the customer"
toggle, Clock in, No-show with a note, Complete, Reopen; live clock; checklist with the two
automatic items; stamped notes, work vs private; camera / photo picker with thumbnails; the
read-only estimate with "Add something I found" — price-book search or typed line, Proposed;
who else is on the job). `offline.ts`: the queue (`localStorage`), `sendOrQueue` (send now,
queue on network / 5xx / 429 / 401, throw on a real refusal), ordered `replay` with failed
actions kept and discardable, `queuePhoto` with bytes in IndexedDB (`photoStore.ts`) and a
resumable presign → PUT → confirm; `techView.withPending` paints queued taps onto the local
copy. `public/manifest.webmanifest`, `public/sw.js` (shell only, registered from `/tech`),
`public/icons/tech-*.png` (from the favicon). `App.tsx`: a Technician (`access.scope ===
'tech'`) is redirected to `/tech` from every office route; `AccessScope` gains `tech`. Tests:
121 → **137** (`offline.test.ts` 7, `techView.test.ts` 4, `TechCallPage.test.tsx` 4);
`tsc` + `vite build` clean; `eslint` clean on the new files.

**Tim's steps** are in TASKS.md ("TIM: deploy the tech app"): four Lambda deploys, the
Geocoding API on the Google key, two optional env vars, the wire script, push `main`.

## 2026-09-16 — Dealer__c null-attribution cleanup (D-064 §2.3a), items 1–3 done

Branch `feature/access-identity-detail`. Every write report-first, canary-first, on Tim's go.

**The create fix, proven live.** `eb8a35b` (tenant-scope CREATE derives `Dealer__c` from
`Sales_Rep__c`) landed at 18:59 UTC. SOL-10054, the "gap record created today", was created at
16:49 — before the deploy, not past it. Create Project traced end to end: `ProjectSetupAction`
→ `createSolarFromCustomer` → `api.createRecord('solar')` → `POST /sf/solar` → API Gateway
`s6tt25` → `sundial-sf-update` `handleCreate` → `dealerForNewRep`. No other Lambda creates a
Customer or Solar with a rep. A live `POST /sf/solar` as `zz-admin` on the ZZ customer came back
with the rep's dealer (ZZ TEST DEALER A — the ZZ customer's rep is `zz-rep-a1`, so Harmon Solar
would have been the bug); the test record (SOL-10055) was deleted and never reached the cache.

**Item 1 — rep-stamp the create-gap records: DONE.** `backfill-deal-ownership.mjs` gained
`--pass1-only` so the mop-up could not carry 10 pass-2 name-matched writes nobody asked for.
15 written (8 Customer + 7 Solar — the count was 15, not 14; SOL-10054 was the extra), all
Dennis → Harmon Solar; canaries clean; re-run plans 0; `verify-dealer-ownership.mjs` ALL CHECKS
PASS; `dealer_sf_id` on all 15 cache rows after the 19:42 sync.

**Item 2 — §2.3.8 pair inheritance: DONE and verified.** The report said 40 eligible pairs.
**33 of them carried a `Sales_Rep__c`**: `report-dealer-pair-consistency.mjs` and
`verify-dealer-ownership.mjs` §2b only excluded a pair when the NULL side's rep *had a dealer*,
never when either record *had a rep*, and the apply step's "no rep either side" re-check only
checked the source dealer was non-null. `--apply` as it stood would have written 33 records
§2.3.8 forbids. Both scripts fixed (neither record may have a rep; a new excluded bucket; apply
re-reads BOTH records immediately before each write and skips on a rep, a non-blank target, or
a changed source). Corrected: **7 eligible / 0 conflicts / 33 excluded**. 7 written (all
customer ← solar), canary clean, re-run 0 eligible, 7/7 match their Solar, cache verified after
the 20:12 sync. §2b stays a soft report (Tim). `docs/access-model.md` §2.3a corrected.

**Item 3 — stamp dealer-named users, then pass 1: DONE and verified.** The "23 dealer-named users"
were 12 dealer organizations, 2 with no resolvable dealer (Desert Sun Systems — its deals say
"Solar Bill"; Volt Energy) and 9 people. 12 `User` rows added to
`docs/integrations/dealer-aliases.csv`. New `scripts/stamp-user-dealer.mjs` (closed plan: the
`User` alias rows + Ralph Romano and Ben Wollschlager → Harmon Solar; Dealer__c only; every
scalar field compared and any drift aborts the run). Dry run: 14 would-change, 0 skipped, every
row one user and one dealer. Simulated pass 1 afterwards: 2,564 Customer + 1,655 Solar
attributed (Ralph alone is 1,933 + 1,490); the 12 alias dealers are inactive and Harmon Solar
has 0 active dealer-scope users, so no one's visibility widens today. `Sales_Rep__c` is not a
field on `Sundial_User__c` and is reported as such.

Applied: the script gained `--only <userId>` (canary run) and `--snapshot-out/--snapshot-in` (the
apply aborts if any user differs in ANY field from the dry-run read). Canary Residental Solar
Brokers → Residential Solar Brokers, then the other 13 — all 14 PASS, 22 other fields identical,
Ralph Romano still `Super_Admin__c=true` / Executive. Pass-1 report then planned exactly the
simulated 2,564 Customer + 1,655 Solar; `--pass1-only --apply` wrote 4,219 of 4,219, 0 failures,
both canaries clean. `verify-dealer-ownership.mjs` §1 (Dennis gate) PASS on both objects.

Two residual checks now fail, both consequences of stamping Ralph Romano, neither written:
**ROOF-1000** has rep Ralph and a null `Dealer__c` (the backfill does not cover Roofing — module
denied to sales scopes, so nothing is visible either way); and the pair **"Trigger Test"** (Customer,
rep Ralph → Harmon Solar) / **"Ralph Romano - TEST"** (Solar, rep-less, Alternative Energy from
pass 2) is a one-rep conflict §2.3.6 settles in the rep's favour. Both need Tim's go.

**Found: the orphans are still being created.** All 19 rep-less orphans since the 2026-08-27
backfill are Aurora dealer-originated (D-049): `sundial-aurora-inbound` writes
`Aurora_Dealer_Name__c`, never `Dealer__c`, and Create Project carries the name, not the id.
User stamping fixes the backlog, not the recurrence. Tracked in TASKS.md.

## 2026-09-16 — Welcome Call: a call that never connected is No Answer, not Verified - Exceptions

**Bug (production).** `call_ae983426baaab27c806cd37ec01` (customer `a1P7y00000B7fw9EAB`)
rang out with no voicemail on 2026-09-14; the 2026-09-15 orphan backfill wrote
`Result: Verified - Exceptions` with `Duration: 0:00` and every analysis field empty.
Cause: `mapOutcomeToStatus`'s only never-connected signal was `in_voicemail`. A ring-out
without voicemail has an empty `verification_result`, so it fell into the
unrecognized → `Verified - Exceptions` fail-safe — a TERMINAL status. On the webhook path
the same mapping would have ended the retry loop for any Salesforce-initiated dial that
rang out, and would fire a false team alert once the alert Flow exists.

**Evidence first.** `GET /v2/get-call` for the call: `call_status: "not_connected"`,
`disconnection_reason: "dial_no_answer"`, `duration_ms: 0`, start == end timestamp, no
`transcript` / `transcript_object` / `recording_url` keys at all, `custom_analysis_data: {}`.
Pinned verbatim (PII/URLs redacted) as `lauraRingOutCall()` in the tests. Reason strings
checked against Retell's documented `disconnection_reason` enum.

**Fix.** New `assessConnection()` + `resolveCallStatus()` in `webhook.js`, the one status
decision for BOTH the webhook writeback and the orphan backfill. Connection is decided
first: never-connected when `disconnection_reason` ∈ {`dial_no_answer`, `dial_busy`,
`dial_failed`, `user_declined`}, or `call_status` is `not_connected`, or there is no
transcript and ≤ 1 s of connected time. Such a call is `No Answer` (`Failed - Max
Attempts` at the ceiling) whatever its analysis says. Absent duration evidence is NOT
treated as zero. The unrecognized → `Verified - Exceptions` fail-safe is unchanged but
only reached by connected calls. The log header names the reason:
`Result: No Answer (not answered — dial_no_answer)`; the block format is unchanged.

**Tests:** 13 new (126 welcome-call, 917 suite-wide, all green) — the real ring-out →
No Answer on both paths, same shape at attempts ≥ 5 → Failed - Max Attempts, analysis on a
dead call cannot override, every dial-failure reason, the evidence rule, absent evidence
stays connected, voicemail still No Answer, connected + unrecognized still Exceptions,
connected analysis beats `user_hangup`.

**Laura's record:** status was already manually corrected to `No Answer` (attempts 0) and
was not touched. A one-line `mapping correction` entry was prepended to her log (append,
never edit); status and attempts re-read unchanged afterwards.

## 2026-09-15 — Labor billing, "schedule later" calls, price-book filters, the Communications panel with texting (D-072 amendment 6)

**HCP price book prepared for import.** `scripts/build-pricebook-import.mjs` turns the two
Housecall Pro exports into `salesforce/pricebook-import/Sundial_Price_Book_Item__c.csv`
(219 rows: 162 active, 57 inactive — every `$0`-price-and-cost row comes in inactive so
old estimates can still resolve it but nothing bills for nothing), with generated codes
(`SVC-ELEC-0012`, `MAT-INV-0003`), the HCP uuid in `HCP_Id__c` as the DataLoader upsert
key, and Job Type / Service Type / Category filled from the export's categories. README
has the DataLoader steps; `review.csv` is the human-readable check.

**Salesforce delta (`salesforce/service-delta-2026-09-15/`, field-only package):** Service
Call gains `Unscheduled` status, `Billable_to_Customer__c`, `Billable_Hours__c`,
`Bill_Rate__c`; Price Book Item gains `Job_Type__c`, `Service_Type__c` (unrestricted, so
the office can add values from the portal); Line `Source__c` gains `Time`; Sundial User
gains `Hourly_Bill_Rate__c`. `sql/2026-09-15_service_delta.sql` adds the matching cache
columns (describe-driven sync picks them up — no registry edit).

**Direct labor billing** (`labor.js` inside the estimate Lambda). Techs' real clocked time
on Complete calls can be billed to the customer by the hour, per call, opt-in — and when
it is not, nothing about hours reaches the estimate or invoice, per Tim's rule. On = one
Labor line per billable call (`Source__c = Time`), hours rounded UP to the quarter hour
from the clock (or the office's number), rate from the call or the tech's default. One
request (`POST /service/jobs/{id}/labor`) carries the whole decision and creates /
updates / deletes the Time lines; locked once the invoice is issued. Portal: **Labor
billing** card on the job page with inline hours / rate, "apply to all", "save as X's
default", staged totals, one Save.

**Calls can be created without a time.** "Schedule later" on the job page's Schedule
form creates the call `Unscheduled` (tech optional); the dispatch tray shows it as its
own dashed card (with its tech), the job steps out of the jobs tray so nothing is listed
twice, and dropping the card on the board opens Schedule prefilled and PATCHes THAT call
(notes and tech ride along). Job status is untouched until the call is actually
scheduled.

**Price Book list** gains Job Type / Service Type / Category dropdowns (standard values
plus whatever the records carry) and the two columns; the item popup gains the two
selects and an open Category box with suggestions. **Summary of work** on the job page
edits `Customer_Summary__c`, which the invoice document now prints (falling back to the
estimate's scope). **Activity log** is collapsed by default and fetches only when opened.

**Communications replaces Comments on the job page.** One newest-first timeline: team
notes with @-tagging (the mention composer was pulled out of `CommentThread` into
`useMentionComposer` + `MentionUi` + `comments-data` so both surfaces share it; the
mention email's link map gains `job` → `/service/jobs/{id}`), customer texts both ways
with delivery status, and the short list of activity events people actually watch
(estimate sent / approved / declined, invoice issued / sent / voided, payment recorded,
calls created / cancelled, stage changes). Texting is the new **`lambdas/sundial-sms`**:
Twilio on Constructive Ops' account with the *number* per tenant in Secrets Manager
`sundial/twilio` (Harmon starts on the shared A2P line; its own number is a secret edit
later), rows in Supabase `sundial_sms_messages` (browser access revoked), the inbound and
status webhooks gated by Twilio's request signature (constant-time, fail closed), a reply
matched to the conversation we started first and the phone snapshot second, unmatched
texts kept. Realtime broadcast per job so an open page sees the reply. Action
`service.sms.send`. Runbook: `docs/integrations/sms-twilio.md`.

Tests: estimate 33, board 7, sms 13, access 163, pdf 3; portal 121/121, tsc + build clean.
(`sundial-comment-notify`'s suite needs Windows Node for `mock.module` — one map entry and
one label source changed; expect green on Tim's machine.)

## 2026-09-12 — Street View: aim the camera at the house

Tim's first look at the card on his own address showed the house across the street.
Cause: the still was requested by panorama id (`pano=`), which returns that panorama at
its **default heading** — the direction the camera car was driving — not toward the
address. Requesting by `location=` (the address, `source=outdoor`) makes Google pick the
nearest outdoor panorama *and* point the camera at the address. The metadata check stays
as it was (it is what tells us "no imagery here" without spending an image request). Test
pins that the image URL carries `location=` and never `pano=`. Existing jobs that already
cached the wrong view: the card's refresh button (`?refresh=1`) re-fetches.

## 2026-09-11 (night) — Invoices and payments (D-072 amendment 5); the house on the job page; taller week board

**Invoices + payments** close the loop the module has been building toward: estimate →
job → calls → **invoice → paid**. New `lambdas/sundial-service-estimate/invoice.js`
(deployed inside the estimate Lambda — one function, one wire script): `POST
/service/jobs/{id}/invoice` issues the job's invoice from the estimate's non-removed
lines, money frozen from `computeTotals` (subtotal, discount, tax rate/amount, total),
Bill-To frozen from the job, number = job number (`-2`, `-3` after voids), due date from
`dueDate` or `netDays`; deposits already on the job with no invoice are back-filled onto
it and count at once; the estimate goes `Invoiced` (its PATCH now refuses), the job goes
`Invoiced` (or straight to `Paid` when the deposits cover it); the PDF lands at
`SUNDIAL/{jobId}/{invoiceNumber}.pdf` with a Files-tab row. Proposed lines are billed but
reported in `warnings` — nothing blocks invoicing on approval state (D-072 rule 5). `POST
…/invoices/{id}/payments` records a check / ACH / partner remittance / refund /
adjustment (Succeeded on write, `Recorded_By__c` = the office user); `…/send` emails a
FRESH PDF (balance and PAID watermark as of now; "Receipt for …" once paid) to the
customer, or to a partner address the office types; `…/void` needs a reason, unhooks the
payments (kept on the job), reopens the estimate to Approved / Sent / Draft and puts the
job back at `Ready to Bill`. `GET /service/jobs/{id}/invoice` is the job page's read
(current invoice + its payments + history + `canIssue` / `issueBlocker`);
`GET /service/invoices/{id}[/preview]`.

**One function settles the money.** `settleMoney()` re-sums Succeeded rows (Payment +
Deposit + Adjustment − Refund) and writes `Paid_Amount__c`, the invoice's status
(Issued / Sent / Partially Paid / Paid, `Paid_At__c`) and the job's `Payment_Status__c`
plus its `Invoiced ↔ Paid` transition — after every payment row and at issue. No roll-up
Flow; the design's Flow was never built and the rules (refunds reopen, failed rows do not
count, deposits roll on) belong in tested code. `service.invoice.write` is a new action
(→ **redeploy `sundial-auth-proxy`**). The invoice document is `buildInvoiceModel()` in
`lib/estimate-document.js` — same model shape, so the HTML and PDF painters are unchanged
apart from `docLabel` / `customerLabel` ("Invoice", "Bill to"), Paid to date / Balance
due rows, PAID / VOID watermark. Activity: `invoice_issued | invoice_sent |
invoice_voided | payment_recorded` (+ `job_updated` via `invoice`). Tests: estimate 31
(helpers: summary / statuses / numbering / validation; lifecycle: issue with a prior
deposit → locked estimate → preview → send with PDF → check pays it → refund reopens →
void → reissue as -2 carrying the money). Wire script extended (`wire-service-estimate-
routes.ps1`: jobs/{id}/invoice + street-view, invoices/{id} + preview / payments / send /
void).

**Portal:** the job page gains an **Invoice** card (Issue with net days → number, status,
total / paid / balance, due, PDF link, Preview (same document), Send invoice / Send
receipt, Record payment (dialog prefilled with the balance), Void with a reason, the
payments list, history after a void, Issue again) and an **Invoices** tab (`/service/
invoices`: Open (unpaid) by default, status filter, "Not in Acumatica" for Heather's
bridge digest; rows open the job). `PreviewModal` now takes `invoiceId | estimateId` and
its state is request-tagged (lint-clean). 3 render tests; 112/112.

**The house (Street View, the 9/9 ask).** `GET /service/jobs/{id}/street-view` — the
Google key in Secrets Manager `sundial/google-maps`, never the browser; metadata first
(free, outdoor only), the still by panorama id, stored once at
`SUNDIAL/{jobId}/street-view.jpg` and remembered on `Street_View_Image_Key__c` (`NONE` =
asked, nothing there). `StreetViewCard` on the job page: image → Google Maps; "no
imagery" / "not set up yet" / "no address" states; a refresh button re-asks after an
address fix. Test pins: unconfigured writes nothing, one metadata + one image fetch,
cached on the second read, NONE remembered, cross-tenant 404.

**Week board ~3× taller.** Rows are 15rem (were 5rem) with two-line chips (time range +
customer; job number · service type · address), so a full day of calls reads as a list.

## 2026-09-11 (later) — First live-test fixes: CORS on PATCH, price book from a line, board week/month, two more test techs

Tim's first pass through the live portal turned up four things.

**"Save failed." on tax rate / markup / discount** — every estimate money edit is a
`PATCH`, and the browser's preflight was being refused: the shared
`lib/http.js corsHeaders()` listed `GET, POST, DELETE, OPTIONS` (it was written for
the file Lambdas, which never PATCH) and the service Lambdas reuse it. The fetch
threw before it reached the API, the portal's `run()` saw a non-`ApiError` and printed
its fallback. `Access-Control-Allow-Methods` is now `GET, POST, PATCH, PUT, DELETE,
OPTIONS`. Nothing else changes — `sundial-sf-update` keeps its own inline header that
already had PATCH. **Redeploy `sundial-service-estimate` and `sundial-service-board`**
(line and call moves are PATCHes too; on the board the drag would have failed the same
way).

**Price book from a line (D-072.4 amendment).** The office should not have to leave an
estimate to grow the book. Two paths, one popup — the existing `PriceBookItemModal`:
(1) the price-book typeahead now ends with *Create "…" as a new price book item…*, the
same select-or-create shape as the customer picker; the popup opens prefilled with the
typed name and a suggested code, and on save the NEW item is added as a line. (2) An
ad-hoc line gets a *Save to price book* link (and the ad-hoc form an *Add & save to
book* button); the popup opens prefilled from the line (name, kind, the price in the
right half by kind, taxable, unit); on save the line is **linked**, not duplicated —
`PATCH …/lines/{lineId} { priceBookItemId }` sets `Price_Book_Item__c`, `Source__c =
Price Book`, snapshots the item's labor/material price + cost split and taxability,
keeps the line's own description / quantity / unit price, and recomputes
`Price_Overridden__c` against the item (a line saved at its own price is not an
override). `linkLineToItem()` in `pricebook.js`; inactive or unknown item → 400
`ITEM_NOT_ACTIVE` / `ITEM_NOT_FOUND`. `createItem` / `newItemVersion` responses were
already carrying `id`; the portal type now says so (`ItemSaved`). Tests: estimate 28
(new: ad-hoc → item → link, and the two refusals); portal 2 new render tests
(prefill from the line → create → PATCH link; picker create → add). Catalog cache is
invalidated after either.

**Dispatch board: week (default) and month views.** "Dispatchers need to see the whole
schedule over at least a week." The page now has a Day / Week / Month toggle
(remembered per browser). Week = one row per tech, seven day columns (Monday first), a
chip per call in time order; month = a fixed 6×7 calendar of chips with a technician
filter and *+N more* into the day; both are drop targets — a tray job dropped on a
tech's day opens Schedule at 08:00 for that tech and day, a moved chip keeps its time of
day and length. Day headers / day numbers open the day view there. Grids live in
`components/service/BoardViews.tsx`; the date math in `boardDates.ts` (pure, tested
through the page). Backend: `DEFAULTS.maxWindowDays` 31 → **42** so the 6-week grid is
one read (`WINDOW_TOO_WIDE` still guards anything wider). Portal board tests 3 → 5
(week default + 7-day window, week drops, month window / filter / open-day, the two
day-view tests unchanged). 109/109 portal, 205/205 across the service + access suites.

**Two more test techs.** `scripts/seed-access-test-fixtures.mjs` gains `zz-tech-2` and
`zz-tech-3` (Technician, `Default_Department__c = Service`, so they match the board's
picker on both rules). Same idempotent seeder: `node scripts/seed-access-test-fixtures.mjs
--apply --users-only` creates the two Supabase users + `Sundial_User__c` rows, stores
their passwords in `sundial/test-users`, and leaves the existing ten alone (it only
writes `Default_Department__c` for fixtures that declare one). 12 ZZ users now.

## 2026-09-11 (late) — Service calls and the dispatch board (D-072 amendment 4)

The part of the module the service team will live in. **New Lambda
`sundial-service-board`:** `GET /service/board?from&to` returns the techs, every call in
the window and the unscheduled tray in one read; `POST /service/jobs/{id}/calls`
schedules a tech (end defaults to +2 h); `PATCH /service/calls/{id}` moves / reassigns /
progresses / annotates; `POST /service/calls/{id}/cancel` needs a reason. Every read and
write is straight from Salesforce — the scheduling path has no cache in it, on purpose
(D-072 amendment 4 explains the departure from the design doc). Concurrency is the
design's optimistic model: mutations carry `baseModstamp`, a fresh read that disagrees
is `409 CALL_CONFLICT` with the current state and nothing written; a call that has
started can't be moved (`409 CALL_ALREADY_STARTED`).

**Job status follows the calls**, in one function: first call scheduled → `Scheduled`; a
call `In Progress` → job `In Progress`; last open call complete → `Awaiting Office
Review`; last open call cancelled → back to `Ready to Schedule`. Each transition is a
`job_updated` activity row with `via: "dispatch"`, next to the call's own
`service_call_created | updated | cancelled` rows (two new events in
`lib/service-activity.js`). After every write: cache rows flagged stale, one Realtime
broadcast on `tenant:{id}:sundial_service:list` (HTTP, `lib/realtime.js`), and — when
the dispatcher ticked the box — a customer email with the window in the tenant's
timezone (`SERVICE_TIMEZONE`, default Phoenix), reported as `notified` / `detail` and
never blocking. Techs = users marked `Technician` or in the `Service` department; every
active user with a banner until someone is marked. Actions `service.board.read` /
`service.call.write` (tenant). Tests 6/6 over an in-memory Salesforce with the two
relationship joins. `scripts/wire-service-board-routes.ps1`.

**Portal (harmon-crm):** `/service/dispatch` — a hand-built day board: one column per
tech, 30-minute slots 6a–7p, blocks sized to their window and coloured by status, the
unscheduled tray on the left (emergencies first). Drag a tray card onto a column → the
Schedule dialog opens prefilled with that tech and slot; drag a block → PATCH with the
same length, new tech / time, and the block's modstamp; click a block → progress
buttons, work notes, reschedule by form, cancel with a reason, "add another tech". A 409
becomes a toast and a refetch. Refetch on window focus and on the Realtime broadcast.
Dispatch tab in the Service sub-nav; the job page gains a **Service calls** card with the
same dialogs. `CallModals.tsx` (dialogs), `callTime.ts` (helpers), `JobCallsCard.tsx`,
`DispatchBoardPage.tsx`; typed `board / jobCalls / createCall / patchCall / cancelCall`
in `service-api.ts`. 3 render tests (columns + tray, tray drop → prefilled dialog →
POST, block drag → PATCH with modstamp + 409 toast); 105/105, tsc / lint / build clean.

FullCalendar Premium (edge-drag resize, week timeline) is the later front-end swap on
this same API. Docs: DECISIONS D-072 amendment 4, api-endpoints "Dispatch board",
dispatch-board-design.md status note, CLAUDE.md bullet both repos, TASKS (Tim's stand-up
steps + the get-from-Harmon list).

## 2026-09-11 (night) — The estimate PDF, and a Files tab on the service objects (D-072 amendment 3)

The document now has **one model and two painters.** `lib/estimate-document.js` exports
`buildEstimateModel()` — every row, label, total, note and the "new" tag as plain data —
and paints HTML from it; the new `lib/estimate-pdf.js` paints the same model to PDF with
pdf-lib (pure JS, so it bundles into the single-file esbuild artifact; no headless
browser, no layer). Hand-drawn layout: Letter, wrapped descriptions, rows flow across
pages with the table header repeated, totals block, the approve link, footer notes, page
numbers when there is more than one page. Characters the standard fonts cannot encode
(an emoji in a description) are replaced, never thrown on.

**`/send` now:** renders this version's PDF, puts it at
`SUNDIAL/{estimateId}/estimate-v{n}.pdf` (deterministic key), registers the
`sundial_file_metadata` row (category `Estimate`), stores the key in
`Version_Log__c[].pdfKey`, attaches the bytes to the customer email as
`{EST-number}-v{n}.pdf`, records `pdfKey` on the activity row, and returns
`pdfKey` / `pdfUrl`. `lib/email.js` gained `attachments` on `Content.Simple.Attachments`
— SES builds the MIME, so it stays a `ses:SendEmail` call. Failure posture: a PDF that
will not render or store leaves `pdfKey: null`, the email goes without the attachment,
and `deliveryDetail` says so; the send never fails for it. The company name on the
document and the email now comes from `SERVICE_BRAND_NAME` (same variable the public
Lambda reads), falling back to the tenant slug. The public GET returns `pdfUrl` for the
version being viewed, from the log — never an older version's file.

**The vanishing Service tab (found by Tim tonight):** the sidebar shows a module only
when `/auth/me` lists it, and `/auth/me` is served by `sundial-auth-proxy`, which bakes
in its own copy of `lib/access.js` at deploy time. The copy deployed in August predates
the service objects, so its module list never had `job` and the portal hid the link
(the pages themselves work — the other Lambdas were redeployed). Fix: redeploy the auth
proxy. Rule recorded in TASKS.md: a change to `lib/access.js` means redeploying
`sundial-auth-proxy` as well.

**Files tab:** `lib/file-access.js`'s allowlist gains `estimate`, `job`, `servicecall`;
`lib/access.js` gains `files.<key>.{list,related,upload,delete}` rows (tenant scope).
**Found on the way:** `roofing` and `po` were on the allowlist with no action rows, and
`assertActionOnRecord` denies an unknown action by design — so the Roofing Files tab has
been 403 for everyone since the access model shipped. Rows added; a new test pins every
allowlist key to its action rows so the two lists cannot drift again. No new routes —
the four file Lambdas just need redeploying to pick up the shared lib.

Tests: estimate 27/27 (send test now covers the PDF, the attachment, the metadata row,
and S3-down), public 5/5, `lib/estimate-pdf.test.js` 3/3, access 164/164. Portal
(harmon-crm): Files panel on the estimate page and two on the job page (job folder +
estimate documents), *Download PDF* on the customer page, Send toast mentions the
attachment; 102/102, tsc / lint / build clean. Docs: DECISIONS D-072 amendment 3,
api-endpoints (send, public, file object keys), file-storage (service section), CLAUDE.md
both repos.

## 2026-09-11 (evening) — Send delivers, and the customer gets a page (D-072.7)

The estimate loop closes. **`/send`** on `sundial-service-estimate` now builds the customer
link (`SERVICE_PUBLIC_BASE_URL` + `/estimate/{token}`) and emails it through `lib/email.js`
(SES) — to `body.to`, else the customer's `Primary_Email__c`, else the estimate's email
snapshot. Delivery is reported, never assumed: `delivery: "email"` + `recipient` when SES
accepted it, `delivery: "recorded"` + `deliveryDetail` when it could not go out (no base
URL, `EMAIL_FROM` unset, no customer email, SES error, SMS not live). The version is on the
record either way, and the activity row carries the same fields, so "did the customer get
it?" is answerable from the feed. `fields.js` now holds `ESTIMATE_SELECT` so the two
Lambdas share one field list.

**New Lambda `sundial-service-public`** — the hosted estimate page's backend, no login:
`GET /public/estimates/{token}` (exactly-one-match or 404; 410 once expired; first open
flips Sent → Viewed with actor "Customer"; renders `lib/estimate-document.js` in customer
mode), `POST …/accept { name }` (Approved / Online / `Approved_By_Name__c`, Proposed lines
→ Approved, activity actor `Customer: {name}`; a second accept is a 200 that says
`alreadyApproved`, never a second approval; 409 once Declined / Invoiced), `POST …/decline`.
The tenant is read from the estimate's `Client__c`; nothing in the request names a record,
tenant, or field. `scripts/wire-service-public-routes.ps1` wires
`/public/estimates/{token}` + `/accept` + `/decline`. Tests: estimate 27/27 (new: send
delivery — emailed, not-configured, no-email paths), public 5/5.

**Portal (harmon-crm):** `/estimate/:token` — public route outside `ProtectedRoute`, plain
`fetch` with no bearer token, the document in a `sandbox=""` iframe, approve-with-typed-name
/ decline outside the iframe, expired / not-found / already-approved / declined states,
Harmon logo + `clientConfig.clientName`. The estimate page's Send toast now says "Version
n emailed to …" or "recorded, but no email went out — {why}", and a **Copy customer link**
button appears once a token exists. `service-api.ts` types `SendResult`. 3 new render
tests; 102/102; tsc / build / lint clean on the new files.

Docs: `docs/api-endpoints.md` (send delivery, new Public section, Lambda map, three env
vars), TASKS.md (Tim's stand-up steps). Still next: PDF per send, Stripe on accept, SMS.

## 2026-09-11 (later) — Service module portal screens (harmon-crm) + the estimate preview renderer

The backend was ahead of the screens, so the Service module got its UI. In **harmon-crm**:
`src/lib/service-api.ts` (typed client for every `/service/*` route, sharing `authedFetch`),
`SfObject`/`ModuleKey` extended with the seven service keys, the nav item flipped from
"Soon" to live (gated on the `job` module), routes for `/service`, `/service/jobs/:id`,
`/service/estimates`, `/service/estimates/:id`, `/service/price-book`. Components:
`CustomerPicker` (search the hub or type a new customer; renders the server's duplicate
candidates as one-click picks with "Create anyway"), `NewServiceModal` (one popup, two
modes — estimate, or quick-create job), `PriceBookSearch` (typeahead over the active
catalog), `PriceBookItemModal` (create / edit / Update-as-new-version, with the
ITEM_IN_USE 409 turned into the new-version path), `PreviewModal` (sandboxed iframe of
the server-rendered document, Close + Send), `ActivityFeed`. Pages: the three lists
(shared `ServiceListShell` with tabs), `EstimateDetailPage` (the editor — inline-editable
description / qty / price per line, kind select, remove, ad-hoc form, add-from-template,
pricing panel for discount / markup / tax / deposit, live totals, Preview, Send, Mark
approved, Declined, Create job / Open job), `ServiceJobDetailPage` (status + editable
facts via the generic PATCH so they land in the activity tracker; estimate summary card).
`tsc -b` clean, `vite build` clean, vitest 99/99. Note: the repo's
`react-hooks/set-state-in-effect` lint rule already fails on the existing Roofing pages;
the new pages follow the same load-in-effect pattern and are not gated on it.

In **sundial-core**: `lib/estimate-document.js` — the ONE renderer for the customer-facing
estimate (preview now; hosted page, PDF, email next), pure and self-contained, brand block
injected per tenant (placeholder until Harmon's identity block arrives); `GET
/service/estimates/{id}/preview` on the estimate Lambda; the wire script gained the two
activity GETs it was missing plus preview. Tests 26/26. Tim's preview/send rule is
honoured exactly: the preview is read-only, edits happen on the estimate.


## 2026-09-11 — Service module: activity tracker + editable lines (D-072 amendment 2), before the estimate Lambda's first deploy

Two asks from Tim, both landed in the repo before anything shipped. **Activity tracker:**
new `lib/service-activity.js` + `sql/sundial_service_activity.sql` (Supabase — the
CLAUDE.md home for audit logs; unbounded, queryable, no SF API cost). Every route in
`sundial-service-estimate` writes a row (event, actor id + name, timestamp, `details` with
old → new / version / line id); `sundial-sf-update` writes `field_updated` /
`record_created` for generic PATCH/POST on the seven service keys, with a one-query
pre-read so previous values are captured. Rows are keyed by job AND estimate; Create Job
re-keys the estimate's earlier rows so the job feed begins at the first quote. Customer
created/tagged events from the popup are deferred until the estimate/job exists so they
land on the job's feed. Two read routes: `GET /service/jobs/{id}/activity`,
`GET /service/estimates/{id}/activity`. Best-effort by the standing rule; failures log
the full row. **Editable lines:** already routed (`PATCH …/lines/{lineId}`) — confirmed
and documented as design: the line is the office's snapshot. Added one rule: a
money-affecting edit to an Approved line drops it to Proposed (`needsReapproval: true`);
description-only edits do not; a no-op patch returns `unchanged`. Tests 24/24 with the
fake Supabase now holding an activity table; access 162/162. Not deployed — Tim's steps in
TASKS.md (one new SQL file, `sundial-sf-update` redeploy alongside the new Lambda).

## 2026-09-10 — Service module: seven objects DEPLOYED; `sundial-service-estimate` Lambda built (D-072)

**Deployed by Tim (2026-09-09/10):** the D-072 package (`salesforce/service-objects/` — 7 objects,
201 fields, `Sundial_Customer__c.Stripe_Customer_Id__c`, `Sundial_Service_Objects` permission set,
assigned to the integration user), the seven `sql/*_cache.sql` tables in Supabase, and
`sundial-sf-query` / `sundial-sf-update` / `sundial-cache-sync` with the new allowlist keys.
Two things the first Check Only taught: required lookups need `Restrict` (not `SetNull`) as
their delete constraint, and `scripts/zip-package.mjs` had to learn whole-object packages.
Both are fixed at the source (generator + zip script), not by hand.

**Built this session, not yet deployed:** `lambdas/sundial-service-estimate/` — the write
side of the service model. Four files: `totals.js` (pure money math, exact cents),
`customer.js` (select-or-create + duplicate matcher + `Requested_Project_Types__c` tagging),
`pricebook.js` (item versioning + item→line snapshot), `index.js` (router + 17 routes,
injectable deps). `test.js` drives the real router through an in-memory Salesforce — **24/24
green**, no module mocking, so it runs identically on Windows. `lib/access.js` gains four
tenant-only action keys (`service.estimate.write/send`, `service.job.create`,
`service.pricebook.write`); `lib/access.test.js` still 162/162. Routes documented in
`docs/api-endpoints.md`; wiring script `scripts/wire-service-estimate-routes.ps1`.

**What the Lambda enforces that metadata cannot:** every job has exactly one estimate
(quick-create makes both, compensates if the job create fails); lines live on the estimate;
only the active price-book version can be added to a line; templates re-snapshot from the
active version of each item (never resurrect a superseded price); one active version per
`Item_Code__c`; in-place item edits only while unreferenced; totals recomputed on every
write; send = version++ with an append-only `Version_Log__c` entry and a reusable public
token; approve stamps the approved version/amount and promotes Proposed lines.

**Deliberately not in this increment:** the email/SMS send and PDF render (send records and
returns the token), the public hosted-estimate page (own Lambda, token auth), the AZ city
tax table (`taxRate` is set per estimate), invoices and payments, the `service.*` allowlist
entries in `lib/file-access.js` for the Files tab on the new objects.

## 2026-09-10 — Welcome Call: orphan-match self-heals a missing recording

Branch `feature/welcome-call-recording-heal` off `master`. `lambdas/sundial-welcome-call`
(`recording.js`, `webhook.js`, `orphanMatch.js`). **Built, tested, DEPLOYED, and the
affected customer repaired.** Suite **816 green** (welcome-call 113, was 101).

### The bug was not where it looked

Reported as: the recording for `a1P7y00000B4iaPEAR` /
`call_a15c774e989eb4e8873b58de7d1` was never archived on call night, and the
orphan-match backfill then logged a key for an object that does not exist.

**CloudWatch says nothing in this Lambda failed.** The evidence, in order:

| When (UTC) | What |
|---|---|
| 09-10 03:45:29 | webhook parked the orphan — `_orphan-welcome-calls/call_a15c….mp3`, **7,317,870 bytes** |
| 09-10 18:12:50 | sweep copied it to `SUNDIAL/a1P7y00000B4iaPEAR/welcome-call-2026-09-09-call_a15c….mp3` |
| 09-10 18:12:52 | `backfill=backfilled, status=Verified, holdingDeleted=true` — a correct, complete run |
| 09-10 **18:13:34 → 18:13:56** | **`sundial-delete-file` fired ~9 times, ~2 s apart** |
| 09-10 **18:13:56** | **delete marker on the recording** — 66 seconds after it was filed |
| 09-10 18:14:11–17 | 10 fresh PDFs uploaded to the same prefix |

Someone cleared that customer's Files tab in the portal and re-uploaded a document
set. The recording went with it. The download never failed; the key the log named was
true when it was written and stopped being true a minute later.

The bucket has **versioning enabled**, so the original bytes were never actually lost —
they sat as a non-current version under a delete marker the whole time.

**What was genuinely broken is the recovery, not the capture.** The endpoint's only
repair path was the holding object it deletes on success, so once that was gone a
second sweep could only 404 — forever. That is the hole this closes.

### Three changes

1. **orphan-match repairs instead of 404ing.** With neither the holding object nor a
   destination present, it re-reads the call from Retell — which mints a **fresh
   `recording_url`**, so this works long after the webhook's original expired — and
   uploads straight to the destination key. The key is rebuilt from the **call's own
   `start_timestamp`**, not `now()`, so a repair lands on the name the log already
   claims instead of filing one conversation twice. One Retell read serves both the
   heal and the backfill.

2. **No log line ever names an unverified key.** Every `Recording:` key is now
   HEAD-confirmed before it is written, and an unconfirmed copy keeps its holding
   object rather than deleting the only other copy. With nothing confirmed the line
   reads `unavailable — see ledger/CloudWatch`. That **replaces the old fallback of
   printing the raw `recording_url`** — which expires, making it a dead pointer dressed
   up as a permanent one. `none` still means the call produced no audio; the two facts
   are never merged.

3. **Idempotency is file-aware.** The "log already has a `Result:` line for this
   `call_id`" guard used to end the whole invocation — precisely what made this
   customer unrepairable. A repeat run now skips only the status and log writes and
   still checks for the recording, healing it if it is gone. A repair that produces a
   key the log does not already name **appends a one-line correction**, never an edit:
   entries are evidence, and rewriting one destroys the record of what the system
   believed at the time. The correction deliberately carries no `Result:` segment, so
   `alreadyProcessed` cannot mistake it for the result it corrects.

Also: the recording download gets a **bounded retry** — 3 attempts, 3 s apart, inside a
**30 s budget**, since Retell can answer `call_analyzed` before the CDN will serve the
object. The budget is the real limit, not the count: the Lambda's ceiling is 60 s and
the orphan path still owes a ledger forward and a Salesforce round-trip, so the loop
refuses to start an attempt it cannot pay for. Three tries for a fast `403`/`404`,
exactly one for a hung connection (a 20 s timeout has already spent the budget, and
retrying it would trade a missing recording for a lost writeback). `400`/`401` never
retry.

### The repair

One `orphan-match` invocation against the deployed fix:

```
healed: true
key: SUNDIAL/a1P7y00000B4iaPEAR/welcome-call-2026-09-09-call_a15c774e989eb4e8873b58de7d1.mp3
sizeBytes: 7317870      backfill: already_present
metadata: already_registered    correction: already_correct
```

Same key the log already named, byte-for-byte the same size as the original capture, no
duplicate Salesforce entry, no correction needed because the log was right again.
Verified independently: `head-object` returns 7,317,870 bytes of `audio/mpeg`; the
`sundial_file_metadata` row (category `Welcome Call Recording`, uploader
`Wattson (system)`, `soft_deleted = false`) still stands from the original run; and the
customer's `Welcome_Call_Log__c` holds exactly **one** entry for the call, naming that
key.

**Note for Tim:** a `…-call_a15c….wav` of identical size appeared under the same prefix
at 18:47 (via `sundial-upload-file`), between the diagnosis and the deploy — a manual
recovery running in parallel. It has no metadata row. The `.mp3` is the one Salesforce
names; the `.wav` is a duplicate and safe to delete, but that call is yours.

### Left open

The portal Files tab can delete a compliance recording like any other document and
nothing warns the user. The heal makes that recoverable; it does not make it hard. See
TASKS.md.

## 2026-09-08 — Commission burden: the internal rep is burdened again (D-071)

Part 3 of the September Acumatica batch, same branch `fix/sept-integration-tweaks`.
`lambdas/sundial-budget/budgetCalc.js`. **Built, not deployed.** Suite **828 green**;
budgetCalc's own 210 checks pass (was 208).

One line changed:

```js
const commBurden = (mgmtComm + setterComm + internalComm) * commBurdenRate;  // J12
```

`budgetCalc.js` carried a warning comment telling the next reader **not** to re-add the
rep component. That comment did its job — it is why this was changed deliberately rather
than by someone "fixing" the calc to match the workbook — but the ruling behind it has
been reversed by Harmon.

**The line has now been ruled on three times**, so the comment records the sequence rather
than just the current answer:

| | | basis |
|---|---|---|
| D19 Stage 2 | 2026-08-21 | rate × (mgmt + setter + internal rep) |
| D21 | 2026-08-22 | rate × (mgmt + setter) — neither rep |
| **D-071** | **2026-09-08** | **rate × (mgmt + setter + internal rep)** |

**The principle, which was never written down and is why the answer oscillated: burden
follows PAYROLL, and only payroll.** An internal rep is paid through payroll — D16 is
explicit that internal deals raise no PO for exactly that reason — so the employer costs
burden represents are real. An external rep is paid by a **dealer purchase order**: no
payroll, no employer tax, nothing to burden. D21's error was treating the two rep lines as
one category because both are "rep commission"; they are two different payment
**mechanisms**, and burden is a fact about the mechanism, not about who earned the money.

The term is `internalComm`, which the deal-type routing already sets — reused rather than
re-deriving `isInternal`, so that decision stays in one place.

**External jobs are unchanged by construction**, because `internalComm` is zero on them.
The HOLLAND fixture is external, so its 415.50 does not move — which makes it the
regression proof that external did not change **and simultaneously blind to which of the
three rules is in force**. The fixture header now says that outright instead of leaving it
to be rediscovered; the internal-deal behaviour tests are the only thing pinning the basis.

**Worked delta — the fixture job sold internally** (rate 0.75, mgmt 484, setter 70,
internal rep 14,032):

| | D21 | D-071 |
|---|---|---|
| Commission burden (J12) | 415.50 | **10,939.50** |
| Total commissions (J13) | 15,001.50 | 25,525.50 |
| Job cost w/ commission (J29) | 39,558.98 | 50,082.98 |
| Balance of revenue (N10) | 21,500.50 | 10,976.50 |
| GP $ (N14) | −3,056.98 | −13,580.98 |

The +10,524.00 is 0.75 × 14,032. **The magnitude is expected rather than a bug:** under the
redline model the internal rep amount is an order of magnitude larger than when the sheet's
burden array was written, so this term now dominates an internal job's burden. (The
negative GP is the fixture's own pre-existing property — see COMMISSION_REPIN — not an
effect of this change.)

**Traced all the way through, not just the one field.** Burden feeds `Total_Commissions__c`
→ J29 (job cost with commission) and N10 (balance of revenue) → N14 (GP $) → both GP
percentages, plus `Commission_PPW__c` and `Cost_PPW_With_Commission__c`. A new test asserts
every one of those moved by exactly the delta and that the output fields agree with the
cells, so the workbook cannot end up internally inconsistent. It also asserts that
`BURDENEXR · RESIDENTAL` (labor burden) did **not** move — the two burdens share a task id
and are separated only by InventoryID, so a leak between them would be easy to miss.

**The sheet agrees again.** The REVISED workbook's J12 always included K8, and D21's
standing instruction not to "restore" it is withdrawn. The `BURDENEXR · SALESCOMM` budget
line reads `Commission_Burden_Amt__c` directly so it needed no arithmetic change — but its
mapping note stated D21's rule, and a note is what a reader checks a number against, so it
was corrected.

⚠️ **Every already-pushed INTERNAL job now has a stale budget in Acumatica.** Nothing
recalculates on its own; those projects carry the D21 burden until re-pushed. That is a
data task, in TASKS.md, not something this change does.

Decisions: **D-071**; rework-doc **D35**, with D21 marked partially reversed in place
rather than deleted.

## 2026-09-08 — Budget push Stage E: JOBTYPE and a project-manager refresh

Part 2 of the September Acumatica batch, same branch `fix/sept-integration-tweaks`.
`lambdas/sundial-acumatica-budget-push` now sends two more things on every push. **Built,
not deployed.** Suite **828 green** (was 809).

**A — JOBTYPE, on every budget push.** Stage E used to omit it deliberately:

> RS vs RSDC is authoritative at Layer-1 creation and this worker only infers it from
> which lines the scaffold has — inference is not authority.

The premise turned out to be false, which the part-1 probe settled: JOBTYPE does not hold
RS vs RSDC. Its allowed ValueIDs are `CE CS EV RE RS SE`, there is no RSDC job type, and
all 35 live RSDC-template projects carry `RS`. It is a constant for every job either
Lambda touches, so nothing is inferred and there is no authority to defer to. The comment
now cites the ruling instead of the dead argument.

**B — the project manager, refreshed on every push.** This is the half Layer-1
structurally cannot cover: **managers are assigned after the project exists**, and Layer-1
sees `Project_Manager__c` once, at create, when it is usually still blank. Without a
refresh the field would be correct on almost nothing.

> ⚠️ **It refreshes, it never clears.** A blank field, an unmapped name and two mapped
> names all resolve to "say nothing", so `ProjectProperties` is left out of the body
> entirely and the merge leaves what is there alone. Clearing on a blank would be worse
> than not running at all: there is one manager slot, most Solar records carry a retired
> name that maps to no Acumatica employee, and the first push after go-live would strip
> the manager off every one of them.

An unmapped name is a note on a **pushed** budget (`Budget_Push_Error__c`, status still
`Pushed`), never a failed push — and it does not mark the attribute sync `Failed` either,
because those are separate facts. Expect the note often rather than rarely: 3,815 of 4,494
Solar records carry a PM and nine of the eleven distinct values are retired names.

Both ride the **same `Project` PUT** that already carries the attributes and are proven by
the **same verifying re-read**: one round trip, one proof, nothing that can half-succeed.
`ProjectProperties` has to be named in `$expand` or it comes back absent, so a
verification without it would report every successful write as a failure — the sync asks
for `Attributes,ProjectProperties` on both reads, and a test asserts it.

**Shared, not copied.** `JOBTYPE_ATTRIBUTE_ID` / `JOBTYPE_VALUE` moved into
`lib/acumatica-attributes.js`; `normalizePicklist`, `PROJECT_MANAGER_EMPLOYEE_IDS` and
`resolveProjectManager` into a new `lib/acumatica-project-manager.js`. Both Lambdas import
them. Two copies of a name map eventually become two different name maps, and that failure
is silent — a job created under one spelling and refreshed under the other would simply
stop having a manager, with nothing to report it. `Project_Manager__c` joins
`attributeFieldNames()` so the worker's SELECT carries it; missing, it would arrive as
`undefined`, read as "no manager assigned", and turn the refresh into a permanent no-op.

**A latent bug surfaced and is fixed.** The `unverified` return spread `...check` *after*
`ok: false`, so `check.ok === true` overwrote it. Harmless while that branch only ran on
`!check.ok` — but the moment a second thing could fail, a manager write that did not land
would have been reported as a clean sync. Caught by the new drop-the-manager test, which
is the argument for testing the failure shape rather than the happy path.

**Deliberately NOT changed: the attribute-only path (D-061).** It still sends neither
JOBTYPE nor a manager. Its whole claim to safety on legacy and hand-budgeted projects is
that it writes only what it was asked to, and adding a field because the field happens to
be safe is how that claim erodes. Back-filling legacy JOBTYPE is a decision to take
deliberately; a test pins the current scope so the abstention is visible rather than
accidental.

Decisions: **D-070**; rework-doc **D34**, with D31 amended and the §7 attribute map
corrected (JOBTYPE's source is now the shared constant, and the project manager is listed
as the non-attribute it is).

## 2026-09-08 — Layer-1 Create Project: address, parent account, project manager, JOBTYPE

`lambdas/sundial-acumatica-push` now fills in four things Harmon has been typing by hand
after every create, and logs what it decided. **Built, not deployed** — branch
`fix/sept-integration-tweaks`. Suite **809 green** (34 in this Lambda, up from 10).

Every field name and value format below was read off the **live** tenant first (`client_id`
suffix `Harmon Electric`, `harmonelectric.acumatica.com`) with GETs only, per the runbook's
step-2 tenant proof. Nothing here was guessed from documentation.

**A — customer address.** `Street__c` / `City__c` / `State__c` / `Postal_Code__c` →
**`MainContact.Address`** (there is no `MainAddress` field on `Customer`), `Country` always
`"US"`. State is the two-letter code — `"AZ"`, not `"AZ - ARIZONA"` — which Salesforce
already stores, so this validates rather than translates. Blank street/city/zip are omitted,
never sent as `""`, so a push cannot blank an address someone completed by hand.
Unrecognised state files under `AZ` and warns. NEW customers only.

**B — parent account.** `Financing_Partner__c` → **`ParentRecord`** (a top-level
`StringValue` holding a CustomerID): Participate Prepaid Lease Cash *and* Financed →
`C001310754`, Lightreach → `C001308357`, Credit Human → `01868`. All three read back Active.
`Cash`/blank → no parent and no warning (256 live Cash records; warning on the correct
answer is how warnings get ignored); anything else → no parent **and** a warning, so a new
finance partner surfaces rather than silently billing nowhere.

> ⚠️ **The picklist contains an EN DASH.** `Participate Prepaid Lease – Cash` is U+2013 (4
> records); its sibling `… - Financed` is an ASCII hyphen (1 record). The mapping was handed
> to us with hyphens throughout. A trimmed, case-insensitive match — which is what
> "case-insensitive" usually means — would have matched Financed and **silently missed
> Cash**. `normalizePicklist()` folds every dash codepoint before comparing; a test pins all
> eight.

**C — project manager + JOBTYPE.** `Sundial_Solar__c.Project_Manager__c` →
**`ProjectProperties.ProjectManager`**, which takes an **EmployeeID**: Lindsay McCormack →
`E00675`, Cameron Labonte → `E01177` (both Active). That field is a **multipicklist**, so
its value can be a semicolon list while Acumatica has one manager slot — exactly one
distinct match wins; zero or two omit and warn rather than coin-toss between two people.
Unmapped is the common case (3,815 of 4,494 Solar records carry a PM; nine of eleven stored
values are retired names), so it never fails a push.

`JOBTYPE` is now written on **every** project, RS and RSDC alike — and its value is the code
**`RS`**, not the label. It is a Combo attribute storing a `ValueID`; the allowed ValueIDs
are `CE CS EV RE RS SE`, there is no `RSDC`, and all 35 live RSDC projects carry `RS`. This
was specified to us as `"Residential Solar"`, which is neither the ValueID nor the label
`"Residential - Solar"` — Acumatica would have accepted it with a 200 and discarded it.
Verified by re-read (`verifyAttributeWrite`); a discarded attribute warns rather than
failing a project that is otherwise correct, and the summary distinguishes `false`
(discarded) from `null` (the re-read itself failed).

**D — the "RSDC on non-DC jobs" report: no code defect.** Deployment confirmed current
first (`LastModified 2026-08-28T21:28:38Z`; bundle downloaded and grepped — it carries both
`residential_solar_dc` and the `acumatica.sync` gate, so it is at or past `a39170b`). Of the
35 RSDC projects: **29** map to a customer reading `"Yes"` today; **5** have no Salesforce
customer carrying their project id at all (R261075, R261087, R261092, R261094, R261095 —
hand-created in Acumatica); and the single apparent exception, **R261088**, is two
`Sundial_Customer__c` records both named "Jesus Barron", both carrying
`Acumatica_Project_ID__c = R261088`. The one that actually pushed had a blank flag, so the
code correctly chose **RS** and re-PUT an ID that already existed as RSDC — and Acumatica
scaffolds from a template at create and ignores it on update. Full evidence in
`docs/integrations/acumatica-budget-rework-v2.md` §8.

**What the report did expose was a logging gap.** The premise going in was that
`summary.project.templateId` and `.domesticContentEligible` were logged. They were not —
they went into the HTTP response only, and this Lambda logged nothing but failures. Six
invocations since the RSDC fix produced INIT/START/END/REPORT and nothing else, so an
eleven-day-old decision had to be reconstructed by joining two live systems that had both
moved on. There is now one INFO line per create carrying the template, the **raw field value
as read**, the resolved boolean, JOBTYPE and its verification, the project manager, the
customer and its stage, the parent account and the financing partner. Raw value on purpose:
a later edit then shows up as this line disagreeing with the record.

**Probe note worth keeping.** Minting an Acumatica token per probe process exhausted the
concurrent-session licence, after which every entity GET returned an **IIS 406 HTML page**
(the request had fallen through to the static file handler, which does not serve
`application/json`) while `/entity` and `swagger.json` kept answering normally. It reads
exactly like a malformed-request bug and is not one. One token, sequential reads, and
`POST /entity/auth/logout` at the end.

Decisions: **D-066** (address + parent account), **D-067** (JOBTYPE), **D-068** (project
manager), **D-069** (the create log line); rework-doc **D31/D32/D33**, and §8's "JOBTYPE
should carry the same code as the template" corrected.

## 2026-09-02 — NS Adder Price fields visible to sales roles

`NS_Adder_1..5_Price__c` now reach Sales Rep and Sales Dealer on both
`Sundial_Customer__c` and `Sundial_Solar__c`. The fields were already deployed in
Salesforce with integration-user FLS granted; the portal renders a field only if the
manifest lists it, and neither manifest carried the names.

Regenerated from the updated workbooks with `node scripts/generate-field-configs.mjs
--apply` (verified as this repo's only writer of `lib/field-manifest` before running).

**The diff is exactly the ten entries and nothing else**, checked field-by-field rather
than by count — a count match would also be satisfied by five arriving and five unrelated
fields moving:

| | read | listColumns | edit |
|---|---|---|---|
| customer / Sales Rep | 232 → 237 | 239 → 244 | 146 unchanged |
| customer / Sales Dealer | 236 → 241 | 243 → 248 | 146 unchanged |
| solar / Sales Rep | 116 → 121 | 124 → 129 | 0 unchanged |
| solar / Sales Dealer | 119 → 124 | 127 → 132 | 0 unchanged |
| roofing | — | — | version UNCHANGED |

Zero removals anywhere. Every addition matched `NS_Adder_[1-5]_Price__c` (read) or
`ns_adder_[1-5]_price` (listColumns).

**The deliberate split is intact and asserted, not assumed.** The Markup / Material Cost /
Labor Hours inputs stay `hidden` for both sales roles — verified 0 of them in either read
set — and no NS adder field is editable by either role. A sales role sees what an adder
*costs the customer*, never the cost build-up behind it, which is the same line the Solar
sheet draws everywhere else (read on 121 fields, edit on none).

The generator ran with **zero warnings**: the `QAQC_Inspection_Confirmed_with_Customer__c`
row that had been warning since August is gone from the sheet, and the harmon-crm workbook
copies match (that check compares cell content rather than file bytes since 2026-09-01, so
a dual edit no longer trips it).

### Deploy is required, and the live verifier already says so

Two Lambdas bundle `lib/field-manifest` — `sundial-sf-query` and `sundial-sf-update`.
Established by bundling **every** Lambda with esbuild and grepping the output for
`NS_Adder_1_Price__c`, rather than by reading imports and reasoning about the graph.
Neither `lib/access.js` nor `lib/access-enforce.js` pulls the manifest in, so nothing
else picks it up transitively.

`verify-field-manifest-live.mjs` is **32 of 34** on the un-deployed code, and both
failures are `manifestVersion matches the deployed manifest` — the assertion whose whole
job is to notice this. Every leak assertion and every identity assertion still passes. It
returns to 34/34 once both functions are deployed.

`sundial-sf-update`'s change is behaviourally a no-op — the Price fields are formulas and
appear in no `edit` set, so a write to one was already refused and still is. It is
deployed anyway so both functions report the same `manifestVersion`; a split version is
the kind of thing that turns a later investigation into an archaeology exercise.


## 2026-08-31 — @-mention picker: reps could not tag Harmon staff (launch blocker)

Reported against the rep view on Customer comments: only David Coleman, John Heckert and
Troy Johnston ever appeared in the @-picker. Specified to work by §3.5 and explicitly kept
by A11, so it blocked dealer onboarding.

### It was not an access-model bug

Diagnosed layer by layer as zz-rep-a1 against production:

| Layer | Result |
|---|---|
| `GET /sf/users` (the picker's source) | **27 users**, staff included, all with a Supabase id. CORRECT |
| RLS — rep tags tenant staff on own customer record | **ALLOWED**. CORRECT |
| `sundial-comment-notify` | fired and sent. CORRECT |
| Client picker | **`users.filter(...).slice(0, 6)`** ← the bug |

`/sf/users` orders by last name, so a bare "@" showed the alphabetically-first six: three
ZZ test accounts, then Coleman, Heckert, Johnston — **exactly the three names reported**.
The other 21 were reachable only by typing. Nothing was ever denied; the list was cut off,
and a cut-off list is indistinguishable from a permission boundary. The staff target used
by the new regression check sits at **position 19 of 27**.

### ⚠️ A false finding, corrected — it is recorded here so it is not re-derived

Mid-diagnosis this log's author reported **"layer 2 fails too — 42501, RLS refuses the
mention"**. That was **wrong**, and the cause was the probe, not the database.

The probe used `.insert({…}).select('id')`. The `.select()` makes it
`INSERT … RETURNING`, and RETURNING is filtered by `mentions_select_own` — a mention is
readable only by the person mentioned. **Postgres reports that with the same 42501 "new
row violates row-level security policy" text as a WITH CHECK failure**, so the two are
indistinguishable from the error alone. Proven by running both shapes in one session:

```
mention zz-admin WITH  .select('id')  -> 42501: new row violates row-level security policy
mention zz-admin WITHOUT .select()    -> ALLOWED   <- the client's exact call shape
row actually persisted (read as the mentioned admin): YES
```

The client (`CommentThread.tsx`) inserts without `.select()`, so RLS was never involved.
The lesson worth keeping: **a probe that does not match the caller's exact call shape can
manufacture a security finding out of nothing**, and 42501 is not self-describing.

### One refusal that is correct and stays

A rep tagging a **same-dealer peer** (own scope) on a record that is not that peer's is
refused, because `record_visible_for` is false for them. That is right by A11's own
reasoning — a mention emails the comment **body**, so tagging someone who cannot open the
record would route around the record rule. Previously the picker offered those names and
the mention vanished with only a `console.warn`. They are now greyed out with
"Can't be tagged — they don't have access to this record".

### The fix (client + one SQL function)

- **Cap raised 6 → 50** and reported: anything beyond it renders a "+N more — keep typing"
  row, so a truncated list can never again read as a permission rule.
- **Ranking replaces alphabetical luck**: name-token prefix, then full-string prefix, then
  substring; stable within a rank so Salesforce's ordering still breaks ties.
- **Grey-out driven by `mentionable_users()`** (`sql/sundial_access_p9_mentionable_users.sql`),
  a SECURITY DEFINER function that calls **the same predicates the
  `mentions_insert_scoped` policy calls**. The alternative — recomputing the rule in
  TypeScript — would have needed every user's access level, dealer and Sundial id in the
  browser plus the record's `Sales_Rep__c` (which a rep cannot even read), and would have
  been a second copy of an authorization rule free to drift from the policy it mirrors.
  That is the exact failure D-064 exists to end.
  - Its first conjunct is `record_visible(p_object, p_id)` — **the caller must be able to
    see the record before learning anything about anyone else's access to it**. Without
    that the function is an enumeration oracle over records the caller has no access to.
  - It is a HINT. RLS still refuses, and remains the only control; every failure path
    leaves the hint null and greys out nobody.

### Tests

`verify-comment-scope.mjs` is now **10/10** and gains permanent cases 5 and 6: a rep tags
tenant staff on their own customer record and the row **persists** (read back as the
mentioned user), and `/sf/users` contains staff **beyond the old 6-name cap**. The new
`mention-picker.test.ts` replays the real 27-name production payload, including a control
that reproduces the OLD six-name output — without it, the fix's test would pass just as
happily against a list that was never broken.


## 2026-08-30 — A11 verified at the database; `access.visible` replaces the inference

Two things closed today. Both were about the same weakness: a rule that was *believed*
rather than *demonstrated*.

### 1. A11 (sales-role comments are Customer-only) is now proven, not assumed

The p8 SQL is applied and `scripts/verify-comment-scope.mjs` is **6/6 green** against
prod, signed in as zz-rep-a1 with an ordinary end-user token:

| | |
|---|---|
| 0. SETUP | staff comments on a solar record and reads it back |
| 1. READ | the rep sees **0 rows** for that comment |
| 2. WRITE | the rep inserting a solar comment → **42501** |
| 3. MENTION | staff mentioning the rep on it → **42501** |
| 4. CONTROL ×2 | customer comments still read *and* write for the same rep |

**Why a live script when the SQL ships its own V1–V8.** Those run as Tim, in the SQL
editor, and call the predicate directly. That proves the *function* returns the right
answer. It does not prove the policies call it, that they are attached to the tables the
browser queries, or that a real end-user JWT resolves to the profile the predicate keys
on. Comments are browser-direct (D-056), so this script takes the identical path a rep's
browser takes — nothing mocked, no service key, no Lambda in the middle to be blamed.

Check 3 is the one that matters most: `sundial-comment-notify` emails the comment
**body**, so if the mention row could exist, a rep who cannot open the thread would
receive its contents by email — a worse leak than the tab being visible.

**Writing the script surfaced three of its own false greens**, each of which would have
reported success against a broken model:

- it asserted "0 rows" against a record carrying **no solar comments at all** — green
  with RLS switched off entirely. Staff now seeds a row first, so 0 rows is a statement
  about RLS rather than about an empty table.
- it *claimed in a comment* that the solar record was visible to the rep while silently
  falling back to a hard-coded id, because cache rows key on `sf_id` and it read `Id`.
  Had the rep not been able to see it, every refusal would have been about the RECORD.
  Now a hard 200-assert that aborts.
- cleanup deleted the rep's comment **as staff**, which RLS refuses and PostgREST reports
  as 0 rows and no error. It printed "deleted" and left two probe rows behind, which
  surfaced as a phantom extra row in the next run. Every delete now runs as the row's
  author and verifies its own count.

### 2. `access.visible` — the server states the renderable set

`sundial-sf-query` deployed; matrix **0 surfaces differ**; `ACCESS_MODEL_MODE=enforce`
preserved. `?full=true` now returns `access.visible` alongside `access.editable`.

Verified live:

| | zz-rep-a1 | zz-mgr-a | zz-admin |
|---|---|---|---|
| `access.visible` (customer) | 232 | 236 | `null` (tenant) |
| matches the manifest read set | yes | yes | n/a |
| contains `Id` / `Client__c` | no | no | n/a |
| read-set names absent from the record | **0** | **0** | n/a |

Solar for the rep: `visible=115`, `editable=0` — read on 115 fields, edit on none. That
is exactly why the two are separate fields: read is not edit, and collapsing them would
either hide all 115 or make them writable.

**This changed no behaviour today, which is the point worth recording.** The client had
been inferring visibility from key presence (`'Foo__c' in record`), and against current
data the two predicates agree exactly — the difference between the 232-name read set and
the 234 record keys is precisely `Id` and `Client__c`. The reason to switch anyway is
that presence is a property of the *payload* and was being read as a statement of
*intent*:

- those two control fields are always retained, so any section that ever lists one of
  them renders for a caller entitled to nothing else inside it. No section does today,
  which is luck rather than design.
- anything that later fills nulls in for absent fields (a cache shim, a mapper, a
  defensive `?? null`) would widen what renders with no code change on either side, no
  test failure, and no error anywhere.

`0 names absent from the record` is the safety property: the list is a strict subset of
what the payload already carried, so the new predicate can only ever hide **more**.

**Client** (`harmon-crm`, `feature/access-visible`): `computeRecordAccess()` reads the
list, falling back to key presence for an older payload so the two sides can deploy in
either order. New `CustomerDetailPage.access.test.tsx` asserts **set equality** on the
rail — buttons rendered == sections with ≥1 visible field + granted synthetic tabs, both
directions — with the expected side derived from the real config and the real read set.
The existing tests assert "this one is absent" and "that one is present", and every one
of them passes while a *third* section leaks.

Falsified in both directions before being believed: removing the filter fails the
equality test, and ignoring `access.visible` fails the three tests written specifically
to discriminate the new predicate from the old. The first sabotage run **passed**, which
correctly showed the DOM test could not yet tell the two apart — hence those three.


## 2026-08-28 — Dealer provisioning, Phase 6 SQL, Phase 7 cleanup

The three items after the access model went live. Dealer onboarding is unblocked, the
Phase 6 SQL is ready to apply, and Phase 7's cleanup is done.

### 1. Dealer support in user provisioning (the blocking item)

`sundial-user-admin` accepts `dealerId` on create and PATCH, **required** for
`Sales Rep` / `Sales Dealer`, validated by id against an ACTIVE
`Sundial_Dealer__c` in the caller's tenant. `GET /admin/users` returns `dealerId` +
`dealerName`; the client gets a Dealer dropdown that appears only for the two sales
levels, and a Dealer column on the list.

Four decisions worth naming:

- **A `dealerId` on a tenant-wide level is a 400, not a silent drop.** An admin who
  sends a field and is not told it was ignored believes it was applied.
- **Unknown / cross-tenant / inactive all answer `DEALER_NOT_FOUND`.** A distinct
  "exists but is not yours" would confirm another tenant's record ids. Inactive gets its
  own message, because it is the one an admin can act on.
- **The PATCH rule asks where the user ENDS UP**, not what the body says. A PATCH
  carrying only `accessLevel: "Sales Rep"` mentions neither dealers nor visibility, and
  is refused or allowed entirely on whether the record already has a dealer.
- **The super-admin refusal is ordered before the dealer refusal.** Both fire on the same
  request; the combination is the more consequential and its message says what to do.

**Found by the e2e, not by review:** a malformed `dealerId` made Salesforce reject the
SOQL with MALFORMED_ID, so `sfQuery` threw and the caller got **500 where 400 was
specified**. A caller mistake must not read as a server fault. Shape-checked before the
query now, and a query failure denies.

Also corrected: the e2e's own throwaway user was a dealerless "Sales Rep", which under
the access model correctly resolves to scope `none` — so its "the Sales list loads"
assertions started failing on correct refusals. Made a Manager, which is what that block
was always testing.

**`GET /admin/dealers` needs a manual API Gateway route**
(`scripts/wire-admin-dealers-route.ps1`, which deploys the stage itself). Because
onboarding was blocked on it, the same list also rides along with `GET /admin/users` from
the same server function — so the dropdown works with no infrastructure change, and the
two cannot diverge.

Live: **provisioning e2e 30/30**, full matrix green.

### 2. Phase 6 — the plan was not safe as written

`sql/sundial_access_p6_drop_inert.sql` is ready to paste, and it is **bigger than the
plan**, because `current_user_tenant_id()` turned out to be referenced by **ten**
policies, not six.

The four extra are on `asset_cache`, `chat_messages`, `sundial_file_metadata` and
`portal_users` — and unlike the six cache tables, **those four still carry all 16
`anon`/`authenticated` privileges, writes included**. On the six, the policy is
decoration and the A4 revoke is the real control. On the other four, the inert policy is
the only thing in the way.

So dropping the function without `CASCADE` fails; with `CASCADE` it takes those four
policies too and **opens three live tables to any browser session with the anon key**.
`sundial_file_metadata` is the file index for every record in the tenant.

This is the Phase 0 §5.1b finding unchanged, sitting on four tables nobody revisited when
A4 moved the cache revoke forward. The file therefore does what A4 did: **revoke first,
then drop**, in one transaction, so a failure at the revoke rolls back before any drop
runs. The revoke is verified rather than assumed — every direct Supabase table read in
the client is `.from('comments')` ×4 and `.from('comment_mentions')` ×3, and the four
tables appear zero times in `src/`.

### 3. Phase 7 — cleanup

- `sundial-auth-proxy` no longer writes `profiles.role`. It carried
  `Hierarchy_Level__c`, which nothing reads since the TEMP guard was deleted. Left
  **un-written rather than dropped**: an unwritten column goes stale harmlessly, where a
  dropped one would break the upsert on the next deploy that forgot. A row whose `role`
  says "Sales Rep" while `access_scope` says "tenant" invites the wrong fix.
- `docs/salesforce-schema.md` gains the access-model objects and fields:
  `Sundial_Dealer__c`, `Dealer__c` on five objects (and A1's derive-from-rep rule),
  `Access_Level__c` as the only scope input, `Super_Admin__c`,
  `Hierarchy_Level__c` **deprecated** (kept, derived, unread — with its failure mode on
  record), `Roles__c` **unused**, and the legacy rep name fields.
- `docs/caching-architecture.md` corrected: `client_sf_id` is the isolation key and
  `tenant_id` is a label (confusing them is what made the retired policies deny by
  accident); the TTL is a flat 10 minutes; the Phase 1 row-filter columns and why they
  killed the OFFSET-capped live-SOQL bypass; reads are access-filtered first.
- `docs/api-endpoints.md` gains the dealer routes and a table of **which status code
  each refusal uses and why** — 403 for a module or capability, 404 for a record or a
  field, because a 403 on a record id confirms it exists.
- `harmon-crm/CLAUDE.md` re-synced from sundial-core's, wholesale, with the four
  repo-specific facts patched back (path, `main` mainline, DISCOVERY.md, and a header
  saying which copy is the source of truth). Copying and patching back rather than
  hand-merging is deliberate: it cannot leave a shared rule in only one copy.

## 2026-08-28 — Access model Phases 3, 4 and 5: D-064 is LIVE and ACCEPTED

The whole access model shipped tonight, in one evening, replacing the planned
three-business-day shadow cook with the offline gate run before any enforcement. Nine
Lambdas enforce; the full matrix is green with **every row asserted and zero pending**
for the first time since it was written.

### The gate that replaced the cook

- `access-shadow-report.mjs`: **Dennis zero-diff** — customer 3,536 vs 3,536, solar 781
  vs 781, `onlyInOld` and `onlyInNew` both zero. 23 real users, every one "no change".
  The only user resolving to `none` was ZZ Tech One, a fixture.
- `access-shadow-summary.mjs`: 302 lines of real traffic, 8 widenings, **all classified**
  (the four ZZ reps gaining their own records), 0 unexplained.

### What is live

| Phase | Shipped |
|---|---|
| 3 | `rowFilter`/`userFilter` decide every read; the TEMP guard is **deleted** |
| 4 | Field manifest from the workbooks; `?full=true` projection, `access.editable`, list/search projection, picklist filter; sf-update's four write gates; §2.3 invariants 1 and 2 |
| 5 | `canAction` + `assertVisibleRecord` across four file Lambdas and three action Lambdas |

**Final state, measured:** 4 ZZ reps see exactly their own record on every path; zz-mgr-a
sees Dealer A's two; tech/nodealer/inactive-dealer see nothing; admin/exec are unchanged
on every surface. Dennis: 3,536 / 781, cache and Salesforce agreeing, **one page** — the
OFFSET clamp died with the live-SOQL bypass. rep-a1 gets 234 fields where admin gets 398;
11 list columns vs 20; 50 picklists vs 65.

**Verification suites, all green:** full matrix (140 surfaces, 0 pending) · field manifest
live (24/24) · write probes (24/24) · shadow summary under enforce (0 disagreements,
0 unexplained widenings) · unit tests **652 → 743**.

### Six things that were wrong, and how each was found

Worth listing because none was found by reading the code, and three were in the
instruments rather than the system.

1. **The matrix had a false red.** Its spec modelled only *rep* ownership, so a
   `dealer`-scope user "owned" nothing and the spec demanded 404 on their own dealer's
   records — which §3.1 says they should see. It would have failed the Phase 3 gate
   against correct server behaviour.
2. **The diff tool conflated data drift with regression.** `SOL-10043` was created
   through the portal mid-run, moving tenant solar totals 4,487 → 4,488 and reading as
   "4 DIFFERENCES". A tool that cries wolf when somebody sells a system trains you to
   skim past the one that matters.
3. **§4.4's field filter was active under `shadow`.** The meta routes are handled before
   the shared context is built and were handed the raw access block — breaking the
   "shadow changes nothing" contract the entire rollout rests on.
4. **`sundial-sf-update` had no environment variables at all**, so the write gates would
   have enforced NOTHING while looking perfectly deployed. Then the same trap on seven
   more: `scripts/set-access-mode.mjs` now sets and verifies all nine in one pass.
5. **Phase 5's gates could be switched off, and must not be.** The mode switch exists so
   code ships inert — right when a gate replaces nothing, wrong here, because Phase 5
   *removed* the TEMP 403. "Mode off" stopped meaning "yesterday" and started meaning
   "looser": for four minutes between deploy and flag, list-files had no rep restriction
   (CloudWatch: zero invocations, so nothing was exposed). Worse, `ACCESS_MODEL_MODE=off`
   is the documented incident rollback, which would have re-opened Solar files at exactly
   the wrong moment. Phase 5 gates are now always on; their rollback is a zip redeploy.
6. **The post-launch watch cried wolf on every rep page view.** Under enforce, shadow
   re-derived the row decision from the returned record — but `?full=true` now selects
   only the role's readable fields, and `Sales_Rep__c` is not one for a Sales Rep. It saw
   a null rep, concluded the record was invisible, and logged a narrowing on a record the
   server had just correctly served. Under enforce the comparison is tautological and now
   says so.

### The one probe expectation that was wrong, and kept anyway

`Commission_Total__c` is a FORMULA, so staff get 400 `FIELD_NOT_WRITABLE` on it too. Kept
as a probe precisely for that: a rep gets **403 FIELD_FORBIDDEN** and an admin **400** on
the same field, which is the clearest evidence the access gate runs *before* the describe
check, as §3.4 step 3 specifies.

### Consciously deferred to next week

- **Phase 7 cleanup** in full (`profiles.role`, `Hierarchy_Level__c` deprecation notes,
  `caching-architecture.md` corrections).
- **Phase 6** — dropping the six inert cache-table SELECT policies and `portal_users`.
  The REVOKE that made them inert shipped in Phase 1; this removes a misleading artefact,
  not a control.
- **The generator's client-config output** (§4.2 output 2). Not needed: §4.5's section
  auto-hide works off the server's stripped payload, so the committed client configs are
  still correct for layout. The generator emits the server manifests only.
- **The D7 solar mirror tabs** on the Customer page render empty rather than hidden for a
  sales role. The panel fetches the linked Solar record itself, so the same
  "no visible fields → hide" rule has to be applied where that data lands. Cosmetic: the
  values are absent, not hidden-but-present.
- **`sundial-sf-update` has no test for the cache stale-flag path** under the new gates.
- **A rep-facing 403 has no friendly client rendering** — they should not meet one in
  normal use now that nav and buttons reflect `access`, but nothing catches it if they do.

## 2026-08-28 — Access model Phase 3: reads ENFORCED, the TEMP guard is gone

D-064 §7.3 + §7.4, on `feature/access-model-p3`. **What a sales role can see is now
decided by `lib/access.js` and nowhere else.** Deployed in two steps with a matrix
between them, plus a third matrix proving the enforce-capable code was inert before the
env flip.

### The gate that replaced the 3-day cook

Both offline artifacts, run tonight before any enforcement:

- `access-shadow-report.mjs`: **Dennis zero-diff on both objects** — customer 3,536 vs
  3,536, solar 781 vs 781, `onlyInOld` and `onlyInNew` both zero. 23 real users, every
  one "no change". One user resolves to `none` and it is ZZ Tech One, a fixture.
- `access-shadow-summary.mjs`: 302 lines of real traffic, 8 widenings, **all classified**
  (the four ZZ reps gaining their own records), 0 unexplained, 0 shadow errors.

### Step 7.3 — enforce, with the TEMP clause still ANDed on top

Measured across 150 surfaces: **0 widenings, 0 tenant-scope movement.** 117 differences,
every one a narrowing. roofing/po closed to sales roles, the users list filtered to the
§3.5 union (132 → 26–28), counts scoped by construction because the same builder produces
the page and the COUNT.

### Step 7.4 — the TEMP guard deleted

`repRestrictFor`, the three `TEMP_*` constants and all five guarded sites are gone. Worth
recording what it cost, because the replacement fixes three defects that were baked in:

1. **It keyed on a NAME, not the caller.** Any user with `Hierarchy_Level__c = "Sales Rep"`
   was served *Dennis's* book and 404'd on their own records. Measured tonight on the ZZ
   fixtures: four reps, every one of them.
2. **Its default was OPEN.** Any hierarchy value it did not recognise — Technician, blank,
   anything — got no restriction and saw all 31,653 customers.
3. **It bypassed the cache**, because the field it filtered on was not cached. That forced
   live SOQL, and SOQL's OFFSET cap of 2000 left ~1,500 of Dennis's 3,536 customers
   unreachable on deep pages. Safe, but incomplete.

**Dennis, verified server-side without logging in as him** (CLAUDE.md forbids it, and the
rule earned its place): 3,536 customers and 781 solar, cache and Salesforce agreeing
exactly, both in ONE page at the 5,000 cap. Identical to the gate report.

### The end state, measured

| user | customer | solar | roofing | po | users | own record | other's record |
|---|---|---|---|---|---|---|---|
| 4 ZZ reps (`own`) | 1/1 | 1/1 | 403 | 403 | 26–28 | 200 | 404 |
| zz-mgr-a (`dealer`) | 2/2 | 2/2 | 403 | 403 | 28 | 200 | 200 *(same dealer)* |
| tech / nodealer / inactive-dealer (`none`) | 403 | 403 | 403 | 403 | 403 | 404 | 404 |
| admin / exec (`tenant`) | 31,656 | 4,488 | 2/2 | 0/0 | 132 | 200 | 200 |

5 surfaces still miss the spec, all `files.*` — Phase 5.

### Two defects found in the instruments, not the code

**The matrix had a false red.** Its `pending` spec modelled only *rep* ownership, so a
`dealer`-scope user "owned" nothing and the spec demanded 404 on their own dealer's
records — which §3.1 says they should see. It would have failed the Phase 3 gate against
correct server behaviour. `recordVisible()` now answers for every scope from the record's
rep *and* dealer.

**The diff tool conflated data drift with regression.** `SOL-10043` was created through
the portal at 19:52:21Z mid-run, moving every tenant-scope solar total 4,487 → 4,488 and
reading as "4 DIFFERENCES". A run that cries wolf when somebody sells a system trains you
to skim past the one that matters, so the tool now separates a **status/expectation**
change (the gate) from a **total-only** drift (informational, never suppressed).

### Five tests were deleted-and-rewritten, not deleted

All five tested the TEMP guard. Two of them protected a real security property — a rep must
not reach another rep's projects through `?parentId=` — which survives the guard and is
re-pinned against the enforcement that replaced it, on the cache path where the answer now
comes from. One asserts Salesforce is not queried at all.

## 2026-08-28 — Access model Phase 2: shadow mode, built and not yet deployed

D-064 (`docs/access-model.md` §7 step 1, §8 Phase 2), on `feature/access-model-p2`.
`sundial-sf-query` now computes the NEW access decision on every read and logs the
comparison, while the TEMP guard keeps serving every response byte-for-byte unchanged.
**Nothing is deployed and nothing any user sees changes** — that is the contract of the
phase, and it is asserted in tests rather than promised in prose.

### What shipped

| | |
|---|---|
| `lambdas/sundial-sf-query/shadow.js` | the recorder — modes, the decision per path, one JSON line per request |
| `lambdas/sundial-sf-query/index.js` | 13 instrumented read paths, one `await shadow.x()` each |
| `lib/access.js` | `userFilter()` + `TENANT_ACCESS_LEVELS` — §3.5's union, which `rowFilter` refuses by design |
| `scripts/access-shadow-summary.mjs` | CloudWatch Insights aggregation, per user × object × path |
| `scripts/verify-access-matrix.mjs` | two surfaces added: `GET /sf/users`, `GET /sf/meta/customer/picklists` |
| tests | 31 new in `shadow.test.js`, 8 new in `access.test.js`; suite **652 → 683** green |

### The mode is off by default, and "off" means the old code path

`ACCESS_MODEL_MODE` unset resolves to `off`, and `createShadow()` then returns a frozen
no-op whose methods do nothing. No computation, no query, no log line, and every call
site in `index.js` is inert. That is what gets deployed first, and it is what the access
matrix is run against — the deploy and the behaviour change are two separate events with a
verification between them.

`enforce` is **recognized but not implemented**: it warns and behaves as `shadow`. Phase 3
gives it meaning. It exists as a valid value now so that an early or fat-fingered env flip
degrades to "measure" rather than crashing the Lambda or, worse, silently meaning `off` —
which would quietly produce no data for three days while everyone believed it was
enforcing. An **unrecognized** value warns loudly and falls back to `off`.

### Shadow cannot break a request, and that is tested rather than asserted

Every method on the recorder is try/caught in its entirety. A test mocks `lib/access.js`
into a landmine that throws on every call and asserts the request still returns 200 with
the same rows and the same `source`; another breaks only the shadow's own count query and
asserts the same. A shadow that can 500 a request has turned a measurement into an outage
and would be switched off before it produced the data the §8 gate needs.

### Most traffic pays nothing, and the exception is the point

For `tenant` scope, `rowFilter` returns the tenant clause **and nothing else** — precisely
the predicate the request already ran. The new answer is therefore identical by
construction and no second query is issued at all. Almost all live Harmon traffic is
tenant scope, so almost all of it adds zero latency.

The shortcut requires tenant scope **AND** no TEMP guard on the request, and the second
half is not caution — it is the finding. A tenant-scope user carrying
`Hierarchy_Level__c = "Sales Rep"` (the Phase 0 user-admin default bug) is served Dennis's
name-matched set today and would get the whole tenant under the new model. That is a
WIDENING, it is exactly what §7 says to watch for, and taking the shortcut there would
have logged it as "identical" and hidden the single most important line in the phase.
There is a test named after it.

### The 404 branch is where a widening hides

Single reads and `?full=true` compare outcomes from the record already in hand — the cache
row carries `sales_rep_sf_id` since Phase 1, and `buildCacheSelect`/full mode both select
`Sales_Rep__c` — so the served case costs nothing. The **404** case has nothing in hand,
and it is the one that matters: the TEMP guard filters on a hardcoded *name*, so a rep who
is not Dennis is served Dennis's records and 404s on their own. Old 404 / new served is a
widening on a served path and there is no other way to see it. One indexed cache probe
answers it. No second Salesforce fetch anywhere, on any path.

### Two findings that contradicted the design, both resolved before writing code

**`userFilter()` did not exist, and `rowFilter` refuses `user` on purpose.** §3.5 is a
UNION — my dealer's people ∪ Harmon staff — and a single column equality cannot express it,
so `rowFilter` returns `MODULE_FORBIDDEN` for `user` rather than a filter that is wrong in
a way the caller cannot see. Shadowing that as-is would have logged every sales-role hit on
`/sf/users` and `/sf/user` as a denial, and the three-day gate would have been measuring a
blackout that is not the design. So `userFilter()` is added in this phase: pure,
unit-tested, additive, enforcing nothing. `TENANT_ACCESS_LEVELS` is **derived** from
`SCOPE_BY_ACCESS_LEVEL` rather than written out again, so a level added to the scope table
cannot drift out of the union.

Its PostgREST or-expression **refuses** rather than escapes: values outside
`[A-Za-z0-9 _-]` deny, because Salesforce ids are alphanumeric and the access levels are
our own constants, so a value that fails that test is not one we recognize.

**The picklist FIELD filter cannot be built until Phase 4.** §4.4 scopes picklist metadata
to the role's `read ∪ edit` set, which comes from the field manifest: the workbooks have
not moved into sundial-core, they carry no role columns, and `fieldsFor()` does not exist.
Phase 2 shadows §3.1's module gate on those two routes and stamps every line
`fieldFilter: "deferred_phase4"`. Logging "served" and saying nothing would have read as
"Phase 3 changes nothing here", which is false — a sales role loses fields from those
responses in Phase 4.

### Counts per request, id sets offline — §7 step 1 amended

§7.1 as written specified `onlyInOld: [...ids], onlyInNew: [...ids]` in the per-request
line. On Dennis's customer list that is 3,534 record ids into CloudWatch on every page
load: expensive, and a record-id dump in a log with no business holding one. The
per-request line carries counts and outcome flags; the id-set diff stays in
`access-shadow-report.mjs`, offline. The doc is amended in place rather than left
disagreeing with the build.

**The two scripts are not redundant and both run before Phase 3.** The report is
hypothetical and complete: every user, both id sets, whether or not they have ever opened
the portal. The summary is real and partial: actual users, actual paths, actual query
strings. The report can prove Dennis's sets match and still never model the `?parentId=`
related-list path; the summary sees that path and cannot see the id sets. And **equal
counts are not an equal set** — two disjoint sets of 3,534 rows compare equal in the
summary, which is the exact mistake §7's gate calls out.

### Two read paths the matrix could not see

`verify-access-matrix.mjs` covered `/sf/user` (the object list) but never `GET /sf/users`
(the literal route, a different code path with its own SOQL) or either picklist meta route.
Shadow instruments all three, so "behaviour is identical before and after the deploy" could
not have been checked on them. Both are added as surfaces. Test-script only; no production
behaviour changes.

### What the log line does not contain

No token, no secret, no email address, no record id, and **never the `?q=` search term** —
that is whatever somebody typed into a search box: names, addresses, phone fragments. Its
LENGTH is logged, which is enough to correlate a line with a search and carries none of it.
Same rule for `?field=`/`?value=`: the field name is a canonical Salesforce API name from
the describe and is safe; the value is caller data and is not. The caller's
`Sundial_User__c` id **is** logged — it is the join key the summary needs, and it is an
internal record id rather than a personal identifier.

### Deployed 2026-08-28, and the first run found a defect in the log line

Sequence, as agreed, with a verification between every step:

| Step | Result |
|---|---|
| Read the live env map | `null` — no variables at all, so "unset" was already the state |
| Matrix, PRE-deploy (old code) | baseline captured, 150 comparison points |
| Deploy code, env still unset | matrix **IDENTICAL** to baseline; **zero shadow lines** over 150 requests |
| `ACCESS_MODEL_MODE=shadow` (read-merge-write, re-read) | map is exactly `{ACCESS_MODEL_MODE: shadow}`, nothing dropped |
| Matrix under shadow | **IDENTICAL** to both the baseline and the mode-off run |
| First summary | pipeline green end to end — and one real defect, below |

Measured added latency: **p50 0 ms**, p95 74 ms, max 1,136 ms (a cold start). The p50 is
zero because tenant scope issues no second query at all, which is the design working.

**The defect: every `none`-scope caller logged `user: null`.** `accessBlock()` deliberately
nulls `userId` and `dealerId` for scope `none` — correct for the block the CLIENT
reflects, since such a user has no scope-relevant ids to render. Taking the log's join key
from there collapsed **three different people** — two unattributed Sales Reps and a
Technician — into a single `(unknown)` row carrying whichever level landed first.

That is not cosmetic. §8's gate requires Technician and unknown-level users be "identified
and re-levelled" before Phase 3, and **a bucket cannot be re-levelled**. The fix takes
`user` from `identity.user.id` and falls back to the raw dealer id, so each of the three
ways to reach `none` is now self-diagnosing from the line alone: the level is the reason
(Technician), no dealer at all (unattributed), or a dealer that is switched off. The
summary prints that reason beside each user. Three new tests pin it — including one that
asserts the three produce three distinguishable signatures.

Worth naming how it was found: **the unit tests all passed, and they passed because they
asserted the field was populated for scoped users**, which it was. Only a real run with a
`none`-scope fixture in it showed the collapse. That is the argument for the shadow phase
in miniature.

Also fixed: two stray NUL bytes in `access-shadow-summary.mjs`'s group-key template. Node
parses them (a NUL is a legal string character) but they made the file binary to `grep`
and `diff` — a landmine for the next edit. Replaced with an explicit `join("|")`.

### The two paths with no traffic, and why that is fine

`list.live.parent_uncached` and `search.live.parent_uncached` show zero. They only fire
when a cache table is missing the `?parentId=` column — a transient schema state that does
not exist today. They may well show zero for the whole window; that is the schema being
correct, not a coverage gap. Every other path was exercised.

### Not done, deliberately

Nothing is enforced. `repRestrictFor`, its four guarded call sites and every response body
are untouched — the diff shows added `await shadow.x()` calls and nothing else on any
serving line. Phase 3 is what makes the new decision matter.

## 2026-08-27 — Access model Phase 1b: the comments/mentions RLS is live

D-064 amendment A5, on `feature/access-model-p1b`. **This is the first thing in the
access model that changes what a live user sees**, and it closes a measured
cross-user leak: every portal user, including a Sales Rep with no elevated access,
could read **every comment in the tenant** through the browser client — on records
they cannot open, none of them their own.

### What shipped

| | |
|---|---|
| `sql/sundial_access_p1b_comment_rls.sql` | Part A `sundial_user_cache.supabase_user_id`; Part B `private.resolve_access()` + the four §5.2 definer helpers + the five policies in one transaction; Part C the `anon` EXECUTE revoke (applied 2026-08-28); V1–V14 verification, all green |
| `lambdas/sundial-comment-notify/notify.js` | step 6b — the §3.7 `record_visible_for` re-check before sending. **Deployed.** |
| `scripts/verify-comment-rls.mjs` | 44-check gate as the ZZ TEST users over supabase-js |
| `scripts/verify-mention-notify-e2e.mjs` | 11-check gate for the notify chain incl. the re-check |

Applied by Tim in the SQL editor, in the file's stated run order. All gates green —
the evidence table is `docs/access-model.md` §8, "Phase 1b gate".

### The measured effect

**One intended change:** Dennis Alessandro, the one live restricted user, goes from
**511 comments to 79** — the threads on records where he is the `Sales_Rep__c`. All
**26 comments he authored himself remain visible**. All 23 tenant-scope users are
unchanged, and all **14 of 14** existing mention rows stay readable by the person
they mention, so no "For You" feed lost a row.

**Three test accounts correctly went to zero,** and two of them are a hole closing:
`bradtest@` and `tim+uatest@` are `Active__c = false` in Salesforce and **still had
working Supabase logins** — deactivating a `Sundial_User__c` does not ban the auth
user, so they authenticated and read all 511 comments. `inviteuser1@` is an active
Sales Rep with a null `Dealer__c`, which §1.2 resolves to `none`. Follow-ups in
TASKS.md to ban the first two and deactivate-or-attribute the third.

### Three measurements changed the design as written

1. **`profiles.access_scope` was NULL on 21 of 35 rows.** §5.2 named it as the only
   scope source, and it is written only on a `/auth/me` since the Phase 1 deploy —
   so "read profiles, deny NULL" would have hidden every comment from **17 real
   Harmon staff, 11 of 14 Executives and 6 of 8 Managers among them**, until each
   next logged in. Scope is now the **narrower** of `profiles.access_scope` and a
   `sundial_user_cache` derivation, nulls ignored (A7.2).
2. **`sundial_user_cache` carried no Supabase uuid,** so a mentioned user with no
   `profiles` row was unresolvable. Added `supabase_user_id`; `cache-sync` populated
   it with no code change. **One live user needed it**: an active Executive,
   provisioned, never signed in — she resolves to `tenant` from the cache alone, and
   without the column would have been permanently unmentionable with no symptom but
   a mention insert that silently failed (A7.3).
3. **18 commented records (28 comments) are absent from the cache,** so §5.2's
   pseudocode — which tested `exists(<cache>)` on the `tenant` branch too — would
   have hidden them from admins. The `tenant` branch now returns true on the tenant
   match alone (A7.1).

### Two defects the gate caught that a reading would not have

- **V2 expected `anon_exec = false` and got `true`.** Supabase's `alter default
  privileges in schema public grant all on functions to anon, authenticated,
  service_role` gives every new function a **direct** grant per role, so Part B's
  `revoke ... from public` removed an entry that was not doing the work.
  `private.resolve_access` came back correctly locked down, which is the tell —
  those defaults are scoped `in schema public`. Part C revokes the three helpers
  that anon has no business calling; `record_visible_for` was the materially exposed
  one, an unauthenticated boolean oracle, because it takes its subject as an
  argument and never consults `auth.uid()`. **This is the D-064 "wide grant is the
  default" lesson repeating one layer down: a revoke from PUBLIC is not a revoke
  from a role holding the privilege directly.**
- **V10–V12 resolved the test user's uuid AFTER `set local role authenticated`**
  (found by Tim running them). `own_profile_select` then hid the row, `sub` was
  NULL, and the block measured a session that was nobody — returning `uid null / 0
  / 0`, **which is exactly what a correctly-scoped rep with no seeded comments also
  returns.** A false green that looks like a pass. Fixed by setting the claims
  before the role switch; the file now says to assert `uid` is non-null before
  believing any count beside it.

### Notes for whoever runs these next

`scripts/verify-comment-rls.mjs` **sends two real emails per green run** (to ZZ TEST
mailboxes) — every mention it successfully creates fires the trigger, and
`EMAIL_FROM` is set on the deployed function. Deleting the comment cascades the
mention away but does not un-send the mail.

`scripts/verify-mention-notify-e2e.mjs` needs the **service role**, deliberately:
the case it tests — a mention of a user who cannot see the record — is unreachable
from a browser because the policy correctly refuses it. The only way to put one in
front of the Lambda is to write it the way a policy regression would.


## 2026-08-27 — Access model Phase 1: built, applied, and measured

D-064 Phase 1 on `feature/access-model-p1`. The data model exists, the backfills
have run, `/auth/me` carries the resolved scope, and **nothing any live user sees
has changed** — which is measured rather than asserted (§8 gate evidence table in
`docs/access-model.md`).

Six amendments (A1–A6) were recorded before any code; that entry is below.

### What shipped

| | |
|---|---|
| `sql/sundial_access_p1_cache_hardening.sql` | REVOKE all on six `sundial_*_cache` tables from `anon`/`authenticated` |
| `salesforce/v6-access-model/` | `Sundial_Dealer__c` + `Dealer__c` on five objects + permission set |
| `scripts/backfill-dealers.mjs` | 57 dealer rows, 5 active, 7 user stamps |
| `scripts/stamp-dealer-named-users.mjs` | 37 dealer-named users stamped |
| `scripts/backfill-deal-ownership.mjs` | 4,312 customer + 1,203 solar `Dealer__c` |
| `sql/sundial_access_p1_cache_columns.sql` | `sales_rep_sf_id` / `dealer_sf_id` / `access_level` + 8 indexes |
| `lib/access.js` | the single authority — 112 unit tests |
| `lib/identity.js` + `sundial-auth-proxy` | the `access` block, deployed |
| `sql/sundial_access_p1_profiles_*.sql` | scope columns, and the revoke that should have gone with them |
| `scripts/access-shadow-report.mjs` | what Phase 3 would change, per user |
| `scripts/repair-mis-stamped-users.mjs` | A6 — one user repaired |

Suite **503 → 641** green across Phase 0 and Phase 1.

### The revoke that was nearly missed twice

Phase 0 found `anon` and `authenticated` holding `arwdDxtm` on all six cache tables,
with the only protection an RLS policy that denies **by accident** — it filters on
`public.portal_users`, which holds zero rows. A4 pulled the revoke forward into Phase 1
and it is applied: those tables now show `postgres | service_role` only.

Then the same shape turned up on `profiles`, and this time in a file I wrote. The
columns SQL printed the profiles grants and called them "a baseline, recorded so the
next snapshot has something to diff against". They came back `true/true/true` and that
is not a baseline — it is the finding. `authenticated` held INSERT, UPDATE and DELETE
on `profiles`, protected only by the absence of an update policy.

That mattered more the moment the file ran, because it is the file that put
`access_scope` in that table. Before it, a hypothetical update policy would have let
somebody edit their display name. After it, the same policy would let a session set its
own scope to `tenant` — the column Phase 1b's `record_visible()` reads. And the policy
that does it is one a careful person would ship without blinking:

    create policy "users can edit their own profile" on public.profiles
      for update using (auth.uid() = id);

`sql/sundial_access_p1_profiles_revoke.sql` closes it. **Only `profiles`**: `comments`,
`comment_mentions` and `user_preferences` carry the identical wide grant and are
deliberately untouched, because unlike `profiles` their write grants are actually used
by the browser and constrained by real policies. Revoking theirs would break the portal.

The lesson is not "check the grants". It is that a verification query whose result I had
already decided the meaning of is not a verification query.

### Three canaries fired. All three were mine.

The canary rule exists because the integration user cannot read `FlowDefinitionView` or
`ApexTrigger`, so a canary write is the only empirical way to ask the org what
automation is live. It fired three times this phase and **not once was the org at
fault** — which is worth writing down, because a canary that only ever cries wolf gets
switched off, and the fix each time was to make it *more* specific rather than quieter.

1. **`sfCreateRecord` returns `{ ok, id }`, not a bare id.** The re-read queried
   `Id = '[object Object]'`, got nothing back, and the script reported **"AUTOMATION
   DETECTED — every field came back null"** over a record that had been written
   perfectly. "Re-read returned no row" and "automation rewrote everything" produce
   identical all-null diffs and need opposite responses. They are now separate branches
   with separate messages, and the wrong one accuses nobody.

2. **The canary detected itself.** Stamping the dealer-named users stopped on
   `LastViewedDate` and `LastReferencedDate` moving — because Salesforce's
   recently-viewed tracking fires on the script's own verification `SELECT`. Both are
   now excluded, with the reasoning recorded rather than just the exclusion: they are
   platform-written, not API-settable, and read by nothing, so excluding them does not
   blunt the check the way excluding a writable field would.

3. **SOQL cannot compare two fields.** The §2.3.5 invariant check was written as
   `WHERE Dealer__c != Sales_Rep__r.Dealer__c` and returned `MALFORMED_QUERY` — not an
   empty result. It now fetches the paired rows and compares in JS: 0 of 4,312
   disagree on customer, 0 of 1,188 on solar. Cheap only because SOQL failed loudly; a
   silently empty result would have read as "invariant holds" indefinitely. The nightly
   reconcile §2.3.5 specifies will hit the same wall.

### The 37 users who are not people

The Sunbase migration created a `Sundial_User__c` per selling entity, so 37 "users" are
dealers — every one inactive, every one with a blank `Access_Level__c`, together holding
774 customers and 407 solar projects that A1 could not attribute because a deal's dealer
comes from its rep and these reps had none.

Stamping them lifted attribution from 3,538 to 4,312 customers and 796 to 1,203 solar.

The script writes **exactly one field** and proves it rather than claiming it: the
comparison set is derived from `describe` rather than hand-listed, and all 37 were
re-read and diffed across 22 fields with zero drift. That matters because `Active__c`
and `Access_Level__c` on those records are precisely the fields that decide what someone
can see — a stamping script that "tidied" a blank access level would be handing out
scope, and an inactive user flipped active is an account that can log in.

### What the shadow report says, and two bugs in how it said it

Dennis: **3,535 = 3,535 on customer, 779 = 779 on solar, `onlyInOld` and `onlyInNew`
both zero.** The gate passes. 20 of 34 active users show `no change` on both objects.

The report models the TEMP guard honestly rather than sensibly — keyed on a hardcoded
*name*, defaulting *open* — because a report that assumed the guard did something
reasonable would understate what Phase 3 changes. A Technician sees all 31,651 customers
today and would see none.

Reading its own first output found two defects in the reporting, not the data:

- **The change column printed `GAINS 2` and hid a loss of 4,314.** A ZZ rep loses
  Dennis's 3,535 records and gains its own 1; the column showed only the gain. A column
  that reports one direction is worse than one that reports neither, because it looks
  complete. It now reads `-4,314 / +2`.
- **WIDENINGS listed 5 with no way to tell a leak from a corrected bug.** Now
  classified: *mis-stamped* (A6 repairs it) and *rep gains own record* are EXPECTED, and
  anything else is flagged as unexplained with an instruction not to enforce Phase 3
  until it is understood. All were explained; none was a leak.

### A6: one user, and the twelve that are not in scope

Exactly **one** live user qualified — `Temp Passtwo`, a `Manager` stored as `Sales Rep`,
served Dennis's book. Repaired through the endpoint so the server re-derives, canary
read back **from Salesforce, not from the endpoint's response** (asserting on the
response would test the response), with `Access_Level__c`, `Active__c` and
`Super_Admin__c` all asserted unmoved. `"Sales Rep"` → `"Client"`, nothing else changed,
and the shadow report now reads `no change` for them.

The twelve "derivation differs" users are listed in the report and deliberately
untouched: they store `Manager`/`Client`, values the old default never wrote, so they
were never mis-stamped. PATCHing them would rewrite `Manager → Client` for no
behavioural gain, because nothing reads `Hierarchy_Level__c` except the guard and the
guard cares about one value only.

### A ghost in the user cache

`verify-cache-access-columns.mjs` found `sundial_user_cache` holding 133 rows against
Salesforce's 132. The extra was Julie King under an old id — her user record had been
deleted and recreated, and the upsert-only sync cannot remove the old row. The
documented deletion blind spot, found because the check compared the cache against
Salesforce rather than against itself.

Worth more than a stale row: `sundial_user_cache` feeds `/sf/users` and the @-mention
picker, so it was two Julie Kings in the picker, one of whom could receive nothing —
and after Phase 1b, a `user_visible()` question about a user who does not exist.
`mode: "reconcile"` removed it; all five tables now report 0 ghosts and 0 unverified.

### Still open

- **`lib/salesforce.js` has no retry on any write path.** Three bulk scripts have now hit
  transient failures (this one at ~600 in a burst that recovered on its own; the
  burden-rate script's header records the same on 2026-08-24). The retry added here is
  local to one script. A shared fix belongs in `lib/`, which is bundled into every
  Lambda deploy, so it wants a reviewed diff of its own.
- **65 reps still carry records with no dealer** — 9,816 customers, 2,078 solar.
  `docs/access-model-phase1-unattributed-reps.md` lists every one for Harmon. All six
  active ones hold tenant-wide levels, so none is affected today; the exposure is
  conditional and recorded.
- **`Sundial_Commercial__c` has no `Client__c` at all.** Zero records, a Phase 3 stub, so
  nothing is exposed — but the tenant key needs to exist before the first record does.



## 2026-08-27 — Access model Phase 1: six amendments recorded before anything was built

Phase 1 of D-064 opens on `feature/access-model-p1`. Before any code, six design
amendments (A1–A6) are recorded in `docs/access-model.md` and under D-064 in
`DECISIONS.md`. They come from what Phase 0 measured, and they change what Phase 1
builds — so they are written down first, and written **in place** rather than as a layer
of caveats sitting on top of sections that still say something else.

### The one that matters: a deal's dealer comes from its rep (A1)

The design shipped disagreeing with itself. §2.2 said a deal's dealer is *normally*
`Sales_Rep__r.Dealer__c`; §2.4 said `Dealer__c` comes "from the record's sales-company
value via `Sales_Company_Value__c`". Both sentences were in the approved document.

Phase 0 settled which half was right, and the margin is not close. Customer
`Dealer_Name__c` — the field §2.4 would have derived from — is populated on **13 of
31,637** rows and does not contain "Harmon Solar" at all. A picklist-derived `Dealer__c`
would be null on essentially every customer, and under §1.2's fail-closed rule null is
invisible to every dealer-scope user. `Sales_Rep__c` is a real `Sundial_User__c` lookup
on **both** objects, populated on 14,124 customers and 3,262 solar projects.

So: **`Dealer__c := Sales_Rep__r.Dealer__c`**, stamped on create and **re-stamped on
every `Sales_Rep__c` change**. The sales-company picklists stay the commission
discriminator (D19) and are read by nothing on any access path.

The re-stamp half is the easy half to leave out and the expensive half to leave out.
Stamping only on create leaves a reassigned deal carrying the *old* rep's dealer — shared
with an organization that no longer sells it — and nothing ever surfaces it: the record
looks right to the new rep, whose own `Sales_Rep__c` matches, and the only people who see
something wrong are the ones who should not be seeing it.

### What died with it (A2)

`Sundial_Dealer__c.Sales_Company_Value__c` is dropped. Phase 0's finding was that it
"cannot be one unique string per dealer" — 110 values on Customer's picklist, 56 on
Solar's, 36 in common, plus near-misses like `ReFract Solar`/`Refract Solar` that an exact
join drops **silently** rather than failing on. The finding then proposed either two value
columns or a child alias table.

Both of those keep the picklist as the source. A1 removes it as the source, so neither is
needed — the answer to "how do we join these strings correctly" turned out to be "stop
joining them". What is left is one backfill's worth of name matching, on Solar, for
records with no rep at all, and it lives in a reviewed CSV
(`docs/integrations/dealer-aliases.csv`) for the same reason `dealer-vendor-map.csv` does:
deciding that two spellings are one organization is a judgement, and a judgement belongs
in a file someone diffed rather than in normalization code that will later be "improved".

Exact matches auto-map. Near-misses are listed for approval and never auto-applied.
Unmatched stay null.

### The `Sales_Rep__c` name backfill is not being built (A3)

§2.4 specified a name→id resolution pass over the legacy text fields. It existed for one
case, and Phase 0 measured that case as already done: for Dennis the legacy name match and
the id match return the **identical id set** — 3,534 Customer, 777 Solar, zero difference
either way. There is nothing for it to do.

`backfill-deal-ownership.mjs` still runs that set comparison on every run and **aborts** if
it is no longer true. That is not ceremony. The Phase 0 number is a point-in-time snapshot
of a live org; one record created or reassigned since then breaks the equality, and the
failure is silent — the backfill completes, the report looks ordinary, and the one live
restricted user quietly stops seeing records. An abort turns that into a question instead
of a support ticket.

### The cache revoke moves to the front of Phase 1 (A4)

Phase 0 found `anon` and `authenticated` holding `arwdDxtm` — the full privilege set,
writes included — on all six cache tables, with only an RLS policy in the way, and that
policy denying **by accident**: it filters on `public.portal_users`, which holds zero rows.

The reason it moves rather than waits is written into the doc in bold, because the two
edits that would break it both read as obvious housekeeping. `portal_users` is an empty
table that looks abandoned. `current_user_tenant_id()` reads it while its near-namesake
`current_user_tenant()` reads `profiles` — which looks exactly like a copy-paste bug
somebody should tidy up. Either one-line "fix" turns six deny-everything policies into
allow-everything policies, over 31,640 customer rows, with no per-rep scoping.

**`public.portal_users` and `current_user_tenant_id()` are load-bearing accidents and
neither may be "fixed" before the revoke is applied.** After the revoke, both edits are
harmless, because the grant they depend on is gone.

The revoke is free: nothing reads a cache table from a browser, verified file-by-file in
Phase 0 (§5.1c). RLS stays enabled and **no policy is touched**, so Phase 6's diff shows
the policy drop by itself.

### Comments RLS moves up to a new Phase 1b (A5)

Phase 0 measured a Sales Rep reading **every comment in the tenant** — all 485, none of
them their own, on records they cannot open in the portal — and all 14 mention rows, none
mentioning them. That is a live cross-user leak, not a hardening item. It needs
`record_visible()`, which needs Phase 1's cache columns, so Phase 1b is the earliest it can
run; there is no argument for carrying it through four more phases of unrelated work.
Re-sequenced only — not built in this session.

### The mis-stamped users, and how few there are (A6)

The repair goes **through the endpoint**: re-PATCH each affected user's *current*
`accessLevel` through the live `/admin/users` as `tim+zz-admin`, so the server's own
derivation produces the value. Writing `Hierarchy_Level__c` directly would fix the data
while leaving the derivation untested against the live restricted picklist — which is the
exact failure mode Phase 0's e2e assertion was built to catch.

Worth stating the size so nobody hunts for a longer list. The qualifying set is
`Hierarchy_Level__c = "Sales Rep"` while `Access_Level__c` is something else, minus Dennis
and minus anyone who really is a Sales Rep. That is **one** user: `Temp Passtwo`, a test
account, a `Manager` stored as `Sales Rep`. The 13 users the Phase 0 audit calls
"derivation differs" are **not** in scope — they store `Manager`/`Client`, which the old
default never wrote, so they were never mis-stamped, and PATCHing them would rewrite
`Manager → Client` for no behavioural gain at all.

### Nothing is built yet, and nothing on Dennis's path changes this phase

`sundial-sf-query`, `repRestrictFor`, its four call sites and `sundial-list-files`'s Solar
403 are untouched in Phase 1 by design. That is what makes "nothing changes for Dennis" a
fact about the diff rather than a claim about behaviour.


## 2026-08-27 — Access model Phase 0: discovery, and one real fix

Phase 0 of D-064 (`docs/access-model.md` §8). Discovery and hardening only, on
`feature/access-model-p0` in both repos. **Nothing deployed.**

### Nothing changed for Dennis, and here is the evidence

Phase 0 was constrained to not widen or narrow what the one live restricted user can
see. It did not, and the claim is measured rather than asserted:

- **No code on his path was touched.** `sundial-sf-query`, `repRestrictFor`, the four
  guarded call sites, and `sundial-list-files`'s Solar 403 are byte-for-byte
  unchanged. The only Lambda edited is `sundial-user-admin`, which he never calls —
  and it is not deployed.
- **No existing user record was modified.** The audit script is read-only by design,
  and the seed script writes only to `ZZ`-prefixed records and `tim+zz-*` users.
- **His visible set is identical under both the old and new rules.** For Dennis the
  legacy name match and the `Sales_Rep__c` id match return the *same id sets* —
  Customer 3,534 vs 3,534, Solar 777 vs 777, with `onlyInOld` and `onlyInNew` both
  zero. The comparison is on id sets, not counts: two disjoint sets of 3,534 rows
  would pass a count check and lose him every record he has. So §7.2's cutover gate
  already passes before any backfill exists, and Phase 3's enforce step cannot move
  him.

### The one real fix: `user-admin` stamped every user as a Sales Rep

`DEFAULT_HIERARCHY_LEVEL = "Sales Rep"` was written to **every** user Manage Users
created, whatever access level the admin picked. The TEMP guard restricts any caller
carrying exactly that string to one hardcoded rep's records — so a user created
through the portal and not hand-corrected in Salesforce afterwards was served
Dennis's book of business instead of their own view. A **narrowing**, not a leak,
which is why it surfaced as "why can't this person see anything" rather than as an
incident.

Now derived from `Access_Level__c`, on create and on `accessLevel` PATCH alike — the
PATCH half matters because without it, moving someone off Sales Rep would leave the
old value behind and the guard would keep restricting them. Create also now refuses
`Super_Admin__c` together with a sales access level: a record-scoped user who can
provision users is an account that can escape its own scope.

**Both doors are now shut (added after the diff review).** The create-side refusal was
always the less important half — this endpoint never writes `Super_Admin__c`, so a
create request asking for it was only ever a misunderstanding. The path that could
genuinely produce the combination is the other one: take an existing Salesforce-set
super admin and PATCH their access level *down* to a sales role, two individually
sane edits arriving at a row-scoped account that can manage users. `handleUpdate` now
refuses that with the same `SUPER_ADMIN_WITH_SALES_ROLE` code, reading
`Super_Admin__c` from the record rather than from request input — which meant adding
the field to the PATCH ownership SOQL, since that query selected only `Id` and
`Supabase_User_Id__c`. (It is selected in the *list* query; that is what made it look
already available.) The earlier comment calling this a deliberate Phase 0 scope
decision is gone, because it no longer is one.

**Tests: 7 → 23 for this Lambda, suite 503 → 519 green.** The 16 new ones live in
`lambdas/sundial-user-admin/handler.test.js` rather than in `test.js`: the existing
file tests `deriveHierarchyLevel` as a pure function over constants and needs no
mocks, while these drive the real handler through the router with `mock.module` stubs
over Salesforce and Supabase, the same pattern as `sundial-comment-notify/test.js`.
Salesforce writes are *recorded*, not swallowed, because every assertion is about the
exact field map that reaches Salesforce.

They cover what reading the code could only assert: that an `accessLevel` PATCH writes
both fields in one patch, that a PATCH without `accessLevel` leaves
`Hierarchy_Level__c` alone, that all four spellings of the super-admin key are caught
on create, that a non-sales role still succeeds *without* `Super_Admin__c` being
written, and the new PATCH refusal.

Checked they aren't vacuous by mutation: removing the PATCH re-derive fails 5 tests;
neutering the PATCH refusal fails 1; dropping `Super_Admin__c` from the ownership SOQL
fails 1 — that last one only because a test asserts on the SOQL string directly, since
the mock returns the field whether or not the query asked for it. Without that
assertion the field could have been dropped and every refusal test would still pass.

**Still not deployed.**

The audit (`docs/access-model-phase0-user-audit.md`, 24 active users) says the blast
radius was small: exactly **one** user is wrongly restricted today, and it is a test
account. Thirteen more differ from the derived value but only cosmetically.

### Describing the org first is what made the work correct

Three things the design was written on turned out not to be true, and each would have
failed at a different depth:

- **`Hierarchy_Level__c` had no "Sales Manager" value.** It is a RESTRICTED picklist,
  so the specified `Sales Dealer → Sales Manager` mapping would have failed *every*
  Sales Dealer create with `INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST` — loudly, but
  only at the first real create. Tim added the value (and `Technician`) the same day.
  A unit test now asserts every access level derives to something the live picklist
  accepts, so a future picklist edit fails in CI instead.
- **`Sales_Representative__c` is a PICKLIST** — not the REFERENCE the solar sheet
  claims, nor the plain string `sf-query/test.js` assumes. §2.4 asked Phase 0 to
  settle which; the answer was a third thing. It is not a lookup, so it can never be
  filtered by id and name-resolution is the only backfill route.
- **The two dealer picklists do not match.** 110 values on Customer `Dealer_Name__c`,
  56 on Solar `Sales_Company_Harmon_Solar_or_Third__c`, only **36** exact matches, and
  near-misses (`ReFract Solar`/`Refract Solar`) that an exact join drops silently.
  `Sales_Company_Value__c` cannot be one unique string per dealer. `Harmon Solar` is
  not even a value on the Customer field, which is populated on **13 of 31,637** rows
  — so deriving a customer's dealer from it would leave essentially every customer
  invisible to dealer scope. Both are Phase 1 design changes, recorded not built.

### What the current system actually does, measured

`scripts/verify-access-matrix.mjs` logs in as ten ZZ TEST users and hits twelve read
surfaces. Two results are worth stating plainly:

- **A brand-new Sales Rep sees Dennis's records.** The guard filters on a hardcoded
  rep *name*, so any user with the matching hierarchy value gets his 3,534 customers
  and 777 solar projects, while their own assigned record 404s.
- **A Technician sees everything** — all 31,638 customers, all solar, roofing, PO and
  Solar files. Their hierarchy value doesn't match the guard, and the guard's default
  is "no match → unrestricted". §1.2's note that the default is inverted, in practice.

Neither is new, and neither is made worse here. They are now demonstrable on demand
instead of inferred from reading the guard.

### Supabase: the cache tables are reachable, and RLS is all that stops them

`scripts/probe-cache-reachability.mjs` found all five `sundial_*_cache` tables plus
`profiles`, `comments`, `comment_mentions` and `user_preferences` answering **200
with zero rows** to the publishable key. 200 is the finding: a missing grant answers
401 and a missing route 404, so PostgREST **routes these tables and a SELECT grant
exists**. RLS is the only thing returning empty. That makes Phase 6's `revoke`
load-bearing rather than belt-and-braces.

The probe takes a service-role row count first and folds it into each verdict,
because 200-with-zero-rows is ambiguous on its own — it reads identically for "RLS
denied everything" and "the table is empty". `sundial_customer_cache` holds 31,637
rows and returned none, which is a denial; `sundial_po_cache` holds 0, which proves
nothing. Without the baseline, an empty table with a real hole would have read as
safe.

### Test fixtures, and a rule to go with them

Ten ZZ TEST users now exist (Supabase auth + `Sundial_User__c`), with passwords in
Secrets Manager `sundial/test-users`, plus three new ZZ customers, four Solar twins
and a ZZ Roofing record. The seeder is idempotent and canary-first — and the canary
fired on the first run, which was worth having even though the cause was my own bug
(the re-read SOQL didn't select a field it was comparing). A canary that cries wolf
gets disabled, so the select list is now derived from the fields being written.

Both CLAUDE.md files gain the matching rule: **never log in as, re-level, or reassign
the records of a real user to test visibility.** Harmon has exactly one restricted
user and he is a working salesperson; a test record can be re-seeded, a person's live
access cannot be un-broken while they are mid-sale. harmon-crm did not carry the
existing test-*record* rule at all, so that was ported across too and both repos now
hold the same pair.

### The snapshot ran, and it corrected the thing §5.1 assumed

`sql/live-snapshot-2026-08-27.sql` now exists — all twelve blocks of
`sql/snapshot-supabase.sql` executed through the read-only Supabase MCP server
(`supabase_read_only_user`, project `qfsdpkwxahakegjnyijj`, PG 17.6). Read-only
throughout; nothing was created, altered, dropped or written.

§5.1 assumed one helper, `current_user_tenant_id()`, reading `profiles`. There are **two**,
and they read different tables:

| helper | reads | used by |
|---|---|---|
| `current_user_tenant()` | `public.profiles` | `comments`, `comment_mentions` |
| `current_user_tenant_id()` | `public.portal_users` | **all six** `sundial_*_cache` tables |

`public.portal_users` exists and holds **zero rows**. So `current_user_tenant_id()` returns
NULL for every session, `tenant_id = NULL` is NULL, and the cache tables deny everything —
**by accident, not by design.**

Two more accidents sit behind it. The grants were never narrowed: `anon` and `authenticated`
hold `arwdDxtm` — the full set, INSERT/UPDATE/DELETE included — on all six cache tables. And
`profiles.tenant_id` holds the tenant record id (`a1W7y000007AszBEAS`) while the cache tables'
`tenant_id` holds the slug (`harmon`), so even repointing the helper at `profiles` would
compare an id to a slug and still deny.

Three independent accidents, all failing closed, none written down. Populating `portal_users`
or "fixing" the helper — either one reads as an obvious correctness fix — opens 31,640
customer rows and 4,481 solar rows to any authenticated session with no per-rep scoping.
**The §3.3 revoke should move into Phase 1.** Nothing reads these tables from a browser
today, so it costs nothing (below).

Block 6 of the query set is **defective and was not silently patched**:
`information_schema.role_table_grants` only shows grants involving a role the querying user
belongs to, and the MCP user belongs to none of the three, so it returns zero rows whether or
not anything is granted. The real grants were re-read through `pg_class.relacl` and recorded
in the snapshot's appendix. Fix the block before the next snapshot, or Phase 6 will "verify"
its revoke against a query that passes either way. Editing `snapshot-supabase.sql` is a
Phase 6 review decision, not a side effect of running it once.

### A Sales Rep reads every comment in the tenant

The authenticated half of `probe-cache-reachability.mjs` ran for the first time, as
`tim+zz-rep-a1` (ZZ TEST user, password from Secrets Manager `sundial/test-users`, never
written to a file). Full table in `docs/access-model.md` §5.1a. The finding:

- `comments` — **485 of 485 returned. Zero authored by this rep**, 10 distinct authors,
  threads on `solar` and `customer` records the rep cannot open in the portal.
- `comment_mentions` — **14 of 14 returned, none of them mentioning this rep**, 8 distinct
  `mentioned_user_id`.
- `profiles` — 1 of 35, own row only. Correct.
- Every cache table — 0 rows, for the accidental reason above.

No cross-**tenant** row appeared anywhere, but Harmon is the only tenant in the project, so
that proves the filter isn't inverted and nothing more. The cross-**user** leak is real and is
exactly what §5.3 closes.

### Nobody reads the cache tables from a browser

Grepped both repos for any cache-table read from the browser or a non-service-role client.
**Zero hits.** Every occurrence, with file:line:

Prose only, in `harmon-crm/src` — neither is code:
- `src/config/customer-status-columns.ts:11` — `/** Cache column name on sundial_customer_cache. */`
- `src/pages/RoofingProjectsPage.tsx:7` — `// NOTE: list/board read from the roofing cache (sundial_roofing_cache) via the …`

The one browser Supabase client is `src/lib/supabase.ts:19` (anon key; `createClient` is
called nowhere else, by comment and in fact). Its eight importers touch exactly three tables,
none of them a cache table:
- `src/components/comments/CommentThread.tsx:129,255,309` — `comments`
- `src/components/comments/CommentThread.tsx:292` — `comment_mentions`
- `src/components/comments/MentionsFeed.tsx:79,105` — `comment_mentions`
- `src/components/comments/MentionsFeed.tsx:122` — `comments`
- `src/contexts/UserPreferencesContext.tsx:200,267` — `.from(TABLE)`, and
  `UserPreferencesContext.tsx:85` pins `const TABLE = 'user_preferences'`
- `src/lib/api.ts:11`, `src/contexts/AuthContext.tsx:21`, `src/pages/LoginPage.tsx:13`,
  `src/pages/ResetPasswordPage.tsx:31`, `src/components/settings/ChangePasswordModal.tsx:20`
  — import it for the session JWT / auth calls, no `.from()` at all

Backend (`sundial-core/lambdas`, `sundial-core/lib`) is service-role only. `lib/supabase.js`
reads `sundial/supabase/service-role` and says so in its header; the four raw-PostgREST call
sites all send `apikey: cfg.serviceRoleKey`:
- `lambdas/sundial-cache-sync/index.js:150`
- `lambdas/sundial-sf-query/index.js:437`
- `lambdas/sundial-welcome-call/writeback.js:134`
- `lib/realtime.js:70`

The cache-table names appear in these backend files as the `cacheTable` registry and in
tests — all behind the service role: `sundial-cache-sync/index.js:53,56,58,59,60`,
`sundial-sf-query/index.js:39,42,44,45,46`, `sundial-sf-update/index.js:45,48,50,51,52`,
`sundial-comment-notify/notify.js:39,41,45`, `sundial-welcome-call/writeback.js:24`, plus
test fixtures in the matching `test.js` files. No anon or publishable key exists anywhere in
`lambdas/` or `lib/`.

So the revoke is a no-op for the portal, which is what makes pulling it into Phase 1 cheap.

### Open, and deliberately not closed here

- **Block 6 of `sql/snapshot-supabase.sql` is wrong** (above). Left unedited on purpose —
  the file's contract is that its blocks stay stable so snapshots diff cleanly.
- ~~**`Super_Admin__c` on `tim+zz-admin`** needs ticking by hand (D-043: Salesforce-set
  only).~~ **Closed 2026-08-26** — ticked, `sundial-user-admin` deployed from `master`,
  and the derived-hierarchy assertion now runs instead of skipping. See the entry below.
- **Unrelated drift on the designated test record.** `a1P7y00000AmyXCEAZ` carries
  `Battery_Qty__c = 4` where the seed script sets `1`, inflating `Total_Adder_Price__c`
  to 46,237.50 against the documented 16,387.50 baseline. (4−1) × 9,950 = 29,850,
  exactly the delta. **Not caused by Phase 0**: both formulas reference only the
  Customer's own fields — zero cross-object references, checked — and Phase 0 wrote
  only `Sales_Rep__c` and `Linked_Solar_Project__c` to that record. Left alone rather
  than reset, in case it is mid-test; `create-portal-test-record.mjs --apply` fixes it.


## 2026-08-26 — The endpoint assertion stopped skipping: derived Hierarchy_Level__c, proven live

`sundial-user-admin` was deployed from `master` and `Super_Admin__c` ticked on
`tim+zz-admin@constructiveoperations.com`, which were the two setup steps the Phase 0
merge left open. `node scripts/verify-provisioning-e2e.mjs` now runs **18/18 green** with
no SKIP.

### What the assertion actually proves that the unit tests cannot

`lambdas/sundial-user-admin/test.js` already pins `deriveHierarchyLevel` as a pure
function. That is not the risk. `Hierarchy_Level__c` is a **RESTRICTED** picklist, so a
derived value the picklist does not contain fails at the Salesforce insert with
`INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST` — a failure mode that lives entirely outside
the function under test and cannot surface until a real record is written. The e2e case
therefore POSTs to the deployed `/admin/users` and reads the field back **from Salesforce**,
not from the endpoint's own response body; asserting on the response would only test the
response.

    PASS ✓  Sales Dealer -> Hierarchy_Level__c "Sales Manager"  (got "Sales Manager")
    PASS ✓  Sales Rep    -> Hierarchy_Level__c "Sales Rep"      (got "Sales Rep")
    PASS ✓  Admin        -> Hierarchy_Level__c "Client"         (got "Client")
    PASS ✓  Manager      -> Hierarchy_Level__c "Client"         (got "Client")
    PASS ✓  super admin + sales role is refused  (HTTP 400 SUPER_ADMIN_WITH_SALES_ROLE)

`Admin` was added to `DERIVATION_CASES` in this pass; the merge shipped with
Sales Dealer / Manager / Sales Rep only. Admin and Manager both collapse to `Client`,
and asserting both is the point: neither may come back as the literal string
`"Sales Rep"`, which is what the TEMP guard in `sundial-sf-query` keys on. That string
landing on a non-rep *is* the bug this change fixes.

### The bearer token came from the ZZ super admin, never from a live one

Per CLAUDE.md's test-user rule. Harmon's real super admins are working accounts; logging
in as one to test provisioning is the exact thing that rule forbids.

### New: a sweep that asserts the fixture set is unchanged

`verifyNoLeftoverZzUsers()` was added. Each derivation case already deleted its own user
in a `finally`, but per-case cleanup that silently fails leaves an eleventh ZZ account
behind — and `verify-access-matrix.mjs` enumerates ZZ accounts, so it would then test a
user nobody wrote an expectation for, while `audit-user-levels.mjs` would count it as
real. The sweep deletes any `tim+zz-` account outside the ten seeded slugs and *then*
asserts on what remains, so a failed per-case cleanup fails here rather than surfacing a
week later as a confusing matrix row.

    PASS ✓  only the ten seeded ZZ TEST users remain (Sundial_User__c)  (10 found)

Confirmed independently on the Supabase side afterwards: 10 ZZ auth users, 0 strays,
0 leftover `e2everify` accounts. Nothing was swept, meaning per-case cleanup did its job
this run — the sweep is a guard, not a crutch.

### Unchanged and still open

The `Battery_Qty__c = 4` drift on the designated test record (below) is untouched.


## 2026-08-26 — Domestic Content projects were all built from the wrong template

Every Acumatica project Layer-1 ever created was scaffolded **RS**. The template was
hardcoded from the first deploy:

```js
const PROJECT_TEMPLATE_MAP = { residential_solar: "RS" };   // RSDC absent entirely
const templateId = resolveProjectTemplate(DEFAULT_PROJECT_TYPE);   // always "RS"
```

RS/RSDC selection had been **specified in `docs/integrations/acumatica-budget-rework-v2.md`
since the first draft and simply never built**. The customer SOQL did not select any
domestic-content field either, so the information needed to decide was never read — this was
not a logic bug that got the answer wrong, it was a decision that was never made. Correct for
the overwhelming majority of jobs, which are non-DC; silently wrong for every DC one. One known
production project is affected and is being remediated by delete-and-recreate.

**One field now drives both halves.** The business owner ruled that
`Sundial_Customer__c.Domestic_Content_Eligible__c` (Yes/No picklist) is the single source of
truth: *eligible IS the election*. `"Yes"` → RSDC template **and** a $0.45/W rebate; anything
else → RS and zero. Trimmed and case-insensitive so a label edit does not break it, but not
permissive — it is a picklist, so only `"Yes"` wins.

That ruling also moved the calc. `budgetCalc.js` had been reading
`Sundial_Solar__c.Domestic_Content__c` — unrestricted free text, parsed permissively for
`yes`/`y`/`true`/`1`. **Two fields on two objects fed one decision, so the template and the
rebate could disagree** — which is precisely the state the budget push's DCREBATE row aborts
on (a non-zero rebate on an RS scaffold, where the income has nowhere to land). With both
sides on the same field they agree by construction, and the abort goes back to being a safety
net rather than a live hazard. `Domestic_Content__c` is out of `INPUT_FIELDS` and is now read
by **no Lambda**; a test asserts that setting it to `'YES'` changes nothing.

`sundial-acumatica-budget-push` needed no change at all — it keys off the calc output
`DC_Rebate_Amount__c` and off which scaffold actually exists in Acumatica.

**The diagnostic that was missing.** The DCREBATE abort only fires at budget-push time, long
after the wrong project exists, and it names the symptom rather than the input. The Layer-1
response now carries `summary.project.domesticContentEligible` alongside
`summary.project.templateId`, so the decision *and its input* are visible in the button
response at creation time, without re-reading Salesforce.

Suite 496 green (budget 208 checks, both DC branches covered). Built on
`fix/rsdc-template-selection`, **not deployed**.

## 2026-08-25 — the zip builder shipped a manifest it never checked

`v2-field-alignments.zip` failed Workbench Check with five "Not in package.xml" errors.
The zip was mine and the defect was mine.

**What happened.** The MODIFY generator re-reads the live org and only writes an `.object`
for objects that still have pending changes. Once the NS markup fix deployed, Customer had
nothing left to change — so the generator stopped writing Customer, rewrote `package.xml`
to two Solar members, and **left the previous run's `Sundial_Customer__c.object` on disk**.
The zip therefore carried five markup fields the manifest never declared.

**The builder printed the evidence and validated nothing.** Its entry table showed
`Sundial_Customer__c.object` at 20:08 and `package.xml` at 20:14 — six minutes apart. I
read that output and did not notice. **A report a human has to read carefully is not a
check**, which is the whole lesson: the builder already verified hashes and mtimes, neither
of which can express "these two files disagree about what is being deployed".

Two fixes, at both ends:

- **`zip-package.mjs` now validates manifest vs contents** and refuses to write. It parses
  `package.xml` members and every `.object` field list and compares both directions —
  fields present but undeclared (what Workbench rejected), and fields declared but absent
  (a deploy that would silently skip them). Re-run against the broken state, it reproduces
  Workbench's five errors **by name** and exits 1. Validation happens before any write, so
  a failed build cannot clobber a good zip. `npm run build-zips` propagates the non-zero.
  Scope is CustomField only; PermissionSet/Flow members have no file to compare against and
  are reported as unverifiable rather than waved through.
- **The generator now DELETES an object file when the object drops out of the package**,
  which is the root cause. It reports what it removed, because a file disappearing from a
  package is a real change to what gets deployed.

All 8 packages rebuilt clean, so no sibling carried the same defect. The rebuilt
`v2-field-alignments.zip` is content-identical to the `v2-burden-defaults-FIXED.zip` Tim
hand-corrected — same single object file, same two members.

**⚠️ The burden defaults are still `75` in the org.** Read with `forceRefresh` against a
control (`NS_Adder_1_Markup_Percent__c` correctly reads `0.25` from yesterday's deploy, so
describe does reflect deploys): `Labor_Burden_Rate__c` and `Commission_Burden_Rate__c` both
still read `75`. The packaging error is fixed and the corrected zip validated, but **the
metadata change has not actually landed** — consistent with a Check Only run that validated
and stopped. The 4,473-record DATA fix is unaffected and remains correct; this only governs
what NEW records inherit.


## 2026-08-24 — the percent-domain class, audited to extinction (D-063a)

Two more fields carrying D-063's defect, then an audit that found six more nobody was
looking for. Suite green: 208 budget checks, 35 formula checks, 496 node tests.

**The burden rates.** `Labor_Burden_Rate__c` and `Commission_Burden_Rate__c` on
`Sundial_Solar__c` shipped with `<defaultValue>75</defaultValue>` — 7500% — and **4,473 of
4,474 Solar records** carried it. Neither field is in any package in this repo; they predate
it and were made in Setup, so the MODIFY package (`v2-field-alignments`) was the only
vehicle, which is exactly what it exists for.

**This one had no cancelling error**, unlike the markup bug. `budgetCalc` divides by 100
once and correctly, so 7500 becomes a **75.0 multiplier** — every burden figure 100× too
large. It never bit only because **exactly one Solar record has ever completed a budget
calc**, and that record (`SOL-10014`, a test clone) holds the correct 75. Luck, not a
control, which is what `BURDEN_RATE_IMPLAUSIBLE` now replaces.

**The audit is the actual deliverable.** `scripts/audit-percent-field-defaults.mjs` sweeps
every Percent field on every Sundial object, checks the default literal against the decimal
rule *and* the stored data, and exits non-zero on any suspect. **Six of the ten instances of
this bug were found by the audit rather than by anyone noticing** — all on
`Sundial_Roofing__c` (`Burden_Rate__c` 20→2000%, `Labor_Markup_Percent__c` 35→3500%,
`Material_Markup_Percent__c` and `Other_Markup_Percent__c` 30→3000%,
`Commission_Markup_Percent__c` 20→2000%, `Commission_Rate_Percent__c` 2.5→250%), one bad
record each. Tim corrected those defaults and records directly in Setup.

Roofing has no calc engine yet, which is why they sat unnoticed. **When Roofing's budget
work starts, the burden and markup guards come with it** rather than after an incident.

**One false positive, documented rather than silently suppressed.**
`Customer.Proposed_Offset__c` has 1,563 records above 100% and that is correct — a system
routinely produces more than a customer uses. The fractional values (104.76, 113.03,
151.92) are the tell: a 100×-inflated 1% would read as a round 100. Exempted by name with
the reasoning inline, because an unexplained exemption is how a real defect eventually
hides.

**The automation question was answered empirically, because it could not be answered any
other way.** The repo's `Sundial_Budget_Recalc_Trigger` lists both burden fields as
`ISCHANGED` inputs, which on paper made 4,473 writes into 4,473 platform events. Tim
confirmed the Flow was never deployed and the SF→AWS relay never wired — and the
integration user **cannot read `FlowDefinitionView` or `ApexTrigger`** (`INVALID_TYPE`, no
View Setup), so there was no way to verify that from this side. So the fix script writes
**one record first**, re-reads it, and aborts if anything it did not write has changed. It
passed, and `Budget_Calc_Status__c = 'Pending'` held at **0** across the entire run.

That safety was **an accident of sequencing, not a design property**, and it is now a
standing rule in CLAUDE.md: when the recalc Flow is activated, bulk fixes must deactivate
it first — with the canary carrying the rule forward when nobody remembers the note.

**Outcome: 4,473 of 4,473 records fixed, 0 remaining at 7500.** The first pass wrote 4,471
and hit **2 transient `fetch failed`** network errors; the script re-reads the org every
run and only plans records still holding the broken value, so a second run cleaned them up.
`Budget_Calc_Status__c = 'Pending'` held at **0** from the canary through to the last write.

One gotcha caught in the process and now written into the script header: the first run was
invoked through a pipe (`| sed | head`), and **the shell reports the last command's exit
status**, so the partial write exited 0 and the non-zero signal was swallowed. The failures
were visible only because the script prints them. Do not pipe a real run.

Also swept up: two Customer records created between the D-063 data fix and the metadata
deploy still carried 2500 on all five NS markups. The sweep is idempotent, so re-running it
caught them.


## 2026-08-24 — percent-domain fix verified on the deployed org; a designated portal test record

Both Workbench packages landed (v3 8/8, v2-field-alignments 10/10) and the post-deploy
probe passes on the nose. `scripts/verify-ns-markup-postdeploy.mjs` automates the README's
manual check so it is repeatable and the restore cannot be forgotten:

- **Metadata**: `Total_Adder_Price__c` no longer contains `/100` on either object, the
  markup default reads `0.25`, and Customer's fields are now `Percent(18,4)`.
- **Arithmetic**: material 1000, hours 0, markup 25 (a true 25% in the REST domain) moved
  `Total_Adder_Price__c` by exactly **+1,250.00** — not +1,002.50 (formula not deployed)
  and not +26,000 (legacy 2500 surviving). Test record restored.

**A designated portal test record now exists**: `a1P7y00000AmyXCEAZ`, *"ZZ PORTAL TEST —
DO NOT USE"*, seeded by `scripts/create-portal-test-record.mjs` and pinned in CLAUDE.md.
Baseline `Total_Adder_Price__c` 16,387.50 / `Commission_Total__c` 3,834.50 / redline 1.85,
all three matching the org's own computation.

The reason is the Doug Malde false alarm earlier today, and the second half of that reason
matters more than the first. Triaging a save against a live customer was a risk taken for
nothing — but the live record was also a **useless witness**, because a record whose fields
were already null cannot distinguish "the save didn't send it" from "the save sent null".
The designated record is deliberately rich, including adders that carry no metadata default
and therefore hold values found nowhere else in the org, so a blanket-null save is
unmissable.

**Caught while seeding it:** the expected baseline in the script was wrong — 14,887.50
against the org's 16,387.50. The org was right; the script had omitted the two extra adders
it seeds itself (Derate 600 + Heat Detector 450x2 = exactly the 1,500 gap). Corrected, and
the script now asserts the baseline on every re-seed rather than printing it as prose.

**Hugo Quintana (`a1P7y00000AbJXNEA3`) is NOT fixed.** `Adder_Flat_Roof_Price__c` still
reads **220**, `Total_Adder_Price__c` 2,143,000 and `Commission_Total__c` **-2,123,506**.
Its `LastModifiedDate` is 21:16:52, which is this session's storage backfill — there has
been no later edit. Nicholas Suwyn *was* fixed (`Adder_Roof_Tile_Price__c` now 0.02,
commission +3,547.60, edited 22:20:20), so one of the two landed and the other did not.


## 2026-08-24 — the NS markup percent-domain bug: three domains, two cancelling errors

`<defaultValue>25</defaultValue>` on a Percent field never meant 25%. Salesforce evaluates
a Percent default as a formula expression in the **decimal** domain, so it meant **2500%**,
and Setup renders the expression back as `"25"` so nothing looked wrong. D-063. Suite
green: 204 budget checks, 35 formula checks, 496 node tests.

**The probe came first, and it was right to.** Tim had observed a save of `25` reading back
as `.25`, which does not fit "the default stored 2500" — so rather than reason about it,
`scripts/probe-percent-field-domain.mjs` wrote values through `sfUpdateRecord` on one
Customer test record and read both the raw field and the dependent formula field back.
Three domains, and they do not agree:

| Layer | Domain | A true 25% is |
|---|---|---|
| metadata `<defaultValue>` | decimal | `0.25` |
| REST API / SOQL | **display** | `25` |
| formula field reference | decimal | `0.25` |

The API echoes `25` unchanged. The `.25` Tim saw was the **formula** domain showing
through — which turned out to be the more expensive half of the bug.

**Two errors were cancelling, which is why nobody caught it.** Records held `2500`, the
`Total_Adder_Price__c` formula saw `25`, and its `Markup/100` produced the correct `1.25`
by accident. Fixing either side alone breaks it:

| | data `2500` | data `25` |
|---|---|---|
| formula `/100` (old) | `1.25` ✔ by accident | `1.0025` ✗ |
| formula no `/100` (new) | `26` ✗ | `1.25` ✔ |

So the formula's `/100` is gone (a formula already gets the decimal) and `budgetCalc`
**keeps** its `/100` (it reads SOQL, the display domain). Both now land on `1.25`, and
`verify.mjs` pins that to the probe's actual returned numbers rather than to assumed ones.

**The exposure was nil, and that is worth stating plainly.** Only 7 records carried `2500`,
all Customer, and *all of them had zero NS material cost* — the markup multiplied nothing.
Org-wide only 5 records have any NS material at all, and their markups are null or 0 except
one test clone. So this was a loaded gun rather than a wound: the first person to type a
material cost on one of those records would have posted a 26x markup through budgetCalc.

**Fixed data before formula, deliberately.** Data-first leaves a window where markup reads
as ~0% (understates the deduction, slightly overpays); formula-first would leave a 26x
window. 7 records written, 0 on Solar — which also meant zero recalc-trigger fan-out, since
`Sundial_Budget_Recalc_Trigger` watches those fields on Solar and would have published a
platform event per record.

**Two things found along the way, neither in the brief:**

- **The MODIFY generator was not idempotent.** Regenerating `v2-field-alignments` against
  an org where it had already deployed produced `225 Upgrade-Overhead-Overhead` on four
  labels — a blind `.replace()` re-applying. It would have shipped in this very deploy.
  The relabel is now applied at most once, and those fields correctly fall into the
  generator's own "already at target value" skip list.
- **Zipping is now a script.** `scripts/zip-package.mjs` writes the archive directly with
  forward-slash entries, so the "never use `Compress-Archive`" rule is enforced rather than
  remembered, and it prints each entry's mtime so a **stale zip** — which we shipped once —
  is visible before the upload. It also stops sweeping `generate.mjs` and `README.md` into
  the package, which Explorer had been doing.

`NS_MARKUP_IMPLAUSIBLE` now throws above 100% in `budgetCalc`, the same shape as
`PPW_PRICE_IMPLAUSIBLE`. Customer's markup fields are widened `Percent(6,3)` →
`Percent(18,4)` so the two objects stop disagreeing about what fits.


## 2026-08-24 — batteries and expansion packs priced as adders; commissions on battery deals were overpaid

Storage is sold **outside** the `Redline × watts` model, so nothing in `Redline × watts`
accounts for it — and its price was not being deducted anywhere. Every battery deal's
commission was therefore overpaid by the full battery + expansion price. D27 / D28.
Suite green: 199 budget checks + 496 node tests, 30 offline formula checks.

**The gate came first.** Tim created `Battery_Unit_Price__c` and
`Tesla_Expansion_Pack_Unit_Price__c` on both objects through the Setup UI; nothing was
written until a live describe confirmed both existed, were Currency(16,2) with the right
defaults, and were **readable by the integration user**. `describe()` only returns
FLS-visible fields, so an absent field and a missing grant look identical from the outside
— `scripts/probe-battery-adder-fields.mjs` is the durable version of that check.

**The formula change is two terms, and one of them looks like a bug.** On
`Sundial_Solar__c` the expansion pack is `Tesla_Expansion_Pack_Unit_Price__c ×
**Gateway_Qty__c**`. The names do not match on purpose: `Gateway_*` **is** the expansion
pack on Solar (§3 reuse — its label is literally "Tesla Expansion Pack Qty", `budgetCalc`
reads it, the Create Project map writes it), while Solar's `Tesla_Expansion_Pack_Quantity__c`
is an orphan nothing maintains. The tempting tidy-up would repoint the formula at a field
that is always blank and price every expansion pack at **zero**, so both `verify.mjs` and
the Lambda suite now assert the `Gateway_Qty__c` path works *and* that the `_Quantity__c`
path is ignored. Customer keeps its own `Tesla_Expansion_Pack_Qty__c`.

**The build-time guard earned its place within minutes.** `generate.mjs` predated
`assertFieldLimits()`; wiring it in immediately failed the build with
`Total_Adder_Price__c: description is 1082 chars, limit 1000`. That is precisely the
failure the v5 package hit through Workbench, caught here before a zip existed. Descriptions
now sit at 936 / 970 and print as `(tight)` — there is no room for another sentence, and the
build will say so rather than the deploy. Compiled sizes moved 3,086 → **3,229 bytes** of
5,000.

**A field default does not reach existing records**, which is the part that would have been
easy to miss: the formula change alone fixes nothing for history, because a null price
contributes 0. `scripts/backfill-storage-adder-prices.mjs` backfilled **29 records** (25
Customer, 4 Solar) — null-only, never overwriting a human-entered price, and refusing to
apply across more than one tenant since 9,950 / 7,900 are Harmon's numbers. Backfill ran
**before** the formula deploy deliberately, so the commission shift lands at once rather
than record by record; a post-run read confirmed prices set and commissions still unmoved.

**Acumatica reconciliation is a shorter list than it first looked.** A Customer's
`Acumatica_Project_ID__c` only says a project exists over there, not that a commission was
pushed — reading it as evidence produced 20 false positives. The real evidence lives on the
linked Solar record (`Commission_PO_M1/M2_Number__c`, `Budget_Pushed_At__c`), so the script
looks through the relationship instead. **Exactly one touched record has a real push, and
it is `SOL-10014 "ZZ TEST HOLLAND CLONE"`** (budget pushed 2026-08-07, blank commission).
No real customer commission that reached Acumatica is affected.

**The $2.5M class is now an error, and the sweep found more than expected.** Per-watt adder
prices multiply by watts, so a flat dollar total in one is a factor-of-thousands error —
`budgetCalc` throws `PPW_PRICE_IMPLAUSIBLE` above $10/W, before any adder maths runs, gated
on price alone rather than on qty. Brian Peters (`a1P7y00000AlufJEAR`) **is** fixed
(`Adder_Roof_Tile_Price__c` = 0.02). But he was not the only one:

| Record | Field | Value | `Commission_Total__c` |
|---|---|---|---|
| Customer `a1P7y00000AUk65EAD` — Nicholas Suwyn | `Adder_Roof_Tile_Price__c` | 246.40 | **−3,021,904** |
| Customer `a1P7y00000AbJXNEA3` — Hugo Quintana | `Adder_Flat_Roof_Price__c` | 220.00 | **−2,113,556** |
| Solar `a1Q7y00000JD2u7EAD` — SOL-9428 (TEST) | `Adder_Conduit_Attic_Price__c` | 450.00 | blank — latent |

Two live records carrying the original defect. The guard refuses them; the values still
need correcting on the records.


## 2026-08-24 — attribute-only sync for legacy projects, and the deferred field package built

`POST /projects/{recordId}/budget/attributes-sync` — a new mode on the budget-push Lambda
for jobs that will never go through the budget push: projects predating the integration,
budgeted by hand, or calculated by v1. Their Acumatica attributes still need to be current,
because that is what Harmon's accounting reporting reads. D26 / **D-061**. 484 tests green.

**The interesting design question was which gates to keep, and the answer was almost none.**
`Budget_Calc_Status__c = 'Calculated'` and the `Commission_Deal_Type__c` v2-rollout guard
both exist to stop a *wrong budget* being posted. This path posts no budget, so neither
protects anything — and both would fire on exactly the records the path exists to serve,
since a legacy record legitimately has a blank calc status and a blank deal type. Reusing
them out of consistency would have shipped a feature that refuses its own use case. The one
gate that survives is about capability rather than correctness: without an
`Acumatica_Project_ID__c` there is nothing to write to.

**Three independent things stop it touching Harmon's hand-entered commission figures**, and
specifying all three is not theatre — they fail in different ways. Scope (the commission
attributes never enter the body, and the filter lives inside `buildProjectAttributes` so a
caller cannot forget it) fails if someone adds an id to a list. Merge (D24) fails if
Acumatica changes semantics. Omit-blanks fails if someone helpfully normalises blanks to
empty strings. Depending on any one would make an unrelated future edit capable of
overwriting data a person typed in — and we know they did type it: `R261065` holds
`SLSCOM1 = 1538.00` / `SLSCOM2 = 2138.00`, matching neither commission rule.

**Synchronous, deliberately unlike the route next door.** The budget push self-invokes
because it writes ~20 lines with retries and can approach the ~29s cap. This does five round
trips. Async would buy nothing and cost the caller an immediate answer, forcing a UI to poll
a status field to learn what a single PUT did. Worth naming, because "match the neighbouring
route" is otherwise a reasonable instinct.

**No fourth gate constant.** `CREATE_GATE`, `PO_GATE` and `ATTR_GATE` each guarded a write
mechanic that had never been proved. This uses one that is hand-proved and in production, on
a strictly smaller attribute set. `ATTR_GATE` already covers this path anyway, since it runs
through the same `syncProjectAttributes`. Verification is a different matter and stays
mandatory: the silent-200 is a property of the API, not of the caller.

**The D-060 observability gap is closed as part of this**, because a second writer made it
untenable — the attribute-only path has no budget push to borrow an error field from.
`salesforce/v5-attribute-sync-fields/`: status, error, synced-at. Both paths write them from
**one** mapping function, since two callers building their own field maps would eventually
disagree about the same outcome, and a status field two systems disagree about is worse than
none. `Unverified` is kept separate from `Failed` (a write that may have partly happened
needs a different response from one that did not), and `Attribute_Synced_At__c` means
last-known-good and does not move on failure, so a stale record cannot look fresh.

**Route wiring failed, then shipped (same day).** `wire-attributes-sync-route.ps1` died at
`put-method` having already created the resource, printing nothing usable. The cause was a
trap this repo had already found and documented once:
**`--api-key-required $false` renders as the bare word `False`**, the CLI has no
value-taking form of that option, and it errored with
`Unknown options: --api-key-required, False` — so `put-method` never ran. Then **`2>$null`
swallowed the message**: under `$ErrorActionPreference='Stop'`, a native command's stderr
becomes a terminating `NativeCommandError`, which kills the script and discards the one
thing that would have explained it. Both traps are written up in
`wire-design-request-route.ps1`; the new script simply had not adopted that pattern, which
is the actual lesson — a documented trap only helps if the next script copies the fix
rather than the shape.

Repaired against the live gateway and deployed. Verified live: POST with a bad bearer
returns a **JSON 401** `AUTH_INVALID_TOKEN`, no auth header returns 401 `AUTH_NO_TOKEN`
(not 403 Missing Authentication Token), the OPTIONS preflight returns 200 with
`OPTIONS,POST`, and the ACAO header echoes the production origin.

Two things the repair itself taught. The Windows AWS CLI **cannot read a Git-Bash `/tmp`
path** — passing `file:///tmp/...` failed mid-repair and left the OPTIONS method without an
integration, briefly creating exactly the state that blocks every deploy on the API. And a
403 immediately after `create-deployment` was propagation, not a fault; the same call
seconds later returned the correct 401. Both are now noted in the script.

The rewritten script checks `$LASTEXITCODE` after every call, surfaces the real stderr with
PowerShell's ErrorRecord decoration stripped, tolerates named "already exists" outcomes so
a partial run is repaired by re-running, passes the MOCK template and CORS params as no-BOM
JSON files, and **refuses to deploy if any method anywhere on the API lacks an
integration** — because that blocks every deploy, not just its own route, and the symptom
points nowhere useful. A full idempotent re-run tolerated every step.

**Deploy fix (same day).** The v5 package failed its first Workbench deploy:
`Value too long for field: Description maximum length is:1000` —
`Attribute_Sync_Status__c`'s description was 1,137 characters. Trimmed to 929, keeping the
part a reader cannot reconstruct from the value names (why `Unverified` is not `Failed`)
and dropping the restatement of which attributes the sync covers, which the docs carry.

The interesting part is that **nothing local could have caught it**: the `.object` was
well-formed XML, the generator printed a tidy summary, and the only feedback was a
`componentFailure` after a zip, an upload and a Check Only. So the check moved to build
time — `salesforce/field-limits.mjs` now fails a generator before it writes, naming every
offender with its length and overage rather than one per deploy round trip, and each
generator prints headroom so a near miss is visible. Wired into v4 as well as v5, because
v4 deployed fine while sitting at **975 of 1,000** on `Commission_PO_M1_Number__c` — one
clarifying sentence from the identical failure. v4's generated output is byte-identical, so
the already-deployed package is untouched. 6 tests on the guard itself, because a build
gate that silently stops guarding is worse than none.

**One incidental fix.** `generate-dealer-vendors.mjs --check` compared raw bytes, so it
reported the generated module STALE after any `git checkout` on Windows — CRLF working copy
against LF generator output. The guard was firing on a checkout artifact rather than the
drift it exists to catch, and regenerating only "fixed" it until the next checkout. It now
compares normalised content. Found because it broke the suite on a fresh branch.

## 2026-08-24 — both Acumatica write gates open; Stages B and E ship in the release window

`PO_GATE` and `ATTR_GATE` are both `true`, and both stages are wired into the budget push
worker behind `runDownstreamStages`. 469 tests green. Recorded as D25 / **D-060**.

**The step 8 re-run produced the finding of the day, and it is not the comfortable one.**
A PUT into a properly **Canceled** purchase order returned `200` and the change persisted.
So `UPDATABLE_STATUSES` is not the integration agreeing with a rule Acumatica enforces —
**it is the entire rule.** Nothing at any other layer stops a silent edit to a released
document somebody downstream has already worked from. The check is now deny-by-default
(unrecognised, empty, null or absent status ⇒ frozen), and tests assert it is unbypassable
including the "no `Status` field at all" response shape and casing variants. Only `Canceled`
was actually probed; `Completed` and `Closed` were not, and we decided that must not matter
— every status off the allow-list is never-touch whether or not the API happens to agree.

Pinning that turned up a near miss worth keeping. Acumatica returns **`Canceled`**, one L;
`FROZEN_STATUSES` said `Cancelled` and had therefore never matched anything. Harmless *only*
because that list is documentation and the guard is the allow-list — had anyone ever written
the guard the tidier-looking way, `FROZEN_STATUSES.includes(status)`, a canceled PO would
have gone straight through it. That is the case for deny-by-default stated as an accident
that didn't happen rather than as a principle.

**What did not get proven, and shipped anyway.** Step 7's duplicate probe returned 28 on
both runs — the vendor's whole PO history, so the description filter isn't comparing what it
claims. Ruled a runbook defect rather than a gate blocker, on reasoning that holds:
idempotency here is the stored OrderNbr and never a scan, the first run's guid and OrderNbr
were unchanged across an update that moved the amount, and the behaviour is covered by
tests. It is still **an accepted residual risk rather than a proven negative**, which is why
the first-live-job watch — exactly one PO per milestone per project, ever — is the
compensating control and not boilerplate.

**Wiring, and the failure semantics that took the most thought.** Both stages run only after
a successful budget write: a PO raised against a budget that failed to push is a payment
authorised for numbers that are not in the plan. A downstream failure does **not** fail the
budget push — the lines really were written, and reporting `Failed` would leave
`Budget_Finalized__c` false and invite a re-push of work that succeeded — but it is never
silent: `Budget_Push_Status__c = 'Pushed'` with a non-null `Budget_Push_Error__c` is a
deliberate combination meaning "the budget pushed, and something after it needs a human".
An internal deal or a zero commission is not a problem (the PO engine has already written
`None`, and flagging that would train people to ignore the field), and neither stage may
throw past the wrapper, because an escaping exception would land in the worker's catch and
mark a genuinely successful push as failed.

**One gap shipped knowingly.** The attribute stage has no status/error fields of its own —
only the §4f PO fields were deployed — so a discarded attribute surfaces in that shared note
and in CloudWatch. Thinner than the PO side gets, and the same "log line nobody reads"
problem the §4f document argued against. Next field package; recorded rather than left
implicit.

Also closed: Q15 (BizRun is the sandbox — Tim's attestation), Q16 (Terms is per-vendor,
nothing asserted), Q17 (numbers padded to Harmon's convention). §4f fields deployed with
Read + Edit FLS. PO 016442 canceled. **Outstanding on Tim's side: the R261065 attribute
restore (runbook step 9), whose status was left unfilled in the ruling message.**

## 2026-08-24 — the commission PO engine's two Salesforce blockers close, and the hand-proof finds a bug

Q13 answered and §4f approved, so the two gaps that were "not code" are gone. The
remaining blocker is the hand-proof, which came back partly clean and — more usefully —
caught a defect that would have fired on the first live job.

**Q13 dissolved rather than resolving.** §6 read as though M1 fired at Site Audit Complete
and M2 later at Glass on Roof, which made "which field means each milestone" a gating
question. Harmon's actual workflow: **both POs are created on the first budget push and
updated until Acumatica freezes them.** So there are no triggers to identify. The two dates
are what each PO *carries* — `Audit_Date_and_DateTime__c` for M1,
`Scheduled_Install_Date__c` for M2, the same fields already feeding the AUDITDATE and
INCOMDATE attributes, so the PO and the attribute sync cannot disagree about a milestone.

Worth noting what the wrong reading would have cost. `planMilestone()` had always keyed on
"is there a stored OrderNbr", never on a date, so closing Q13 was mostly a **deletion** — a
trigger design that was never built. Had it been built, the failure would have been silent:
a dealer's M1 simply never raised on jobs where the audit field was not the one we guessed,
with nothing anywhere saying so.

**Where the dates go, and why the specimen could not answer it.** A live probe found the PO
header exposes `Date` / `PromisedOn` and the line `Requested` / `Promised` — and that on
both the specimen and the hand-proof PO, all four equal the order date, because nobody
typing a PO by hand changes them. The specimen therefore records the *default*, not a
preference. The dates now land on the line's `Requested` + `Promised`, with two guards: a
blank date sends nothing (reproducing the specimen exactly, which is the ordinary case on a
first push), and a date we do send is verified on re-read, so if Acumatica ignores it we
find out on the create rather than never.

**The §4f package is built as proposed** — `salesforce/v4-commission-po-fields/`, 8 fields,
collision-checked against 490 live fields. `Text(20)` for the order numbers because
`016442` loses its leading zero as a Number, the same trap as the vendor ids. With
somewhere to store an OrderNbr, `syncCommissionPos()` now exists; **its write order is the
design** — M1's number is persisted before M2 is even attempted, so an M2 failure or a
Lambda dying between the two cannot lose it and cause a duplicate M1 next push.

**The hand-proof caught a real bug.** `Terms` was in `SPECIMEN_DEFAULTS` as `30D`. The proof
PO came back `DOR` — and both are right, because Terms derives from the *vendor's* payment
terms. Left alone, `verifyCommissionPo` would have rejected a perfectly good Blue Sky Solar
purchase order on the first live job, called it a specimen mismatch, and pointed whoever
investigated at the wrong thing; the D4 map has 35 dealers who will not share terms. Terms
is now **recorded, not asserted**. This is the same mistake as the earlier `Status` one —
asserting externally-owned state under a message about the specimen — found this time by
live evidence rather than in review, which is the argument for the runbook existing.

**Two runbook steps did not land, and the runbook itself was wrong in three places.** Step 2
called a `Company` entity that does not exist in the endpoint, so the tenant was never
proved. Step 7's duplicate count returned 28 because it counted the dealer's pre-existing
POs on that project and never isolated ours. Step 8 ran against an `On Hold` PO — an
updatable status by design — so the 200 and the amount change were correct behaviour and
said nothing about frozen statuses. All three commands are fixed; the re-run is small.

**Two things need Tim, not code.** PO `016442` is still sitting at $9,999 against R261065
(step 9 was skipped). And the repo contradicts itself about whether `BizRun Tenant` is the
sandbox or production — `acumatica-budget-push.md` says sandbox, §1 of the rework doc calls
the same secret "live-tenant". On a runbook that creates payment documents, that needs
settling before the next run.

`PO_GATE.enabled` stays `false`. 62 tests on the engine, 441 across the repo.

## 2026-08-24 — the attribute sync's one dangerous unknown is answered: PUT merges

The attribute hand-proof ran on R261065 and came back clean. **A partial `Attributes` PUT
MERGES** — writing one attribute left the other ten untouched — so the omit-blanks rule in
`lib/acumatica-attributes.js` does what it was designed to do, no read-modify-write
redesign is needed, and the builder ships unchanged at 15 tests. Stage E's wiring is
unblocked. Recorded as D24.

**The run also produced its own justification.** R261065 was carrying
`SLSCOM1 = 1538.00` / `SLSCOM2 = 2138.00` — a total of 3,676 that matches neither the
third-party rule (which would give 1,838) nor the internal 75/25 one (2,757). The manager
and overhead pairs check out to the cent, so it is not a systemic error; it looks like a
hand-entered value. Which is the point: those are exactly the fields a REPLACE would have
silently wiped, and we now know they contain things no rule in this repo produced.

**Three smaller answers.** A PUT can *create* an attribute the project does not carry — 4
of the 14 were absent rather than blank on R261065, and the run added all four — but only
where the project's template defines it. Sending `''` clears a value, so "omit" and "send
empty" are genuinely different. And `SALESPERSO` accepts free text, so it is not a
controlled selector and needs no value-list mapping in the shape of the D4 map.

**One answer has a cost.** An unknown `AttributeID` returns `200` and is silently
discarded. The failure mode is specific and quiet: if a template change drops an attribute,
the sync keeps sending it, keeps getting 200, and that value stops updating with nothing in
the response saying so. **So the sync must verify by re-read** — the same discipline as the
referral line and the commission PO, arrived at from the same premise that a 200 is not
evidence. Comparing has to be by *date part*: we send `2026-07-14` and Acumatica echoes
`2026-07-14 00:00:00.000`, so a string comparison would report every date as failed.

**And one thing the runbook got wrong about itself: it had no cleanup step.** R261065 is
still carrying the run's test data, and step 3's output is the only record of the ten
original values. Step 9 now exists, pre-filled with them. Both runbooks also shared a
broken step 2 — a `Company` entity that does not exist in the endpoint — so neither run
proved its tenant; both now read it off the `client_id` suffix instead.

Left open as Q17: the sync writes money attributes unpadded (`2500`, `382.8`) where every
value already in Acumatica carries two decimals (`1538.00`, `250.80`). Attributes are
string-valued and Acumatica stores exactly what it is given, so this is a formatting
question for Harmon's reporting rather than a rounding bug — one line to change, but it
moves every money value the sync writes, so it is not ours to decide.

## 2026-08-24 — rulings on both hand-proofs: Q15/Q16/Q17 closed, verification built

All three open questions came back the same day, and two of them changed code.

**Q15 — `BizRun Tenant` is the sandbox**, the original handoff fact, and both runs' writes
were confirmed in both UIs. The interesting part is *why* the repo contradicted itself:
`acumatica-budget-push.md` called BizRun the sandbox while §1 of the rework doc called the
same secret "live-tenant", and **both were describing a pointer as though it were a
tenant.** `sundial/acumatica/connected-app` holds BizRun through the rework and gets
repointed at live at the end of the release window. So neither "the live secret" nor "the
sandbox secret" is a phrase that can stay true, and any doc using one goes stale silently
without anything failing. §1 now says so, and both runbooks' step 2 explains that the check
is not a formality you can skip once you have seen it pass — the answer changes.

**Q16 — Terms is per-vendor**, so the code assumption stands and nothing asserts it. Worth
recording that the hand-proof is what caught this: `Terms: 30D` sat in `SPECIMEN_DEFAULTS`
purely because the one specimen we had happened to be vendor 02118, and it would have
rejected a good Blue Sky Solar PO on the first live job while blaming the specimen. The
rule now drawn is the useful part — **assert a derived value when it is a property of the
document, record it when it is a property of the vendor.**

**Q17 — pad, and it is done.** Money to two decimals, KW to three, matching what Harmon
already has in the system. Implemented as `ATTRIBUTE_DECIMALS` plus a `decimals` argument
on `formatAttributeValue`, per-attribute rather than one rule for all numbers, because
Harmon's convention is not uniform. The pinned R251282 expectations now match the live pull
**textually**, which is what "reproduces the live attributes exactly" always implied and
did not previously mean.

**Verify-by-re-read is approved and built.** `verifyAttributeWrite` separates `missing` (a
200 followed by silent discard — the template does not define that attribute here) from
`mismatched` (present, wrong value). Dates compare by date part, and that is load-bearing
rather than lenient: Acumatica echoes `2026-07-14` as `2026-07-14 00:00:00.000`, so a
string comparison would flag all five lifecycle dates on every run — and a check that
always cries wolf gets switched off, which is worse than not having one. The silent-200 is
now documented as a **standing hazard** rather than a finding, because it is how the API
behaves and anything writing attributes has to assume it. 24 tests on the module, up from
15; 450 across the repo.

**One thing for Harmon rather than for us.** R261065's hand-entered `SLSCOM1/2` are
confirmed as normal practice today. On integration-managed jobs the sync is authoritative
and will overwrite them — intended, and a behaviour change they should hear about from us
before it ships rather than notice afterwards.

Both gates stay closed. The PO runbook's steps 7 and 8 re-runs and the 016442 / R261065
cleanup are Tim's, in progress.

## 2026-08-22 — the three PO/attribute TODOs close: dealer map, commission PO engine, attribute sync

D4's vendor map, Q5b's live PO specimen and Q10's SALESPERSO source all landed together,
which unblocks execution-plan stages D and E. Both are built; both are gated off pending
hand-proofs, and the PO engine has two further blockers that are not code.

**The dealer map is generated, not hand-written.** The CSV is the source of truth and the
thing worth reviewing in a PR; `scripts/generate-dealer-vendors.mjs` emits the module, and
`--check` is wired into a test so an un-regenerated CSV is a red suite rather than a
lookup quietly returning last week's answer.

Matching is **trim, then exact** — deliberately stricter than the tax-zone map next door,
which case-folds and strips punctuation. That map takes free-text city names a human
typed; this one takes picklist values, where the exact string is known and a near-miss is
a signal that something is wrong rather than a spelling to forgive. Ten dealers carry two
picklist spellings each and are mapped as separate keys to one VendorID, including
`Residental Solar Brokers` alongside `Residential Solar Brokers` — deleting the
misspelling would break every deal carrying it, the same trap as Acumatica's `RESIDENTAL`
inventory id.

Four refusals rather than one, because each needs a different fix: `internal`, `inactive`,
`unmapped`, `blank`. The Harmon Solar exclusion is **belt-and-braces** as specified — the
deal-type gate in the PO engine is the primary defence and does not consult the sales
company at all — and both are tested, including the case where the gate is bypassed.

**The coverage check is the finding worth acting on.** Cross-referencing the map against
the live picklist: 35 of 56 active values resolve, and **19 do not — carried by 128
existing Solar records.** Every one of those is a commission PO that will refuse, which is
correct behaviour and useless as a surprise, so `scripts/verify-dealer-vendor-coverage.mjs`
turns it into a list with record counts. Logged as Q14 for Harmon.

**The PO engine is built around one asymmetry.** The budget push updates scaffold lines,
where a wrong number is corrected by the next push. A purchase order authorises a
*payment*: a duplicate is Harmon paying a dealer twice, a wrong vendor pays the wrong
company. So every write is create-then-verify-by-re-read, and the create body is
deliberately **minimal**. Account 5450, Subaccount 02, TaxCategory LABSERV, Warehouse and
Location MAIN, Terms 30D, Branch HARMON, LineType Non-Stock are all derived from the item
and the vendor — sending them would put a second, silently-drifting copy of Harmon's
configuration in this repo, so they are verified against the specimen instead of asserted.

The M1 cap reproduces R251282's live split exactly (2,500 / 4,814 on a 7,314 commission),
and that a round 2,500 shows up in real attribute data is the best evidence available that
§6's rule is stated correctly — so it is the pinned regression case. M1 is rounded and M2
is the remainder, never rounded independently, so they always sum to the cent.

**A design error caught by its own test:** I first listed `Status: "Open"` among the
specimen's derived defaults, which made verification reject every On Hold purchase
order — and reject it with a message about the specimen, pointing at entirely the wrong
thing. Status is mutable lifecycle state, not configuration Acumatica derived once. It is
now checked only where it means something: the freeze rule, and a separate check that a
*brand new* PO has not arrived already frozen, which would leave it permanently
uncorrectable.

Idempotency is the stored OrderNbr and nothing else. The rejected alternative — searching
Acumatica for a PO whose description looks right — matches a hand-typed order and misses a
renamed one, and both failure modes are a duplicate payment. The description is a label.

**Two blockers on the PO engine are Salesforce-side and I have not worked around either.**
A describe confirms no `Commission_PO_*` field exists, so there is nowhere to store the
OrderNbr and therefore no idempotency at all. Eight fields are proposed in a gap list
**for review rather than built**, because naming fields on Harmon's behalf is how an org
ends up with two fields meaning the same thing. Text not Number for the order numbers —
`016102` loses its leading zero as a Number, the same trap as the vendor ids. Worth
flagging that `Bill_Out_in_Acumatica_Requested__c` / `_2__c` already exist and are labelled
M1/M2: they are AR request markers, not this AP purchase order, but they sit close enough
that the reading should be confirmed before more M1/M2 fields go in beside them.

The second is Q13: §6 fires M1 "at Site Audit Complete" and M2 "at Glass on Roof", and
neither exists as a field. There are candidates, but picking one is guessing about when a
dealer gets paid. There is, however, a `Days_to_Glass_on_Roof__c` **formula** on the
object — whatever date it subtracts from is the M2 trigger, and reading it in Setup is a
thirty-second answer that the integration user cannot get for itself (no Metadata API).

**Attribute sync closes Q10 and has one rule that is easy to get backwards.** SALESPERSO
is the sales-company field, which means the attribute named "Sales Person" carries the
selling *company* — "Harmon Solar" on an internal deal. That matches the live data, so it
is documented rather than worked around.

The trap is that the rep milestone pair follows a **different split from the other two**.
Manager and overhead are 75/25 whichever way the deal was sold; the rep pair is the capped
milestone rule for third-party but **75/25 for internal** (D16). An internal deal raises no
PO yet still gets SLSCOM1/2, because the money goes through payroll and the attributes
still have to show it — and using the capped rule there would understate the first payment
on every internal job over $5,000, which under D19's redline model is most of them. It also
has to read the internal amount field rather than the third-party one. All three splits are
pinned against R251282's live values.

Blanks are omitted rather than sent as empty strings, so an unreached milestone can never
erase a date somebody typed into Acumatica by hand. **That protection rests on an unproven
assumption** — that a partial `Attributes` PUT merges rather than replaces — and step 5 of
the attribute runbook is the test for it. If it replaces, the sync needs a
read-modify-write cycle before it can be wired at all, which is a design change rather
than a fix.

Both runbooks carry the tenant-identity check from the referral-line proof. The PO runbook
also records what a purchase order does to the SLPC OUT line's committed columns: the
budget push writes `OriginalBudgetedAmount`, so there is no conflict by construction, but
step 6 checks that rather than assuming it — and its step 8 probes whether Acumatica
enforces the freeze rule itself or whether ours is the only thing preventing a silent edit
to a released document. Either answer is useful; the second one is worth knowing.

Repo-wide: **419 tests green** (53 new — 14 dealer map, 39 PO engine, 15 attributes, less
overlap in the count).

## 2026-08-22 — D20 hand-proof passed; create gate opened

Tim ran the runbook against the sandbox (project `R261065`) and all five gates passed:
PUT-without-id inserts, `AccountGroup` and `Type` come back `OTHER`/`Expense`,
update-by-guid updates in place, no duplicate, count 1 throughout. `CREATE_GATE.enabled`
is now `true`.

**The result that mattered was the derivation one.** Acumatica *does* derive `AccountGroup`
and `Type` from the inventory item's posting class rather than taking them from the body —
and it derives exactly what the mapping expects. Both are parts of the natural key, so the
alternative outcome was a real line sitting under a key the mapping could never match,
with the fix being a re-key of the mapping row rather than anything about the verifier.
`REFERRAL_LINE_KEY` stands as written and no mapping change was needed. Since the sandbox
is a refreshed copy of live, those posting classes are live's own configuration, which is
what makes a sandbox answer evidence about live here.

**The gate assertion inverted rather than disappeared.** The test that read "ships CLOSED"
now reads "ships OPEN, on the strength of the sandbox hand-proof" and asserts `true`. The
point of that test was never that the gate is off — it was that a change to it is a visible
diff someone signed off on, and that property is symmetric. Closing it again is still a
complete rollback to the pre-D20 loud abort, with its own test, so "set it back to `false`"
stays a real answer if the create path misbehaves in production.

**Opening the gate broke three tests, and two of them were right to break.** The suite's
`withCreateEnabled` helper reset the gate to a hard-coded `false` in its `finally`, which
was correct only while `false` was the committed value — with the gate open it would have
leaked a CLOSED gate into every later test and made the suite order-dependent. It now saves
and restores. The other two were tests that faked "a missing scaffold line" using the
referral line, which with the gate open is now a *create* rather than an abort: the
missing-line test moved to GENM (still update-only, and a template missing it is a broken
scaffold), and the optional-row-with-its-own-message test moved to the DC rebate, which is
now the only row where that mechanic applies.

Added one test worth its keep: a create resolved against the **real 38-line RS harvest**
rather than the synthetic scaffold. The D20 branch tests build their scaffold from
MAPPING_ROWS, so they agree with the mapping by construction and cannot say anything about
the actual template. This one asserts the harvest genuinely has no `GENO/REFERRAL` line,
still has its `GENO/<N/A>` sum line, and that a referral fee against it produces exactly one
create. 57 tests.

**The runbook gained a tenant-identity check, and it is the durable part of this.** Tim's
observation: sandbox and production share a base URL, and because the sandbox is a
refreshed copy of live, project IDs exist in both. A transcript showing `R261065` and a
`200` therefore does not say which system the write landed in — the secret's contents
decide, and the secret changes without the URL changing. New Step 2, before the first
write of any future proof, records `client_id` and `username` alongside a server-side
`/Company` read, and both must agree. The old "confirm `$BaseUrl` is the sandbox" note was
worse than useless and is replaced with a warning that the base URL is not an identifier.

That check applies retroactively to this very proof, which predates it, so §Results says so
plainly: the sandbox attribution is Tim's attestation — he ran it and knows which
credentials were loaded — rather than something the transcript establishes. Recording the
distinction costs a sentence and means the next person reading the evidence knows exactly
what kind of evidence it is.

The runbook is now written as a reusable procedure rather than a record of one run: the
project ID is a variable with `R261065` as the worked example, the step numbering shifted
to fit the new Step 2, and it closes with a "for the next write-proof" section carrying the
tenant rule and the `summary.created` watch item.

## 2026-08-22 — D20: the referral line the push creates, shipped disabled

The REFERRAL question resolved the other way from D13's plan. Harmon will not add the line
to the RS/RSDC templates, so a job carrying a referral fee has nowhere to post it and the
push has to create the line itself. That makes this the only insert anywhere in the
integration, which is the fact the whole design is arranged around.

**The key changed, and the key change is the sharpest edge in this piece of work.**
`REFERRAL | OTHER | <N/A>` becomes `GENO | OTHER | REFERRAL | Expense` — Harmon's
authoritative spec. The new key shares its ProjectTaskID with the other-costs sum row
(`GENO | OTHER | <N/A>`) and differs only on InventoryID. That is fine, and it is fine for
a reason worth stating: they are two distinct lines under one task. But if those two keys
ever collapsed into one, the matcher would see two mapping rows pointing at one line and
**sum them** — posting the referral fee into the GENO other-costs total, silently, with a
total that looks entirely reasonable. There is a test named for that.

The change also broke three existing tests in an instructive way. They simulated "the
referral line is absent" by filtering the scaffold on `ProjectTaskID !== "REFERRAL"`, which
after the key change removes nothing; and one test removed all GENO lines to check
skip-zero, which now removes two lines instead of one and would have tested something
else entirely while still appearing to pass a different assertion. Both are fixed to filter
on the full key, and the helper is named `withoutReferralLine()` so the next person does
not have to rediscover why.

**Three branches.** Present → update by guid, business as usual, and that holds even with
the gate open. Absent with a zero amount → inactive, which is every job that has no
referral fee. Absent with a real amount → create, then re-read and verify, after which a
re-push is an ordinary update. That last clause is tested rather than assumed: the test
creates the line, pushes again at a different amount, and asserts an update-by-guid, zero
creates, and still exactly one referral line on the project.

**Create-then-verify, and the asymmetry that justifies it.** An update that half-fails
leaves a wrong amount, which the next push corrects. A create that half-fails leaves either
nothing — money silently unposted — or two lines, and a duplicate breaks the
exactly-one-match invariant so that *every future push on that project aborts*. Neither
is self-healing, so neither may be reported as success on the strength of a 200. The
verifier re-reads and checks four things: exactly one line with the key, a guid, the
amount we sent, and AccountGroup/Type as expected.

**Those last two checks caught a flaw in my own verifier on the first test run.** Acumatica
may derive AccountGroup and Type from the inventory item's posting class rather than taking
what we send, and both are parts of the natural key — so a derived value produces a real
line under a key we did not ask for. My first version reported that as "no line came back",
which is exactly backwards: the line exists, it is just keyed differently, and the message
would have sent someone hunting for something sitting right in front of them. The verifier
now looks for a near-match on task + inventory before concluding nothing exists, and names
the key part that changed.

An unverified create aborts the whole push before any other line is written. Creates run
first for that reason: the one case where the project's state is unknown should not also
have twenty updated lines to reason about.

**On the gate, since the brief left the mechanism to me: a repo constant, not an
environment variable.** `CREATE_GATE = { enabled: false }`, with a test asserting the
committed value is `false`. An env var can be flipped in the AWS console with no commit and
no review, and this repo has already been burned once by a load-bearing untracked dashboard
setting; enabling the only write that can add rows to Harmon's books should be a diff
someone signed off on. It is a mutable object rather than a `const false` so the tests can
exercise the enabled path — a gate whose open state is untested until the day it opens is
not much of a gate. While closed, the behaviour is *exactly* pre-D20: a loud abort before
any PUT, carrying a message that tells the user to add the line by hand. That is pinned by
its own test, because "disabled" has to mean unchanged rather than quietly different.

Creation is guarded on three redundant conditions — the row opts in, its key is exactly the
referral key, and the gate is open — and the create function re-checks its own
preconditions rather than trusting that a future edit upstream kept them. A row that opts
in without being the referral line falls through to the ordinary missing-line abort;
tested.

**The sandbox hand-proof runbook** (`docs/integrations/acumatica-referral-line-create-runbook.md`)
is five REST calls against BizRun R269999: mint a token, create, re-read for the guid and
the two derived fields, update by guid, re-read to prove no duplicate. It exists because
the unit tests prove the code handles five ways Acumatica might behave, and cannot say
which one is real. Two of its possible outcomes stop the project rather than continue it —
"Inventory item REFERRAL not found" means Harmon creates the item first, and a 405 on
PUT-without-id means D20 is not implementable as designed. Both are written up as complete,
useful answers rather than failures.

Tests: 56, up from 38. All three branches, gate open and closed, and four ways a create can
go wrong: rejected, 200-with-nothing-created, 200-with-a-duplicate, and wrong AccountGroup.

> **Gate opened later the same day** — the hand-proof passed. See the entry above.

## 2026-08-22 — D21: neither rep commission line is burdened

Harmon's ruling on the burden basis, one day after Stage 2 shipped it the other way:
**commission burden = 75% × (management + setter) only.** Not the external rep line
(which never was burdened) and **not the internal redline commission** (which Stage 2
was). The REVISED workbook's J12 disagrees — its burden array includes the internal rep
cell — and it is superseded rather than reconciled. The reason is the one Stage 2 flagged
as "correct but surprising": under the redline model the internal rep amount is an order
of magnitude larger than it was when that array was written, so a rule that was reasonable
against a PPW-derived figure stopped being reasonable against a redline-derived one.

Effect is confined to internal deals. On the fixture job, burden goes **10,939.50 →
415.50**, which is exactly what the same job sold externally produces. That is the shape
of the ruling in one number: routing now picks the Acumatica line and nothing else.

**Nothing in the pinned fixture moved, and that is the risk.** The worked example is an
EXTERNAL deal, so the internal rep cell is zero and the old and new burden formulas agree
to the cent — all 88 cell and 55 field expectations passed the amendment untouched. A
fixture that cannot fail is not evidence, so three behaviour tests carry D21 instead: the
internal case pinned at 415.50, an equality assertion that external and internal burden
match, and a scaling check that multiplying the rep amount by ten moves burden not at all.
The last one is the useful one — a basis bug that happened to be small on the fixture
would still show up there. The comment at the calc says the same thing, because the next
person to compare the code against the workbook will find the workbook and think the code
is wrong.

The push side needed no arithmetic change: the BURDENEXR · SALESCOMM row reads the single
`Commission_Burden_Amt__c` field, so the ruling reaches Acumatica through the calc. Its
`note` did name the old component basis, and that is corrected — the note is what a
reviewer checks the posted number against, so a stale one is worse than none.

188 checks (was 186), 38/38 push tests.

## 2026-08-21 — D19 redline commission model, Stage 2: the calc stops computing the rep commission

Stage 1's eight formula fields deployed clean, and the live org answered the one question
the offline harness could not: a SOQL read of real Solar records with no sales company set
came back with blank redline, blank commission and blank $/W rather than zeros. That is
`BlankAsBlank` propagation confirmed on production data instead of a hand-flipped test
record, which is a better proof than the README asked for.

Stage 2 is the calc side. The shape of the change is that **budgetCalc no longer computes
the rep commission at all** — it reads `Commission_Total__c` in dollars off the record and
decides only where to put it. Routing is by sales company alone: `Harmon Solar` means
INTERNAL (SLPC · LABOR · SALESCOMM, burdened), anything else non-blank means EXTERNAL
(SLPC OUT · OTHER · M1&M2COM, not burdened). Management, setter and the 75% burden rule
are untouched.

**The comparison is case-insensitive and trimmed, and that is not tidiness.** Salesforce
formula `=` on text ignores case, so the deployed formula already treats `HARMON SOLAR` as
internal. If the calc were stricter than the formula, a record could take the *internal*
redline from the formula and the *external* routing from the calc — the right commission
posted to the wrong line, with both halves individually defensible. Four spellings are
pinned in a test for exactly that reason.

**Two things now fail loudly instead of producing a number.** A blank sales company throws
`SALES_COMPANY_MISSING`: defaulting it to external would quietly pay the external redline
on every record somebody forgot to fill in, and the formula already refuses to guess, so
the calc matches it. A blank `Commission_Total__c` on a record that *does* have a company
throws `COMMISSION_TOTAL_UNAVAILABLE` — that combination is impossible from the formula, so
the realistic cause is the integration user lacking Read FLS on it, and a missing grant
reads through SOQL as an absent field. Treating that as zero would post a budget with no
commission on it and nothing to indicate why. Zero itself is explicitly *not* blank: a
redline that eats the whole contract is a legitimate answer, and a test pins it.

I also mapped `BudgetInputError` to **HTTP 422 with the message** rather than the bare 500
`server_error` it used to fall through to. That is slightly beyond the brief, and the
reason is the next paragraph.

**The rollout finding, which is the thing to actually decide about: 3,697 of 4,474
`Sundial_Solar__c` records — 83% — have no sales company set.** Every one of them will now
refuse to recalculate. This is survivable only because **exactly one record currently has a
calculated budget**, so nothing in production depends on recalc today. But populating that
field is a data task that has to happen before any bulk recalc, and if the button had kept
returning an opaque 500 the first person to hit it would have gone looking for an outage
instead of at an empty field.

**One consequence of leaving the burden rule alone is worth stating out loud.** Third-party
commission is still unburdened and internal still is, which under D19 means an internal
deal now carries 75% burden on the *whole* redline commission — a far bigger number than
the old PPW model ever produced. In the fixture the same job burdens at 415.50 sold
externally and 10,939.50 sold internally. That is correct, and it is also exactly the kind
of gap that looks like a bug to someone comparing a v2 figure to a v3 one.

> **SUPERSEDED THE NEXT DAY — see the D21 entry above.** Flagging the 10,939.50 as
> "correct but surprising" turned out to be flagging it to the right people: Harmon ruled
> that neither rep line is burdened, so the internal figure is now 415.50 and the
> paragraph above describes behaviour the code no longer has.

**The snapshot rate cells now hold a derived rate.** J7/J8 used to echo the input PPW;
under D19 there is no input PPW, so they carry `Commission_Total__c ÷ watts` on whichever
side the deal routed to and zero on the other. Otherwise the snapshot would show a rate
that does not multiply out to the amount printed beside it. A test asserts
`J7 × watts = K7` and `J8 × watts = K8` rather than pinning the numbers, so it stays true
if the example changes.

**The fixture is now a deliberate hybrid, and it is documented as one.** Non-commission
cells are still the REVISED workbook's own cached values, extracted cell-by-cell; the
commission block and everything downstream is re-pinned to the D19 worked example (36502
contract, 8,800 W, external non-Lightreach, 3,110 of adders → 17,112 at $1.9445/W). The two
halves combine legitimately because the workbook and the `Total_Adder_Price__c` formula
agree on the 3,110 — that agreement is the joint.

**A visible consequence of the hybrid: GP comes out at −6,136.98.** The workbook's cost
example and the D19 commission model were never priced against each other, so a 17,112
commission on a 36,502 contract leaves 18,420.50 to cover 24,557.48 of job cost. Both
halves are individually correct and the test is doing its job by reproducing that exactly.
The note at the assertion says not to fix it by tuning the contract until GP goes positive,
because that would unpin the cost cells from the workbook they came from. GP plausibility
is a question for a real record with real Harmon numbers.

**The push lambda needed no code change, but it needed checking.**
`Commission_Deal_Type__c` is still its v2-engine marker, and D19 changed *what* sets it, so
there is now a test asserting the calc always populates it under the new rule. Two comments
were wrong and are fixed: the marker guard tests *emptiness*, not membership, and the
reason matters — a record calculated before D19 can legitimately hold `None`, and it is
still a v2 record whose amounts the mapping can read. Guard 1a (both rep amounts non-zero)
is now purely stale-or-foreign-data defence, since the calc routes one amount to one line
and can no longer produce that state itself. 38/38 push tests still pass.

The two PPW fields are gone from `INPUT_FIELDS` and from every read, and a test pins that
they are **inert** — setting them changes nothing and does not resurrect the old ambiguity
error. The fields stay on the objects for history. One piece of collateral: the deployed
description on `Internal_Rep_Commission_Amt__c` still says it equals
`Internal_Rep_Commission_PPW__c × watts`, which is no longer how it is computed. Logged as
a cosmetic description-only alignment, not worth a deploy on its own.

Suite: **186 checks** (88 cells / 55 fields / 16 extras / 27 behaviours) as built, up from 175 — 188 after the D21 amendment the next day. Every
2200-based expectation is gone, grep-verified.

## 2026-08-21 — D19 redline commission model, Stage 1: formula-field package (DEPLOYED)

> **Amended after Tim's Check Only, 2026-08-21.** The package used
> `<formulaTreatBlanksAs>BlankAsBlanks</formulaTreatBlanksAs>`; the Metadata API enum is
> **`BlankAsBlank`**, singular, and Check Only rejected all eight fields with
> *"'BlankAsBlanks' is not a valid value for the enum 'TreatBlanksAs'"*. One-word fix in
> the generator, regenerated, formulas and sizes unchanged. Worth noting as the thing the
> offline harness structurally cannot catch: `verify.mjs` evaluates formula *semantics*
> and never touches the surrounding metadata envelope, so a bad enum, a bad attribute
> name or a bad type sails straight through it. Check Only is the only gate for that half,
> which is why it is step 1 of the deploy checklist.
>
> Also corrected here: the check count is **20**, not the 22 first reported. `verify.mjs`
> now prints its own total so the number in a doc cannot drift from the number that runs.

New commission design, recorded as D19 and superseding the PPW-input model entirely:
`Total Commission ($) = Contract − (Redline × watts) − Total Adder Price`, redline chosen
by deal type × finance source. Stage 1 is the Salesforce side only — eight formula
fields, four per object, package-only, stopping for Tim's deploy.

Formulas rather than number fields is the whole shape of it: nothing writes them, they
cannot drift from their inputs, and a rep can see the commission on the layout before the
budget calc has ever run.

**Three things the live describe settled before a line was written.** The Lightreach
picklist value is spelled **`Lightreach` on Customer and `LightReach` on Solar** —
harmless because Salesforce formula `=` on text is case-insensitive (which is why
`EXACT()` exists), but each formula uses its own object's spelling so nobody has to know
that. Customer's `Sales_Type_Partner__c` is an **unconfigured placeholder holding only
"Value 1"**, so the Customer formulas use `Financing_Partner__c` as the brief specified —
worth recording, because pointing Customer at the "matching" field name would look like a
tidy-up and would silently break every Customer redline. And **`Commission_PPW__c`
already exists on BOTH objects** (not just Solar): it is a calc output covering *all*
commissions ÷ watts, so the new field is `Commission_Total_PPW__c` and the difference is
spelled out in the README, since the two will sit next to each other on a layout.

**Compiled size was the real constraint, and it did not fit on the first attempt.**
Salesforce inlines a referenced formula, so `Commission_Total` carries copies of both
fields it names and `Commission_Total_PPW` carries copies of all three;
`Total_Adder_Price` alone is ~40 field references. The natural

    IF(OR(ISBLANK(Commission_Total__c), watts=0), NULL, Commission_Total__c/watts)

names `Commission_Total__c` twice and compiled to **~6,000 bytes against a 5,000-byte
limit**. Two restructures fixed it: reference it exactly once (the ISBLANK branch is
redundant under `BlankAsBlank`, since a blank numerator divided by anything is blank),
and factor the watts term out of the four per-watt adders instead of repeating it. Worst
case is now **3,086 bytes, 62% of the limit**, and the generator prints source and
inlined size on every run so the next person changing a formula sees the headroom.

**`verify.mjs` is the piece I would keep if I could only keep one.** It reads the actual
`<formula>` text out of the generated `.object` files, transpiles the small subset of the
formula language into JavaScript, and evaluates it against worked examples — deliberately
not a reimplementation of the maths, because the thing under test is the text that gets
deployed. On its very first run it caught a **precedence bug**:
`Commission_Total__c/BLANKVALUE(System_Size__c,0)*1000` parses left-to-right as
`(Total / kW) × 1000`, out by a factor of a million, and it would have shipped looking
entirely plausible. Watts is parenthesised everywhere now. 20 checks pass, covering the
worked example on both objects, all four redlines, the casing difference, blank company,
zero watts, blank finance, no adders, per-watt × qty, and NS markup + labour.

**Blank handling is where the design has an opinion.** A blank sales company yields
**NULL, not the external rate** — defaulting it would quietly pay the wrong commission on
every record someone forgot to fill in, and a blank field is a question somebody answers
whereas a wrong number is one nobody asks. A blank *finance source* does fall through to
"other", which is different and deliberate: "not Lightreach" is the common case and a
genuine default, while "no sales company" is missing data.

The one thing the offline harness cannot prove is Salesforce's `BlankAsBlank`
propagation, which the null-handling leans on. So the README ends with a 30-second
post-deploy check on a real record: flip through all four redlines, then blank the sales
company and confirm all three downstream fields go blank rather than showing a number.

**33 and 1.75 are hardcoded in the NS term, like the redlines themselves**, and the
README says why: they are constants of the commission *model*, not per-job parameters.
Reading `Battery_Labor_Rate__c` there would let a per-job budget override silently change
what a rep is paid.

Also recorded: **Q7 is obsoleted and §4e is cancelled.** Per-adder commission formula
fields have nothing left to compute — adders now reduce the commission pool in aggregate
rather than each earning a rate.

Stage 2 (the calc amendment, the PPW-field retirement, and re-pinning the fixture to the
redline example) does not start until Tim confirms the package is deployed.

## 2026-08-21 — harvest results applied to MAPPING_ROWS v3 (D18)

The two live reconciles came back (R261077 RS, 38 lines; R261066 RSDC, 39) and settled
every open key. Three fixes, one of which is a change to the matching *order* rather than
to any row.

**`SLPC OUT` has one space.** Both scaffolds agree, so the REVISED sheet's two-space H7
label is a typo in the sheet, not the Acumatica task id. One of the two harvest problems.

**`ENGR`, `SUBCON` and `SOFTWARE` all exist exactly as §5 guessed** — all three flip
provisional → harvested. No provisional keys remain anywhere in the mapping.

**DCREBATE is `DCREBATE | BILLING | <N/A> | Income`, and it is the *only* difference
between the RS and RSDC templates** — 38 lines vs 39, one line apart. Activated out of
`PENDING_HARVEST_ROWS` with conditional semantics: present (RSDC) → income-always, written
even at 0; absent (RS) → inactive when the rebate is 0, but **aborts** when it is not,
because a non-zero rebate on an RS-template project means someone ticked Domestic Content
on a project built from the wrong template and the income would otherwise vanish
silently. The abort message says exactly that. Q12b fell out of the same data: BALANCE
excludes the rebate, so that row is unchanged.

`PENDING_HARVEST_ROWS` is now empty but **kept**, along with its guard. It is the
mechanism that stopped an unkeyed $0.45/W income line being dropped for the whole time
its key was unknown; an empty array costs nothing and the next unkeyed line drops
straight in.

**REFERRAL genuinely does not exist in the live template**, on either project — D13
predicted it. The interesting part is what that broke: under the old order (match, *then*
skip-zero) a missing line failed **every** push, including the overwhelming majority of
jobs that have no referral fee at all. So the ordering is now **skip-zero before the
≠1-match check**, and applied generally rather than special-cased — requiring a scaffold
line for a row you are not going to write to is not a safety property.

Two exemptions keep that from eroding anything real. **Income is exempt**: income-always
means an income line must match or the push fails even at 0, the sole exception being a
`scaffoldOptional` income row (the DC rebate). And **reconcile stays structurally
strict** — with no amounts supplied every non-optional row must match, so a genuinely
broken key is still caught by the run whose job is catching broken keys. The leniency
exists only on the write path and only where there is nothing to write.

A third result bucket, `inactive`, now sits beside `matched` and `problems`: rows
correctly doing nothing on this project. Surfaced rather than swallowed, so "why isn't
REFERRAL in the output" has an answer instead of being an absence someone has to notice.

**The harvest dumps are committed** at `lambdas/sundial-acumatica-budget-push/harvest/`
and the mapping is regression-tested against them, including an assertion that the RSDC
scaffold is the RS scaffold plus exactly one line. That is the closest thing to the live
reconcile that runs offline, and it means a template change under us fails a test rather
than a push.

Offline re-verify: **RS 19 matched / 2 inactive / 0 problems; RSDC 20 matched / 1 inactive
/ 0 problems.** The brief predicted 18 and 19 — the extra one each is the `SLPC OUT` fix,
which moves a row out of `problems` and into `matched`; the 18 came from the harvest
output taken before the fix. 21 rows = 19 + 2 and 20 + 1.

Also refreshed the reconcile's `gate5b` strings, which were still describing v1 gates.

38 tests in this Lambda, suite 331. Nothing deployed; Tim re-runs the live reconcile
after merge/deploy to confirm against the org rather than the saved dumps. Two things
still sit with Harmon: adding a REFERRAL line (until then a job with a referral fee
aborts, and one without is unaffected), and Q12c on whether the `DLR` dealer-fee expense
line is a v1 double-count.

## 2026-08-20 — v2-data rollout guard on the push worker (feat/mapping-v3)

Small addition, but it closes the one failure mode in this whole rework that would have
been **silent**: a record last recalculated before the v2 rollout, pushed through the v3
mapping by someone pressing Update Budget.

Nothing about that combination fails on its own. `Budget_Calc_Status__c` still reads
`Calculated` — it records *that* a calc ran, never *which engine* ran it — and every
4-part key still matches its scaffold line, so the ≠1-match rule sees nothing wrong. The
push succeeds and posts a plausible, wrong budget: GENO without CO fee and permit (they
lived in separate v1 fields the v3 row no longer reads), zero to all four D11 standalone
lines, and nothing at all to SLPC OUT — because `Internal_Rep_Commission_Amt__c`,
`Engineer_Stamps_Cost__c` and the rest are simply blank on a v1 record.

`Commission_Deal_Type__c` is the marker, because only budgetCalc v2 ever writes it. The
subtlety worth pinning: **`'None'` is a perfectly valid v2 value** — it means the v2 calc
ran and found neither rep PPW populated — so the test is *emptiness*, not "one of the
three labels". Whitespace counts as empty. Both are tested.

Enforced in two places on purpose. `handleHttp` gets Gate 1b, returning
**409 `BUDGET_CALCULATED_BY_PREVIOUS_ENGINE`** with the message the user asked for, so the
button fails immediately rather than returning 202 and failing asynchronously somewhere
the user has to go looking for it. `writeBudgetLines` aborts as well, which covers the
worker, the dry-run and any direct invoke — and it runs FIRST, before the deal-type and
DC-rebate guards, since on a v1 record every other reading is meaningless anyway (there
is a test asserting it wins over both).

The guard needed its own field in the SOQL, so `GUARD_FIELDS` now unions into
`budgetFieldNames()` alongside the mapping's amount sources and the pending rows'. A
guard that cannot read its own trigger field is not a guard, and that is also a test.

5 new tests, 28 in this Lambda, suite 321.

**Confirmed as asked:** SOFTWARE and REFERRAL amounts are **price × qty read straight off
the adder fields** — `Adder_Software_Fee_Price__c * Adder_Software_Fee_Qty__c` and the
Referral equivalent, all four in the push's SOQL. Neither line has a dedicated output
field (both left `extras`-only in the gap review as "trivially price × qty"), and the
push reads record fields rather than the calc's return value, so it does the
multiplication itself — which is why `*` was added to the amount-expression grammar. It
produces the identical number to the calc's own pass-through rule
(`cost = priceTotal = price × qty`), so the two cannot drift.

## 2026-08-20 — MAPPING_ROWS v3 + re-harvest prep (build + report; nothing pushed)

Workstream C. Branch `feat/mapping-v3`, and the first thing worth recording is where it
is cut from: **`feat/budget-calc-v2` was never merged to master.** Master still carries
the v1 HOLLAND calc, so a branch off it could not have done the calc follow-up at all —
`extras` does not exist there. Branched off `feat/budget-calc-v2` instead; merging that
first makes this fast-forward cleanly. Both Salesforce field packages *are* deployed
(verified against the org, all eight output fields present, every Cost default and
alignment landed) — it is only the git merge that is outstanding.

**Calc follow-up: the eight §D outputs are written back now.** Promoted into the `fields`
map rather than bolted onto handler.js, so the fixture covers them; kept in `extras` too,
so anything already reading `extras.dealType` keeps working, with a test asserting the two
never disagree. One thing that would have failed on the first real save:
`Commission_Deal_Type__c` is a **restricted** picklist, so the internal token
`'third_party'` had to be mapped to the label `'3rd Party'` — a raw token is rejected
outright, not coerced. Fixture 166 → 175.

**MAPPING_ROWS v3: 20 rows, and three of the v1 rows had become double-counts.** This is
the §A field-meaning problem arriving where it actually costs money:

- **GENO was three rows** — Total_Other + CO fee + permit — but v2's
  `Total_Other_Budget__c` *is* the whole J16 group including CO fee and permit. Left
  alone it would have posted those twice.
- **GENA summed Audit + QA.** `Audit_Labor_Cost__c` is now already both.
- **SLMC plus the SLPC overhead row** are now the single `Management_Commission_Amt__c`.

None of the three would have thrown. Each is now one row with one source and a test named
for the double-count it prevents.

Also worth its own line: the **setter row read the wrong field in v1**. It mapped
`Geo_Commission_Amount__c`, which is the *input rate* and is always 70 — so v1 would have
posted a $70 setter commission on every job whether or not one existed. v3 reads
`Setter_Commission_Amt__c`, which is 0 when the Customer has no `Setter__c` (D17).

**Two structural things the v3 table forced.** SOFTWARE and REFERRAL have no dedicated
output field — the gap review left them extras-only as "trivially price × qty", which is
true but the push reads *fields off the record*, not the calc's return value. So the
amount-expression grammar gained `*`, and those two rows read `Price__c*Qty__c`, which is
exactly what the calc computes for a pass-through row. And the **DC rebate has no key at
all** until an RSDC scaffold is harvested; it is declared in `PENDING_HARVEST_ROWS`
outside the active mapping, because putting it in with a null key would abort every push
including plain RS jobs, while leaving it out entirely would silently drop $0.45/W of
income on RSDC ones.

**Two new fail-loud guards.** Both rep commission amounts non-zero aborts before any PUT
— D16 defense in depth, and the case skip-zero specifically cannot catch, because neither
amount is zero and both lines would post. And a non-zero `DC_Rebate_Amount__c` with no
harvested key aborts rather than dropping the income.

**23 tests for a Lambda that had none.** It writes real money into Acumatica and half its
rows changed meaning; the suite pins the things that would post a *wrong number* rather
than fail — one GENO row, one GENA field, no component double-map, the applied-setter
source, the deal-type refusal, the DC guard — alongside the v1 safety rules the rewrite
had to preserve. The first run failed six of them for a good reason: the Acumatica stub
returned already-mapped line objects while `readProjectBudgetLines` maps from the raw
`ProjectTaskID` shape itself, so every key came out undefined. Moving the stub to the real
boundary fixed it and is the right place for it to sit. Suite 316.

**Nothing is verified against Acumatica, and five keys are guesses.** The third-party
commission line and the four D11 standalone lines carry `keyStatus: "provisional"` — §5's
best reading, not something harvested. A wrong guess aborts the push loudly (the ≠1-match
rule) rather than mis-posting, which is the correct failure, but they have to be
confirmed. The re-harvest runbook is in `acumatica-budget-push.md` with the exact invoke
payloads for a live RS and a live RSDC project, what to read out of each output, and five
gate conditions. It also flags two questions for Harmon that the code cannot settle:
whether BALANCE income includes the rebate (v3 assumes not, so the two cannot
double-count), and whether `DLR` is genuinely an expense line given the calc already
subtracts the dealer fee from Balance of Revenue — that one may be a v1 double-count, and
it is carried over rather than dropped because removing a line that exists in the live
scaffold would leave it unwritten.

## 2026-08-20 — v2 budget: output-field package + field-alignment package (both PACKAGE-ONLY)

Gap list approved, so two packages on `feat/budget-calc-v2`. Neither deployed.

**Package 1 — `salesforce/v2-budget-output-fields/`, additive, 8 fields, Solar only.**
The §D set exactly as proposed: internal / management / setter commission amounts, deal
type (a restricted picklist, so a future typo is a save error rather than silent bad
data), DC rebate, engineer stamps, subcontractor, and the N13 summary "other". Collision
check clean. The other seven gap values stay `extras`-only by decision and the gap doc
now carries a disposition table saying which got homes and which didn't.

**Worth being explicit about, because it is the obvious way to be disappointed:
deploying these eight does not populate them.** `budgetCalc.js` still returns all fifteen
in `extras` and `handler.js` writes only the `fields` map. Promoting the eight is a small
calc-side change, tracked, and deliberately not bundled so the metadata can land first.

**Package 2 — `salesforce/v2-field-alignments/`, a MODIFY package, 20 fields.** This is
the risky shape: a `<CustomField>` in a deploy replaces the *whole* definition, so any
attribute the XML omits reverts — omit `<description>` and it is gone.

So none of it is hand-written. The generator **reads each field's current definition out
of the live org and re-emits it verbatim with exactly one attribute changed**, and it
re-reads on every run, so regenerating immediately before deploy is what stops the
package reverting an edit someone made in Setup meanwhile. The README makes that step
mandatory rather than advisory.

**Getting the current definitions took three attempts, and the first two failed in ways
worth recording.** The Metadata API — the correct source — rejects the integration
user's JWT session outright (`/services/Soap/m` → `INVALID_SESSION_ID`), and the Tooling
API's `CustomField` object is not exposed to it either. What does work is the pair
`FieldDefinition` (label, description, history flag) plus the REST describe — and the
describe turns out to expose `inlineHelpText`, which is the attribute that would
otherwise have been silently destroyed. Between the two, everything is recoverable
except `trackTrending`, which is written `false` and flagged in the README as a known
assumption rather than left as a silent one.

**Two findings changed the package's contents.**

`Sales_Rep_Commission_PPW__c` **was already relabelled in the UI**, on both objects, to
"3rd Party Rep Commission $/W". Excluded — redeploying an unchanged definition is pure
risk for nothing. The generator asserts the expected label and would print a warning if
it ever found otherwise, so this stays true rather than being a note that rots. It also
means the `$/W` form won over `PPW`, which makes the `Internal_Rep_Commission_PPW__c`
label I shipped last session the odd one out; that relabel is included but marked
`[OPT]` and is two deletable lines, because it was not in the brief.

`Battery_Install_Hours__c` and `NS_Adder_1_Markup_Percent__c` are **copied Customer →
Solar by Create Project**. Setting the new defaults on Solar alone would have looked
correct and then been overwritten by a blank Customer value on every new project, so
both objects get them — with each object's divergent type preserved (Solar
`Percent(14,4)`, Customer `Percent(3,3)`).

**The thing most likely to be misread about package 2: defaults do not backfill.** Every
existing Solar record keeps `Battery_Install_Hours__c = 0` and will keep producing zero
battery labor until someone changes it. That is a data decision, not a metadata one, and
it is called out in both the README and TASKS rather than buried.

**Excluded as instructed, and I agree with the reasoning:** the `Domestic_Content__c`
text→checkbox conversion. A type change rewrites stored data, can fail partway on rows
that do not convert, and is not cleanly reversible — a different risk class from a
default or a label. The calc's permissive affirmative parse means nothing is blocked.
Logged as its own item, to be done with a data audit first.

**Zip discipline** is now in all three v2 package READMEs: Explorer "Send to →
Compressed (zipped) folder" only, never PS 5.1 `Compress-Archive`, which writes
backslash path separators that Workbench cannot read and fails with a "no components"
error naming nothing useful.

Also updated: the gap doc (disposition table + a new §E making the four v2
meaning-changes an explicit **Workstream F prerequisite** — a Budget UI on v1 semantics
shows zero commission on internal deals and double-counts CO fee + permit, and none of
it throws), and the rework doc's Workstream B/F entries.

## 2026-08-20 — budgetCalc v2: rewritten to the REVISED workbook (build + fixture, NOT deployed)

Workstream B. Branch `feat/budget-calc-v2`. The engine, the template, the cell map and
the fixture all move to the REVISED workbook; HOLLAND is deleted, not archived. No
MAPPING_ROWS changes, no push-lambda changes, nothing deployed.

**The workbook was torn down, not read about.** Every formula and cached value came out
of `budget-template-v2.xlsx` with exceljs before a line was written, so the fixture
expectations are Excel's own results rather than numbers retyped from the plan doc.
That is also how the arithmetic in the doc got independently confirmed — the two agree
because they were derived separately.

**166 checks green** on the first run: 86 workbook cells, 48 Salesforce fields, 14
un-homed extras, 18 behaviours. Pinning every Acumatica-coded line (J15-J36) separately
rather than only the totals is the point — a compensating pair of errors inside Total
Job Cost is exactly the bug a totals-only fixture waves through.

**Four things in v2 are genuinely different, and three of them are traps for a reader
who skims:**

1. **Commissions are four inputs on two different budget lines.** Third-party and
   internal reps are separate fields now, and D16 makes *which one is populated* the
   deal type — so both populated is not a number to reconcile, it is a record nobody
   has decided about. It throws. Management stays two stored fields summed into one
   cost line (D10) but the components survive into the outputs, because the attribute
   sync splits them apart again and summing them in the only place they exist would
   lose that. Setter is gated on the Customer's `Setter__c` read through the
   relationship (D17) — no Solar field, no mirror, so a setter added later lands in the
   next recalc with no backfill.
2. **Costs are read, never derived (D15).** v1 backed material out of price. v2 reads
   the Cost field and multiplies — by qty for flat adders, by watts for the four
   per-watt ones. A blank Cost on a *selected* adder throws instead of costing zero:
   the fields carry static defaults, so blank means the package didn't deploy, FLS is
   missing, or a load cleared it, and silently costing zero would inflate margin. There
   is a test asserting that changing an adder's PRICE alone does not move job cost —
   the whole point of D15, and the thing most likely to regress.
3. **Every cost line now rolls up (D11).** The BRADS anomaly where SUBCON / SOFTWARE /
   REFERRAL were computed and then excluded from Total Job Cost is gone.
4. **`Total_Labor_Budget__c` changed meaning.** Sheet J26 is labor only; N12 is labor
   plus burden; they differ by 1,953.75 in the fixture and GP uses N12. Both are stored,
   in different fields, and nothing in the names says so.

**Sheet quirks preserved deliberately, each with a comment saying why:** battery hours
are a flat total not per-battery; Travel's hours are a selection flag (two travel adders
still bill twelve hours); per-watt adders scale PRICE by qty but not labor or cost; NS
markup never reaches the material budget; adder burden is hardcoded 75% rather than
reading the burden field. Q6 (+4h Expansion Pack / +16h Powerwall) stays manual,
TODO-flagged, mirroring the sheet's own formulas.

**The gap list is the deliverable to look at.** `docs/integrations/budget-v2-output-gap.md`
— 13 computed values have no Salesforce field. No fields were invented; they come back
in the calc's `extras` so nothing is lost and the push worker can use them today. The
sharper half of that doc is section A: **four existing fields changed meaning**, and one
pair is an active double-count trap — `Constructive_Ops_Total__c` is now a *subset* of
`Total_Other_Budget__c`, so any UI adding both over-reports by CO fee + permit.

**Two things the live describe said that the plan didn't.** The field package is
**already deployed** — all 111 input fields resolve and every §4c Cost default landed
(261.40 … 0.06), so the SOQL works today. But `Battery_Install_Hours__c` defaults to
**0**, not the 16 §3 calls for, so a fresh Solar record gets zero battery labor until
someone types it. And the DC source, `Sundial_Solar__c.Domestic_Content__c`, is an
**unrestricted text field** — the only domestic-content field on the object the calc
reads, so not ambiguous, but a free-text value driving a $0.45/W income line is fragile.
Parsed permissively for affirmatives and defaulted to NO: a typo must never invent
revenue. Both logged as follow-ups.

**The fixture is now inside `npm test`.** It was a standalone script nothing ran, which
for the single most consequential piece of math in the platform is the wrong place for
it — a silent regression there is a wrong number on a real job's budget.

Not deployed, deliberately: deploying swaps the live calc *and* the snapshot template in
one step, so it should follow the gap-list decision and a portal update rather than
precede them.

## 2026-08-20 — v2 budget field package amended for D15 + §4d (58 fields, still not deployed)

Second pass on `salesforce/v2-budget-adder-fields/` against the REVISED-workbook update
to the rework doc. Still package-only, still additive, still not deployed. 56 → 58.

**D15 inverted the Cost fields, and the inversion is the whole change.** They shipped
yesterday as nullable-with-no-default, where null meant "the calc derives the sheet
value". D15 replaced that with static defaults on all 12, because a number sitting in
Salesforce is visible and admin-editable in a way a number buried in calc code is not.
So the semantic flipped end to end: **the calc now always reads the field and never
derives, which makes a blank Cost field a bug rather than a signal.** Every trace of the
old wording is gone from the descriptions and inline help — replaced with the per-UNIT
(× Qty) vs per-WATT (× watts) distinction, and the consequence that matters operationally:
**changing an adder's price does not move its cost.** The defaults are a snapshot of a
derivation, not a live link to one, so an org-wide re-price means re-deriving the cost
default by hand.

**Every default was re-derived rather than transcribed.** `(price − hours × 33 × 1.75)
÷ 1.25` for the eight flat ones, per-watt equivalents for the four others — all twelve
reproduce the doc's §4c table exactly, so the table and the package agree because they
were computed independently, not because one was copied from the other.

**That also settled yesterday's open judgement call.** The per-watt fields were built at
`Number(15,3)` to match the price side, flagged as overridable if 4 dp was wanted. The
D15 defaults are 0.052 / 0.052 / 0.009 / 0.06 — all exactly inside 3 dp. Nothing is lost,
so it is now confirmed rather than a trade-off, and the TASKS item is closed.

**§4d addendum: `Internal_Rep_Commission_PPW__c` on both objects.** Type cloned from
`Sales_Rep_Commission_PPW__c`, which turns out to be a **`Number`, not a Currency**,
despite being labelled "Sales Rep Commission $/W" — and it diverges across objects the
same way everything else does: `Number(4,3)` on Customer, `Number(15,3)` on Solar.
Default 0 on both. Per D16 this field is not just another input: which of the two rep
PPW fields is populated *decides the deal type* (3rd-party → SLPC OUT + commission POs;
internal → SLPC · SALESCOMM, payroll only, no POs), and both populated is a validation
error. That is in the field description so it survives away from the doc.

Collision check re-run for the new name: absent from both objects.

**The find worth acting on: D17 cannot be implemented as written.** D17 says the setter
commission "applies when `Setter__c` is populated". The describe says:

- `Sundial_Customer__c.Setter__c` — Lookup → `Sundial_User__c`, updateable, plus a
  separate `Setter_Name__c` Text(120)
- **`Sundial_Solar__c` — no setter field of any kind.** Nothing matching /setter/ at all.
- `harmon-crm/src/config/customer-to-solar-map.ts` explicitly excludes it, with the
  comment *"Setter__c — Sundial_Solar__c has no corresponding field"* sitting in its
  deliberate-non-mapping list.

The calc runs Solar-side, so the rule has nothing to read. Reported, not fixed: the task
scoped it as report-only, and the fix is a design call (Solar lookup + mapping entry,
versus a text mirror like the existing `Sales_Rep_Name__c` pattern, versus reading
through to the Customer). Logged as a `[!]` blocker in TASKS and against D17 itself in
the doc, so it surfaces when the calc work reaches the commission section rather than
during it.

**One inconsistency shipped deliberately.** The new field is labelled "Internal Rep
Commission PPW" per the brief, while its siblings read "… Commission $/W". Flagged in
the README and TASKS as a one-line change before deploy rather than silently
"corrected" — the brief was explicit.

The README's verify step is now **inverted**, and says so in as many words, because a
stale checklist is worse than none here: a new Solar record must show every Cost field
pre-populated, and a blank one means the default did not take. Under the previous build
blank was the correct answer.

Regenerated from `generate.mjs` (58 fields), re-verified: XML well-formedness on all
three files, `<fields>` tag balance, 58 `<members>` in package.xml, all 58 labels under
Salesforce's 40-char cap, zero occurrences of the retired null-=derive wording, and a
printed manifest of every field's final type and default.

## 2026-08-20 — v2 budget rework: SF field package (56 fields, PACKAGE ONLY — not deployed)

Workstream A of `docs/integrations/acumatica-budget-rework-v2.md`. `salesforce/v2-budget-adder-fields/`
— package.xml + two `.object` files + README, Metadata API v62.0. No code changed, nothing
deployed. §4a 28 + §4b 16 + §4c 12 = 56; Customer 22, Solar 34.

**Collision check first, as asked: zero hits.** All 56 API names against the live describe
on both objects — none already exist.

**The describe contradicted the spec in three places, and reading it first is the only
reason the package is right.** Every type signature was cloned from the live org rather
than typed from the plan text:

1. **The two objects diverge on the NS blocks.** Customer NS 1-3 are `Percent(3,3)` /
   `Number(5,1)`; Solar NS 1-3 are `Percent(14,4)` / `Number(17,1)`. The brief said
   `Percent(3,4)` / `Number(16,2)` — which matches *neither*. Blocks 4 and 5 clone
   whichever object they sit on, so all five blocks behave alike within an object. The
   cross-object divergence is pre-existing and harmless in the one direction it is used:
   Customer → Solar (Create Project) widens every signature.

2. **The per-watt price fields are `Number` with 3 decimals, not 4.**
   `Adder_Flat_Roof_Price__c` is `Number(15,3)` on Solar, `Number(6,3)` on Customer. That
   settles the Number-vs-Currency question the brief left open, but at 3 dp rather than
   the suggested 4. The four per-watt Cost fields match at `Number(15,3)`, so cost and
   price for the same adder carry identical precision — a cost expressible more finely
   than its own price is an odd asymmetry. Flagged as the one judgement call worth
   overriding: 0.001/W granularity is ~$4 of rounding on a 10 kW job, and it is a
   one-character change per field *before* deploy.

3. **`NS_Adder_1-3_Markup_Percent__c` defaults to 0 on Solar and has no default on
   Customer** — not 25. New blocks 4/5 default to 25 per §3, so the five blocks will not
   behave alike until 1-3 are aligned. That is a change to *existing* fields, so it stays
   out of an additive package and is logged as a follow-up instead.

A fourth, smaller one: Customer's adder Price fields carry **no defaults at all** while
Solar's do (`Adder_Sub_Panel_Price__c` defaults to 500 on Solar, nothing on Customer). The
brief asked for defaults on both, which is right — a defaulted price with a 0 default
quantity contributes nothing until a quantity is set, and it saves the rep typing the
price book from memory. Noted so it does not read as an accident later.

**Null is the whole point of §4c, so it is stated three times.** Every `Adder_*_Cost__c`
is nullable with no default: null = the calc derives the sheet default, populated = a
per-job override. The sentence is in each field's `description`, in its `inlineHelpText`
(so it is on the record page, not just in Setup), and in the README — plus the corollary
that nothing may ever write `0` to mean "unset", because 0 is a real override meaning the
adder costs nothing. The README's verify step includes "a Cost field showing 0.00 instead
of blank means a default crept in — stop before anyone enters data".

**One label could not carry the sheet wording.** Salesforce caps field labels at 40 chars
and `Adder: LightReach Battery Warranty — Price` is 42. That field is labelled
`LR Battery Warranty`, matching its API name `Adder_LR_Battery_Warranty_*`, with the full
wording in the description and inline help. All 56 labels were length-checked
programmatically; that was the only one over. Labels otherwise follow each object's own
style — Customer `Adder: <name> — Price` (colon, em dash), Solar `Adder <name> - Price`
(no colon, ASCII hyphen).

**FLS could not be enumerated from here, and the README says so rather than guessing.**
The integration user lacks *View Setup and Configuration*, so `SELECT ... FROM
FieldPermissions` returns `INVALID_TYPE` for it. What *was* verifiable: the integration
user holds `updateable = true` on the existing adder Price/Qty and NS fields on both
objects, so the "mirror that grant" instruction is grounded. For the rep-facing profile
list the README carries the exact SOQL for Tim to run as himself. Mirroring matters more
than it sounds: the new adders land in the same page-layout section as the existing ones,
so a profile that can edit Sub Panel but not Site Audit gets a half-greyed section and
files a bug.

**Generated, not hand-typed.** 56 fields × ~10 XML elements is exactly the kind of thing
where a transposed precision hides for weeks; the package is emitted from a small script
holding the per-object conventions in one place, then verified: XML well-formedness on all
three files, `<fields>` tag balance, 56 members in package.xml, and every label under 40
chars.

**Downstream reminders logged, not built:** §4g Create Project mapping additions (the 22
new Customer fields are **inert until `customer-to-solar-map` copies them** — a deployed
package alone does nothing for Create Project), and the harmon-crm portal config-sheet
additions. Both in TASKS.md.

## 2026-08-18 — @-mention email alerts + user preferences (D-056, NOT APPLIED / NOT DEPLOYED)

Backend half of two features harmon-crm is waiting on. **Nothing is live** — the
migrations have not been run and the Lambda has not been created, deliberately (live
changes, handed over as steps rather than executed).

**The load-bearing fact is that comments have no backend at all.** `CommentThread.tsx`
inserts `comments` and then `comment_mentions` straight from the browser under RLS, and
that second insert is already explicitly best-effort. So a client-driven email would die
with the tab — and **the person who loses the notification is not the person who caused
it.** Neither of them ever finds out. Hence an `AFTER INSERT` trigger on
`comment_mentions` that posts to a new Lambda through `pg_net`: once the row is
committed, the notification is the database's problem, and a database cannot navigate
away. A Supabase Dashboard Database Webhook would have done the same job in two clicks
and lived nowhere in this repo — explicitly rejected, since we were already burned by
one load-bearing untracked dashboard setting (the auth email templates).

**Preferences are their own table, and the reason is a Postgres detail worth writing
down: RLS is row-level, not column-level.** The obvious home was `public.profiles` —
there's already a row per user. But `profiles` is server-owned (auth-proxy upserts
tenant/role into it; RLS on the cache tables resolves tenancy *from* it), and a
self-serve toggle means granting the client UPDATE on that row. A policy that allows
"update your preferences" allows `set tenant_id = '<another client>', role = 'admin'` in
the same statement. Column GRANTs can narrow it, but they're a second mechanism that has
to stay in sync forever, and a column added to `profiles` later is writable-by-default
unless someone remembers. `user_preferences` has no such edge — every column is safe for
its owner to write, and the worst a malicious user can do is turn off their own alerts.

**Absence means alerts ON, with no backfill.** Every existing user has no row and that's
the intended steady state. A missing row reads as `comment_email_alerts = true` in both
readers, so nobody opts in to keep today's behaviour. The cost — the default lives in
readers rather than the schema — is stated in the migration header, the runbook, and a
test named for it.

**Stored value is `'list'`, not `'table'`.** harmon-crm's `ViewMode` union is
`'table' | 'board'`, but that's a detail of one component; the stored value is the
cross-repo contract and matches the user-facing word. Renaming a React type must never
require a data migration.

**Every business reason not to send is a 200.** Alerts off, self-mention, no address,
SES not wired, already notified — all successes with a `reason`, because pg_net doesn't
retry a 200 and redelivering a mention whose recipient has alerts off achieves nothing
but log noise. **Nothing stamps `notified_at` except a successful send**, so a recipient
who re-enables alerts, or an SES that comes online later, is still reachable by a
replay. That last point is what lets the whole feature deploy *before* SES exists:
`EMAIL_FROM` is unset everywhere today, so it returns `email_not_configured` as a
degraded success, mirroring the Design Request email.

**An unknown `record_object` links to `/dashboard`, never a guessed path.** A 404 from a
notification email reads as "the portal is broken", and the reader can't tell that apart
from "we don't support that link yet". Service gets one entry in `RECORD_PATHS` when it
lands; until then it warns by name.

**Two things added beyond the spec, both flagged.** A tenant guard (this path emails a
comment body, so a cross-tenant mention would be a leak nobody sees — it only skips when
both tenants are known and differ, so a user who's never hit `/auth/me` still gets
alerts), and a best-effort subject label read from the Supabase cache, so the subject
says "mentioned you on HOLLAND, DANA" rather than "on a1P7y00000AUo6TEAT". The label is
never worth a Salesforce call and a cache miss falls back to `object id`.

`constantTimeEquals` moved out of `sundial-welcome-call/webhook.js` into
**`lib/secure-compare.js`** — three public non-JWT routes now gate on a shared-secret
header and they must not each grow their own comparison. webhook.js imports and
re-exports it, so its surface and tests are unchanged (proven: 251 still green before
the new tests landed). The deployed welcome-call bundle still carries the inline copy
and is behaviourally identical; no redeploy is required for correctness.

**Real schema was read before writing any of it** rather than assumed: `comments` is
`{id, tenant_id, record_id, record_object, author_id, author_name, body, created_at}`
and `comment_mentions` is `{id, comment_id, mentioned_user_id, created_at}`. Worth
noting `profiles` already carries an `email` column — the Lambda deliberately does NOT
use it and reads `auth.users` instead, because `profiles.email` is only populated once a
user has hit `/auth/me`, so a freshly-invited user mentioned before their first sign-in
would silently get nothing.

33 new tests, 284 green, bundle builds.

**⚠️ `pg_net` availability is UNVERIFIED from this environment.** The only Supabase
credentials here are the service-role key, which reaches PostgREST and nothing else —
there is no arbitrary-SQL path and no management token, so `pg_available_extensions`
could not be checked. The migration includes `create extension if not exists pg_net;`
and it ships with every Supabase project, but that is an assumption, not a verification.
If step 6 of the deploy order errors, stop there rather than reaching for a dashboard
webhook.

## 2026-08-17 — Welcome Call: recording archival + orphan-match endpoint (D-054 addendum, NOT DEPLOYED)

**Retell's `recording_url` expires.** Without archiving, the link written into
`Welcome_Call_Log__c` works today and 404s exactly when someone needs it — when a
customer disputes what they agreed to. The webhook now downloads the mp3 server-side
and writes it into the ordinary Sundial file convention
(`SUNDIAL/{customerId}/welcome-call-{YYYY-MM-DD}-attempt-{n}.mp3` in `sfsolproj`),
which buys the portal Files tab, XFiles Pro, and the Dropbox mirror with **zero
additional code** — that is the whole reason to use the existing key convention instead
of inventing a recordings bucket. Registered in `sundial_file_metadata` as category
`Welcome Call Recording`, uploader `Wattson (system)`.

**The date is Phoenix, not UTC, and that is not pedantry.** A call placed at 6pm
Phoenix is already tomorrow in UTC, so a UTC-named file lands in the Files tab under a
date the office never dialed on. Same reasoning puts `attempt_no` in the filename:
attempt 2 must not clobber attempt 1, because a customer called three times has three
different conversations worth keeping.

**The orphan case forced an ordering inversion, and it is the one interesting decision
here.** D-054 says the Zapier billing forward goes first, before anything that can
fail. But a rep-form call has no Salesforce record, so its ledger row is the *only*
trace of it — and the sweep that later matches it to a customer needs the recording's
S3 key, which does not exist until the upload has happened. So the orphan path runs
the recording step *before* the forward and enriches the payload with
`s3_recording_key`; the attached path keeps the original order. Two orderings in one
handler is a smell, so it is commented at both sites and in the runbook. The key is
technically derivable from `call_id` alone, but a derived key can't tell the sweep
whether the upload actually *succeeded* — its absence is the signal that there is
nothing to match.

**Orphans get no metadata row, deliberately.** Every file list query is scoped by
`sf_record_id`; a row with a null one is unreachable by any surface. That is worse than
no row, because it looks registered.

**`POST /welcome-call/orphan-match` has to be idempotent while deleting its own
input.** The Zap posts `{call_id, sf_record_id}`; the endpoint copies the holding
object to `SUNDIAL/{recordId}/welcome-call-{date}-{call_id}.mp3`, dating it from the
holding object's `LastModified` (the sweep may run days later — name the file for the
conversation, not the sweep), registers metadata, appends the log line, then deletes
the holding object last. A retry therefore **cannot re-derive the destination key**,
because the `LastModified` it embeds belongs to an object that no longer exists. So the
retry path *searches* the record folder for `welcome-call-*-{call_id}.mp3` instead and
returns `already_matched: true`. It also re-attempts the metadata row and the log line,
each a no-op when present — without that, a run whose log append failed would have
deleted the holding object and the note could never be written. There is a test that
fails the SF update on the first call and asserts the second one heals it.

**A failed holding-object delete is not a failed match** — the bytes are attached and
registered, which is the point; the response says `holdingDeleted: false` and the next
retry cleans up.

**Auth is a second shared secret** (`X-Sundial-Zap-Secret` / `ZAP_ORPHAN_MATCH_SECRET`),
not a portal JWT — the caller is a Zap. Fails closed when unset, same as the Retell
signature gate; the constant-time compare is now a shared helper so the two gates can't
drift apart. A test asserts each route rejects the *other* route's credential.

**Nothing in the recording path can cost us the call result.** Every path resolves
rather than throwing; a failure logs at ERROR with the `call_id` and the still-live
`recording_url` for manual retrieval, and the Salesforce writeback runs regardless.
Download is https-only with no credentials attached (the URL comes from the request
body — even signed, we don't hand the Retell API key to whatever host it names), 20 s
timeout, 50 MB cap checked against `content-length` before buffering.

**Duplicate-row trap, now closed for everyone:** deterministic keys mean a redelivery
overwrites the S3 object harmlessly, but a second `registerFileMetadata` would insert a
second row and show the file twice in the Files tab with no way to tell them apart.
Added `findFileMetadataByKey` to `lib/file-access.js` — shared, so the other
best-effort writers (copy-to-solar, budget snapshots, Aurora signed PDFs) can use it
too.

24 new tests (76 in this Lambda, suite 218, green) against an in-memory S3 stub and a
PostgREST-shaped Supabase stub whose metadata select reads back its own inserts, so the
dedupe is genuinely exercised. `wire-retell-webhook-route.ps1` is now
`wire-welcome-call-routes.ps1` and wires both routes (it had never been run, so no
operational history was lost).

**Still not deployed.** Same blockers as the base feature, plus: the orphan-sweep Zap,
`ZAP_ORPHAN_MATCH_SECRET`, and a check that the execution role keeps `s3:DeleteObject`
on `sfsolproj/SUNDIAL/*` (new for Sundial with this change — `AmazonS3FullAccess`
covers it today).

## 2026-08-17 — Welcome Call backend: Retell voice verification (D-054, NOT YET DEPLOYED)

`lambdas/sundial-welcome-call` — one Lambda, two entry points, told apart by the shape
of the event. An EventBridge relay of `Sundial_Welcome_Call_Request__e` places the
call; `POST /webhooks/retell` receives the result. **No portal UI, no
portal-authenticated route** — the webhook is the only route added.

**The interesting bug was one nobody would ever have reproduced by hand: an EN DASH.**
The live `Financing_Partner__c` picklist holds `Participate Prepaid Lease – Cash` with
U+2013 and `Participate Prepaid Lease - Financed` with an ASCII hyphen. The spec spells
both with a hyphen. A literal comparison matches one and silently misses the other — so
half the prepaid-lease customers would have fallen into the "unmappable partner" path
and never been called, with a log line blaming their data. Partner matching now folds
every dash variant before comparing. Same class of drift, found the same way: the spec
names `Due_at_Greentag_Amount__c`; the org has `Due_at_Green_Tag_Amount__c`. The
describe guard now takes a **candidate list** per logical field, so it reads the right
value today and survives a rename. Both were caught by describing the live object
before writing the mapping, not by testing.

**Every ambiguity resolves to *don't dial*.** The eligibility guard skips on a
non-eligible status, attempts ≥ 5, an unparseable US phone, a time outside 08:00–20:00
America/Phoenix, or a financing partner that doesn't map — and a skip is a *success*,
not a retry. Phone parsing is deliberately strict (valid NANP prefixes, no appended
extensions): a wrong-but-plausible number reads a stranger someone else's contract.
Only the unmappable-partner skip writes to Salesforce, because it is the only one a
human must fix data to clear; the rest would just churn the log. **A Retell failure
writes nothing at all** — no `Calling`, no attempt increment — because we never
established that a call was placed and burning one of five attempts on our own outage
would be wrong.

**The guard lives in the Lambda, not the Flows, and that is what lets the Flows be
dumb.** Tim's trigger Flow and retry Flow both publish the same one event with no entry
logic of their own; a Flow that fires too eagerly is a logged no-op. One event, not
two: a retry and a first call run identical code, and the attempt number is on the
record.

**Read is always fresh from Salesforce, never the cache.** These values are read aloud
to a customer as the terms of a contract they signed. Formatting is for speech, not for
a screen — `$142.50 per month`, `11,450 kilowatt-hours`, `1.9% per year` — and a blank
source becomes the literal string `not provided`, which the agent prompt branches on.
Zero is not blank: a `$0` down payment renders as `$0`. Two things that look like bugs
and aren't: `estimated_production` reads a field named `..._kW_Production__c` but is
spoken as kilowatt-**hours** (the label is wrong, the value is energy), and
`energy_rate` gets its own formatter because at two decimals `$0.089` rounds to `$0.09`
and misstates the contract.

**Webhook ordering is the design.** The Zapier billing-ledger forward happens FIRST,
before Salesforce is touched, with two retries and an ERROR-level payload dump for
manual replay on final failure — and it never blocks the writeback. The Zap bills for
*every* analyzed call, including rep-initiated ones that carry no `sf_record_id` and
may have no Salesforce record at all; for those, the forward is the whole job and
Salesforce is never even queried. A Salesforce outage therefore costs a verification
status (recoverable — we return a deliberate 500 and Retell retries) rather than a
billing row (not recoverable once we 200). **Consequence Tim needs to act on: dedupe on
`call_id` inside the Zap**, since a redelivery double-forwards.

**Idempotency rides on the log field**, with a subtlety worth not re-deriving: matching
the `call_id` alone would discard the *first* legitimate result, because the "Call
placed" line carries the same id. The guard requires both the `call_id` and the literal
marker `Result:`.

**`No Answer` is the only non-terminal outcome** — that is what makes the retry Flow
meaningful, and the attempt ceiling rewriting it to `Failed - Max Attempts` is what
makes it terminate. An **unrecognized** outcome goes to `Verified - Exceptions`, not
`No Answer`: parking it for a human beats silently queueing another call on a result we
did not understand.

**New shared code: `lib/realtime.js`** — the first actual Supabase Realtime *sender* in
this backend. The caching doc has described this broadcast since Phase 1, but no Lambda
implemented it (`sundial-sf-update` only flags `is_stale`). It posts to Supabase's
stateless HTTP broadcast endpoint rather than opening a channel: a WebSocket whose
Lambda container can freeze mid-handshake is a silently dropped message. The cache
write follows `sundial-sf-update` exactly — best effort, tenant-scoped, never fails a
write Salesforce accepted — and additionally writes the three welcome-call columns
*when the cache table has them*, checked against PostgREST's OpenAPI document, because
an unknown column would make PostgREST reject the whole update and drop the `is_stale`
flag with it.

52 tests (suite now 194, green). Bundle builds clean.

**Not deployed and not verified end to end.** Blocked on Tim: create
`Sundial_Welcome_Call_Request__e` (it does not exist in the org yet), the two Flows, the
Event Relay + EventBridge rule, the Retell agent, and the `sundial/retell/api` secret.
Runbook with the expected rule shape: `docs/integrations/retell-welcome-call.md`.

## 2026-08-13 — Related-records filter: `?parentId=` on the generic list endpoint (DEPLOYED)

`GET /sf/solar?parentId=<customerSfId>` returns one customer's solar projects.
Registry-style: `PARENT_FILTER` names the parent lookup and its cache column per
object (solar and roofing today, both on `Sundial_Customer__c`), so a future child
object is one entry. Response shape untouched.

**The interesting bug was the one that never fired in testing: zero rows.** The list
read falls back to a live Salesforce query when the cache returns no rows, on the
assumption that an empty result means a cold cache. With a parent filter that
assumption is wrong — *a customer with no projects is supposed to return nothing*, and
it is indistinguishable from a cold cache at that point in the code. Left alone, an
empty related list would have fallen through to the live path and returned the
tenant's **entire table** — the worst possible answer, and one that looks like working
software. The parent clause is now carried into the fallback's SOQL, so it re-asks
Salesforce for that parent's children and correctly returns empty.

**Composition with the TEMP Sales-Rep restrict** was the other requirement. That path
already bypasses the cache (the authoritative rep field isn't cached), so the parent
clause is ANDed onto the rep clause in SOQL — the rep clause is applied first and is
never relaxed. A restricted rep opening a customer's related list gets the
intersection: their own projects for that customer. Covered by a test that asserts no
` OR ` ever appears in the generated WHERE.

**Unsupported object → 400, not a silently ignored param.** `customer`/`po`/`user`
have no parent registered. Ignoring `?parentId=` there would answer a related-list
request with the whole table and the caller could not tell — same failure shape as the
zero-row bug, so it fails loudly. Malformed ids are rejected before any query runs.

**`sundial-sf-query` had no test file.** Added one (12 tests, now in `npm test`): the
cache builder mock applies real filter semantics, so a dropped filter shows up as
leaked rows rather than a passing assertion. Suite is 142.

Deployed. **Not verified against live data** — that needs an authenticated token this
session doesn't have; the deployed route answers and CORS is intact.

## 2026-08-13 — Portal domain cutover to `sundial.harmonelectric.net` (D-053, DEPLOYED)

**Two backend surfaces are domain-aware and neither follows a redirect:** the CORS
allowlist and the invite-link base URL. Both are updated; `harmon-crm.vercel.app` and
`localhost:5173` are retained, so nothing that worked before stopped working.

**The allowlist lives in six files, not one.** `lib/http.js` is bundled into seven
Lambdas, and five more carry their own inline copy of `STATIC_ALLOWED_ORIGINS` /
`isAllowedOrigin` / `corsHeaders` — `sundial-auth-proxy`, `sundial-sf-query`,
`sundial-sf-update`, `sundial-acumatica-push`, `sundial-aurora-push`. One origin, six
edits, twelve redeploys. The harmon-crm task tracking this knew about **one** of the
five inline copies, so following it would have left four Lambdas rejecting the new
domain. Consolidation is now logged as tech debt.

**`PORTAL_BASE_URL` set on `sundial-user-admin`, and the in-code default changed to
match.** The function had **no `Environment` block at all** beforehand — worth knowing,
because `update-function-configuration --environment` replaces the whole map and would
have silently dropped any existing vars. Changing the default too means a lost env var
now degrades to the same working link instead of the retired Vercel URL.

**Preflight is a false oracle here.** `OPTIONS` is answered by API Gateway itself with
`Access-Control-Allow-Origin: *`, so it passes for *any* origin — including one the
Lambda rejects. Verification had to use real `GET`s carrying an `Origin` header, on both
the inline path (`/auth/me`) and the shared-lib path (`/admin/users`,
`/files/by-record/…`): new domain echoed, vercel.app echoed, localhost echoed, and
`evil.example.com` falling back to localhost rather than being reflected.

**A deploy-loop trap worth not repeating:** piping `deploy.ps1` through
`*>&1 | Select-String` reported three false `FAILURE`s. Under
`$ErrorActionPreference = "Stop"`, redirecting a native command's stderr in PowerShell
5.1 wraps npm's ordinary funding/audit notices as `NativeCommandError` and terminates.
The deploys had never reached AWS. Re-running without the redirection: 12/12 clean.

**Still outside the repos (Tim):** Supabase Site URL + Redirect URLs must include the
new origin — password resets use `window.location.origin`, so they break on the new
domain until that lands — and the Vercel domain attachment + DNS.

## 2026-08-11 — Five cache ghosts purged; cache-sync gains a reconcile mode (NOT DEPLOYED)

**The five ids were `Sundial_Solar__c`** — resolved from the `a1Q` key prefix via live global describe rather than assumed (`a1P` is Customer, `a1R` Roofing, `a1S` Commercial, `a1T` Service, `a1U` PO, `a1V` PO Credit, `a1O` User, `a1W` Tenant). Target table: `sundial_solar_cache`.

Verified against Salesforce before deleting anything: all five return **`IsDeleted = true` via `queryAll`** and are absent from a normal query — deleted into the Recycle Bin, none still live, so all five were safe to purge. Nothing was skipped. All five cache rows were stored in **18-char** form (checked both forms). Rows backed up to the session scratchpad before deletion; **5 deleted, 0 remaining**.

**Dependent references: none.** Three columns could point at a Solar record — `asset_cache.originating_solar_project_sf_id`, `sundial_po_cache.linked_solar_project_sf_id`, `sundial_roofing_cache.linked_solar_project_sf_id` — and all returned zero matches. The first two tables are empty entirely; roofing's single row references something else. Nothing cascaded.

**Open portal sessions will not see this.** There is no Realtime signal for a cache purge — the invalidation triggers cover *changes*, not removals — so anyone with the Solar list already on screen keeps seeing the five until their next fetch or reload.

**Made repeatable: `{ "mode": "reconcile" }` on `sundial-cache-sync`** (+ optional `object`, `dryRun`, `force`). It reads the cache's id set, asks Salesforce which of those ids still exist, and deletes the rest. **Manual invoke only — deliberately not scheduled** (see TASKS before anyone adds it).

**Why it asks cache → Salesforce in batches rather than pulling all Ids and diffing:** the diff costs fewer API calls and fails catastrophically — an incomplete or errored Salesforce result reads as "every row is a ghost" and empties the cache. The batched existence check fails safe: a batch that errors leaves its ids alone and reports them as `unverified`. For a destructive job that trade is worth 79 queries on the 31.6k customer cache. Batch size is 400 because the REST query endpoint is a GET and the SOQL rides in the URL against Salesforce's ~16 KB cap.

**The tests killed my first safety rail, which is the useful part of this entry.** I gated a mass purge on ghosts exceeding 20% of rows checked — and half the suite went red, because one ghost out of two rows is 50%. The roofing cache holds exactly one row, where any ghost is 100%. A ratio-only rail blocks precisely the ordinary small purges the feature exists for, while the mass-wipeout case it guards against is always high-volume. The rail now needs **both** ≥25 ghosts and >20%, with `force: true` to override.

Also documented: the **deletion blind spot** in caching-architecture.md, including that a **full resync does not fix ghosts** — the natural instinct, and a no-op here, since re-upserting live records leaves the ghost untouched.

18 new tests (130 total, all green) covering ghost removal, live rows untouched, 15-char cache id vs 18-char SF id in both directions, case-sensitive comparison, errored batches leaving ids alone, the rail refusing and `force` overriding, dry run, batching arithmetic, watermark untouched, and an unqualified invoke never deleting. D-051.

**Not deployed — the operator runs `deploy.ps1`.**

## 2026-08-10 — LIST reads blew Lambda's 6 MB response cap; rows are now projected (NOT DEPLOYED)

`GET /sf/solar?limit=5000` was returning **502** on every attempt. CloudWatch showed nine `RequestEntityTooLarge` events — `LAMBDA_RUNTIME Failed to post handler success response. Http response code: 413. {"errorMessage":"Exceeded maximum allowed payload size (6291556 bytes)"}`. Fallout from raising `MAX_LIMIT` to 5000 earlier the same day; the 6 MB cap was always that decision's real ceiling (D-050) and solar crossed it.

**Two things made this hard to see, both worth remembering.** The cap applies to the **serialized response object, not the body string** — the body is a JSON string nested inside `{statusCode, headers, body}`, so every quote is escaped a second time (~9% on solar). And **the same request passes or fails depending on cache freshness**: a stale page's rows are rebuilt from Salesforce by `mapSfRecordToCacheRow`, which omits null fields, while a fresh page serves cache rows with `"column":null` spelled out. My first test of `solar?limit=5000` returned 200 at 3.65 MB precisely *because* it was stale and refreshing; once those rows were fresh the identical request 502'd three times running.

**The obvious fix does not work, and measuring said so before any code was written.** Excluding long-text columns takes solar from 6.14 MB to **6.02 MB — still over the 6.00 MB cap**. `notes` is only ~1.4% of that payload. What actually carries it is dropping **null-valued keys**, which were **34.8%** of the solar payload: 6.14 MB → **4.04 MB**. The premise that individual columns run 10–30 KB per row did not hold either — the fattest column in the customer cache averages ~105 bytes/row, and the cache tables have no `*_notes` or `*findings*` columns at all, only `notes`.

Both reductions shipped, applied to **LIST and SEARCH only**: an explicit PostgREST select (`buildListSelect`) that keeps every control column, plus `projectListRow` dropping nulls and excluded columns. The projection runs **after** the freshness partition has read `is_stale`/`last_synced_at`/`cache_version` and **after** the full refreshed rows are upserted, so the cache still stores `notes` for the detail view — only the response drops it. Refreshed rows are projected too; they come from Salesforce and would otherwise smuggle long text back into a list.

Untouched by design: the single-record read (the detail view needs every column) and the live-Salesforce fallback paths.

**Null omission is not a new response shape** — every `source: "cache+salesforce"` page has served null-omitted rows since the cache was built, so callers already handle absent keys. It is now consistent across all list rows. Documented in api-endpoints.md as a contract, with the `??`/`||`/`?.` caveat.

Guard checks before excluding anything: grepped the harmon-crm frontend — the only `notes` references are in `customer-detail-config.ts`, `solar-detail-config.ts` and `SolarProjectDetailPage.tsx`, all detail-path readers. No list, board, table or filter component touches it. Generated select lists verified against live PostgREST for all five cache tables (200, control columns intact). 112 tests green.

**Not deployed — the operator runs `deploy.ps1`.**

## 2026-08-10 — G2 intermittent 500s: the root cause was an AWS quota, not our code; list page cap 500 → 5000

**The Sales list's intermittent 500s under concurrent paged loads were AWS Lambda throttling.** This account's **"Concurrent executions" quota in us-west-1 is 10**, not the AWS default of 1000 — the unraised new-account limit, shared across all 32 functions. The 11th simultaneous invocation is rejected with `TooManyRequestsException` *before the function starts*, and API Gateway renders that as `500 {"message": "Internal server error"}`.

The tell was in the body all along: that text is API Gateway's, and `sundial-sf-query` returns `{"error":"server_error"}`. The 500s were never ours. Confirming metrics: `ConcurrentExecutions` Max pegged at exactly **10.0**, `Throttles` at 20/16/41/14 per minute under real frontend traffic, **`Errors` flat 0.0**, and zero matching log lines. Reproduced deterministically — 12 parallel `limit=500` at varied offsets, **exactly 10 succeed and 2 fail, every round**. That also explains the frontend's 63–71 ms failures (no DB work happens), random failing offsets, and success on retry.

**Both connection hypotheses in the handoff were wrong, and worth recording so nobody re-opens them.** The Lambda reaches Supabase through `@supabase/supabase-js` — **PostgREST over HTTPS**. There is no `pg` connection and no pool to exhaust. The client, the Secrets Manager parse, the Salesforce token and the JWKS set were already module-scope cached and reused across warm invokes.

**The page cap was the disease, and it is now 5000** (default 500 when `limit` is absent; was 50). At 500 the frontend needed 64 round trips to sweep 31.6k customers, which is what pushed it past a ceiling of 10 in the first place. At 5000 the sweep is **7 requests**.

Raising the clamp alone would not have worked. **Supabase's "Max Rows" is 1000 and silently truncates** — PostgREST answers a 5000-row request with `206`, 1000 rows, and no error, so the endpoint would have advertised a page size the cache layer quietly ignored. The list read now splits any page over 1000 into consecutive `.range()` sub-requests (exact count on the first only). It is correct whatever the dashboard setting is; raising "Max Rows" just collapses it to one round trip.

Three consequences of a 10x page also had to be handled, all found by measuring rather than guessing:
- A fully-stale 5000-row page is 25 `IN()` chunks against Salesforce. Sequentially that measured **~35s — past the 30s timeout**. Chunks now run 5 at a time; worst case measured **13.2s**.
- That fan-out meant a cold container could fire 5 simultaneous JWT bearer requests for the same integration user, so `getSalesforceToken` now coalesces concurrent refreshes onto one in-flight request — cleared on settle, so a transient auth failure can't poison a warm container.
- The cache write-back is batched, so a max-size page isn't one ~4 MB PostgREST upsert or an over-length `.in()` delete URL.

**The live-Salesforce list paths deliberately keep the old 500 cap** (cold-cache fallback, TEMP Sales-Rep restrict): SOQL `OFFSET` is hard-capped at 2000 and those paths write back every row they return. The raise is cache-path only.

Verified end to end: `limit=5000` → 5000 rows / 5000 unique ids; `limit=9999` clamps to 5000; `0`/negative/absent → 500; `offset=0` vs `offset=5000` overlap **zero** ids. Full sweep = 7 requests (5000×6 + 1600 = 31,600), and a **7-wide burst × 2 rounds ran 14 requests with 0 failures**. Every object fits Lambda's 6 MB response limit — customer ~4.4 MB worst case, solar's whole 4,476-row set in one 3.65 MB request. Deployed to prod.

**Not fixed by this work, and it should not be mistaken for fixed:** the quota is still 10. A 12-wide burst still loses 2 requests, confirmed after deploy. The 7-request sweep fits under 10 with headroom so the Sales list is safe, but the ceiling is real and shared with every other Lambda. Raising it is a Service Quotas request Tim files (punchlist **G2b**, which also covers the optional Supabase "Max Rows" bump).

**Assessed, not built:** server-side status counts for the frontend's tab badges. It is *not* the trivial aggregate it looks like — PostgREST aggregates are **disabled** on this project (`select=stage,count()` → `PGRST123 "Use of aggregate functions is not allowed"`), so it needs a tenant-scoped Postgres RPC plus a route wire. Logged as punchlist **G2c** and **deferred by Tim** — the banner disclosure is acceptable for Phase 1. When it is built, it is `stage` that drives the tab badges, not `status`.

## 2026-08-10 — Signed = Customer / Sold - Pending Review on every path; lost agreement replayed

**Manual replay of a lost signed agreement** (`4b65bf63…`, project `e46b9ccd…`). Two recoveries changed the result:
- **The real receipt time.** The original doorbell log still held it: `2026-08-07T16:56:40.736Z`. Injected straight to SQS rather than curling the doorbell, because the doorbell stamps `received_at = now` — which would have dated the contract 08-10. `Contract_Signed_Date__c` / `Sold_Date__c` are correctly 2026-08-07.
- **The financing_id**, which the agreement object does not carry. Aurora has a **List Financings** endpoint (`GET /tenants/{t}/designs/{id}/financings`) our reference never documented; it returned the `selected_in_sales_mode: true` option, so the financing mapping ran instead of being skipped.

**Premise correction:** this was *not* a dealer agreement. The customer (Nicholas Suwyn) was created 08-03 via the normal flow with Lead Source "Referral"; it dead-lettered on 08-05 only because `Aurora_Project_ID__c` hadn't been linked yet. It took the ordinary matched path — no auto-create.

Written: 9 fields + a 1.47 MB signed PDF to S3. Skipped and reported: `Financing_Type__c` (Aurora says `levelized_ppa`; org picklist is Cash|Loan|Lease — refused to guess), `Financing_Partner__c` (`financier.provider` = **palmetto**, not in the picklist, though the financing is *named* "Lightreach Solar Lease" — worth resolving which is the real partner), and `Aurora_Agreement_ID__c` (field still doesn't exist). `Proposal_Amount__c` and `Contract_Price_Per_Watt__c` both wrote **0** — faithful to Aurora's `system_price: 0` on a $0-down levelized PPA, but it will read as a zero-dollar sale in any report keyed off that field; `Monthly_Payment__c` = 207.72 is the real economics. **The notification failed**: the Lambda role lacks `ses:SendEmail`.

**Signed now sets the pipeline position on every path (Tim's call).** `Status__c` = `Customer` and `Stage__c` = `Sold - Pending Review` were previously written only on auto-created dealer records; they now apply to any `signed` event, including a pre-existing customer matched by `Aurora_Project_ID__c`. Both paths build the fields from one shared helper so they cannot drift. **This makes the Stage write the notification mechanism** — Harmon's Salesforce alerts trigger off it, which is why SES is being left unconfigured; the skip warning now says outright that a renamed picklist value stops those alerts firing. Non-signed statuses, confirmed cancellations, and Aurora-contradicted signed events deliberately do **not** move the pipeline. 6 new tests, 112 green, bundle clean — **not deployed**.

**Flagged for a decision:** with email unconfigured, `Aurora_Signed_Email_Sent__c` never gets stamped, and that field is the "signed processing complete" marker. Every duplicate Aurora delivery will therefore re-run the whole signed path (4 retrievals, PDF re-download, repeat PATCH) — idempotent, so the data stays right, but wasteful and it may re-fire the SF alerts. See TASKS.md for the two fix options.

## 2026-08-07 — Dealer imports land as Customer / Sold - Pending Review; docs/ deletion recovered

**Tim's decision on the flagged item:** auto-created dealer customers now get `Status__c` = `Customer` and `Stage__c` = `Sold - Pending Review`. Both values were describe-checked and exist in the org. `Status__c` turned out to matter more than it looked — **the org default is `Lead`**, so without setting it a closed dealer sale would have sat in the CRM as a lead. Both go through the same match-or-skip guard as `Lead_Source__c`/`State__c`: matched case-insensitively, written in the org's canonical casing, and if a value is ever renamed or removed it's skipped with a warning and recorded in `Aurora_Import_Notes__c` rather than failing a signed contract's import. Three new tests (both values missing, one missing, org-casing wins); 106 green.

**⚠️ The `docs/` folder was hard-deleted mid-turn** by something outside this session — not moved, not renamed, and not in the Recycle Bin. Recovery:
- **11 tracked files** restored with `git checkout -- docs/` (nothing was on disk to overwrite, so this was pure gain).
- **`docs/api-endpoints.md` and `docs/salesforce-schema.md`** came back at **HEAD**, losing every uncommitted edit from the last several sessions — the design-request customer route, the Lambda env-var table, the copy-to-solar endpoint, the Aurora doorbell route, and the Design Request / Aurora inbound / dealer-origination schema sections. All re-applied from the session transcript.
- **`docs/integrations/aurora-api-reference.md` and `docs/integrations/aurora-inbound.md`** had **never been committed**, so git had nothing. Both rebuilt in full from the transcript and marked with a reconstruction note at the top.

**Caveat worth knowing:** the reconstruction is faithful to what I wrote and read, but any edit made to those four files by someone else that I never saw is not in it. **Commit the docs/ tree** — two integration docs living permanently untracked is what turned a routine deletion into unrecoverable loss. The untracked scratch JSON at the repo root (`auth.json`, `worker-env.json`, `sqs-policy.json`, `doorbell-env.json`, `queue-attrs.json`) is exposed to the same risk and `auth.json` may hold credentials.

## 2026-08-07 — Dealer-originated Aurora deals auto-create the Customer (D-049; built + tested, NOT deployed)

Harmon's third-party dealers originate deals entirely inside Aurora, in Harmon's tenant. Their agreement events already reach our webhook, but no `Sundial_Customer__c` exists — so under D-048 every one of them dead-lettered, putting a dealer's *sold contract* in the DLQ instead of the CRM. A **signed** agreement for an unmatched Aurora project now creates the customer from Aurora data and continues normal signed processing.

**Step 0 — verified the retrieval surface before writing code.** The 2024.05.0 OpenAPI file Tim supplied isn't in this repo (only the distilled `aurora-api-reference.md`, which never covered Retrieve Project), so I verified against Aurora's public reference instead. Three findings changed the plan:
1. **`property_address_components` is nested under `location`**, not top-level as the brief assumed. Mapping the flat shape would have silently produced address-less customers.
2. **Dealer attribution resolves to a real NAME**, which the brief expected might be impossible. The project carries `partner_id` / `owner_id` / `team_id`, and Aurora **partners are external business user groups** (users assigned to one see only that partner's projects) — literally Harmon's dealer concept. `GET /tenants/{t}/partners` returns `{id, name}` (no single-partner GET, so list + cache 30 min); `GET /tenants/{t}/users/{id}` names the owning person as a fallback.
3. `Aurora_Project_ID__c` is **already flagged External ID**, so the create could be an atomic upsert.

**The new branch** (replaces the flat `NO_CUSTOMER_MATCH`): on an unmatched **signed** event, fetch Retrieve Project and branch on `external_provider_id` — **absent** → create (dealer origination); **present and resolves in-tenant** → *repair* the missing `Aurora_Project_ID__c` on our own customer (the `pushed_writeback_failed` case) and continue, creating nothing; **present but unresolvable** → `PROVIDER_ID_MISMATCH`, never guessed. Unmatched **non-signed** events create nothing and are **dropped quietly** — dealer pre-sale traffic was pure DLQ noise — unless they carry a provider id, which means our own broken deal and still dead-letters.

**Idempotent by construction:** a Salesforce **upsert keyed on the external id**, not select-then-create. The race in select-then-create is real under duplicate delivery and concurrent workers, and would produce two customers for one Aurora project. Ambiguity (300) dead-letters rather than looping.

**Refusing to fabricate, three times:** `State__c` is written only on a real picklist match (case-insensitive, in the org's canonical casing — their list contains the typo "Il"), else the raw value goes to the notes; the `Lead_Source__c` value `Aurora - Third-Party Dealer` doesn't exist in the org's ~200-value picklist, so it's skipped with a warning rather than misattributed to an existing partner value; and `Status__c` is deliberately left to the org default, because `Customer` vs `Opportunity` for a dealer-originated signed deal is Harmon's call. Everything retrieved but unmapped lands in `Aurora_Import_Notes__c` under an `Auto-created from…` header.

**Bug the tests caught:** after auto-creating, the existing design-vs-customer `external_provider_id` guard fired against the brand-new record id and dead-lettered the very deal it had just created. Provenance is settled from the *project* on that path, so the check is now advisory there — and if the design contradicts the project, it warns loudly (email + log, "possible duplicate") instead of stranding the customer.

**Not deployed, no live Aurora calls made.** New `lambdas/sundial-aurora-inbound/customerCreate.js`, `lib/salesforce.js » sfUpsertRecord`, `lib/aurora.js » getProject/listPartners/getUser`. 21 new tests (55 in the worker suite, **103 repo-wide**, all green); bundle clean. Tim's Salesforce to-dos in TASKS.md: two fields + one picklist value.

## 2026-08-07 — Acumatica ProjectBudget: WRITE PATH built (Gate 5b satisfied), Stages 1–5

Built the Layer-2 write path on `feat/budget-push-write` in reviewable stages (Gate 5a data + Gate 5b sign-off both satisfied). Not yet deployed — live proof-out per the runbook in `docs/integrations/acumatica-budget-push.md` is Tim's next step.

- **Stage 1 — `writeBudgetLines`:** replaced the hard guard. FRESH scaffold read (guids never cached), re-match, then abort-before-any-PUT on 0 lines / match problems / unresolved income. Per group: sum `amountField`(s) (composites via `+`, computed BALANCE income via `-`), skip-zero for expense lines, income always written, `OriginalBudgetedQty` only for HOUR lines with a real hours source. 429/5xx exponential-backoff retry; `dryRun` computes without any PUT.
- **Income sources resolved:** `GENM/BILLING` ← `Total_Material_Budget__c`; `BALANCE` ← computed `Contract_Amount__c − Total_Material_Budget__c`. Contract field verified as `Contract_Amount__c` (used by `budgetCalc.js`, the budget handler, the test fixture, and the mapping sheet) — not the look-alike `Contract_Amount_2__c`. Dry-run vs R269999: both income lines resolve (BALANCE flagged computed), 15 groups, 0 problems.
- **Stage 2 — handler modes:** HTTP `POST /projects/{recordId}/budget/push` (JWT → tenant-scoped load, gates → 409, set `Budget_Push_Status__c='Pushing'`, async self-invoke, return 202) + async worker (read values → `writeBudgetLines` → one SF write-back PATCH: `Pushed`/`Failed`, `Budget_Pushed_At__c`, `Budget_Finalized__c=true` on success only). Reconcile mode unchanged. Added a read-only `dryRunWrite` direct-invoke mode for the runbook.
- **Stage 3 — SF metadata:** `salesforce/budget-push-fields/` Workbench package adds `Budget_Push_Status__c` (restricted picklist Pushing/Pushed/Failed), `Budget_Pushed_At__c` (DateTime), `Budget_Push_Error__c` (LongTextArea). Existing `Budget_Calc_Status__c` / `Budget_Finalized__c` / `Acumatica_Project_ID__c` verified present on the live describe.
- **Stage 4 — route:** `scripts/wire-budget-push-route.ps1`, cloned from the recalc wire script (idempotent; only the `push` resource is new). Unrun.
- **Stage 5 — docs:** ADR **D-049** (direct-call trigger, relay dropped), this log, TASKS, the integration doc (write path + gates + dry-run + re-push + **live-test runbook**), and the budget fields added to `docs/salesforce-schema.md`.
- **Dependency:** `@aws-sdk/client-lambda` (self-invoke) committed via selective staging (`package.json` + `package-lock.json`, client-lambda hunks only); concurrent foreign WIP left uncommitted. **IAM:** `SelfInvokeBudgetPush` (`lambda:InvokeFunction` on self) required before the worker can self-invoke — Tim adding.

## 2026-08-07 — Acumatica ProjectBudget: InventoryID blocker RESOLVED (Gate 5a) via live R269999 harvest

Corrected `MAPPING_ROWS` from the live scaffold of the canonical sandbox project **R269999** (customer `C001311112`) — read-only reconcile, no writes. Branch `feat/budget-mapping-inventoryids`; not deployed (draft for review).

- **Root correction:** the mapping sheet's "AccountGroup" column actually held the **InventoryID**. The real AccountGroup is `BILLING`/`LABOR`/`OTHER`/`MATERIAL`. So commission lines are `LABOR·SALESCOMM`; the two `BURDENEXR` lines differ by InventoryID (`SALESCOMM` commission-burden vs `RESIDENTAL` labor-burden).
- **`MAPPING_ROWS`** now carry the full 4-part key verbatim from the harvest. **Verified clean matched-run against R269999: 18 rows → 15 groups → 0 problems** (SLPC 2→1 and GENO 3→1 sums collapse correctly).
- **`RESIDENTAL`** is the Acumatica-side misspelling — kept intentionally (a "correction" to RESIDENTIAL would break every match). `<N/A>` is a literal InventoryID value; matcher compares raw literals (confirmed — no trim/normalize).
- **Resolutions:** Geo commission → `APPT COM` (`LABOR·SALESCOMM`, appointment-setter flat commission) — **pending Harmon finance sign-off before first production write** (`PENDING_HARMON_SIGNOFF`). Audit+QA `GENA` → the `LABOR·RESIDENTAL` internal-labor line (UOM=HOUR, `GENA_Hours__c`).
- **Moved together (one commit):** `MAPPING_ROWS` (`lambdas/sundial-acumatica-budget-push/index.js`), `docs/Sundial_Solar_Budget_Fields.xlsx` (added real `AccountGroup` column, renamed the mislabeled one to `InventoryID`, filled both for all 17 rows), `docs/integrations/acumatica-budget-push.md` (reconciliation table + RESIDENTAL warning + resolutions + canonical test pair + reconcile invoke procedure + Gate 5b), TASKS.md.
- **Write path stays hard-guarded.** Throw message updated: no remaining data blockers; gated on **Gate 5b** (clean matched-run ✔ + Harmon APPT COM sign-off + Tim-approved write plan).

## 2026-08-04 — Aurora inbound: post-signature cancellation gap closed (D-048 amendment)

Yesterday's build documented a real gap: delivery order can't distinguish "genuinely canceled after signing" from "stale `canceled` delivered late", so precedence ignored the event and a canceled contract could sit in Sundial as `signed` indefinitely. Implemented the documented fix — **stop inferring from order, ask Aurora.**

On `canceled` / `cancel-pending` / `declined`, the worker now re-reads the agreement *before* applying precedence:
- **Aurora confirms it** → applied **even over a recorded `signed`** (precedence deliberately bypassed — we're no longer reasoning from order), `Aurora_Agreement_Status_At__c` stamped, and a cancellation email sent to the same recipients as the signed notification. The subject is flagged **`AFTER SIGNING`** when it contradicts a recorded signature, because downstream work may already be moving on a dead contract. Aurora's value wins even when it differs from the webhook's — a `cancel-pending` event on an agreement Aurora has already moved to `canceled` records `canceled`.
- **Aurora still says `signed`** → dropped as stale, exactly as before: nothing written, nothing sent, no false alarm.

**Kept narrow on purpose:** `error` is *not* in the set — it signals a delivery/processing fault, not that the contract is dead, so it stays rank-governed and triggers no re-read. Exact duplicates short-circuit *before* the re-read, so a redelivered cancellation costs no Aurora call and sends no second email. The notification is gated on the status actually changing, so no extra marker field was needed. A 403 while confirming is treated like every other 403: permanent, dead-lettered, never guessed.

**Cost:** one extra `GET /agreements/{id}` per non-duplicate negative terminal event — rare, and it buys a contract that cannot silently stay "signed" in Sundial after being canceled in Aurora.

**Signed path unified (same day).** The `signed` path already re-read the agreement to confirm the signature, but when that re-read showed a dead agreement it recorded Aurora's status silently — so a cancellation discovered that way was invisible while one discovered via a `canceled` event emailed. Both now send the same notification, with the same `AFTER SIGNING` flag when the record already said `signed`, gated on the status actually changing so a redelivered event on an already-canceled record doesn't re-alarm. The one test whose contract this changed was updated, plus three new cases (no-contradiction, already-canceled no-repeat, non-terminal re-read stays silent).

13 new tests (both branches, plus `declined`/`cancel-pending`, Aurora-differs-from-event, `error` exclusion, duplicate suppression, describe-guard, email failure, the 403 path, and the four unified signed-path cases); 84 across the repo, all green. Docs updated: D-048 amendment, `aurora-inbound.md`, `api-endpoints.md`, `salesforce-schema.md`, TASKS.md. Still not deployed.

## 2026-08-04 — Aurora inbound: agreement webhook → queue → worker (D-048; built + tested, NOT deployed)

Receives Aurora's `agreement_status_changed` webhook and, on `signed`, pulls the design/financing/proposal data and the signed PDF into Sundial. **Everything writes to `Sundial_Customer__c`** — no `Sundial_Solar__c` exists at signature time and this pipeline never creates one (D-047).

**Doorbell + queue + worker**, because Aurora fails a delivery that takes over **10 seconds** and auto-disables the subscription after ~48h of failures — four retrievals plus PDF generation can't fit in that budget.
- `sundial-aurora-webhook` (already existed as a log-and-ack receiver) now validates all five subscription attributes and **enqueues to SQS**, doing no Salesforce or Aurora I/O. A failed enqueue returns **5xx on purpose** — that's what drives Aurora's retry ladder; acking an event we failed to queue would silently drop a signed contract.
- `sundial-aurora-inbound` (new, SQS-triggered) does the slow work and returns partial-batch failures so only bad messages redrive to the DLQ.

**Route/secret deviations from the brief, both deliberate:** the doorbell stays at the **existing, already-deployed** `/webhooks/aurora/agreement-status` rather than a new `/webhooks/aurora/agreement` — same endpoint, more precise name, and renaming it would break the subscription URL for no gain. The shared secret still resolves from `sundial/aurora/api » webhook_token` (what the deployed doorbell has always read), with an **optional** dedicated `sundial/aurora/webhook` secret taking precedence if Tim creates one — so the token can be separated later without a code change.

**Idempotency, two layers.** Status writes dedupe on `(agreement_id, status)` and obey a precedence rank, so a late `viewed` can't regress a `signed`. The signed work is gated on `Aurora_Signed_Email_Sent__c`: set = fully processed (a duplicate does nothing at all — no retrievals, no writes, no re-download, no second email); unset = a partial run is **resumed**. Each step is independently idempotent (field PATCH replays harmlessly, PDF key is deterministic so it overwrites, email is marker-gated).

**Refusing to guess, in three places:** an unknown or ambiguous `Aurora_Project_ID__c`, or a design whose `external_provider_id` disagrees with the customer we resolved, is **permanent** → dead-letter rather than write a signed contract onto the wrong customer. `ppa`/`levelized_ppa` have no honest match in `Financing_Type__c` (Cash|Loan|Lease) and an unknown `financier.provider` is not coerced to "Other" (that would erase which lender it was) — both left unset and surfaced in the email. And on `signed` the worker re-reads the agreement: if Aurora says it's no longer signed, it records **Aurora's** status and skips the signed-only work.

**Also found/fixed:** the doorbell cached the shared secret for the container's lifetime, so **rotating the token would have required a redeploy** — and worse, would 401 Aurora once Aurora was switched to the new value. Now a 5-minute TTL (same reasoning as D-045), and a failed lookup is not cached so a fixed secret takes effect on the next delivery.

**Known limitation (documented, not solved):** neither the webhook nor the agreement object carries a status timestamp, so a genuine post-signature `canceled` is indistinguishable from an out-of-order delivery. Precedence ignores it and it needs manual handling — silently un-signing a contract on a possibly-stale event is the worse failure. In TASKS.md.

**New code:** `lib/aurora.js` (retrieval client + the 403 "not provisioned" classification + the 15-minute `file_url` rule), `lib/sqs.js`, `lib/salesforce.js » describeObject` (shared describe guard, 5-min TTL, so it isn't copy-pasted per Lambda), `lambdas/sundial-aurora-inbound/{index,mapping,notify}.js`, `scripts/wire-aurora-webhook-route.ps1`, `docs/integrations/aurora-inbound.md` (runbook: secrets, queue/DLQ/event-source-mapping commands, the exact Aurora subscription settings, DLQ triage).

**Docs:** `aurora-api-reference.md` — corrected the stale "our subscription filters to `signed`" line (it takes **all** statuses) and added the design-results mapping. `api-endpoints.md`, `salesforce-schema.md`, `DECISIONS.md` **D-048**, TASKS.md (5 new SF fields + the infrastructure Tim must create).

**Verification:** 37 new tests (14 doorbell + 23 worker), 71 across the repo, all passing; both Lambdas bundle cleanly. No deploy, no live Aurora calls, no webhook subscription created.

## 2026-08-03 — Copy Customer files to the new Solar project (DEPLOYED)

New endpoint behind the "Create Project" button: **`POST /projects/{customerId}/files/copy-to-solar`** → `sundial-list-files`. Server-side S3 `CopyObject` of `SUNDIAL/{customerId}/*` → `SUNDIAL/{solarId}/*` — bytes never pass through the Lambda. Destination is read from the customer's `Linked_Solar_Project__c` **server-side only**; empty → 400 `NO_LINKED_PROJECT`, and a link pointing outside the tenant → 400 `LINKED_PROJECT_NOT_ACCESSIBLE` (fail closed, so bad data can't write into another tenant's folder). Zero files is a 200. Idempotent (deterministic destination keys → re-run overwrites in place). Per-object failures land in `failed[]` without aborting the batch.

**Where it lives:** `sundial-list-files` (already had the S3 + tenant-gate context), rather than a new Lambda — new functions are hand-created infrastructure here, and reusing one kept this deployable today. Copy logic itself is in `lib/file-access.js » copyRecordFiles` with bounded concurrency (8 in flight).

**Files-tab question, verified not assumed:** the deployed list path is **S3-direct** (`listRecordFiles`) — confirmed in `sundial-list-files`, and `sundial-upload-file` writes no metadata either — so copied files appear immediately with no registration needed. Supabase `sundial_file_metadata` rows are still written **best-effort** (category `Copied from Customer`), matching the budget-snapshot precedent and the documented D-029 design. A Supabase outage cannot fail the copy (proven by test).

**IAM:** no change needed — `sundial-lambda-execution-role` already has `AmazonS3FullAccess` (so `ListBucket` + `Get/PutObject` on `sfsolproj/SUNDIAL/*` are covered). Worth tightening to a scoped policy someday; noted in TASKS.

**Two latent bugs found in the route-wiring scripts** (they'd have bitten every future route):
1. `--api-key-required $false` renders as `False`, which the AWS CLI rejects — and because the call was suppressed with `2>$null`, `put-method` silently no-op'd and the next `put-integration` failed with "Invalid Method identifier". Now `--no-api-key-required`.
2. The CLI's shorthand map parser splits on commas regardless of quoting, so `'OPTIONS,POST'` and the MOCK request template blew up. Now passed as JSON files — written **without a BOM**, since PS 5.1's `Out-File -Encoding utf8` adds one the CLI can't parse (same BOM trap as the `.mjs` bundle).
Also added `Assert-LastExitOk` so a script can no longer print `SUCCESS: route live` over a broken route — which is exactly what it did on the first run. Fixed in `wire-copy-files-route.ps1` **and** the not-yet-run `wire-design-request-route.ps1`; the same flaw is still latent in `wire-budget-recalc-route.ps1` / `wire-user-admin-routes.ps1` (their routes are already live, so nothing is broken today).

**Verification:** `lambdas/sundial-list-files/test.js` — 13 unit tests (mocked S3/SF/Supabase). Live: `scripts/verify-copy-to-solar-e2e.mjs` creates a throwaway customer + linked solar project + portal user + 3 S3 objects (including a name with spaces/parens and a nested path), runs the real endpoint, and asserts the copy, filename/nested-path preservation, idempotent re-run, `NO_LINKED_PROJECT`, and 401 — then deletes everything. **All 17 checks pass.** The first run left an orphaned Supabase auth user because `deleteUser` returns `{ error }` instead of throwing and the result went unchecked — the exact ORPHAN_AUTH class from the provisioning incident. Cleaned up, and teardown is now *verified* (two extra checks) rather than assumed.

## 2026-08-03 — Aurora Design Request re-plumbed onto the Customer module (D-047)

**The 2026-07-30 design-request route was unusable in the real flow.** It took a `Sundial_Solar__c` id, but **no Solar record exists at design-request time** — a Solar project is created only after the proposal comes back and docs are signed, and the design request is the step that *produces* the proposal. It verified green on 2026-07-30 only because the test used a hand-made Solar record. Nothing in the frontend ever called it, so no client was exposed.

**Now:** `POST /customers/{recordId}/design-request/submit`, `{recordId}` = `Sundial_Customer__c` id. The dormant customer path in `sundial-aurora-push` became the mainline; the Solar-resolution step is gone. **All Aurora integration operates on `Sundial_Customer__c`.**

**Live describe of `Sundial_Customer__c` (218 fields) checked every field in the spec.** All present except **`Design_Notes__c`, which does not exist yet**. Also: `Term__c` is a *multi*-select picklist (semicolon-joined), `Design_Turnaround__c`'s first value is "In Home" (not "In House"), and `Financing_Partner__c` also carries "Lightreach". Per Tim, code follows the live values; the email's field list is **describe-filtered** (5-min TTL, D-045 pattern) so a not-yet-created field is dropped from the SELECT instead of 400-ing the whole submit — `Design_Notes__c` starts flowing automatically when created, no redeploy.

**Aurora accepts almost none of the form.** Against `docs/integrations/aurora-api-reference.md`: project-create takes `external_provider_id`, `name`, `status`, `location.property_address`, and optional `customer_*`; consumption takes the 12 monthly values. **There is no Aurora endpoint that accepts a design request at all** — panel/inverter SKU, turnaround, battery, financing, offset, notes have no API home. So the notification email is not a nicety, it's the delivery channel: it carries the **full** field set and a human keys it into Aurora.

**Design correction caught in review, before first deploy: notification delivery is now separately retryable.** The original cut treated "email is always non-fatal" and "a re-submit never emails" as independent choices; together they were a trap. Since the email *is* the design request, a first submit whose email failed (SES error, env not yet configured) would leave `Sent_to_Aurora__c` stamped, the Aurora project created, nobody notified — and every re-submit returning `already_submitted` forever, with no recovery path inside the product. Fixed by splitting the markers: `Sent_to_Aurora__c`/`Aurora_Project_ID__c` mean "a project exists" (never create a second, ever); a **new `Design_Request_Email_Sent__c` DATETIME** means "a notification actually landed" and is the only thing that suppresses the email. A re-submit whose notification never landed re-sends it (`email.sent: true, resend: true`) making **no Aurora calls**. Checked the live describe for a field to reuse first — `Confirmation_Sent__c` and `Proposal_Sent_Date__c` both mean something else, so a new field it is. Describe-guarded like `Design_Notes__c`: until it exists, delivery can't be recorded and re-submits keep re-sending (`email.tracking: "unavailable"`) — silence is the failure being guarded against, and a duplicate is the cheaper error.

**Changes:**
- `lambdas/sundial-aurora-push/index.js` — customer-id route; Solar resolution and its `NO_LINKED_CUSTOMER` error removed; project-creation idempotency on `Sent_to_Aurora__c` (DATETIME) **or** `Aurora_Project_ID__c`, notification idempotency on `Design_Request_Email_Sent__c` (stamped only on a landed email, best-effort); describe cache gained a 5-min TTL; email step replaces the old "future SES" seam.
- `lambdas/sundial-aurora-push/designRequest.js` (new) — the Aurora-vs-email field split, value formatting (boolean → Yes/No, multipicklist → comma list, percent → `6.99%`, datetime → Phoenix local), the HTML/text email, and env-driven recipients.
- `lambdas/sundial-aurora-push/test.js` (new, `npm test`) — 21 tests, all passing: happy path (payload/consumption/writeback/email contents/tracking stamp), re-submit after a **successful** notification (silent) vs. after a **failed** one (re-sends, no Aurora call, stamps on success) vs. failing again (stays re-sendable), missing customer, cross-tenant rejection, `NO_TENANT`, bad id, CC set/unset, multi-recipient lists, missing `NOTIFY_TO`, SES failure, tracking-write failure, missing address, write-back failure still notifies, describe guard when the tracking field is absent (fresh module instance so it builds its own describe cache), and the old `/projects/...` route no longer resolving. Mocks at the module boundary — no network, AWS, or Salesforce.
- `scripts/wire-design-request-route.ps1` — wires `/customers/{recordId}/design-request/submit` and **deletes** the legacy `/projects/{recordId}/design-request` subtree + its invoke permission (`-RemoveLegacy`, default on). `/projects/{recordId}/budget/recalc` untouched.
- Docs: `docs/api-endpoints.md` (route rewritten, field-destination table, new **Lambda Environment Variables** section), `docs/integrations/aurora-api-reference.md` (new outbound section documenting Aurora's actual request surface + the field split), `DECISIONS.md` **D-047** (D-032's Aurora half marked superseded).

**Not deployed** — build + test only, per Tim. Deploy needs: `.\deploy.ps1 sundial-aurora-push`, `.\scripts\wire-design-request-route.ps1`, and the env vars `EMAIL_FROM` + `DESIGN_REQUEST_NOTIFY_TO` (+ optional `DESIGN_REQUEST_NOTIFY_CC`) with `ses:SendEmail` on the role. Until those are set the push works and the response reports `email.sent: false` with a reason — the email is never fatal.

## 2026-08-03 — Provisioning: end-to-end fix + live re-diagnosis (auth email via SES, D-046)

Re-opened the provisioning breakage with **live diagnostics** against prod Supabase + Salesforce. Key correction to the incident's working hypothesis:

- **Invite users are NOT missing their tenant binding.** Queried `tmurphy5213+inviteuser1` and every invite-created user directly: all have `Client__c = harmon`, `Active__c = true`, and a matching `Supabase_User_Id__c`. `sundial-user-admin` force-stamps the tenant (fail-closed `NO_TENANT`) since its first commit — there is no gap. inviteuser1's earlier "Couldn't load sales records" dated to 2026-07-23, *before* the pagination/cache-backfill fixes (5cead0b/0b7498a); it is not reproducible now.
- **Live e2e proof (`scripts/verify-provisioning-e2e.mjs`, all green):** create → temp-password login → `/auth/me` tenant=harmon → `GET /sf/customer` 200 with **31,576** tenant-scoped records → forced change → re-login → old password rejected. The temp-password chain works end-to-end today.
- **The real breakage is email delivery** — Supabase's built-in mailer doesn't deliver invites or resets. Fix = Supabase Custom SMTP via SES (now out of sandbox for `sundialcrm.com`). See `docs/integrations/auth-email-ses.md` for the exact console/dashboard steps and values (Tim runs these — Claude can't reach those consoles).

**Changes made (branch `fix/provisioning-auth-email`, backend; `fix/provisioning-auth-email` in harmon-crm, frontend):**
- `docs/integrations/auth-email-ses.md` — SES SMTP credential creation + Supabase Custom SMTP config + redirect-allowlist values + deployment-ordering warning.
- `scripts/verify-provisioning-e2e.mjs` — true end-to-end check (proves tenant scope via the live `sf-query` customer endpoint). Self-cleaning.
- `scripts/recover-provisioning.mjs` — discovers + classifies all portal users (OK / NEVER_ONBOARDED / ORPHAN_AUTH / ORPHAN_SF / NO_TENANT / INACTIVE); fix-in-place temp-password recovery (`APPLY=1`) and guarded orphan deletion (`DELETE_ORPHANS=1`). Supersedes the name-listed `recover-provisioned-users.mjs`.
- `lib/salesforce.js` — added `sfDeleteRecord` (teardown for the e2e verify; no Lambda write path uses it).
- **harmon-crm** `src/pages/settings/UserFormModal.tsx` — default credential mode flipped to **invite**; invite radio re-enabled. Deploy only AFTER SES SMTP is live (see ordering note).

**Current user state (dry-run classification):** 16 OK; 1 NEVER_ONBOARDED (`davidcoleman@harmonelectric.net`); 2 ORPHAN_AUTH (`troyjohnson@harmonelectric.net` — signed-in typo-dup of `troyjohnston`; `team+5069@nonstopautomation.com`); 1 ORPHAN_SF (`harmon@constructiveoperations.com`); 2 INACTIVE/BANNED test users. No changes applied — awaiting Tim's go.

**Also captured (Step 6 discovery, no build):** role/visibility model — roles live on `Sundial_User__c` (`Access_Level__c`, `Hierarchy_Level__c`, `Super_Admin__c`, `Parent_User__c`, `Roles__c`), mirrored subset into `public.profiles.role` for RLS. Only enforced check anywhere is `superAdmin` (gates Manage Users); **no rep/dealer record-visibility filtering exists** — reads are tenant-scoped only. Records carry `Sales_Rep__c`; user hierarchy is `Parent_User__c`. Feeds the separate visibility spec.

## 2026-08-02 — Chore: purge stale "BILL" income-task references

Docs/comments only — no functional or logic changes. Gate 5a confirmed the ProjectBudget income is TWO lines (`BALANCE` = Balance of Contract + `GENM/BILLING` = Solar Material); there is no `BILL` task. `MAPPING_ROWS` and `docs/integrations/acumatica-budget-push.md` already reflected this; three stale spots did not, and are now corrected:

- `lambdas/sundial-acumatica-budget-push/index.js`: header comment (B) now states the confirmed two-line income model and cites the real second blocker (geo commission task code) instead of "confirm BILL vs BALANCE/GENM"; the `writeBudgetLines` throw message and the reconcile `blockers[]` entry now cite InventoryIDs + geo commission task code (income removed as a blocker). The write path is still hard-guarded (throw unchanged in behavior).
- Added a one-line note at the `MAPPING_ROWS` definition explaining the 18-code-rows vs 17-sheet-rows count (income split = 2 code rows from 1 sheet row).
- `PROGRESS.md` (2026-07-21 Task 5 entry) corrected: income is no longer described as unconfirmed `BILL`.

`DECISIONS.md` untouched (no decision made); no InventoryIDs resolved; no logic touched.

## 2026-07-30 — Harmon feedback batch: describe-cache TTL, Aurora design-request route, SES scaffold

Three items from Harmon feedback.

**1. Utility Password save failure (fixed, D-045).** Root cause: `sundial-sf-update` and `sundial-sf-query` cached the SF describe forever (refresh only on 401). The describe carries per-integration-user FLS; when the budget permission set was assigned this week (granting edit FLS on fields like `Utility_Password__c`), warm containers with a pre-grant describe kept rejecting the field — and the write Lambda rejects the WHOLE PATCH if any one field is non-writable, so the entire save failed intermittently. No SF error and no reproducible failure once containers had a fresh describe (verified: every direct + deployed write path returns 200). Fix: 5-minute TTL on the describe cache in both Lambdas (a 401 still forces an immediate refresh; sf-query also clears its derived field cache on refresh). Redeployed both to flush stale containers. Security note: `Utility_Password__c` is plaintext (not encrypted, not mirrored to the Supabase cache) — flagged for a Shield/off-platform decision.

**2. Aurora "Submit Design Request" (built + wired).** — ⚠️ **SUPERSEDED 2026-08-03 by D-047:** the Solar-id route described below was unusable (no `Sundial_Solar__c` exists at design-request time) and has been replaced by `POST /customers/{recordId}/design-request/submit`. Kept for history. — The `sundial-aurora-push` Lambda (already built: JWT auth, tenant-scoped, idempotent) gained a Solar-triggered entry: `POST /projects/{solarId}/design-request/submit` resolves the Solar record's linked customer server-side (tenant-scoped) and pushes THAT customer to Aurora. Route wired via `scripts/wire-design-request-route.ps1` (budget/recalc treatment: AWS_PROXY + MOCK OPTIONS CORS + invoke permission), deployed to prod. Handler structured with a marked seam so the future "email the sales manager" step (post-SES) is additive — no route/contract reshape. Verified end to end (CORS preflight, full Solar→Customer→Aurora push + writeback, 401/400 guards); the one real Aurora project created during verification was deleted and its SF writeback cleared. Docs: `docs/api-endpoints.md`.

**3. SES groundwork (scaffold only, not wired).** Added `lib/email.js` — a shared SES v2 `sendEmail()` wrapper (env-driven `EMAIL_FROM`/`SES_REGION`/…, best-effort by default, `isEmailConfigured()` for graceful degradation). Added `@aws-sdk/client-sesv2` dependency. NOT imported by any feature yet. This is the shared sender for the design-request notify, @-mention alerts, and (optionally) Supabase Auth emails. DNS/prod-access steps handed to Tim; the `solar-portal-api` IAM user lacks `ses:*` so the domain identity must be created in-console (or grant SES perms).

## 2026-07-29 — Incident: user provisioning "broken in prod" — root cause = email delivery

Reported: newly created users can't log in, no set-password redirect, reset emails don't work. Traced the full flow; **the fast-forwarded feature/user-admin work (invite redirect + unban) is NOT the cause** — its diff only touched the `invite` branch + the ban helper, not the password path.

**Root cause: Supabase's built-in email does not deliver** to external (harmonelectric.net) recipients — so every email-dependent step silently fails. Confirmed by isolating each piece:
- **Password path works.** Replicating the Lambda's `createUser({password, email_confirm:true, must_change_password:true})` then a real anon `signInWithPassword` → **HTTP 200**, with an `email` identity. Temp-password login is fine.
- **Redirect is honored.** `admin.generateLink({type:'recovery'})` mints a valid link with `redirect_to=harmon-crm…/reset-password` — so `/reset-password` IS allowlisted; the link just never gets emailed.
- **The failures are all delivery:** invite emails (7 of this morning's 10 users were created in the frontend's *default* `invite` mode → no password set), the `/reset-password` landing (only reachable via the emailed link), and `resetPasswordForEmail`.
- Not the cause: unconfirmed users (`mailer_autoconfirm=true`), bans (none), project mismatch (frontend + backend both `qfsdpkwxahakegjnyijj`), the user-admin diff.

**Fix (email-independent, ships today):** frontend now defaults to the **temporary-password** path (proven working) and disables the invite option until real email exists; login's forgot-password copy routes users to their admin. Backend needed no change.

**Recovery (fix in place, no delete/recreate):** `scripts/recover-provisioned-users.mjs` reset a fresh temp password + `must_change_password:true` on all 10 of this morning's `@harmonelectric.net` accounts (the linked `Sundial_User__c` records are untouched). Credentials written to a local file for secure hand-off; spot-checked one live login (HTTP 200, force-change flag set).

**Verification:** `scripts/verify-provisioning.mjs` — create → temp-password login → force-change gate fires → set new password + clear flag → re-login with new password → old password rejected. All 7 checks PASS against the live project.

**Follow-up (confirmed, NOT built here): wire real transactional email (AWS SES)** for Supabase Auth (invite + reset) — also needed for mention emails. Until then, invite/self-service-reset stay disabled and provisioning is temp-password only. See TASKS.

## 2026-07-28 — List/board ordering by record created date (newest first)

Lists/boards were ordered by `last_synced_at`, meaningless after a bulk backfill (all rows synced at once). Switched to record created date so the ~500 rendered are the most recent.

- **Schema (Tim ran in Supabase):** added `created_date timestamptz` to `sundial_customer_cache`, `sundial_solar_cache`, `sundial_roofing_cache` + a tenant-scoped index `(client_sf_id, created_date DESC NULLS LAST, sf_id)`.
- **Mapping (`sundial-cache-sync` + `sundial-sf-query`):** `created_date` = first non-empty of an ordered source list — `CreatedDate` for most objects, **`COALESCE(Contract_Date__c, CreatedDate)` for Solar** (3,025/4,545 solar rows have no `Contract_Date__c`, so they fall back to `CreatedDate`). Source fields are force-selected; written only when the column exists.
- **List endpoint ORDER BY:** `created_date` DESC NULLS LAST, then `sf_id` (stable tiebreaker). **Resilient:** orders by `created_date` only when the cache actually has the column (introspected), else stable `sf_id` — so a missing column can't error the query and dump lists onto the slow Salesforce cold path.
- **Backfilled + verified:** created_date 0 nulls on all three caches; solar COALESCE confirmed (contract-date row vs created-date fallback); live API returns `source=cache`, newest-first, correct totals, paged. Deployed `sundial-cache-sync` + `sundial-sf-query`.
- **Gotcha logged:** a first backfill wrote nothing because the `ALTER TABLE` hadn't landed on the backend project (`qfsdpkwxahakegjnyijj`); a direct `SELECT created_date` returned Postgres `42703`. Fixed once the column was added; the resilient ORDER BY meant prod never errored in the interim.
- **Frontend:** no change needed — tables default to no client sort (preserve incoming order) and boards preserve order within each stage column, so the backend order flows straight through (confirmed by read-only review).

## 2026-07-28 — Fix: list views capped at 50 + cache holding only a fraction of a bulk load

Priority bug: after a ~40k-record bulk load, Customers and Solar list views showed exactly 50 each. Traced the whole pipeline — the "50" was TWO stacked defects plus an incomplete cache.

- **Root cause A — `sfQuery` never followed `nextRecordsUrl`** (`lib/salesforce.js`). Salesforce REST returns ≤2000 rows per page; the helper returned only page 1, silently truncating every large read. Fixed to page the query locator to exhaustion (optional `maxRecords` cap). This is the linchpin — it capped cache-sync and any SF fallback.
- **Root cause B — list endpoint page-size cap** (`sundial-sf-query`): `DEFAULT_LIMIT=50`, and the cache query did `.limit(50)` with **no offset and no total**. Rewrote `handleListRead` as real server-side pagination: `?limit`(≤500)+`?offset`, `count:"exact"` → `total`, stable `ORDER BY sf_id` (pages don't shift on re-sync), per-page freshness refresh only (never scans the 32k table), `{ total, limit, offset, hasMore }` in the response. Page-aware cold-cache SF fallback added. Generic across all allowlisted objects.
- **Root cause C — cache incomplete**: incremental sync pulled one 2000-row batch per run (watermark chipping), so the customer cache held 12,450 of 31,948. Added a **full-resync mode** to `sundial-cache-sync` (`{ "mode": "full" }`, optional `object`) that ignores the watermark window and pulls every record via the now-paginating `sfQuery`; removed the per-run `LIMIT` (also fixes a SystemModstamp-tie page-split bug). Bumped the function to **900 s / 1024 MB**.
- **Backfill run + verified:** customer 12,450→**31,948** and solar 4,017→**4,545** — both now **match Salesforce exactly**. Paginated API verified live with a real token: `offset=0`/`offset=100` return distinct pages, every response carries `total=31948`, `limit=999999` caps at 500.
- Deployed: `sundial-cache-sync`, `sundial-sf-query`. Docs: `api-endpoints.md` (paged shape), `caching-architecture.md` (full-resync runbook).
- **Frontend (harmon-crm) — NOT changed here; report handed off:** the list pages fetch once with no params (→50) and group all rows client-side; boards would try to render 40k cards. They need to send `limit`/`offset`, read `total`, add a pager/load-more, and switch boards to per-stage counts+lazy loading. Full change list in the bug report.

## 2026-07-23 — sundial-user-admin: invite redirect + unban hardening

Two fixes on `feature/user-admin`, both deployed (`CodeSha256 xvyFLarP…`).

- **Invite redirect:** `inviteUserByEmail` now passes `redirectTo` → `<PORTAL_BASE_URL>/reset-password`, so invited users land on the set-password page. `PORTAL_BASE_URL` is a Lambda **env var** (defaults to `https://harmon-crm.vercel.app`); at go-live, set it to Harmon's real domain — a config change, no code edit/redeploy.
- **Unban hardening:** investigated a reported "reactivated but still banned" case. The unban primitive and the exact flow logic both work end to end (ban → fresh login `400 user_banned` → unban → fresh login `200`); the earlier verify only checked `/auth/me` with a *cached* JWT (reflects SF `Active__c`, not the ban), so it never exercised login. Root-cause hypothesis: a transient `updateUserById` failure flagged-but-swallowed, leaving the ban stuck. Fix: `setSupabaseBan()` retries the ban/unban 3× with backoff; still non-fatal (SF `Active__c` is source of truth), still surfaced via `supabaseBanFailed`. Commits `c849fa5` (unban), redirect + docs follow.
- Docs: `api-endpoints.md` POST (redirect + `PORTAL_BASE_URL`) and PATCH (retry) notes updated. Deployed-API end-to-end re-verify skipped per Tim; flow logic proven locally.

## 2026-07-23 — User management backend: sundial-user-admin (D-044)

Built the D-043 admin surface: a new `sundial-user-admin` Lambda for Super Admins to list/create/update/deactivate portal users. On `feature/user-admin`.

- **Auth:** every route runs `resolveIdentity` then requires `user.superAdmin === true` (fail closed → 403 `NOT_SUPER_ADMIN`); tenant-scoped on `Client__c` from the token. `Super_Admin__c`/`Client__c`/`Supabase_User_Id__c` never writable from input; email not PATCH-editable; self-deactivation blocked.
- **POST** = duplicate-guard (409) → Supabase auth (`invite`|`password`, reuses an existing auth user by email) → `Sundial_User__c` create (force-stamped `Client__c`), with a **compensating auth-user delete** if the SF create fails after a fresh auth user was made (`orphanAuthUser: true` if the delete also fails).
- **PATCH** = whitelisted fields; `active` toggles the Supabase **ban** (defense-in-depth, non-fatal → `supabaseBanFailed`). Salesforce `Active__c` is the source of truth.
- Reuses existing libs only (`lib/identity`, `lib/supabase` service-role, `lib/salesforce` `sfCreateRecord`/`sfUpdateRecord`, `lib/http`). No new npm deps. Bundles clean (2.0 MB).
- **`scripts/wire-user-admin-routes.ps1`** written (AWS_PROXY GET/POST on `/admin/users`, PATCH on `/admin/users/{id}`, + OPTIONS; ASCII/`Continue`/exit-code-checked, mirroring the corrected budget wire script). Committed `6c06f77`.
- Docs: `api-endpoints.md` "Admin — User Management" section; DECISIONS.md **D-044**.
- **Pending (needs Tim):** create the `sundial-user-admin` Lambda function; explicit go-ahead to run the wire script (live prod gateway) + `deploy.ps1`; a Super-Admin token to run the end-to-end verify (GET/POST/PATCH + 403 for non-super-admin + `USER_INACTIVE` on the deactivated user's `/auth/me`).

## 2026-07-22 — Portal identity: access-control fields (Access_Level__c, Super_Admin__c)

Extended the portal identity to carry the new access-control fields (UI gating only; enforcement is a later frontend task + future user-admin endpoints).

- **Verified live** (describe against `Sundial_User__c`): `Access_Level__c` (picklist: Executive, Manager, Admin, Sales Dealer, Sales Rep, Technician), `Super_Admin__c` (boolean), and `Default_Department__c` (picklist: Residential Solar, Roofing, Service, Commercial) all exist. `Default_Department__c` confirmed present, so it's included.
- **`lib/identity.js`**: added the three fields to `USER_FIELDS` and to the returned `user` object — `accessLevel`, `superAdmin` (strict `=== true`, fail closed), `defaultDepartment`; JSDoc updated. Also verified the full `USER_FIELDS` SELECT runs against SF (no `INVALID_FIELD`, so `/auth/me` can't 500 on the new fields).
- **`sundial-auth-proxy`**: no structural change — it returns `identity.user` as-is, so the fields flow automatically. `upsertProfile` left unchanged: confirmed `public.profiles` has **no** `access_level`/`is_super_admin` columns, and Supabase schema changes are out of scope.
- **Deployed only `sundial-auth-proxy`** (CodeSha256 `R20Q4NUY1hqO…`, settled). Other Lambdas bundle `lib/identity.js` but none read the new fields — they pick up the change on their next routine deploy.
- **Docs**: corrected the stale `/auth/me` example in `docs/api-endpoints.md` (removed fictional `roles`/`enabledModules`/`sundialUserId`, the slug `tenantId`, and the "Skeleton deployed" note) to the real `{ user{…, accessLevel, superAdmin, defaultDepartment}, tenant{clientId} }` shape. Added **DECISIONS.md D-043** (the access model).
- **Pending**: live `GET /auth/me` curl needs a valid portal-user Supabase token (Tim to supply). Guardrails honored: no changes to other Lambdas, caching, or API Gateway; `Super_Admin__c`/`Access_Level__c` are read-only everywhere.

## 2026-07-21 — Budget calculator: deployment & integration (parallel build)

Integrated the verified budget calculation engine (`budget-lambda.zip`) into the repo
and built the surrounding wiring. Design unchanged — deployment/integration only.

**Lambda (`lambdas/sundial-budget/`)**
- Placed the package under our `lambdas/<name>/` convention (spec said `lambda/budget/`).
- `npm install` + `npm test` → **32/32** field checks against the HOLLAND workbook. `budgetCalc.js` untouched.
- Rewrote `handler.js` to ESM using `lib/salesforce.js` (org-standard JWT bearer flow); **dropped jsforce**. Reads via `sfQuery`, writeback via a new shared `lib/salesforce.js » sfUpdateRecord`.
- Template: kept `template/budget-template.xlsx` as source of record; `prebuild.mjs` base64-embeds it into the bundle at deploy time, `postbuild.mjs` cleans up; `deploy.ps1` gained generic pre/post-build hooks. Tests read the source `.xlsx`, so tested == shipped bytes.
- Bundle validated via esbuild (3.6 MB after dropping jsforce; 4.5 MB with the added libs).

**Task 2 — recalc endpoint:** handler HTTP path now verifies the Supabase JWT (`resolveIdentity`) and tenant-scopes the record read; documented `POST /projects/{recordId}/budget/recalc` in `docs/api-endpoints.md`; gateway wiring delivered as `scripts/wire-budget-recalc-route.ps1` (not yet run against prod).

**Task 4 — file metadata:** added best-effort `lib/file-access.js » registerFileMetadata`; handler registers each snapshot (category "Budget") in Supabase. Flagged: the deployed Files tab lists from S3, so the snapshot already appears; this aligns with the documented Supabase-backed design.

**Task 3 — triggers:** drafted the after-save Flow `salesforce/flows/Sundial_Budget_Recalc_Trigger.flow-meta.xml` (loop guard on `Budget_Last_Calculated__c`; entry split into two sub-3900-char formulas since 73 `ISCHANGED` terms exceed the formula limit) + `docs/integrations/budget-recalc-relay.md`.

**Task 5 — Acumatica ProjectBudget:** built read + reconcile scaffolding only (`lambdas/sundial-acumatica-budget-push/`, `lib/acumatica.js » getAcumaticaEntity`). **Write path hard-guarded off** — the mapping tab has no `InventoryID` column (match key not unique). Income is confirmed as TWO lines — `BALANCE` (Balance of Contract) + `GENM/BILLING` (Solar Material), no `BILL` task (Gate 5a; corrected 2026-08-02). Documented in `docs/integrations/acumatica-budget-push.md`.

**Housekeeping:** moved `budget-lambda.zip` + `sundial-budget-deploy.zip` into git-tracked `artifacts/`; added `exceljs` to root deps.

**Pending:** AWS function `sundial-budget` creation (Tim) → deploy → Gate 2 smoke test; prod API Gateway route deploy; relay wiring; the blocked-on-Harmon items in TASKS.md.

## 2026-08-12 — Auth email delivery fixed (E1/E2 closed); secure password change wired

**Root cause of the email outage:** the Supabase custom-SMTP **username** was never an
SES credential. It held `aW5wLWt1NnhraHhzbjdmcTZ1cG9ybXNpbHQ3Nw==` — base64 for
`inp-ku6xkhxsn7fq6upormsilt77` — where SES requires the 20-character `AKIA…` access key
ID. Host, port, and sender were correct throughout, which is why repeated inspection
kept missing it. SES itself was healthy the entire time.

**Bisect that found it.** Sent around Supabase entirely before touching its config:
a direct `lib/email.js` SDK send **delivered** (SES identity, production access, and
delivery all fine; suppression list empty), then a raw SMTP session with a freshly
minted credential authenticated and sent on **both** 465/implicit-TLS and
587/STARTTLS. Everything below Supabase worked, which localized the fault to the one
field nobody had checked against what SES actually expects.

Two signals had been misread and cost weeks:
- `200` from `/auth/v1/recover` was taken as proof of sending. It only means Supabase
  accepted the request; with custom SMTP off, the built-in sender 200s and then fails
  to deliver. The earlier `535 → 200` was a toggle flip between two broken paths.
- "Zero sends in SES metrics" was nearly written off as lag. It isn't —
  `SentLast24Hours` and CloudWatch update within ~2 min, confirmed against a
  known-good send.

**Fix.** Created IAM user `sundial-ses-smtp` (inline `SesSmtpSending`:
`ses:SendRawEmail` + `ses:SendEmail`), derived the region-salted SMTP password, and
verified it over real SMTP *before* it went into Supabase. After the swap,
`/recover` went **500 → 200** with a matching SES Send + Delivery datapoint.

**Second bug, found while verifying the first.** Supabase secure password change
(`GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD`) is ON, so
`updateUser({ password })` returned 400 `current_password_required`. This broke the
settings-menu change and — worse — the **mandatory first-login change**, dead-ending
every user provisioned by the temp-password fallback. `/reset-password` was unaffected:
recovery-token sessions are exempt, verified by minting and redeeming a real recovery
link rather than trusting the docs. `ChangePasswordModal` now collects and sends
`current_password`, with error mapping keyed on `AuthError.code` — GoTrue returns
identical text for a *missing* vs an *incorrect* current password, so message matching
would have told users who mistyped to retype what they already typed.

**Verification.**
- `verify-provisioning-e2e.mjs` — 12/12 PASS, including a new negative check that the
  update is still rejected *without* `current_password` (so the control can't be
  switched off silently).
- Full invite loop through the deployed API: `POST /admin/users` (invite mode) → 201 →
  auth user created → link redeems → password set with no current password → login →
  `/auth/me` resolves harmon → Sales list loads (total=3526). Invite email confirmed
  **Delivered** in SES, zero bounces. All test records torn down; provisioning census
  back to its exact baseline.

**Shipped.** harmon-crm `main`: `ChangePasswordModal` fix + the gated invite-default
flip (`ef97e61`), ungated now that delivery is proven. sundial-core `master`: e2e
verifier update. Docs: D-052, `docs/integrations/auth-email-ses.md` rewritten with the
root cause and the two traps, punchlist E1/E2 closed with E2a added.

**Known, deliberately not fixed:** custom MAIL FROM on `sundialcrm.com` is
`mail.sundialcrm.com.sundialcrm.com` (doubled suffix, `HOST_NOT_FOUND`). SES falls back
to `amazonses.com` so mail flows, but SPF alignment is broken. Revisit if inbox
placement suffers.

### 2026-08-13 — Auth links reported "expired" on arrival; deliverability fixed

Delivery worked, but invite/reset links failed on click — one at 5 minutes, one under
a minute. **Not expiry:** a link redeemed at t=0 works and carries `expires_in=3600`.
Recovery links are **single use**, and mail security scanners prefetch every URL in a
message, so the scanner's GET spends the token and the human then gets
`#error=access_denied&error_code=otp_expired`. Reproduced exactly by GETting a link
once and then "clicking" it. Elapsed time was never the variable — which is why both
attempts failed identically at very different delays.

**Fix — deferred redemption.** `/reset-password` now accepts
`?token_hash=…&type=recovery|invite` and redeems it (`verifyOtp`) **only on form
submit**. Loading the page redeems nothing, so a fetch-only scanner *or* one that
executes the JS cannot burn the link; only a human who types a password and clicks
can. Verified: the token survived three prefetches, then verified (200) and set a
password (200). Legacy hash-session arrivals still work for links already in inboxes.
The token is stripped from the address bar after capture, and a spent token now lands
on the invalid state rather than leaving the user retyping into a doomed form.

**This is inert until the Supabase email templates emit the new shape** —
`{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery|invite` — which is Tim's
dashboard step. Templates are now load-bearing: reverting one to
`{{ .ConfirmationURL }}` reintroduces the bug and presents as "expired link".

**Deliverability.** Mail was landing in Junk. The apex SPF is Outlook-only
(`-all`, no SES), and the custom MAIL FROM was `mail.sundialcrm.com.sundialcrm.com` —
a doubled suffix that could never resolve — so SES fell back to `amazonses.com` and
SPF passed without *aligning*. The DNS for `mail.sundialcrm.com` was already correct
(MX → `feedback-smtp.us-west-1.amazonses.com`, TXT `v=spf1 include:amazonses.com
~all`); only the SES side was wrong. Repointed → `MailFromDomainStatus: SUCCESS`. SPF
now aligns, DKIM already passed, DMARC satisfied on both.

**Outstanding (Tim): RESOLVED 2026-08-18** — the duplicate DMARC record was deleted; `_dmarc.sundialcrm.com` now publishes a single policy. (Original finding below.)

**Outstanding (Tim):** `_dmarc.sundialcrm.com` publishes **two** conflicting DMARC
records (`p=quarantine` and `p=none`). More than one is invalid — receivers treat the
domain as having no policy. One must be deleted in GoDaddy DNS.

**Corrections to the previous entry:** `PORTAL_BASE_URL` on `sundial-user-admin` was
already set to `https://sundial.harmonelectric.net` (checked before touching it; no
change made). That custom domain — not `harmon-crm.vercel.app` — is prod; both are
live and serving.

## 2026-08-17 — Aurora signed-agreement mapping: lease/PPA financing fields

Extended `buildSignedFieldMap`'s financing mapping with the three lease/PPA fields
that were coming back from Retrieve Financing and going nowhere.

| Aurora | Salesforce | Notes |
|---|---|---|
| `solar_rate` | `Energy_Rate__c` | the customer's $/kWh energy rate |
| `escalation` | `Escalator__c` | annual escalation on that rate |
| `monthly_payment` | `Monthly_Payment__c` | **was already implemented** — see below |

All three are lease/PPA-only in Aurora's response, so they sit on the non-loan branch
and are simply absent for cash and loans. All three exist on the org (describe-verified
2026-08-17) and all three pass through the worker's existing describe guard
(`filterToExisting`), so a later rename drops the field from the PATCH and names it in
the notification email instead of failing the write-back.

**Doc/code reconciliation.** The task flagged a contradiction and it was real:
`aurora-api-reference.md` said both "`Monthly_Payment__c` ← `monthly_payment_first_month`
(loans) or `monthly_payment` (lease/ppa)" **and** "Everything else (monthly payments,
savings, incentives) is NOT mapped in v1." The second was stale text from the
2026-07-23 round, superseded by the 2026-08-03 design-results approval; the code has
written `Monthly_Payment__c` on both branches since then. Corrected the doc rather
than the code — no behaviour change for that field. Savings and incentives really are
still unmapped.

**`solar_rate` is not price-per-watt.** It is $/kWh; `Solar_Price_per_Watt__c` is
contract amount ÷ system watts, which this pipeline already writes as
`Contract_Price_Per_Watt__c` from `system_price / system_size_stc`. Conflating them
would put a ~$3 figure in a ~$0.14 field, so the distinction is called out in the code
comment, the API reference, and the schema doc.

**`escalation`'s unit is unverified, and that is deliberate.** `Escalator__c` is a
Salesforce PERCENT field, which stores the percentage itself (`2.9` = 2.9%). Aurora's
docs never say whether `escalation` is a percentage or a fraction, and Aurora is
demonstrably inconsistent — `energy_production.annual_offset` comes back as the
**string** `"87%"`. Rather than invent a ×100, the value is written through unchanged
and the worker warns when it is `0 < x < 1`, which is the fraction tell (real
escalations are 1–5%). The warning fires never if Aurora sends percentages, and once
per lease deal if it sends fractions — self-resolving either way. TASKS.md carries the
follow-up to settle it against the first real payload and then delete the warning.

**`upfront_payment` deliberately not mapped**, per the task: Aurora defines it nowhere,
and "prepayment that lowers the monthly" vs. "due at signing" belong in different
fields. `Down_Payment_Amount__c` is the tempting target and the wrong one if it's a
prepayment. Code comment + TASKS.md entry record why.

**Flagged for Tim (not fixed here):** `Energy_Rate__c` is Currency with **scale 2**, so
a `$0.1425/kWh` rate stores as `0.14` — ~1.8% off on a customer-facing number. Widening
it to 4 decimals is a one-field Setup change; noted in TASKS.md and the schema doc.

**Tests:** 8 new (lease writes all three; loan writes none of them; PPA still gets them
even though `Financing_Type__c` can't map; absent keys write nothing without blanking
the rest; `upfront_payment` reaches no field; the fraction warning fires and a normal
percentage raises none; missing-from-org fields are dropped, reported, and non-fatal).
150 green across the repo. Also added a `ctx.describeExclude` hook to the test harness
so the describe guard can be exercised on fields that *do* exist today.

No deployment yet — `sundial-aurora-inbound` is still undeployed and its subscription
uncreated (unchanged by this work).

## 2026-08-17 — Go-live: aurora-inbound + welcome-call deployed, routes wired

**Merged and pushed** `feature/aurora-financing-fields` and `feature/welcome-call-lambda`
into `master` (this repo's mainline), then deployed — merge, push and deploy in one
pass, per CLAUDE.md.

**Caught on merge: two red tests the branch recorded as green.** The welcome-call suite
was 74/76, not 76/76. Both failures were the platform-event path through `handler`,
which takes no clock injection and reads `new Date()` inside the eligibility guard —
so they pass during Phoenix business hours and fail every evening, because the guard
correctly refuses to dial at 22:00 (the customer is skipped, no call is placed, nothing
throws). The **product code was right**; the tests were reading the wall clock. Fixed by
freezing the clock at `IN_WINDOW` via `mock.timers` with a try/finally so a failure
can't leak a frozen clock into the rest of the suite. 226/226 green — verified at 22:00
local, the hour that used to fail.

**Deployed:**
- `sundial-aurora-inbound` — infrastructure verified present first (both SQS queues,
  event-source mapping **Enabled** with `ReportBatchItemFailures`, 60s/512MB/arm64), so
  this was a code push only. Now carries the lease/PPA financing fields.
- `sundial-welcome-call` — **did not exist in AWS**, and `deploy.ps1` deliberately never
  creates functions, so the shell was created first (Node 22 / arm64 / `index.handler` /
  `sundial-lambda-execution-role` / 60s / 512MB) and the code deployed onto it.

**Routes live.** `wire-welcome-call-routes.ps1` needs `-Yes` in a non-interactive shell —
without it the routes are created but never deployed, and it says so rather than
pretending. Before deploying the stage I checked what else would ride along, since a
REST API deployment snapshots the **whole** API: `budget/recalc` was already live, so
only the two new routes went live. Verified against the live URLs:

| Request | Result |
|---|---|
| `POST /webhooks/retell` unsigned | **401** `{"error":"unauthorized"}` |
| `POST /webhooks/retell` bad signature | 401 |
| `POST /welcome-call/orphan-match` no secret | 401 (fails closed) |
| `OPTIONS /webhooks/retell` | 200 |

Both gates reject before doing anything. The first unsigned probe returned API Gateway's
403 `Missing Authentication Token` for ~a minute after `create-deployment` — stage
propagation lag, not a wiring fault; it settled to 401 on retry.

**`Energy_Rate__c` is still `currency(18,2)`.** The widening to 4 decimal places was
reported done but has **not** taken effect: a forced-refresh describe in a fresh process
(so no in-process cache) still returns scale 2, and there is no `Energy_Rate__c` on
`Sundial_Solar__c`, so it didn't land on another object either. TASKS.md and the schema
doc record the real state rather than the intended one. Until it's changed, a
`$0.1425/kWh` rate stores as `0.14`.

**Still gated on Tim, nothing flows without them:** the `sundial/retell/api` secret and
the three config env vars; the `Sundial_Welcome_Call_Request__e` platform event and its
two publisher Flows; the Event Relay → EventBridge rule; the Retell agent + webhook
secret; and the Aurora `agreement_status_changed` subscription. Aurora's pipeline is
deployed and idle until that subscription exists.

### 2026-08-17 — Welcome Call signature verification: sign with the API key, and say why a rejection happened

Two changes after Tim flagged that **Retell signs webhooks with the API key**, not a
separate signing secret.

**1. The signing key is now the API key.** `retellWebhookSecret` resolves
`RETELL_API_KEY` first, falling back to `RETELL_WEBHOOK_SECRET` only when no API key is
configured (a webhook-only deployment). The old order wasn't causing a live failure —
Harmon's secret carries the *same* key in both `api_key` and `webhook_secret`, so either
resolution verifies today. That coincidence was the whole problem: rotate the API key
while updating only `api_key` and webhook-secret-first would have started rejecting
every delivery with no obvious cause. Note the fallback is deliberately *not* an
override — if Retell signs with the API key, honouring a different configured
webhook_secret would break verification rather than customise it.

The test fixtures encoded the old assumption, so they were reconciled rather than
patched around: `signedWebhookEvent` now signs with `API_KEY` by default, and the
fixture keeps `webhook_secret` at a **different** value on purpose — the entire
signed-webhook suite now passes only if the API key is the key actually used. Three
tests pin the precedence explicitly, including one asserting a payload signed with the
legacy secret is **rejected**. `an unconfigured webhook secret fails CLOSED` was fixed
too: an `api_key` alone is no longer "unconfigured", so it now sets an empty secret.

**2. A rejected webhook logs the header's SHAPE.** Key names and value lengths only,
plus body byte count — never a value:

```
... rejected: missing or invalid x-retell-signature. shape: parts=1 [v=len64] bodyBytes=1234
```

The gate was deliberately silent about values, which is right for security and useless
when a real delivery is rejected. The failure mode this is aimed at: if Retell sends a
compound `t=<ts>,v=<hex>` header, the parser strips only a leading `v=` and would reject
**100% of deliveries** — while all 81 tests still pass, because the suite generates the
header it expects. `parts=2 [t=len10, v=len64]` in the log names that instantly.

**Still unverified, and deliberately so:** there is no timestamp in the HMAC and no
replay window. Adding a 5-minute check against a guessed header format would break
verification outright, so it stays a follow-up until a real Retell header is observed.
The test suite validates the implementation against its own assumption — only a live
delivery settles the wire format.

231 green. Deployed to `sundial-welcome-call`.

### 2026-08-18 — Retell signature verification was wrong three ways; a real delivery proved it

The first real Retell webhook was rejected, and the shape diagnostic added hours
earlier named the cause on its first line:

```
welcome-call webhook rejected: missing or invalid x-retell-signature.
  shape: parts=2 [v=len13, d=len64] bodyBytes=1347
```

A 13-character `v` is a millisecond epoch. That identified the real header format and,
with [Retell's spec](https://docs.retellai.com/features/secure-webhook), the whole bug:

```
header  = v={unix_ms},d={hex_digest}
digest  = HMAC-SHA256(raw_body + timestamp, RETELL_API_KEY)
window  = ±5 minutes
```

**Our implementation was wrong on all three counts**, exactly as Tim suspected: it
HMAC'd the **body alone**, keyed with a separate **webhook_secret**, and read **`v=`
as the digest** when `v=` is the timestamp and `d=` is the digest. Any one of those
alone rejects every delivery. Retell had retried ~25 times across `call_started`,
`call_ended` and `call_analyzed` (bodies 1347→11770 bytes) before we looked.

**Why 81 passing tests missed it:** the suite generated the header its own verifier
expected. A test that signs the way the code reads proves the code is self-consistent,
not that it matches the wire. The fixtures now build a genuine Retell signature
(`retellSignature()`), and a regression test asserts the old body-only `v=<hex>` and
bare-hex forms are **rejected** — accepting them would also sidestep the replay window,
since neither carries a timestamp.

**Also masked by the org config:** `api_key` and `webhook_secret` hold the same value
in Harmon's secret, so the key error was invisible from the outside. Two independent
faults, one of them hidden by a coincidence.

`verifySignature` now returns `{ ok, reason }` and the timestamp is checked **before**
the HMAC (in both directions — a clock ahead is as suspect as one behind), so a
stale-but-validly-signed replay cannot pass on digest alone. Rejections log the reason
(`no_secret` / `no_header` / `malformed_header` / `stale_timestamp` / `digest_mismatch`)
alongside the shape.

234 green. Deployed.

**Lesson worth keeping:** the value-safe shape diagnostic cost about fifteen lines and
turned an unexplainable 401 into a solved problem on the first real request. Worth
having on every signed webhook before go-live, not after.

### 2026-08-18 — First live Retell webhook processed end to end

The corrected verifier passed a real delivery on the first attempt. Full run, no
rejection:

```
WARN  unrecognized event "transcript_updated" — acking.   (x3, now fixed)
INFO  orphan recording stored at
        SUNDIAL/_orphan-welcome-calls/call_f2eb80f1a2574a37a2aeede0754.mp3 (829278 bytes)
INFO  call_analyzed with no sf_record_id — forwarded to the ledger only
        (forwarded=true, recording=SUNDIAL/_orphan-welcome-calls/…)
```

Verified in S3: 829,278 bytes, `audio/mpeg`, and **exactly one** object in the holding
prefix — the ~25 rejected retries from the broken verifier never reached the archival
step, so there are no duplicates to clean up.

This exercised the **rep-form orphan path** precisely as designed: a call with no
`sf_record_id` parks its recording under the holding prefix and forwards the key to the
billing ledger, leaving the sweep to promote it onto a customer later. Retell's URL
expires; ours doesn't.

**`transcript_updated` added to the ack-only set.** Retell streams it repeatedly during
a call, and each one was logging a WARN about an unrecognized event — a long call would
have buried the real lines. It is a known event we deliberately ignore, not a surprise.
Unknown events are still acked rather than 4xx'd, so a genuinely new event type can
never push Retell into its retry ladder over something we don't care about.

**What is now proven vs. not.** The webhook half is real: signature, recording
download, S3 archival, ledger forward. The place-call half — platform event, the two
Flows, the Event Relay rule, and the eligibility guard against a live customer — has
still never run. Nothing has dialled a real number from a Salesforce trigger.

234 green. Deployed.


## 2026-08-18 — Tim's console/org backlog cleared; Welcome Call platform event in progress

Status update logged from the Chief-of-Staff session. **These are external-system
changes reported by Tim. Nothing here was independently verified against the org, AWS,
Supabase or DNS from this session** — each carries its verification step so the next
thread can close it cheaply rather than assume it.

**Reported DONE (2026-08-18):**

| Item | Was | Verify by |
|---|---|---|
| Duplicate `_dmarc.sundialcrm.com` record deleted | two conflicting policies = no policy at receivers | `dig TXT _dmarc.sundialcrm.com` returns exactly one record |
| Supabase auth email templates emit `?token_hash={{ .TokenHash }}&type=recovery\|invite` | deferred-redemption fix was **inert** without it | send a real invite; the link must survive a prefetch and still set a password |
| Supabase Site URL + Redirect allowlist includes `https://sundial.harmonelectric.net` | resets broke on the new domain | request a reset from the custom domain and complete it |
| AWS Lambda concurrency quota raised 10 → 1000 (us-west-1) | root cause of the G2 500s | 12-wide `limit=500` burst returns 12/12 (it lost 2 before) |
| `Design_Request_Email_Sent__c` created on `Sundial_Customer__c` | every re-submit re-sent the design-manager email | live describe shows the datetime field, writable by the integration user |
| `Energy_Rate__c` widened to 4 decimals | `$0.1425` stored as `0.14` | **see caution below** |

**Caution on `Energy_Rate__c`.** This is the *second* time it has been reported done. On
2026-08-17 a forced-refresh describe in a fresh process still returned
`currency(18, 2)`, and the field was absent from `Sundial_Solar__c` too — so the earlier
edit never landed anywhere. TASKS.md keeps it at `[~]`, not `[x]`, until
`describeObject('Sundial_Customer__c', { forceRefresh: true })` returns scale 4.
Salesforce silently keeps the old scale if a Currency field edit is abandoned at the
confirmation step, which is the likely explanation for the first miss.

**SES production access — confirmed, and narrower than it sounds.** AWS moved the
account out of the SES sandbox on **2026-08-03**, effective immediately in us-west-1
(support case 178572585300376). That closes step (b) of the *Wire AWS SES* task. It does
**not** close step (c): `ses:SendEmail` on the Lambda role plus `EMAIL_FROM` /
`SES_REGION` / `DESIGN_REQUEST_NOTIFY_TO` env vars are still unset, and that — not
sandbox status — is why Design Request notifications still degrade to
`email.sent: false, reason: "email_not_configured"`. The auth-email path is unaffected
either way; it goes through Supabase Custom SMTP, independent of `lib/email.js`.

**In progress:** Tim is configuring the `Sundial_Welcome_Call_Request__e` platform event
and both Flows. Until the event exists in the org and a test publish reaches the
webhook, the Welcome Call retry loop cannot run.

**Users provisioned (Harmon):** the exec users and **Brian** are created. **Jake does not
need access** — punchlist H1 is closed on that basis, not deferred.

### 2026-08-18 — Real call analysis inspected; call_summary added to the log, in_voicemail bug found

Pulled a real completed call from Retell (`GET /v2/get-call`, using the API key we
already hold) rather than reasoning from the payload we *expected* — the same check
that would have caught the signature bug days earlier.

**Good news: all ten `custom_analysis_data` keys came back exactly as named.** The
agent's post-call schema matches what the Lambda reads, so nothing is being silently
dropped for a naming reason.

Three shape facts the fixtures had wrong:

1. **`in_voicemail` is on `call_analysis`, not on the call.** The code read
   `call.in_voicemail` and got `undefined` every time. Two consequences: the log never
   recorded a voicemail, and `mapOutcomeToStatus` never saw the one signal that turns
   an empty verification result into **No Answer** — which is the status the scheduled
   retry Flow selects on. A voicemail-only call would neither read as a voicemail nor
   ever be retried. The test fixture put it at the call level, which is exactly why 76
   tests never noticed. Both paths are now accepted; the fixture matches reality.
2. **`mismatched_items` / `unconfirmed_items` arrive as STRINGS, not arrays.**
   `listToText` already handled both, so no bug — but the fixtures only ever exercised
   the array form. Tests now pin the string shape.
3. **`used_loan_for_prepaid`** is emitted by the agent and ignored by the Lambda. Real
   data with no home; TASKS.md carries the decision.

**`call_summary` now goes in the log** (`summary:`, clipped to 400 chars), per Tim. It
was deliberately omitted as "prose that would dominate the field", but it is the only
segment that says what actually *happened* rather than which checks passed, and making
someone open the Zapier ledger to find that out is the worse trade.

**The bigger finding, not yet fixed:** `mismatched_items` and `follow_up_notes` were
already captured — but **none of it reaches Salesforce for rep-form calls**, which is
all three live calls so far. They arrive with no `sf_record_id`, so the entire writeback
is skipped, and the orphan-match sweep appends only `rep-form call <id> matched,
recording attached` — it attaches the audio and backfills nothing. The analysis exists
only in the ledger. Logged as a blocked decision in TASKS.md with three options; the
self-contained one is to have the sweep re-fetch the call from Retell, since we already
hold the API key.

238 green. Deployed.

## 2026-08-19 — Rep-form call results reach Salesforce; result entries stop being truncated (D-055)

Implements option (a) from the blocked decision logged on 2026-08-18.

**The problem.** All three live Welcome Calls were rep-form: started by a rep, no
`sf_record_id`, so the entire Salesforce writeback was skipped. The orphan sweep
attached the audio and wrote one line — `rep-form call <id> matched, recording
attached` — which said a call happened and nothing about what was said. The analysis
Harmon actually needs (disputed contract values, follow-up requests, whether identity
was confirmed) lived only in a Zapier ledger built for billing.

**The fix.** `POST /welcome-call/orphan-match` now backfills the full result. The sweep
sends only `{call_id, sf_record_id}`, so the analysis is re-read from Retell
(`GET /v2/get-call/{call_id}`) rather than re-sent by Zapier — same data, same
authority the webhook used, and no new contract with Zapier. Crucially it goes through
the SAME `mapOutcomeToStatus` and `buildResultLogEntry` as the live path: a test
asserts a backfilled entry and a webhook-written one are structurally identical
line-for-line, normalising only the three things that legitimately differ (timestamp,
origin segment, recording filename). A reader — or an email alert merging the field —
must never have to know which path produced an entry.

Rules that took the most thought:
- **A terminal status is never overwritten.** A rep-form call is a *second*
  conversation with a customer whose verification may already be settled, and a sweep
  running days later must not reopen it. The entry is still appended, marked
  `(status unchanged, record already terminal)` so the reader can see why the status
  doesn't match that line's result. `Calling` is deliberately NOT terminal — it means a
  call is in flight, not that a result exists — so a new `TERMINAL_STATUSES` set was
  split out from the existing `TERMINAL_OR_IN_FLIGHT_STATUSES`.
- **`Welcome_Call_Attempts__c` is never incremented.** That counter is the retry
  ceiling for Salesforce-initiated dials; counting a rep-form call against it would
  silently consume a customer's retry budget.
- **Degrades rather than fails.** The recording is attached before the backfill runs,
  so an unreachable Retell falls back to the old one-line note and invents no status
  from a call it could not read.

**Truncation removed.** Segments were clipped at 200/300/400 chars to protect a 32k
field. That traded away the wrong thing — this text is merged into email alerts and
read by a human deciding what went wrong, and a mismatch description cut at 200
characters is exactly the half they needed. Entries are now multi-line blocks:

```
── 2026-08-19 14:32 MST · rep-form call · Result: Verified - Exceptions · call_id=…
Call Summary: <full>
Mismatched Items: <full, or "none">
Unconfirmed Items: <full, or "none">
Follow Up: <full, or "none">
Confirmations: identity=N email=N system=Y financial=Y utility=Y usage=Y
Recording: <s3 key> · Duration: 2:52
```

`Confirmations:` now shows all six flags rather than only the failures — in a block
this wide the full row is readable at a glance and answers "was this even asked?".
Empty values are written as `none` rather than omitted, so "nothing to report" is
distinguishable from "this entry predates the field". Whitespace collapsing became
load-bearing rather than cosmetic: entries are parsed back apart on the `── ` marker
when trimming, so a raw newline in a call summary would fabricate a block boundary —
there is a test that feeds a forged header through `follow_up_notes`.

**Capacity is read from the describe, not hardcoded**, and overflow drops WHOLE OLDEST
ENTRIES with a visible `… older entries trimmed …` marker. The previous
character-clipping could leave a header with no analysis under it, or analysis lines
with no header naming the call — both worse than a missing entry, because they read as
real data. A test asserts retained headers and `Confirmations:` lines stay balanced, so
no entry is ever cut in half.

**Reading the length from the describe turned out to matter immediately:**
`Welcome_Call_Log__c` is **still 32,768** in the org, not the 131,072 the change
assumed. Nothing breaks — the code trims to whatever the describe reports — and it will
pick up the larger ceiling the moment the field is saved. A hardcoded 131,072 would
have started rejecting PATCHes today.

**Fixtures rebuilt from the real Geovanna Macedo `get-call` response**, including the
two shapes that hid bugs before: `mismatched_items` as a STRING and `in_voicemail` on
`call_analysis`.

15 new tests, 251 green across the repo. Deployed.

**Outstanding:** raise the log field to 131,072 (Tim), and run the sweep against the
two recordings currently parked in `SUNDIAL/_orphan-welcome-calls/` to exercise the
backfill against real records.

## 2026-08-19 — SES wired for application email; Design Request stops degrading

Config and IAM work, not a feature build. Runbook:
`docs/integrations/ses-transactional-email.md`.

**The stale premise, corrected.** TASKS.md still recommended creating
`mail.constructiveoperations.com` as the sending identity. That text predated the
auth-email work and would have been actively harmful: `sundialcrm.com` has been a
verified SES domain in us-west-1 since 2026-08-02, out of the sandbox since 08-03, with
DKIM `SUCCESS`, custom MAIL FROM `mail.sundialcrm.com` at `MailFromDomainStatus:
SUCCESS`, and a single `p=quarantine` DMARC record since the duplicate was removed on
08-18. A second domain would have split sending reputation for no gain. Verified all of
it before touching anything; the TASKS entry and the `lib/email.js` header comment are
both corrected so the next session isn't misled.

**IAM: already granted, and left alone.** `ses:SendEmail` was NOT missing — the
execution role carries the managed `AmazonSESFullAccess`, with no inline policy
mentioning SES. A scoped `ses:SendEmail`-on-the-identity policy was drafted, but adding
it alone would change nothing (an Allow doesn't restrict) and detaching the managed
policy from a shared role was Tim's call to make — he chose to leave it. Recorded in
the runbook with the exact JSON, so tightening later is a two-command job.

Worth noting for whoever does tighten it: the ONLY SES call in the entire codebase is
`SESv2 SendEmail` with `Content.Simple` in `lib/email.js`. **`ses:SendRawEmail` is
never reached** — there is no raw-MIME path — so it does not belong in the policy, even
though the *auth* email SMTP credential does need it. Different principal, different
requirement.

**Env vars set on `sundial-aurora-push` and `sundial-aurora-inbound`:** `EMAIL_FROM`,
`EMAIL_REPLY_TO`, `SES_REGION`, `EMAIL_CONFIG_SET`, plus the notify recipients.
`sundial-aurora-push` had **no environment variables at all**, which is precisely why
Design Requests reported `email_not_configured`. Applied via JSON files rather than the
`Variables={...}` shorthand (the From value contains spaces and angle brackets, and the
shorthand treats `,` and `=` as delimiters), then re-read and diffed key-by-key against
the intended map — both matched exactly, nothing dropped.

**`EMAIL_REPLY_TO` is a per-tenant value, and that is the point.**
`no-reply@sundialcrm.com` sends fine but has no mailbox behind it, so a reply would
bounce silently. It now points at `tim@constructiveoperations.com`. The From is
correctly tenant-neutral; the reply target is not, and a second tenant must override it
or their customers' replies land in Constructive Operations' inbox. Flagged in both docs.

**Bounce/complaint tracking:** configuration set `sundial-transactional` with a
CloudWatch event destination on BOUNCE / COMPLAINT / DELIVERY / REJECT. Already
receiving data — `Delivery: 3`, `Bounce: 0`, `Complaint: 0` under the
`configuration-set` dimension. This matters more than it looks: these emails go to real
Harmon employees from a domain that **also carries auth email**, so a complaint problem
here degrades the login flow, not just notifications. No SNS→Lambda pipeline,
deliberately — the requirement was that the signal exists and someone can look at it.

**Proven on the feature path, not just in isolation.** A direct `lib/email.js` send
delivered, and a **real Design Request submit** on `A3PROOF TEST Aug12` returned:

```
"email": { "sent": true, "messageId": "011101a018ba8b73-…", "recipients": { "to": 1, "cc": 1 } }
```

Those are different claims. Every consumer is deliberately best-effort — a missing
`EMAIL_FROM` logs and continues rather than failing an Aurora push — which is the right
design and exactly why this degraded unnoticed for weeks. The runbook says to check the
feature response, not just SES.

### Found while proving it — NOT an SES problem, needs Tim

The same Design Request submit surfaced a pre-existing Salesforce fault. The Aurora push
succeeded and the email sent, but the **writeback failed**:

```
status: "pushed_writeback_failed"
CANNOT_EXECUTE_FLOW_TRIGGER — "Sundial Customer Update Flow" failed:
INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST: bad value for restricted picklist field:
"Proposal Pending"
```

`Stage__c` **does** have `Proposal Pending`; `Status__c` does **not**. So the Flow is
writing a Stage value into a Status field. Consequence: **Aurora project
`3f31d168-8847-49d6-b22f-92ae758d9efc` now exists with no link recorded in Salesforce** —
`Aurora_Project_ID__c` and `Sent_to_Aurora__c` are both still null on
`a1P7y00000AbTenEAF`. Under D-049, a signed agreement on an Aurora project no customer
carries and with no `external_provider_id` **auto-creates a customer**, so this orphan
would produce a duplicate rather than an error. Fix the Flow, then either backfill the
link or delete the Aurora project.

Docs: new `ses-transactional-email.md`; `auth-email-ses.md` and `api-endpoints.md`
cross-reference it and state explicitly that auth email and application email are two
independent paths sharing one domain. No DECISIONS entry — nothing architectural was
decided here; the identity, the two-path split and the notification design are already
D-046 / D-047 / D-056.

**Open:** `sundial-comment-notify` is the third sender and is not deployed, so nothing
was set on it; TASKS.md and the runbook carry the one-command hand-off for its deploy.

## 2026-08-19 — @-mention trigger config moved to `private.app_config` (D-056 amendment)

`sql/sundial_comment_mention_notify.sql` applied cleanly through the trigger, then
failed at the config step:

```
ERROR: 42501: permission denied to set parameter "sundial.comment_notify_url"
```

**`alter database … set` on a custom parameter is not available on managed Supabase.**
It needs superuser or database ownership; the `postgres` role is not a superuser and
`supabase_admin` owns the database. Not grantable, so there was nothing to request —
the design had to change, not the permissions.

**Rejected the tempting workaround.** `alter role authenticator set sundial.*` would
likely work, and depends on Supabase internals. A notification path that silently stops
after a platform change is the exact failure this feature exists to prevent — the whole
reason it is a database trigger rather than a browser call is that nobody notices when
somebody *else's* notification goes missing. A config mechanism documented to be
unavailable beats one that happens to work.

**Replacement:** `private.app_config (key, value, updated_at)`, read by the
`SECURITY DEFINER` trigger function.

- `private` is not in PostgREST's exposed-schema list and must stay out of it —
  adding it would publish the table, secret included.
- RLS on with **no policies** (deny by default) *and* an explicit `revoke all` from
  `anon` / `authenticated`. Two locks, because one is a single point of failure for a
  table holding a shared secret.
- The function reads it because `SECURITY DEFINER` runs as the owner and owners bypass
  RLS. So the table is deliberately **not** `force row level security` — FORCE applies
  RLS to the owner as well and would silently break every notification. That one is
  worth remembering; it looks like a hardening improvement and is a breakage.
- Reads are schema-qualified and `private` is **not** added to the function's
  `set search_path`, because widening a `SECURITY DEFINER` search_path is precisely
  what that hardening line prevents.

**Everything already right was preserved:** missing config still `RAISE WARNING`s
rather than no-oping silently (a `select … into` with no matching row leaves NULL,
exactly like `missing_ok` `current_setting()` did); the `exception when others` swallow
around `net.http_post` is untouched; trigger definition, payload shape, header name and
5s timeout are unchanged. The file remains safely re-runnable over an existing
install — `create schema/table if not exists`, `create or replace function`,
`drop trigger if exists`.

**Incidental improvement:** database settings applied to new connections only, so a
pooled deployment could lag a minute behind a change. A table read per invocation is
immediate — which makes the "pause notifications during a mail incident" operation
(`delete from private.app_config where key = 'comment_notify_url'`) actually instant.

Docs corrected rather than appended to: the SQL header's settings-vs-Vault argument is
**gone**, not annotated — it argued for an option that does not exist here.
`comment-mention-alerts.md` has the new config/verify/operate SQL and a reordered
deploy list (the migration is now inert until the config rows land, so it can be
applied early), and `api-endpoints.md` no longer tells the reader to set a database
setting. Nothing applied to the database by me — Tim runs the SQL.
