# Sundial — Tasks

Status markers: `[ ]` TODO · `[x]` DONE · `[~]` IN PROGRESS · `[!]` BLOCKED

Harmon Phase 1 punchlist: see ../harmon-crm/docs/HARMON_PHASE1_PUNCHLIST.md — BE-owned items: G2 (G2b, G2c), E1.

## 2026-12-31 — Estimate approval check and hidden markup (D-072 am. 24)

- [x] Built and tested on `fix/estimate-approval-and-markup` — 2026-12-31
- [x] Reviewed by Tim; merged to `master` (`ceedab3`) — 2026-12-31
- [x] Live code of both functions saved, then `sundial-service-estimate` and `sundial-service-public` deployed — 2026-12-31
- [ ] **Live check on a ZZ estimate, NOT done:** it needs a portal login. Labor line, material line × 3, 10% discount, 10% markup, sent with via Manual: `seen` and the PDF link present, lines = Subtotal, no markup on the page or PDF; change a price → `seen` differs, PDF link gone; accept with the old `seen` → 409, still not approved; then archive it. Never send an accept that would succeed (it alerts the office)
- [ ] Read both functions' logs again after real traffic (only two test requests in the first eight minutes)
- [ ] harmon-crm `PublicEstimatePage.tsx`, after the backend: accept sends `seen`; on `ESTIMATE_CHANGED` reload and keep the message on screen. Until then approvals work as before and log one line each

## 2026-12-28 — Service purchase orders (D-099)

**Phase 1, foundation** (`feature/service-po-foundation`)
- [x] Salesforce package deployed, integration user granted, describe confirmed — 2026-12-28
- [x] Cost gate, access, sync, reads, write refusals, report catalog, demo isolation, docs — 2026-12-28
- [x] Tim ran `sql/2026-12-28_service_po.sql` (11, 0, 3, 0) — 2026-12-28
- [x] Merged; deployed sundial-sf-update, sundial-sf-query, sundial-cache-sync, sundial-reports; live checks passed — 2026-12-28
- [x] Cache sync schedule re-wired: `po_line` in the 30-minute rule — 2026-12-28
- [x] Demo isolation check passed; `docs/reporting-cache-coverage.md` refreshed (`--doc-only`, because of the open Wi-Fi task under D-095) — 2026-12-28

**Phase 2, drafts and costing** (D-099 am. 1; three parts, backend first)
- [~] **Part 1, the shared material rule** — merged to `master` 2026-12-28. `sundial-service-estimate` deployed and proven (25 work orders, no number moved)
- [!] **`sundial-reports` runs the PREVIOUS version (`cffa419`), on purpose** (Tim, 2026-12-28). It needs no PO read until a PO counts as cost, which cannot happen before Phase 3. **Do not deploy it from `master` without Tim's separate go, at a quiet time.** The timeouts are not proven to come from the new code: the old version was already timing out that afternoon, before the deploy
- [x] The margin reads POs only when one counts (`feature/service-po-reports-skip`): merged, NOT deployed — 2026-12-28
- [ ] Deploy `sundial-reports` at a quiet time, on Tim's go; then at most two dashboard loads, a minute apart
- [x] Deleted-line fix: `deleteLine` and `saveLabor` now remove the line's cached row (`dropCachedLine`). `sundial-service-estimate` deployed, no figure moved — 2026-12-28
- [x] Lines deleted BEFORE the fix: the service line reconcile removed **43 of 6,857** cached lines (dry run first, then once, no force) — 2026-12-28
- [~] **Part 2, the vendor and item lists** — merged and deployed; the vendor list is filled and refreshed daily. Runbook `docs/integrations/acumatica-vendors.md`
  - [x] Tim ran `sql/2026-12-28_service_po_items.sql` (true, 0, false, true, 0) — 2026-12-28
  - [x] Merged; `sundial-cache-sync` deployed; one clean 5-minute and one clean 30-minute sync since — 2026-12-28
  - [x] Demo lists seeded for `conops-demo` (10 vendors, 4 items) — 2026-12-28
  - [x] The one manual vendor refresh, on Tim's go: ok, 950 read, 548 active, none marked inactive. Daily rule `sundial-cache-sync-vendors` on, 5:20 AM Arizona — 2026-12-30
  - [ ] Check the first scheduled run (2026-12-31, 5:20 AM Arizona) with the query in the runbook
  - [ ] TIM: fill `sundial_service_po_items` once Harmon finance has answered
- [~] **Part 3, draft routes** — the backend is live; the portal screen is next
  - [x] Merged (`82f689d`); `Request_Id__c` deployed to Salesforce, no deletions in the package; `sundial-service-po` created and deployed; `sundial-auth-proxy` deployed and sign-in checked; routes wired — 2026-12-28
  - [x] Live check on ZZ work order SVC-02402: all passed. `PO-10000` is left canceled — 2026-12-28
  - [ ] Not checked live: that `conops-demo` gets a 404 for a Harmon PO (it was not in the go; covered by tests)
  - [ ] The harmon-crm prompt, from `docs/integrations/service-po-api.md`; then its row in `docs/portal-feature-inventory.md`

**Phase 3, proof** — [ ] settle the sandbox question first; the hand-proof Tim approves; then open `SERVICE_PO_GATE`
**Harmon to answer** — may Managers write POs? which item code for which purchase, and does roofing material on a service work order stay on subaccount 03? which PO field carries the work order number? (Answered 2026-12-28: `VendorRef` may hold our PO number; no tax on a PO)

## 2026-12-21 — "Request a change": the Harmon pilot, intake only (D-098)

- [x] Backend on `feature/change-requests`: SQL, `lib/change-requests.js`, `sundial-notify` `requests.js`, `/auth/me` `changeRequests`, the `requests` category, wire script, tests, docs — 2026-12-21

**TIM, in this order:**
- [x] 1. Supabase SQL editor: run `sql/2026-12-21_change_requests.sql`. The check at the bottom returns two rows: rls true, policies 0, both `can_read` false
- [x] 2. Lambda console → `sundial-notify` → Configuration → Environment variables, add four: `CHANGE_REQUEST_REVIEWERS` = `tim@constructiveoperations.com`, and `EMAIL_FROM`, `EMAIL_REPLY_TO`, `EMAIL_CONFIG_SET` copied from `sundial-comment-notify`
- [x] 3. Lambda console → `sundial-auth-proxy` → add `CHANGE_REQUEST_REVIEWERS` = `tim@constructiveoperations.com` (leave the others as they are)
- [x] 4. IAM: nothing to do (checked 2026-12-21: the shared role has `AmazonS3FullAccess` and `AmazonSESFullAccess`)
- [x] 5. Merge, then from `C:\Users\TimMurphy\Projects\sundial-core`: `.\deploy.ps1 sundial-notify`, then `.\deploy.ps1 sundial-auth-proxy`
- [x] 6. `.\scripts\wire-change-request-routes.ps1`
- [x] 7. Run the harmon-crm prompt (notes below)
- [x] 8. Send a test request with a picture. In the S3 console open `sfsolproj/SUNDIAL/_requests/…/marked.jpg`, copy its **Object URL** and open it in a private window: it must say AccessDenied. If the picture shows, stop and tell Claude — verified 2026-12-30: refused with HTTP 400 InvalidArgument (the object is KMS-encrypted), not the AccessDenied wording; same outcome

**Notes for the harmon-crm prompt:**
- Shrink each picture to about **1.5 MB** or less (JPEG). The server accepts 4 MB each, but Lambda refuses a whole request over 6 MB before our code sees it, so that failure has no error code
- `imageUrl` / `cleanImageUrl` (and a message's `imageUrl`) are links that last **15 minutes**. Never store or cache them; when a picture fails to load, ask for `GET /requests/{id}` again
- `/auth/me` has a new top-level key, beside `user` and `tenant`: `"changeRequests": { "canCreate": boolean, "canReview": boolean }`. Button: `canCreate`. Requests page: either. Status control: `canReview`. Treat a missing key as both false
- Portal page paths the server links to: `/requests/{id}`. A bell row's `url` can be absolute (a reviewer whose login is in another tenant)
- Settings → Notifications: add the `requests` switch ("Change requests", on by default); show it only when `canCreate` or `canReview`

**Noticed, not part of this work:**
- [x] **`sfsolproj` could be listed by anyone** — closed 2026-12-21. The bucket policy went from public `s3:List*` + `s3:Get*` to public `s3:GetObject` on objects only (statement `PublicReadObjectByLink`). Verified: anonymous listing is refused, a file still opens by its link. What remains, and Tim wants it: a file is still readable by anyone holding its link, with no sign-in and no expiry (the portal, customer emails and XFiles Pro rely on plain links). Request pictures stay KMS-encrypted, so a plain link does not open them
- [ ] Three tests fail on `master` and were left alone: `scripts/demo-seed/growth.test.js` "(a) at the old setting the plan is what was applied: migration/demo/plan.json, record for record"; the same file's "(c) --apply --customers 150 on a tenant seeded with 100: every existing key is skipped, exactly the new records are created"; `scripts/hcp-import.test.js` "hcp-import: dry run writes only reports; --apply lands everything on HCP ids; a second --apply is idempotent"

## 2026-12-21 — Service bug fixes: cache write-through, Status_Changed_At__c, intake → New (D-097, D-074 am. 7)

- [x] `lib/cache-write-through.js` in sundial-sf-update (job, estimate, servicecall, customer; sales Stage__c excluded) — 2026-12-21
- [x] Status_Changed_At__c on a real job status change — 2026-12-21
- [x] Shared intake rule + New on blank / Resolved / Closed on all five bell paths; reopen clears Resolution + Resolved Date — 2026-12-21
- [x] Deployed sundial-sf-update, sundial-service-estimate, sundial-notify; live check on ZZ SVC-02908 — 2026-12-21
- [ ] Follow-up (not in scope): use `writeThroughCache` in the dispatch board / tech app and the estimate Lambda, which still only flag stale
- [ ] Solar / the customer's sales `Stage__c` write-through: only with a guard against the stage push trigger ringing twice
- [ ] `scripts/hcp-import.test.js` fails at line 219 (`e2.Archived__c` expected false) on the untouched `master` too — noticed 2026-12-21; looks date-dependent (an HCP disposition age rule), not investigated

## 2026-12-18 — "Service Job" is "Work Order" for Harmon; inverter budget labels (D-096, D-078 am. 1)

- [x] Salesforce `work-order-labels-2026-12-18` (17 label-only components): validated (job `0Af7y0000038oHFCAY`, RunSpecifiedTests FileStorageAuditTest), quick-deployed (`0Af7y0000038oIrCAI`), describe confirmed — 2026-12-18
- [x] `jobNoun` in `sundial/brand` (`lib/job-noun.js`): documents, customer email / SMS, notifications, error messages, report and dashboard labels; Harmon's set to "Work Order" — 2026-12-18
- [x] Field workbooks: inverter labels + help text; report catalog regenerated (JSON only, the SQL seed is unchanged); copied to harmon-crm — 2026-12-18
- [ ] harmon-crm: its own session renames the portal's labels (out of scope here); then regenerate its field configs from the copied workbooks
- [ ] **Roofing picklist "Service Job"** (the roofing-revamp package's `Sundial_Roofing__c` source value, not live): revisit the label when roofing goes live — Tim, 2026-12-18
- [!] **Apex tests failing in production:** `OrphanedContentCleanerTest.verifyFindListAndDeleteStable` and `TestContentVersionTrigger.testTrigger` — "System.QueryException: List has no rows for assignment to SObject". They block any validation that runs the org's local tests (and NoTestRun is refused in production). Until fixed, production deploys use `--test-level RunSpecifiedTests --tests FileStorageAuditTest` (CLAUDE.md). Noted 2026-12-18, not fixed

## 2026-12-17 — Homeowner Wi-Fi for battery installs (D-095)

- [x] Salesforce package `wifi-fields-2026-12-17` (8 fields, rule, permission set) — 2026-12-17
- [x] Backend: `lib/wifi-form.js`, `sundial-service-public` view / submit / sweep + tests — 2026-12-17
- [x] `scripts/wire-wifi-form.ps1` — 2026-12-17
- [x] Tim: deploy the package; assign `Sundial_WiFi_Fields` to the integration user and himself — 2026-12-17
- [x] Deploy `sundial-service-public`; run `wire-wifi-form.ps1` (Tim's yes for the AWS changes) — 2026-12-17
- [ ] Cache SQL for the non-secret Wi-Fi columns (Tim pastes), then regenerate the report catalog
- [x] End-to-end on a ZZ battery customer + project: email arrives, form saves to both, Audit blocked while blank — 2026-12-17 (ZZ WIFI TEST records kept for Brad's look; archive after)
- [x] D-095 am. 1: Harmon's own wording; `solarCompanyName` + `wifiReplyTo` brand keys — 2026-12-18
- [x] Deploy `sundial-service-public` with am. 1, then a ZZ test send to check the wording — 2026-12-18 (Harmon Solar logo via `solarLogoUrl`, 934eb84)
- [x] Field manifest for sales roles (c1e452c), the four reading Lambdas deployed — 2026-12-18
- [x] Tim's yes → `WIFI_FORM_SEND_MODE=live` — 2026-12-18 22:32 UTC; first live sweep sent 2
- [ ] Archive the ZZ WIFI TEST customers and projects after Harmon's look

## 2026-12-16 — Reporting R2: office dashboards (D-094, `feat/r2-dashboards`)

- [x] Cache: `LastModifiedDate` on job / call / estimate / invoice (`sql/2026-12-16_dashboard_cache_columns.sql`, in `APPLIED_SQL_FILES`); generators take `extraFields` and `--include-planned` — 2026-12-16
- [x] `sql/2026-12-16_dashboards.sql` (dashboards, assignments, widgets, marketing spend + its put function, the job-comment view) + PGlite test — 2026-12-16
- [x] Catalog: local objects `marketingspend` (amount gated `dashboards.spend.read`) and `jobcomment`; 1,364 rows — 2026-12-16
- [x] Report types: `memberships`, `marketing_spend`; `service_jobs` rollups `calls` / `invoices_all` / `comments`; `service_calls` + `estimate_lines` reach the job's invoice; `service_calls.solar` — 2026-12-16
- [x] `lib/access.js`: `dashboards.read` (tenant), `dashboards.spend.read` / `.write` (Admin / Executive) — 2026-12-16
- [x] `lib/dashboards.js` (resolution, periods, comparisons), `lib/dashboard-metrics.js` (20 metrics), `sundial-reports/dashboards.js` (the three routes); glossary: the funnel definitions — 2026-12-16
- [x] Tim: SQL — cache columns, dashboards, catalog seed; the four full resyncs — 2026-12-16
- [x] Deploy `sundial-reports` + `sundial-auth-proxy`; `wire-reports-routes.ps1 -Yes` (adds `/dashboards/me`, `/dashboards/marketing-spend`) — 2026-12-16
- [x] `node scripts/seed-dashboards.mjs` dry run, then `--apply` (Harmon 4 dashboards / 7 assignments, conops-demo 4 / 5); a re-plan finds nothing — 2026-12-16
- [x] `node scripts/verify-dashboards.mjs` — 34 checks pass — 2026-12-16
- [x] Tim: ran `sql/2026-12-16_dashboard_indexes.sql` (6 indexes); overview re-measured at 1.0–4.4 s, no timeouts — 2026-12-16
- [x] Department resolution verified live: zz-manager set to Service → the Service dashboard (resolvedBy department), set back to blank → Executive overview — 2026-12-16
- [ ] Update the catalog's source workbooks with the Equipment / approval-method / labor-material descriptions edited into the JSON on 12-08 / 12-11, so a plain `generate-report-catalog` stops reverting them
- [x] Sales dashboard → Ralph Romano; Executive overview → Julie King, explicitly (user overrides in `scripts/seed-dashboards.mjs`, applied) — 2026-12-16
- [x] Drill links: `drill: { definition }` on every metric widget but the placeholders — 2026-12-16
- [x] Portal test coverage: zz-manager → Service, zz-exec → Sales as seeded user overrides (Harmon); `verify-dashboards.mjs` reworked around them — 52 checks pass — 2026-12-17
- [x] D-094 am. 1: Executives → Executive overview before their department; Beth Butts → Service override; the fuller Residential dashboard (5 new widgets with drills) — verify 73 checks pass — 2026-12-21
- [ ] Tim: check the Executive rule on your own Dashboard (Executive, Residential Solar → should be the Executive overview)
- [ ] Executive overview timing: 8–23 s right after the 2026-12-21 deploy (Service line / call / invoice reads; gross margin timed out twice), 0.6–1.7 s minutes later — watch; if it recurs, look at the Service reads' plans or the result cache
- [ ] Admin routes for dashboards / widgets / assignments + `reports.admin` (R2 follow-up)
- [ ] harmon-crm: the Dashboard page on `GET /dashboards/me` (period picker, tiles with comparison + coverage, trend, bar, table, list, "not available" reasons) and the marketing-spend grid; then the feature-inventory row
- [ ] Residential: GP a month after install (needs Acumatica actuals); labor vs budget switches on when calls are linked to solar projects

## 2026-12-17 — Paige: partner work orders silent; estimate follow-ups + send message (D-074 am. 6, D-072 am. 23)

- [x] `lib/service-intake-alerts.js`: partner work orders (Bill To type not Customer) never ring "New Service intakes" or "New Service customers"; "Came in by" = Internal never rings the intake bell — 2026-12-17
- [x] `POST /service/estimates/{id}/send` `message` (≤ 500) + `followUp` 1 / 2 (`FOLLOW_UP_NOT_SENT`, `FOLLOW_UP_ORDER`); both dates on the estimate read and the Estimates list projection — 2026-12-17
- [x] Field workbook relabel + report catalog + glossary regenerated (labels "First / Second Follow-Up Sent At") — 2026-12-17
- [x] Deploy (see PROGRESS 2026-12-17) — 2026-12-17
- [ ] **Tim:** run `sql/2026-12-15_intake_bells_ellen_yvonne.sql` in the Supabase SQL editor (after the deploy)
- [ ] harmon-crm: "Internal" in the popup's "Came in by" list; the Estimates board's First / Second Follow-Up columns; the Send box's message + follow-up tick; the follow-up dates on the estimate page (needs list in PROGRESS 2026-12-17)
- [ ] conops-demo: the same portal changes after harmon-crm
- [ ] **Open — hand an estimate to Sales.** The Second Follow-Up column is the hand-off queue for now. Paige to say who receives a hand-off (Harmon's sales reps or Nonstop's drip) before a "Hand to Sales" button is built
- [ ] Tell Harmon: partner and Internal work orders never ring the intake bells; follow-ups are recorded from the Send box

## 2026-12-15 — Paige King: card link to the payer + switchable intake bell (D-072 am. 22, D-074 am. 5)

- [x] Textable-number check in `lib/twilio.js`, used by send-to (estimate / invoice / photo report), sms-send and the card link — 2026-12-15
- [x] `GET /service/jobs/{id}/card` `sendDefaults` + `phoneOptions`; `POST …/card-link` `toPhone`, `RECIPIENT_INVALID` / `NO_PHONE` — 2026-12-15
- [x] `service_new_intake` + `service_new_customer` (opt-in audience), website call-me / booking moved, `GET /notify/config` `defaults` — 2026-12-15
- [x] Deploy `sundial-service-estimate`, `sundial-service-public`, `sundial-service-board`, `sundial-sms`, `sundial-sf-update`, `sundial-notify`, `sundial-comment-notify` — 2026-12-15
- [ ] harmon-crm: the card's Text-link box (dropdown from `phoneOptions` + "Enter another number", editable number prefilled from `sendDefaults.phone`, sent as `toPhone`; the email box editable the same way; show `RECIPIENT_INVALID` / `NO_PHONE` messages)
- [ ] harmon-crm: Settings → Notifications "New Service intakes" + "New Service customers" in `lib/notify-api.ts`, starting from `/notify/config` `defaults`; bell icon / label for kinds `intake` and `customer_unassigned`; `docs/portal-feature-inventory.md` rows
- [ ] conops-demo: the same portal changes after harmon-crm
- [ ] Tell Harmon: an intake rings only when an intake answer is filled in; Yvonne / Ellen / Paige switch the two bells on themselves

## 2026-12-14 — Service leads by Lead Source (Ralph Romano)

- [x] A blank `customer.lead_source` group reads "Not recorded" (screen, CSV, email); a blank group's CSV detail rows carry its label — 2026-12-14
- [x] Glossary: a job's lead source is the customer's original one; regenerated — 2026-12-14
- [x] Deploy `sundial-reports` — 2026-12-14
- [ ] Tim: create "Service leads by Lead Source" and "Service jobs by Lead Source" on the Reports page, shared, monthly on the 1st 07:00 to Ralph + Tim
- [ ] Read-only check of both saved reports (definition, sharing, `next_run_at`, recipients)
- [ ] Later, if Harmon wants it: a lead source per service REQUEST (a new field) — today a job reports its customer's original source

## 2026-12-11 — Equipment is a labor + material bundle again (D-072 am. 21)

- [x] `lib/service-kinds.js` `BUNDLE_KINDS` / `bundleParts` (labor capped at the line total); `totals.js` and `hcp-import.js` `lineTotals` split Equipment; `lineTotals[]` `laborPart` / `materialPart`; HCP `lineFields` snapshots an Equipment item's prices — 2026-12-11
- [x] Docs, glossary regenerated, catalog / generator / XML / SQL-comment text — 2026-12-11
- [x] Deploy `sundial-service-estimate`, `sundial-service-public`, `sundial-reports` — 2026-12-11
- [ ] harmon-crm: Equipment shows Labor AND Material price in `PriceBookItemModal` (+ Estimated hours as for Labor); `itemPrefillFromLine` carries both halves for Equipment; the estimate line grid shows `laborPart` / `materialPart` from `totals.lineTotals`; update `PriceBookItemModal.kinds.test.tsx` and `kinds-approvals.test.ts`

## 2026-12-08 — Harmon: Customer/Partner approvals + Product → Equipment (D-072 am. 19, D-074 am. 4)

- [x] Salesforce Setup (Tim): Kind Product → Equipment on Service Line + Price Book Item; `Online Booking` on Approval Method — 2026-12-08
- [x] Office approve refuses Online / Online Booking; club bookings write `Online Booking`; estimates list projection carries `approval_method` / `approved_at` — 2026-12-08
- [x] `customer_approval` office category; public accept + decline moved from money — 2026-12-08
- [x] Equipment = material (`lib/service-kinds.js`), Product split removed, warranty RETAIL exception covers Equipment — 2026-12-08
- [x] Deploy `sundial-service-estimate`, `sundial-service-public`, `sundial-sf-query` — 2026-12-08
- [ ] **Tim:** run `sql/2026-12-08_equipment_kind_cache.sql` in the Supabase SQL editor
- [ ] harmon-crm: "Customer approvals & declines" in `lib/notify-api.ts`; Estimates list Approval method column + Customer/Partner filter; Kind selects → Equipment; office Mark approved without Online
- [x] Redeploy `sundial-reports` so the assistant reads the new glossary lines (approval method, Equipment, Equipment Rental, NONTAXABLE) — 2026-12-08
- [x] Phase 2: Equipment Rental kind (default NONTAXABLE), `NONTAXABLE` in `TAX_CATEGORIES`, both Salesforce picklists (Setup first), exclude_listed honoured — 2026-12-08 (D-072 am. 20)
- [ ] harmon-crm: Equipment Rental in the Kind selects; NONTAXABLE label in `components/service/tax.ts` + `TaxCategory` union + `types.ts`; `tax.ts` default Equipment → RETAIL, Equipment Rental → NONTAXABLE

## 2026-11-19 — Harmon: card on any Bill To + job notes on the estimate (D-072 am. 18)

- [x] The card belongs to the payer (`payerCustomerIdOf`): card page / link / charge / customer-page checkout on the payer record; by-name-only payer → `PAYER_RECORD_REQUIRED` — 2026-11-19 (PROGRESS). **Tim:** `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-service-public`.
- [x] Job notes on the estimate: package `salesforce/estimate-job-notes-2026-11-19/`, Create Job carries them, the estimate page's Estimate Notes / Job Notes cards — 2026-11-19. **Tim:** deploy the package (check-only first, 4/4), assign `Sundial_Estimate_Job_Notes` to the integration user, then push harmon-crm.
- [ ] Later, if wanted: cache columns + report catalog entries for the three estimate notes fields (not needed for the pages — the estimate detail is a live full read).

## 2026-11-11 — Reporting: summary reports, `showDetails` (D-093, `feature/reports-summary`) — DONE, verified, merged

- [x] `lib/report-def.js`: `showDetails` (only with `groupBy` — `DETAILS_NEED_GROUP`); the user's own columns; sort on shown columns only (an aggregate / the group field → `BAD_SORT`); a gated group field → a plain detail report; the wire `group` + `details`
- [x] `sql/sundial_report_run.sql`: rows ordered by the group value first; `groups` (the page's, with first / shown and count / aggregates over all rows), `groupCount`, `totalRows` — one call
- [x] `lib/report-groups.js` (labels, sections); `lambdas/sundial-reports/index.js` (the response; `500 REPORT_ENGINE_OUTDATED` on an old function)
- [x] CSV: group first, one column per aggregate, a subtotal after each group, a grand total last (`lib/report-csv.js` `createSummaryCsv`, `csv.js`)
- [x] Saved / scheduled: the flag stored unchanged (`stripDefinition` drops it with a stripped group); the email draws the first 100 detail rows under their groups with subtotals + grand total (`schedule.js`, `deliver.js`, `lib/report-email.js`)
- [x] The assistant: `showDetails` in `propose_report`, the prompt rules, `docs/reporting-glossary.md` (+ regenerated `lib/report-glossary.js`)
- [x] `scripts/verify-report-run.mjs` section S (summary run + summary CSV, live, as zz-admin)
- [x] Docs: D-093, `docs/reporting-module.md` §6.3 / §6.4 / §6.7 / §7.1, `docs/api-endpoints.md`, CLAUDE.md item 11
- [x] Tests: full suite 2,181 — 2,179 pass; the 2 failures are `scripts/demo-seed` tests that fail the same way on clean `master` (they compare against the local, git-ignored `migration/demo/plan.json`)

**Tim — before the deploy:**
- [x] **SQL: `sql/sundial_report_run.sql`** (re-run, done 2026-11-11, Supabase SQL editor, the whole file pasted and Run). The check at the bottom must show **false** in all eight columns. Run it BEFORE `sundial-reports` is redeployed.

**Claude, after "SQL is in":**
- [ ] `.\deploy.ps1 sundial-reports`; `node scripts/generate-report-glossary.mjs` (no change expected — regenerated in the branch); `node scripts/verify-report-run.mjs` → merge `feature/reports-summary` into `master` (`--no-ff`), push

**Later:**
- [ ] **Order the groups by their totals** in a summary report (`sort` on an aggregate with `showDetails` — refused in v1 with `BAD_SORT`)
- [x] The portal's summary view (harmon-crm `feature/summary-reports`, merged to `main` `8cad9fa` 2026-11-11); feature-inventory row R11
- [ ] demo-seed tests (2) fail on a clean master because they compare against the local migration/demo/plan.json — fix or make them skip when the file is absent. Still failing 2026-12-16 (D-094 run, and on untouched `master`): `scripts/demo-seed/growth.test.js` "(a) at the old setting the plan is what was applied: migration/demo/plan.json, record for record" and "(c) --apply --customers 150 on a tenant seeded with 100: every existing key is skipped, exactly the new records are created".

## 2026-11-10 — Reporting R4: the report assistant (D-092, `feature/reports-r4`)

- [x] `POST /reports/assist` (build / refine / explain) — `lambdas/sundial-reports/assist.js`, `lib/report-assist.js`; action `reports.ai` (every tenant level)
- [x] The tool schema generated from the definition rules per type and caller (`lib/report-assist-schema.js`, `$defs` field lists); the prompt (`lib/report-assist-prompt.js`: rules + glossary + the type's catalog, cached 1 h; router for no type); `lib/anthropic.js` (`sundial/anthropic` `api_key` / `apiKey`, `REPORT_ASSIST_MODEL` default `claude-sonnet-5-5`)
- [x] Budget + log: `sql/2026-11-10_report_assist.sql` (claim / release, limits in `private.app_config`, 90-day log; the tick cleans up)
- [x] Relative periods `today`, `this_week`, `last_week`, `last_quarter`, `this_year`, `last_year` (`RELATIVE_TOKENS`)
- [x] `docs/reporting-glossary.md` (draft) + `scripts/generate-report-glossary.mjs` → `lib/report-glossary.js` (pinned by test)
- [x] "Active" solar stages: `lib/stage-rules.js` `SOLAR_TERMINAL_STAGES` (explicit; Inspection Completed and Go Back Items Complete are active), re-exported by `sundial-sf-query`, `sundial_solar_pipeline` `p_terminal_stages`. Live: **0** Harmon projects change category, **3** conops-demo
- [x] `scripts/wire-reports-routes.ps1` (+ `/reports/assist`), `scripts/verify-report-assist.mjs`
- [x] Tests: full suite 2,139 (+ the budget checks), all pass — 80 new
- [x] Docs: D-092, `docs/reporting-module.md` §6.3 / §6.5 / §7.2 / §8, `docs/api-endpoints.md`, CLAUDE.md (tech stack, Dashboard rule, item 11), `docs/multi-client-deployment.md` (shared secret)

**Tim — before the deploy:**
- [x] **Secrets Manager `sundial/anthropic`** = `{ "api_key": "sk-ant-…" }` (us-west-1). Never pasted into chat or a file.
- [x] **SQL, in this order** (Supabase SQL editor, each file pasted whole and Run):
  - [x] **1. `sql/2026-11-10_report_assist.sql`** (new). The check at the bottom must show **false**, **false** (`anon_can_claim`, `authenticated_can_read_log`).
  - [x] **2. `sql/sundial_solar_pipeline.sql`** (re-run: `p_terminal_stages`; drops the 5-argument version). The check at the bottom must show **false**, **false**. Run it BEFORE `sundial-sf-query` is redeployed.
- [ ] Optional: different limits — `private.app_config` `report_assist_tenant_month_limit` (default 500) / `report_assist_user_day_limit` (default 40). See the SQL file's header.

**Claude, after "SQL is in":**
- [x] `npm i`; `.\deploy.ps1 sundial-reports`; `.\scripts\wire-reports-routes.ps1 -Yes` (`/reports/assist` + CORS) (2026-11-10)
- [x] `.\deploy.ps1 sundial-sf-query` (the Dashboard on the explicit list) and `.\deploy.ps1 sundial-auth-proxy` (`/auth/me` advertises `reports.ai`) (2026-11-10)
- [x] `node scripts/verify-report-assist.mjs` — **all checks passed** (2026-11-10; tokens and latency in PROGRESS) → merged `feature/reports-r4` into `master` (`--no-ff`), pushed
- [ ] Log WHY the API refuses the strict schema (it did for every type; the non-strict fallback carried every turn, all 15 proposals valid on the first attempt) and decide whether a smaller strict schema is worth it
- [ ] harmon-crm: the "Describe the report you want" box on the Reports page (build / refine / explain, the question shown as a chat turn, the 429 message with the editor still usable, `reports.ai` from `/auth/me`); then a feature-inventory row (sundial-core dependency: `POST /reports/assist`, SQL `2026-11-10_report_assist.sql`, secret `sundial/anthropic`; new-client step: none, shared). Update the two comments in `src/lib/api.ts` / `DashboardPage.tsx` that still name `TERMINAL_STAGE_TERMS`
- [ ] Tim: review `docs/reporting-glossary.md` (sold, active, open job, unpaid, revenue, the stage families); edits need the generator + a redeploy
- [ ] Later engine item: **a second group level** ("calls per tech per week") — not in R4

## 2026-11-10 — Reporting R3: scheduled delivery of saved reports (D-091, `feature/reports-r3`)

- [x] Engine: `groupBy` `{ field, dateTrunc }` (day / week from Monday / month / quarter / year, Arizona periods) — `lib/report-def.js` + `sql/sundial_report_run.sql`, PGlite tests
- [x] Storage: `sql/2026-11-10_report_schedules.sql` — schedule + run columns on `sundial_reports`, `delivery` on exports, `sundial_report_downloads` (hashed links); PGlite test
- [x] Routes: `GET /reports/recipients`, `GET/PUT/DELETE /reports/{id}/schedule`, `POST /reports/{id}/send-now`, `GET /public/reports/download/{token}`; `GET /reports` carries the schedule summary; new action `reports.schedule.external` (Admin / Executive)
- [x] The tick (`{ task: "tick" }`, claim-before-run, ≤ 5 a tick, one background worker per delivery), the email (`lib/report-email.js`; attach < 8 MB, else a 7-day hashed link per recipient; grouped table in the body), 3 failures → off + one owner email
- [x] `lib/identity.js` `resolveIdentityForProfile` (shared `identityForAuthUser`; `resolveIdentity` unchanged — `lib/identity.test.js` pins byte-identical output)
- [x] `scripts/wire-reports-routes.ps1` (R3 routes + the public route), new `scripts/wire-reports-schedule.ps1` (email env merged, `ses:SendEmail`, rule `sundial-reports-tick`), new `scripts/verify-report-schedule.mjs`
- [x] Tests: full suite 2,059 + 214 budget checks, all pass (46 new)
- [x] Docs: D-091, `docs/reporting-module.md` §6.3 + §7.1, `docs/api-endpoints.md`, CLAUDE.md item 11

**Tim — SQL, in this order** (Supabase SQL editor, each file pasted whole and Run):
- [x] **1. `sql/2026-11-10_report_schedules.sql`** (new). The check at the bottom must show `report_columns_7` = **7**, `export_delivery_1` = **1**, and **false** in both `…_false` columns.
- [x] **2. `sql/sundial_report_run.sql`** (re-run: the `trunc` group). The check at the bottom must show **false** in all **eight** columns.
- [x] Both run by Tim 2026-11-10.

**Claude, after "SQL is in":**
- [x] `.\deploy.ps1 sundial-reports` (2026-11-10)
- [x] `.\scripts\wire-reports-routes.ps1 -Yes` (2026-11-10)
- [x] `.\scripts\wire-reports-schedule.ps1` — rule `sundial-reports-tick` `cron(0/15 * * * ? *)` **ENABLED** (2026-11-10)
- [x] `node scripts/verify-report-schedule.mjs` — **38 checks, all passed** (2026-11-10) → merged `feature/reports-r3` into `master` (`--no-ff`), pushed
- [ ] harmon-crm: a Schedule panel on the report editor (picker from `GET /reports/recipients`, outside addresses only when `canAddExternal`), "Send to me" / "Send now", the schedule column on the Reports list, the period choice on a date group; then a feature-inventory row (R8: scheduled delivery — sundial-core dependency: the routes above, rule `sundial-reports-tick`, SQL `2026-11-10_report_schedules.sql`; new-client step: none, shared)
- [x] R2 dashboards — built 2026-12-16 (D-094), see the 2026-12-16 section

## 2026-11-09 — Reports: record links + distinct values for filters (D-089 amendment 1)

- [x] Catalog: `nameField: true` from the describe (solar → `project_name`, `NAME_FIELD_FALLBACK`); the SQL seed gains `long_text` (regenerated; `--check` clean before the change, 1,353 rows)
- [x] `lib/report-types.js`: `RECORD_PATHS` / `LINK_VIA`, `recordLinkOf`; `GET /reports/types` returns `recordPath` / `linkVia` per alias
- [x] Engine: `wire.records` (ungrouped), `sundial_report_run` returns `records` parallel to `rows`; `POST /reports/run` + `GET /reports/{id}/run` pass them through
- [x] CSV: "<alias> link" columns on ungrouped exports, origin from `lib/tenant-settings.js` `portalUrlFor` (no new tenant config: Harmon = `PORTAL_BASE_URL` default, conops-demo = its `sundial/brand` `portalUrl`)
- [x] `sql/sundial_report_values.sql` + `GET /reports/values`; catalog `valuesLookup: true` (`valuesLookupAllowed`, one rule)
- [x] Tests: PGlite (records + values), Lambda, report-csv (titles + a URL), report-types, catalog-build
- [x] Docs: api-endpoints, reporting-module §6, D-089 am. 1, CLAUDE.md item 11, feature inventory R5, multi-client `sundial/brand` row
- [x] Commit + push `master`; `.\deploy.ps1 sundial-reports`; `.\scripts\wire-reports-routes.ps1 -Yes` (Claude)

**Tim — SQL, in this order** (Supabase SQL editor, each file pasted whole and Run):
- [x] **1. `sql/2026-11-03_report_catalog.sql`** (regenerated: `long_text` column + `nameField` is JSON-only). The check at the bottom must say `catalog_rows` = **1,353**.
- [x] **2. `sql/sundial_report_run.sql`** (returns `records`). The check at the bottom must show **false** in all **eight** columns.
- [x] **3. `sql/sundial_report_values.sql`** (new; needs step 1's `long_text`). The check at the bottom must show **false** in both columns (`anon_can_values`, `authenticated_can_values`).
- [x] All three run by Tim 2026-11-09, checks passed. **Verified live:** `node scripts/verify-report-run.mjs` — 132 checks, all passed (extended with section I: page map, records vs rows, catalog flags, values vs a grouped count, q, refusals, 403s; the CSV header now expects the link column and the first row's customer link is checked).
- [ ] harmon-crm: link cells from `records` + `/reports/types` `recordPath` / `linkVia`; a value picker on `valuesLookup` fields (`GET /reports/values`); then a feature-inventory row for each

## 2026-12-03 — sf-query alarm #4: search speed (`feature/search-trigram-indexes`)

- [x] `sql/2026-12-03_search_speed.sql`: pg_trgm + one trigram index per search column of the five global-search caches, analyze, pg_stat_statements reset, check query; PGlite test with a drift guard against `SEARCH_FIELDS` — PROGRESS 2026-12-03. No Lambda code changed, nothing deployed
- [ ] **Tim:** paste `sql/2026-12-03_search_speed.sql` into the Supabase SQL Editor after Harmon's working hours (check: five rows, `ok` true)
- [ ] After the paste: EXPLAIN ANALYZE "smith main" and a single two-letter search; compare `sundial_cache_sync_runs` durations for the five tables before / after (read-only)
- [ ] **harmon-crm prompt (next):** debounce the search boxes and cancel stale requests. Note for it: a single two-letter word ("jo") cannot use a trigram index and still reads the whole table (about 3 s on 12-03), and with `SEARCH_MIN_CHARS = 2` it is the FIRST request of every typing burst — weigh a 3-character minimum, or at least a debounce long enough that "jo" is rarely sent
- [ ] Deferred: a statement-timeout cap for abandoned searches (a PostgREST pre-request hook keyed on a header). Come back with the "does an abandoned search keep running?" test only if search deadline lines continue after the indexes AND the portal debounce
- [ ] Follow-up: **the Customers list loads every customer** — two pages of 5,000 rows, 4.6 s and 5.9 s on 12-03 14:29 UTC. The next-largest load on a CPU-starved database
- [ ] Follow-up: **the cache sync rewrites rows ~800 times each** — `sundial_customer_cache` has 31.8 M updates (29.6 M HOT) for 39.7 k rows since 2026-06-17. Find whether the 5-minute sync (parent-modstamp OR) upserts unchanged rows
- [ ] Follow-up: **compute size** — `max_connections` 60 / `shared_buffers` 224 MB read as Supabase Micro; a plain index pass over 39.7 k rows took 749 ms on 12-03. Check Settings → Compute; Small is the next lever if load grows

## 2026-11-30 — sf-query alarm #3 (`sundial-sf-query-upstream-timeouts`)

- [x] Cold-start schema read → `public.sundial_cache_columns()` (OpenAPI only while the function is missing); a list / search timeout is the 503 with the deadline line, never 200 with no rows; later-chunk error → 500; offset past the end → empty page with the real total; global search logs its timed-out legs — PROGRESS 2026-11-30
- [ ] **Tim:** paste `sql/2026-11-30_cache_columns.sql` into the Supabase SQL editor (check row: false, false, true)
- [x] `lambdas/sundial-sf-query/global-search.test.js`: 4 of 5 failed in `npm test` because its Supabase stub had no `rpc` — fixed 2026-11-30 (`5b4bb01`)
- [ ] Find what still sends the five per-object searches: harmon-crm `main` uses `GET /sf/search`, so an old open tab or another portal build

## 2026-11-09 — sf-query alarm (`sundial-sf-query-errors`)

- [x] Upstream time budgets (token 15 s, query `SF_FETCH_TIMEOUT_MS` / 60 s, secret 10 s) + per-request `req: start` / `req: slow` lines + `sfBody` in the error logs — 2026-11-09 (PROGRESS). **Tim:** set `SF_FETCH_TIMEOUT_MS=25000` on `sundial-sf-query`, `.\deploy.ps1 sundial-sf-query`.
- [x] One cross-object search endpoint (`GET /sf/search?q=`) in `sundial-sf-query` + `GlobalSearch.tsx` on it — one request per keystroke instead of five (the 16:03 UTC burst was 40 cold starts at once) — 2026-11-09 (PROGRESS). **Tim:** `.\deploy.ps1 sundial-sf-query`, `.\scripts\wire-global-search-route.ps1`, push harmon-crm.
- [x] After the next alarm (fired 2026-11-25, PROGRESS): a shared upstream stalled ~3.5 min (sf-query + both cache-sync runs recovered at the same instant); the Supabase calls and the describe had no budget, so nothing said which. Now every Supabase call and describe has a budget, sf-query has a 26 s deadline answering `503 UPSTREAM_TIMEOUT` with one `"req":"deadline"` line naming the phase and the calls in flight, and the 400s were the single filter quoting a boolean (`Is_Template__c = 'true'`) — typed now, and an empty templates list no longer reaches Salesforce. Deployed 2026-11-25.
- [x] **Tim:** on `sundial-sf-query` set `SF_FETCH_TIMEOUT_MS=15000` and `SUPABASE_FETCH_TIMEOUT_MS=10000` (PROGRESS 2026-11-25).
- [x] **Tim:** the metric filter `{ $.req = "deadline" }` → `Sundial/SfQueryUpstreamTimeouts` and the alarm `sundial-sf-query-upstream-timeouts` (Sum ≥ 5 in 5 min, same SNS topic) — exact settings in PROGRESS 2026-11-25. Until then a Supabase / Salesforce stall is a handled 503 the `Errors` alarm cannot see.

## 2026-11-05 — The photo report (D-072 amendment 17, `feature/photo-report`)

- [x] `sql/2026-11-05_job_photo_reports.sql` (+ PGlite test): `sundial_job_photo_reports` (one per job, `sent_report`) + `sundial_job_photo_report_renders`; service role only
- [x] `lib/photo-report-document.js` (normalise, picker index, model, HTML) + `lib/photo-report-pdf.js` (every photo or nothing; no split photo, no stranded heading) + 12 tests
- [x] `lib/job-photos.js`: the photo grouping moved out of the board Lambda (re-exported; behaviour unchanged)
- [x] `lambdas/sundial-service-estimate/photo-report.js`: 8 routes + the self-invoked render worker; 7 route tests
- [x] `sundial-service-public`: `GET /public/photo-reports/{token}` (the report as sent); 1 test
- [x] Wire scripts: the routes, timeout 300 s, no async retries, the self-invoke policy
- [x] Docs: api-endpoints, D-072 am. 17, CLAUDE.md, service-workflows, feature inventory S63 + H5
- [x] Run `sql/2026-11-05_job_photo_reports.sql` in Supabase (Tim)
- [x] `.\deploy.ps1 sundial-service-estimate` · `.\deploy.ps1 sundial-service-public` · `.\deploy.ps1 sundial-service-board` (the moved grouping only)
- [x] `.\scripts\wire-service-estimate-routes.ps1 -Yes` · `.\scripts\wire-service-public-routes.ps1 -Yes`
- [x] Smoke test on ZZ jobs: `node scripts/verify-photo-report.mjs` + the background render on SVC-00001 (PROGRESS)
- [ ] Live proof of `sendDefaults.source = billTo`: needs a ZZ job with a payer record (`Bill_To_Customer__c` → a ZZ company customer) — none exists yet
- [ ] harmon-crm: the editor (cover, sections, big-tile picker with checkboxes, list / grid), Download (poll a 202), Send box, `/photo-report/:token`; fill in inventory S63 / H5's portal columns
- [ ] After Harmon's grace period: retire the old job report (report.js, `Report_Sections__c` routes, `/report/:token`)
- [x] The OLD report's file metadata: report.js fixed (key names, tenant, await, profile uuid) + `scripts/backfill-job-report-files.mjs --apply`: 51 rows (PROGRESS)
- [x] `.\deploy.ps1 sundial-service-board` — picks up `registerFileMetadata` no longer writing the uploader id (deployed 2026-11-05 with the photo-orientation fix)
- [ ] Tim's call: `sundial_file_metadata.uploaded_by_user_id` / `deleted_by_user_id` reference `portal_users` (0 rows, must stay empty — A4). Repoint them at `profiles` (then callers pass `ctx.profileId`), or drop the constraint; until then no file row records WHO by id, only by name
- [ ] Backfill the other rows the uuid bug dropped: the tech app's photo uploads, invoice PDFs (`{invoice}.pdf`, `…-before-edit-…`), estimate PDFs (`estimate-v{n}.pdf`) — same shape as the job report script

## 2026-11-05 — Portrait photos upright (EXIF orientation)

- [x] `lib/image-resize.js` reads the EXIF orientation and turns the pixels before the shrink; no EXIF in the output; small turned JPEGs are no longer passed through untouched
- [x] Tests: image-resize (+5), photo-thumbs (+1), the photo-report PDF's upright image (+1). Suite 1,977 / 1,977
- [x] `.\deploy.ps1 sundial-service-estimate` · `.\deploy.ps1 sundial-service-board`
- [x] `node scripts/fix-photo-orientation.mjs --job a1c7y00000SDkUmAAL --apply` (ZZ job: 9 re-made)
- [x] Dry run over everything: 16,344 turned photos, 16,505 cache objects to re-make
- [~] `--apply` over everything — stopped for low memory after 673 of 16,505 re-made (94 / 1,527 jobs). Finish: `node scripts/fix-photo-orientation.mjs --apply --shard 1/2` + `--shard 2/2` in two PowerShell windows (resumable)
- [ ] Photos with no cached copy yet need nothing: their thumbnail / report copy will be made upright when it is made

## 2026-11-05 — Two new Solar fields: Extended Install Reason, PTO Approved Date

- [x] Confirmed live (read-only describe as the integration user): both exist, createable + updateable; Solar at 478 custom fields
- [x] Fields-by-Section sheet: Extended Install Reason after Days to Glass on Roof (Visible When `Days_to_Glass_on_Roof__c > 69`), PTO Approved Date before Commission of System; both `hidden` for Sales Rep / Sales Dealer, pinned in `apply-dealer-visibility.mjs` OVERRIDES (dry run: 0 cell changes)
- [x] Field manifest regenerated: byte-identical (a hidden field never enters it)
- [x] `sql/2026-11-05_solar_new_fields.sql` (generated) + `docs/reporting-cache-coverage.md`
- [x] `sundial-cache-sync`: the cache's column list now refreshes every 5 minutes, like the describe
- [x] Tests: `lib/field-manifest/internal-only-fields.test.js` — rep, dealer, the sheet, Admin, Executive, Manager (6); the catalog seed test ignores CRLF; `npm test` 1,945/1,945
- [x] harmon-crm `ff12945` (merged `46279ce`): Solar page config regenerated, Visible When operators, 21 tests, 731/731

**Tim — in this order** (PowerShell, sundial-core repo root, on `master`):
- [x] **1. SQL:** (run 2026-11-05, both columns confirmed live) paste `sql/2026-11-05_solar_new_fields.sql` whole into the Supabase SQL editor and Run. It adds two empty columns; safe to re-run.
- [~] **2. Catalog** — Claude done 2026-11-05 (1,353 rows, SQL file marked applied); **Tim: run the catalog SQL.** Was: Claude regenerates the report catalog (expect `catalog_rows` **1,353**), lists the SQL file as applied in `lib/report-columns.js`, commits, and hands you `sql/2026-11-03_report_catalog.sql`. Run that file in the SQL editor.
- [ ] **3. Deploy three Lambdas** (after step 2, so each starts up seeing the new columns):
  - [ ] `.\deploy.ps1 sundial-cache-sync` — the column-list refresh (code change)
  - [ ] `.\deploy.ps1 sundial-sf-query` — no code change; the redeploy restarts it, and its stale-row refresh holds the Solar cache's column list until it restarts
  - [ ] `.\deploy.ps1 sundial-reports` — the regenerated catalog
  - Not needed: `sundial-sf-update` (holds no column list), `sundial-dealer` (reads the Customer view only), `sundial-auth-proxy` (the manifest did not change).
- [ ] **4. Full Solar cache sync:** Lambda console → `sundial-cache-sync` → Test with `{ "object": "solar", "mode": "full" }`; the `cache_sync_runs` row for solar says ok.
- [ ] **5. Portal:** nothing to paste. harmon-crm `main` is merged and pushed, so Vercel deploys it on its own; check the deployment is Ready, then open a Solar project as an office user: Installation → Extended Install Reason only if Days to Glass is over 69; Post Install/PTO → PTO Approved Date above Commission of System.

## 2026-11-04 — Solar field cleanup: 24 fields off Sundial_Solar__c (D-090)

- [x] Audit (`scripts/audit-solar-fields.mjs`, `docs/audits/solar-fields-2026-11.*`) + the value backup
- [x] The 24 out of the Fields-by-Section sheet (21 rows) and the Dealer sheet (5 rows) — `scripts/remove-sheet-fields.mjs`; `apply-dealer-visibility.mjs`; field manifest regenerated
- [x] `sundial-cache-sync` describe cache: 5-minute TTL (it had none — would have kept selecting the deleted fields)
- [x] harmon-crm `feature/solar-field-cleanup`, merged to `main`: solar / dealer page configs regenerated, `NSA__c` out of the copy map, test fixtures; tsc + build + 710 tests green
- [x] `salesforce/solar-field-cleanup-2026-11/` (destructive package + zip), `sql/2026-11-04_drop_solar_columns.sql`
- [x] Docs: D-090, CLAUDE.md, `docs/salesforce-schema.md`
- [x] D-090 amendment 1: `Sales_Rep_Email__c` kept (Tim, too many Salesforce problems removing it) — off `fields.json`, `destructiveChanges.xml` and the zip; 24 fields now

**Tim — in this order** (PowerShell, sundial-core repo root, on `master`):
- [ ] **1. Deploy the backend Lambdas** (the regenerated field manifest, plus the cache-sync TTL):
  - [ ] `.\deploy.ps1 sundial-sf-query`
  - [ ] `.\deploy.ps1 sundial-sf-update`
  - [ ] `.\deploy.ps1 sundial-dealer`
  - [ ] `.\deploy.ps1 sundial-auth-proxy`
  - [ ] `.\deploy.ps1 sundial-reports`
  - [ ] `.\deploy.ps1 sundial-cache-sync`
- [ ] **2. Portal:** harmon-crm `main` is merged and pushed, so Vercel deploys it on its own. Check that the deployment is Ready, then open a Solar project: Permitting should show only Permits 1 and 2.
- [ ] **3. Setup → Object Manager → Sundial Solar → each of the 24 fields → "Where is this used?"** (`salesforce/solar-field-cleanup-2026-11/fields.json`). Remove any Flow, formula or validation-rule use. Also look at reports and list views: the deploy will not stop for those. If `Sundial_Sales_Rep_ID__c`'s related list is on a Sundial User layout, take it off.
- [ ] **4. Check Only:** Workbench → Deploy `salesforce/solar-field-cleanup-2026-11/solar-field-cleanup-2026-11.zip`, ticking **Check Only** + **Single Package**, with **Purge On Delete unticked**. It must succeed with 24 components.
- [ ] **5. Delete:** the same zip, with Check Only unticked. Then straight away give cache-sync a fresh container, so it re-reads the field list at once instead of within 5 minutes:
  `aws lambda update-function-configuration --function-name sundial-cache-sync --description "D-090 solar field cleanup 2026-11-04"`
- [ ] **6. SQL:** paste `sql/2026-11-04_drop_solar_columns.sql` whole into the Supabase SQL editor and Run. The check at the bottom must return 0 rows.
- [~] **7. The report catalog** (files regenerated and pushed by Claude 2026-11-04; Tim: run the SQL + deploy): `node scripts/generate-report-catalog.mjs` and `node scripts/generate-report-columns.mjs`, commit, then run `sql/2026-11-03_report_catalog.sql` (`catalog_rows` should be **1,351**, 21 fewer) and `.\deploy.ps1 sundial-reports`.
- [ ] **8. Full Solar cache sync:** Lambda console → `sundial-cache-sync` → Test with `{ "object": "solar", "mode": "full" }`. Then check the `cache_sync_runs` row for solar says ok.
- [ ] **9. Make room and create the two new fields:** Setup → Sundial Solar → Fields & Relationships → **Deleted Fields** → **Erase** the 24. Deleted fields count against the 500 until they are erased or 15 days pass, and erasing cannot be undone (the backup CSV holds the 38 values). Then create the two new fields by hand.

## 2026-11-04 — Reporting R1b: dealer cache, ten report types, CSV export, saved reports (D-089, `feature/reports-r1b`) — DONE, verified 2026-11-04, merged to master

- [x] `sql/sundial_dealer_cache.sql` (reports-only, 23 columns): **run by Tim 2026-11-04** ("dealer table is in")
- [x] `dealer` in `sundial-cache-sync` (`OBJECT_ALLOWLIST`, `CREATED_DATE_SOURCE`) + test, the cold 30-minute rule in `scripts/wire-cache-sync-schedule.ps1`, `OBJECTS` in `scripts/lib/report-sources.mjs`. Coverage doc regenerated (`--check` clean); catalog regenerated from the live table (`lib/report-catalog/dealer.json`, seed 1,372 rows). Not in sf-query's allowlist, by design.
- [x] Engine: `lookup` / `latest` / `rollup` joins, `offset`, `totals`, CSV mode (`lib/report-def.js`, `sql/sundial_report_run.sql` + helpers `sundial_report_join_where` / `sundial_report_ref`)
- [x] The ten report types (`lib/report-types.js`) + tests; the PGlite test runs every type with its default columns on seeded rows and exercises every join
- [x] CSV export, asynchronous (`lambdas/sundial-reports/csv.js`, `lib/report-csv.js`): 5,000-row page measured at 0.4–0.8 s, offset 34,000 at 2.1 s in Postgres → async (Tim's decision 9)
- [x] Saved reports (`sql/sundial_reports.sql`, `lambdas/sundial-reports/saved.js`, `lib/saved-reports.js`); actions `reports.write` / `reports.share` + `lib/access.test.js`
- [x] `scripts/wire-reports-routes.ps1` (new routes + Lambda 1,024 MB / 300 s + no async retries + IAM `sundial-reports-export`), **`scripts/add-reports-lifecycle.ps1`** (merge, never replace), `scripts/verify-report-run.mjs` extended
- [x] Docs: D-089, `docs/reporting-module.md` §6, `docs/api-endpoints.md`, `docs/access-model.md` §3.6, `docs/caching-architecture.md`, CLAUDE.md item 11

**Tim — in this order** (all done; `verify-report-run.mjs` passed 2026-11-04) (PowerShell, from the repo root, on `feature/reports-r1b`):
- [x] **1. SQL (Supabase SQL editor), three files**, each pasted whole and Run:
  - [x] **1a.** `sql/2026-11-03_report_catalog.sql` (regenerated: the dealer rows). The last line must say `catalog_rows` = **1,372**.
  - [x] **1b.** `sql/sundial_report_run.sql` (the R1b engine). The check at the bottom must show **false** in all **eight** columns.
  - [x] **1c.** `sql/sundial_reports.sql` (saved reports + export jobs). The check must show **two rows**, `sundial_report_exports` and `sundial_reports`, each with `rls` **true** and both privilege columns **false**.
- [x] **2. Deploys**, after the SQL (the new Lambda sends join kinds the old function would refuse):
  - [x] `.\deploy.ps1 sundial-reports`
  - [x] `.\deploy.ps1 sundial-cache-sync` (knows `dealer`)
  - [x] `.\deploy.ps1 sundial-auth-proxy` (`/auth/me` lists `reports.write` / `reports.share`)
- [x] **3. Wire scripts:**
  - [x] `.\scripts\wire-reports-routes.ps1`. It adds the routes, sets the Lambda to 1,024 MB / 300 s with no async retries, and adds the inline policy `sundial-reports-export` (self-invoke + `sfsolproj/REPORTS/*`). Answer **y** to deploy the API to prod.
  - [x] `.\scripts\wire-cache-sync-schedule.ps1`. It puts `dealer` on the cold 30-minute rule. **Answer N to the one-time full resync of customer / solar / roofing**: that was for first-time setup, and only dealer is new.
- [x] **4. Dealer resync event:** Lambda console → `sundial-cache-sync` → Test with `{ "object": "dealer", "mode": "full" }`. Then, in the SQL editor, `select client_sf_id, count(*) from public.sundial_dealer_cache group by 1;` should show **62** for Harmon (`a1W7y000007AszBEAS`) and **3** for the demo tenant.
- [x] **5. Lifecycle script:** `.\scripts\add-reports-lifecycle.ps1`. It prints the rules BEFORE: today one, `archive-old-files` (SUNDIAL/ → Glacier at 365 days). Answer **y**. The AFTER list read back from S3 must show **both** `archive-old-files` and `sundial-reports-csv-expire-7d` (prefix `REPORTS/`, 7 days). Re-running it is safe; it then changes nothing.
- [x] **6. Verify:** `node scripts/verify-report-run.mjs` (must end "All checks passed."). It uses the ZZ test users, writes only its own "ZZ VERIFY" saved reports and exports, and deletes them (and their CSV files) at the end.
- [x] **Decided (Tim, 2026-11-04): Managers can share.** `reports.share` is every tenant level; only the owner edits or deletes; `reports.admin` (R2, Admin / Executive) will see and manage every report in the tenant.
- [ ] **R2:** `reports.admin`: Admin / Executive see, edit, delete and share / unshare every report in the tenant.

## 2026-11-03 — Reporting R1a: the engine, solar type (D-088, `feature/reports-engine`) — DONE, run 2026-11-04

- [x] `lib/access.js`: action `reports.read` = tenant scope (Executive / Admin / Manager); no `ACTION_LEVELS` row (tenant scope already is that set) + test
- [x] Catalog: `scripts/generate-report-catalog.mjs` + `lib/report-catalog-build.js` → `lib/report-catalog/*.json` (14 objects) + `sql/2026-11-03_report_catalog.sql`; `--check` shows no change on a re-run. Shared inputs moved to `scripts/lib/report-sources.mjs` (R0's generator imports them; its `--check` is clean)
- [x] `lib/report-types.js` (the shape all nine types use; `solar` = solar ⟕ customer ⟕ rep), `lib/report-def.js` (validate + normalize, Arizona relative dates, gates stripped) + tests
- [x] `sql/sundial_report_run.sql` + PGlite test against the real function and the real catalog seed
- [x] `lambdas/sundial-reports` (`POST /reports/run`, `GET /reports/types`, `GET /reports/catalog`) + test; `scripts/wire-reports-routes.ps1`; `scripts/verify-report-run.mjs`
- [x] Docs: D-088, `docs/reporting-module.md` §6, CLAUDE.md item 11, `docs/api-endpoints.md`
- [x] **TIM (a): Supabase SQL editor** — open `sql/2026-11-03_report_catalog.sql`, paste the whole file, Run. The last line must say `catalog_rows` = **1,354**. Safe to run again: it replaces the whole catalog.
- [x] **TIM (b): Supabase SQL editor** — open `sql/sundial_report_run.sql`, paste, Run. The check at the bottom must show **false** in all four columns.
- [x] **TIM (c): create the Lambda** (PowerShell, from the repo root). This copies `sundial-sf-query`'s live role, runtime, architecture and environment (read 2026-11-03) and starts from a placeholder that the deploy in (d) replaces:
  ```powershell
  New-Item -ItemType Directory -Force .build\reports-placeholder | Out-Null
  Set-Content -Path .build\reports-placeholder\index.mjs -Value 'export const handler = async () => ({ statusCode: 503, body: "deploying" });' -Encoding ascii
  Compress-Archive -Path .build\reports-placeholder\index.mjs -DestinationPath .build\reports-placeholder.zip -Force
  aws lambda create-function --function-name sundial-reports --region us-west-1 --runtime nodejs22.x --handler index.handler --role arn:aws:iam::891377232720:role/sundial-lambda-execution-role --architectures arm64 --timeout 30 --memory-size 512 --environment "Variables={ACCESS_MODEL_MODE=enforce}" --zip-file fileb://.build/reports-placeholder.zip
  aws lambda wait function-active --function-name sundial-reports --region us-west-1
  Remove-Item .build\reports-placeholder, .build\reports-placeholder.zip -Recurse -Force
  ```
- [x] **TIM (d): deploy** — `.\deploy.ps1 sundial-reports`
- [x] **TIM (e): wire the routes** — `.\scripts\wire-reports-routes.ps1` (answer `y` to deploy the API to prod)
- [x] **TIM (f): deploy** — `.\deploy.ps1 sundial-auth-proxy` (so `/auth/me` lists `reports.read` in `access.actions`)
- [x] **TIM (g): verify** — `node scripts/verify-report-run.mjs` (must end "All checks passed."). It uses the ZZ test users and is read-only.
- [ ] **From now on:** after any new cache column (an R0 follow-on SQL file), run `node scripts/generate-report-catalog.mjs`, re-run `sql/2026-11-03_report_catalog.sql` and `.\deploy.ps1 sundial-reports`, in that order. Until then the column is not reportable, and a mismatch shows as `500 REPORT_CATALOG_MISMATCH`.
- [ ] **TIM: Project Manager on Solar.** The integration user's describe says `Sundial_Solar__c.Project_Manager__c` is a **multipicklist**, but `docs/salesforce-schema.md` says it is a lookup. The cache's `project_manager_sf_id` / `project_manager_name` columns are empty on all 4,595 rows. If a PM *lookup* field is meant to exist, check it in Setup (does it exist? FLS for the integration user?) and tell Claude: the `pm` join is then one entry in `lib/report-types.js` after a catalog re-run.

### Reporting R1b: built, see the 2026-11-04 section above

## 2026-11-02 — The invoice date (Harmon)

- [x] `Invoice_Date__c`: set at issue (`invoiceDate`, today by default, due counted from it), changed by `PATCH /service/invoices/{id}` (PDF re-rendered, activity row), printed on the document, the report's range + order. `scripts/backfill-invoice-date.mjs`.
- [ ] **Tim:** `.\deploy.ps1 sundial-service-estimate`; `.\scripts\wire-service-estimate-routes.ps1` (PATCH); `node scripts/backfill-invoice-date.mjs --tenant harmon` (dry run) then `--apply`; harmon-crm `main`.
- [x] `invoice_date` as a serviceinvoice cache column so the Invoices tab lists / sorts by it — the row added to the *Service Invoice Fields* sheet (Tim), `sql/2026-11-02_report_columns_followon.sql` (the one column), `invoice_date` in the serviceinvoice `LIST_PROJECTION` (+ `list-projection.test.js`).
- [x] **Tim:** Supabase SQL editor — run `sql/2026-11-02_report_columns_followon.sql`; `.deploy.ps1 sundial-sf-query`; Lambda console → sundial-cache-sync → Test `{ "object": "serviceinvoice", "mode": "full" }`. (The file is already in `APPLIED_SQL_FILES`, so the generator never rewrites it.) **Done 2026-11-05:** the column was already in; the deployed sf-query (11-05) postdates 3a49fac; full resync 2,337 rows → `invoice_date` on 2,070 (was 15). The 267 blank are 257 Void + 10 live invoices with no `Invoice_Date__c` in Salesforce.
- [x] harmon-crm: the Invoices tab shows / sorts by `invoice_date` (falling back to `issued_at` for an undated row). (`ServiceInvoicesPage.tsx` `invoiceDateOf`)

## 2026-10-30 — Invoice report for the GL (Harmon — Heather)

- [x] `GET /service/invoices/report`: the job's tax zone + the subtotal by tax category per invoice and in the totals; any range ≤ 92 days (portal presets + From / To). +1 test scope (79).
- [ ] **Tim:** `.\deploy.ps1 sundial-service-estimate`; merge / push harmon-crm `main`.

## 2026-10-30 — Reporting R0: the reporting-grade cache (D-087, `feature/report-cache`) — DONE, run 2026-11-02

- [x] `scripts/generate-report-columns.mjs` + `lib/report-columns.js` (type map, refusals) → `sql/2026-10-30_report_columns.sql` (962 columns, 14 tables) + `docs/reporting-cache-coverage.md`; `--check` shows no change on a re-run
- [x] `sundial-cache-sync` streams page by page (`lib/salesforce.js` `sfQueryPages`), full and incremental; the watermark moves only after every page wrote cleanly; tests (suite 1,826 / 1,826)
- [x] `sundial-sf-query` stale-row refresh sizes its `Id IN (…)` chunk from the 16,384-byte URI budget (`lib/soql-budget.js`), not a fixed 200 — after the SQL, 200 solar Ids would not fit; tests `lib/soql-budget.test.js`
- [x] Docs: D-087 (DECISIONS.md), CLAUDE.md item 11 (here and harmon-crm), `docs/caching-architecture.md` "Reporting-grade cache (R0)"
- [x] **TIM: grant Read FLS** — nothing to grant: the coverage report found every workbook field readable by the integration user (its "TIM: grant Read FLS" list is empty). If you add workbook rows first, re-run `node scripts/generate-report-columns.mjs` and grant what it lists
- [x] **TIM: measure BEFORE (Supabase SQL editor)** — run each twice and write down the second run's "Execution Time":
  `explain analyze select public.sundial_customer_pipeline('a1W7y000007AszBEAS', '{"eq":{}}'::jsonb, null);`
- [x] **TIM: measure BEFORE** —
  `explain analyze select public.sundial_solar_pipeline('a1W7y000007AszBEAS', '{"eq":{}}'::jsonb, null, array['complete','cancel','pto','closed','archive'], array['Billing Complete - Pending Closeout']);`
- [x] **TIM: deploy** — `.deploy.ps1 sundial-sf-query` (the URI-budget refetch; must be live BEFORE the SQL runs)
- [x] **TIM: Supabase SQL editor** — open `sql/2026-10-30_report_columns.sql`, paste the whole file, Run (adds empty columns only; safe to run twice) — ran 2026-11-02 (963 columns)
- [x] **TIM: raise the Lambda** — `aws lambda update-function-configuration --function-name sundial-cache-sync --memory-size 1024 --timeout 900 --region us-west-1` (or Console → sundial-cache-sync → Configuration → General configuration → Memory 1024 MB, Timeout 15 min 0 sec) — done, 1,024 MB / 15 min
- [x] **TIM: deploy** — `.\deploy.ps1 sundial-cache-sync`
- [x] **TIM: Supabase SQL editor** — `delete from private.app_config where key = 'stage_notify_url';` (first copy the current value: `select value from private.app_config where key = 'stage_notify_url';`)
- [x] **TIM: full resync** (Lambda console → sundial-cache-sync → Test), one event each, waiting for each to finish: `{ "object": "customer", "mode": "full" }` — the first run failed `cache_upsert_failed` (statement timeout, 8 s inherited from `authenticator`); fixed live with `sql/2026-11-02_service_role_timeouts.sql`, then re-run clean
- [x] **TIM: Supabase SQL editor** — re-run `sql/sundial_dealer_customer_view.sql` (the dealer list reads that view)
- [x] **TIM: full resync** — `{ "object": "solar", "mode": "full" }`
- [x] **TIM: terminal** — `node scripts/check-cache-formula-coverage.mjs` (must end "Every cached formula column is covered")
- [x] **TIM: full resync** — `{ "object": "roofing", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "job", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "estimate", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "servicecall", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "serviceinvoice", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "servicepayment", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "serviceline", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "pricebookitem", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "po", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "user", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "membership", "mode": "full" }`
- [x] **TIM: full resync** — `{ "object": "serviceplan", "mode": "full" }`
- [x] **TIM: reconcile** (Test events, in the same order) — `{ "object": "customer", "mode": "reconcile" }`, then the same with `solar`, `roofing`, `job`, `estimate`, `servicecall`, `serviceinvoice`, `servicepayment`, `serviceline`, `pricebookitem`, `po`, `user`, `membership`, `serviceplan`. A refusal ("too many ghosts") is the safety rail: stop and ask, never add `force` blind
- [x] **TIM: Supabase SQL editor** — put the stage hook back: `insert into private.app_config (key, value) values ('stage_notify_url', '<the value you copied>') on conflict (key) do update set value = excluded.value, updated_at = now();`
- [x] **TIM: measure AFTER** — the customer `explain analyze` above, twice, second run's Execution Time
- [x] **TIM: measure AFTER** — the solar `explain analyze` above, twice, second run's Execution Time
- [x] **PROGRESS line:** record both timings, before → after (e.g. "customer pipeline 41 → 44 ms, solar 18 → 19 ms"). Over ~50 ms worse on either: stop and decide the sibling `sundial_<object>_report` table (`docs/reporting-module.md` §4.4) — **customer 85 → 85 ms; solar 22 → 179 ms minutes after the full resync, 32 ms after `vacuum (analyze)`** (the 179 was dead tuples from the rewrite, not width). **Decision: no sibling table; the wide tables stand.**
- [x] Merge `feature/report-cache` → `master` and push, in the same pass as the deploy
- [x] **2026-11-02 — all done:** SQL run, `sundial-sf-query` then `sundial-cache-sync` deployed, all 14 full resyncs + reconciles, stage hook restored, schedule re-enabled. Runbook fixes from the run (service_role timeouts; pause the 5-min rule; vacuum after a rewrite): `docs/caching-architecture.md` "Running a full resync"
- [x] **Generator re-run 2026-11-02:** no table gained a column (nothing missing; no follow-on SQL written), no refusal or URI number changed (solar still 14,278 / 16,384). The script now writes the SQL only to a NEW file named with `--sql` and never rewrites `sql/2026-10-30_report_columns.sql`
- [ ] Later (not R0): R1 — the engine (`docs/reporting-module.md` §6)
- [ ] Later: split the solar sync SELECT (`sundial-cache-sync`) into two queries before roughly 75 more solar fields are cached — its URI is 13,725 of 16,384 bytes since the D-090 cleanup (was 14,278) (`docs/reporting-cache-coverage.md`)
- [ ] Later: `sundial-cache-sync` page upserts retry a statement timeout up to 3 times with backoff before failing the run, and a full run is resumable from the last written page (2026-11-02: one timed-out page threw away a ~7-minute customer run)

## 2026-10-30 — Harmon's first dealer-module feedback (folded stage + hidden fields)

- [x] `lib/dealer-journey.js` `FOLDED` (Permitting Received → Permit Submitted); `sundial-dealer` rewrites `Stage__c` / picklist for dealer / own scope; `sundial-notify/stage.js` sends nothing into a folded stage; tests (suite 1,806 / 1,806)
- [x] `OVERRIDES`: permit / utility-approval dates (Solar) + NS adder markup / material cost / labor hours (both objects) hidden for both roles; workbooks applied, manifests regenerated, workbooks copied to harmon-crm `docs/`
- [x] Docs: access-model §13 (§13.6 new), api-endpoints
- [ ] **TIM: redeploy** (the manifests and `lib/dealer-journey.js` are bundled in): `.\deploy.ps1 sundial-sf-query`, `.\deploy.ps1 sundial-sf-update`, `.\deploy.ps1 sundial-dealer`, `.\deploy.ps1 sundial-notify`. No route or SQL changes
- [ ] harmon-crm: regenerate the dealer config from the new workbooks / manifests, and update `config/dealer-stages.ts` to match `lib/dealer-journey.js`: drop the "Permitting Received" step (27 steps) and add the `FOLDED` table. Its pinning test will fail until then
- [ ] **Decide:** should the office portal's solar reads (`sundial-sf-query` `GET /sf/solar`, `?full=true`) also fold `Stage__c` for a sales login whose shell is `office`? Today only `sundial-dealer` hides the raw value (access-model §13.6)
- [ ] Confirm with Harmon: the `permit-submitted` filter includes Permitting Received deals (so the filter count matches the cards)

## 2026-10-28 — Per-user shell for sales logins (`Portal_Experience__c` → `access.shell`, D-064 am. 2)

- [x] `lib/identity.js` (guarded read), `lib/access.js` `shellFor` / `accessBlock` `shell`, `sundial-user-admin` GET / POST / PATCH `portalExperience`; tests (suite 1,795 / 1,795); docs
- [ ] **TIM: field access** — give the Sundial integration user Read + Edit on `Sundial_User__c.Portal_Experience__c` (until then: everyone lands in the office portal and new sales users are created without the value)
- [ ] **TIM: deploy** — `.\deploy.ps1 sundial-auth-proxy` and `.\deploy.ps1 sundial-user-admin` (no route changes). Other Lambdas pick up `lib/identity.js` on their next deploy; only `/auth/me` is read for `shell`
- [ ] harmon-crm: `ShellRouter` lands a sales login on `/dealer` when `user.access.shell === "dealer"`, else the office portal (replaces the 2026-10-27 hotfix); Manage Users shows the Dealer App / Office Portal picker for Sales Rep / Sales Dealer only; add the feature-inventory row
- [ ] Decide which existing sales users move to `Dealer App` (per user in Manage Users — no bulk script unless asked)

## 2026-10-27 — Office deposits before the invoice (D-072 amendment 16)

- [x] `POST /service/jobs/{id}/payments` (check / ACH / remittance / other deposit on the job), `depositsTotal` on `GET /service/jobs/{id}/invoice`, `Deposit_Paid_At__c` stamped when covered; tests for owed / issue adoption / void (suite 1,780 / 1,780)
- [ ] **TIM: deploy** — `.\deploy.ps1 sundial-service-estimate`, then `.\scripts\wire-service-estimate-routes.ps1` (adds `/service/jobs/{id}/payments`)
- [ ] harmon-crm: "Record deposit" on the job page when there is no live invoice (routes to the invoice's payment form when there is); add the portal feature-inventory row with it
- [ ] Acumatica push (when built): job-level Deposit → AR Prepayment, applied by the invoice push (`docs/integrations/acumatica.md`)

## 2026-10-27 — Dealer module step 8 of 9: verification + docs; where steps 0–7 stand (step 9 is Harmon's review)

Checked live on 2026-10-27 (AWS, Supabase, the deployed API), not from the older sections below. Their "NOT DEPLOYED" headers are history.

**Verification**
- [x] `scripts/verify-dealer-module.mjs` (new): **23 / 24** on ZZ users. Lists, the solar twin, another dealer's 404, comment privacy, the rep's dealer-context post, the stage push (one row each for zz-rep-a2 + zz-mgr-a, none for zz-rep-a1, none extra after a re-sync) and the tech app's 403 all pass. Fixtures re-seeded after (`seed-access-test-fixtures.mjs --apply`)
- [x] `scripts/verify-access-matrix.mjs`: Technician is scope `tech` (200 on `/sf/user` + `/sf/users`), and the dealer check prints why a row is excluded. **0 mismatches** for every user
- [x] `scripts/verify-field-manifest-live.mjs`: 44 / 44 (deployed manifests = the workbooks)
- [x] **`/auth/me` carries no `manifestVersion`** (check E) — fixed 2026-10-27: `sundial-auth-proxy` returns `user.access.manifestVersion` = `MANIFEST_VERSION` (`me.test.js`). Suite 1,777 / 1,777
- [ ] **TIM: deploy it** — `.\deploy.ps1 sundial-auth-proxy`, then `node scripts/verify-dealer-module.mjs --skip-stage` (check E should pass: 18 / 18 without the stage section)
- [x] Found while verifying: a portal save only flags the cache row stale, so a dealer's stage push follows the next read of that record (seconds) or the 5-minute sync. Documented (access-model §13.4, push-notifications, api-endpoints). `docs/api-endpoints.md`'s `PATCH /sf/{object}/{id}` example corrected to `{ "fields": … }`
- [ ] Note: the designated record is tagged `Customer_Type__c = Service` (Service testing), so zz-rep-a1's dealer LIST is empty by the Service-only rule. Correct, and now explained by both scripts. Leave it unless Service testing moves to another record

**Deployed and live (steps 0–7)**
- [x] Step 0 — manifests from Harmon's sheet + `OVERRIDES`: in `sundial-sf-query` / `sundial-sf-update` / `sundial-dealer` (10-26), live check 44 / 44
- [x] Step 1 — `sql/sundial_access_p11_comment_privacy.sql` **Parts A and B** (1,238 existing solar comments + 49 system lines private); `sundial-comment-notify` (10-27), `sundial-sf-update`
- [x] Step 3 — `sundial-dealer` Lambda (10-26, 1,024 MB), `/dealer/customers[/{id}]` routes, `sql/sundial_dealer_customer_view.sql` (with `lastmodifieddate`), `dealer.read` on `/auth/me` (`sundial-auth-proxy` 10-23), floor chips (`listFilterValues`)
- [x] 10-26 list follow-up — `sales_rep_name` + `updatedAt` on list rows, `sql/2026-10-26_customer_last_modified.sql`, the view re-run
- [x] Step 6 — `sql/sundial_stage_notify.sql` (3 triggers), `private.app_config` `stage_notify_url` / `stage_notify_secret`, Secrets Manager `sundial/stage-notify`, `POST /webhooks/stage-change`, `sundial-notify` + `sundial-comment-notify` (10-27)
- [x] `GET /sf/users` `staff` flag (live: 30 of 33 rows staff for a rep)
- [x] Portal steps 2, 4, 5, 7 — on harmon-crm `main` (`c5e6544`, pushed)

**Still pending**
- [ ] **TIM: full resync** of `customer` then `solar` (`sundial-cache-sync` → Test `{ "object": "customer", "mode": "full" }`, then solar). 39,386 of 39,485 customer rows have no `lastmodifieddate`, so most dealer rows show "Created", not "Updated". **Delete `private.app_config` `stage_notify_url` first and put it back after**: a full resync re-inserts solars, and every one would push as a new project
- [ ] **TIM: real phones** — the harmon-crm step 4 / 5 / 7 go-live checks (iPhone Add to Home Screen + push, Android install, offline open) as `zz-rep-a1` / `zz-mgr-a`. One dealer device is already subscribed (`zz-rep-a2`, 20:03 today); this session's stage tests pushed to it
- [ ] **TIM: confirm `Company_Name__c` = edit for both sales roles** (step 0 section below)
- [ ] Harmon: send dealers `harmon-crm/docs/dealer-portal-install.md` (export to PDF) once the phone checks pass
- [ ] Dealer feed: a dealer cannot delete their own note yet (harmon-crm TASKS)
- [ ] The seed script's closing "TODO(Phase 1): Sundial_Dealer__c does not exist" line is stale text (the ZZ users keep their dealers); tidy when next touched

**Open Harmon questions (step 9, Harmon's review)**
- [ ] **The journey list** — the 9 customer + 19 solar steps and the off-path mapping in `lib/dealer-journey.js` (Hold / Cancelled / Closed Lost … as flags, the four "Sold …" values folded into Sold - Pending Review, "Follow Up" etc. anchored at Appointment Set). Does it read the way Harmon talks about a deal?
- [ ] **`Dealer_Fee__c`** — Harmon's sheet lists it twice: Y under Contract & Financing, blank for the rep under Budget Inputs. The stricter answer won, so **reps do not see Dealer Fee** and dealers do. Is that right?
- [ ] **The Commissions rows** — Ralph's sheet left the commission fields off. Tim's `OVERRIDES` show `Commission_Total__c`, `Commission_Total_PPW__c` and `Commission_Redline_PPW__c` to Sales Dealers (read) and hide them from Sales Reps, on Customer and Solar. Confirm, or name the fields Harmon wants each role to see
- [ ] **The Welcome Call form parameters** — the dealer app opens `https://welcomecall.sundialcrm.com/page` pre-filled with `customer_name`, `phone_number`, `customer_email`, `property_address`, `city`, `state`, `zip_code`. Does the form fill all seven, and should anything else be passed (system size, contract amount, financing partner, the dealer / rep name)?

## 2026-10-26 — Stage-change push to dealers and reps (dealer module step 6 of 9, D-074 am. 3) — DEPLOYED, verified live 2026-10-27 (step 8 section above)

- [x] `sql/sundial_stage_notify.sql` (triggers, `lastmodifieddate` on both caches, `dealer` push app), `sundial-notify` `POST /webhooks/stage-change` (`stage.js`), `lib/notify.js` (`stage`, `DEALER_CATEGORIES`, `dealercustomer`, push `app`), comment-notify `app: 'dealer'`, wire script, tests, docs. Suite 1,772 / 1,772
- [ ] **TIM: Secrets Manager `sundial/stage-notify`** = `{ "secret": "<long random>" }`
- [ ] **TIM: redeploy** `.\deploy.ps1 sundial-notify` and `.\deploy.ps1 sundial-comment-notify`
- [ ] **TIM: `.\scripts\wire-notify-routes.ps1`** (adds `/webhooks/stage-change`, deploys the API)
- [ ] **TIM: Supabase SQL editor** — `sql/sundial_stage_notify.sql`, then the two `private.app_config` rows (`stage_notify_url`, `stage_notify_secret` = the same secret) — in that order, after the route is live (the trigger swallows post failures)
- [ ] Optional: full resync `{ "object": "solar", "mode": "full" }` to fill `lastmodifieddate`
- [ ] Test on the designated test record (`net._http_response` → 200); a ZZ dealer / rep fixture signed in on a phone should get the push
- [ ] Remember: delete the `stage_notify_url` row before any bulk stage fix or solar-cache rebuild

## 2026-10-26 — Dealer list: rep name + last updated — DEPLOYED except the full customer resync (step 8 section above)

- [x] `Sales_Rep_Name__c` row in the Customer workbook, OVERRIDES read for Sales Dealer + Sales Rep, manifests regenerated (`sales_rep_name` in both roles' listColumns), workbook copied to harmon-crm `docs/`
- [x] `sundial-dealer` list rows return `updatedAt` (Salesforce LastModifiedDate); `sql/2026-10-26_customer_last_modified.sql`; tests; `docs/api-endpoints.md`. Suite 1,752 / 1,752
- [ ] **TIM: run `sql/2026-10-26_customer_last_modified.sql`**, then **re-run `sql/sundial_dealer_customer_view.sql`** (Supabase SQL editor, in that order)
- [ ] **TIM: one full customer resync** — Lambda `sundial-cache-sync` → Test with `{ "object": "customer", "mode": "full" }` (fills `lastmodifieddate` on existing rows)
- [ ] **TIM: redeploy** `.\deploy.ps1 sundial-sf-query`, `.\deploy.ps1 sundial-sf-update`, `.\deploy.ps1 sundial-dealer` (the manifest is bundled into each)
- [ ] harmon-crm: show `sales_rep_name` and `updatedAt` on the `/dealer` list rows

## 2026-10-23 — The `/dealer` shell's backend, `sundial-dealer` (dealer module step 3 of 9) — DEPLOYED, verified live 2026-10-27

- [x] `lambdas/sundial-dealer` (list + detail), `lib/dealer-journey.js`, `sql/sundial_dealer_customer_view.sql`, `dealer.read`, shared code moved to `lib/` (cache-read, sf-describe, full-read, caller-filters), wire script, matrix checks, docs. Suite 1,747 / 1,747
- [ ] **TIM: run `sql/sundial_dealer_customer_view.sql`** in the Supabase SQL editor (until then the list answers 503 `DEALER_VIEW_MISSING`). Re-run it whenever a column is added to `sundial_customer_cache`, or the dealer list will not carry it
- [ ] **TIM: create the `sundial-dealer` Lambda** in the console with the same role and environment as `sundial-sf-query` (Node 22.x, handler `index.handler`, `sundial-lambda-execution-role`, 30 s; copy sf-query's env vars), then `.\deploy.ps1 sundial-dealer`
- [ ] **TIM: `.\scripts\wire-dealer-routes.ps1`** (creates `/dealer/customers` + `/{id}`, GET + OPTIONS, and deploys the stage)
- [ ] **TIM: redeploy `sundial-sf-query`** (`.\deploy.ps1 sundial-sf-query`) — same behaviour, now built from the shared `lib/` code; and **`sundial-auth-proxy`** (`.\deploy.ps1 sundial-auth-proxy`) so `/auth/me` advertises `dealer.read`
- [ ] Then `node scripts/verify-access-matrix.mjs` — every `dealer:` line `ok`
- [ ] **harmon-crm (step 4+):** the `/dealer` shell itself

## 2026-10-23 — Per-comment privacy (D-086, dealer module step 1 of 9) — DEPLOYED (Parts A + B), verified live 2026-10-27

- [x] `sql/sundial_access_p11_comment_privacy.sql`; `sundial-comment-notify` private skip + dealer links; `lib/intake-comment.js` private system lines; both verify scripts; docs. Suite 1,701 / 1,701
- [ ] **TIM / HARMON: decide on existing solar comments** before Part A — leave them public (reps read the staff comments on their own solar projects) or run the file's optional Part B (all existing solar comments + system lines private). Run V5 after Part A to see the count either way
- [ ] **TIM: Supabase SQL editor** — `sql/sundial_access_p11_comment_privacy.sql` Part A (after `sql/2026-10-22_job_report_dates.sql`), then V1–V7 and V11; V8–V10 as yourself (`set role`)
- [ ] **TIM: redeploy** `.\deploy.ps1 sundial-comment-notify`, `.\deploy.ps1 sundial-sf-update`, `.\deploy.ps1 sundial-service-estimate` (the last two bundle `lib/intake-comment.js`). Order does not matter: the Lambdas retry without `is_private` until the SQL runs
- [ ] **TIM: live proof** — `node scripts/verify-comment-scope.mjs` then `node scripts/verify-comment-rls.mjs` (ZZ users only; three ZZ mention emails per green run)
- [ ] **harmon-crm (later dealer-module steps):** Private toggle + badge on Customer / Solar threads (`set_comment_private`), send `is_private` on insert, the picker's `mentionable_users(…, p_is_private)`, UPDATE events in the thread subscription (an unknown id on UPDATE = insert), the dealer portal's merged Customer + Solar feed with `context = 'dealer'`

## 2026-10-23 — Sales Rep / Dealer labels and order in the two field-design workbooks — DONE, DEPLOYED (the live manifest check passes 44 / 44, 2026-10-27)

- [x] Customer "Lead & Source": `Sales_Rep__c` → "Sales Rep (Required)" (label only, nothing enforced), moved above `Sales_Company__c`; new `Dealer_Display_Name__c` "Dealer (based on Sales Rep)", Formula (Text), read / read; `Dealer_Name__c` → "Legacy Dealer Name (Do Not Use)", bottom of the section. The Integration & System `Sales_Rep__c` row untouched
- [x] Solar "Sale/Contract Details": `Sales_Rep__c` → "Sales Rep"; `Dealer_Display_Name__c` after it, read / read; `Sales_Representative__c` / `Sales_Company_Harmon_Solar_or_Third__c` / `Third_Party_Sales_Representative__c` → "Legacy …", moved to the bottom in that order, role cells unchanged
- [x] `apply-dealer-visibility.mjs` dry run: **0 cell changes** on both objects. Manifests regenerated (only `Dealer_Display_Name__c` added, read for both roles on both objects). Workbooks copied to harmon-crm `docs/` (drift warnings gone). Suite 1,688 / 1,688
- [ ] **TIM: deploy** `.\deploy.ps1 sundial-sf-query`, `.\deploy.ps1 sundial-sf-update`, `.\deploy.ps1 sundial-auth-proxy`, then `node scripts/verify-field-manifest-live.mjs`
- [ ] **harmon-crm:** regenerate its client layouts from the copied workbooks (`npm run generate:configs`) so the new labels / order / field reach the pages — the server manifest alone only governs what is sent

## 2026-10-23 — Commission-PO amount updates do not stick (27 projects) — FIX BUILT (`feature/dealer-terms`), NOT DEPLOYED; hold gate CLOSED

Full write-up: `docs/integrations/acumatica-commission-po-runbook.md` → "2026-10-23 — Why amount updates do not stick". Probe: `scripts/probe-commission-po-update.mjs`.

- [x] Read-only investigation of SOL-10125 / SOL-10061 / SOL-10130: every failed update is on an **Open, Hold = false** PO; the only update ever proven (Step 7) was On Hold. Best-supported cause: **(a) Open POs silently ignore API detail edits unless put On Hold first** — not yet proven
- [x] Found: **Harmon is fixing these POs by hand** 40 s – 2 min after each failed push (no Sundial process running then; values = our error's "expected", or commission − the real frozen M1)
- [x] ~~Acumatica answering IIS 406 to every request since ~07:30 UTC 2026-10-23~~ — cleared on its own the same morning; plain reads work
- [x] `--all-failed` over all 27 (2026-10-23): every M1 but two is Closed + received + billed; every Open PO has nothing received and nothing On Hold; **every Open PO already holds the ruled amount** (Harmon fixed them by hand) except SOL-10134 M2 016998, one cent over (4,663.75 vs 4,663.74 — Harmon's call)
- [x] **A. Logging:** every update PUT + Acumatica's echo (`commission-po UPDATE` / `UPDATE-ECHO`, ids and amounts only; PUT asks `$expand=Details`)
- [x] **B. Probe written:** `scripts/probe-po-hold-update.mjs` (sandbox only; refuses the live pointer). `lib/acumatica.js` reads `SUNDIAL_ACUMATICA_SECRET_NAME` (scripts only, D-058 am. 1). **Release-from-hold has no action name** — Default/25.200.001 has no PurchaseOrder hold/release action; `Hold` is a field, set by PUT
- [!] **TIM: create a sandbox secret** `sundial/acumatica/sandbox` (us-west-1; keys `base_url`, `client_id` ending `@<sandbox tenant>`, `client_secret`, `username`, `password`) — none exists (`connected-app` is LIVE, `sundial/acumatica/api` is placeholders). Then run runbook **Step 10** and paste the output back
- [x] **TIM ruled 2026-10-23: M2 = commission − M1's LIVE amount when M1 is frozen; never overwrite a PO amount that differs from what Sundial last wrote** — D-057 amendments 1 + 2, both built
- [x] **C. Hold → amount → release** in `updateCommissionPo`, behind `HOLD_UPDATE_GATE = { enabled: false }`; a failure leaves the PO On Hold and names the `step`; release into Pending Approval = `approvalReentered`
- [ ] **TIM: open `HOLD_UPDATE_GATE`** only after Step 10 prints "Hypothesis (a) CONFIRMED and the hold path works" (and update its pinning test). Until then Open POs get the single, now-logged PUT
- [x] **D1. Manual-edit guard (always on):** live ≠ stored → `reconciled` (= ruled; status back to M1 Raised / Both Raised, error cleared) or `manually_set` (≠ ruled; adopted, never overwritten, marker in the error text read back next run)
- [x] **D2. Frozen M1:** frozen = off Open / On Hold OR received / Completed / Cancelled on the line (`QtyOnReceipts`, `ReceivedAmount`); M2 = commission − M1 live; ≤ 0 → `skip_m2_covered_by_m1`
- [x] **E. Reconcile path:** budget-push `{ reconcilePos: true, recordId, dryRun }` (dry run unless `dryRun: false`) + `scripts/reconcile-commission-pos.mjs` (dry run default, `--apply` canary-first, `--local` before deploy). Dry run 2026-10-23 over 33 Failed: 15 → Both Raised, 12 → amounts adopted but still Failed for `dealer_missing`, SOL-10134 Manually Set, 6 never had POs (`needs_push`). Zero Acumatica writes
- [x] Tests: commission-PO 109, budget-push 100 (gate closed/open, every hold step, manual edit, reconcile, frozen M1, receipts, reconcile mode)
- [ ] **TIM: deploy** `.\deploy.ps1 sundial-acumatica-budget-push` (bundles the engine — the same deploy the 2026-10-22 section lists, so one deploy carries both), then `node scripts/reconcile-commission-pos.mjs` (dry run) and `--apply`
- [ ] **TIM: the 12 `dealer_missing` projects** (SOL-10050 / 10051 / 10062 / 10063 / 10070 / 10071 / 10124 / 10130 / 10132 / 10133 / 10134 / 10136): post-cutover with no `Dealer__c`. Their PO amounts reconcile; set the dealer (on the rep, or the record) before their next budget push or it refuses
- [ ] **`Manually Set` on `Commission_PO_Status__c`** — queued in the one **Next Salesforce package** entry (2026-10-22 section below), with the engine switch to flip after it deploys. Until then a Manually Set record shows `Frozen` and says so in the error
- [ ] **Tell Harmon** their hand corrections are seen and will be respected by the fix — and ask who is making them

## 2026-10-22 — The backend reads the dealer (D-085 amendment 1, `feature/dealer-terms`) — BUILT, NOT DEPLOYED

- [x] `lib/dealer-terms.js` (`resolveDealerTerms`, 10 tests): dealer → its terms; else pre-2026-09-04 → the picklist; else `DEALER_MISSING`
- [x] `sundial-budget`: deal type through the rule; `DEALER_MISSING` 422 names the record and says to set the Sales Rep; `SALES_COMPANY_MISSING` legacy-only
- [x] `sundial-acumatica-commission-po`: vendor = the dealer's; `vendor_missing` / `dealer_missing` / `vendor_internal`; `vendor_not_in_acumatica` (GET Vendor before every create, `lib/acumatica-vendor-check.js`); CSV map only for the legacy source; `PO_NUMBER_FIELDS` unchanged
- [x] `lib/acumatica-attributes.js`: SALESPERSO = the dealer's Name (free text in Acumatica — D24 step 8 — so no value list to match); omitted for a post-cutover deal with no dealer
- [x] `sundial-acumatica-budget-push`: the worker SELECTs the dealer-terms fields; both stages get the same row
- [x] `sundial-sf-update`: a rep-less `POST /sf/solar` with `Sundial_Customer__c` takes the Customer's dealer (`DEALER_FROM_CUSTOMER`)
- [x] `sundial-aurora-inbound`: auto-create writes `Dealer__c` (exact Name, then `dealer-aliases.csv` via the generated `lib/dealer-aliases.js`) and `Lead_Source__c` = the dealer; the generic "Aurora - Third-Party Dealer" tag dropped
- [x] `scripts/verify-dealer-vendor-coverage.mjs` rewritten for dealers; `scripts/list-failed-commission-pos.mjs` new. Suite 1,650 / 1,650
- [ ] **TIM: deploy** (PowerShell, from `C:\Users\TimMurphy\Projects\sundial-core`): `.\deploy.ps1 sundial-budget`, `.\deploy.ps1 sundial-acumatica-budget-push` (it bundles the commission-PO engine, which has no Lambda of its own), `.\deploy.ps1 sundial-sf-update`, `.\deploy.ps1 sundial-aurora-inbound`
- [ ] **TIM: unrestrict `Sundial_Customer__c.Lead_Source__c`** (Setup → the field → uncheck "Restrict picklist to the values defined in the value set"). Until then a dealer name the picklist lacks is skipped with a warning, as before
- [ ] **TIM: vendor ids for Invictus Energy and Sunlink Energy** (`verify-dealer-vendor-coverage.mjs`, 2026-10-22: the only active external dealers without one; Heavenly Power 02118, Property Upgrades 01995, Suzuki Solar 02050 exist and are Active in Acumatica). SOL-10141 (Invictus) is waiting on it
- [ ] **TIM: the one post-cutover Solar record with no dealer whose Customer has one** — set its `Dealer__c` from the Customer (the new create path prevents more). And the 13 post-cutover Solar records with a rep but no dealer: their reps have no `Dealer__c` — set it on the rep (`Sundial_User__c`), and the next rep save re-stamps the deal
- [ ] **TIM: 6 pre-cutover Solar records where the dealer and the picklist disagree on internal vs external** (SOL-5733, SOL-6179, SOL-6200, SOL-8767, SOL-9396, SOL-9603 — none calculated or pushed yet). Their budget line follows the dealer (the rule), their redline formula still follows the picklist (v9 keeps pre-9/4 redlines). Correct whichever is wrong before calculating them
- [ ] **Re-push pass** (the 27 update mismatches are cleared by `scripts/reconcile-commission-pos.mjs`, not a re-push — see the 2026-10-23 section above): `node scripts/list-failed-commission-pos.mjs` — 32 Failed on 2026-10-22. 6 are an unmapped sales company (after deploy the dealer ones become `vendor_missing` until the vendor id is set). ⚠️ **26 are NOT a dealer problem:** "PO … was updated but no longer matches the expected shape: UnitCost is X, expected Y" — the amount PUT returns 200 but the re-read shows the old amount (e.g. SOL-10125 M2: 11,868 vs 12,508). That is the update path in `updateCommissionPo`, pre-existing; investigate before re-pushing those, a re-push will fail the same way
- [ ] **Next Salesforce package (metadata only):**
  - `Commission_Redline_PPW__c` inline help text on BOTH objects → "Blank when the deal has no dealer (set the Sales Rep); deals created before 2026-09-04 use the legacy sales-company rates." (it still says "Blank if the sales company is not set"; v9 kept every attribute identical to v8 by spec)
  - `Commission_PO_Status__c` (Sundial_Solar__c, restricted picklist): add the value **`Manually Set`** (2026-10-23, D-057 am. 2)
  - **Once `Manually Set` is deployed:** flip `MANUALLY_SET_PICKLIST = { deployed: true }` in `lambdas/sundial-acumatica-commission-po/index.js` (and its pinning test, "committed values…", plus `PO_STATUSES`), then `.\deploy.ps1 sundial-acumatica-budget-push`. Never before: writing an undeployed value to a restricted picklist fails the whole status update

## 2026-10-22 — Dealer terms on `Sundial_Dealer__c` (D-085, `feature/dealer-terms`) — DEPLOYED (Tim, 2026-10-22)

- [x] `salesforce/v9-dealer-terms/` (generate / verify 81 checks / zip): 4 dealer fields, Customer + Solar `Commission_Redline_PPW__c` and `Sales_Rep_Name__c` replaced, `Dealer_Display_Name__c`, permission set `Sundial_Dealer_Terms`
- [x] `scripts/backfill-dealer-terms.mjs` (dry run by default, canary first) and `scripts/probe-dealer-terms-cutover.mjs` (run 2026-10-22: 91 Customer + 18 Solar redlines go number → blank)
- [ ] **TIM: decide the 91 + 18 before deploying.** All 91 Customers are rep-less, so there is no dealer to derive. Either accept blank commission on them until a rep is assigned, or set `Dealer__c` on them (D-064 invariant 6). The probe lists every Id
- [x] **TIM: deploy** `salesforce/v9-dealer-terms.zip`, assign **Sundial Dealer Terms**, backfill — done (the dealer rows carry their redlines, read 2026-10-22)
- [ ] **TIM: full cache resync** of `customer` then `solar` (`{ "mode": "full", "object": "customer" }`) — `sales_rep_name` changed by formula, so no modstamp moved. Then `node scripts/check-cache-formula-coverage.mjs`
- [ ] **TIM: vendors the CSV cannot place.** 8 CSV rows reach no dealer (rep names: Dennis Alessandro, Thomas Kopp, Daniel Reese, Ben Wollschlager; plus Desert Sun Systems, Volt Energy, SunbaseData Admin, and "Mr. Clutch Solar", whose dealer is reached through its "Mr Clutch Solar" row anyway). Active dealers left without a vendor: Invictus Energy, Sunlink Energy (+ the two ZZ fixtures; Harmon Solar is internal, correctly blank)
- [x] **Lambdas still read the Solar picklist for post-cutover deals** — done in D-085 amendment 1 (section above), deploy pending

## 2026-10-22 — Dealer module step 0 of 9: field visibility from Harmon's sheet (`feature/dealer-visibility`) — DEPLOYED, live manifest check 44 / 44 on 2026-10-27

- [x] `scripts/apply-dealer-visibility.mjs`: sheet ("unlisted = unchanged") + rule 7 Solar adder mirror + `OVERRIDES`; applied; manifests regenerated; workbooks copied to harmon-crm `docs/` (access-model §4.1a). Suite 1,608 / 1,608
- [ ] **TIM: confirm `Company_Name__c` as `edit` for both sales roles.** It came from harmon-crm's D-081 sheet row, not from Harmon's sheet. If it should be read-only for sales, change that row to `read` in the workbook (both repos) and regenerate
- [ ] **TIM: redeploy, server first:** `.\deploy.ps1 sundial-sf-query`, `.\deploy.ps1 sundial-sf-update` (both bundle `lib/field-manifest/`), `.\deploy.ps1 sundial-auth-proxy` (imports no manifest today; ships `/auth/me` from the same commit). Then `node scripts/verify-field-manifest-live.mjs` and `node scripts/verify-access-matrix.mjs`
- [ ] **harmon-crm:** regenerate its client configs from the copied workbooks (`npm run generate:configs`) and commit on `main`. The Harmon sheet is NOT copied there

## 2026-10-22 — October 22 batch (`feature/oct22-batch`): report dates → Ready to Bill, job status on the day, follow-up flag, feed lines, estimate PDF + reorder, photo thumbnails — ON THE BRANCH, NOT DEPLOYED, awaiting review

- [x] A5/A6 report dates + Ready to Bill (D-081 am. 3) · A7 job status follows the call, day-of in the sweep, the generic call-PATCH side door closed (D-072 am. 15, D-074 am. 2) · A8 follow-up date → Follow-up needed · A9 the server's intake / assignment lines in the customer feed (D-084) · A10 `GET /service/estimates/{id}/pdf` · A11 line reorder · A12 photo thumbnails. Full suite green.
- [ ] **Tim, in this order (after merging):**
  1. **Supabase → SQL editor:** run `sql/2026-10-22_job_report_dates.sql` (the three job cache columns + `comments.kind`).
  2. **Lambda console → `sundial-service-board` → Configuration → General → Memory: 1024 MB** (it is 256). Below 1,024 MB the photo confirm skips making the thumbnail (safe — the backfill makes it), because a 12 MP photo needs ~100 MB to decode.
  3. **Deploys** (PowerShell, from `C:\Users\TimMurphy\Projects\sundial-core`): `.\deploy.ps1 sundial-service-board`, `.\deploy.ps1 sundial-notify`, `.\deploy.ps1 sundial-sf-update`, `.\deploy.ps1 sundial-service-estimate`. **Not** needed: `sundial-service-public` (already sorted lines by `Sort_Order__c`), `sundial-comment-notify` (its trigger is on `comment_mentions`; system lines have none), `sundial-cache-sync` (`lib/cache-row.js` did not change — columns map by name).
  4. **Wire:** `.\scripts\wire-service-estimate-routes.ps1` (the `pdf` and `lines/reorder` routes) and `.\scripts\wire-service-tech-routes.ps1` (`POST /service/jobs/{id}/photos/thumbs`).
  5. **Lambda → `sundial-cache-sync` → Test →** `{"object":"job","mode":"full"}`.
  6. Optional: `sundial-notify` env var `DAY_OF_HOUR` = `6` if jobs should flip to In Progress at 6 AM instead of midnight.
  7. **Thumbnail backfill:** `node scripts/backfill-photo-thumbs.mjs` (dry run: 1,410 jobs with photos) → `node scripts/backfill-photo-thumbs.mjs --apply --limit 1` (canary) → `node scripts/backfill-photo-thumbs.mjs --apply` (long — ~1.5 s per photo; resumable; don't pipe it). Writes only under `SUNDIAL/_cache/photo-thumbs/`.
  8. harmon-crm `main` after Prompt B.
  9. **ZZ tests** (the ZZ PORTAL TEST customer `a1P7y00000Cs8xlEAB` and a job on it — never a live customer):
     - A6: on a ZZ job at Awaiting Office Review, set Notes reported → the job reads Ready to Bill; clear it → stays; set a date on a Paid ZZ job → stays Paid.
     - A7: schedule a ZZ job's call for today → the next sweep (≤ 5 min) shows In Progress; drag the call to tomorrow before anyone clocks in → back to Scheduled; unschedule it → Ready to Schedule.
     - A8: set Next follow-up on the ZZ customer → Follow-up needed ticks.
     - A9: change two intake answers on the ZZ customer → one "Intake updated…" line in its feed; assign it to a ZZ test user → "Assigned to…".
     - A10: Download PDF on a Draft ZZ estimate → DRAFT watermark; its version and status unchanged.
     - A11: reorder a ZZ estimate's lines → page, Preview, PDF in the new order.
     - A12: upload a photo to a ZZ job → it shows its thumbnail; run the thumbs backfill on that job → `remaining: 0`.
- [ ] **Future switch (Tim said no, 2026-10-22):** sending the job report could stamp `Report_Sent_to_Customer__c` (one line in `report.js` `sendReport`, and that would move the job to Ready to Bill).
- [ ] **Notes for Prompt B (harmon-crm):**
  - The job page: the three report dates as date inputs (PATCH `/sf/job/{id}`); the response's `jobStatusChanged` says the status moved.
  - Photos: show `thumbUrl` (≤ 400 px, JPEG q80) in every grid; open `publicUrl` (the untouched original) in the lightbox and for Download / Download all; `thumbUrl: null` → show the original as today. Thumbs are public-read in `sfsolproj` like the originals (same bucket CORS).
  - Estimate: **Download PDF** → `GET /service/estimates/{id}/pdf` → decode `base64` into a Blob (`application/pdf`) and save as `fileName`.
  - Estimate lines: drag to reorder → `POST /service/estimates/{id}/lines/reorder { lineIds }` with EVERY line id; `409 ESTIMATE_INVOICED` when billed.
  - Comments feed: rows with `kind === 'system'` (intake / assignment lines) in a muted style, no reply / mention affordance. They carry `author_name` (the person who made the change).
  - The board / job page: a PATCH that clears a call's dates is refused — use Unschedule.

## 2026-10-21 — Payer name on the Jobs list; overrun push to the tech (D-074 am. 1)

- [x] `sundial-sf-query`: `bill_to_name` in the job list projection; `sort=bill_to_name` allowed.
- [x] `sundial-notify`: the fourth sweep kind `reminder/overrun` (tech only, once per call).
- [ ] **Tim** (PowerShell, from `C:\Users\TimMurphy\Projects\sundial-core`): `.\deploy.ps1 sundial-sf-query` and `.\deploy.ps1 sundial-notify`. No wire script — the EventBridge rule already exists.
- [ ] harmon-crm: show `bill_to_name` on the Jobs list (sortable) and the board's job cards.

## 2026-10-16 — October batch (`feature/oct-batch`): estimate Bill To, send box, Manager billing, remote diagnosis, Lead Source — MERGED (`df6a14f` on `master`) and DEPLOYED

- [x] A1 estimate Bill To (D-081 amendment 2) · A2 send box + real estimate SMS (D-072 amendment 12) · A3 Manager charges, cost Admin / Executive (D-072 amendment 13) · A4 board `remoteDiagnosis` · A5 Lead Source. Full suite green (1,569).
- [ ] **Tim, in this order:**
  1. **Supabase** → SQL editor → paste and run `sql/2026-10-16_estimate_bill_to.sql` (adds three columns; safe to run twice).
  2. [x] **Merge** `feature/oct-batch` into `master` and push.
  3. [x] **Deploy** (PowerShell, from `C:\Users\TimMurphy\Projects\sundial-core`): `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-service-public`, `.\deploy.ps1 sundial-service-board`, `.\deploy.ps1 sundial-auth-proxy`, `.\deploy.ps1 sundial-sf-query`, `.\deploy.ps1 sundial-sf-update`.
  4. **AWS console** → Lambda → `sundial-cache-sync` → Test → event `{"object":"estimate","mode":"full"}` → Test. Expect `status: "ok"`.
  5. **harmon-crm** `main` after Prompt B (the estimate Bill To picker, the send box, the cost-hidden price book, the board card's diagnosis, Lead Source on the popups).
  6. **ZZ test users first:** `node scripts/seed-access-test-fixtures.mjs` (dry run), then `node scripts/seed-access-test-fixtures.mjs --apply` — adds **ZZ Manager One** (`tim+zz-manager@…`, level Manager; password into Secrets Manager `sundial/test-users`). Then create the payer once in the portal if it is not there: a company customer **ZZ Bill-To Co** with your test email and the ZZ phone.
  7. **ZZ test** (never a live customer): on a ZZ estimate set Bill to = Leasing Partner → **ZZ Bill-To Co** → Send → the box is prefilled with the company's email ("ZZ Bill-To Co's address") → add the ZZ phone, Both → the email arrives and the text lands in the job's Communications. Log in as the **Manager** ZZ test user → charge the ZZ card (succeeds) → open a price-book item (no cost fields shown) → save it (saves; the cost is unchanged when an Admin reopens it).
- [ ] Note for Prompt B: the price-book modal may keep sending blank cost keys (allowed), but must not send a non-blank one for a non-Admin (403). Same for the estimate's markup inputs: hide them when the read has no `Markup_*` keys; blank is allowed, a value is 403.
- [x] Markup hidden like cost (2026-10-16 night) — `.\deploy.ps1 sundial-service-estimate`. [ ] Optional: the same for `sundial-sf-query`'s estimate cache columns and `sundial-sf-update`'s estimate PATCH.

## 2026-10-19 — Issuing never charges a card (Harmon, D-072 am. 14)

- [x] Estimate Lambda: `chargeCard` on issue ignored (NOT_AT_ISSUE + warning); portal tick removed.
- [ ] **Tim:** `.\deploy.ps1 sundial-service-estimate`; commit + push harmon-crm `main`. Refund any charge Harmon did not intend in the Stripe dashboard (the webhook mirrors it).

## 2026-10-16 — A line's description is never cut (Harmon)

- [x] Estimate Lambda: the line description limit is the org's field length (describe), typed text over it refused — never trimmed; the PDF line table flows a long description across pages. +2 tests.
- [ ] **Tim:** Setup → Sundial Service Line → Description → Change Field Type → Text Area (Long) 32,768 (data kept); then `.\deploy.ps1 sundial-service-estimate`; re-type EST-02769's scope line.

## 2026-10-16 — Intake notes vs. the Acumatica project description (Harmon)

- [x] `sundial-acumatica-push` reads `Acumatica_Project_Description__c` (Tim's new field, the Flow's target) for the project's Description; `Description__c` stays the Service intake's text. +1 test (39).
- [ ] **Tim:** FLS read on `Acumatica_Project_Description__c` for the integration user's permission set; `.\deploy.ps1 sundial-acumatica-push`; tell Geovanna to re-enter the Blake Stoddard / Erin McNamara notes (they are in the comments).
- [ ] Later: `scripts/probe-customer-description.mjs --tenant harmon --name …` on a sold customer after a save, to see the Flow fill the new field and leave `Description__c` alone.

## URGENT 2026-10-16 — restore the pre-D-083 tax (Tim)

- [ ] Run `node scripts/backfill-line-tax-categories.mjs` (a dry run). It should say about 173 lines and 96 price-book items → SOLAR.
- [ ] Run `node scripts/backfill-line-tax-categories.mjs --apply`. It writes canary first, then batches; don't pipe it.
- [ ] Deploy `sundial-service-estimate` and `sundial-service-public`, so an invoiced estimate reads its stored totals.
- [ ] Run sundial-cache-sync Test events `{"object":"serviceline","mode":"full"}`, then `{"object":"pricebookitem","mode":"full"}`.
- [ ] Second pass: run `node scripts/backfill-line-tax-categories.mjs --taxed-lines` (a dry run with the stored-tax list), then `--taxed-lines --apply`. Then run the `serviceline` full sync again.
- [ ] OFFICE DECIDES: the estimates that stored tax and keep RETAIL. EST-02611 (Tempe, 8.1% both ways) and the 4 archived-job ones (EST-02294 / 02426 / 02442 / 02473; no zone, and HCP's tax is a Labor line). EST-02442's old rate was Chandler 7.8%, but the customer's city is Mesa.
- [ ] DECIDE: there are 277 untaxed blank material lines on **archived** jobs, left alone by instruction. 13 of them are on Approved estimates and would show RETAIL tax if opened; the Invoiced ones read their snapshot. `--include-archived` is not built yet; ask if wanted.
- [ ] DECIDE: there are 5 Labor lines ticked taxable (EST-00298, 01723, 02503, 02504, and the ZZ EST-00000). Before D-083 they were taxed; under LABSERV they are not. The 2 invoiced ones read their snapshot.

## Service sales tax from Acumatica (D-083, 2026-10-15) — ON `feature/tax-zones`, NOT DEPLOYED, awaiting review

Runbook: `docs/integrations/acumatica-tax.md`.

**Already done.**

- [x] Part A: the Acumatica pull and its report (`scripts/acumatica-pull-tax.mjs`). Live tenant, 143 zones, 78 retail.
- [x] Part B code: `lib/tax-zones.js`, the per-category tax, the job's zone, `TAX_ZONE_REQUIRED`, the picker routes, the daily refresh, the $0 tax line. Tests: `lib/tax-zones.test.js` 17, estimate +4, cache-sync +2, sf-update +1, invoice document +1. Full suite 1,535 pass.

**What Tim does, in this order.** ⚠️ The Setup fields come first. The new estimate Lambda reads them, and deploying it before they exist breaks the Service module.

- [ ] **(1) Salesforce Setup: four fields**, each visible + editable for the Sundial Integration User's permission set.
  - **Sundial_Service_Job__c**
    - *Tax Zone Code*: `Tax_Zone_Code__c`, Text(20), not required.
    - *Tax Zone*: `Tax_Zone_Label__c`, Text(80), not required.
  - **Tax Category picklist.** Simplest: a **Global Value Set** named `Sundial_Tax_Category`. Each value's **API name must be exactly** the code below; the label can be friendly. Tick "Restrict picklist to the values defined in the value set". No default value.
    | API name | Label |
    |---|---|
    | `LABSERV` | Labor/Services - Exempt |
    | `RETAIL` | Taxable Retail |
    | `SOLAR` | Solar Materials - Exempt |
    | `WARRANTY` | Warranty - Exempt |
    | `RESALE` | Materials for resale |
  - **Sundial_Service_Line__c** → *Tax Category*: `Tax_Category__c`, Picklist from that value set, not required.
  - **Sundial_Price_Book_Item__c** → *Tax Category*: `Tax_Category__c`, the same picklist, not required. Set it to SOLAR on the solar parts.
- [ ] **(2) Supabase → SQL editor:** run `sql/sundial_tax_zones.sql`. Its check query should list 78 retail zones after step 3, and 4 alias rows right away.
- [ ] **(3) Seed.**
  1. In PowerShell from `sundial-core`, run `node scripts/seed-tax-zones.mjs`. This is a dry run; it should say `143 zones (78 retail), 151 taxes, 10 categories`.
  2. Run `node scripts/seed-tax-zones.mjs --pull --apply`. It pulls Acumatica fresh and writes, and should say `re-read: 78 retail zones`.
- [ ] **(3b) Backfill the open jobs' zones.**
  1. Run `node scripts/backfill-job-tax-zones.mjs` (a dry run). It prints how many open jobs match exactly (by zone) and lists the rest (job number, customer, city). The list is also saved as `_delivery/acumatica-tax/backfill-unmatched.csv`. The cache preview on 2026-10-15 said 865 of 892 match, and 27 are unincorporated places like Arizona City, Waddell, Wittmann and San Tan Valley.
  2. Then run `node scripts/backfill-job-tax-zones.mjs --apply`. It writes one job first, checks nothing else moved, then writes the rest. **Don't pipe it through anything**: a failure must show. If it ends with failures, re-run it; it only picks up jobs still blank.
  3. Send the unmatched list to Julie. For each place, either the office picks the zone on the job, or she names the zone and Claude adds an alias like her first four.
- [ ] **(4) Deploys:**
  - `.\deploy.ps1 sundial-service-estimate`
  - `.\deploy.ps1 sundial-service-public`
  - `.\deploy.ps1 sundial-sf-update`
  - `.\deploy.ps1 sundial-cache-sync`
  - `.\deploy.ps1 sundial-acumatica-push` (picks up the Yuma / Willcox map entries)
  - Then `.\scripts\wire-service-estimate-routes.ps1` (answer y). It adds `GET /service/tax-zones` and `POST /service/jobs/{id}/tax-zone`.
- [ ] **(5) The daily refresh.** Run `.\scripts\wire-tax-zone-refresh.ps1`. It runs the refresh once first and stops if that fails. If the error names the secret: AWS console → IAM → the `sundial-cache-sync` role → add `secretsmanager:GetSecretValue` on `sundial/acumatica/connected-app`, then re-run.
- [ ] **(6) ZZ test**, on the designated test record only.
  1. In the portal, make a New Job for *ZZ PORTAL TEST — DO NOT USE* (`a1P7y00000Cs8xlEAB`) with one Labor line and one taxable Material line.
  2. On the job, `Tax_Zone_Code__c` / `Tax_Zone_Label__c` are filled if the test customer's city is a zone, or blank with "Tax zone needed" if it is not.
  3. If blank: `POST /service/jobs/{id}/tax-zone {"zoneCode":"08PHOENIXR"}` sets it (until the portal picker exists, call it from the browser console or ask Claude).
  4. The estimate shows "Phoenix (9.1%)" under Total tax, and only the Material line is taxed.
  5. Issue the invoice: it carries 9.1%.
  6. Void it and archive the job afterwards.
- [ ] **(7) Merge `feature/tax-zones` → `master` and push** in the same pass as the deploy.

**Still open.**

- [ ] **Portal (harmon-crm).**
  - The job page: a "Tax zone needed" badge when `Tax_Zone_Code__c` is blank, and a zone picker (`GET /service/tax-zones`, `POST /service/jobs/{id}/tax-zone`).
  - A Tax Category selector on each estimate line (`taxCategory` on the line PATCH) and on the price-book item form.
  - Remove the estimate's typed tax-rate box, which is now ignored (`rejectedFields`).
  - Show the `TAX_ZONE_REQUIRED` issue blocker.
  - Add the inventory row in the same change.
- [ ] **DECIDE: open jobs created before D-083 have no zone.** Each one is picked by hand before invoicing (issue refuses until then). If that is too many, Claude can write a one-time backfill that runs the same resolver over open jobs. It would stamp only exact matches and list the rest.
- [ ] **Harmon / Julie: fix the drift in Acumatica.**
  - Sierra Vista, Tombstone, Coolidge and Dewey-Humboldt: the city retail tax is in no category, so it is never charged.
  - GRIC and SRIC: the same.
  - Apache Junction: carries Pinal County *Contracting* instead of Retail, so it charges 2.4% instead of 9.1%.
  - The refresh picks each fix up the next morning, and `node scripts/acumatica-pull-tax.mjs` shows what is still open.
- [x] **Julie's eight county aliases (2026-11-04).** Arizona City → Pinal County; Waddell, Wittmann, New River, Sun Lakes, Morristown → Maricopa County; Black Canyon City, Lake Montezuma → Yavapai County. They are in `lib/acumatica-tax-zones.js`, with a test per alias. The builder now aliases every city of a county zone (it used to drop the first). The backfill re-reads before each write and never overwrites a hand-picked zone. A new city zone is logged as `new zone available: <label> <code>`.
- [ ] **TIM: deploy the eight aliases.** `.\deploy.ps1 sundial-cache-sync` (writes the alias rows) and `.\deploy.ps1 sundial-acumatica-push` (city → TaxZone on the Acumatica customer). The estimate and public Lambdas read aliases from Supabase, so they need no redeploy. Then `node scripts/seed-tax-zones.mjs --pull --apply` (writes the alias rows now instead of at 5 AM), then `node scripts/backfill-job-tax-zones.mjs` (dry run) and `--apply`.
- [ ] **TIM: San Tan Valley, once Julie has created its zone in Acumatica** (its own AZDOR tax since 2026-10-01; **never alias it to Pinal County**).
  1. Run the refresh (`node scripts/seed-tax-zones.mjs --pull --apply`, or wait for 5 AM). Look for `new zone available: San Tan Valley <code>` in its output or in CloudWatch.
  2. Ask Claude to add `"SAN TAN VALLEY": "<its code>"` to `lib/acumatica-tax-zones.js`, with a test.
  3. Redeploy `sundial-cache-sync` and `sundial-acumatica-push`, and re-run the seed so the alias row lands.
  4. Re-run the job backfill: `node scripts/backfill-job-tax-zones.mjs`, then `--apply`. It touches only open jobs that are still blank.
- [ ] **Still unmatched after the eight:** Gadsden, and 3 jobs whose address has no city (ZIP 85301). The office picks these by hand, unless Julie gives an alias.

## HCP lead customers' notes restored (2026-10-14, Harmon — Ben: "migrated without the historical notes")

- [x] `lib/hcp-import.js`: `leadBlock` / `leadJobTypeName` / `customerNotesText` / `leadDescription` — the leads phase keeps the customer's HCP notes above the lead block on a customer the import created (the go-live re-run writes it right).
- [x] `scripts/hcp-restore-lead-notes.mjs` + `lib/hcp-lead-notes.js` (tests 10): created-by-import customers whose `Description__c` is still exactly a lead block (+ archive line) get their HCP notes prepended; a hand edit is listed, never written. Dry run 2026-10-14: **206 to restore, 0 hand-edited**, 348 with blank notes, 209 linked (left alone).
- [ ] **TIM: apply** — `node scripts/hcp-restore-lead-notes.mjs --tenant harmon` (dry run; glance at `migration/hcp/import/lead-notes-plan.csv`), then `--apply` (canary first, then batches), then Lambda → `sundial-cache-sync` → Test → `{"object":"customer","mode":"full"}`. Record the written count in PROGRESS.md.
- [x] The import no longer replaces a linked record's `Description__c`: the lead block goes below Sales's text, and an earlier run's trailing block is swapped, never stacked (`appendLeadBlock`, tests 3).
- [ ] **DECIDE: the 209 linked records** (`lead-notes-linked.csv`) — their Sales `Description__c` was already replaced by the lead block; the pull cannot restore it and field history does not track it. Recover from a Salesforce data export / Sunbase data if any had text worth keeping.

## Cache sync writes nulls: a field cleared in Salesforce clears in the portal (2026-10-14, Harmon) — DEPLOYED 2026-10-14

- [x] `mapSfRecordToCacheRow` writes every field Salesforce returned, null included; only an absent (not-SELECTed) field leaves its column alone — all three copies (`lib/cache-row.js`, `sundial-cache-sync`, `sundial-sf-query`). `sundial-sf-update` checked: it PATCHes the null to Salesforce and flags the row stale, so the read-refresh clears it through the fixed mapper.
- [x] Tests: `lib/cache-row.test.js` — cache-sync's copy joins the drift test; a cleared date syncs to null and an un-SELECTed column is left alone, per copy. Suite 1,497 pass.
- [x] **TIM: deploy** *(done 2026-10-14)* — `.\deploy.ps1 sundial-cache-sync`, `.\deploy.ps1 sundial-sf-query`, `.\deploy.ps1 sundial-lead-intake` (bundles `lib/cache-row.js`; only its new-lead row, so lowest priority).
- [x] **TIM: one-time full resync, AFTER the deploy** *(done 2026-10-14 — customer + job; Harmon's overdue flag cleared)* — the incremental sync only re-reads records modified since its watermark, so values cleared before today stay stale until a full pass. AWS console → Lambda → `sundial-cache-sync` → **Test** → event JSON `{"object":"customer","mode":"full"}` → Test; when it returns `status: "ok"`, again with `{"object":"job","mode":"full"}`. Then check a customer whose Next Follow-Up Date was removed: the overdue flag is gone.

## Welcome Call: Callback Requested / Call Answered - Incomplete (D-082 amendment 1, 2026-10-14)

- [x] Both picklist values verified by live describe (active; restricted picklist).
- [x] Mapping + incomplete safety net + describe-guard fallback + retryable/ceiling + precedence + log headers (`format.js`, `fields.js`, `webhook.js`, `orphanMatch.js`).
- [x] Tests: 12 new, welcome-call 153, suite 1,491. Runbook, DECISIONS, CLAUDE.md, PROGRESS.
- [x] `.\deploy.ps1 sundial-welcome-call`; merged to `master` and pushed in the same pass.
- [ ] **TIM (Salesforce): the retry Flow** — change its filter from `Welcome_Call_Status__c = 'No Answer'` to IN (`No Answer`, `Callback Requested`, `Call Answered - Incomplete`), keeping `Welcome_Call_Attempts__c < 5`. Until then those customers sit without a redial.
- [ ] **TIM (Retell):** `incomplete` in the `verification_result` selector (the safety net covers calls the LLM still labels partial / failed).

## Job report send: photos shrunk for the PDF (hotfix 2026-10-12 evening)

- [x] `lib/image-resize.js` (+ test), `report.js` `reportImages()` + the S3 cache + the time budget, `index.js` `resizeImage`, `jpeg-js` dependency. Estimate tests 59.
- [x] Round 2 (hotfix41): `POST /service/jobs/{id}/report/prepare` (rounds of ≤ 21 s, `{ total, ready, pending, done }`), `reportImage()` shared step, `scripts/wire-service-estimate-routes.ps1` (+ `/report/prepare`); portal `JobReportCard` prepares until done ("Preparing photos n of N…") then sends.
- [ ] **TIM: deploy (report hotfix, round 2)** — (1) `npm install` in sundial-core if not done (adds jpeg-js; commit `package-lock.json` this once). (2) `.\deploy.ps1 sundial-service-estimate`. (3) `.\scripts\wire-service-estimate-routes.ps1` (re-run; idempotent — adds `/report/prepare`; answer y). (4) Lambda console → `sundial-service-estimate` → Configuration → General configuration → Edit: **Memory 1769 MB, Timeout 29 s** → Save. (5) Merge + push harmon-crm `main`. (6) Harmon re-sends the 11-photo report on `a1c7y00000SPocwAAD` — every photo in the PDF. If it still fails, the log line to look at: `aws logs tail /aws/lambda/sundial-service-estimate --since 2h --region us-west-1 --filter-pattern report`.

## Payroll tab fixes: Fix time on job rows, Fix day on day rows (2026-10-12, Harmon)

- [x] `day.js`: `callDetails` per job row; `dayFromLog` applies `correction` entries (start / end set outright, the taps kept), `corrected` + `correction` on the report's day rows and `dayView`; `payrollDayCorrect` (`POST /service/payroll/day`). `index.js`: `GET /service/calls/{id}` → `callGet`. `lib/access.js` `service.payroll.write`. `scripts/wire-payroll-fix-routes.ps1`, `docs/api-endpoints.md`, inventory row S50. Board tests 32. **The morning's weekly Time Outside Calls override (`sundial_payroll_adjustments`, `PUT/DELETE /service/payroll/outside`, `lib/payroll-adjustments.js`) is removed** — Harmon wanted each day right, not the week patched; `sql/2026-10-12_payroll_adjustments_drop.sql` drops the table.
- [ ] **TIM: deploy 2026-10-12 (payroll fixes, round 2)** — (1) Supabase → SQL editor → run `sql/2026-10-12_payroll_adjustments_drop.sql` (drops the morning's table; harmless if it was never created). (2) `.\deploy.ps1 sundial-service-board` and `.\deploy.ps1 sundial-auth-proxy` (the auth Lambda bundles `lib/access.js` — without it `/auth/me` never advertises `service.payroll.write` and the Fix day button stays hidden). (3) `.\scripts\wire-payroll-fix-routes.ps1` (answer y) — adds `POST /service/payroll/day`; the morning's `outside` routes stay wired but answer 404. (4) Merge + push harmon-crm `main` (Vercel). Then on the Payroll tab, as an Admin: a job row's **Fix time** opens the clock editor; a day row's **Fix day** takes clock-in / clock-out + a reason, and the day's clock shows "fixed" with Time Outside Calls recomputed.

## Welcome Call writes: one writer per record, status precedence, call-time log order (D-082) — DEPLOYED 2026-10-07, merged to `master`

Dora Tolle (`a1P7y00000BOqojEAD`): two rep-form calls swept in parallel; the voicemail's write erased the Verified one. Confirmed in CloudWatch (two containers, 15:15:17 → 15:15:22 UTC, overlapping).

- [x] Per-record lock (`lib/record-lock.js` + `sql/2026-10-07_record_locks.sql`) around every status / log write — webhook, backfill, match note, correction, dialer; fresh read after the lock; 30 s wait → orphan-match 409 / webhook 503, no write.
- [x] Status precedence replaces terminal-protection, on both result paths; attempts ceiling kept.
- [x] Log entries in call-time order (`call_at=`), every call kept, idempotency on `call_id` (whole-id match).
- [x] Tests (welcome-call 141, lock 6, SQL 4; the two parallel-race tests fail with the lock switched off); suite 1466. Runbook, DECISIONS (D-082), CLAUDE.md.
- [x] **(1)** *(done 2026-10-07, the check printed false ×4)* Supabase → SQL editor: `sql/2026-10-07_record_locks.sql`. Its last query must print **false, false, false, false**. (Claude cannot run this — its Supabase connection is read-only.) Must happen BEFORE step 2: the new Lambda fails closed without the lock table, so every Welcome Call write would answer 409 / 503 until the SQL is in.
- [x] **(2)** `.\deploy.ps1 sundial-welcome-call` — 17:04 UTC; post-deploy CloudWatch clean.
- [x] **(3) Dora repaired** — orphan-match for the voicemail (its header gained `call_at`), then for `call_85dddbbe46a420febc8c31ccaaf`: Verified, connected entry on top, voicemail entry preserved, both recordings in her Files.
- [x] **(4)** Merged into `master` and pushed in the same pass as the deploy.
- [ ] Watch: `{"recordLock":"timeout"…}` in `/aws/lambda/sundial-welcome-call` means a sweep row got a 409 and waits for the next sweep — expected to be rare; if frequent, look for a writer holding the lock too long.

## Deploy what is on `master` now: Solar pipeline (D-080 amendment 1) + company customers in the Service popups (D-081 amendment 1) — ON MASTER, NOT DEPLOYED (2026-10-07)

`master` now carries D-080 amendment 1 (cherry-picked from the parked `feature/solar-pipeline`, `d30f792`) and `feature/company-customer-create` (D-081 amendment 1). Full suite 1445, all passing; every Lambda below bundles. In this order:

- [ ] **(1) Supabase → SQL editor**: open and **Run** `sql/sundial_solar_pipeline.sql`. Its last query prints two columns — **both must say `false`, `false`** (the browser roles cannot run the function). If either says `true`, stop and tell Claude.
- [ ] **(2) Supabase → SQL editor**: open and **Run** `sql/2026-10-06_solar_pipeline_indexes.sql` (it prints the new index's name).
- [ ] **(3) PowerShell**, in the `sundial-core` folder, one at a time: `.\deploy.ps1 sundial-sf-query` · `.\deploy.ps1 sundial-service-estimate` · `.\deploy.ps1 sundial-service-board`
- [ ] Do NOT run `.\scripts\wire-sales-pipeline-route.ps1` — `/sf/{object}/pipeline` is already wired and already matches solar.
- [ ] The D-081 steps below (secret, `sql/2026-10-07_company_customers.sql`, `sundial-sf-update`, `sundial-service-public`, the three full syncs, the backfill) still apply if not done yet; deploying a Lambda twice is harmless — the last deploy from `master` wins.

## The payer is a Customer record + the HCP-style invoice (D-081) — ON MASTER, NOT DEPLOYED (2026-10-07, from `feature/bill-to-customer`)

Backend half; the Bill To picker and the TypeScript `customerDisplayName` are harmon-crm Prompt 2. Branched from **`master`**, not `feature/solar-pipeline` — Solar (D-080 amendment 1) is parked and must not ride along.

- [x] Bill To rule (`lib/bill-to.js`) on both job write paths, derived `Bill_To_Name__c`, `customerDisplayName`, payer snapshot at issue, the HCP-style document frame for the invoice / estimate / job report, cache columns + `display_name_sort`, search + projections, the backfill script, tests (suite 1337 passing; the 8 `demo-seed --freshen` failures are on `master` too).
- [ ] **(0) AWS → Secrets Manager → `sundial/brand` → Retrieve secret value → Edit**: in the `harmon` block change `"companyName": "Harmon Service"` to **`"companyName": "Harmon Electric"`** (it prints under the logo on every document). Optional, same block: `"websiteUrl": "https://…"` (centred in the footer line) and `"paymentTerms": "Upon receipt"` (that is already the default when blank).
- [ ] **(1) Supabase → SQL editor**: open and **Run** `sql/2026-10-07_company_customers.sql`.
- [ ] **(2) PowerShell**, in the `sundial-core` folder, one at a time: `.\deploy.ps1 sundial-sf-query` · `.\deploy.ps1 sundial-sf-update` · `.\deploy.ps1 sundial-service-estimate` · `.\deploy.ps1 sundial-service-public` (the last one has no code change of its own — it bundles the invoice / job-report document code, so the customer's hosted pages need it). `sundial-cache-sync` and `sundial-service-board` are NOT touched.
- [ ] **(3) AWS → Lambda → `sundial-cache-sync` → Test**, three times, with `{ "object": "customer", "mode": "full" }`, then `{ "object": "job", "mode": "full" }`, then `{ "object": "serviceinvoice", "mode": "full" }` — so the new columns fill.
- [ ] **(4) PowerShell:** `node scripts/backfill-bill-to-customers.mjs` (dry run — it lists every payer name with its job count). On 2026-10-07 it found **414 jobs, 13 names, 0 companies**: sunrun 212 · SMA 66 · Tesla 34 · APS 31 · Spruce Power 30 · Omnidian 17 · ChargePoint 11 · Sunrun Inc 4 · Qcells 3 · Resi Warranty 2 · Rooftop Solar 2 · Fronius 1 · FTC Solar 1. Create each company (New Customer → tick **Is Company** → the name exactly as listed; case does not matter). "sunrun" and "Sunrun Inc" are two names: one company matches only one of them — fix the other jobs' payer by hand on the job page, or create both. Re-run the dry run until UNMATCHED is what you expect, then `node scripts/backfill-bill-to-customers.mjs --apply` (canary first; writes the lookup only, never an invoice), then step (3)'s `job` sync again.
- [ ] **(5) harmon-crm `main`** — only after Prompt 2 (the Bill To picker, Is Company on the customer, `customerDisplayName` in TS pinned to `lib/customer-name.fixtures.json`) is reviewed and merged.
- [ ] **(6) Test on the ZZ customer** (`a1P7y00000Cs8xlEAB`, never a live one): create a company customer **"ZZ Bill-To Co"** (Is Company ticked, a contact First/Last, a mailing address) → on the ZZ customer, New Job → Bill to: **Leasing Partner** → pick "ZZ Bill-To Co" → add a line → Issue invoice → the PDF shows **"Harmon Electric" under the logo**, the company top-left with `Attn:` and its address, the ZZ customer under SERVICE ADDRESS, PAYMENT TERMS Upon receipt and AMOUNT DUE in the box. Void the invoice afterwards and re-seed with `node scripts/create-portal-test-record.mjs --apply`.
- [ ] **Merge + push `master` in the same pass as the deploy** (CLAUDE.md git rule).
- [x] *(done 2026-10-07: Solar cherry-picked onto `master` as `4e78ea7`; `display_name_sort` and the solar list both kept in `SORT_ALLOWLIST`, the test lists unioned, the D-081 sort test updated for the composite-aware `parseSort` in `b3d37ee`)* **When Solar is picked back up:** `feature/solar-pipeline` and this branch both edit `SORT_ALLOWLIST` in `lambdas/sundial-sf-query/caller-filters.js` (this one adds `display_name_sort` to `customer`; Solar adds the `solar` list + `SORT_COMPOSITE` and a composite-aware `parseSort`) and the `LIST_PROJECTION` / test files around it — a small, adjacent-lines merge conflict; keep both. `package.json`'s test list conflicts the same way.
- [ ] Later: pass SERVICE DATE to the job report (`report.js` + the public page) — the model supports it (`serviceDate`), nothing passes it yet.

## Solar page + Dashboard without the download: GET /sf/solar/pipeline + solar sort (D-080 amendment 1) — ON MASTER, NOT DEPLOYED (2026-10-06; cherry-picked onto `master` 2026-10-07 — deploy steps are in the top section)

Backend only; nothing the portal receives today changes (new route answer, new sort keys). ⚠️ **When Prompt B ships, the Dashboard's "Active Projects" drops from 3,300 to 421** for Harmon — on purpose: Archive now counts as finished (D-080 amendment 1). Tell Harmon before it goes live.

- [x] `sundial_solar_pipeline` (counts + `stats`), the `PIPELINE` registry, the solar sort allowlist + composite `customer_name`, the index file, tests (SQL 15, handler 24, caller-filters 23; suite 1392).
- [ ] **(1) Supabase → SQL editor**: open and **Run** `sql/sundial_solar_pipeline.sql`. The last query prints two columns — both must say **false**. Then open and **Run** `sql/2026-10-06_solar_pipeline_indexes.sql` (it prints the new index's name).
- [ ] **(2) PowerShell**, in the `sundial-core` folder: `.\deploy.ps1 sundial-sf-query`
- [ ] **(3) Do NOT run `.\scripts\wire-sales-pipeline-route.ps1`.** The route is `/sf/{object}/pipeline`, already wired for customer and already matching solar (checked in API Gateway 2026-10-06: GET + OPTIONS present). Nothing about its shape changed.
- [ ] **(4) harmon-crm `main`** — only after Prompt B (the Solar page and Dashboard rewritten to use the pipeline + pages) is reviewed and merged.
- [ ] Later, only if Harmon notices: an exact Customer sort (267 last-name-only projects sort at the end today) via a stored generated column in the solar cache.

## Sales page without the download: GET /sf/customer/pipeline + f[] / not[] / sort (D-080) — BUILT, NOT DEPLOYED (2026-10-05, branch `feature/sales-pipeline-endpoint`)

Backend only; the portal does not change until Prompt 3. Nothing here changes what today's Sales page receives (new parameters only, defaults unchanged).

- [x] `sundial_customer_pipeline` + the route + `f[]` / `not[]` / `sort` + tests (suite 1347; the SQL function tested against real Postgres).
- [ ] **(1) Supabase → SQL editor**: open and **Run** `sql/sundial_customer_pipeline.sql`, then `sql/2026-10-05_sales_pipeline_indexes.sql`. Then run the two check queries at the bottom of the first file — the browser-role check must say **false, false**.
- [ ] **(2) PowerShell**, in the `sundial-core` folder: `.\deploy.ps1 sundial-sf-query`
- [ ] **(3) PowerShell:** `.\scripts\wire-sales-pipeline-route.ps1` and answer **y** to "Deploy API". It ends with the address to try.
- [ ] **(4) harmon-crm `main`** — only after Prompt 3 (the Sales page rewritten to use the pipeline + pages) is reviewed and merged.
- [x] ~~Prompt 3 must respect a Lambda concurrency quota of 10~~ — **wrong, corrected 2026-10-05:** the quota is **1000** (raised 2026-08-18, re-verified live: `L-B99A9384` = 1000, no reserved cap on `sundial-sf-query`, 7-day peak 25, 0 throttles). Prompt 3: load as pipeline + one page for speed; board columns in parallel with a modest cap (6, like `listAllRecords`).

## Sales list speed: cache freshness from the scheduled sync, narrow list rows, gzip (D-079) — BUILT, NOT DEPLOYED (2026-10-05, branch `feature/cache-freshness-from-sync`)

The "before" numbers are in PROGRESS.md (2026-10-05). **Order matters: the backend (steps 1–3) is deployed BEFORE the harmon-crm branch `feature/list-fields-projection` merges.** Nothing breaks the other way round — today's `sundial-sf-query` simply ignores `?fields=list` — but the narrow rows only arrive once step 2 is live, so merge the portal after it.

- [x] `freshness.js` + `cache_sync_runs` + the two-tier schedule script + the formula-parent sync + `?fields=list` + the coverage check — built and tested (suite 1302).
- [ ] **(1) Supabase → SQL editor** → open `sql/sundial_cache_sync_runs.sql`, paste it in, **Run**. (Creates the run-log table. Re-runnable.)
- [ ] **(2) PowerShell**, in the `sundial-core` folder:
      `.\deploy.ps1 sundial-cache-sync`
      then
      `.\deploy.ps1 sundial-sf-query`
      (Until the first scheduled run lands, the read Lambda keeps the old 10-minute rule — safe in this order.)
- [ ] **(3) PowerShell:** `.\scripts\wire-cache-sync-schedule.ps1` and answer **y** to the full resync. It re-reads customer, solar and roofing in full (a few minutes, customer is the long one), THEN creates the two schedules, and prints both rules' state at the end. Five minutes later, in the Supabase SQL editor:
      `select distinct on (object) object, ok, finished_at, expected_interval_s from cache_sync_runs where mode = 'incremental' order by object, finished_at desc;`
      — six objects with `expected_interval_s` 300 should show `ok = true`; the other eight appear within 30 minutes with 1800.
- [ ] **(4) AWS Console → API Gateway → REST APIs → the Sundial API (`5sktfwldh1`) → Settings** → Content encoding → tick **"Enable"**, minimum size **1024** bytes → **Save** → then **Resources → Actions → Deploy API** → stage **`prod`**. (API Gateway then gzips every response over 1 KB; browsers already send `Accept-Encoding: gzip`. No code change; the Lambda never sets `isBase64Encoded`. ~30 MB → ~3 MB per Sales load on its own, ~1.6 MB with step 6.)
- [ ] **(5)** Open the Sales page twice, **12 minutes apart**, and read the seconds off the browser's **Network** tab (F12 → Network → the `/sf/customer` rows → the longest "Time"). Write both numbers next to the "before" in PROGRESS.md (2026-10-05 → **After**).
- [ ] **(6) harmon-crm:** merge `feature/list-fields-projection` (only after step 2). Vercel deploys it; re-do step 5 once more for the narrow-row number.
- [ ] After any new formula field joins a cache table: `node scripts/check-cache-formula-coverage.mjs` (exit 1 = a column the sync cannot keep fresh; see the script header).
- [ ] Watch for a week: CloudWatch Logs Insights on `/aws/lambda/sundial-sf-query` — `filter ispresent(freshness) | stats count(*) by freshness, object` — any `ttl` means that object's schedule is not landing.
- [ ] Optional later: add `CACHE_TTL_MS` / `CACHE_SYNC_HEALTHY_MS` on `sundial-sf-query` only if the defaults (10 min / 15 min) need tuning.

## Template debt before the next client (D-025 amendment 1, 2026-10-09)

Found while building `docs/portal-feature-inventory.md`. None blocks Harmon; each is something a second real client would hit.

- [x] `docs/portal-feature-inventory.md` + the new-client checklist rewritten as built + the CLAUDE.md standing rule + D-025 amendment 1.
- [ ] **harmon-crm: port `conops-demo`'s tenant lock** (`src/lib/tenant-lock.ts` + `AuthContext`): sign out a login whose `/auth/me` `tenant.slug` is not `clientConfig.tenantId`. One shared Supabase project means a login works at any tenant's URL today.
- [ ] **harmon-crm: one `Brand.tsx`** instead of 13 direct imports of `harmon-logo.png` / `harmon-mark.png` (`conops-demo` § 1 has it).
- [ ] **harmon-crm: make `client-config.ts` honest before the first fork** — delete or wire every setting (harmon-crm's check, 2026-10-09: only `tenantId`, `clientName` and `serviceClub` are read), fix the colours (`branding` still says red / yellow; the live theme in `index.css` is navy / green), read or remove `VITE_TENANT_ID` (documented, read by nothing). `conops-demo`'s shape (`hiddenSections`, `hiddenFields`, `picklists`, integration switches) is the model.
- [ ] **sundial-core: per-tenant `SERVICE_TIMEZONE`, `SERVICE_SHOP_LATLNG` / geofence radius, `REMINDER_HOUR`, `EMAIL_REPLY_TO`** — today one value per Lambda, i.e. Harmon's for every tenant. Move them to the `sundial/brand` block or `Sundial_Tenant__c` (through `lib/tenant-settings.js`, primary tenant unchanged).
- [ ] **sundial-core: one CORS allowlist** instead of six copies (already tech debt) — every new portal origin is a six-file edit + redeploy.
- [ ] **`conops-demo`: port the rows after its copy commit `7647e2e`** (inventory rows dated 2026-09-30 evening onward), then re-check its `CLIENT_DIVERGENCE.md`.
- [ ] **harmon-crm: generalise the Harmon text in code** — `INTAKE_FIELDS` ("Did Harmon install…"), default state `AZ`, Phoenix map centre, "Harmon Job #" labels in the generated configs.

## Demo tenant `conops-demo` (Constructive Operations marketing demo) — TOOLING BUILT, NOTHING SEEDED (2026-09-30)

Portal: the `conops-demo` repo (scrubbed copy of harmon-crm; its own README / CLIENT_DIVERGENCE.md). Backend: the shared Lambdas, after the D-078 guards below are deployed. Runbook: `docs/demo-tenant-seed.md`.

- [x] `scripts/probe-demo-prereqs.mjs` — read-only org probe → `migration/demo/probe.json` (run 2026-09-30).
- [x] `scripts/seed-demo-tenant.mjs` + `scripts/demo-seed/` — built and tested offline (59 tests); never run against the org.
- [ ] Deploy the D-078 guards (section below) BEFORE seeding — the welcome-call and Acumatica / Aurora refusals are what make demo records harmless.
- [ ] Confirm in Salesforce that record-triggered Flows / email alerts on `Sundial_Customer__c` and `Sundial_Solar__c` are limited to the Harmon tenant (the seed's canary sees field changes, not emails). Only then consider `--with-sold-pending-review`.
- [ ] Demo portal address: `https://sundial.constructiveoperations.com` (Vercel custom domain + a DNS record; already in the CORS allowlist, six files). Check the `sfsolproj` bucket's own CORS rules allow it, or uploads and downloads fail in the browser.
- [ ] `sundial/brand` block for `conops-demo` (`companyName`, `portalUrl`, `logoUrl`); optional Twilio number (`tenantNumbers`) and Stripe TEST keys (`sundial/stripe.tenants`).
- [ ] Dry run (`node scripts/seed-demo-tenant.mjs`), read the summary, then `--apply`; back up `migration/demo/id-map.json` afterwards.
- [ ] Incremental cache sync once after seeding (the command the script prints).
- [ ] Before each demo: `node scripts/seed-demo-tenant.mjs --freshen --apply`.
- [ ] Known limits: roofing jobs all sit in `Stage 1` until the roofing-revamp stages are deployed; the budget calculator treats every demo deal as a dealer deal (`INTERNAL_SALES_COMPANY` is `Harmon Solar` in `budgetCalc.js`) and `Commission_Redline_PPW__c` is an org-wide formula with Harmon's table (hidden in the demo portal); demo records consume numbers from the shared `SOL-` / `EST-` / `SVC-` / `SC-` sequences.

## Primary-tenant rule: guards for a second tenant on the shared Lambdas (D-078) — BUILT, NOT DEPLOYED (2026-09-29, branch `feature/primary-tenant-guards`)

Nothing here is needed for Harmon to keep working; all of it must be live BEFORE the demo tenant's first user signs in. Tim's steps, in order:

- [x] Built: `lib/tenant-guard.js`, `lib/tenant-settings.js`, the guards, the narrowed fallbacks, per-tenant addresses + name, the cross-tenant login refusal, `tenant.slug` on `/auth/me`. Suite 1181 green; all 23 functions bundle. Review fixes 2026-09-30 (PROGRESS.md): suite 1190.
- [ ] (1) Confirm in Salesforce that Harmon's `Sundial_Tenant__c.Name` is exactly `harmon` (it is the key of `sundial/stripe.tenants` and `sundial/brand`, so it should be) — the whole rule keys on that slug. If it is anything else, set `SUNDIAL_PRIMARY_TENANT` on every Lambda below BEFORE deploying. **Never rename it afterwards** without doing the same and re-keying the per-slug secret blocks: a renamed tenant silently loses its integrations.
- [ ] (2) Confirm `PORTAL_BASE_URL` on `sundial-auth-proxy` is unset or exactly `https://sundial.harmonelectric.net` — forgot-password treats a request from that origin as Harmon's and leaves it untouched.
- [ ] (3) PowerShell, from the repo root, one command at a time (each waits for the update to settle). Every function whose bundle includes a changed file — no others need it (nineteen since 2026-09-30: the demo portal's domain was added to the CORS allowlist, which pulls in every Lambda a browser calls; `sundial-lead-intake` also bundles `lib/http.js` but is a webhook no browser calls, so it is left out):
  - [ ] `.\deploy.ps1 sundial-acumatica-budget-push`
  - [ ] `.\deploy.ps1 sundial-acumatica-push`
  - [ ] `.\deploy.ps1 sundial-aurora-push`
  - [ ] `.\deploy.ps1 sundial-auth-proxy`
  - [ ] `.\deploy.ps1 sundial-budget`
  - [ ] `.\deploy.ps1 sundial-comment-notify`
  - [ ] `.\deploy.ps1 sundial-delete-file`
  - [ ] `.\deploy.ps1 sundial-list-files`
  - [ ] `.\deploy.ps1 sundial-list-related-files`
  - [ ] `.\deploy.ps1 sundial-notify`
  - [ ] `.\deploy.ps1 sundial-service-board`
  - [ ] `.\deploy.ps1 sundial-service-estimate`
  - [ ] `.\deploy.ps1 sundial-service-public`
  - [ ] `.\deploy.ps1 sundial-sf-query`
  - [ ] `.\deploy.ps1 sundial-sf-update`
  - [ ] `.\deploy.ps1 sundial-sms`
  - [ ] `.\deploy.ps1 sundial-upload-file`
  - [ ] `.\deploy.ps1 sundial-user-admin`
  - [ ] `.\deploy.ps1 sundial-welcome-call`
- [ ] (4) Harmon smoke test after the deploys (ZZ test users / records only): sign in (`/auth/me` now shows `tenant.slug: "harmon"`); Forgot password from the portal → the email links to `sundial.harmonelectric.net`; Manage Users → resend an invite to a ZZ user; send a text from a ZZ job; an @-mention on the ZZ test customer → the email link opens the record.
- [ ] (5) For the demo tenant, Secrets Manager `sundial/brand` → add a block `"conops-demo": { "companyName": "Constructive Operations", "portalUrl": "https://sundial.constructiveoperations.com" }` (add `"publicUrl"` only if customer pages live on a different origin). No deploy; re-read within 5 minutes.
- [ ] (6) Only if the demo should text: a dedicated Twilio number → `sundial/twilio` `"tenantNumbers": { "conops-demo": "+1…" }` + that number's inbound webhook (`docs/integrations/sms-twilio.md`). Only if it should take payments: `sundial/stripe` `tenants["conops-demo"]` with TEST keys. Do **not** set any `SUNDIAL_<NAME>_TENANTS`.

Follow-ups:
- [~] **Pending invites slip past the cross-tenant refusal.** Supabase re-issues an invite for an unconfirmed login instead of answering "already registered", so inviting an email that has a PENDING invite in another tenant still links one login to two tenants. **Closed 2026-09-30 for a non-primary caller** (the demo tenant is refused with `409 EMAIL_IN_USE_OTHER_TENANT` when another tenant has a user record with that email — create and resend). **Still open from Harmon's side, on purpose** (its create path keeps its single query): Harmon inviting an address that has an UNACCEPTED invite in the demo tenant. Keep using addresses for demo users that are not Harmon users (plus-addresses).
- [ ] **Frontend:** compare `/auth/me` `tenant.slug` with `clientConfig.tenantId` and sign out on a mismatch (a login works at either portal until then).
- [ ] **Check the org:** the welcome-call trigger Flow, stage-based email alerts, the D-019 mirror Flow and the budget-recalc Flow are not tenant-filtered by this change.
- [ ] A reset asked for from Harmon's own login page links to Harmon's portal whoever asks; close it only if a non-Harmon user could plausibly be sent there.

## TCD lead webhook + daily report (D-077) — BUILT, NOT DEPLOYED (2026-09-29, branch `feature/tcd-lead-intake`)

Runbook `docs/integrations/tcd-leads.md`. Tim's steps, in order:

- [x] (1) Salesforce Setup → Object Manager → Customer → Fields: `TCD` on `Lead_Source__c` and the **`Contact_Disposition__c`** picklist (Contacted, No Answer, Left Voicemail, Wrong Number, Not Interested, Do Not Contact) — both confirmed visible to the integration user by describe, 2026-09-29. **No `Appointment_Disposition__c`**: the report uses the existing `Appointment_Outcome__c`.
- [ ] (2) Secrets Manager → Store a new secret → Other type → **Plaintext** tab → paste `{"tcd":{"token":"<the slug you handed TCD>","tenant":"harmon"}}` → name **`sundial/lead-webhooks`**
- [ ] (3) Lambda console → Create function **`sundial-lead-intake`** (Node 22.x, arm64, `index.handler`, role `sundial-lambda-execution-role`, 30 s, 256 MB) → Configuration → Environment variables → add `EMAIL_FROM`, `EMAIL_REPLY_TO`, `EMAIL_CONFIG_SET`, `SES_REGION` (copy the values from `sundial-service-estimate`), `TCD_REPORT_TO = ryan@thecooldown.com`, `TCD_REPORT_BCC = <a Harmon inbox>`, `TCD_REPORT_SINCE = 2026-09-29`
- [ ] (4) PowerShell `.\deploy.ps1 sundial-lead-intake` then `.\scripts\wire-lead-intake.ps1`. Answer **y** to the prod deploy: that is also what ENABLES the 6 AM report (the rule is created disabled; a "no" prints the enable command)
- [ ] (5) Test the intake from PowerShell: `Invoke-RestMethod -Method Post -ContentType "application/json" -Uri "<the URL>" -Body '{"first_name":"ZZ","last_name":"TCD TEST","address1":"1 Test St","city":"Phoenix","state":"AZ","zip_code":"85001","email":"tmurphy5213+tcd@gmail.com","phone":"6025550100"}'` → expect `{ ok: true, id: … }`, the record in Sales under Lead with source TCD; send the same body again → `duplicate: true`
- [ ] (6) Lambda → Test → `{ "report": "tcd", "dryRun": true }` → read the CSV in the response; then `{ "report": "tcd" }` → the email arrives at the BCC address. The ZZ TCD TEST lead from step (5) is NOT in the CSV, by design (test records are excluded)
- [ ] (7) Tell TCD they can send their test payload; delete the ZZ record after

Follow-ups:
- [ ] Switch `sundial-sf-query` and `sundial-cache-sync` to `lib/cache-row.js` (delete their copies) the next time each is deployed for its own reasons; `lib/cache-row.test.js` guards the copies until then
- [ ] If duplicate TCD leads appear from same-second retries, replace the read-then-create with an upsert on an external id

## Commission burden: internal rep re-included (D-071) — BUILT, NOT DEPLOYED (2026-09-08)

Branch `fix/sept-integration-tweaks`, part 3 of 3. budgetCalc 210 checks + suite 828 green.

- [x] **Burden = rate × (mgmt + setter + INTERNAL rep)**, partially reversing D21. Principle recorded: **burden follows payroll, and only payroll** — internal reps are paid through payroll (D16), external reps by a dealer PO. Term is `internalComm`, reusing the existing routing rather than re-deriving `isInternal`.
- [x] **D21 comment block updated, not deleted** — it now carries all three rulings (D19 Stage 2 → D21 → D-071) and the reason the answer moved, so the next reader sees the history rather than just the current formula.
- [x] **External unchanged by construction**, and asserted: the HOLLAND fixture's 415.50 does not move. Its header now says outright that it is blind to which burden rule is in force.
- [x] **Traced downstream**: J12 → J13 → J29 / N10 → N14 → both GP percentages, plus Commission_PPW / Cost_PPW_With_Commission, with a test asserting fields agree with cells and that `BURDENEXR · RESIDENTAL` (labor burden) did not move.
- [x] **`BURDENEXR · SALESCOMM` mapping note corrected** in `sundial-acumatica-budget-push` — the line reads `Commission_Burden_Amt__c` directly so no arithmetic changed, but the note stated D21's rule.
- [ ] **TIM: deploy** `.\deploy.ps1 sundial-budget`. (Parts 1 and 2 deploy `sundial-acumatica-push` and `sundial-acumatica-budget-push`; all three are independent, but the whole branch is one release.)
- [ ] **⚠️ HARMON/TIM: every already-pushed INTERNAL job has a stale Acumatica budget.** Nothing recalculates on its own — those projects keep the D21 burden until re-pushed. Before re-pushing, decide with Harmon whether prior jobs are repriced at all or only new ones are: the change is large (0.75 × the internal rep amount, ~10.5k on a 14k commission), and re-pushing also moves each job's commission POs.
- [ ] **TIM: find the affected jobs.** `Sundial_Solar__c` where the deal routes internal (`Sales_Company_Harmon_Solar_or_Third__c = 'Harmon Solar'`) and `Budget_Push_Status__c = 'Pushed'`. No script written — the count and the repricing decision come first.
- [ ] **Sanity-check the magnitude before the first live internal push.** On the fixture job, burden goes 415.50 → 10,939.50. That is expected under the redline model (the internal rep term dominates), but it is a big enough number that it should be confirmed against a real internal job rather than assumed from the worked example.

## Acumatica budget-push Stage E: JOBTYPE + PM refresh — BUILT, NOT DEPLOYED (2026-09-08)

Branch `fix/sept-integration-tweaks`, part 2 of 3. Suite 828 green.

- [x] **A — JOBTYPE on every budget push**, as the shared `JOBTYPE_VALUE` (`RS`), verified by re-read. The old "inference is not authority" exclusion rested on JOBTYPE tracking RS vs RSDC; it does not, so the comment now cites the ruling (D31 / D-067).
- [x] **B — project manager refreshed on every push** from `Project_Manager__c` via the shared map. Catches managers assigned after creation, which Layer-1 structurally cannot. ⚠️ Refreshes, **never clears**: blank / unmapped / two-mapped all omit `ProjectProperties` entirely.
- [x] **Both ride the same `Project` PUT and the same verifying re-read.** `$expand` now names `ProjectProperties` on both reads — without it the object is absent and every successful write would verify as a failure.
- [x] **Shared definitions moved to `lib/`** — `JOBTYPE_*` into `acumatica-attributes.js`, `normalizePicklist` + PM map + resolver into the new `acumatica-project-manager.js`. Both Lambdas import; no duplicate literals.
- [x] **Fixed a latent bug found while building this**: the `unverified` return spread `...check` after `ok: false`, so a failed manager write with passing attributes would have reported a clean sync.
- [x] **`Project_Manager__c` added to `attributeFieldNames()`** so the worker SELECTs it — missing, it reads `undefined` and the refresh silently becomes a no-op.
- [ ] **TIM: deploy** `.\deploy.ps1 sundial-acumatica-budget-push` **and** `.\deploy.ps1 sundial-acumatica-push` together — they now share `lib/acumatica-project-manager.js` and the JOBTYPE constants, and each bundle carries its own copy of lib. Deploying one alone is not wrong, but they should not drift.
- [ ] **TIM: on the first live push, check `Budget_Push_Error__c`.** An unmapped project manager is expected to be *common*, not rare (3,815 of 4,494 Solar records carry a PM; nine of eleven distinct values are retired names). If the note is noisier than useful, the fix is to map the remaining names, not to silence the warning.
- [ ] **HARMON: decide whether the retired PM names need Acumatica employees.** `Breana Evans` (683 records), `Selena Bribiescas` (239), `Jessica Patrick` (91), `Jose Gomez` (81), `Kalvin Pachote` (69), `Brian Lechliter #2` (23), `Justin Preston` (15), `Leanna Mayer` (10), `Ben Wollschlager` (2). Until they are mapped, those jobs keep whatever manager Acumatica already holds.
- [ ] **Open, deliberately not decided here: should the attribute-only path back-fill JOBTYPE on legacy projects?** It abstains today (D-061 scope), and a test pins that. Worth asking Harmon whether legacy projects want it; it is a one-line change once someone decides.

## Acumatica Layer-1 September tweaks — BUILT, NOT DEPLOYED (2026-09-08)

Branch `fix/sept-integration-tweaks`, part 1 of 3. All field names and value formats read
off the LIVE tenant first (GETs only). Suite 809 green.

- [x] **A — customer address at create.** `Street__c`/`City__c`/`State__c`/`Postal_Code__c` → `MainContact.Address`; `Country` always `"US"`; state validated as a two-letter code, unrecognised → `AZ` + warning. Omit-empty, NEW customers only.
- [x] **B — parent account by financing partner** → `ParentRecord`. Participate (both) → `C001310754`, Lightreach → `C001308357`, Credit Human → `01868`; Cash/blank → none, silent; anything else → none + warning. ⚠️ Matching folds dashes — the live picklist has an EN DASH in `Participate Prepaid Lease – Cash`.
- [x] **C — project manager + JOBTYPE.** `Project_Manager__c` (a MULTIPICKLIST) → `ProjectProperties.ProjectManager` as an EmployeeID (`E00675` / `E01177`); exactly one distinct match wins. `JOBTYPE = RS` on every project, both templates — the Combo's ValueID, **not** the label. Verified by re-read.
- [x] **D — RSDC-on-non-DC diagnosis: no code defect.** 29/35 RSDC projects trace to a `"Yes"` customer, 5 were hand-created with no Salesforce project id, and R261088 is two customer records sharing one `Acumatica_Project_ID__c`. Evidence in `docs/integrations/acumatica-budget-rework-v2.md` §8.
- [x] **The create is now logged.** One INFO line per create with template + the raw DC field value + JOBTYPE + verification + PM + parent account. The premise that these were already logged was wrong; that is why D took a live-system join to answer.
- [ ] **TIM: deploy** `.\deploy.ps1 sundial-acumatica-push` when you are ready. Nothing else in the batch depends on it.
- [ ] **TIM: watch the first live create** in CloudWatch for the new `acumatica-push CREATED` line — specifically `attributesVerified=true`. `ProjectProperties.ProjectManager` and `ParentRecord` on a CREATE are the two shapes that could not be proven by write, because the secret points at LIVE and the probe was read-only.
- [ ] **HARMON (data, not code): two duplicate "Jesus Barron" customers** (`a1P7y00000ATfdOEAT` and `a1P7y00000AlKC1EAN`) both carry `Acumatica_Project_ID__c = R261088`. Whichever is wrong should be cleared, or the next push re-PUTs a project that belongs to the other record.
- [ ] **HARMON (data): five RSDC projects Salesforce does not know about** — R261075 (Gary Muehlenkamp), R261087 (Andre'a Clark), R261092 (Melvin Orantes Magana), R261094 (Elijah Johnson), R261095 (Brenda Klick). Four of the five people exist as customers with a null `Acumatica_Project_ID__c`; pushing one of those today would create a SECOND Acumatica project for the same job.
- [ ] **Consider: uniqueness on `Acumatica_Project_ID__c`.** A duplicate is what made a correct template selection look like a bug for a fortnight. Cheap to add, and it would have prevented the whole investigation.

## Phase 2 — Service module build (D-072) — objects DEPLOYED 2026-09-10; estimate Lambda built

- [x] **Salesforce + Supabase + registries deployed (Tim, 9/9–9/10):** 7 objects (Check Only → deploy, `Restrict` on required lookups), permission set assigned, 7 cache tables applied, `sundial-sf-query` / `sundial-sf-update` / `sundial-cache-sync` redeployed. Generator: `scripts/gen-service-objects.py` (flag `--no-commercial`); `scripts/zip-package.mjs` handles whole-object packages. Walkthrough: `salesforce/service-objects/DEPLOY-WALKTHROUGH.md`.
- [x] **`lambdas/sundial-service-estimate/` built** — 17 routes (estimates, lines, templates, send/approve/decline, create-job, quick-create jobs, price-book create/edit/new-version/deactivate), customer select-or-create with duplicate guard + `Requested_Project_Types__c` tagging, totals math, 24/24 tests; `lib/access.js` + 4 `service.*` actions (162/162). Docs: `docs/api-endpoints.md` Service section.
- [x] **Activity tracker + editable lines (Tim, 9/11; D-072 amendment 2)** — `lib/service-activity.js` + `sql/sundial_service_activity.sql`; every estimate-Lambda route logs event/actor/timestamp/old→new; `sundial-sf-update` logs generic PATCH/POST on service keys (pre-reads old values); `GET /service/jobs/{id}/activity` + `/service/estimates/{id}/activity`; pre-job estimate rows re-keyed at Create Job. Line edits after add confirmed (already routed); money edits to an Approved line → Proposed (`needsReapproval`). Tests 24/24, access 162/162.
- [ ] **TIM: stand up the Lambda + routes** — (1) Supabase SQL Editor: run `sql/sundial_service_activity.sql` (new table; optional: Database → Replication → add it for Realtime); (2) Lambda console → Create function `sundial-service-estimate`, same runtime/architecture/execution role/timeout/memory as `sundial-sf-update` (copy its configuration; no env vars needed); (3) `.\deploy.ps1 sundial-service-estimate`; (4) `.\deploy.ps1 sundial-sf-update` (activity logging on generic PATCH/POST); (5) `.\scripts\wire-service-estimate-routes.ps1` (creates the routes incl. the two activity GETs; prompts before the prod API deploy); (6) `npm test` on Windows; (7) commit on the feature branch.
- [ ] **TIM: XFiles Pro** for `Sundial_Service_Job__c`, `Sundial_Service_Call__c`, `Sundial_Estimate__c` if not done during the walkthrough.
- [ ] **Get from Tim/Harmon:** estimate validity days (code default 30); quick-create default template + its lines (Paige); Lead & Source defaults (`Stage__c` / `Status__c` / `Lead_Source__c`) for a service-originated customer; labor-vs-material tax treatment (Heather); price-book categories + item codes from the HCP export (Beth).
- [x] **Portal — Service module screens (harmon-crm, 2026-09-11):** Jobs / Estimates / Price Book lists with search + filters, New Estimate + New Job popup (customer select-or-create with the duplicate prompt, template pick, job basics), the estimate editor (editable line grid, price-book typeahead, ad-hoc lines, add-from-template, pricing panel, totals, **Preview** read-only document, Send / Mark approved / Declined / Create job, activity feed), the job page (status + editable facts through `PATCH /sf/job`, estimate summary card with Open / Preview, activity feed), templates managed from the Estimates list. `tsc` clean, vite build clean, 99/99 portal tests.
- [x] **Backend — `GET /service/estimates/{id}/preview`** + `lib/estimate-document.js` (one renderer for preview / hosted page / PDF / email — Tim's "see the final product before sending"). Wire script now also creates the two activity GETs (they were missing from the first run — re-run it). Tests 26/26.
- [ ] **TIM:** `.\deploy.ps1 sundial-service-estimate` → `.\scripts\wire-service-estimate-routes.ps1` (adds preview + activity routes; idempotent) → in harmon-crm: `npm run build`, commit, push `main` (Vercel deploys).
- [ ] **Get from Harmon for the document:** company identity block (legal name per entity, ROC numbers, address, phone, email), the re-hosted T&C link, the Service Club footer blurb, logo — `DEFAULT_BRAND` in `lib/estimate-document.js` lists the slots.
- [x] **Send delivery + the customer's hosted estimate page (2026-09-11, D-072.7):** `/send` now builds the link (`SERVICE_PUBLIC_BASE_URL` + `/estimate/{token}`) and emails it through `lib/email.js` (SES), reporting `delivery: email | recorded` + `deliveryDetail` so a non-send is visible, never silent. New Lambda `lambdas/sundial-service-public` — `GET /public/estimates/{token}` (marks Viewed, renders customer mode), `POST …/accept { name }` (Approved / Online, Proposed lines → Approved, idempotent), `POST …/decline`; 404 unknown, 410 expired, tenant read from the estimate. `scripts/wire-service-public-routes.ps1`. Portal: `/estimate/:token` (public, sandboxed iframe, approve-with-name / decline, expired + approved states), Send toast now says emailed-to-whom or why-not, "Copy customer link" on the estimate page. Tests: estimate 27, public 5, portal 102.
- [ ] **TIM: stand up the public page** — (1) Lambda console → Create function **`sundial-service-public`**, same runtime / architecture / execution role / timeout / memory as `sundial-sf-update`; env var `SERVICE_BRAND_NAME = Harmon Electric`; (2) on **`sundial-service-estimate`** add env vars `SERVICE_PUBLIC_BASE_URL` (the portal's URL, no trailing slash), `EMAIL_FROM`, `EMAIL_REPLY_TO`, `SES_REGION`, `EMAIL_CONFIG_SET` (same values as `sundial-aurora-push`); (3) `.\deploy.ps1 sundial-service-estimate` and `.\deploy.ps1 sundial-service-public`; (4) `.\scripts\wire-service-public-routes.ps1`; (5) harmon-crm `npm run build`, commit, push `main`; (6) test with the ZZ test customer only: Send from an estimate → open the link from the toast / Copy customer link → approve with a name → the estimate shows Approved (Online) and the activity feed shows `Customer: <name>`.
- [x] **Estimate PDF + Files tab on the service objects (2026-09-11, D-072 amendment 3):** `lib/estimate-document.js` split into `buildEstimateModel()` + the HTML painter; new `lib/estimate-pdf.js` (pdf-lib) paints the same model. Every `/send` writes `SUNDIAL/{estimateId}/estimate-v{n}.pdf`, registers the metadata row, records `Version_Log__c[].pdfKey`, attaches the PDF to the customer email (`lib/email.js` gained `attachments` via `Content.Simple.Attachments` — still `ses:SendEmail`), returns `pdfKey`/`pdfUrl`; the public GET returns `pdfUrl` for the viewed version. `lib/file-access.js` allowlist + `lib/access.js` action rows for `estimate` / `job` / `servicecall` — and for `roofing` / `po`, which had never had rows (their Files tabs were 403 for everyone); a test now pins allowlist ↔ actions. Tests: estimate 27, public 5, pdf 3, access 164.
- [ ] **TIM: deploy this increment** — (0) `.\deploy.ps1 sundial-auth-proxy` **first** — it bakes in its own copy of `lib/access.js`, and the one deployed in August has no service keys, so `/auth/me` reports no `job` module and the portal hides the Service tab (2026-09-11 — "the tab disappeared"). **Rule: any change to `lib/access.js` means redeploying `sundial-auth-proxy` too**, because it is the Lambda that tells the portal what to show; (1) `npm install` (pulls `pdf-lib`; commit the updated `package-lock.json`); (2) `npm test`; (3) `.\deploy.ps1` for **five** functions: `sundial-service-estimate`, `sundial-service-public`, `sundial-list-files`, `sundial-upload-file`, `sundial-delete-file` (the last three only pick up the new allowlist/action rows — no new routes, nothing to wire); optionally `sundial-list-related-files` for the same reason; (4) harmon-crm: `npm run build`, commit, push `main`; (5) test with the ZZ customer: Send → the email arrives with `EST-xxxx-v1.pdf` attached, the estimate page's Files panel shows `estimate-v1.pdf`, the customer page shows *Download PDF*; open a Roofing project's Files tab — it should list instead of erroring.
- [x] **Service calls + the dispatch board (2026-09-11, D-072 amendment 4):** new Lambda `lambdas/sundial-service-board` — `GET /service/board` (techs + calls in a window + the unscheduled tray, always fresh), `GET/POST /service/jobs/{id}/calls`, `PATCH /service/calls/{id}` (move / reassign / progress / notes, `baseModstamp` → 409 `CALL_CONFLICT`, started calls can't move), `POST /service/calls/{id}/cancel` (reason required). Job status follows the calls in `settleJobStatus`. Activity rows (`service_call_created | updated | cancelled` + `job_updated`), cache stale flags, Realtime broadcast on `tenant:{id}:sundial_service:list`, per-action customer email (SES) with the window. `lib/access.js` actions `service.board.read`, `service.call.write`. `scripts/wire-service-board-routes.ps1`. Tests 6/6. Portal: `/service/dispatch` (day board: tech columns, tray drag-drop, drag to move, click for progress / reschedule / cancel, Realtime + focus refetch), Dispatch tab, job page **Service calls** card; 3 render tests, 105/105.
- [ ] **TIM: stand up the board** — (1) Lambda console → Create function **`sundial-service-board`** (same runtime / architecture / role / timeout / memory as `sundial-sf-update`); env vars `SERVICE_BRAND_NAME = Harmon Electric`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `SES_REGION`, `EMAIL_CONFIG_SET` (same values as the estimate Lambda); `SERVICE_TIMEZONE` only if not Phoenix; (2) `npm test`; (3) `.\deploy.ps1 sundial-service-board` **and** `.\deploy.ps1 sundial-auth-proxy` (two new action rows — the proxy bakes in `lib/access.js`); (4) `.\scripts\wire-service-board-routes.ps1`; (5) Supabase → Database → Replication is NOT needed (broadcast, not postgres_changes) — but the Realtime broadcast HTTP endpoint must be enabled on the project (it is, `lib/realtime.js` already uses it for Welcome Call); (6) harmon-crm `npm run build`, commit, push `main`; (7) test with the ZZ customer: create a job → Service → Dispatch → drag it onto a tech → Schedule → the block appears, the job shows Scheduled, the email arrives; drag the block to another tech; click it → In Progress → Complete → the job shows Awaiting Office Review. Open two browser tabs on the board and move a block in one — the other refreshes.
- [x] **First live-test fixes (2026-09-11):** CORS `Allow-Methods` gains PATCH/PUT in `lib/http.js` (the "Save failed." toast on tax / markup / discount edits — the preflight was refused); `PATCH …/lines/{lineId} { priceBookItemId }` links an ad-hoc line to an active item (`linkLineToItem`); board window cap 31 → 42 days for the month grid; `zz-tech-2` / `zz-tech-3` fixtures (Technician + Service department). Portal: price-book typeahead "Create … as a new item", ad-hoc line "Save to price book" / "Add & save to book" (the item popup prefilled from the line, then the line is linked), dispatch board Day / **Week (default)** / Month with drag-drop in every view + tech filter. Tests: estimate 28, board 6, portal 109.
- [x] ~~TIM: deploy the fixes~~ — folded into the deploy step below (same Lambdas).
- [x] **Invoices + payments (2026-09-11, D-072 amendment 5):** `invoice.js` inside `sundial-service-estimate` — issue (estimate lines frozen, `-2` reissue, deposits back-filled, estimate locked, job Invoiced/Paid, PDF in the job folder), record payment (check / ACH / remittance / refund), send (fresh PDF, receipt once paid, partner address), void (reason, payments kept, estimate reopens, job Ready to Bill); `settleMoney()` owns Paid_Amount / statuses. Action `service.invoice.write`. Portal: job page Invoice card + Record-payment dialog + Invoices tab. Tests: estimate 31, portal 112.
- [x] **Street View on the job page (2026-09-11, the 9/9 ask):** `GET /service/jobs/{id}/street-view` (key in Secrets Manager `sundial/google-maps`, fetched once, cached in S3, remembered on the job); `StreetViewCard` on the job page.
- [ ] **TIM: deploy this increment** — (1) `npm test`; (2) `.\deploy.ps1 sundial-service-estimate` (CORS fix + line link + invoices + street view), `.\deploy.ps1 sundial-service-board` (CORS fix + 42-day window), `.\deploy.ps1 sundial-auth-proxy` (new action `service.invoice.write` — the proxy bakes in `lib/access.js`); (3) `.\scripts\wire-service-estimate-routes.ps1` (adds the invoice + street-view routes; idempotent; prompts before the prod deploy); (4) `node scripts/seed-access-test-fixtures.mjs --apply --users-only` (the two extra techs); (5) **Google key:** Google Cloud Console → a project → APIs & Services → enable **Street View Static API** → Credentials → Create API key → restrict it to that one API (no referrer restriction needed; it is server-side) → Secrets Manager → Store a new secret → *Other type*, key `apiKey` = the key, name **`sundial/google-maps`** (plaintext `{"apiKey":"…"}`) → confirm the estimate Lambda's role can read it (it reads `sundial/*` today); (6) harmon-crm: `npm run build`, commit, push `main`; (7) test with the ZZ customer: job → Invoice card → Issue → Record payment (check) → Paid; Void with a reason → Issue again → `SVC-xxxxx-2`; Invoices tab lists it; the Street view card shows the house (or "not set up yet" until step 5).
- [x] **Labor billing, "schedule later" calls, price-book filters, Communications + texting (2026-09-15, D-072 amendment 6):** HCP price book → `salesforce/pricebook-import/` (DataLoader upsert on `HCP_Id__c`); field delta `salesforce/service-delta-2026-09-15/` + `sql/2026-09-15_service_delta.sql`; `labor.js` (`GET/POST /service/jobs/{id}/labor`, `POST /service/labor/default-rate`); board `Unscheduled` calls (`unscheduled: true`, `unscheduledCalls` tray); item `jobType` / `serviceType`; invoice prints the job's `Customer_Summary__c`; new `lambdas/sundial-sms` (Twilio; `sql/sundial_sms_messages.sql`; `scripts/wire-sms-routes.ps1`; `docs/integrations/sms-twilio.md`); `service.sms.send`; comment-notify link map gains `job`. Portal: Labor billing card, Schedule-later + tray call cards, Price Book filters + item fields, Summary of work, collapsed Activity log, **Communications** panel (notes + texts + selected events). Tests: estimate 33, board 7, sms 13; portal 121.
- [ ] **TIM: deploy this increment** — (1) Salesforce: deploy `salesforce/service-delta-2026-09-15/` (zip → Workbench Check Only → deploy; `DEPLOY-WALKTHROUGH.md` "Delta 2026-09-15"); (2) Supabase SQL editor: `sql/2026-09-15_service_delta.sql`, then `sql/sundial_sms_messages.sql`; (3) DataLoader: upsert `salesforce/pricebook-import/Sundial_Price_Book_Item__c.csv` on `HCP_Id__c` with the `.sdl` mapping (README); (4) `npm test`; (5) `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-service-board`, `.\deploy.ps1 sundial-auth-proxy` (new action `service.sms.send`), `.\deploy.ps1 sundial-comment-notify` (job links in mention emails); (6) `.\scripts\wire-service-estimate-routes.ps1` (labor routes; idempotent); (7) **texting:** Secrets Manager `sundial/twilio` `{ accountSid, authToken, fromNumber, "defaultTenant": "harmon" }` → Lambda console → Create function **`sundial-sms`** (same runtime / role / arch / timeout as `sundial-service-board`; env `SMS_WEBHOOK_BASE = https://5sktfwldh1.execute-api.us-west-1.amazonaws.com/prod`) → `.\deploy.ps1 sundial-sms` → `.\scripts\wire-sms-routes.ps1` → Twilio console: the number's "A message comes in" webhook = `POST …/prod/sms/inbound`; (8) harmon-crm `npm run build`, commit, push `main`; (9) test with the ZZ job and your own mobile: Communications → Text customer → reply from the phone → it appears on the job; job page → Schedule → "Schedule later" → Dispatch tray → drag it onto a day; complete a call → Labor billing → tick Bill → Save → the estimate shows the Time line; Price Book → filters.
- [x] **The technician app (2026-09-16, D-072 amendment 7):** `lib/access.js` scope `tech` + `service.tech.self`; `sundial-service-board/tech.js` (`/service/tech/day`, `/calls/{id}`, `/status` clock engine + "on my way" text + geofence/lazy geocode, `/notes`, `/checklist`, `/photos` presign + confirm, `/price-book`); `POST /service/tech/calls/{id}/estimate-lines` in the estimate Lambda; `lib/sms-send.js` extracted (sundial-sms uses it); `lib/twilio.js` moved from the sms folder; `settleJobStatus` gains `reopened`; `scripts/wire-service-tech-routes.ps1`; `docs/pwa-architecture.md`. Portal: `/tech` (TechLayout, Today, Call page: buttons / clock / checklist / notes / photos / estimate + add / other techs), offline queue with tap-time replay + IndexedDB photo store, manifest + shell service worker + icons, Technician redirect. Tests: board 14, estimate 34, sms 14, access 165; portal 137.
- [ ] **TIM: deploy the tech app** — (1) `npm test`; (2) `.\deploy.ps1 sundial-service-board`, `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-sms`, `.\deploy.ps1 sundial-auth-proxy` (new scope `tech` in `lib/access.js`); (3) Google Cloud → the `sundial/google-maps` key's project → APIs & Services → enable **Geocoding API** → Credentials → the key → API restrictions: add Geocoding API; (4) Lambda console → `sundial-service-board` → Configuration → Environment variables → optional `SERVICE_GEOFENCE_METERS` (250) and `SERVICE_SHOP_LATLNG` (the shop, `lat,lng`); confirm the board's role has `s3:PutObject` + `s3:ListBucket` on `sfsolproj` (same as `sundial-upload-file`); (5) `.\scripts\wire-service-tech-routes.ps1`; (6) harmon-crm: `npm run build`, commit, push `main`; (7) on a phone: sign in as `zz-tech-2`, open `/tech`, Add to Home Screen; on the ZZ job scheduled to that tech: On my way (your mobile as the customer number) → Clock in → note → photo → tick the two items → Complete; airplane mode: add a note, tick an item, back online → "Sent 2 queued updates"; the dispatch board shows the statuses move.
- [x] **Tech app round 2 (2026-09-16, Tim's first-day notes):** `service.tech.read` + read-only `/service/tech/{jobs,estimates,customers}[/{id}]`; sms thread / job activity reads accept it; `service.sms.send` for techs; `/sf/users` for a tech; `assertAction` takes a list; `sql/sundial_access_p10_tech_scope.sql` (comments RLS learns `tech`); wire script re-run. Portal: 5-slot menu + More sheet, Jobs / Estimates / Customers lists + records, the office's Communications panel on the job and visit pages, camera + library photo buttons, session recovery on resume. Tests: board 15, access 165, estimate 34, sms 14; portal 140.
- [ ] **TIM: deploy round 2** — (1) `npm test`; (2) `.\deploy.ps1 sundial-service-board`, `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-sms`, `.\deploy.ps1 sundial-auth-proxy`, `.\deploy.ps1 sundial-sf-query` (the user directory for techs), `.\deploy.ps1 sundial-comment-notify` (shares `lib/access-enforce.js`); (3) `.\scripts\wire-service-tech-routes.ps1` (adds the three list routes); (4) Supabase SQL editor: `sql/sundial_access_p10_tech_scope.sql`, then its V1–V3 checks; (5) Supabase → Authentication → Sessions: JWT expiry **86400**; confirm "Single session per user", "Time-box user sessions" and "Inactivity timeout" are OFF; (6) harmon-crm `npm run build`, commit, push `main`; (7) on the phone as `zz-tech-2`: Jobs → search the ZZ job → open it → Communications → @-tag yourself → the mention email arrives; Customers → search; a visit → Choose from library.
- [x] **Time corrections on the board (2026-09-17):** `GET/POST /service/calls/{id}/clock` — the office edits / closes / removes / adds intervals with a reason; every change stamped onto the log, removed rows kept flagged, actuals + duration re-derived, `complete: true` finishes the call; the board's own status menu now moves the same clock. Portal: "Fix time" on the call dialog with History. Tests: board 17, portal 143.
- [ ] **TIM: deploy the time corrections** — (1) `npm test`; (2) `.\deploy.ps1 sundial-service-board`; (3) `.\scripts\wire-service-board-routes.ps1` (adds `/service/calls/{id}/clock`; prompts before the prod deploy); (4) harmon-crm: push `main`; (5) on the ZZ job: as `zz-tech-2` clock in on the phone and leave it; on the board open the call → Fix time → give it an end, a reason, tick Complete → Save; the call shows Complete with the minutes, the phone's visit page shows the clock idle, the job's Activity shows "Time corrected by the office".
- [x] **Addresses + related jobs + job photos/files + GPS (2026-09-18):** service address editable on the job (geocode + Street View reset) and the estimate (`address` patchable); Service Jobs (+ Roofing on) in the customer's related-records bar, empty groups hidden, Commercial noted for Phase 3; one photo folder per job read by the office (`GET/POST /service/jobs/{id}/photos[/confirm]`, `JobPhotosCard`) and the tech app (`GET /service/tech/jobs/{id}/photos`, read-only) + the job's Files in the tech app (`GET /service/tech/jobs/{id}/files`); GPS map links on Fix time rows. Tests: board 19, portal 154.
- [ ] **TIM: deploy 2026-09-18** — (1) `npm test`; (2) `.\deploy.ps1 sundial-service-estimate` and `.\deploy.ps1 sundial-service-board`; (3) `.\scripts\wire-service-tech-routes.ps1` (adds the five photo/file routes; prompts before the prod deploy); (4) harmon-crm: push `main`; (5) Tim's SF Flow: `Sundial_Service_Job__c.Address_at_Creation__c` ↔ `Sundial_Estimate__c.Address_at_Creation__c` both ways (guard against the loop: only write when the values differ); (6) on the ZZ job: change the address on the job page → the estimate shows it (Flow) and Street view re-fetches; add a photo from the job page → it appears under "Office" on the phone's job page; open the ZZ customer → "Service Jobs (n)" chips.
- [ ] **Tech app follow-ups:** per-tenant checklist templates (`Checklist_Template_Key__c`); customer-visible photo flag + the photo job report; materials used (price-book pick straight into the job's lines is there; a "used from truck stock" list is not); install-crew mode (Visit_Type Solar/Roofing with project context); a tech map on the board from the GPS fixes. (Push for a new / changed call landed 2026-09-21, D-074.)
- [ ] **Texting follow-ups:** an "Unmatched texts" view (`GET /service/sms/unmatched` exists; the office needs a place to claim them onto a job); board / estimate-send notifications by text (the send path is there); MMS photos into the job folder; Harmon's own number → `tenantNumbers.harmon` when A2P approves.
- [x] **Stripe payments (2026-09-17, D-072 amendment 8):** Checkout on the hosted page (card on file / deposit / balance), `POST /webhooks/stripe/{tenant}` into `settleMoney`, off-session charge (`/charge` + `chargeCard` on issue), refunds mirrored, deferred deposits landed by Create Job, `sundial_stripe_events` ledger. `lib/stripe.js`. Tests: lib 4, public 7, estimate 37; portal 148. Runbook `docs/integrations/stripe.md`.
- [ ] **TIM: stand up Stripe (test mode first)** — follow `docs/integrations/stripe.md` §Setup: (1) restricted key + webhook endpoint (`…/prod/webhooks/stripe/harmon`, the four events) in the Stripe dashboard; (2) Secrets Manager `sundial/stripe` = `{ "tenants": { "harmon": { "secretKey", "webhookSecret" } } }`; (3) Supabase: `sql/sundial_stripe_events.sql`; (4) `.\deploy.ps1 sundial-service-estimate` and `.\deploy.ps1 sundial-service-public`, env `SERVICE_PUBLIC_BASE_URL` on the public Lambda; (5) `.\scripts\wire-service-estimate-routes.ps1` and `.\scripts\wire-service-public-routes.ps1`; (6) portal `main`; (7) the test-mode walkthrough on the ZZ customer with card 4242; then swap in live keys.
- [ ] **Invoice follow-ups:** receipt + photo job report email on payment (Stripe's own receipt is what the customer gets today); `Acumatica_Ref__c` / `Acumatica_Entered_At__c` hand-entry on the Invoices tab (Heather's bridge) and the weekly digest email; receipt + photo job report for customers (the "two send buttons"); partner terms (net days) as tenant config.
- [ ] **Get from Harmon for the board:** which users are techs (set Access Level = Technician, or Default Department = Service, on each — until then every active user is a column); the service day's hours (code: 6a–7p); default call length (code: 2 h); whether "notify the customer" should default on.
- [ ] **Board follow-ups:** FullCalendar Premium (edge-drag resize, week timeline) when the license lands — same API; travel-time hints + tech map (design §8) — the live last-location map of every tech on the board, from the clock's GPS fixes (the per-tap fixes already show on Fix time, 2026-09-18). ~~the tech PWA~~ → built (amendment 7).
- [ ] **Next (Claude):** Stripe SetupIntent / deposit on the accept step when keys arrive; board notify + estimate send by text (Twilio is in); portal detail configs from the three workbooks (harmon-crm); Stripe webhook worker; the customer photo report.
- [ ] Nightly reconcile job (recompute estimate totals from lines; flag drift) — EventBridge schedule, later.

### Stage 1 as originally built (2026-09-02) — SUPERSEDED by the v2 rework above (kept for the record)

All built this session; **nothing deployed yet** — deploy order is in `salesforce/service-objects/README.md`.

- [x] **`salesforce/service-objects/` deploy package** — 4 new objects (`Sundial_Service__c` SVC-#, `Sundial_Service_Visit__c` SC-# "Service Call", `Sundial_Service_Line__c` SL-#, `Sundial_Service_Invoice__c` Text name), 97 fields, + `Sundial_Service_Objects` permission set (90 FLS grants; required fields carry none by SF rule; delete only on Line). Bill-To value is tenant-neutral **"Internal Warranty"**, never "Harmon Warranty". Visit parent lookups deliberately optional in metadata (validation rule ships with workflows build, so migration can bulk-load). XML validated.
- [x] **`scripts/verify-service-schema.mjs`** — parses the package as its own manifest; pre-deploy: which objects exist + whether `Sundial_Commercial__c` resolves (absent ⇒ drop the 2 commercial lookups first); post-deploy: missing fields, type mismatches, integration-user FLS. Read-only.
- [x] **4 cache tables** (`sql/sundial_service*.sql`) — roofing-cache pattern, 93 columns + 24 indexes total; **applied cleanly against a scratch Postgres 16** (syntax proven). Board-window + My-Queue + mark-paid-grid + `billing_reference` search indexes included.
- [x] **Registry code additions** — `service`/`visit`/`serviceline`/`serviceinvoice` in: `sundial-sf-query` (OBJECT_ALLOWLIST, CREATED_DATE_SOURCE, PARENT_FILTER — service→customer, children→ticket; SEARCH_FIELDS incl. `billing_reference`), `sundial-sf-update` (allowlist), `sundial-cache-sync` (both), `lib/access.js` OBJECT_ACCESS (salesScopes **false** — office module; Technician scope comes deliberately with the PWA). All inert until objects + tables exist.
- [x] **`lib/access.test.js` matrix extended** (4 new columns × 6 levels; "service" swapped out of the unknown-keys list) — **144/144 green** run on-device.
- [ ] **TIM: run `npm test` on Windows before deploying.** In the Linux VM, 15 test FILES fail at import with `does not provide an export named …` — **pre-existing at clean HEAD in the VM** (its Node rejects the `exports:` mock.module option shape; your Windows Node accepts it), NOT from this change. Expect green on Windows; if not, stop and say so.
- [ ] **TIM: housekeeping** — `git worktree prune` (a throwaway `wt` worktree stub is left registered in `.git/worktrees` from the clean-HEAD test; its files were VM-local and are gone). Then review + commit this session's files on a feature branch (e.g. `feature/service-objects-foundation`).
- [ ] **TIM: deploy sequence** (README): `node scripts/verify-service-schema.mjs` → fix commercial lookups if flagged → zip contents → Workbench Check Only (expect 5/5) → deploy → assign permission set to integration user → re-run verify → apply the 4 SQL files in Supabase → `.\deploy.ps1 sundial-sf-query sundial-sf-update sundial-cache-sync` (access.js rides along in each bundle).
- [ ] Next build steps (after deploy verifies): generator run for the portal detail configs from the field workbooks (harmon-crm), then `sundial-service-board` Lambda (dispatch read), then intake/ticket lifecycle routes.

## Phase 2 — Service Operations design pass (2026-09-01)

Design deliverables complete; see `docs/service-workflows.md`, `docs/dispatch-board-design.md`, `docs/pwa-architecture.md`, `docs/phase2-build-sequence.md`, field workbooks `docs/Sundial_Service_Fields_by_Section.xlsx` + `docs/Sundial_Service_Visit_Fields_by_Section.xlsx`, requirements in `docs/service-discovery-2026-08.md`, decisions in **D-065**.

- [x] Discovery digest from the three HCP scoping transcripts (Ben; Beth/Paige; Larry), committed as `docs/service-discovery-2026-08.md`.
- [x] `docs/service-workflows.md` — lifecycle/state model, four intake paths, triage, dispatch contract, multi-payer billing, field-work rules, per-tenant config inventory.
- [x] **D-065** appended (ten design calls: no Asset, parallel visits, Flow roll-ups, estimate-as-states + `Sundial_Service_Line__c`, `Sundial_Service_Invoice__c` + Bill-To per visit, SetupIntent payments + AR-after-go-live, field estimates not collections, stamped append-only notes, checklists as config, manager-only time edits).
- [x] Field workbooks for the generator (ticket + line + invoice sheets; visit). Blue = schema-draft carryover (**verify against a live describe before packaging** — service objects not confirmed in org), yellow = system-maintained.
- [x] `docs/dispatch-board-design.md` — FullCalendar Premium data contract, `sundial-service-board` API, optimistic 409 concurrency, cache/Realtime plan, honest HCP parity table.
- [x] `docs/pwa-architecture.md` — day pack + outbox/command sync with idempotency table, clock/GPS/geofence (tag not blocker), conflict policy, failure-mode catalog.
- [x] `docs/phase2-build-sequence.md` — 5 stages, gates G1–G5 (G2 = Beth schedules a real week on the board — THE go/no-go), one-week whole-team cutover, HCP read-only 30 days.
- [x] Lambda concurrency quota verified **1000** in us-west-1 (G2b root cause closed).
- [~] **TIM (Stage 0 — start now, lead times):** buy FullCalendar Premium; get Harmon Stripe restricted keys + webhook secret from Julie → Secrets Manager; **provision Twilio + A2P 10DLC registration** (longest lead — Paige sending EIN/legal name/address 9/1; new 623 number approved); XFiles Pro config for `Sundial_Service__c` + `Sundial_Service_Visit__c` (`SUNDIAL/{record_id}/`).
- [~] **TIM/MATT (Stage 0):** HCP export inventory — **UNBLOCKED 9/1**: Ben's login confirmed top-admin; customers/jobs CSV test exports running; price book via API query; still to inventory: invoices + **attachments**.
- [x] **HCP API pull (2026-09-25):** `lib/hcp-api.js` (read client: Token → Bearer fallback, `page`/`page_size` walk, 429 / 5xx backoff, CSV flatteners; 5 tests) + `scripts/hcp-pull.mjs` (`--probe` prints each endpoint's status + field names; the full pull is resumable on `updated_at`, gives up on a child endpoint after 20 refusals; `raw/` JSON + `csv/` for Excel + `SUMMARY.txt` into git-ignored `migration/hcp/`; end-to-end test against a fake HCP). **Probed 2026-09-25** (9,505 customers · 2,220 jobs · 269 estimates · 2,074 invoices): line items / appointments / option line items answer, the invoice list carries items + payments + refunds; `/jobs/{id}/notes` and `/invoices/{id}` are 404s — the script now asks only for what exists (≈ 5,000 requests, ~20 min). `docs/migration.md` written: what the exports cover, what the API adds, the two gaps (photos / attachments, the job notes feed), the import mapping.
- [ ] **TIM: run it** — (1) HCP (an admin login) → My Apps → All Apps → API Key Management → Generate → *Read-only*; (2) Secrets Manager → Store a new secret → Other type → Plaintext `{ "apiKey": "…" }` → name **`sundial/hcp`**; (3) ~~probe~~ done 9/25; (4) `node scripts/hcp-pull.mjs` (≈ 20 min; Ctrl-C + re-run resumes); (5) email HCP support from Ben's login asking for a bulk export of job photos / attachments.
- [x] **Tech-day 500 (2026-09-25):** `Sundial_Service_Job__r.Issue_Description__c` was in both `CALL_SELECT` (drop14's hover card) and `TECH_CALL_EXTRA` — a duplicate field in the SOQL, every `GET /service/tech/day` a 500 since the 9/23 board deploy. Named once now; `test.js` asserts no tech SELECT repeats a field; the route error log carries the stack. `scripts/probe-tech-day.mjs` (+ `--local`) for the next "red box on the phone".
- [x] **The tech's empty day points at the next one (2026-09-25):** `GET /service/tech/day` returns `next { date, start, count }`; the Today page's empty state is a "Next: Monday, September 28 · 3 calls" button. `scripts/diagnose-tech-visibility.mjs` (read-only) for the next "a tech can't see…" report.
- [ ] **TIM: deploy** — `.\deploy.ps1 sundial-service-board` (THE fix for the phones), then `node scripts/probe-tech-day.mjs --date 2026-09-28` should show `/service/tech/day` 200; harmon-crm `npm run build`, commit, push `main`.
- [x] **The day clock + payroll + the dispatch map (D-076, 2026-09-28):** `Sundial_Tech_Day__c` (`salesforce/tech-day-2026-09-28/`), `day.js` (`POST /service/tech/day/start|end|note`, `GET /service/techs/locations`, `GET /service/payroll`), `ACTION_LEVELS` (`service.payroll.read` = Admin / Executive), `scripts/wire-tech-day-routes.ps1`. Portal: the tech's My day card, `/service/payroll` (+ CSV), the map on the dispatch board (browser Maps key).
- [x] **A card over the phone + the Admin charge + pay links (D-072 am. 11, 2026-09-28):** `stripe.js` card / card-session / card-link / charge routes, `service.card.charge` (Admin / Executive), `money.customerLinkFor`, the pay link on the invoice PDF + email, the card line on the estimate email, the public card step once a job exists. Portal: `JobCardOnFileCard`.
- [x] **Phone: Schedule + Timecard routes (2026-09-29):** `techSchedule` (tech.js), `techTimecard` (day.js); `wire-service-tech-routes.ps1`.
- [x] **Off the schedule, search by phone / email / address, the "New" stage cleared (2026-09-29):** `POST /service/calls/{id}/unschedule` (board; `settleJobStatus` trigger `unscheduled`; `wire-service-board-routes.ps1`); `sundial-sf-query` `SEARCH_FIELDS` widened + `phonePattern()` / `searchOrExpr()` (`search.test.js`); `lib/hcp-import.js` no longer writes `Service_Stage__c = New` (customers or open leads); `scripts/clear-new-service-stage.mjs` (dry run → DataLoader CSV; `--apply` canary-first, batches of 200). Board 26, sf-query 69, root 1085.
- [x] **Dispatch board membership + order, one call on the clock, Admin field manager on the phone (2026-09-30):** `salesforce/dispatch-board-2026-09-30` (2 fields + permission set), `pickTechs` explicit list, user-admin `dispatchBoard` / `dispatchOrder`, `tech.js` `CLOCKED_IN_ELSEWHERE` + `onTheClock`. Board 26, user-admin 50, root suite green.
- [x] **Photo delete (both apps), Summary of work from the phone, overlap layout, Service menu on detail pages (2026-09-30, later):** `tech.js` `removePhoto` + `techPhotoDelete` / `jobPhotoDelete` / `techJobSummary`, `EVENTS.SERVICE_PHOTO_DELETED`, `wire-service-tech-routes.ps1` (DELETE on both photos resources, `/summary`). Board 27.
- [x] **Estimate unlock with an invoice snapshot, Download PDF, job status on the call card, re-open a Complete call (2026-09-30, evening):** `invoice.js` `unlockEstimate`, `patchCall` `reopened` trigger, `wire-service-estimate-routes.ps1` `unlock`. Estimate 49, board 27.
- [x] **Mention links by origin + search by every word (2026-10-07):** `sql/2026-10-07_comment_context.sql`, comment-notify `CONTEXT_PATHS`, `lib/notify.js` `servicecustomer`, sf-query `searchWords`, tech.js `searchWhere`, `customer.js` duplicate sweep (7 digits, both fields, LIMIT 200). Portal in harmon-crm.
- [ ] **TIM: deploy 2026-10-07** — (1) Supabase → SQL editor → run `sql/2026-10-07_comment_context.sql`. (2) `.\deploy.ps1 sundial-comment-notify`, `.\deploy.ps1 sundial-sf-query`, `.\deploy.ps1 sundial-service-board`, `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-sf-update`. (3) Merge the portal.
- [ ] Later (search): a `pg_trgm` GIN index on the searched cache columns if `ILIKE` gets slow at Harmon's size; job / estimate search through the customer's CURRENT phone / email (today: the snapshot at creation); the Sales page still searches within the selected status tab by design (D-080).
- [x] **HCP photos / documents (2026-10-05 late):** `lib/hcp-media.js` (+ test), `lambdas/sundial-hcp-media` (+ test), `scripts/hcp-media-pull.mjs`, `groupJobPhotos` "Housecall Pro" group. Runbook `docs/migration.md` → "The attachments gap".
- [x] **HCP Address Notes → `Warranty_Notes__c` (2026-10-07):** `listCustomerAddresses` on the HCP web client, `lib/hcp-address-notes.js` (+ test), `scripts/hcp-address-notes.mjs` (pull → plan → canary-first apply, resumable `pull.jsonl`). The public API never had the field; the web app's `/api/customers/{cus}/addresses` does. Runbook `docs/migration.md` → "Address Notes".
- [ ] **TIM: HCP media + address-notes run** (nothing has run yet as of 2026-10-07 — the only "run" was a dry run on the device VM with no AWS credentials, 0 jobs) — (1) Lambda console → Create function **`sundial-hcp-media`**: Node.js 22, x86_64, **execution role = the one sundial-service-board uses** (S3 + Secrets Manager), Configuration → General: memory **2048 MB**, timeout **15 min**; `.\deploy.ps1 sundial-hcp-media`. (2) Chrome on pro.housecallpro.com (Ben's login) → F12 → Network → click any `api/...` row → Headers → Request Headers → right-click the `cookie` value → Copy value → Secrets Manager → `sundial/hcp` → Retrieve secret value → Edit → add key **`webCookie`** = that value → Save. (3) Photos / documents: `node scripts/hcp-media-pull.mjs --tenant harmon` (dry run), `--apply --limit 3` (open those three jobs in Sundial, Photos card → "Housecall Pro" group), then `--apply` (≈ 90 batches; re-run if it stops; `SESSION_EXPIRED` = copy a fresh cookie). (4) Address notes: `node scripts/hcp-address-notes.mjs --tenant harmon` (dry run, ≈ 1 h of pulling, read `migration\hcp\address-notes\plan.csv`), `--apply --limit 3` (open those three customers in the Service module — the Warranty Notes highlight), then `--apply`. (5) When both summaries show 0 failed: remove `webCookie` from the secret.
- [x] **Harmon's seven (2026-10-05 night):** tenant default tax (`tenantSettings()`), `service.costing.read/write`, `labor.js` cost rate / burden / `jobCosting` / `getCosting` / `setDefaultCostRate` / `listRates`, board `events.js` range + repeat, `lib/hcp-bill-to.js` (notes list, Bill-To from the title) in `jobFields`, `lib/hcp-backfill.js` + `scripts/hcp-backfill-notes-billto.mjs`. Estimate 52, board 29 + 4, lib 463.
- [ ] **TIM: deploy 2026-10-05 night** — (1) Setup → Object Manager → `Sundial_Tenant__c`: **`Default_Tax_Rate__c`** (Percent, 2 decimals, label "Default Tax Rate"), **`Default_Tax_Jurisdiction__c`** (Text 255, "Default Tax Jurisdiction"), **`Labor_Burden_Percent__c`** (Percent, 2 decimals, "Labor Burden Percent"); `Sundial_User__c`: **`Hourly_Cost_Rate__c`** (Currency, 2 decimals, "Hourly Cost Rate") — FLS to the integration user's permission set on each; then fill the three tenant values on the `harmon` tenant record (Harmon's rate, e.g. 8.6 / "Phoenix" / 80). (2) `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-service-board`, `.\scripts\wire-service-estimate-routes.ps1 -Yes`. (3) `node scripts/hcp-backfill-notes-billto.mjs --tenant harmon` (dry run; read `migration/hcp/import/bill-to-review.csv`), then `--apply`; cache-sync `job` + `estimate` full. (4) Merge the portal.
- [ ] Later: a per-city tax table (HCP taxed by jurisdiction; Sundial has one rate per estimate + the tenant default) if Harmon bills taxable material across cities; `Hourly_Cost_Rate__c` in Manage users (today: the Payroll page's Tech rates table).
- [x] **Intake + the two always-on alerts (2026-10-02 evening):** `lib/service-intake-alerts.js` (+ test), `CATEGORIES.SERVICE_INTAKE`, `INTAKE_FIELDS` + `intakeUpdates` + `intakeAlerts` in the estimate Lambda, the sf-update hooks. Deploy: `sundial-service-estimate`, `sundial-sf-update`.
- [x] **What is active (2026-10-02):** `lib/hcp-disposition.js` + `Archived__c` in the HCP import (customers / jobs / estimates), real lead stages from `pipeline_status`, the converted-estimate option-id fix, `stale-jobs.csv` + `picklist-gaps.csv`, `sql/2026-10-02_archived.sql`, the estimate Lambda un-archives a reused customer. Lib 28, import e2e 1, estimate 51.
- [ ] **TIM: before the weekend re-run (2026-10-02)** — (1) Setup → Object Manager → **`Archived__c`** (Checkbox, default unchecked, label "Archived") on `Sundial_Customer__c`, `Sundial_Estimate__c`, `Sundial_Service_Job__c`; Field-Level Security: the integration user's permission set / profile gets **read + edit** on all three (the import's first canary fails `INVALID_FIELD` otherwise); (2) picklist values the import can use at once: `Service_Stage__c` → **On Hold** (an open stage), `Service_Resolution__c` → **Lost**; run the dry run and add whatever `picklist-gaps.csv` lists (lead sources such as *1800 number*, *Previous Customer*, *Referral*, *APS*, *Google*, *Lead Form*; request types matching HCP's job types — *Inverter Down*, *Under Production*, *Removal Reinstall*, *EV - install*, *Solar Inspection*, *Battery Issue*…); (3) Supabase SQL editor: `sql/2026-10-02_archived.sql`; (4) `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-sf-update` (the intake alerts), `.\deploy.ps1 sundial-cache-sync`; (5) harmon-crm `main`; (6) the re-run: `node scripts/hcp-pull.mjs` (fresh pull) → `node scripts/hcp-import.mjs --tenant harmon` (dry run: read SUMMARY, `stale-jobs.csv`, `picklist-gaps.csv`) → add gaps, dry run again → `--apply --limit 25` → `--apply`; (7) cache-sync full (`{ "object": "…", "mode": "full" }`) for `customer`, `estimate`, `job`, `serviceline`, `servicecall`, `serviceinvoice`, `servicepayment`; (8) Monday: Service → Customers shows NO Leads / Opportunities (every job-less HCP customer is archived — Harmon's clean-pipeline ask), Jobs ≈ 210, Estimates ≈ 65; hand Harmon `stale-jobs.csv`.
- [ ] Later (the load-time work): the lists ask the server for live rows only (`archived is distinct from true`, the partial indexes are in place) and the cache refreshes on a schedule rather than on page load; `Archived__c` on the Sales objects when that view needs it.
- [x] **Events on the board, cancelled calls off it, email boxes off by default, the invoice CSV (2026-10-01):** `salesforce/service-events-2026-10-01`, `sql/2026-10-01_service_events.sql`, board `createEvent` + `isEventCall` + `callSubject`, `invoice.js` `invoiceReport`, both wire scripts. Board 29, estimate 51.
- [ ] **TIM: deploy 2026-10-01** — (1) Workbench: `node scripts/zip-package.mjs salesforce/service-events-2026-10-01` → Check Only **4/4** → deploy → Permission Sets → **Sundial Service Events** → assign to the integration user; (2) Supabase SQL editor: `sql/2026-10-01_service_events.sql`; (3) `.\deploy.ps1 sundial-service-board`, `.\scripts\wire-service-board-routes.ps1` (adds `/service/events`), `.\deploy.ps1 sundial-service-estimate`, `.\scripts\wire-service-estimate-routes.ps1` (adds `/service/invoices/report`), `.\deploy.ps1 sundial-cache-sync` (the two new columns); (4) harmon-crm `main`; (5) on the board: New event → Everyone → it appears per tech; on a ZZ phone clock in / complete; Payroll shows Event / the name; Invoices → Export week.
- [ ] **TIM: deploy 2026-09-30** — (1) Workbench: zip the CONTENTS of `salesforce/dispatch-board-2026-09-30/` (or `node scripts/zip-package.mjs salesforce/dispatch-board-2026-09-30`) → Check Only **3/3** → deploy → Setup → Permission Sets → **Sundial Dispatch Board** → Manage Assignments → the integration user; (2) `.\deploy.ps1 sundial-service-board`, `.\deploy.ps1 sundial-user-admin`, then `.\scripts\wire-service-tech-routes.ps1` (adds DELETE on the two photos resources and `/service/tech/jobs/{id}/summary`); `.\deploy.ps1 sundial-service-estimate` then `.\scripts\wire-service-estimate-routes.ps1` (adds `/service/estimates/{id}/unlock`); (3) harmon-crm `main`; (4) Settings → Manage users: tick On Dispatch Board + order 1–7 for Larry, Jake, Vincent, Chad, Derrick, Mario, Harmon Subcontractors; deactivate Gabe King and Dalton Butts; Larry → Access Level Admin.
- [ ] **TIM: deploy 2026-09-29** — (1) `.\deploy.ps1 sundial-service-board`, `.\deploy.ps1 sundial-sf-query`; (2) `.\scripts\wire-service-board-routes.ps1` (adds `/service/calls/{id}/unschedule`) and `.\scripts\wire-service-tech-routes.ps1` (adds `/service/tech/schedule` and `/timecard`); (3) `node scripts/clear-new-service-stage.mjs --tenant harmon` (read the count), then `--apply`, then cache-sync `{ "object": "customer", "mode": "full" }`; (4) harmon-crm `main`.
- [ ] **TIM: go live with amendment 11** — `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-service-public`, `.\deploy.ps1 sundial-auth-proxy`, `.\scripts\wire-service-estimate-routes.ps1`; then the **Going LIVE** section of `docs/integrations/stripe.md` (live restricted key, live webhook + secret, `sundial/stripe`, the club seed in live, the $1 proof).
- [ ] **TIM: go live with D-076** — (1) Workbench: `salesforce/tech-day-2026-09-28` (Check Only 2/2), assign `Sundial_Tech_Day` to the integration user; (2) `.\deploy.ps1 sundial-service-board` + `.\deploy.ps1 sundial-auth-proxy`; (3) `.\scripts\wire-tech-day-routes.ps1`; (4) Google Cloud: a NEW API key restricted to *Maps JavaScript API* + HTTP referrers `https://sundial.harmonelectric.net/*` (and the Vercel preview domain), into Vercel as `VITE_GOOGLE_MAPS_BROWSER_KEY`, redeploy the portal.
- [ ] **Attachments + the job notes feed via the signed-in web app** — reconnaissance with Claude-in-Chrome on one job (the calls the page makes for photos / attachments and for the notes list), then `scripts/hcp-attachments.mjs` downloading per job id into `migration/hcp/files/` (+ `notes/`). After the API pull.
- [x] **The import (2026-09-25):** `salesforce/hcp-migration-2026-09-25/` (`HCP_Id__c` external id on the seven objects + permission set), `sql/2026-09-25_hcp_id.sql`, `lib/salesforce.js` `sfUpsertMany` (collections upsert, 200 a call), `lib/hcp-import.js` (matching: hcp id → email → street+zip, ambiguity → create + review; the three customer write modes; leads; lines; estimates; jobs; Arizona appointment times; invoices; payments; the tech map) + `scripts/hcp-import.mjs` (dry run / `--apply` / `--limit` / `--only`; canary first; id-map.json, review.csv, errors.csv, tech-map.template.csv). Tests: hcp-import 9 + end-to-end 1 (mocked Salesforce). Doc: `docs/migration.md` § The import.
- [ ] **TIM: run the import** — (1) Workbench: deploy `salesforce/hcp-migration-2026-09-25/` (Check Only 8/8); (2) Supabase SQL editor: `sql/2026-09-25_hcp_id.sql`; (3) `npm test`; (4) `node scripts/hcp-import.mjs --tenant harmon` (dry run) → read `migration\hcp\import\tech-map.template.csv`, create the missing techs in Manage Users or map them in `migration\hcp\tech-map.json`; (5) `--apply --limit 25`, open a migrated job in the portal; (6) `--apply`; (7) full cache resync × 7 objects; (8) go-live: `node scripts/hcp-pull.mjs` then `node scripts/hcp-import.mjs --tenant harmon --apply` again.
- [x] **Punchlist meeting run 2026-09-01 (Paige + Beth)** — most board/billing answers locked (notify default OFF; reminders 3d/5d→NSA drip; invoice#=ticket#; warranty informational; price book as-is w/ Beth cleanup pass; AZ statewide tax; intake mailbox `solarservice@harmonelectric.net`; SiteCapture via Zapier). See `docs/service-discovery-2026-08.md` addendum + **D-065 amendment 2026-09-01** + updated `docs/service-meeting-punchlist.md`.
- [x] **Workstream S — the Service Club (2026-09-18, D-073):** `Sundial_Service_Plan__c` + `Sundial_Membership__c` (`salesforce/service-club/`, `scripts/gen-service-club.py`), `scripts/seed-service-club.mjs` (rows + Stripe products / prices), `club.js` in the estimate Lambda (public join / truck roll / call me / manage, the webhook's subscription branch, office memberships / report / plans, plan discounts on estimates), SolarFax through their API (`lib/solarfacts.js`, D-073 am. 1: invite on activation, disconnect when the subscription ends; Zapier hook as fallback) + team email per tenant in `sundial/service-club`, `service.club.read/write`. Portal: `/club/*` public pages, Service → Service Club, member chips. Runbook `docs/integrations/service-club.md`. Tests: estimate 44, solarfacts 4, portal 164.
- [ ] **TIM: stand up the Service Club** — the runbook's Setup, in order: (1) Salesforce `salesforce/service-club/` (Check Only 5/5 → deploy → assign `Sundial_Service_Club` to the integration user); (2) Supabase: `sql/sundial_service_plan_cache.sql`, `sql/sundial_membership_cache.sql`, `sql/2026-09-18_service_club.sql`; (3) `node scripts/seed-service-club.mjs --tenant harmon` then `--apply` (test keys); (4) Stripe dashboard: add the four subscription events to the webhook, widen the restricted key (Subscriptions, Products, Prices, Customer portal sessions), enable the Customer portal; (5) SolarFax support: Api-Key, Access-Token, the connect-invite template name, confirm `disconnect`; (6) Secrets Manager `sundial/service-club` (`solarFacts { apiKey, accessToken, inviteTemplate }` + team email — leave `solarFacts` out until the credentials arrive); (7) `npm test`; `.\deploy.ps1 sundial-service-estimate`, `sundial-auth-proxy`, `sundial-sf-query`, `sundial-cache-sync`; `.\scripts\wire-service-club-routes.ps1`; (8) harmon-crm `main`; (9) the runbook's test walk-through on the ZZ customer with card 4242; (10) point solarserviceclub.com's buttons at `/club/join?plan=…`. Steps 1–4 done 2026-09-18 (redeploy the SF package + re-run the SQL once for the SolarFax id fields).
- [x] **Six small fixes (2026-09-19):** office GPS strip per call, the house + remote diagnosis on the phone, `Customer_Type__c` (delta field, defaults, tech filter), the job's two notes fields on the desktop layout, call notes rolled onto the job at completion (D-072 am. 9).
- [x] **The customer's job report + receipt (2026-09-19, D-072 am. 10):** section builder on the job page, JSON on the job, one model / two painters (`lib/job-report-document.js`, `lib/job-report-pdf.js`), `report.js` get / save / preview / send (email + PDF + text), `/public/reports/{token}` + portal `/report/{token}`, delta package `service-delta-2026-09-19`.
- [ ] **TIM: job report go-live** (folds the 09-19 fixes' Salesforce step in): (1) deploy `salesforce/service-delta-2026-09-19/` (zip the folder's contents → Workbench → Check Only, **11/11** — 10 fields + the permission set — then deploy; it carries the report fields, the two notes fields and `Customer_Type__c`, and re-grants FLS); (2) Supabase: `sql/2026-09-19_customer_type_job_notes.sql` (now also the three report columns); (3) `.\deploy.ps1 sundial-service-estimate`, `sundial-service-public`, plus the 09-19 fixes' `sundial-service-board` / `-sf-update` / `-cache-sync` / `-sf-query`; (4) `.\scripts\wire-service-estimate-routes.ps1` and `.\scripts\wire-service-public-routes.ps1` (the report routes) and `.\scripts\wire-service-tech-routes.ps1` (the tech street-view route); (5) the estimate Lambda needs `s3:GetObject` on `sfsolproj/SUNDIAL/*` (it only had Put/Delete) — check the role; (6) harmon-crm `main`; (7) on the ZZ job: Create report → two sections → Preview → Send to your own email → open the link, the PDF, and the Files card.
- [ ] Job report follow-ups: drag-to-reorder sections; a photo's tech caption pre-filling the description. (The "report not sent" marker on the Service jobs list landed 2026-09-21.)
- [x] **Notifications (2026-09-21, D-074):** `lib/notify.js` (bell row + Realtime + Web Push, dedupe, per-person switches), `sundial-notify` (config / subscribe / unsubscribe / test + the EventBridge reminder sweep), emitters in board / tech / sms / public / stripe / club / comment-notify, `notify.self`, `sql/sundial_notifications.sql`, runbook `docs/integrations/push-notifications.md`. Portal: the header bell, Settings → Notifications, the tech app's banner, `sw.js` push.
- [ ] **TIM: notifications go-live** (`docs/integrations/push-notifications.md` → One-time setup): (1) Supabase: `sql/sundial_notifications.sql`; (2) `npm install` in sundial-core (web-push), then `node -e "console.log(JSON.stringify(require('web-push').generateVAPIDKeys()))"` → Secrets Manager `sundial/push` `{ publicKey, privateKey, subject: "mailto:…" }`; (3) create Lambda `sundial-notify` (like sundial-sms) → `.\deploy.ps1 sundial-notify`; (4) `.\scripts\wire-notify-routes.ps1` (routes + the `sundial-notify-sweep` EventBridge rule — needs events:PutRule / PutTargets); (5) `.\deploy.ps1 sundial-auth-proxy`, `sundial-service-board`, `sundial-sms`, `sundial-service-estimate`, `sundial-service-public`, `sundial-comment-notify`; (6) harmon-crm `main`; (7) bell → gear → Turn on → Send me a test; on a phone, Home-Screen app → banner → Turn on.
- [x] **Invites + password resets sent by Sundial (2026-09-22):** `lib/auth-email.js` (unspent `token_hash` link, SES), `sundial-user-admin` invites + `PATCH { resendInvite }` (re-points a re-created login), `sundial-auth-proxy` `POST /auth/forgot` (public, always 200, limited) + `scripts/wire-auth-forgot-route.ps1`; portal "Send invite / Resend link" on Manage Users, login page → `/auth/forgot` with the Supabase fallback. `sql/2026-09-21_user_delete_rules.sql` (comments SET NULL, mentions CASCADE) so a login can be deleted.
- [ ] **TIM: auth email go-live:** (1) Supabase SQL: `sql/2026-09-21_user_delete_rules.sql`; (2) Lambda env `EMAIL_FROM` (+ `EMAIL_REPLY_TO` / `EMAIL_CONFIG_SET` if the estimate Lambda has them) on **sundial-user-admin** and **sundial-auth-proxy**; (3) `.\deploy.ps1 sundial-user-admin`, `.\deploy.ps1 sundial-auth-proxy`; (4) `.\scripts\wire-auth-forgot-route.ps1`; (5) harmon-crm `main`; (6) Manage Users → Send invite to a ZZ address, hover the button in the email (must be `sundial.harmonelectric.net/reset-password?token_hash=…`), wait 10 min, click; login page → Forgot password → same check.
- [x] **PDF attachments fixed (2026-09-22):** SES attachments declared `ContentTransferEncoding: BASE64` (`lib/email.js`); the estimate / invoice / job-report PDFs open again after `.\deploy.ps1 sundial-service-estimate`.
- [x] **Tech app: the job from the call (2026-09-22):** job number link + "Open the job" on `/tech/calls/{id}`.
- [x] **Address lookup on customer create (2026-09-22, Harmon):** `sundial-service-estimate/address.js` (Google Places API (New), key server-side, per-entry session), `scripts/wire-address-lookup-routes.ps1`; portal `AddressLookup` in the New Estimate / New Job "New customer" form.
- [ ] **TIM: address lookup go-live:** (1) Google Cloud → the project behind the `sundial/google-maps` key → enable **Places API (New)** (and add it to the key's API restrictions if the key is restricted); (2) `.\deploy.ps1 sundial-service-estimate`; (3) `.\scripts\wire-address-lookup-routes.ps1`; (4) harmon-crm `main`; (5) Service → New Job → New customer → type "1 palm" in Street.
- [x] **The brand on every document (2026-09-24):** `lib/brand.js` (Secrets Manager `sundial/brand`), logo + identity lines + the terms / Service Club footer on the estimate, invoice and job report — page and PDF.
- [ ] **TIM: brand go-live:** (1) Secrets Manager → new secret **`sundial/brand`** (plaintext JSON — the block from this session's notes, with the real phone / email / ROC line); (2) `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-service-public`; (3) Preview an estimate on the ZZ customer: the logo at the top, the two links at the bottom; Send it to yourself and open the PDF.
- [x] **Dispatch board: invoice border + hover card (2026-09-23):** `invoiceStateFor` + the invoice lookup on `GET /service/board`; portal `CallHoverCard` / `callCardInfo.ts`. Deploy `sundial-service-board`.
- [x] **The Customer in the Service module (2026-09-23, D-075):** `docs/service-customer-layout.md`; `salesforce/service-customer-2026-09-23/` (4 fields + permission set); `sql/2026-09-23_service_customer.sql`; sf-query `?op=includes`; `POST /service/customers` + `scripts/wire-service-customers-route.ps1`; portal Service → Customers (list / board / page / New Customer).
- [ ] **TIM: Service customer go-live:** (1) Salesforce: zip the CONTENTS of `salesforce/service-customer-2026-09-23/` → Workbench → Check Only, **5/5**, deploy; (2) Supabase SQL: `sql/2026-09-23_service_customer.sql`; (3) `.\deploy.ps1 sundial-sf-query`, `.\deploy.ps1 sundial-service-estimate`, `.\deploy.ps1 sundial-cache-sync` (no code change, but it must see the new columns — a warm instance caches the column list; a redeploy restarts it); (4) `.\scripts\wire-service-customers-route.ps1`; (5) cache-sync full resync of customer: Lambda → Test → `{ "object": "customer", "mode": "full" }`; (6) harmon-crm `main`; (7) Service → Customers → New Customer with a ZZ name → the page → Edit → Assigned to → Save; search an existing ZZ solar customer → Add to Service → it appears on the board.
- [ ] Service customer follow-ups: drag a card between stage columns on the board; `Service_Resolution__c` / `Service_Resolved_Date__c` auto-filled by Create Estimate / Create Job (today the office sets them); the Sales New Customer popup could reuse `AddressLookup`; Tim's Flows for the follow-up reminders.
- [ ] Address lookup follow-ups: the Sales side's New Customer popup (`NewCustomerModal`) and the customer page's address edit could use the same `AddressLookup`; a territory bias in `sundial/google-maps` (`bias: { lat, lng, radiusMeters }`) once Harmon says where.
- [ ] Notification follow-ups: quiet hours per tech; a digest email for people who never open the portal; an "Unmatched texts" page so the office's `customer_message` for an unmatched text has somewhere better than `/service` to land.
- [ ] **TIM: 2026-09-19 fixes go-live:** (1) Salesforce: the three new fields already exist (you made them) — grant the integration user FLS by redeploying `salesforce/service-objects/` (whole package, Check Only first, 11/11) OR tick Read+Edit on `Sundial_Service_Objects` for `Sundial_Customer__c.Customer_Type__c`, `Sundial_Service_Job__c.Notes_for_Summary__c`, `Notes_From_Service_Calls__c`; (2) Supabase: `sql/2026-09-19_customer_type_job_notes.sql`; (3) `.\deploy.ps1 sundial-service-board`, `sundial-service-estimate`, `sundial-sf-update`, `sundial-cache-sync`, `sundial-sf-query`; (4) `.\scripts\wire-service-tech-routes.ps1` (adds `/service/tech/jobs/{id}/street-view`); (5) harmon-crm `main`.
- [x] **Tim's item 7 (2026-09-19)** — there was no item 7 (confirmed 2026-09-21).
- [ ] **Customer_Type__c for sales reps:** add the sheet row so the Sales-rep field manifest (`lib/field-manifest/customer.json`) lists it; a desktop Customers-list filter on it (the list API has no per-field filter yet).
- [ ] **TIM: Salesforce sharing (2026-09-18):** Setup → Sharing Settings → Edit → every `Sundial_*` object: Default Internal Access **Public Read/Write**, Default External Access **Private** → Save; wait for the recalculation; `node scripts/diagnose-cache.mjs --object pricebookitem --tenant harmon` should say 219 / 162 active; then invoke `sundial-cache-sync` with `{ "mode": "full", "object": "pricebookitem" }` (the script prints the command). Why: the DataLoader price-book rows are owned by Tim and invisible to the integration user under Private OWD (`salesforce/pricebook-import/README.md` → Sharing).
- [ ] **Service Club follow-ups:** per-kind member discounts ($50 off inspections / 5% off equipment as their own rules, not the office's hand); plan switches from Stripe's portal re-pointing `Service_Plan__c` (price id → plan); the annual tune-up / cleaning as a scheduled job (today: the "owed a visit" list on the page); the ~24 existing members — Ben sends each a join link from Add member (source Migrated).
- [ ] **Chase list (Harmon):** Beth — partner/bill-to list, SiteCapture template mapping, sample partner invoices + work-order emails; Paige — EIN/legal/address, SolarFacts programmer intro; Ryan (IT) — forward solarservice@ mailbox when intake is ready. Still open: Larry's PWA items (gate/checklists/geofence), Julie/Heather items, gate dates.
- [ ] Build the Salesforce deploy package from the two field workbooks (4 objects + FLS) after a live describe confirms what already exists.
- [ ] Allowlist + cache tables + `PARENT_FILTER` for `service` / `visit` / `serviceline` / `serviceinvoice` (`sql/` files + registry entries).
- [ ] Geocoding provider decision (AWS Location Service assumed) — needed for geofence (Stage 3), feeds travel-time hints later.
- [ ] `docs/migration.md` after the export inventory lands.
- [ ] When the Service module lands: `RECORD_PATHS` entry in `sundial-comment-notify` (already tracked in the @-mention section) + Dropbox-sync `/Sundial/Service/...` naming check.

## Portal testing hygiene (2026-08-24)

- [x] **Designated portal test record created**: `Sundial_Customer__c`
      **`a1P7y00000Cs8xlEAB`** — *"ZZ PORTAL TEST — DO NOT USE"*. Rich by design: adder
      prices AND qtys, two adders with no metadata default, NS block 1 with
      material+hours+markup, battery qty 1, and full contract/system data so the commission
      formulas produce real numbers. Baseline 16,387.50 / 3,834.50 / 1.85.
- [x] **Seed + reset script** `scripts/create-portal-test-record.mjs --apply` (idempotent;
      asserts the baseline on every run).
- [x] **CLAUDE.md rule added** — all portal round-trip/save testing uses that record, never
      a live customer, citing the Doug Malde false alarm.
- [ ] **The frontend `record-editing.ts` question is still open.** Doug Malde did NOT
      falsify "sends only changed fields" (7 defaulted currency fields and 4 untouched
      percent fields survived the 22:57:30 save), but he was a weak witness. **Run one
      single-field save from that branch against `a1P7y00000Cs8xlEAB` and re-read** — that
      is the test that can actually fail.
- [ ] **A Solar-side designated record** if/when Solar save testing is needed. Note
      `Sundial_Budget_Recalc_Trigger` fires on Solar writes and publishes a recalc platform
      event; Customer has no such trigger.

## Post-deploy verification (2026-08-24)

- [x] **v3 + v2-field-alignments deployed** (8/8 and 10/10) and verified against the LIVE
      org by `scripts/verify-ns-markup-postdeploy.mjs`: no `/100` in
      `Total_Adder_Price__c`, markup default `0.25`, Customer widened to `Percent(18,4)`,
      and the arithmetic probe returning exactly **+1,250.00**.
- [ ] **TIM: Hugo Quintana `a1P7y00000AbJXNEA3` is still broken.**
      `Adder_Flat_Roof_Price__c` = **220**, commission **-2,123,506**. No edit since this
      session's backfill at 21:16:52. Nicholas Suwyn was fixed; this one was not.
- [ ] Optional: Solar `a1Q7y00000JD2u7EAD` (SOL-9428, TEST) still has
      `Adder_Conduit_Attic_Price__c` = 450 — latent, qty 0 and no system size.

## D-063a percent-domain class audit + burden rates (2026-08-24)

Branch `fix/burden-rate-percent-domain`.

- [x] **Burden rates confirmed as the same defect.** `Labor_Burden_Rate__c` and
      `Commission_Burden_Rate__c` on Solar, `<defaultValue>75</defaultValue>` → stored 7500.
      Neither is in any package here — they predate the repo, so `v2-field-alignments`
      (MODIFY) carries the fix, defaults → **`0.75`**.
- [x] **Customer copies unaffected** — no default at all, and `Percent(5,2)` (max 999.99)
      makes 7500 structurally unstorable. Left alone deliberately.
- [x] **Data fix applied: 4,473 of 4,473 Solar records; 0 remain at 7500.** Canary-gated.
      First pass wrote 4,471 with 2 transient `fetch failed`; the script is idempotent, so a
      second run cleaned them up. Do NOT pipe a real run — the shell reports the pipe's exit
      status, so a partial write looks like success.
- [x] **Automation verified EMPIRICALLY.** The integration user cannot read
      `FlowDefinitionView` or `ApexTrigger`, so the canary write is the only available
      check. Passed; `Budget_Calc_Status__c = 'Pending'` held at 0 throughout.
- [x] **`BURDEN_RATE_IMPLAUSIBLE`** above 100%, before either rate becomes a multiplier.
- [x] **Class audit built** — `scripts/audit-percent-field-defaults.mjs`, every Percent
      field on every Sundial object, metadata AND data, non-zero exit on any suspect.
- [x] **`npm run build-zips`** rebuilds every package zip in one command, so a fixed
      package can no longer ship beside a stale sibling.
- [x] **Two straggler Customer records** (created between the D-063 fix and its deploy)
      swept to 25.
- [x] **Roofing's six fields listed** and fixed by Tim in Setup — defaults to
      0.20 / 0.20 / 0.025 / 0.35 / 0.30 / 0.30, records to 20 / 20 / 2.5 / 35 / 30 / 30.
- [x] **Zip packaging defect found and fixed (2026-08-25).** The zip I handed over failed
      Workbench Check with five "Not in package.xml" errors — a stale
      `objects/Sundial_Customer__c.object` left behind after Customer dropped out of the
      package. `zip-package.mjs` now validates manifest vs contents and refuses to build;
      the generator now deletes object files for objects with nothing left to change.
- [ ] **TIM: the burden defaults are NOT deployed yet.** The org still reads `75` on both
      `Labor_Burden_Rate__c` and `Commission_Burden_Rate__c` (verified with `forceRefresh`
      against a control that correctly shows yesterday's `0.25` markup default). Looks like
      a Check Only that validated and stopped. **Re-run the deploy without Check Only** using
      `salesforce/v2-field-alignments.zip` (rebuilt, validated, content-identical to your
      `v2-burden-defaults-FIXED.zip`). Expect `Components: 2/2`.
      Verify after with: `node scripts/audit-percent-field-defaults.mjs` — it exits 0 only
      when every Percent default is decimal-correct.
      The 4,473-record DATA fix is unaffected; this only governs NEW records.
- [ ] **TIM: four human-set burden values to review** — the mirror-image error (decimal form
      written into the display domain), left untouched:
      - Solar `a1Q7y00000JR27dEAD` (SOL-10027) `Commission_Burden_Rate__c` = **0.75**
      - Solar `a1Q7y00000JRgGLEA1` (SOL-10028) `Commission_Burden_Rate__c` = **0.75**
      - Customer `a1P7y00000AiYeXEAV` (Gary Rayfield) `Commission_Burden_Rate__c` = **1.75**
      - Customer `a1P7y00000Aj9NxEAJ` (Edward Crain) `Commission_Burden_Rate__c` = **0.75**
- [ ] **When Roofing's budget/calc work starts, its burden + markup guards ship with it**
      — the equivalents of `BURDEN_RATE_IMPLAUSIBLE` / `NS_MARKUP_IMPLAUSIBLE`, from day one.
- [ ] **When `Sundial_Budget_Recalc_Trigger` is activated**, bulk data fixes on Solar must
      deactivate it first (CLAUDE.md). Today's zero fan-out was sequencing, not design.
- [ ] **Run the audit before any deploy that adds a Percent field.**
      `node scripts/audit-percent-field-defaults.mjs` — exits non-zero on a suspect.

## D-063 NS markup percent-domain fix (2026-08-24)

Branch `fix/ns-markup-percent-domain` (based on `feature/battery-expansion-adder-commission`,
which is not merged yet). `<defaultValue>25</defaultValue>` on a Percent field means
**2500%**, because Salesforce evaluates a Percent default in the decimal domain.

- [x] **PROBE FIRST, on one test record.** `scripts/probe-percent-field-domain.mjs` wrote
      through `sfUpdateRecord` and read both the raw field and the dependent formula back.
      **Three domains, and they disagree:** metadata default = decimal (`0.25`),
      REST/SOQL = display (`25`), formula = decimal (`0.25`). The API echoes `25`
      unchanged; the `.25` Tim saw was the FORMULA domain.
      - Probed on **Customer** on purpose — `Sundial_Budget_Recalc_Trigger` watches these
        fields on Solar and would fire a platform event per write.
      - The restore itself hit the bug: the record's original `2500` cannot be written
        back through Customer's `Percent(6,3)`. The probe now says so and writes the
        corrected value instead.
- [x] **Metadata fix** — all five blocks, both objects, `25` → **`0.25`**, carried by the
      MODIFY package `v2-field-alignments` (10 fields). `v2-budget-adder-fields`'s
      generator corrected too, so a fresh org never inherits it — but that package does
      **not** need redeploying here.
- [x] **Customer widened `Percent(6,3)` → `Percent(18,4)`** to match Solar.
- [x] **Formula fix** — `Total_Adder_Price__c` NS term is now `Material × (1 + Markup)`.
      The `/100` divided twice. `budgetCalc` KEEPS its `/100` (it reads the display
      domain); both land on `1.25`.
- [x] **Found and fixed, not in the brief: the MODIFY generator was not idempotent.**
      Regenerating produced `225 Upgrade-Overhead-Overhead` on four labels. Would have
      shipped in this deploy.
- [x] **`scripts/zip-package.mjs`** — forward-slash entries, metadata only, prints mtimes
      so a stale zip is visible. Replaces the manual Explorer step and the
      never-use-`Compress-Archive` rule.
- [x] **Data fix applied — 7 records** (all Customer, 0 Solar so no recalc fan-out).
      **Zero financial impact**: every affected record has zero NS material.
- [x] **`NS_MARKUP_IMPLAUSIBLE`** above 100% in budgetCalc, same shape as
      `PPW_PRICE_IMPLAUSIBLE`.
- [x] **`verify.mjs` 30 → 35 checks**, pinned to the probe's real returned numbers.
- [ ] **TIM: deploy, in this order.** The data fix has already run.
      1. `salesforce/v3-redline-commission-fields.zip` — the formula fix (Check Only
         first, expect `Components: 8/8`).
      2. `salesforce/v2-field-alignments.zip` — the defaults + widening (expect
         `Components: 10/10`).
      Both zips are freshly built. Order between them does not matter; order against the
      data fix did, and that one is done.
- [ ] **TIM: decide about the zeros.** 4,474 Solar records hold markup `0` on blocks 1-3.
      That is a legitimate "no markup" and was left alone, but the intended default is now
      25% — whether those should become 25 is a business call, not a bug fix.
- [ ] **TIM: one human-set value to eyeball** — Solar `a1Q7y00000JDFpVEAX` (SOL-10014, the
      test clone) has `NS_Adder_2_Markup_Percent__c = 15.3927` on 2,355 of material. Left
      untouched. Once the formula fix lands it becomes a real 15.39% markup (+358.88 on the
      adder total) instead of the ~0% it computes today.

## D27/D28 storage priced as adders + per-watt sanity guard (2026-08-24)

Branch `feature/battery-expansion-adder-commission`. Batteries and Tesla expansion packs sell
OUTSIDE the redline × watts model, so their price belongs in `Total_Adder_Price__c`. Until
now it was deducted nowhere and **every battery deal was overpaid by the full storage price**.

- [x] **Describe gate first.** `scripts/probe-battery-adder-fields.mjs` — both price fields
      confirmed present on BOTH objects, Currency(16,2), defaults 9,950 / 7,900, and
      **readable by the integration user**. `describe()` only returns FLS-visible fields, so
      "absent" and "no FLS" are the same symptom; the probe distinguishes them.
- [x] **Formula, through the generator (never the Setup UI).** Two terms appended to
      `Total_Adder_Price__c` on both objects. `Commission_Total__c` /
      `Commission_Total_PPW__c` needed no source edit — they inline it.
- [x] **The mismatched pair is documented, not fixed.** Solar uses
      `Tesla_Expansion_Pack_Unit_Price__c × Gateway_Qty__c`. `Gateway_*` IS the expansion
      pack on Solar; `Tesla_Expansion_Pack_Quantity__c` is an orphan. README, D27, and
      assertions in both `verify.mjs` and the Lambda suite guard the tidy-up.
- [x] **Compiled sizes re-checked** — worst 3,086 → **3,229 of 5,000 (65%)**.
- [x] **`assertFieldLimits()` wired into v3's generator** (it predated the guard) — and it
      failed the build immediately on a 1,082-char description. Descriptions now 936 / 970,
      printed as `(tight)`.
- [x] **`verify.mjs` extended — 20 → 30 checks.** Includes the 27,800 worked example on both
      objects, zero-qty-with-default-price, blank-price-contributes-0, and the
      `Gateway_Qty__c` vs `Tesla_Expansion_Pack_Quantity__c` assertion.
- [ ] **TIM: zip and deploy `salesforce/v3-redline-commission-fields/`** (Check Only first).
      Explorer zip only — never `Compress-Archive`. **Commissions shift the moment this
      lands** — the backfill is already done, so the shift is atomic.
- [x] **Lambda price side.** `stdPriceTotal` gains both terms (K39 rollup); `handler.js`
      `INPUT_FIELDS` gains both price fields. **Cost side untouched** — already complete via
      `Battery_Unit_Cost__c` / `Gateway_Unit_Cost__c`, and a test pins that price alone moves
      neither job cost nor material.
- [x] **Snapshot/sheet divergence documented** — the workbook has no storage adder price row,
      so K39 can exceed the sum of the rows above it by exactly the storage price.
      `extras.storagePriceTotal` breaks it out.
- [x] **Backfill run against production (29 records).** Field defaults only reach NEW records,
      so the formula alone fixed nothing for history. Null-only; multi-tenant refused.
      Run **before** the formula deploy so the shift is atomic.
- [x] **Acumatica reconciliation list produced.** Exactly one touched record has real push
      evidence: `SOL-10014 "ZZ TEST HOLLAND CLONE"` (budget pushed 2026-08-07, blank
      commission). No real pushed commission is affected. Customer `Acumatica_Project_ID__c`
      is NOT evidence of a commission push — the script looks through to the Solar children.
- [x] **`PPW_PRICE_IMPLAUSIBLE` guard** — the four per-watt adder prices, > $10/W, an ERROR
      not a warning, before any adder maths, gated on price alone.
- [x] **Production sweep done.** Brian Peters (`a1P7y00000AlufJEAR`) **is already fixed**.
- [ ] **TIM: fix two LIVE records the sweep found** — they carry the same defect as the
      original incident and recalc now refuses them:
      - Customer `a1P7y00000AUk65EAD` (Nicholas Suwyn) — `Adder_Roof_Tile_Price__c` = **246.40**, commission **−3,021,904**
      - Customer `a1P7y00000AbJXNEA3` (Hugo Quintana) — `Adder_Flat_Roof_Price__c` = **220.00**, commission **−2,113,556**
- [ ] Optional: Solar `a1Q7y00000JD2u7EAD` (SOL-9428, a TEST record) —
      `Adder_Conduit_Attic_Price__c` = 450.00, currently latent (qty 0, no system size).

## D19 REDLINE commission model (2026-08-21) — supersedes the PPW-input model

Branch `feat/redline-commissions`. Three stages with a boundary at each; **Stage 1 is package-only and STOPPED for Tim's deploy (done).**

`Total Commission ($) = Contract − (Redline × watts) − Total Adder Price`. Redlines: External+Lightreach 1.75 · External+other 1.85 · Internal+Lightreach 2.10 · Internal+other 2.20.

### Stage 1 — `salesforce/v3-redline-commission-fields/` (8 FORMULA fields, 4 × 2 objects) — **DEPLOYED CLEAN 2026-08-21**
- [x] `Commission_Redline_PPW__c` · `Total_Adder_Price__c` · `Commission_Total__c` · `Commission_Total_PPW__c`, all formulas so nothing writes them and they cannot drift. **Collision-checked clean on both objects.**
- [x] **Name chosen to avoid the existing `Commission_PPW__c`** — which exists on BOTH objects (not just Solar) and is a calc OUTPUT covering all commissions ÷ watts. The new one is rep-only. Flagged in the README since they will sit near each other on a layout.
- [x] **Object-appropriate sources verified live:** Customer `Sales_Company__c` (2 values) + `Financing_Partner__c` = "Lightreach" + `Final_System_Size_kW__c`; Solar `Sales_Company_Harmon_Solar_or_Third__c` (Harmon Solar or ~55 dealers) + `Sales_Type_Partner__c` = "**LightReach**" + `System_Size__c`. **The Lightreach casing differs between objects** — harmless because formula `=` is case-insensitive, but each formula uses its own object's spelling. **Customer's `Sales_Type_Partner__c` is an unconfigured placeholder ("Value 1") and must NOT be used** — Customer uses `Financing_Partner__c`.
- [x] **Compiled size measured, and it did NOT fit on the first attempt.** Salesforce inlines referenced formulas; the natural `Commission_Total_PPW__c` named `Commission_Total__c` twice and compiled to ~6,000 bytes against a 5,000 limit. Restructured to one reference (the ISBLANK branch is redundant under BlankAsBlank) plus factoring the watts term out of the four per-watt adders. **Worst case now 3,086 bytes = 62%.** `generate.mjs` prints source + inlined size every run.
- [x] **Blank handling:** everything BLANKVALUE'd, `formulaTreatBlanksAs = BlankAsBlank`. **Blank sales company ⇒ NULL, never the external rate** — a wrong redline is worse than no redline. Blank finance DOES fall through to "other" (that is a real default, not missing data). Full behaviour table in the README.
- [x] **`verify.mjs` — 20 offline checks against the generated formula TEXT** (transpiled to JS and evaluated, not a reimplementation). Caught a **precedence bug on its first run**: `Total/BLANKVALUE(kW,0)*1000` parses as `(Total/kW)*1000`, out by 10^6. Watts is parenthesised everywhere now.
- [x] Worked example reproduces: contract 36502, 8800 W, external non-Lightreach, adders 3110 → **redline 1.85, commission 17112, $/W 1.9445**.
- [x] **Check Only #1 FAILED and is fixed (2026-08-21).** `formulaTreatBlanksAs` was emitted as `BlankAsBlanks`; the enum is **`BlankAsBlank`** (singular) and all 8 fields were rejected. Fixed in the generator, regenerated, formulas and compiled sizes unchanged, `verify.mjs` still green. **Ready to re-zip and redeploy.** Note this class of error is invisible to `verify.mjs` by construction — it checks formula semantics, not the metadata envelope around them, so Check Only is the only gate for bad enums / attribute names / types.
- [x] **TIM: deployed clean** (Check Only 8/8, then deploy). All four fields verified present, `calculated=true`, and readable by the integration user on both objects.
- [x] **`BlankAsBlank` confirmed on live data.** A SOQL read of real records with no sales company returned blank redline / blank commission / blank $/W — the post-deploy assumption the offline harness could not prove, answered by production records rather than a hand-flipped test record.

### Stage 2 — calc amendment — **DONE 2026-08-21**
- [x] budgetCalc reads `Commission_Total__c` (dollars) off the Solar record and routes it to **SLPC OUT** (external) or **SLPC** (internal) by `Sales_Company_Harmon_Solar_or_Third__c`. Replaces both the PPW×watts computation and D16's which-PPW-populated discriminator. Match is case-insensitive + trimmed, deliberately: SF formula `=` ignores case, and a calc stricter than the formula could hand a record the INTERNAL redline with EXTERNAL routing — right commission, wrong line.
- [x] **Two fail-loud validations.** `SALES_COMPANY_MISSING` on a blank company (never defaults to external); `COMMISSION_TOTAL_UNAVAILABLE` when the formula reads blank with a company set — whose realistic cause is the **integration user missing Read FLS**, which SOQL reports as an absent field and would otherwise post a $0 commission that looks entirely plausible. Zero is explicitly NOT blank.
- [x] **Both now return HTTP 422 `invalid_input` with the message**, not a bare 500 `server_error`. Small addition beyond the brief, and worth it given the next line.
- [!] **ROLLOUT: 3,697 of 4,474 Solar records (83%) have a blank sales company** and will now refuse to recalculate. Survivable only because **exactly 1 record has a calculated budget today** — nothing in production depends on recalc. **Populating that field is a data task that must happen before any bulk recalc.**
- [x] Manager (.04+.015) and setter (Setter__c read-through) unchanged.
- [x] **D21 AMENDMENT (2026-08-22, Harmon ruling): commission burden = 75% × (management + setter) ONLY.** Neither rep line is burdened — not the external one and **not the internal redline commission**, which Stage 2 as first built did burden. Fixture internal-deal burden **10,939.50 → 415.50**, now identical to the same job sold externally. **Supersedes the REVISED sheet's J12**, whose burden array includes the internal rep cell — do not restore it to match the workbook. The external worked example was already 75%×(mgmt+setter), so every cell and field expectation survived untouched.
- [!] **The fixture cannot catch a burden-basis regression** — it is an external deal, so the rep cell is zero and old and new formulas agree to the cent. Three behaviour tests pin D21 instead: internal at 415.50, external==internal, and a 10× rep amount moving burden not at all. **188 checks** (was 186).
- [x] BURDENEXR·SALESCOMM mapping row: amount is the single `Commission_Burden_Amt__c` field so no component arithmetic to change, but its `note` named the old basis and is corrected — that note is what a reader checks the number against.
- [x] Retired `Sales_Rep_Commission_PPW__c` + `Internal_Rep_Commission_PPW__c` from INPUT_FIELDS and every calc read. A test pins that they are **inert** — repopulating one out of habit changes no output and does not resurrect the old ambiguity error.
- [x] Snapshot workbook: J7/J8 now carry the **derived** $/W on whichever side the deal routed to (0 on the other). Test asserts `J7 × watts = K7` and `J8 × watts = K8`, so the snapshot can never show a rate that fails to explain its own total.
- [x] Fixture re-pinned: non-commission cells still the REVISED workbook's cached values, commission block and downstream to the redline example (17112 / $1.9445). All old 2200-based expectations **gone** (grep-verified for 2200, 2754, 3169.5, 33332.5, 8775.02). **188 checks pass**, up from 175 (186 at Stage 2, +2 for D21).
- [x] **GP is negative in the fixture (−6,136.98) and that is expected** — the workbook's COST example combined with the D19 COMMISSION model, which were never priced against each other. Documented at the assertion so nobody "fixes" it by tuning the contract, which would unpin the cost cells from the workbook.
- [x] Push-lambda guards re-verified: `Commission_Deal_Type__c` is still always set (test pins it), the marker guard still tests emptiness not membership (a pre-D19 record can legitimately hold `None`), and guard 1a is now purely stale/foreign-data defence since the calc can no longer produce both amounts. Comments updated; **38/38 push tests still pass, no code change needed.**
- [x] Docs: rework doc §4d (retirement, struck through), §4h (deployed), **new §4i** (the whole Stage 2 change), D19 row, guard note. TASKS/PROGRESS.
- [ ] **Follow-up, cosmetic:** `Internal_Rep_Commission_Amt__c` was deployed with a description saying it equals `Internal_Rep_Commission_PPW__c × watts`, which is no longer true. Worth a description-only alignment pass eventually; not worth a deploy on its own.

### Stage 3 — D20, the referral line the push creates — **BUILT 2026-08-22, SHIPS DISABLED**
- [x] **D20 recorded** (supersedes D13's template-ask). Harmon will NOT add a REFERRAL line to the RS/RSDC templates; the push creates it. Line spec verbatim: `GENO` · `OTHER` · `REFERRAL` · "Referral Fee" · `EA` · USD · no default qty/rate.
- [x] **Mapping key changed** `REFERRAL | OTHER | <N/A>` → **`GENO | OTHER | REFERRAL | Expense`**. Distinct InventoryID, so no collision with the `GENO | OTHER | <N/A>` sum row — two lines under one task. Own test: if those keys ever collapsed, the matcher would **SUM** two rows into one line and post the referral fee into the GENO other-costs total, silently and with a plausible-looking result.
- [x] **Three branches.** Present → update by guid (holds even with the gate open). Absent + 0 → inactive. Absent + non-zero → create → re-read → verify. **Re-push after creation takes branch 1, proven by a test** that creates, then pushes again at a different amount and asserts an update-by-guid, zero creates, and still exactly one referral line.
- [x] **Create-then-verify.** Four checks on the re-read: exactly one line with the key, a guid, the amount we sent, and `AccountGroup`/`Type` as expected. Those last two may be **derived by Acumatica** from the item's posting class — and both are key parts, so a derived value means a real line under a key the mapping never matches again. The verifier looks up a near-match on task+inventory first, so the message names the key part that changed instead of reporting a line that is sitting right there as missing. (That flaw was caught by its own test on the first run.)
- [x] An unverified create **aborts before any other line is written** — creates run first so the one unknown-state case is not buried under twenty successful updates.
- [x] **Guarded to one key**, three redundant conditions (opt-in flag + exact key + gate), re-checked inside the create function. A row that opts in without being the referral line gets the ordinary missing-line abort; tested.
- [x] **GATE: `CREATE_GATE` — a repo constant, NOT an env var.** An env var can be flipped in the AWS console with no commit and no review, and we were burned once by a load-bearing untracked dashboard setting. A test asserts the committed value, so a change in **either** direction is a visible diff.
- [x] **SANDBOX HAND-PROOF PASSED 2026-08-22** (Tim, project `R261065`). PUT-without-id inserts; `AccountGroup`/`Type` come back `OTHER`/`Expense` **derived from the REFERRAL item's posting class** and agreeing with the mapping, so `REFERRAL_LINE_KEY` was already correct and **no mapping change was needed**; update-by-guid updates in place; no duplicate, count 1 throughout. Recorded in the runbook's §Results.
- [x] **GATE OPENED** in a reviewed commit. Test renamed to `the create gate ships OPEN, on the strength of the sandbox hand-proof` and now asserts `true`.
- [x] **Closing the gate remains a complete rollback**, not a half-state — an absent line with a real referral fee reverts to the pre-D20 loud abort before any PUT. Its own test, so "set it back to `false`" stays a real answer.
- [x] **Runbook hardened for the NEXT write-proof: a tenant-identity check (new Step 2) before the first write.** Sandbox and production share a base URL and the sandbox is a refreshed copy of live, so project IDs exist in both and a transcript cannot self-certify which system it hit. Step 2 records `client_id` + `username` + a server-side `/Company` read, and both must agree. Noted honestly in §Results that this run predates the check, so its sandbox attribution is Tim's attestation rather than something the transcript proves.
- [x] Tests: **57** (was 38). All three branches, gate open and closed, four ways a create can go wrong (rejected / 200-but-nothing / 200-but-duplicated / wrong AccountGroup), plus a create resolved against the **real 38-line RS harvest** — which a scaffold built from MAPPING_ROWS cannot prove, since it agrees with the mapping by construction.
- [ ] **WATCH on the first production referral job:** `summary.created` should be `1` on the push that first posts a referral fee for a project and `0` on every push after. Ever `1` twice for the same project → verification is not working; close the gate and inspect.
- [x] Docs: rework doc D20 + **new §5b**, D13/D18/§5 table/conditional-rows table amended, `acumatica-budget-push.md` "never insert" note and Q12a, new runbook.

### Consequences already recorded
- [x] **Q7 OBSOLETED and §4e CANCELLED.** Per-adder commission formula fields are not needed and will not be built — adders now reduce the commission pool in aggregate, so there is no per-adder rate to define.

## PO engine + attribute sync — the three TODOs closed (2026-08-22)

Branch `feat/redline-commissions`. **Build only — nothing deployed, both write paths gated off.**

### Stage A — dealer→vendor map (D4) — DONE
- [x] `docs/integrations/dealer-vendor-map.csv` committed (53 rows) as the **source of truth**; `scripts/generate-dealer-vendors.mjs` emits `lib/acumatica-dealer-vendors.js`, and `--check` fails a stale build (a test runs it, so an un-regenerated CSV is a red suite rather than a stale lookup).
- [x] **Trim, then EXACT match** — deliberately stricter than the tax-zone map. Those are free-text city names a human typed; these are picklist values, so a near-miss is a signal rather than a spelling to forgive.
- [x] **Four distinct refusals, never a guess:** `internal` (Harmon Solar), `inactive` (Derek Anderson → 01863, fails loudly per D4), `unmapped`, `blank`. Each names a different fix, which is why they are not one error.
- [x] The internal exclusion is **belt-and-braces** — the deal-type gate in `planCommissionPos` is the primary defence and doesn't consult the sales company at all. Both are tested, including the "gate bypassed" case.
- [x] Ten dealers carry two picklist spellings each, mapped to one VendorID — including `Residental` / `Residential Solar Brokers`, where deleting the misspelling would break every deal carrying it.
- [!] **⚠ Q14 (Harmon): 19 of 56 active picklist values have NO vendor, and 128 existing Solar records carry one.** Each is a commission PO that will refuse until Harmon supplies the VendorID. `scripts/verify-dealer-vendor-coverage.mjs` lists them with record counts.

### Stage B — commission PO engine (D22/D23, D25/D-057/D-060) — 🟢 LIVE, PO_GATE OPEN
- [x] `lambdas/sundial-acumatica-commission-po/` — **62 tests**. M1 = `min(50%, $2500)`, M2 = balance; **the R251282 live split (2500 / 4814) is the pinned case**. M1 rounded, M2 the remainder, so they always sum to the cent.
- [x] **Create body MINIMAL** per the specimen — Account/Subaccount/TaxCategory/Warehouse/Branch/LineType are all DERIVED and none is sent. Sending them would put a second, silently-drifting copy of Harmon's item configuration in the repo. They are **verified** against the specimen on re-read instead.
- [x] Create-then-verify, freeze rule (`Open`/`On Hold` updatable; frozen statuses report the delta for M2), and **idempotency by stored OrderNbr — never a description scan**, which would match a hand-typed PO and miss a renamed one.
- [x] **Caught in build:** an early version listed `Status: "Open"` among the derived defaults, so verification rejected every On Hold order — and blamed the specimen. Status is lifecycle state; it is now checked only where it means something (the freeze rule, and "a new PO must not arrive already frozen").
- [x] **Caught by the hand-proof: `Terms` had the same bug.** Specimen (vendor 02118) is `30D`, the proof PO (vendor 01736) is `DOR`, and both are right — Terms derives from the VENDOR. It would have rejected a good Blue Sky Solar PO on the first live job. Now **recorded, not asserted** (`RECORDED_HEADER_FIELDS`), and regression-pinned.
- [x] ~~BLOCKER 1 — §4f fields.~~ **Approved as proposed 2026-08-24 and packaged: `salesforce/v4-commission-po-fields/`** (8 fields, Text(20) order numbers, restricted status picklist, collision-checked against 490 live fields).
- [x] ~~BLOCKER 2 — Q13.~~ **Resolved 2026-08-24 (D-057), and it dissolved rather than being answered:** both POs are raised on the first budget push, so there are no triggers. The dates are what each PO CARRIES — M1 `Audit_Date_and_DateTime__c`, M2 `Scheduled_Install_Date__c` → line `Requested`/`Promised`, blank sends nothing.
- [x] **Write-back built** — `syncCommissionPos()`. M1's OrderNbr is stored **before M2 is attempted**, so an M2 failure cannot lose it and cause a duplicate M1 on the next push.
- [ ] **TIM: deploy `salesforce/v4-commission-po-fields/`**, then grant the integration user **Read + Edit on all 8**. Without Edit on `Commission_PO_M1_Number__c` the engine raises a real PO, loses its number, and raises a second one next push.
- [x] ~~TIM: deploy the §4f package + FLS.~~ **DEPLOYED 2026-08-24 with Read + Edit FLS.**
- [x] **BLOCKER 3 — hand-proof re-run 2026-08-24.** Gate opened in a reviewed commit (D25/D-060).
  - [x] **Step 8 re-run: Acumatica ALLOWS a PUT to a Canceled PO** (200, change persisted). **Our freeze rule is the SOLE protection.** Hardened: deny-by-default, unbypassable, tested against unknown/empty/null/missing statuses and casing variants. Only `Canceled` was tested — all frozen statuses treated as never-touch regardless.
  - [x] **Spelling bug found while pinning it:** Acumatica sends `Canceled` (one L); `FROZEN_STATUSES` said `Cancelled` and had never matched. Harmless only because that list is documentation and the guard is the allow-list — the near miss that justifies deny-by-default.
  - [x] **Step 9 cleanup: PO `016442` Canceled**, confirmed through the API.
  - [!] **Step 7's probe is BUGGY — 28 on both runs** (the vendor's whole PO history; the description filter isn't comparing what it claims). Ruled a runbook defect, not a gate blocker: idempotency is the stored OrderNbr and never a scan, guid/OrderNbr were unchanged across the first run's update, behaviour is tested. **Accepted residual risk.**
  - [ ] **FOLLOW-UP: fix the step 7 probe.** Until then the first-live-job watch is the compensating control, not boilerplate.
  - [ ] **⚠ FIRST-LIVE-JOB WATCH: exactly one PO per milestone per project, ever.** A second M1 on any project ⇒ close `PO_GATE` before anything else. That is a duplicate payment, not a reporting glitch.
  - [x] ~~Q15: is `BizRun Tenant` the sandbox or production?~~ **RESOLVED — BizRun IS the sandbox** (original handoff fact); both runs' writes confirmed in both UIs. The contradiction was in the docs: **`sundial/acumatica/connected-app` is a POINTER whose contents change** (BizRun through the rework, repointed at live at the end of the release window), so "the live secret" / "the sandbox secret" is wrong in both directions. §1 of the rework doc now describes it as a pointer; both runbooks' step 2 reads the `client_id` suffix and says why it is not skippable.
  - [x] ~~Q16: should every commission PO be `30D`?~~ **RESOLVED — Terms is per-vendor**, derives from the vendor record. Code assumption stands; `Terms` is out of `SPECIMEN_DEFAULTS` and nothing asserts it. No Acumatica change.

### Stage E — attribute sync (Q10 closed, D24/D-059/D-060) — 🟢 LIVE, ATTR_GATE OPEN
- [x] **SALESPERSO = `Sales_Company_Harmon_Solar_or_Third__c`.** Documented that it therefore carries the selling COMPANY, not a person — "Harmon Solar" on internal deals.
- [x] `lib/acumatica-attributes.js`, 15 tests. Reproduces R251282's live values exactly: SLSCOM 2500/4814, MGRCOM 382.80/127.60, MGMTOR 143.55/47.85.
- [x] **The rep pair follows a different rule from the other two** — third-party is the capped milestone split, **internal is 75/25** (D16), and it reads the internal amount field. Using the capped rule would understate the first payment on every internal job over $5,000, which under D19 is most of them.
- [x] Blanks are **omitted, never sent as `""`** — an unreached milestone is not a cleared one, and blanking would let the sync erase hand-entered values.
- [x] ~~TIM: run `docs/integrations/acumatica-attribute-sync-runbook.md`.~~ **Run 2026-08-24 on R261065 — clean. See §Results.**
- [x] **⚠ THE ONE THAT MATTERED — a partial `Attributes` PUT MERGES** (D24). Writing one attribute left the other ten untouched. The omit-blanks protection works, **no read-modify-write redesign is needed**, and the builder ships unchanged (15 tests). Direct evidence it earns its keep: R261065's `SLSCOM1/2` were `1538.00`/`2138.00`, matching neither commission rule — hand-entered values in exactly the fields a replace would have wiped.
- [x] **A PUT also CREATES an attribute the project does not carry** — 4 of the 14 were absent (not blank) on R261065 and the run added all four. Only works where the project's *template* defines it.
- [x] **ISO dates accepted as sent** (`2026-07-14`), echoed as `2026-07-14 00:00:00.000`. `formatAttributeValue` needs no change — but any comparison must be **by date part**, or every date reads as a failed write.
- [x] **`SALESPERSO` is free text** — `Familia Sicairos` written over `Property Upgrades`. Not a controlled selector, so no second lookup table in the shape of the D4 map.
- [x] **Sending `''` clears** a value, so "omit" and "send empty" really are different things.
- [x] ~~Q17 (Harmon): decimal formatting.~~ **RESOLVED — PAD, and done.** Money to 2 decimals (`2500.00`, `382.80`), KW to 3 (`8.360`), matching the hand-entered convention. `ATTRIBUTE_DECIMALS` + a `decimals` argument on `formatAttributeValue` — per-attribute, since Harmon's convention is not uniform; a non-numeric value passes through rather than becoming `NaN`. The pinned R251282 expectations are now **textually** identical to the live pull.
- [x] **Verify-by-re-read APPROVED and BUILT** — `verifyAttributeWrite` returns `missing` (accepted with a 200, then discarded) and `mismatched`, comparing **dates by date part** because Acumatica echoes `2026-07-14` as `2026-07-14 00:00:00.000` and a string compare would flag all five dates every run. **24 tests, up from 15.**
- [x] **STANDING HAZARD, documented as such:** an unknown `AttributeID` returns `200` and is silently discarded. It is how the API behaves and will not change; anything writing attributes must assume it.
- [x] **WIRED 2026-08-24** — `syncProjectAttributes` (PUT + verifying re-read behind `ATTR_GATE`) runs from the budget push worker after the budget lines are written. JOBTYPE is deliberately not sent: the worker can only infer RS/RSDC from which lines a scaffold has, and inference is not authority, so the merge preserves what Layer-1 wrote.
- [x] ~~⚠ NEXT FIELD PACKAGE: `Attribute_Sync_Status__c` / `Attribute_Sync_Error__c`.~~ **BUILT — `salesforce/v5-attribute-sync-fields/`** (3 fields: status picklist, error, synced-at). Written by **both** the push worker's Stage E and the new attribute-only path, from **one** mapping function, so they cannot disagree about the same outcome. Collision-checked against the live describe (498 fields).
- [ ] **TIM: RE-DEPLOY `salesforce/v5-attribute-sync-fields/`** (re-zip — the `.object` changed) + Read/Edit FLS for the integration user. First attempt failed on one field; fixed below.
- [x] **Deploy failure fixed: `Value too long for field: Description maximum length is:1000`.** `Attribute_Sync_Status__c`'s description was 1,137 chars; trimmed to 929, keeping the part a reader cannot reconstruct from the value names (why `Unverified` is not `Failed`).
- [x] **⚠ NEW BUILD GATE — `salesforce/field-limits.mjs`.** Description 1,000 / inlineHelpText 255, asserted before any generator writes, reporting EVERY offender with length and overage rather than one per deploy. Wired into the v4 and v5 generators; both now print headroom so a near miss is visible. 6 tests, registered in `npm test`. **v4 is at 975/1000 on `Commission_PO_M1_Number__c`** — deployed fine, one sentence from the same failure. v4's generated output is byte-identical (verified), so the deployed package is unaffected.

### Attribute-only sync — legacy / non-budgeted projects (D26/D-061) — BUILT
- [x] **`POST /projects/{recordId}/budget/attributes-sync`** — new mode on the budget-push Lambda (dispatches on the resource path, since both routes carry `{recordId}`), JWT + tenant, plus a direct-invoke equivalent `{ attributesSync: true, recordId }`.
- [x] **ONE gate: a linked `Acumatica_Project_ID__c`.** No calc-status check, no deal-type guard — those stop a wrong *budget* being posted and this posts none; a legacy record legitimately has neither, so gating on them would refuse the exact records this serves.
- [x] **Writes `NON_COMMISSION_ATTRIBUTES` only** — 5 dates + KW + SALESPERSO, populated-only. Never `SLSCOM*`/`MGRCOM*`/`MGMTOR*`, never `JOBTYPE`.
- [x] **Three independent protections for Harmon's hand-entered figures:** scope (never in the body; filter lives inside `buildProjectAttributes`), merge (D24), omit-blanks. They fail in different ways, which is why all three are specified rather than one.
- [x] **Verify-by-re-read mandatory** — the silent-200 hazard is a property of the API, not the caller.
- [x] **Synchronous** — 5 round trips, nowhere near the ~29s cap. Async would cost an immediate answer for nothing. Deliberately unlike the push route next door.
- [x] **No gate constant** — proven-safe mechanic, smaller attribute set, and `ATTR_GATE` already covers this path via `syncProjectAttributes`.
- [x] ~~TIM: run `scripts/wire-attributes-sync-route.ps1`~~ **ROUTE IS LIVE.** First run died at `put-method` having already created resource `4byuka`, leaving a method-less resource and no usable error. Repaired against the live gateway and deployed (`ehwyey`); verified: POST + bad bearer -> **JSON 401** `AUTH_INVALID_TOKEN`, no-auth -> 401 `AUTH_NO_TOKEN`, OPTIONS preflight -> 200 with `OPTIONS,POST`, ACAO echoes the production origin.
- [x] **Root cause: `--api-key-required $false` renders as the bare word `False`.** The CLI has no value-taking form, so it errored `Unknown options: --api-key-required, False` and put-method never ran. **`2>$null` then swallowed that message** — under `$ErrorActionPreference='Stop'` a native command's stderr becomes a terminating `NativeCommandError`, killing the script and discarding the explanation. Both were already documented in `wire-design-request-route.ps1`; the new script had not adopted the pattern.
- [x] **Script rewritten**: `--no-api-key-required`; an `Invoke-Aws` helper that captures stderr, strips PowerShell's ErrorRecord decoration, checks `$LASTEXITCODE` after **every** call, and tolerates named "already exists" outcomes so a partial run is repaired by re-running; MOCK template and CORS response-params via **no-BOM JSON files** (the CLI's shorthand map splits on commas regardless of quoting, and `'Content-Type,Authorization'` contains one); pure ASCII. Verified: parses clean, and a full idempotent re-run tolerated every step.
- [x] **Pre-deploy gate added**: the script now refuses to `create-deployment` if ANY method on the API lacks an integration — that state blocks every deploy on the API, not just its own route, and the symptom points nowhere useful. Currently 66 methods, 0 orphans.
- [ ] **TIM: redeploy `sundial-acumatica-budget-push`** — the route is wired and live, but it dispatches on code that is not deployed yet. Until then the route reaches the OLD bundle, which has no `isAttributesSyncRoute` and will fall through to the budget-push handler.
- [!] **⚠ LATENT: `.ps1` scripts must be pure ASCII (or carry a BOM).** Windows PowerShell 5.1 reads a BOM-less file as ANSI, so a UTF-8 em dash inside a `Write-Host` string breaks the parse. `scripts/wire-attributes-sync-route.ps1` is now ASCII-only and parses clean; **`scripts/wire-budget-push-route.ps1` still has the same em dash and fails `Parser::ParseFile` with 3 errors** — verify it parses before the next run rather than discovering it mid-wiring. Same family as the known `Compress-Archive` / no-BOM `file://` traps.
- [x] **Incidental fix:** `generate-dealer-vendors.mjs --check` compared raw bytes, so it reported STALE after any `git checkout` on Windows (CRLF working copy vs LF generator output) — the guard fired on a checkout artifact instead of real drift. Now compares normalised content.
- [ ] **TIM: restore R261065's attributes** — runbook step 9, pre-filled with the original values. **Status was left unfilled in the ruling message; still assumed outstanding.**
- [ ] **HARMON: flag the behaviour change before this ships.** R261065's `SLSCOM1/2` (`1538.00`/`2138.00`) match neither commission rule — Harmon hand-enters these attributes today. On integration-managed jobs **the sync is authoritative and will overwrite them.** Intended, but they should hear it from us rather than notice it.

## MAPPING_ROWS v3 + re-harvest prep (2026-08-20, Workstream C)

Branch `feat/mapping-v3`. **Build + report only — no deploy, no live push.** Gate discipline: nothing pushes until the re-harvest verifies.

- [!] **BRANCH BASE NOTE: `feat/budget-calc-v2` was NOT merged to master.** This branch is cut from `feat/budget-calc-v2`, not master — master still has the v1 HOLLAND calc, so a branch off it could not have done step 1 at all. Merge `feat/budget-calc-v2` first and this fast-forwards cleanly. (Both SF field packages ARE deployed — verified in the org; it is only the git merge that is outstanding.)
- [x] **Calc follow-up: the 8 §D outputs are now written back.** Promoted into budgetCalc's `fields` map (which is what handler.js PATCHes) and kept in `extras` so existing readers don't break. `Commission_Deal_Type__c` maps the internal token to the **picklist label** — writing `'third_party'` to a restricted picklist would be rejected on every save. Fixture 166 → **175** (7 new field assertions + 2 behaviours).
- [x] **MAPPING_ROWS v3** — 20 active rows. Four commission lines each with ONE source, the four D11 standalone lines, GENM, single-row GENO, both income lines, Dealer Fee. All v1 safety rules preserved (exact literals, `RESIDENTAL`, `<N/A>`, sum-into-one, skip-zero expense-only, income-always, fail-loud on ≠1).
- [x] **Three v1 rows collapsed because v2 field meanings changed them into double-counts:** GENO 3→1 (`Total_Other_Budget__c` already contains CO fee + permit), GENA sum→1 field (`Audit_Labor_Cost__c` is already audit+QA), SLMC + SLPC-overhead → the single `Management_Commission_Amt__c`. Each has a test named for the double-count it prevents.
- [x] **Setter source fixed:** `Geo_Commission_Amount__c` (input rate, always 70) → `Setter_Commission_Amt__c` (what applied, 0 with no setter). v1 would have posted 70 on every job.
- [x] **`*` added to the amount-expression grammar** so SOFTWARE and REFERRAL can read `Price__c*Qty__c` — they have no dedicated output field (extras-only by the gap review) and the push reads fields, not the calc's return value.
- [x] **Two fail-loud guards:** `commission_deal_type_ambiguous` (both rep amounts non-zero — skip-zero can't catch it since neither is zero) and `pending_harvest_line_has_value` (a non-zero DC rebate with no harvested key aborts rather than dropping the income).
- [x] **v2-DATA ROLLOUT GUARD** — `Commission_Deal_Type__c` must be populated before anything is written. Only budgetCalc v2 sets it, so blank = the record's stored numbers came from the v1 engine. Without this, a v1 record pushed through v3 mapping **succeeds silently with a wrong budget** (GENO missing CO fee + permit, zeros to the four D11 lines, nothing to SLPC OUT) — every key still matches, so nothing fails. Enforced twice: `handleHttp` Gate 1b → **409 `BUDGET_CALCULATED_BY_PREVIOUS_ENGINE`** ("Budget was calculated with the previous engine — run Recalculate Budget first.") so the button fails immediately rather than 202-then-async-fail; and in `writeBudgetLines` for the worker / dry-run / direct-invoke paths. **`'None'` is a VALID v2 marker** (calc ran, no rep PPW populated) — the test is emptiness, not label membership.
- [x] **SOFTWARE + REFERRAL amount source confirmed:** price × qty read straight off the adder fields (`Adder_Software_Fee_Price__c * Adder_Software_Fee_Qty__c`, same for Referral). Both have no dedicated output field; the push reads record fields, not the calc's return, so it multiplies itself — identical to what the calc computes for a pass-through row.
- [x] **28 tests** for a Lambda that had none; suite **321** green.
- [!] **⛔ GATE — TIM: run the two reconciles.** Payloads, output-reading commands and the five pass conditions: `docs/integrations/acumatica-budget-push.md` → "v3 RE-HARVEST RUNBOOK". Supply a live **RS** Solar record id and a live **RSDC** one. **No v3 push until both come back with `problems: []`.**
- [ ] **5 of 20 keys are `provisional`** — 3rd-party commission (`SLPC  OUT · OTHER · M1&M2COM`, note the TWO spaces) and the four standalone lines (ENGR / SUBCON / SOFTWARE / REFERRAL). A wrong guess aborts the push loudly rather than mis-posting, but each must be confirmed and flipped to `harvested`.
- [ ] **DC REBATE has no key at all** — declared in `PENDING_HARVEST_ROWS`, deliberately outside the active mapping so RS projects still push. Fill it from the RSDC reconcile and move the row into `MAPPING_ROWS`.
- [ ] **Q12a — does the live RS scaffold contain REFERRAL / SOFTWARE / ENGR / SUBCON?** D13 says REFERRAL is a new task code absent from the v1 sandbox scaffold. If it is missing from live too, that is an **Acumatica template change**, not a code fix.
- [ ] **Q12b (Harmon):** does BALANCE income include the DC rebate, or does the rebate stand alone? v3 assumes stand-alone so the two cannot double-count.
- [ ] **Q12c (Harmon):** is `DLR` genuinely an expense line? The calc already subtracts the dealer fee from Balance of Revenue, so carrying the v1 expense row may be a v1 double-count. Kept for now because dropping a line that exists in the live scaffold would leave it unwritten.
- [ ] **Then:** MAPPING_ROWS freeze and the supervised live end-to-end. ~~RSDC template selection (`resolveProjectTemplate`)~~ **DONE 2026-08-26** — see below.

### RS/RSDC template selection — **BUILT 2026-08-26** (branch `fix/rsdc-template-selection`, NOT deployed)

Production bug: Layer-1 hardcoded `resolveProjectTemplate(DEFAULT_PROJECT_TYPE)` with a map
containing only `RS`, and selected no domestic-content field at all. Every project ever created
was scaffolded RS. Specified in the rework doc since the first draft, never implemented.

- [x] **`sundial-acumatica-push`** — `PROJECT_TEMPLATE_MAP` gains `residential_solar_dc: "RSDC"`;
      new `isDomesticContentEligible(cust)` picks the project type per record;
      `Domestic_Content_Eligible__c` added to `CUSTOMER_FIELDS` (existing SOQL, no second query);
      `summary.project.domesticContentEligible` added next to `summary.project.templateId`.
- [x] **`sundial-budget`** — the DC rebate toggle moved OFF `Sundial_Solar__c.Domestic_Content__c`
      (free text, permissive parse) ONTO `Sundial_Customer__r.Domestic_Content_Eligible__c`, the
      same picklist the template reads. One field drives both, so they cannot disagree —
      which is the exact state the DCREBATE row aborts on. `Domestic_Content__c` is out of
      `INPUT_FIELDS` and **is no longer read by any Lambda**.
- [x] **`sundial-acumatica-budget-push` needs no change** — its DCREBATE row keys off the calc
      output `DC_Rebate_Amount__c` and off which scaffold exists. Verified, nothing there reads
      `Domestic_Content__c`.
- [x] **Tests green** — suite 496 (budget 208 checks incl. both DC branches + the picklist rule).
- [!] **TIM: remediate the one known production project** created RS that should have been RSDC —
      delete-and-recreate in Acumatica. Not fixable by this code change.
- [ ] **Deploy** `sundial-acumatica-push` + `sundial-budget` after review.
- [ ] **Stale metadata:** `salesforce/v2-budget-output-fields/generate.mjs` still describes
      `DC_Rebate_Amount__c` as keyed off `Domestic_Content__c`. Needs a metadata deploy to fix;
      left alone deliberately.

### Harvest applied (2026-08-20, D18) — R261077 RS / R261066 RSDC

- [x] **`SLPC OUT` is ONE space.** Both live scaffolds agree; the REVISED sheet's two-space H7 label is a typo. Key fixed, `keyStatus` → harvested, test asserts the single-space form.
- [x] **ENGR / SUBCON / SOFTWARE confirmed present** exactly as §5 guessed — all three flipped provisional → harvested. **No provisional keys remain.**
- [x] **DCREBATE activated** with the harvested key `DCREBATE | BILLING | <N/A> | Income`, **conditional**: present (RSDC) → income-always, written even at 0; absent (RS) → inactive at 0, but **aborts** when the rebate is non-zero with a message saying the project needs the RSDC template. `PENDING_HARVEST_ROWS` is now empty — kept (not deleted) as the mechanism for the next unkeyed line.
- [x] **Q12b settled by live math: BALANCE excludes the rebate.** No change to the BALANCE row.
- [x] **REFERRAL confirmed ABSENT from the live template** (both projects, as D13 predicted). Marked `scaffoldOptional` with `keyStatus: harvested_absent`.
- [x] **Skip-zero now runs BEFORE the ≠1-match check** for expense rows — the actual fix, and applied generally, not just to REFERRAL. Requiring a scaffold line for a row you are not going to write to is not a safety property, and under the old order the missing REFERRAL line failed **every** push including the ~all jobs with no referral fee. **Income stays exempt** (income-always must match or fail) and **reconcile stays structurally strict** (no amounts = every non-optional row must match), so the leniency exists only where there is genuinely nothing to write.
- [x] **New `inactive` bucket** alongside `matched`/`problems` — rows correctly doing nothing on this project, surfaced rather than swallowed.
- [x] **Reconcile output refreshed** from the v1-era `gate5b` strings to the v3 gates.
- [x] **Harvest dumps committed** at `lambdas/sundial-acumatica-budget-push/harvest/` and regression-tested, so a template change under us fails a test instead of a push. 38 vs 39 lines; the RSDC delta is exactly the one DCREBATE line (asserted).
- [x] **Offline re-verify: RS 19 matched / 2 inactive / 0 problems · RSDC 20 matched / 1 inactive / 0 problems.** (The brief predicted 18/19 — the extra one is the `SLPC OUT` fix moving a row from problems into matched.) 38 tests in this Lambda, suite **331** green.
- [ ] **TIM: re-run the live reconcile after merge/deploy** to confirm against the org rather than the saved dumps.
- [!] **HARMON: add a REFERRAL line to the RS + RSDC templates.** Until then any job carrying a referral fee aborts with "Acumatica template has no REFERRAL line…". Jobs without one are unaffected.
- [ ] **Q12c still open (Harmon):** is the `DLR` dealer-fee expense line correct, given the calc already nets the dealer fee out of Balance of Revenue?
- [ ] **Gate 5b still open:** Harmon sign-off on setter commission → APPT COM.

## v2 budget — output fields + field alignments (2026-08-20, two packages)

Gap list reviewed + approved. **Both packages are PACKAGE-ONLY — Tim deploys.** Then MAPPING_ROWS v3.

### Package 1 — `salesforce/v2-budget-output-fields/` (ADDITIVE, 8 fields, Solar only)
- [x] The §D approved set: `Internal_Rep_Commission_Amt__c`, `Management_Commission_Amt__c`, `Setter_Commission_Amt__c`, `Commission_Deal_Type__c` (restricted picklist `3rd Party`/`Internal`/`None`), `DC_Rebate_Amount__c`, `Engineer_Stamps_Cost__c`, `Subcontractor_Cost__c`, `Total_Other_Summary__c`. All Currency(16,2) except the picklist.
- [x] **Collision check clean** on both objects, live describe 2026-08-20.
- [x] Gap doc updated with the disposition table — 8 got homes, 7 stay `extras`-only (fine for now).
- [ ] **TIM: deploy.** Explorer-zip → Workbench → Check Only (expect 8/8) → deploy → **FLS: integration user Edit, everyone else Read-only** (they are calc outputs; an editable one is a trap the next recalc overwrites).
- [ ] **FOLLOW-UP (calc side, not built): promote the 8 from `extras` into the `fields` map** in `budgetCalc.js` so `handler.js` actually writes them. Deploying the metadata does NOT populate them. Small change; deliberately not bundled so the fields can land first.

### Package 2 — `salesforce/v2-field-alignments/` (⚠️ MODIFY, 20 fields)
- [x] **Generated by reading each field's LIVE definition and changing exactly one attribute.** A modify deploy replaces the whole field definition, so descriptions/help/defaults are carried through verbatim rather than re-typed. `generate.mjs` re-reads the org every run.
- [x] Defaults: `Battery_Install_Hours__c` 0→16 and `NS_Adder_1/2/3_Markup_Percent__c` →25, **on BOTH objects** — both are create-mapped, so Solar-only would be overwritten by a blank Customer value on every new project. Divergent types preserved (Solar `Percent(14,4)` / Customer `Percent(3,3)`).
- [x] Relabels: `Adder_Upgrade_225_Price/Qty` → "225 Upgrade-Overhead" (each object's own label style preserved), `Gateway_Unit_Cost`/`Gateway_Qty`/`Gateway_Cost` → "Tesla Expansion Pack …".
- [x] **`Sales_Rep_Commission_PPW__c` EXCLUDED — already relabelled in the UI** to "3rd Party Rep Commission $/W" (verified both objects). The generator asserts the expected label and warns if it ever finds otherwise.
- [ ] **TIM: decide the one `[OPT]` entry.** `Internal_Rep_Commission_PPW__c` label → "Internal Rep Commission $/W", for consistency with the `$/W` form you chose. **Not in the brief** — delete the two `optional: true` entries from `generate.mjs` and re-run to drop it.
- [ ] **TIM: REGENERATE before deploying** (`node salesforce/v2-field-alignments/generate.mjs`) so carried-over attributes match production at deploy time. Then Explorer-zip → Check Only (expect 20/20) → deploy. **No FLS step** — a CustomField modify does not touch FieldPermissions.
- [ ] **TIM: verify descriptions survived** — that is the attribute a bad modify package silently eats. Spot-check `Battery_Install_Hours__c` (default 16, description still starts "TOTAL battery install hours (S3). CAUTION: …") and `Gateway_Unit_Cost__c` (label changed, default still 878.64, description intact).
- [!] **Defaults do NOT backfill.** Every existing Solar record keeps `Battery_Install_Hours__c = 0` and will keep producing **zero battery labor** until someone sets it. That is a data fix, not a metadata one — decide whether it needs a bulk update.
- [ ] Known cosmetic follow-up: the `Gateway_*` **descriptions still say "Gateway"** (e.g. "Unit cost of Tesla Gateway (or equivalent)"). Only labels were in scope.

### Excluded by decision
- [ ] **`Domestic_Content__c` text → checkbox conversion — SEPARATE TASK, not in either package.** A type conversion is a different risk class from a default or label: it rewrites stored data, can fail partway on rows whose text does not convert, and is not cleanly reversible. The calc parses the text permissively (`YES`/`Y`/`true`/`1`, case-insensitive, defaulting to NO) so nothing is blocked. Worth doing — a free-text field driving a $0.45/W income line is fragile — but on its own, with a data audit first.

### Zip discipline (all three v2 packages)
- [x] READMEs now carry the warning: **Explorer "Send to → Compressed (zipped) folder" only. NEVER PS 5.1 `Compress-Archive`** — it writes backslash path separators and Workbench cannot read the entries, failing with a misleading "no components" error. Added to the adder package README too.

## budgetCalc v2 — REVISED workbook engine (2026-08-20, Workstream B)

Plan: `docs/integrations/acumatica-budget-rework-v2.md` §3/§4, D1/D9-D17. Branch `feat/budget-calc-v2`. **Build + fixture only — NOT deployed. No MAPPING_ROWS, no push-lambda changes.**

- [x] **`template/budget-template-v2.xlsx` committed** (was untracked) and wired into `budgetWorkbook.js` + `prebuild.mjs`. **HOLLAND template + fixture DELETED**, not commented out (D1).
- [x] **`budgetCalc.js` rewritten to the REVISED layout.** Cell map rebuilt (E7 watts, F-column material, I/J summary block, adder rows 40-63, NS blocks 68/76/84/92/100).
- [x] **Commission model v3** (D9/D10/D16/D17): four inputs; management stored as two fields and summed for the SLMC line but kept split in outputs (attributes need MGRCOM*/MGMTOR* apart); setter gated on `Sundial_Customer__r.Setter__c` read-through; burden 75% × (internal + mgmt + setter), third-party excluded. **Both rep PPWs > 0 → hard error** (`COMMISSION_DEAL_TYPE_AMBIGUOUS`).
- [x] **Cost model** (D15): always reads `Adder_<X>_Cost__c`, never derives. Per-UNIT × qty flat; per-WATT × watts for Conduit Attic / Flat Roof / Roof Tile / Bird Blocking. **A blank Cost on a SELECTED adder throws** (`ADDER_COST_MISSING`) rather than costing zero.
- [x] **Full catalog + rollups** (§3, D11/D12/D13/D14): Tesla Expansion Pack on `Gateway_*`; adder labor at the Powerwall rate except Site Audit + Travel (blended); NS ×5 at the Powerwall rate; SUBCON stamps + subcontractor, SOFTWARE, REFERRAL as their own lines and all inside Total Job Cost; GENO absorbs Active Monitoring + LR Warranty; small systems revenue-only.
- [x] **DC rebate** 0.45 × watts. **Source field: `Sundial_Solar__c.Domestic_Content__c`.**
- [x] **`handler.js` INPUT_FIELDS** → 112 (new price/qty, 12 Cost fields, NS 4-5, `Internal_Rep_Commission_PPW__c`, `Domestic_Content__c`, `Sundial_Customer__r.Setter__c`). Nothing else in handler.js changed. Read-through SOQL verified live.
- [x] **166 checks green** (86 workbook cells / 48 SF fields / 14 extras / 18 behaviours), tolerance 0.011 — and the budget fixture is now **inside `npm test`** (it was a standalone script that could rot unnoticed).
- [!] **TIM — REVIEW `docs/integrations/budget-v2-output-gap.md` and decide.** 13 v2 values have no Salesforce field (internal + management + setter commission amounts, deal type, DC rebate, the four SUBCON/SOFTWARE/REFERRAL lines, N13 summary other, NS 4/5 totals). **No fields were invented** — they are returned in the calc's `extras`. A suggested minimum set of 8 is in §D of that doc. **Nothing is blocked on this**; it matters for the portal, reconcile, and post-hoc "why did margin move".
- [!] **TIM — 4 existing output fields CHANGED MEANING.** `Sales_Rep_Commission_Amt__c` is now third-party-only (0 on an internal deal); `Total_Other_Budget__c` is now the GENO line and **contains** `Constructive_Ops_Total__c` (double-count trap for any UI summing both); `Audit_Labor_Cost__c` is now audit+QA; `Total_Labor_Budget__c` is labor WITHOUT burden. Table in §A of the gap doc. The portal must be updated before it shows v2 numbers.
- [ ] **Follow-up: `Battery_Install_Hours__c` default is 0 in the org**, not 16 (§3 wants 16, BRADS had 20). Describe-verified 2026-08-20. A fresh Solar record gets zero battery labor until someone sets it. Belongs in the existing-field follow-up package with the relabels.
- [ ] **Follow-up: `Domestic_Content__c` is unrestricted TEXT.** A free-text field driving a $0.45/W income line is fragile; the calc parses affirmatives permissively and defaults to NO, but a picklist or checkbox is the right shape (sheet D3 is a YES/NO validation list).
- [ ] **NOT deployed.** No `deploy.ps1` run. Deploying replaces the live calc AND the snapshot template in one step, so it should follow the gap-list decision and a portal update, not precede them.
- [ ] **NEXT (Workstream C, separate task):** MAPPING_ROWS v3 + live RS/RSDC re-harvest (Q12). The calc emits every line the mapping needs, including the four D11 lines the v1 scaffold has no home for.

## v2 budget rework — SF field package (2026-08-20, Workstream A)

Plan: `docs/integrations/acumatica-budget-rework-v2.md` §4. Package: `salesforce/v2-budget-adder-fields/` (**58 fields**, Metadata API v62.0). **Package only — nothing deployed, no code changed.** Amended 2026-08-20 for D15 + the §4d addendum.

- [x] **§4a — 28 fields.** 7 new adders × Price + Qty × both objects. Price `Currency(16,2)` defaulted per the sheet catalog (2500 / 2950 / 350 / 750 / 100 / 600 / 500), Qty `Number(18,0)` default 0. All seven are flat-priced.
- [x] **§4b — 16 fields.** NS adder blocks 4 and 5 × 4 fields × both objects. **Types cloned per object from NS 1-3 on the live describe, which diverge:** Customer is `Percent(3,3)`/`Number(5,1)`, Solar is `Percent(14,4)`/`Number(17,1)` — neither matches the `Percent(3,4)`/`Number(16,2)` in the plan text. Markup defaults to 25 on both.
- [x] **§4c — 12 fields, Solar only. AMENDED per D15: every field now carries a STATIC DEFAULT** (261.40 / 341.40 / 175.20 / 1540.80 / 3220.80 / 1260.80 / 2175.20 / 250.00; per-watt 0.052 / 0.052 / 0.009 / 0.06). All null-=derive language removed from descriptions and inline help, replaced with the **per-UNIT (× Qty) vs per-WATT (× watts)** semantic and "changing an adder's PRICE does not auto-move its COST". The calc always reads these and never derives, so **a blank Cost field is now a bug, not a signal**. Every default re-derived from `(price − hours × 33 × 1.75) ÷ 1.25` and matched against the doc table.
- [x] **§4d addendum — 2 fields.** `Internal_Rep_Commission_PPW__c` on both objects, default 0, label "Internal Rep Commission PPW". Type cloned from `Sales_Rep_Commission_PPW__c`, which is a **`Number`, not a Currency**, despite its "$/W" label — `Number(4,3)` on Customer, `Number(15,3)` on Solar. Per D16 this field decides deal type: internal > 0 → payroll only, no POs.
- [x] **Collision check:** all 58 API names vs the live describe, 2026-08-20 — **zero hits** on either object (`Internal_Rep_Commission_PPW__c` re-checked when added).
- [x] **Per-watt 3 dp CONFIRMED, no longer a judgement call.** All four D15 per-watt defaults (0.052 / 0.052 / 0.009 / 0.06) land exactly inside 3 dp, so `Number(15,3)` matching the price side loses nothing.
- [ ] **TIM: deploy the package.** Zip the folder *contents* (package.xml at zip root) → Workbench → Migration → Deploy → Single Package → **Check Only first**, expect **58/58**, then deploy for real.
- [ ] **TIM: FLS — three audiences, and nothing works without it.** (a) integration user Edit on all **35 Solar + 23 Customer** fields (it already holds Edit on the existing adder/NS/PPW fields — mirror that); (b) rep-facing profiles Edit on the Customer Price/Qty + NS fields **and `Internal_Rep_Commission_PPW__c`** (a point-of-sale input), **mirroring whatever the existing equivalents grant** — the exact profile list could NOT be read from this session (the integration user lacks *View Setup and Configuration*, so `FieldPermissions` returns `INVALID_TYPE`); the README carries the SOQL to run as yourself; (c) **Cost fields are back-office-edit-only pending your call** — and now that they carry visible defaults they are *more* inviting to fiddle with, not less.
- [ ] **TIM: decide the Cost-field FLS** (recommendation: integration + back-office/PM Edit, reps read-only or hidden). Apply consistently across all 12 — the portal renders them as one section.
- [ ] **TIM: verify step for Cost fields is INVERTED from the previous build.** A new Solar record must show **every** Cost field PRE-POPULATED (Sub Panel 261.40, Structural 250.00, Bird Blocking 0.060, Roof Tile 0.009). **A blank one means the default did not take** — stop before anyone enters data, because the calc will read it as a zero-cost adder and silently inflate margin.
- [!] **D17 BLOCKER — `Setter__c` does not exist on `Sundial_Solar__c`.** Describe-verified 2026-08-20: Customer has `Setter__c` (Lookup → `Sundial_User__c`) **and** `Setter_Name__c` Text(120); **Solar has no setter field of any kind**; `harmon-crm/src/config/customer-to-solar-map.ts` explicitly excludes it (*"Sundial_Solar__c has no corresponding field"*). The calc runs Solar-side, so D17's setter-commission rule cannot fire. **Decide the shape before the calc work needs it:** a Solar `Setter__c` lookup + mapping entry (matches Customer, supports "any setter"), or a text mirror like `Sales_Rep_Name__c`, or read through `Sundial_Customer__c` from Solar. Not in this package — it is a calc dependency and a design call.
- [ ] **Follow-up (changes to EXISTING fields, deliberately not in the additive package):** relabel `Sales_Rep_Commission_PPW__c` → "3rd Party Rep Commission PPW" (its meaning changes the moment the internal field exists, so this should follow closely behind the deploy); relabel `Adder_Upgrade_225` → "225 Upgrade-Overhead"; relabel `Adder_Structural_*` → "Structural-Electrical Engineer Stamp"; relabel `Gateway_*` → Tesla Expansion Pack; Battery hours default 20 → 16; align `NS_Adder_1-3_Markup_Percent__c` default to 25 (currently 0 on Solar, unset on Customer — so the five NS blocks will not behave alike until this lands).
- [ ] **Minor: label convention.** New field is "Internal Rep Commission PPW" per spec; its siblings are "… Commission $/W". Say the word and it becomes "$/W" — one line in `generate.mjs`, before deploy.
- [ ] **DOWNSTREAM, NOT BUILT — §4g Create Project mapping additions.** The 23 new Customer fields are **inert until `customer-to-solar-map` copies them**; a deployed package alone does nothing for Create Project. Add the 14 §4a Price/Qty pairs, 8 §4b NS 4/5 fields, and `Internal_Rep_Commission_PPW__c`. **Never map the §4c Cost fields** — Solar-only by design.
- [ ] **DOWNSTREAM, NOT BUILT — portal config-sheet additions (harmon-crm).** Budget input sections for the 7 new adders, NS blocks 4/5, the COST adders (now with defaults — the UI hint is "per unit × qty" / "per watt", **not** "blank = use default"), and the two rep-PPW inputs with the D16 both-populated validation error. Per §10 Workstream F.

## @-mention alerts + user preferences (2026-08-18, D-056)

Runbook: `docs/integrations/comment-mention-alerts.md`. **Backend ships first** — harmon-crm's Settings UI cannot read a table that doesn't exist. Nothing here is applied or deployed yet.

- [x] **`sql/sundial_user_preferences.sql`** — `user_preferences` (`comment_email_alerts`, `default_list_view`) with RLS gated on `auth.uid() = user_id` for select/insert/update, no delete policy. **Separate table, not columns on `profiles`** — RLS is row-level, so a self-serve toggle on the server-owned `profiles` row would also let a user rewrite their own `tenant_id`/`role` (D-056).
- [x] **No backfill; absence means alerts ON.** Both readers apply the default. Do not insert rows for existing users.
- [x] **Stored value is `'list'`, not `'table'`** — harmon-crm's `ViewMode` is an implementation detail; the stored word is the cross-repo contract.
- [x] **`sql/sundial_comment_mention_notify.sql`** — `pg_net`, `comment_mentions.notified_at` + partial index, and an `AFTER INSERT` trigger that posts to the Lambda. Wrapped so it can **never block or fail the insert**; `RAISE WARNING`s rather than no-opping silently when unconfigured.
- [x] **`lambdas/sundial-comment-notify`** + `POST /webhooks/comment-mention` — the third public non-JWT route. Shared secret, constant-time compare, fails closed. Every business skip is a 200 with a `reason`; `notified_at` stamped only on a successful send.
- [x] **`lib/secure-compare.js`** — `constantTimeEquals` extracted from `sundial-welcome-call/webhook.js` (which now imports and re-exports it) so all three webhook gates share one comparison.
- [x] 33 tests (suite 284, green); esbuild bundle verified.
- [ ] **TIM: apply `sql/sundial_user_preferences.sql`.** Independent of everything else — this alone unblocks the harmon-crm Settings UI.
- [ ] **TIM: create the Lambda** (Node.js 22.x, arm64, `index.handler`, `sundial-lambda-execution-role`, 30 s / 256 MB is plenty) then `.\deploy.ps1 sundial-comment-notify`.
- [ ] **TIM: secret `sundial/comment-notify`** with `{ "comment_notify_secret": "<long random>" }`, plus env `PORTAL_BASE_URL`. Confirm the role's `secretsmanager:GetSecretValue` pattern covers `sundial/comment-notify`, and that it has `ses:SendEmail`.
- [ ] **TIM: `.\scripts\wire-comment-mention-route.ps1`**, then verify an unsecreted POST returns **401**.
- [ ] **TIM: apply `sql/sundial_comment_mention_notify.sql`, then set the two database settings** (`sundial.comment_notify_url`, `sundial.comment_notify_secret`). **Order matters** — wire and verify the route first; the trigger swallows post failures by design, so an unwired route loses notifications silently. `ALTER DATABASE … SET` only applies to new connections.
- [!] **`pg_net` availability is UNVERIFIED.** This session only had the Supabase service-role key (PostgREST), so `pg_available_extensions` could not be checked. It ships with every Supabase project and the migration does `create extension if not exists pg_net`, but if that line errors: **STOP and say so** — do not fall back to a Dashboard Database Webhook (D-056 explains why).
- [ ] **Waits on SES** (see the SES item below). Until `EMAIL_FROM` is set the Lambda returns `email_not_configured` and stamps nothing, so the whole backlog replays once it lands: `select id, comment_id, mentioned_user_id from comment_mentions where notified_at is null;`
- [ ] **harmon-crm (separate session):** the Settings page reading/writing `user_preferences`, mapping `'list'` ↔ its internal `'table'` in exactly one place, and defaulting a missing row to alerts-on.
- [ ] **When the Service module lands:** one entry in `RECORD_PATHS` (`lambdas/sundial-comment-notify/content.js`). Until then service comments link to `/dashboard` and log a warning naming exactly that.

## Welcome Call — Retell voice verification (2026-08-17, D-054)

- [x] **Never-connected calls map to No Answer (2026-09-16).** A ring-out with no voicemail (`call_ae983426baaab27c806cd37ec01`) was backfilled as the terminal `Verified - Exceptions` because an empty `verification_result` hit the unrecognized fail-safe. `resolveCallStatus()` now checks connection first (`dial_no_answer` / `dial_busy` / `dial_failed` / `user_declined`, `call_status: not_connected`, or no transcript + ≤ 1 s connected) for both the webhook and the orphan backfill; header reads `Result: No Answer (not answered — <reason>)`. Fixture from the real get-call payload. 13 new tests, 917 green, deployed. Laura's log got a one-line correction; her status was left as manually set.

Runbook: `docs/integrations/retell-welcome-call.md`. **No portal UI** — do not add one (D-054 explains why a "Call now" button was rejected).

- [x] **`lambdas/sundial-welcome-call`** — one Lambda, two entry points routed by event shape. Platform-event path: fresh Salesforce read → eligibility guard → Retell `create-phone-call` → SF/cache/Realtime writeback. Webhook path: signature → Zapier ledger forward → outcome mapping → writeback.
- [x] Describe guard with **candidate API names** per logical field — the org has `Due_at_Green_Tag_Amount__c`, the spec says `Due_at_Greentag_Amount__c`; both resolve. A missing field renders as `not provided`, never an error.
- [x] `finance_source` from `Financing_Partner__c` alone, with **dash folding** (the live picklist mixes an EN DASH and an ASCII hyphen — a literal compare silently skips half the prepaid-lease customers).
- [x] Route script for **both** routes (`scripts/wire-welcome-call-routes.ps1`) + `docs/api-endpoints.md`.
- [x] **`lib/realtime.js`** — first Supabase Realtime *sender* in the backend (HTTP broadcast endpoint, not a WebSocket channel). Available to any Lambda that wants the write-path broadcast the caching doc describes.
- [x] **Recording archival** — the webhook downloads `recording_url` (https only, no credentials, 20 s / 50 MB caps) and writes it to `SUNDIAL/{customerId}/welcome-call-{YYYY-MM-DD}-attempt-{n}.mp3` in `sfsolproj`, registered in `sundial_file_metadata` (`Welcome Call Recording` / `Wattson (system)`). Retell's URL expires; this one doesn't. Free portal Files tab + XFiles Pro + Dropbox mirror. Non-fatal end to end — a recording failure never blocks the Salesforce writeback.
- [x] **Orphan holding prefix + `POST /welcome-call/orphan-match`** — rep-form calls park at `SUNDIAL/_orphan-welcome-calls/{call_id}.mp3` with the key forwarded to the ledger as `s3_recording_key`; the sweep promotes them. Idempotent *backwards* (the op deletes its own input, so a retry searches for the destination instead of re-deriving it) and self-healing on a failed log append.
- [x] **`findFileMetadataByKey`** in `lib/file-access.js` — closes the duplicate-metadata-row trap for every best-effort writer, not just this one.
- [x] 76 tests (suite 218, green); esbuild bundle verified.
- [x] **DEPLOYED 2026-08-17.** Function created (Node.js 22.x / arm64 / `index.handler` / `sundial-lambda-execution-role` / **60 s / 512 MB**) via CLI rather than the console, code deployed with `deploy.ps1`, and **both routes are LIVE on the prod stage** (`wire-welcome-call-routes.ps1 -Yes`). Verified against the live URLs: an unsigned `POST /webhooks/retell` → **401** `{"error":"unauthorized"}`, a badly-signed one → 401, `POST /welcome-call/orphan-match` with no secret → 401 (fails closed), OPTIONS preflight → 200. Both gates reject before doing anything, which is the correct live behavior. **Note:** the stage deployment was checked first — `budget/recalc` was already live, so only the two new routes went live with it.
- [~] **TIM (Salesforce): create the platform event `Sundial_Welcome_Call_Request__e`** — **IN PROGRESS 2026-08-18:** Tim is configuring the platform event and both Flows now. Flip to `[x]` once a live describe shows the event and a test publish reaches the webhook.
  - (original scope below)
- [ ] **TIM (Salesforce): create the platform event `Sundial_Welcome_Call_Request__e`** with field `Customer_Id__c` (Text 18). **It does not exist in the org yet** — verified against the live describe. Nothing works until it does.
- [!] **TIM (Salesforce): the two publisher Flows** — record-triggered on the `Stage__c` "sold" transition, and a scheduled retry Flow for `Welcome_Call_Status__c = 'No Answer'` AND `Welcome_Call_Attempts__c < 5`. Both publish the same one event with `Customer_Id__c = {!$Record.Id}`. **Neither needs guard logic** — the Lambda's eligibility guard is the single authority, so an over-eager Flow is a logged no-op.
- [!] **TIM (Salesforce + AWS): Event Relay → EventBridge rule** targeting `sundial-welcome-call`, plus the `events.amazonaws.com` invoke permission. Expected rule shape is in the runbook. The Lambda also parses an SQS-wrapped envelope, so an SQS relay works with no code change.
- [!] **TIM (AWS): secret `sundial/retell/api`** (`api_key`, `webhook_secret`, `zap_orphan_match_secret`) + env vars `RETELL_FROM_NUMBER`, `RETELL_AGENT_ID`, `ZAPIER_RESULTS_HOOK_URL`. Credentials resolve **secret-first** so they rotate without a redeploy. Confirm the execution role's `secretsmanager:GetSecretValue` resource pattern covers the new secret.
- [!] **TIM (AWS): confirm the execution role keeps `s3:DeleteObject` on `sfsolproj/SUNDIAL/*`.** New for Sundial with this feature (orphan-match deletes the holding object after copying). `AmazonS3FullAccess` covers it today; this only matters if the role is ever tightened.
- [!] **TIM (Zapier): the orphan sweep.** For ledger rows with no `sf_record_id` but with `s3_recording_key`, identify the customer and `POST /welcome-call/orphan-match` with `{call_id, sf_record_id}` and header `X-Sundial-Zap-Secret`. Safe to retry; daily is plenty. A row *without* `s3_recording_key` has nothing parked — skip it.
- [ ] **Watch `SUNDIAL/_orphan-welcome-calls/` periodically.** Objects should not accumulate; anything weeks old is a call the sweep never matched. **No lifecycle rule, deliberately** — auto-deleting an unmatched recording of a contract conversation is the wrong default.
- [!] **TIM (Retell): the agent + webhook URL.** Prompt must branch on `finance_source` and must treat the literal string `not provided` as "unavailable, don't say it". Post-call analysis must emit the `custom_analysis_data` keys in the runbook. Webhook signing secret must match `RETELL_WEBHOOK_SECRET`.
- [!] **TIM (Zapier): dedupe the billing-ledger Zap on `call.call_id`.** The ledger forward is unconditional and happens before the Salesforce writeback (deliberate — see D-054), so a Retell redelivery posts twice even though the Salesforce side is idempotent.
- [x] **Rep-form call results now reach Salesforce — RESOLVED as option (a), 2026-08-19 (D-055).** `POST /welcome-call/orphan-match` re-reads the call from Retell (`GET /v2/get-call/{call_id}`) and writes the FULL result through the same `mapOutcomeToStatus` + `buildResultLogEntry` the webhook uses, so a backfilled entry and a live one are structurally identical (asserted byte-for-byte). A terminal status is never overwritten — the entry is appended marked `(status unchanged, record already terminal)`; `Calling` counts as non-terminal. `Welcome_Call_Attempts__c` is never incremented by a backfill. Degrades safely: an unreachable Retell falls back to the old one-line note and invents no status. Zapier ledger untouched. 15 new tests, 251 green, deployed.
- [x] **Result entries are no longer truncated (2026-08-19).** The 200/300/400-char clips are gone; entries are multi-line blocks carrying Call Summary / Mismatched Items / Unconfirmed Items / Follow Up / Confirmations (all six, Y/N) / Recording + Duration in full. Capacity is read from the **describe**, and overflow drops whole oldest entries with a `… older entries trimmed …` marker instead of clipping mid-entry.
- [ ] **TIM (Salesforce): raise `Welcome_Call_Log__c` to 131,072.** Still **32,768** in the org as of 2026-08-19 (describe-verified). Nothing breaks at the current size — the code reads the length from the describe and trims to whatever it finds — but at ~1 kB per entry that is roughly 30 calls of history instead of ~130.
- [ ] **Run the sweep against the two parked rep-form recordings** to exercise the backfill end to end against real records. `SUNDIAL/_orphan-welcome-calls/` currently holds `call_35e83f2cce57adea7a5b52344ec` and `call_ced35ad380c4a0fff47c8de58f9` (the Geovanna Macedo call, `verification_result: partial`, which should land as `Verified - Exceptions`).
- [x] **Recording self-heal + verified keys (2026-09-10).** `POST /welcome-call/orphan-match` no longer 404s when neither the holding object nor a destination exists: it re-reads the call from Retell (fresh `recording_url`) and uploads straight to the destination key, rebuilt from the **call's own `start_timestamp`** so a repair lands on the name the log already claims. Every `Recording:` key is HEAD-confirmed before it is written — otherwise the line reads `unavailable — see ledger/CloudWatch`, replacing the old fallback of printing the expiring Retell URL. Idempotency is file-aware: a repeat run skips the status/log writes but still heals a missing recording, appending a one-line correction (never an edit) if the key changed. Download gets a bounded retry (3 attempts / 3 s / 30 s budget). 12 new tests, **816 green**, deployed, and `a1P7y00000B4iaPEAR` / `call_a15c774e989eb4e8873b58de7d1` repaired and verified.
- [ ] **TIM (decision): stop the portal Files tab from silently deleting a Welcome Call recording.** Root cause of the 2026-09-10 incident was not the Lambda — a portal bulk-delete cleared that customer's Files 66 s after the sweep filed the recording (`sundial-delete-file` ×9, 18:13:34–18:13:56 UTC), then re-uploaded a document set. The heal makes this **recoverable**; it does not make it **hard**. Options, cheapest first: (a) `sundial-delete-file` refuses — or warns on — a `Welcome Call Recording` category; (b) the Files tab marks system/compliance files undeletable in the UI; (c) rely on S3 versioning alone (bytes survive under a delete marker, but nothing tells anyone the file went missing). Worth deciding before Harmon's team is doing this at volume.
- [ ] **Decide whether to capture `used_loan_for_prepaid`.** Retell's agent emits it (observed `"not_applicable"`); the Lambda ignores it. Real data with no home — either add it to the log line or confirm it is noise.
- [ ] **Decide whether `Contact Info Mismatch` / `Contract Values Mismatch` should be produced.** Both exist in the org picklist; the current mapping sends every mismatch to `Verified - Exceptions` with the detail in the log. Splitting them out is a small change in `webhook.js`.
- [ ] **Decide mappings for the seven unmapped financing partners** (`Aurora`, `Enfin`, `GoodLeap`, `Mosaic`, `Other`, `Sungage`, `Sunlight`). Until then those customers are skipped with a log line naming the partner — safe, but they never get a Welcome Call.
- [ ] Optional: add `welcome_call_status` / `welcome_call_attempts` / `welcome_call_log` columns to `sundial_customer_cache`. Not required — the Lambda checks for them and falls back to flagging `is_stale`.
- [~] **Verify end to end against a real record and a real phone number.** **The WEBHOOK half is now PROVEN against live Retell (2026-08-18):** a real rep-form call verified its signature, downloaded the recording, archived it to `SUNDIAL/_orphan-welcome-calls/call_f2eb80f1a2574a37a2aeede0754.mp3` (829,278 bytes, `audio/mpeg`), and forwarded to the Zapier ledger with the key — the orphan path working exactly as designed. Getting there took fixing the verifier three ways (see PROGRESS 2026-08-18) and revealed that Retell also streams `transcript_updated`, now a known ack-only event. **Still unexercised: the PLACE-CALL half** — the platform event, the two Flows, the Event Relay rule and the eligibility guard against a real customer. Nothing has dialled a real number from a Salesforce trigger yet.
- [ ] **Run the orphan sweep against the parked recording above.** There is now exactly one real object in `SUNDIAL/_orphan-welcome-calls/`, which makes it the natural first test of the Zapier sweep → `POST /welcome-call/orphan-match` → promote-and-delete path.

## Sales Rep visibility (proper feature — replaces the TEMP guard below)

### The real feature: phased plan (D-064, `docs/access-model.md` §8)

Design approved 2026-08-26. Server first in every phase; the client change of a phase
lands only after its server change is verified in prod. Branch per repo per phase:
`feature/access-model-pN`.

- [x] **Phase 0 — Discovery and hardening (2026-08-27).** No behaviour change for any
      user, verified. Branch `feature/access-model-p0`.
  - [x] `sql/snapshot-supabase.sql` — committed, re-runnable catalog introspection
        (DDL, policies, grants, definer functions, PostgREST schemas, triggers).
  - [x] **`sql/live-snapshot-2026-08-27.sql` — PRODUCED (2026-08-27).** All twelve
        blocks run through the read-only Supabase MCP server. It **corrects** §5.1:
        there are TWO tenant helpers, not one — `current_user_tenant()` reads
        `profiles` (comments/mentions) and `current_user_tenant_id()` reads
        `public.portal_users` (all six cache tables), **which holds zero rows**. The
        cache tables deny by accident, not design.
  - [!] **Block 6 of `sql/snapshot-supabase.sql` is defective** —
        `information_schema.role_table_grants` is member-filtered and returns zero
        rows for the MCP user regardless of the real grants. Re-read via
        `pg_class.relacl`: **anon and authenticated hold `arwdDxtm` (full privileges,
        writes included) on all six cache tables.** Rewrite the block before the next
        snapshot or Phase 6 verifies its revoke against a query that passes either way.
  - [x] **Pull the §3.3 cache-table `revoke` forward into Phase 1.** DECIDED as **A4**
        (D-064, 2026-08-27) and scheduled as Phase 1 item 1. The *policy drop* stays in
        Phase 6 so its diff is reviewable alone; the revoke is what carries the safety.
        Three independent accidents currently fail closed (empty `portal_users`;
        never-narrowed grants; `profiles.tenant_id` = record id vs cache `tenant_id` =
        slug). Populating `portal_users` or repointing the helper at `profiles` —
        either reads as an obvious bug fix — exposes 31,640 customer + 4,481 solar rows
        to any authenticated session with no per-rep scoping. Verified free of cost:
        nothing reads a cache table from a browser (§5.1c).
  - [x] `scripts/probe-cache-reachability.mjs` — **both halves done.** anon
        (2026-08-26): all five `sundial_*_cache` tables ROUTABLE (200, grant exists),
        zero rows. authenticated (2026-08-27, `tim+zz-rep-a1`): cache tables 0 rows,
        but **`comments` returned 485 of 485 with none authored by the rep** and
        **`comment_mentions` 14 of 14 with none mentioning them** — a cross-user leak
        within the tenant, which is what §5.3 closes. No cross-tenant row anywhere
        (weak result: Harmon is the only tenant). Recorded in `docs/access-model.md`
        §5.1a.
  - [x] `scripts/describe-access-fields.mjs` + `docs/access-model.md` §2.4a — field
        types, lookup targets, populated/blank counts, dealer picklist comparison,
        and the Dennis backfill gate measured as SET equality.
  - [x] **`user-admin` fixed** — `Hierarchy_Level__c` derived from `Access_Level__c`
        on create AND on `accessLevel` PATCH; super-admin-with-sales-role refused.
        7 unit tests. **NOT DEPLOYED** — awaiting diff review.
  - [x] `docs/access-model-phase0-user-audit.md` — all 24 active users. Exactly **one**
        is wrongly restricted today (`Temp Passtwo`, a test account).
  - [x] `scripts/seed-access-test-fixtures.mjs` — applied. 10 ZZ TEST users +
        passwords in Secrets Manager `sundial/test-users`, 3 new ZZ customers, 4 Solar
        twins, 1 ZZ Roofing. Idempotent, canary-first, ZZ-prefix guarded.
  - [x] `scripts/verify-access-matrix.mjs` — runs green, 12 surfaces × 10 users, all
        new-model expectations `pending`.
  - [x] D-064 + the D-045…D-050 numbering note appended to `DECISIONS.md`.
  - [x] **TIM: tick `Super_Admin__c`** on `tim+zz-admin@constructiveoperations.com` in
        Salesforce (D-043: Salesforce-set only). Done 2026-08-26 — the derived-hierarchy
        assertion in `verify-provisioning-e2e.mjs` no longer SKIPs.
  - [x] **TIM: review + deploy `sundial-user-admin`.** Deployed from `master`
        2026-08-26; verified live by `verify-provisioning-e2e.mjs` (18/18).
  - [ ] **Unrelated pre-existing drift found:** the designated portal test record
        `a1P7y00000Cs8xlEAB` has `Battery_Qty__c = 4` where the seed script sets `1`,
        inflating `Total_Adder_Price__c` to 46,237.50 (baseline 16,387.50) and
        `Commission_Total__c` to −26,015.50. (4−1) × 9,950 = 29,850, exactly the
        delta. Not caused by Phase 0 — the formulas have zero cross-object refs and
        Phase 0 wrote only `Sales_Rep__c` / `Linked_Solar_Project__c` to it. Fix is
        `node scripts/create-portal-test-record.mjs --apply` when convenient.

- [x] **Phase 1 — Data model and cache — DONE 2026-08-27.** Branch `feature/access-model-p1`. **Amended
      2026-08-27 by A1–A6 (D-064 "Amended 2026-08-27"; `docs/access-model.md` §Amendments).**
      Nothing on Dennis's read path is touched this phase — `sundial-sf-query`,
      `repRestrictFor` and `sundial-list-files` are unchanged.
      **All six §8 gates pass** — evidence table in `docs/access-model.md` §8.
      Nothing any live user sees changed, measured twice: the shadow report shows 20
      of 34 active users with `no change` on both objects, and verify-access-matrix
      shows the TEMP guard behaving identically post-deploy.
  - [x] **1. `sql/sundial_access_p1_cache_hardening.sql` (A4)** — revoke ALL on every
        `sundial_*_cache` table from `anon` and `authenticated`. RLS stays on, **no
        policy change**. **TIM applies** in the Supabase SQL editor; verification query
        in the file. Ships first: pure reduction in exposure, no dependencies.
        **APPLIED 2026-08-27 (cache tables now `postgres | service_role` only).**
  - [x] **2. `salesforce/v6-access-model/`** — `Sundial_Dealer__c` (`Name`, `Client__c`,
        `Is_Internal__c`, `Active__c`) + `Dealer__c` lookup on User / Customer / Solar /
        Roofing / Commercial + permission-set entries for the integration user.
        **TIM deploys** from Workbench. Everything below blocks on it being live.
        **DEPLOYED 10/10 2026-08-27; permission set assigned.**
  - [x] **3. `scripts/backfill-dealers.mjs`** — one dealer row per distinct picklist value
        across BOTH picklists (union, 110 + 56); `Active__c` only on Harmon Solar,
        Heavenly Power, Property Upgrades LLC; `Is_Internal__c` on Harmon Solar; plus the
        three §9 ZZ TEST dealers. Stamps `Dealer__c` on the ten ZZ TEST users and on
        Dennis (Harmon Solar). No other live user. Report-only, `--apply`, canary-first.
        **TIM approves the report.**
        **APPLIED — 57 dealer rows, 5 active, 7 user stamps.**
  - [x] **4. `scripts/backfill-deal-ownership.mjs`** — `Dealer__c` on Customer and Solar
        from the rep (A1), then the Solar-only alias pass for rep-less records (A2), with
        the A3 abort check. Report shows counts by outcome and the FULL near-miss list.
        **TIM approves the report before `--apply`.**
        **APPLIED — 4,312 customer + 1,203 solar.**
  - [x] **5. `sql/sundial_access_p1_cache_columns.sql`** — `sales_rep_sf_id` +
        `dealer_sf_id` on customer/solar/roofing caches (add-if-missing), `dealer_sf_id` +
        `access_level` on `sundial_user_cache`, `(client_sf_id, <col>)` indexes.
        **TIM applies**; then `sundial-cache-sync {"mode":"full"}` per object and counts
        by `sales_rep_sf_id` reconciled against SOQL. No Lambda change needed —
        `sfFieldToColumn()` already maps both references to `*_sf_id`.
        **APPLIED + full resync + reconciled against SOQL.**
  - [x] **6. `lib/access.js`** — `resolveScope`, `rowFilter`, `canReadObject`, `canAction`,
        `assertVisibleRecord` + unit tests: every access level × every object × null
        dealer × inactive dealer × unknown level, all fail-closed cases asserted. **Not
        wired into any Lambda this phase.**
        **112 unit tests; suite 641 green.**
  - [x] **7. `lib/identity.js` + `sundial-auth-proxy`** — `Dealer__c`,
        `Dealer__r.Active__c`, `Dealer__r.Is_Internal__c` in the identity SOQL; `access`
        block on `/auth/me`; `access_scope` / `access_level` / `dealer_sf_id` upserted into
        `profiles` (columns via a small SQL file **TIM applies** — no policy change, no
        client grant). **Deployed LAST**, after the columns exist, on TIM's diff approval.
        **DEPLOYED 2026-08-27 after the profiles columns + revoke.**
  - [x] **8. `scripts/access-shadow-report.mjs`** — per user, per object: old visible id
        set (TEMP rule) vs new (`rowFilter` over the cache), `onlyInOld` / `onlyInNew`.
        **TIM reviews Dennis's row and every user whose `Access_Level__c` is Technician,
        null, or not in the list** — those are the users who lose access at Phase 3.
        **Dennis onlyInOld/onlyInNew = 0; 4 widenings, all EXPECTED.**
  - [x] **9. `scripts/repair-mis-stamped-users.mjs` (A6)** — re-PATCH each mis-stamped
        user's CURRENT `accessLevel` through the live `/admin/users` endpoint as
        `tim+zz-admin` so the derivation runs. Skips Dennis and anyone whose
        `Access_Level__c` IS `Sales Rep`. Exactly **one** live user qualifies
        (`Temp Passtwo`); the 13 "derivation differs" users are NOT in scope.
        Report-only. **TIM approves before `--apply`.**
        **APPLIED — 1 user (Temp Passtwo), Sales Rep -> Client.**
  - **Gate:** Dennis `onlyInOld = ∅` on customer and solar; cache counts by
    `sales_rep_sf_id` match SOQL; unit tests green; `/auth/me` per ZZ TEST user returns
    the expected scope + `dealerId` (§9 matrix); `zz-rep-nodealer` and `zz-tech` → `none`;
    `verify-access-matrix.mjs` still passes against the unchanged TEMP behaviour.
  - [x] ~~**AMENDED BY PHASE 0:** `Sales_Company_Value__c` cannot be one unique string~~
        **RESOLVED by A1 + A2:** the field is dropped. The dealer comes from the rep, so
        no read path resolves a picklist string; the residue is a reviewed CSV,
        `docs/integrations/dealer-aliases.csv`, used only by the Solar backfill.
  - [x] ~~**AMENDED BY PHASE 0:** derive a customer's dealer from `Sales_Rep__r.Dealer__c`~~
        **DECIDED as A1**, for both objects, with a server re-stamp on every rep change.
  - [ ] **FOUND 2026-08-27 by `scripts/probe-access-model-fields.mjs`:
        `Sundial_Commercial__c` HAS NO `Client__c` AT ALL.** Every other Sundial object
        carries the tenant isolation key (required on User/Customer/Solar, optional on
        Roofing); Commercial has none. It holds **zero** records and is a 14-field Phase 3
        stub, so nothing is exposed today and the v6 package adds `Dealer__c` there
        harmlessly. **Not fixed in Phase 1 on purpose** — putting an isolation key on an
        empty object is a Commercial-build decision, not an access-model one. Fix it
        before the first Commercial record exists, or the backfill becomes a migration.
  - [x] Stamp `Dealer__c` on the ZZ TEST users — `seed-access-test-fixtures.mjs` carries
        the intended dealer per user and marks the spot with a TODO. Item 3 fills it.

- [ ] **FOUND 2026-08-27: `user-admin` must require `Dealer__c` when a PATCH moves a
      user INTO a sales role.** §1.2 resolves a sales role with a null dealer to scope
      `none` — sees **nothing**. So re-levelling a Harmon manager down to `Sales Dealer`
      without stamping a dealer in the same edit blanks their portal, and the cause is
      not obvious from the edit that caused it. All six active users in
      `docs/access-model-phase1-unattributed-reps.md` are one such edit away from it.
      Refuse the PATCH the way `SUPER_ADMIN_WITH_SALES_ROLE` is refused. **Phase 4**
      (with the rest of the user-admin work); harmless until Phase 3 enforces.

- [ ] **FOUND 2026-08-27: `lib/salesforce.js` has NO RETRY on any write path.**
      Three bulk scripts have now hit transient write failures: this phase's ownership
      backfill (~600 in a burst that recovered on its own), and
      `fix-burden-rate-percent-domain.mjs` on 2026-08-24 (2 of 4,473 with
      `fetch failed`, and the piped invocation reported success anyway).
      `scripts/backfill-deal-ownership.mjs` now carries a local 3-attempt backoff plus
      first-occurrence error printing; the shared fix belongs in `lib/`, which is bundled
      into EVERY Lambda deploy, so it wants its own reviewed diff rather than a drive-by
      during a backfill.

- [x] **Phase 1b — Comments and mentions RLS (A5, moved up from Phase 6).** Phase 0
      measured a Sales Rep reading **all 485 comments in the tenant** (510 by the time
      1b was built), none of them their own, on records they cannot open.
      `sql/sundial_access_p1b_comment_rls.sql`: the `security definer` helpers
      (`current_profile`, `record_visible`, `record_visible_for`, `user_visible`) and
      the §5.3 policies. Depends on Phase 1's cache columns and nothing else.
      **TIM applies** in the dashboard, in two parts — see the file's RUN ORDER.
  - [x] Part A: `supabase_user_id` on `sundial_user_cache` (**TIM**), then a full user
        cache-sync (**Claude**), then Part B: helpers + policies (**TIM**).
  - [x] V1–V14 verification. Two defects found by running them: V2's `anon` grant
        (fixed by Part C, applied 2026-08-28 — V2b and V14 green) and V10–V12's
        post-`set role` uuid subquery returning a FALSE GREEN (`uid null / 0 / 0`).
        Both written up in PROGRESS + D-064.
  - [x] Part C: `anon` EXECUTE revoked on `record_visible_for` / `user_visible` /
        `current_profile`. `record_visible` keeps its anon grant on purpose (the
        comments policies call it and policies run as the invoking role).
  - [x] `node scripts/verify-comment-rls.mjs` — **44/44**. Sends 2 real emails to ZZ
        mailboxes per green run (the trigger fires; EMAIL_FROM is set).
  - [x] Deployed `sundial-comment-notify` with the §3.7 re-check. `scripts/verify-
        mention-notify-e2e.mjs` **11/11**: happy path stamped, out-of-scope mention
        refused `record_not_visible` and NOT stamped, replay idempotent.
  - [ ] **Follow-up from the Phase 1b impact measurement — three accounts read every
        comment in the tenant today and go to zero under the new policies. That is
        correct, and two of them are a hole worth closing at the source:**
    - [ ] Ban `bradtest@harmonelectric.net` and `tim+uatest@constructiveoperations.com`
          through the deactivate path. Both are `Active__c = false` in Salesforce and
          **still have working Supabase logins** — deactivating a `Sundial_User__c` does
          not ban the auth user, so they authenticate and, until Phase 1b, read all 510
          comments. RLS now scopes them to `none`, but the login itself should go.
    - [ ] Deactivate **or** attribute `tmurphy5213+inviteuser1@gmail.com` — an *active*
          Sales Rep with a null `Dealer__c`, so §1.2 resolves it to `none`. Either give
          it a dealer (if it is still a useful invite fixture) or deactivate it.
- [ ] **Paige King's email address is misspelled in Salesforce** — `Sundial_User__c`
      `a1O7y00000sTY2PEAW` carries `paigeking@harmonelec` **`e`** `tric.net`
      ("harmonelecetric"). Found while verifying Phase 1b's Part A: she is the ONE
      active user with a Supabase login and no `profiles` row, i.e. the only person
      who has never signed in — and a bounced invite is the obvious reason. Not an
      access-model bug and Phase 1b handles her correctly either way (the
      `sundial_user_cache` fallback resolves her to `tenant`), but she has been
      unable to reach the portal since she was provisioned. Fix the address, then
      re-invite through the `/admin/users` path.
- [~] **Phase 2 — Shadow.** `ACCESS_MODEL_MODE` in `sf-query`; the new decision computed
      and logged on every read path while the TEMP guard keeps serving every response.
      Branch `feature/access-model-p2`. **Built 2026-08-28, not yet deployed.**
  - [x] `lambdas/sundial-sf-query/shadow.js` — the recorder. Three modes (`off` default,
        `shadow`, `enforce` = warn + behave as shadow); an unrecognized value warns and
        falls back to `off`. Every method try/caught in its entirety: shadow can never
        change a status code, a payload byte, or throw.
  - [x] 13 read paths instrumented, one line each: `list.cache`, `list.live.cold`,
        `list.live.rep`, `list.live.parent_uncached`, `search.cache`,
        `search.live.{rep,parent_uncached}`, `single.cache`, `single.soql`,
        `single.full`, `users.route`, `meta.picklist`, `meta.picklists`.
  - [x] **No added Salesforce round trip on any path.** Cache-side counts only, and for
        `tenant` scope with no TEMP guard, no query at all — `rowFilter` returns the exact
        predicate the request already ran. The shortcut is NOT taken when the TEMP guard
        is active: that combination is the mis-stamped user, and it is the widening this
        phase exists to find.
  - [x] `lib/access.js` gains `userFilter()` + `TENANT_ACCESS_LEVELS` (§3.5's union).
        `rowFilter` refuses `user` by design, so without this both `/sf/users` and
        `/sf/user` would have shadowed as a blackout that is not the design.
  - [x] `scripts/access-shadow-summary.mjs` — CloudWatch Insights aggregation per
        user × object × path, with the widening section that stops the phase.
  - [x] `verify-access-matrix.mjs` gains `GET /sf/users` and
        `GET /sf/meta/customer/picklists` — two paths shadow instruments that the matrix
        did not cover, so "identical before and after" could not have been checked on them.
  - [x] Tests: 31 in `lambdas/sundial-sf-query/shadow.test.js` + 8 in `lib/access.test.js`.
        Suite **652 → 683** green. Pinned: mode off logs nothing and queries nothing; a
        throwing `lib/access` cannot fail a request; the widening detector fires on a
        404-today/served-tomorrow single read; the search term never reaches the log.
  - [x] **DEPLOYED 2026-08-28.** Env map was `null` before the change and is exactly
        `{ACCESS_MODEL_MODE: shadow}` after it, re-read to confirm nothing was dropped.
        Matrix identical at all three points (pre-deploy baseline, mode off, shadow);
        mode off emitted zero shadow lines over 150 requests. First summary green:
        8 classified widenings (the four ZZ reps gaining their own records on
        `single.soql`/`single.full`), 0 unexplained, 0 shadow errors. Added latency
        p50 **0 ms**, p95 74 ms.
  - [x] **Defect found by the first live run and fixed:** every `none`-scope caller
        logged `user: null` (`accessBlock()` nulls `userId` for scope `none`), so
        ZZ Tech One, ZZ Rep No Dealer and ZZ Rep Inactive Dealer collapsed into one
        `(unknown)` row — the exact population §8 says must be identified and
        re-levelled. The line now takes `user` from the identity and carries
        `dealer`/`dealerActive`, so each route to `none` is self-diagnosing. Redeployed;
        matrix re-verified identical. Suite **683 → 686**.
  - [ ] **≥3 business days of shadow logs** while Harmon uses the portal normally, then
        the §8 gate: zero unexplained widenings in the summary AND zero `onlyInNew` for
        Dennis in `access-shadow-report.mjs`. Equal counts are not an equal set — both
        scripts run before Phase 3, not one.
  - [ ] Every user the window surfaces as `scope none` (Technician, blank or unmapped
        `Access_Level__c`) re-levelled before the flip.
  - [!] **The picklist FIELD filter is deferred to Phase 4 and cannot be done here.**
        §4.4 scopes picklist metadata to the role's `read ∪ edit` set, which comes from
        the field manifest Phase 4 builds: the workbooks have not moved into sundial-core,
        they carry no role columns, and `fieldsFor()` does not exist. Phase 2 shadows
        §3.1's module gate on those routes and stamps every line
        `fieldFilter: "deferred_phase4"` so the gap is visible in the data.
- [x] **Phase 3 — Enforce reads, retire TEMP (2026-08-28).** Branch
      `feature/access-model-p3`. Two deploys with a matrix between them.
  - [x] §7.3 enforce with the TEMP clause ANDed on top. 0 widenings, 0 tenant-scope
        movement across 150 surfaces.
  - [x] §7.4 TEMP guard deleted — `repRestrictFor`, the `TEMP_*` constants and all five
        guarded sites. The live-SOQL bypass and its OFFSET clamp go with it.
  - [x] Dennis verified server-side (never logged in as): 3,536 customer / 781 solar,
        cache and Salesforce agreeing, one page at the 5,000 cap.
  - [x] `verify-access-matrix.mjs`: FIXED A FALSE RED — the spec modelled only rep
        ownership, so dealer scope was expected to 404 on its own dealer's records.
  - [ ] Remaining: 5 `files.*` surfaces still open — Phase 5.
  - [ ] harmon-crm client (nav/search/dashboard from `user.access.modules`).
- [x] **Phase 4 — Field manifest, writes, client cutover (2026-08-28).** Workbooks
      moved to `docs/`; `generate-field-configs.mjs` (refusals proved by poisoning a
      COPY and restoring byte-identical); `lib/field-manifest/` loader that throws at
      cold start; `?full=true` selects only the role's readable fields; list/search
      projection; §4.4 picklist filter; sf-update's four gates; §2.3 invariants 1 AND 2.
      `temp-role-tab-visibility.ts` DELETED. Live: 24/24 field assertions, 24/24 write
      probes.
- [x] **Phase 5 — Actions and files (2026-08-28).** `lib/access-enforce.js` is the
      shared gate for all seven. Solar files 403 on every route for sales roles;
      customer files on visible records only; delete tenant-only; Aurora design-request
      allowed on own records and 404 on another rep's.
  - [x] `scripts/set-access-mode.mjs` — sets and VERIFIES the flag on all nine Lambdas.
        Seven had none, and a Lambda without it enforces nothing while looking deployed.
  - [!] **Phase 5 gates deliberately IGNORE ACCESS_MODEL_MODE.** They replaced an
        existing control, so an env rollback would make the system looser than before.
        Rolling Phase 5 back is a previous-zip redeploy.
- [x] **Phase 6 — Supabase RLS. APPLIED AND VERIFIED AGAINST THE LIVE DATABASE
      (2026-08-30).** `sql/sundial_access_p6_drop_inert.sql` ran; all checks including
      3b passed. Re-confirmed by direct catalog query on 2026-08-30:

      | Check | Live value |
      |---|---|
      | `current_user_tenant_id()` functions remaining | **0** |
      | Policies on the six cache tables | **0** |
      | `asset_cache` anon/auth privileges, policies | **0/0, 0** |
      | `chat_messages` anon/auth privileges, policies | **0/0, 0** |
      | `sundial_file_metadata` anon/auth privileges, policies | **0/0, 0** |
      | `portal_users` anon/auth privileges, policies | **0/0, 0** |

      **The file was bigger than the plan because the plan was not safe:**
      `current_user_tenant_id()` was referenced by TEN policies, not six. The four extra
      (`asset_cache`, `chat_messages`, `sundial_file_metadata`, `portal_users`) carried
      ALL 16 anon/authenticated privileges, so their inert policy was the only thing in
      the way — a CASCADE drop would have opened three live tables. The file revoked
      those four FIRST, then dropped, in one transaction. All four now sit at 0/0.
  - [x] **Phase 1b comment policies survived intact** (verified 2026-08-30): `comments`
        carries `comments_select_visible` + `comments_insert_visible` (both calling
        `record_visible`) and `comments_delete_own`; `comment_mentions` carries
        `mentions_insert_scoped` (calls the predicate) and `mentions_select_own`. RLS
        enabled on both, and both `record_visible` and `record_visible_for` still exist.
        `comments_delete_own` is author-scoped, which is why a staff account cannot
        delete a rep's comment — worth remembering, since PostgREST reports that refusal
        as 0 rows and no error (it silently broke the first cleanup in
        `verify-comment-scope.mjs`).
  - [~] **`portal_users` is NOT dropped, and it is now INERT rather than load-bearing.**
        0 rows, RLS enabled, 0 anon/authenticated privileges, 0 policies. It survives
        because it is a REFERENCED PARENT, not because it protects anything.
        **SIX FK constraints point at it, not the five this file's header claims** —
        `chat_messages`, `notifications`, `audit_log`, `sundial_file_metadata` (twice),
        **plus `portal_users_parent_user_id_fkey`, its own self-lookup**, which the
        header's "five across four tables" missed. That does not change the conclusion —
        it still cannot be dropped without dealing with the children — but the header
        undercounts, and the header is the reason the table survives.
        Dropping it is not needed to disarm the original trap: with the policies and the
        function gone, populating it does nothing. An OPTIONAL commented block at the end
        of the SQL file drops it properly, another day.
  - [ ] **Dead columns, to decide with the table's fate:** `sundial_file_metadata`
        `uploaded_by_user_id` and `deleted_by_user_id` are uuid FKs to the empty
        `portal_users`, so they are **0 of 42** populated and CANNOT be written — any
        value would violate the constraint. Attribution works via
        `uploaded_by_user_name` (**42 of 42**), which is what the Lambdas write.
  - [x] **`profiles` policy review — DONE (2026-08-30), and it is correct as it stands.**
        RLS enabled; exactly one policy, `own_profile_select` = `auth.uid() = id`,
        SELECT only; and only SELECT is granted (1 of 4 privileges to `anon` and to
        `authenticated`). So a caller can read their own row and nothing else, and no
        client can write the table at all. The `anon` SELECT grant is harmless: with no
        `auth.uid()`, the policy matches no row.
- [x] **Phase 7 — Cleanup and docs (2026-08-28).** `profiles.role` no longer written
      (auth-proxy deployed); `salesforce-schema.md` gains the access-model objects with
      `Hierarchy_Level__c` deprecated and `Roles__c` unused; `caching-architecture.md`
      corrected (`client_sf_id` vs `tenant_id`, flat 10-min TTL, the row-filter columns);
      `api-endpoints.md` gains the dealer routes and the refusal-code table;
      `harmon-crm/CLAUDE.md` re-synced.
  - [ ] **Deferred:** dropping the `profiles.role` COLUMN is a schema change for Tim.
        Confirmed live 2026-08-30: the column still exists and still holds **35**
        non-null values — stale data that nothing writes and nothing reads. Un-written is
        safe; un-dropped is tidy-up.

- [x] **A11 verified at the database (2026-08-30).** p8 SQL applied;
      `scripts/verify-comment-scope.mjs` 6/6 green against prod on the browser's own
      PostgREST path with an end-user token. Read filtered to 0 rows against a comment
      staff can see, write and mention both refused with 42501, customer controls green.
      This was the last unverifiable layer of A11 — the other two (notify inheritance,
      client gating) were pinned by tests in 580bd7d.
- [x] **`access.visible` shipped (2026-08-30).** `sundial-sf-query` deployed, matrix 0
      surfaces differ, `ACCESS_MODEL_MODE=enforce` preserved. `?full=true` states the
      renderable field set instead of leaving the client to infer it from key presence.
      Verified live: 232 / 236 / `null` names for rep / dealer / tenant, matching the
      manifest read sets exactly, with `Id` and `Client__c` excluded and **0** read-set
      names absent from the record (so the predicate can only hide more, never less).
      Documented in `docs/access-model.md` §4.3/§4.5 and `docs/api-endpoints.md`.
  - [ ] **Client not merged yet:** `harmon-crm` `feature/access-visible` (`a02a438`),
        34 tests + tsc + build green. No rush — the fallback path handles the new payload
        shape, so the client is correct either merged or not.

- [x] **@-mention picker fix (2026-08-31, launch blocker for dealer onboarding).**
      Reps could not tag Harmon staff. NOT an access-model bug: `/sf/users`, RLS and
      notify were all correct; the client capped the list at 6 over a last-name ordering.
      Cap raised to 50 and reported ("+N more"), ranking added, and picker entries whose
      mention RLS would refuse are greyed with a reason.
      `verify-comment-scope.mjs` 10/10 with permanent cases 5 (rep tags tenant staff,
      row persists) and 6 (staff present beyond the old cap — the target sits at 19 of 27).
  - [ ] **TIM: paste `sql/sundial_access_p9_mentionable_users.sql`**, then V1–V4. Until
        it is applied the grey-out is simply inactive (the RPC errors, the hint stays
        null, nobody is greyed) — the picker fix itself does not depend on it.
  - [ ] **Open question, not a bug:** a rep can still SELECT a same-dealer peer before the
        RPC answers, and the mention is then refused silently. Correct per A11, now
        visible rather than silent — but consider surfacing a post-send notice if any
        picked mention was rejected.

- [x] **Solar list/board identity blank for sales roles (2026-09-01).** Board card titles
      and the list "Project" column were empty for zz-rep-a1 and zz-mgr-a. TWO causes, on
      two different paths:
  - `Project_Name__c` had **NO ROW** in `Sundial_Solar_Fields_by_Section.xlsx`, so the
        generator never emitted it — never hidden by anyone, it fell through the gap
        between the sheet and the schema. Fixed by `IDENTITY_LIST_COLUMNS` in
        `generate-field-configs.mjs`, its own reviewed list carrying the rule: **the
        identity of a record a role may SEE is a `read` field by definition.** Deliberately
        NOT `ALWAYS_LIST_COLUMNS`, which documents itself as plumbing and no business data.
  - `Customer_Name_at_Creation__c` had a row marked `hidden`; Tim edited row 65 cols I/J
        to `read` in both repo copies.
  - Manifest diff, nothing else moved: solar read 115→116 / 118→119, list 122→124 /
        125→127; roofing list 7→8; **customer unchanged**.
  - Customer list identity was CHECKED and is fine — `First_Name__c`/`Last_Name__c`/`Name`
        are all `edit` in the sheet and all in `listColumns`.
  - Solar's board gained the `?? customerName(card)` fallback Roofing always had, so the
        next missing column degrades instead of going blank.
  - `warnIfClientCopyDrifted()` now hashes **cell content, not file bytes**. Excel never
        writes identical bytes twice, so it fired on the very action it asks for (editing
        both copies) — a warning that fires on the correct action gets ignored, and it is
        the only guard against layout and field rules coming from different sheets.

- [!] **DECISION NEEDED BEFORE ROOFING IS EVER GRANTED TO A SALES ROLE.**
      `Sundial_Roofing_Fields_by_Section.xlsx` uses the sheet `Field List (Module)`, which
      has **no Sales Rep / Sales Dealer columns at all**. The generator therefore emits
      `read: 0` for both roles, and `listColumns` is 8 — seven plumbing columns plus the
      `project_name` just added.
      **Consequence:** the moment `roofing` is added to a sales role's modules, every
      roofing list row is a card title and nothing else, and every roofing detail page is
      empty. Today this is invisible only because `/sf/roofing` returns **403** to sales
      roles, which is a module gate, not a field decision.
      **This is deliberately NOT fixed alongside the Solar bug** (Tim, 2026-09-01): adding
      `project_name` makes the cards render but decides nothing about the other 168 fields.
      Roofing needs real role columns in its workbook — a per-field review like Solar's —
      and that is a sheet exercise, not a code change. Do it BEFORE granting the module.

- [x] **NS Adder Price fields granted to sales roles (2026-09-02).**
      `NS_Adder_1..5_Price__c` added to `read` + `listColumns` for Sales Rep and Sales
      Dealer on `customer` and `solar`. Regenerated from the updated workbooks; diff
      verified field-by-field as exactly those ten entries, zero removals, roofing
      untouched, all `edit` sets unchanged. The Markup / Material Cost / Labor Hours
      inputs stay hidden for both roles — asserted 0 in either read set, not assumed.
      Branch `feat/ns-adder-price-manifest`.
  - [ ] **DEPLOY AFTER MERGE — the manifest is bundled INTO the Lambda, so a merge alone
        changes nothing in production:**
        `.deploy.ps1 sundial-sf-query` and `.deploy.ps1 sundial-sf-update`.
        Those two and only those two: established by bundling every Lambda and grepping
        for the new field name, not by reading imports.
        Then `node scripts/verify-access-matrix.mjs` and
        `node scripts/verify-field-manifest-live.mjs` (34/34; it is 32/34 until deployed,
        failing exactly on `manifestVersion matches the deployed manifest`).

- [ ] **Close out the workbook fork (§4.2).** The two sheets are committed in BOTH repos
      and byte-identical. sundial-core's copy is the source of truth — the manifest that
      gates real access is generated from it — and `generate-field-configs.mjs` warns on
      every run if the harmon-crm copy drifts.
      **They are not deleted from harmon-crm yet, deliberately:** its two client-config
      generators (`npm run generate:configs`) still read `docs/*.xlsx` by path, so
      deleting the sheets alone breaks them the NEXT time somebody regenerates a detail
      config — not now, which is the bad kind of breakage.
      The close-out is all three together: teach `generate-field-configs.mjs` to emit the
      client configs (§4.2 output 2, with `--confirm-target`), then delete harmon-crm's
      two generators, its two sheet copies, and the `generate:configs` script.

### Dealer__c null-attribution cleanup (2026-09-16, branch `feature/access-identity-detail`)

`docs/access-model.md` §2.3a. Report-first, canary-first, Tim's go before every `--apply`.

- [x] **Tenant-scope CREATE derives `Dealer__c` from `Sales_Rep__c`** (`eb8a35b`, deployed
      18:59 UTC). Proven live 2026-09-16: `POST /sf/solar` as `zz-admin` on the ZZ customer
      stamped the rep's dealer (ZZ TEST DEALER A); test record SOL-10055 deleted.
- [x] **Item 1 — backfill the create-gap records.** `backfill-deal-ownership.mjs` gained
      `--pass1-only`; 15 written (8 Customer + 7 Solar, all Dennis → Harmon Solar), cache
      verified after sync, `verify-dealer-ownership.mjs` ALL CHECKS PASS.
- [x] **Item 2 — §2.3.8 pair inheritance.** Classification bug fixed in
      `report-dealer-pair-consistency.mjs` and `verify-dealer-ownership.mjs` §2b (both now
      require NO `Sales_Rep__c` on either record; the old test let 33 rep-present pairs
      through). 7 eligible written (customer ← solar), 33 excluded, 0 conflicts; `--apply`
      re-reads both records before each write. Cache verified. §2b stays a soft report
      (Tim: a half-attributed pair is fail-closed-correct, not a gate failure).
- [x] **Item 3 — stamp dealer-named users, then pass 1.** 12 `User` alias rows added to
      `docs/integrations/dealer-aliases.csv`; `scripts/stamp-user-dealer.mjs` (gained
      `--only`, `--snapshot-out/--snapshot-in`) stamped 14 users — canary Residental Solar
      Brokers, then the other 13 incl. Ralph Romano and Ben Wollschlager → Harmon Solar —
      every one PASS on field invariance (22 other fields identical). Pass 1
      (`--pass1-only --apply`): 4,219 of 4,219 written (2,564 Customer + 1,655 Solar, exactly
      as simulated), 0 failures, canaries clean. `verify-dealer-ownership.mjs` §1 PASS.
      Two residual findings the stamp surfaced (not written — each needs Tim's go):
      **ROOF-1000** (rep Ralph Romano) now has a rep with a dealer and a null `Dealer__c` —
      the backfill does not cover Roofing; and the pair **"Trigger Test"** customer (rep Ralph
      → Harmon Solar) / **"Ralph Romano - TEST"** Solar (rep-less, Alternative Energy from
      pass 2) now conflict, where §2.3.6 says the rep's dealer wins. Both look like test data.
- [ ] **Aurora-inbound recurrence gap (create path).** `lambdas/sundial-aurora-inbound/customerCreate.js`
      writes `Aurora_Dealer_Name__c` but never `Dealer__c` on a dealer-originated create, so
      every D-049 customer arrives unattributed, and Create Project then makes a rep-less
      Solar with a sales company and no `Dealer__c`. All 19 rep-less orphans created since
      the 2026-08-27 backfill came this way (9 Customer, 10 Solar). Fix per
      `docs/access-model.md` §2.3 invariant 6: resolve `Aurora_Dealer_Name__c` → `Dealer__c`
      through the alias file on create, set once. Consider also: a rep-less tenant-scope
      Solar create inherits its linked Customer's `Dealer__c` (§2.3.8 at create time).
      Separately, something outside this repo (a Flow or Zap — unverifiable, the integration
      user cannot read Flows) sets `Dealer_Name__c` / `Sales_Company__c` / `Lead_Source__c`
      seconds after the create; identify it. Backlog today: 13 Customer + 10 Solar.
- [ ] **Left unattributed, pending a decision (Tim / Harmon):** Desert Sun Systems (user;
      its 18 Solar deals all say "Solar Bill", and no Desert Sun dealer row exists), Volt
      Energy (user; no dealer row, its deal says Harmon Solar), and the 7 inactive people
      reps Thomas Kopp, Thomas Snow, Taylor Horin, Rowdy Meeker, Humberto Aranda, Angel
      Solis, Caleb Heerma. Their records stay null (§2.4 "blank ⇒ NULL, never the default").
- [x] **Phase II Service-module access changes — resolved by Tim, 2026-09-17.** An
      earlier note held that the Technician user directory and `service.tech.read` had
      to go through the D-064 process (design → report → approval) before any code.
      Tim's call: **D-064 is the sales-rep / dealer sharing model and does not apply to
      technicians**, who are all Harmon employees; the tech app's round 2
      (`service.tech.read`, the directory open to a tech, `sql/sundial_access_p10_tech_scope.sql`)
      stays as built. What still holds, unchanged: all authorization stays in
      `lib/access.js` — **no second authorization implementation** in a service Lambda,
      the portal, or anywhere else (the Lambdas call `assertAction`; the p10 SQL is the
      same per-side copy p1b/p8/p9 use).

- [ ] **Build per-user record visibility** (the real feature the TEMP guard stands in for). Model: roles on `Sundial_User__c` (`Hierarchy_Level__c`, `Parent_User__c`), records carry `Sales_Rep__c`/`Sunbase_Sales_Rep__c` (customer) and `Sales_Representative__c`/`Sales_Rep__c` (solar). Needs the rep field mirrored into the cache tables so filtering is cache-side (paginatable) instead of the live-SF bypass below.
- [~] **TEMP Sales Rep hard-restrict (shipped 2026-08-03)** — Harmon has ONE Sales Rep (Dennis Alessandro). Server-side, a caller with `Hierarchy_Level__c === "Sales Rep"`:
  - `sundial-sf-query`: `customer`/`solar` list + single + `?full=true` reads are filtered to `Sunbase_Sales_Rep__c`/`Sales_Representative__c` = `Dennis Alessandro`. **Rep reads BYPASS the cache and go live to Salesforce** (the authoritative field isn't cached; `sales_rep_name` is a different formula field). **Known jank:** SOQL `OFFSET` caps at 2000, so on the customer list a rep can page the first ~2000 of Dennis's 3,511 (SAFE — never another rep's records — but incomplete on deep pages). **Roofing NOT gated** (no rep field in scope; ~1 record; revisit with the real feature).
  - `sundial-list-files`: Sales Rep is blocked (403) from Solar file list/download; Customer files allowed.
  - Rep NAME is hardcoded (single rep). Remove all `TEMP` / `repRestrict` markers when the real feature ships.

## List pagination + cache backfill (fix: "exactly 50" bug, 2026-07-28)

- [x] `sfQuery` follows `nextRecordsUrl` to exhaustion (`lib/salesforce.js`) — removes the silent 2000-row truncation on every read
- [x] `sundial-sf-query` list endpoint: real server-side pagination (`limit`≤500 + `offset`, exact `total`, `hasMore`, stable `sf_id` order, per-page refresh); deployed
- [x] `sundial-cache-sync` full-resync mode (`{ "mode": "full" }`), per-run LIMIT removed; function raised to 900 s / 1024 MB; deployed
- [x] Backfill run + verified: customer 31,948 & solar 4,545 caches now match Salesforce; paginated API verified live
- [x] **List/board ordering by record created date (newest first):** `created_date` cache column (+ tenant index) on customer/solar/roofing; mapped `CreatedDate` (Solar: `COALESCE(Contract_Date__c, CreatedDate)`); endpoint `ORDER BY created_date DESC NULLS LAST, sf_id` (resilient to a missing column); backfilled + verified newest-first. Frontend needs no change (preserves backend order).
- [ ] **Frontend (harmon-crm, separate session):** send `limit`/`offset`, consume `total`/`hasMore`, add pager or load-more; boards fetch per-stage counts + lazy-load cards (must NOT pull 40k); Dashboard use aggregates not a 50-row page. See the bug report for the exact file/line changes.
- [ ] Follow-ups: server-side search/filter across the full set, list virtualization (react-window), optional `orderBy` param. *(The EventBridge schedule for incremental `sundial-cache-sync` is built: D-079, section at the top.)*

## Cache deletion blind spot + reconcile mode (2026-08-11, D-051)

- [x] **Purged 5 ghost `Sundial_Solar__c` rows** from `sundial_solar_cache` (object resolved from the `a1Q` key prefix via live describe). All 5 verified `IsDeleted = true` in Salesforce first; 5 deleted, 0 remaining. No dependent rows in `asset_cache` / `sundial_po_cache` / `sundial_roofing_cache`.
- [x] **`{ "mode": "reconcile" }` on `sundial-cache-sync`** (+ `object`, `dryRun`, `force`): reads the cache id set, asks Salesforce which ids still exist, deletes the rest. Fails safe — an errored batch leaves its ids alone (`unverified`), never deleted.
- [x] Safety rail: refuse when **≥25 ghosts AND >20%** of rows checked; `force: true` overrides. Both conditions required (a ratio alone blocks ordinary small purges).
- [x] 18 tests (130 total, green); caching-architecture.md documents the blind spot + the mode; D-051.
- [ ] **DEPLOY `sundial-cache-sync`** — code is committed but NOT deployed (operator runs `deploy.ps1`).
- [ ] **Do NOT add reconcile to any EventBridge schedule without asking.** It is the only destructive path in the Lambda, and its API cost scales with cache size (~79 SOQL for the 31.6k customer cache). Manual invoke only, by decision.
- [ ] Always run `{"mode":"reconcile","object":"...","dryRun":true}` first and read the `ghosts` count before a live run.
- [ ] Optional follow-up (not scoped): propagate deletes properly via Change Data Capture / tombstones so ghosts never accumulate. Rejected for now — needs org config + a new consumer, and deletes are rare and operator-driven (D-051).

## G2 — intermittent 500s under concurrent paged loads (root-caused + page cap raised 2026-08-10)

Punchlist: `../harmon-crm/docs/HARMON_PHASE1_PUNCHLIST.md` → G2 / G2b / G2c (the punchlist's numbering is canonical).

- [x] **Root cause: the AWS Lambda "Concurrent executions" quota is 10** (default 1000), us-west-1, shared by all 32 functions. Throttled invokes never reach the function; API Gateway returns `500 {"message": "Internal server error"}` in ~65 ms with no log line and `Errors` = 0. Reproduced deterministically (12 parallel → exactly 10 pass).
- [x] Ruled out: Supabase pool exhaustion and per-invoke client construction. The Lambda talks to Supabase via **PostgREST over HTTPS** (no `pg`, no pool); client/secrets/SF-token/JWKS were already module-scope cached.
- [x] **Cache-path page cap 500 → 5000** (`MAX_LIMIT`), default 500 when `limit` is absent (was 50); over-cap clamps, `0`/negative/absent fall back. Sweep 64 → 7 requests.
- [x] **Internal PostgREST paging** (`fetchCacheRange`) — Supabase "Max Rows" is 1000 and **silently truncates**, so the clamp raise alone would have been a lie. Splits pages >1000 into consecutive `.range()` calls, one exact count.
- [x] **Bounded-parallel stale refresh** (5 concurrent `IN()` chunks) — sequential measured ~35s on a fully-stale 5000-row page, past the 30s timeout; now 13.2s worst case.
- [x] Batched cache upsert/delete; **Salesforce token stampede guard** in `lib/salesforce.js` (concurrent cold callers share one JWT round trip, cleared on settle).
- [x] Live-Salesforce list paths (cold cache, TEMP Sales-Rep restrict) keep the original 500 cap — SOQL `OFFSET` caps at 2000.
- [x] Verified: 5000 rows/5000 unique ids, zero cross-page overlap, 7-wide burst × 2 rounds = 0 failures, all objects under Lambda's 6 MB response limit.
- [x] **TIM (console, G2b): raise the Lambda concurrency quota 10 → 1000** in Service Quotas (us-west-1, `L-B99A9384`). Done 2026-08-18 (see "verified **1000**" above); re-verified live 2026-10-05 — 1000, 7-day peak 25, 0 throttles.
- [ ] **TIM (console, G2b, same row): raise Supabase "Max Rows" 1000 → 5000** (Settings → API). Optional perf only; the Lambda is correct without it.
- [x] **Frontend (harmon-crm):** `DEFAULT_PAGE_SIZE` in `src/lib/api.ts` is now 5000 (done same day by the frontend session). **This constant and `MAX_LIMIT` must stay in sync** — asking for more than the server serves is silently truncated to the server's cap, not an error.
- [ ] **G2c: `GET /sf/{object}/counts?by=stage`** — server-side status counts so tab badges stay correct during partial loads. **Assessed: not a trivial aggregate.** PostgREST aggregates are disabled on this project (`select=stage,count()` → `PGRST123`), so it needs a tenant-scoped Postgres RPC (`group by`) + an API Gateway route wire (`scripts/wire-*.ps1` pattern). Small but real. **DEFERRED by Tim 2026-08-10** — with the 7-request sweep + retries, partial loads should be rare enough that the banner disclosure is acceptable for Phase 1; build it if Harmon actually hits it. **When we do: it is `stage` that drives the tab badges**, not `status`, and it would be the repo's first RPC.


## Aurora inbound — agreement webhook → queue → worker (built 2026-08-04, D-048)

- [x] **Doorbell** `sundial-aurora-webhook`: all five subscription attributes, shared-secret gate (constant-time, 5-min token TTL so rotation needs no redeploy), enqueue to SQS, **5xx on enqueue failure** to drive Aurora's retry ladder. No SF/Aurora I/O — it must answer inside Aurora's 10s deadline.
- [x] **Worker** `sundial-aurora-inbound` (SQS): all statuses update agreement tracking (deduped, precedence-ranked); `signed` also retrieves agreement/design/proposal/financing, writes the mapping to `Sundial_Customer__c`, stores the signed PDF, and emails the design manager once. Partial-batch failures → DLQ; permanent classes logged with a `PERMANENT` marker.
- [x] `lib/aurora.js`, `lib/sqs.js`, `lib/salesforce.js » describeObject`; 37 tests (14 + 23), all green.
- [x] Docs: `docs/integrations/aurora-inbound.md` (runbook), api-endpoints, salesforce-schema, aurora-api-reference (**corrected** the stale "filters to signed"), D-048.
- [ ] **Create 5 fields on `Sundial_Customer__c`** (the pipeline runs without them — the describe guard drops them and the worker reports the gap — but the data is lost until they exist):
  - `Aurora_Agreement_ID__c` — Text(100)
  - `Aurora_Agreement_Status__c` — Picklist: `sent`, `viewed`, `signed`, `cancel-pending`, `canceled`, `declined`, `error`
  - `Aurora_Agreement_Status_At__c` — Datetime
  - `Aurora_Proposal_Link__c` — URL(255)
  - `Aurora_Signed_Email_Sent__c` — Datetime. **Most important of the five:** it is the "signed processing completed" marker. Without it the duplicate guard can't persist, so a duplicate `signed` delivery re-sends the notification.
  - Grant FLS to the integration user (and the portal perm set for anything users should see).
- [x] **Infrastructure (hand-created, per `docs/integrations/aurora-inbound.md` Part B) — VERIFIED PRESENT 2026-08-17:** both SQS queues exist, the Lambda is Node 22 / arm64 / 60s / 512MB on `sundial-lambda-execution-role`, and the event-source mapping is **Enabled** with `BatchSize 5` and `ReportBatchItemFailures`.
- [x] **Deployed `sundial-aurora-inbound` 2026-08-17** (carrying the lease/PPA financing fields). The doorbell `sundial-aurora-webhook` was already deployed and its route already live.
- [ ] **Create the Aurora subscription** (Tim, Aurora console — `aurora-inbound.md` Part C): `agreement_status_changed`, **ALL** statuses, GET, the five-attribute `url_template`, and the `X-Aurora-Webhook-Token` header.
- [x] **Post-signature cancellation gap CLOSED (2026-08-04, D-048 amendment):** `canceled` / `cancel-pending` / `declined` are now confirmed with a fresh `GET /agreements/{id}` before precedence is applied — Aurora's current status wins over a recorded `signed` (and sends a cancellation email), while an event Aurora contradicts is dropped as stale. `error` stays rank-governed; exact duplicates short-circuit before the re-read. The `signed` path is unified with it: a signed event whose re-read shows a dead agreement records Aurora's status and sends the same notification. 13 tests cover both branches.
- [ ] **Operational note (not a code gap):** a confirmed cancellation after signing is now recorded and emailed automatically, but anything already started off the signed contract (project creation, scheduling, commissions) still has to be unwound by hand.
- [x] **Lease/PPA financing fields mapped (2026-08-17):** `solar_rate` → `Energy_Rate__c`, `escalation` → `Escalator__c`, `monthly_payment` → `Monthly_Payment__c`. All three exist on the org (describe-verified), and all three go through the existing describe guard, so a later rename degrades to a warning rather than a failed write-back. 8 new tests; 150 green. `Monthly_Payment__c` turned out to be **already** implemented for both branches — the doc line claiming it was "NOT mapped in v1" was stale text from 2026-07-23, superseded by the 2026-08-03 round; corrected in `aurora-api-reference.md`.
- [ ] **⚠️ Prove `escalation`'s unit against a real lease/PPA payload.** `Escalator__c` is a Salesforce PERCENT field (stores `2.9` for 2.9%), and Aurora's docs never say whether `escalation` is a percentage or a fraction — Aurora is demonstrably inconsistent here (`energy_production.annual_offset` is the **string** `"87%"`). The value is written **unconverted**, and the worker warns when it is `0 < x < 1` (the fraction tell; real escalations are 1–5%). On the first real lease/PPA agreement, compare `Escalator__c` against the signed proposal: if Aurora sends fractions, add the ×100 in `mapping.js`; either way, delete the warning once it's settled.
- [ ] **Prove `upfront_payment`'s meaning before mapping it.** Aurora lists it as a lease/PPA field with no definition. The plausible readings — a capital-cost reduction / prepayment that lowers the monthly, vs. a due-at-signing fee — belong in different Salesforce fields and mean different things to finance, and `Down_Payment_Amount__c` is the tempting target that would be wrong if it's a prepayment. Deliberately unmapped (comment in `mapping.js`); decide once a real Participate payload shows it alongside the signed proposal.
- [~] **Widen `Energy_Rate__c` to 4 decimal places — REPORTED DONE AGAIN by Tim 2026-08-18; NOT yet re-verified from this session.** NOTE: this was also reported done before 2026-08-17 and the forced-refresh describe still returned scale 2, so **verify before closing** — `describeObject('Sundial_Customer__c', { forceRefresh: true })` must return `currency(18,4)`. Prior finding below, kept until a describe confirms otherwise.
  - (2026-08-17) **REPORTED DONE, BUT NOT IN THE ORG (re-checked 2026-08-17).** A forced-refresh describe in a fresh process still returns `currency(precision 18, scale 2)`, and there is no `Energy_Rate__c` on `Sundial_Solar__c` either, so the edit didn't land on a different object. Until it does, a `$0.1425/kWh` rate stores as `0.14` — ~1.8% off on a number that feeds customer-facing math. Re-check with `describeObject('Sundial_Customer__c', { forceRefresh: true })` after saving; note that changing decimal places on a Currency field is a **Setup → field edit**, and Salesforce silently keeps the old scale if the save is abandoned at the confirmation step.
- [ ] Nice-to-have: migrate `sundial-aurora-push` onto `lib/aurora.js` (it still has its own inline Aurora config/fetch + describe cache) so there's one Aurora client.

## Aurora dealer origination — auto-create the Customer on signed (built 2026-08-07, D-049)

- [x] **Unmatched signed Aurora projects now branch** instead of dead-lettering: no `external_provider_id` → **create** the customer from Retrieve Project (upsert on the `Aurora_Project_ID__c` External ID, so duplicates/concurrency converge on one record); provider id that resolves → **repair** the missing link on our own customer and continue; provider id that doesn't resolve → `PROVIDER_ID_MISMATCH` → DLQ.
- [x] **Unmatched non-signed events dropped quietly** (no DLQ) — dealer pre-sale traffic. Still dead-lettered when they carry a provider id (our own broken deal).
- [x] Dealer attribution: `partner_id` → partner **name** via List Partners, falling back to `owner_id` → user name via Retrieve User, then the raw id. A 403 on either degrades to raw ids — it never fails an import. A 403 on **Retrieve Project** is a loud `AURORA_NOT_PROVISIONED` dead-letter (the feature depends on it).
- [x] `lib/aurora.js » getProject/listPartners/getUser`, `lib/salesforce.js » sfUpsertRecord`, `lambdas/sundial-aurora-inbound/customerCreate.js`; 21 new tests (103 repo-wide, green). Docs: aurora-api-reference (Retrieve Project surface as specced), aurora-inbound (branch table + dealer operating note), salesforce-schema, D-049.
- [ ] **Create 2 fields on `Sundial_Customer__c`** (imports succeed without them; the values are just lost and the gap is reported in the signed email):
  - `Aurora_Dealer_Name__c` — Text(255). Which dealer sold it.
  - `Aurora_Import_Notes__c` — Long Text Area(32768). Everything Aurora returned that has no field of its own (raw address, country, salutation, mailing address, partner/owner/team ids, tags, out-of-picklist values).
  - Grant FLS to the integration user; surface both on the Customer layout so the office can see a record was machine-built.
- [ ] **Add the `Lead_Source__c` picklist value `Aurora - Third-Party Dealer`.** Until it exists, auto-created records have **no lead source** (the code refuses to misattribute the sale to one of the ~200 existing partner values) and the intended value is recorded in the import notes.
- [x] **Pipeline position widened to ALL signed events (Tim, 2026-08-10):** `Status__c` = `Customer` + `Stage__c` = `Sold - Pending Review` are now written on every `signed` agreement — auto-created dealer records **and** pre-existing customers matched by `Aurora_Project_ID__c` — from one shared helper. Harmon's SF alerts fire off that Stage, which is why the SES email channel is deliberately unconfigured. 6 new tests; 112 green. **Needs deploying to take effect.**
- [ ] **⚠️ Duplicate signed deliveries will reprocess indefinitely while email is unconfigured.** `Aurora_Signed_Email_Sent__c` is only stamped when a notification actually sends, and it is the "signed processing complete" marker. With email off it never gets stamped, so every duplicate Aurora delivery re-runs the full signed path: 4 Aurora retrievals, a fresh PDF download + S3 overwrite, and a repeat PATCH. Data stays correct (all idempotent), but it's wasteful and **a repeat PATCH may re-fire the Salesforce alerts**. Fix options: (a) grant `ses:SendEmail` so the marker works as designed, or (b) treat "notifications deliberately disabled" as a terminal state that stamps the marker. Worth deciding before dealer volume picks up.
- [ ] **Grant `ses:SendEmail` to `sundial-lambda-execution-role`** — currently denied, so every signed notification fails with AccessDenied (seen live 2026-08-10). Not urgent while alerts run off the Stage, but it's the reason for the item above.
- [x] ~~**Pipeline position decided (Tim, 2026-08-07):**~~ (superseded by the 08-10 widening above) auto-created dealer customers get `Status__c` = `Customer` and `Stage__c` = `Sold - Pending Review`. Both values verified present in the org; both written through the same match-or-skip picklist guard (if either is ever renamed/removed, it's skipped with a warning and noted in `Aurora_Import_Notes__c` — exactly like `Lead_Source__c`). Note `Status__c` matters: the org default is **`Lead`**, so without this a closed dealer sale would have looked like a lead.
- [ ] **Review process:** auto-created customers carry only what Aurora knows — no Sundial design request, no Harmon qualification. `Stage__c = Sold - Pending Review` is the queue to work from, and the signed email flags them and names the dealer; decide who checks them and when.
- [ ] Note for whoever wires the Aurora subscription: dealer deals' `sent`/`viewed` events arrive **before** the customer exists and are dropped, so auto-created records start at `signed`. Earlier statuses are not backfilled (accepted, D-049).

## Create Project — copy Customer files to the Solar project (shipped 2026-08-03)

- [x] **`POST /projects/{customerId}/files/copy-to-solar`** → `sundial-list-files`. Server-side S3 `CopyObject` of `SUNDIAL/{customerId}/*` → `SUNDIAL/{solarId}/*`; destination read from `Linked_Solar_Project__c` server-side only (empty → 400 `NO_LINKED_PROJECT`; cross-tenant link → 400, fail closed). Zero files = 200, idempotent re-run, per-object failures isolated in `failed[]`. Copy helper: `lib/file-access.js » copyRecordFiles`.
- [x] Deployed: `.\deploy.ps1 sundial-list-files` + `scripts/wire-copy-files-route.ps1` (route live on prod).
- [x] Verified live end-to-end (`scripts/verify-copy-to-solar-e2e.mjs`, 17/17 checks, self-cleaning with verified teardown) + 13 unit tests.
- [x] IAM checked: role has `AmazonS3FullAccess`, so `ListBucket`/`Get`/`PutObject` on `sfsolproj/SUNDIAL/*` are covered — **no IAM change needed**.
- [ ] Frontend (harmon-crm, separate): call this right after the Create Project step succeeds; surface `failed[]` if non-empty.
- [ ] Nice-to-have: tighten the execution role from `AmazonS3FullAccess` to a `sfsolproj/SUNDIAL/*`-scoped policy (unrelated to this endpoint; it's the whole role).
- [ ] Fix the same latent AWS-CLI quoting bugs in `wire-budget-recalc-route.ps1` and `wire-user-admin-routes.ps1` (`--api-key-required $false` → `--no-api-key-required`; comma-containing map values + MOCK template via no-BOM JSON files; add `Assert-LastExitOk`). Their routes are already live, so nothing is broken today — but a re-run would fail confusingly, and the script would print SUCCESS anyway. Already fixed in `wire-copy-files-route.ps1` and `wire-design-request-route.ps1`.

## Cache delete-pruning gap — deleted SF records ghost in the cache (found 2026-08-03)

Deleting a record in Salesforce does **not** reliably remove its cache row. Today the only pruning is opportunistic and read-time; there is no reconciliation job.

What exists now:
- `sundial-sf-query` **list** path only: a row that is BOTH on a page someone actually requests AND already stale (`is_stale === true` or `last_synced_at` older than the 10-min `CACHE_TTL_MS`) gets re-fetched by Id; if Salesforce doesn't return it, the row is deleted (`lambdas/sundial-sf-query/index.js:871`).
- `sundial-cache-sync` has **no** delete detection at all — by design, documented at `lambdas/sundial-cache-sync/index.js:22`. Its SOQL only sees records that still exist, so deletions are invisible to both incremental and full-resync modes. A **full resync does not shrink the cache** — it only upserts.
- `sundial-sf-query` **single-record** path returns 404 when the record is gone but leaves the cache row in place (`index.js:626`).

Why it ghosts:
- A fresh row (synced within the TTL) is served straight from cache and never verified, so a just-deleted record keeps appearing on lists.
- A row on a page nobody ever loads (deep pages, filtered-out stages) is never checked at all.
- Migrated-then-deleted records are the worst case: high volume, rarely viewed individually, so nothing ever triggers the read-time check. Counts (`total`) stay inflated too.

- [ ] **Add delete-pruning to `sundial-cache-sync`.** Options, cheapest first:
  - Salesforce `queryAll` / `/sobjects/{obj}/deleted?start=&end=` (Deleted Records API, 15-day window) on each incremental run → delete matching `sf_id`s. Cheap, but only covers the last 15 days, so it must be paired with the reconciliation pass below.
  - Reconciliation pass on full resync: collect every `Id` returned from Salesforce for the object, then delete cache rows for that `client_sf_id` whose `sf_id` is not in that set. Must be scoped per tenant and must only run when the SF fetch completed cleanly — a partial/failed fetch would otherwise wipe good rows.
  - Do NOT gate on `is_stale`/TTL: the ghost rows are the fresh-looking ones.
- [ ] Delete the cache row on the single-record 404 path (`index.js:626`) — tenant-scoped, best-effort, mirroring the list path.
- [ ] Interim manual remedy: delete by `sf_id` directly in Supabase (done once for solar `a1Q7y00000JD2WxEAL`, 2026-08-03).


## User Management Backend (D-044)

- [x] `sundial-user-admin` Lambda — GET/POST `/admin/users`, PATCH `/admin/users/{id}`; Super-Admin-gated, tenant-scoped, fail-safe create + compensating delete, Supabase ban on deactivate, self-deactivation guard
- [x] `scripts/wire-user-admin-routes.ps1` (mirrors corrected budget wire script)
- [x] Docs: `api-endpoints.md` Admin section; DECISIONS.md D-044
- [x] **Create the `sundial-user-admin` Lambda function** (Node 22 / arm64 / us-west-1 / role `sundial-lambda-execution-role` / 30 s / 256 MB)
- [x] Deploy `sundial-user-admin` (`.\deploy.ps1 sundial-user-admin`)
- [x] Run `scripts/wire-user-admin-routes.ps1` against the prod gateway (routes live)
- [x] Verify end-to-end with a Super-Admin token — GET/POST/PATCH, 403 for non-super-admin, `USER_INACTIVE` on deactivated user's `/auth/me`, self-deactivation + `FIELD_NOT_ALLOWED` guards, compensating auth-user delete on SF failure
- [x] Invite `redirectTo` → `<PORTAL_BASE_URL>/reset-password` (env var). **Done at cutover (2026-08-13, D-053):** `PORTAL_BASE_URL=https://sundial.harmonelectric.net` set on `sundial-user-admin`; in-code default updated to match
- [x] Ban/unban retry-hardened (`setSupabaseBan`, 3× backoff); flow logic re-verified with fresh login (deployed-API re-verify skipped per Tim)
- [ ] Frontend (harmon-crm, separate): the Manage Users surface, gated on `superAdmin`
- [x] **Provisioning incident (2026-07-29):** root-caused to Supabase built-in email non-delivery (not the user-admin work). Fixed email-independent (default to temp-password mode, disable invite); recovered this morning's 10 users in place; verify + recovery scripts added.
- [x] **Provisioning re-diagnosis + e2e fix (2026-08-03, D-046):** live data disproved the "invite users miss tenant binding" theory (all have `Client__c=harmon`); `scripts/verify-provisioning-e2e.mjs` proves the full chain green in prod (login → `/auth/me` tenant → `GET /sf/customer` 200 w/ 31,576 rows → forced change → re-login). Added `scripts/recover-provisioning.mjs` (classify + fix-in-place + guarded orphan delete) and `lib/salesforce.js » sfDeleteRecord`. See `docs/integrations/auth-email-ses.md`.
- [x] **Auth email via Supabase Custom SMTP (SES)** — **CLOSED 2026-08-18.** Delivery was already proven (SES `Delivered`, zero bounces); Tim confirmed the remaining dashboard steps are done, including the **auth email templates emitting `?token_hash={{ .TokenHash }}&type=recovery|invite`**, which is what makes the deferred-redemption fix live rather than inert. **Templates are load-bearing — reverting one to `{{ .ConfirmationURL }}` reintroduces the "expired link" bug.** Original scope: — setup guide written (`docs/integrations/auth-email-ses.md`) with exact console/dashboard steps + values. **Tim to do:** (a) create SES SMTP credentials (us-west-1); (b) enable Supabase Custom SMTP (host `email-smtp.us-west-1.amazonaws.com:465`, sender `harmon@sundialcrm.com`); (c) add Site URL + `/reset-password` redirect allowlist; (d) raise the auth email rate limit; then manual invite/reset test. This unblocks both invites and resets.
- [ ] **Deploy the harmon-crm invite-default flip** (`UserFormModal.tsx`, branch `fix/provisioning-auth-email`) — **only after** the SMTP steps above pass the manual invite test (ordering per D-046).
- [ ] **Apply recovery** (after review): `APPLY=1 OUT=<path> node scripts/recover-provisioning.mjs` for `davidcoleman` (NEVER_ONBOARDED); decide orphans — delete `troyjohnson` (typo-dup) via `DELETE_ORPHANS=1`, confirm intent for `team+5069@nonstopautomation.com` and the `harmon@constructiveoperations.com` ORPHAN_SF.
- [x] **Wire AWS SES — DONE 2026-08-19.** Runbook: `docs/integrations/ses-transactional-email.md`.
  - **(a) Sending identity — DONE, and the old recommendation here was WRONG.** This item used to recommend creating `mail.constructiveoperations.com`. **Do not.** The verified identity is the **domain `sundialcrm.com`** in us-west-1, verified since 2026-08-02, DKIM `SUCCESS`, custom MAIL FROM `mail.sundialcrm.com` at `MailFromDomainStatus: SUCCESS`, single `p=quarantine` DMARC record since the duplicate was removed 2026-08-18. Auth email has been sending through it since 2026-08-12. A second identity would have split reputation across two domains for no gain.
  - **(b) Production access — DONE** 2026-08-03, us-west-1 (case 178572585300376). Re-verified 2026-08-19: `ProductionAccessEnabled: true`, `EnforcementStatus: HEALTHY`, quota 50,000/24h.
  - **(c) IAM — already granted, deliberately left as-is.** `sundial-lambda-execution-role` carries the managed **`AmazonSESFullAccess`**; no inline policy mentions SES. A scoped `ses:SendEmail`-on-the-identity policy was drafted, but adding it changes nothing while the managed policy stays attached, and Tim chose not to detach it (2026-08-19). If it is ever tightened: the ONLY SES call in the codebase is `SESv2 SendEmail` with `Content.Simple` in `lib/email.js`, so `ses:SendEmail` alone suffices — **`ses:SendRawEmail` is never reached**.
  - **(d) Env vars — SET on `sundial-aurora-push` and `sundial-aurora-inbound`:** `EMAIL_FROM`, `EMAIL_REPLY_TO`, `SES_REGION`, `EMAIL_CONFIG_SET`, `DESIGN_REQUEST_NOTIFY_TO`/`_CC`. Note `sundial-aurora-push` had **no environment variables at all** before this, which is precisely why Design Requests degraded.
  - **(e) Bounce/complaint tracking — DONE:** SES configuration set **`sundial-transactional`** with a CloudWatch event destination on BOUNCE / COMPLAINT / DELIVERY / REJECT, dimension `configuration-set`. Look at it in CloudWatch → Metrics → `AWS/SES` → filter `configuration-set = sundial-transactional`.
  - **Proven end to end 2026-08-19:** a direct `lib/email.js` send delivered, AND a real Design Request submit on `A3PROOF TEST Aug12` returned `email: { sent: true, recipients: { to: 1, cc: 1 } }` — the `email_not_configured` degradation is gone on the actual feature path, not just in isolation.
- [ ] **`sundial-comment-notify` env vars at deploy** — the third sender. It is **not deployed yet**, so nothing was set on it. At deploy, set the SES vars *together with* its own credentials in one command (see `docs/integrations/ses-transactional-email.md`); `update-function-configuration` replaces the entire map, and a dropped `COMMENT_NOTIFY_SECRET` fails the webhook closed.
- [x] **Utility Password save failure (D-045):** describe-cache TTL (5 min) in sundial-sf-update + sundial-sf-query; redeployed. Root cause was stale FLS in the cached describe after the budget perm set assignment.
- [x] ~~**Aurora "Submit Design Request" endpoint:** `POST /projects/{solarId}/design-request/submit`~~ — **superseded 2026-08-03 (D-047):** no `Sundial_Solar__c` exists at design-request time, so that route was unusable. Re-plumbed to `POST /customers/{recordId}/design-request/submit` on `Sundial_Customer__c`.
- [x] **Aurora Design Request on the Customer module (D-047):** customer-id route as the mainline, Solar resolution removed, describe-filtered field set, design-manager notification email carrying the full form (Aurora accepts none of it). Project creation once-only (`Sent_to_Aurora__c`/`Aurora_Project_ID__c`); notification separately retryable (`Design_Request_Email_Sent__c`) so a failed email can be recovered by re-submitting. 21 tests green (`npm test`). **Built + tested, NOT deployed.**
- [ ] **Deploy the Design Request re-route:** `.\deploy.ps1 sundial-aurora-push` → `.\scripts\wire-design-request-route.ps1` (also deletes the legacy `/projects/.../design-request` resource) → set `EMAIL_FROM`, `DESIGN_REQUEST_NOTIFY_TO`, optional `DESIGN_REQUEST_NOTIFY_CC` on the Lambda + `ses:SendEmail` on the role (see `docs/api-endpoints.md` → Lambda Environment Variables).
- [ ] **Create two fields on `Sundial_Customer__c`** (live describe 2026-08-03 says neither exists; the Lambda drops each from the SELECT until it does and picks it up automatically after — no redeploy):
  - `Design_Notes__c` — long textarea; the one Design Request form field the object lacks.
  - [x] `Design_Request_Email_Sent__c` — **CREATED (reported by Tim 2026-08-18; confirm on the next live describe).** **datetime**, writable by the integration user. Records that the design-manager notification actually landed. **Until it exists, every re-submit re-sends the notification** (deliberate — see D-047: silence is the worse failure), so create it before the button goes to users.
- [ ] Frontend (harmon-crm, separate): "Submit Design Request" button on the **Customer** record's Design Request Form tab, posting the Customer id to `/customers/{recordId}/design-request/submit`.
- [ ] **Design Request Form fields (new SF fields):** Workbench package pending Tim's field-existence markup of `Fields_by_Section.xlsx` (picklists, multiselect Sales Type, datetime, text/number) + FLS on integration + user perm sets. Note the Design Request set itself now lives on **`Sundial_Customer__c`** (verified present 2026-08-03), not `Sundial_Solar__c`.

## Portal Access Model (D-043)

- [x] Add `Access_Level__c`, `Super_Admin__c`, `Default_Department__c` to the portal identity (`lib/identity.js`) — verified live on `Sundial_User__c`
- [x] `sundial-auth-proxy` returns the new fields (no structural change); deployed
- [x] `upsertProfile` unchanged (`public.profiles` has no `access_level`/`is_super_admin` columns)
- [x] Docs: real `/auth/me` shape in `api-endpoints.md`; DECISIONS.md D-043
- [~] Verify live: `GET /auth/me` with a real portal-user token (Tim to supply one) → confirm `user.accessLevel` + `user.superAdmin`
- [ ] Frontend (harmon-crm, separate): gate tabs/sections/fields/reports on `accessLevel`; gate Manage Users on `superAdmin`
- [ ] Future user-admin endpoints: server-side `superAdmin` checks (the ONLY place these fields are enforced server-side)
- [ ] Other Lambdas pick up the `lib/identity.js` change on their next routine deploy (no action needed now)

## Budget Calculator (feature/budget-calculator)

### Lambda + triggers
- [x] Place `budget-lambda` in repo as `lambdas/sundial-budget/`; `npm test` 32/32 (pinned HOLLAND math)
- [x] Wire org-standard SF auth via `lib/salesforce.js` (dropped jsforce); reads `sfQuery`, writeback shared `sfUpdateRecord`
- [x] Base64-embed the workbook template at deploy time (`prebuild.mjs`/`postbuild.mjs` + `deploy.ps1` hooks); tests read source `.xlsx`
- [x] Task 4: best-effort Supabase file-metadata registration (`lib/file-access.js » registerFileMetadata`, category "Budget")
- [x] Task 2: recalc button auth (Supabase JWT + tenant scoping) in handler; documented in `docs/api-endpoints.md`
- [x] Task 3: record-triggered Flow drafted (`salesforce/flows/Sundial_Budget_Recalc_Trigger.flow-meta.xml`) + relay runbook
- [x] Deploy `sundial-budget` (function created; 256 MB / 30 s). Prerequisites verified — all 73 input fields valid on `Sundial_Solar__c`.
- [x] Gate 2 numeric verify via scripted HOLLAND TEST record (seeded in-Lambda; see PROGRESS.md)
- [ ] Task 2: run `scripts/wire-budget-recalc-route.ps1` against the prod API Gateway (needs go-ahead — live change)
- [ ] Task 3: wire the confirmed Platform-Event relay (EventBridge rule or SQS mapping) + Lambda invoke permission
- [x] Task 5: built the ProjectBudget GUID-write path (`writeBudgetLines`) on `feat/budget-push-write` — Stages 1–5 done; deploy + wire + FLS + IAM + live test pending (runbook in `docs/integrations/acumatica-budget-push.md`).
- [ ] Portal budget UI per `../harmon-crm/docs/Sundial_Solar_Fields_by_Section.xlsx` (FRONTEND — not a backend task; fields render in the portal, not a SF layout)

### Blocked on Harmon / confirmation
- [x] ~~**Acumatica mapping: no `InventoryID` column**~~ → **RESOLVED 2026-08-07 (Gate 5a)** via a live reconcile harvest of ProjectID `R269999`. The sheet's old "AccountGroup" column was actually the InventoryID; real AccountGroup is BILLING/LABOR/OTHER/MATERIAL. `MAPPING_ROWS` + `docs/Sundial_Solar_Budget_Fields.xlsx` + the integration doc now carry the full 4-part key. Clean matched-run: 18 rows → 15 groups → 0 problems. (Note: `RESIDENTAL` is the Acumatica misspelling — kept intentionally.)
- [x] ~~Income code BILL~~ → resolved: income is TWO lines (`BALANCE` + `GENM`/BILLING), `BILL` removed. `DLR` confirmed as the Dealer-fee line.
- [x] ~~**Geo commission task code unconfirmed**~~ → **resolved to `APPT COM`** (LABOR·SALESCOMM) from role semantics, and ~~Audit+QA `GENA`~~ → resolved to the LABOR·RESIDENTAL line (internal labor, UOM=HOUR). Both wired into `MAPPING_ROWS`.
- [x] **Harmon finance sign-off on Geo → `APPT COM`** received (Gate 5b) 2026-08-07 — clears `PENDING_HARMON_SIGNOFF` for the first production write.
- [x] **Gate 5b satisfied 2026-08-07:** clean reconcile vs R269999 ✔ + Harmon APPT COM sign-off ✔ + Tim-approved write plan ✔ — `writeBudgetLines` built (Stages 1–5).
- [!] **Milestone trigger fields** for the recalc Flow (Audit Completed, Design Review Finalized, …) — Harmon's final list; append as formula `fInputChangedC` and Activate the Flow.
- [!] **§9 workbook quirks** (8) in `docs/budget-calculator-design.md` — implemented as the sheet behaves; each a one-line change in `budgetCalc.js` pending a Harmon finance yes/no.
- [ ] **Confirm the Platform-Event relay mechanism** actually deployed (Event Relay vs SQS) — repo has no live SF→AWS relay yet.

## Multi-tenant readiness (pre-second-tenant refactor — NOT now; Harmon runs fine as-is)

Externalize the Harmon-specific values currently baked in shared backend code into
per-tenant config keyed by tenant slug (resolved from `Sundial_Tenant__c`), so the
copy-for-new-tenant base stays tenant-agnostic:
- [ ] **Tax zones** — `lib/acumatica-tax-zones.js` (Arizona retail zones) → per-tenant config.
- [ ] **Acumatica mapping** — `sundial-acumatica-budget-push` `MAPPING_ROWS`/`UNCONFIRMED` + `sundial-acumatica-push` `CUSTOMER_CLASS="RESIDENT"` / template `"RS"` → per-tenant config.
- [ ] **budgetCalc** — accepted as a per-tenant *forked* calc module (a materially different tenant budget sheet = different math, per D-038); optionally lift the adder catalog / hours-per-unit to config if tenants share the calc shape.
- [ ] **Portal origin + invite base URL** — `sundial.harmonelectric.net` is now hardcoded in the CORS allowlist (six files) and as the `PORTAL_BASE_URL` in-code default (D-053). A second tenant needs both per-tenant; `PORTAL_BASE_URL` is already env-overridable, the CORS allowlist is not.
  - **D-078 (2026-09-29) covers the link half:** invite / resend / forgot-password / @-mention links and the customer-page links are per tenant (`portalUrl` / `publicUrl` in `sundial/brand`); the env vars and the in-code default are the primary tenant's. **Not covered: the CORS allowlist** — still six files; a `*.vercel.app` origin works, a custom domain needs the edit and a redeploy (done 2026-09-30 for the demo portal, `https://sundial.constructiveoperations.com`; `lib/http.test.js` pins the six copies).
- **D-078 (2026-09-29) — what it does and does not cover in this list.** It does NOT externalize the three items above: the tax zones, the Acumatica mapping and budgetCalc are still Harmon's, in code. It makes them unreachable instead — Acumatica, Aurora and the welcome call refuse any tenant but the primary one (`INTEGRATION_NOT_ENABLED`) — so they only have to become per-tenant config when a second tenant gets its own ERP. Also covered: the shared texting line, flat Stripe / Service Club secrets, `SERVICE_BRAND_NAME`, cross-tenant login reuse. Also NOT covered: the shared Supabase project (project ref is a constant in `lib/supabase-auth.js`), org-wide picklists and field manifest, shared auto-number sequences, Salesforce Flows / alerts, the S3 prefix, one timezone / shop location / reminder hour per Lambda, `sundial-lead-intake`'s Harmon-worded report.
- Already cleanly externalized (no work): secrets/tenant IDs (Secrets Manager), rate/catalog defaults (SF field-default metadata), per-project values (records), tenant isolation (`Client__c → Sundial_Tenant__c`, D-034). *(2026-09-29: true for the tenant ID and for the per-slug secrets — brand, Stripe, club, the texting number; NOT true for the Supabase project, Acumatica, Aurora or Retell, which are one account each. D-078 fences those; it does not make them per-tenant.)*

---

## Related records — `?parentId=` on `GET /sf/{object}` (2026-08-13)

- [x] `PARENT_FILTER` registry (per-object parent lookup + cache column); `solar` and `roofing` on `Sundial_Customer__c`
- [x] Enforced on all three read paths: cache paged, cache search (`?q=`), and live SOQL (cold cache + Sales-Rep restrict)
- [x] Composes with the TEMP Sales-Rep restrict (ANDed after the rep clause — intersection only, never widens)
- [x] Cold-cache fallback carries the parent clause (an empty related list must not fall through to the whole table)
- [x] 400 on unsupported object / malformed id — never a silently ignored param
- [x] First test file for `sundial-sf-query` (12 tests, wired into `npm test`); deployed
- [ ] Verify against live data with an authenticated token (deployed but not functionally verified end to end)
- [ ] Add `po` to the registry when a PO related list is needed (one entry: parent lookup + `<name>_sf_id` column)

---

## Portal domain cutover → `sundial.harmonelectric.net` (2026-08-13, D-053)

- [x] Add `https://sundial.harmonelectric.net` to the CORS allowlist — `lib/http.js` + all five inline copies; `*.vercel.app` and `localhost:5173` retained
- [x] Set `PORTAL_BASE_URL=https://sundial.harmonelectric.net` on `sundial-user-admin`; in-code default updated to match
- [x] Redeploy all 12 affected Lambdas; verified live per-origin (new domain and vercel.app echoed, untrusted origin not reflected)
- [x] Docs: `api-endpoints.md` (CORS + env table), `docs/integrations/auth-email-ses.md` (Parts C/D)
- [x] **Tim (Supabase dashboard) — DONE 2026-08-18:** add `https://sundial.harmonelectric.net` to Site URL + Redirect URLs (`/reset-password`, `/**`). Resets use `window.location.origin`, so they break on the new domain until this lands — not covered by any repo deploy
- [ ] **Tim (Vercel):** attach the domain to the project and point DNS; keep `harmon-crm.vercel.app` as a redirect

### Tech debt

- [ ] **Consolidate CORS into `lib/http.js`.** Five Lambdas (`sundial-auth-proxy`, `sundial-sf-query`, `sundial-sf-update`, `sundial-acumatica-push`, `sundial-aurora-push`) carry inline copies of `STATIC_ALLOWED_ORIGINS`/`isAllowedOrigin`/`corsHeaders` instead of importing the shared module. This cutover changed one origin in **six** places; the harmon-crm task tracking it only knew about one of the five inline copies, so a drifted copy would have failed silently for whichever routes it serves. Replace the inline blocks with the `lib/http.js` import (watch the per-Lambda `Access-Control-Allow-Methods` differences — the shared version sends `GET, POST, DELETE, OPTIONS`) and redeploy. **Cleanup only — not urgent, do not bundle into feature work.**
