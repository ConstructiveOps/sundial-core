# sundial-template: extraction plan

Hand-off document for the new repo. Written 2026-12-14 from a read-only study of `sundial-core` @ `7f301eb` and `harmon-crm` @ `a139a73`. Nothing was changed in either repo's code, in Salesforce, in Supabase or in AWS. The only file written is this one.

**What we are building.** Sundial without Salesforce. Each client gets its own Supabase project, its own AWS stack and its own portal deployment, created by copying one repo and filling in configuration. Harmon stays on `sundial-core` + `harmon-crm`.

**Where the facts come from.** Columns, policies, functions and indexes: the live Supabase catalog. Field types, formulas, required fields and picklists: the live Salesforce describe. Routes, function settings and schedules: the live AWS account (variable *names* only, no values). Call sites: a parser run over every file in `lambdas/` and `lib/`. Line numbers are for the commits above.

## The short version

- **It is feasible, and the seam is narrower than it looks.** The code we keep makes 158 Salesforce queries, and they use a small slice of SOQL: one object, dotted parent paths up to two levels, simple filters, sort and limit. One `db.js` that understands that slice lets most Lambdas move without rewriting their queries (§2).
- **About 59 working days** across five phases, range 50 to 75 (§6).
- **The cache is close to the whole schema, but not all of it.** Four objects have no synced table, 17 fields were never cached, and 33 cached columns are Salesforce formulas that Postgres must now compute (§1, §3.2).
- **Three things Salesforce gave us for free must be built:** an admin screen for data nobody edits in the portal, undelete and change history, and backups (§3.7).

### Corrections to the brief

1. **There are 17 cache tables, not 18:** 16 named `sundial_*_cache`, plus `asset_cache`. Three of them hold no rows (`asset_cache`, `sundial_po_cache`, `sundial_po_credit_cache`).
2. **`tenant_id` already exists in those tables and holds the slug** (`harmon`), beside `client_sf_id`, the real isolation key. So "`client_sf_id` → `tenant_id`" means: drop the slug column first, then rename (§1.2).
3. **An `id uuid` fails today's id checks.** 19 of the files we keep accept only 15 to 18 letters and digits, so they would answer 400 or 404 to every UUID (§2.4).
4. **The brief names phases 1–5 without defining them.** §6 proposes the split.

---

## 1. Schema derivation

### 1.1 Table by table

Every column with its type is in [Appendix A](#appendix-a-columns-by-table). This is the summary.

| Template table | Source | Number format | Notes |
|---|---|---|---|
| `sundial_tenant` | describe (no cache table) | — | One row per instance. Takes the settings that are Lambda env vars today (§5.2) |
| `sundial_user` | cache + describe | — | Add `hourly_cost_rate`, kept out of the cache on purpose because it is pay |
| `sundial_dealer` | cache | — | |
| `sundial_customer` | cache + describe | — | Add 8: `stripe_customer_id`, `contact_disposition` and six intake answers |
| `sundial_solar` | cache + describe | **unknown** (below) | The widest table |
| `sundial_roofing` | cache | **unknown** | No Lambda calculates roofing totals today |
| `sundial_estimate` | cache + describe | `EST-00000` | Add `public_token` and the three job-note fields |
| `sundial_service_job` | cache + describe | `SVC-00000` | Add `report_public_token` |
| `sundial_service_call` | cache | `SC-00000` | |
| `sundial_service_line` | cache | `SL-00000` | |
| `sundial_price_book_item` | cache | — | Add a partial unique index: one active version per item code. Salesforce could not enforce that, so only the Lambda does today |
| `sundial_service_invoice` | cache | the job's number, `-2` on reissue | Not a sequence |
| `sundial_service_payment` | cache | `PAY-00000` | `stripe_payment_intent_id` unique: the idempotency key |
| `sundial_service_plan` | cache | — | Service Club |
| `sundial_membership` | cache | `MEM-00000` | Service Club |
| `sundial_tech_day` | describe + `salesforce/tech-day-2026-09-28` (no cache table) | `DAY-00000` | `day_key` unique |
| `sundial_po`, `sundial_po_credit` | cache / describe | **unknown** | No rows live (§7 Q8) |
| `sundial_commercial` | describe: 3 fields | **unknown** | A placeholder page today. Leave out until designed |
| `asset_cache` | — | — | **Drop.** Never used (D-065 removed Asset) |

**Unknown formats:** the describe says Solar, Roofing, Commercial, PO and PO Credit names are auto-numbers but not their format, and no package in the repo defines them. Salesforce Setup shows it. A new instance can simply start with `SOL-`, `ROOF-` and `PO-`.

Tables that live only in Supabase move with their SQL files:

| Table | Verdict |
|---|---|
| `profiles`, `comments`, `comment_mentions`, `user_preferences`, `sundial_notifications`, `sundial_push_subscriptions` | Port. `profiles`, `comments` and `comment_mentions` have no `CREATE TABLE` in `sql/`: take them from the live catalog |
| `sundial_file_metadata` | Port with edits (also not in `sql/`): `sf_record_id` → `record_id uuid`. Its user foreign keys point at the empty `portal_users`, which is why the uploader's id is always null. Point them at `profiles` |
| `sundial_service_activity`, `sundial_sms_messages`, `sundial_stripe_events`, `sundial_job_photo_reports`, `sundial_job_photo_report_renders` | Port, id columns → uuid |
| `sundial_tax_zones`, `_rates`, `_categories`, `_zone_aliases` | Port, without the `state` default of `'AZ'`. Filled by a seed, not Acumatica. **With no rows, every Service invoice is refused** (`TAX_ZONE_REQUIRED`) |
| `sundial_reports`, `_report_exports`, `_report_downloads`, `_report_assist_log`, `_report_assist_usage` | Port |
| `sundial_report_catalog` | Becomes a view over `fields` (§3.5) |
| `private.app_config` | Port |
| `cache_sync_runs`, `sundial_sync_state`, `sundial_record_locks` | **Drop:** sync bookkeeping, and a lock only the welcome call uses |
| `portal_users`, `audit_log`, `chat_messages`, `notifications` | **Drop:** empty leftovers of the first design |

New tables: `fields`, `picklist_values`, `layouts`, `brand` and `modules` from the brief, plus three the study showed are needed: `field_access` (who may see and edit a field, §3.6), `integrations` (which adapters are on) and `record_history` (§3.7).

### 1.2 Standard columns, and the Salesforce-only ones

Every business table gets the same seven columns. They replace the Salesforce system fields.

| Template column | Replaces |
|---|---|
| `id uuid primary key default gen_random_uuid()` | `sf_id` |
| `tenant_id uuid not null → sundial_tenant` | `client_sf_id`. The old text `tenant_id` (slug) is dropped |
| `created_date timestamptz not null default now()` | `created_date` and `createddate` |
| `updated_at timestamptz not null default now()`, by trigger | `lastmodifieddate`, `systemmodstamp`, `last_synced_at` |
| `created_by`, `updated_by` → `sundial_user` | `createdbyid_sf_id`, `lastmodifiedbyid_sf_id`. An improvement: a portal write today is recorded as the integration user |
| `deleted_at timestamptz` | `isdeleted` and the recycle bin |

**Flagged Salesforce-only, never created:** `last_synced_at`, `is_stale`, `cache_version`, `ownerid_sf_id`, `isdeleted`, `lastactivitydate`, `lastvieweddate`, `lastreferenceddate`, `hcp_id`, every `sunbase_*`, `aurora_*`, `welcome_call_*`, `commission_po_*`, `budget_push_*` and `attribute_sync_*`, the Constructive Ops mirror fields, and the frozen sales-company picklists. Appendix A marks them table by table (⚑). Two more kinds:

- **Dead columns that no Salesforce field fills.** Customer: `customer_name`. Solar: `system_size_kw`, `battery_included`, `battery_capacity_kwh`, `project_budget`, `project_manager_sf_id`, `project_manager_name`, `linked_roofing_project_sf_id`. Roofing: `project_type`, `roof_type`, `square_footage`, `layers_to_remove`, `decking_replacement_needed`, `notes` and two link columns. PO: `po_number`, `vendor_account_sf_id`, `linked_roofing_project_sf_id`. Drop them, and remove the code that still names `customer_name` and `system_size_kw`.
- **Two lookups point at Salesforce's own User object,** not ours: the customer's `appointment_assigned_to` and `sat_by`. Harmon has no Salesforce users. Repoint them to `sundial_user`.

`created_date` is not what it seems on Harmon: for customers it prefers the Sunbase *last updated* date, and for solar the Sunbase or contract date. In the template it is simply when the record was created. Sort the Sales list by `updated_at`, since "most recently touched first" is what Harmon asked for.

Lookup columns keep their `_sf_id` names (§7 Q3).

### 1.3 Sequences

One sequence per numbered table, used as a column default. Salesforce writes `SVC-00042`. The obvious translation, `lpad(nextval(…)::text, 5, '0')`, **cuts** number 100,000 to five digits and repeats an old one. Use `lpad(n, greatest(5, length(n)), '0')` plus a unique index on `(tenant_id, name)`. A failed insert leaves a gap, as in Salesforce. Start values are a setup parameter, so a client can continue its own numbering.

### 1.4 SQL functions

27 functions are live. Most edits are the same three substitutions: the table name loses `_cache`, `sf_id` → `id`, and `client_sf_id` → `tenant_id` with text parameters becoming `uuid`.

| Verdict | Functions |
|---|---|
| **As-is** (9) | `notify_comment_mention`, `record_visible`, `comment_readable_for`, `mentionable_users` (4 arguments), `user_visible`, `set_user_preferences_updated_at`, `sundial_job_photo_reports_touch`, `sundial_report_assist_limit`, `current_profile` (only its declared column types follow `profiles`) |
| **With the substitutions** (13) | `record_visible_for`, `set_comment_private`, `current_user_tenant`, `sundial_customer_pipeline`, `sundial_report_run`, `sundial_report_column`, `sundial_report_join_where`, `sundial_report_ref`, `sundial_report_values`, `sundial_report_assist_claim`, `sundial_report_assist_release`, `notify_stage_change`, `sundial_cache_columns` (→ `sundial_table_columns`) |
| **With real edits** (2) | `private.resolve_access`: it reconciles `profiles` with the user cache because either may be stale. With one users table, read that table and delete the reconciliation. `sundial_solar_pipeline`: the Dashboard's "recent" list uses `last_synced_at` → `updated_at`; drop the two legacy term parameters |
| **Dropped** (3) | `sundial_record_lock_acquire`, `sundial_record_lock_release`, `mentionable_users` (3 arguments) |

`comments.record_id` stays text, because one table holds comments for several objects. `record_visible_for` must then cast to uuid *safely*: a bad id has to mean "not visible", not an error that breaks the whole comments read.

`sundial_dealer_customer_view` ports with the substitutions. Keep its one-pass shape: a per-row lookup took 12.4 s against 0.2 s. Also carry over the `service_role` timeouts, the `pg_trgm` search indexes and every index that is not about `is_stale`.

### 1.5 RLS policies

13 policies are live. **11 port unchanged in meaning:** three on `comments`, two on `comment_mentions`, two on `sundial_notifications`, three on `user_preferences`, one on `profiles`. **2 are dropped** with the old `notifications` table. The unused grants to `anon` on `comments`, `comment_mentions` and `user_preferences` are not recreated.

One rule changes. On Harmon, ten Service tables have RLS **off** and are protected only by having no browser grants. That works today, but one careless `grant` would expose them. In the template every table has RLS on with no policy *and* no browser grants, and a test fails the build when a table lacks either.

---

## 2. The seam list

Every call site, with file, function, line and what it does, is in [Appendix B](#appendix-b-every-data-access-call-site) (531 calls). This section says how they map.

### 2.1 How the calls map to `db.js`

Counts are for kept code, including the adapters other than Acumatica.

| Today | Calls | Becomes |
|---|---:|---|
| `sfQuery(soql)` | 158 | `db.query(soql)`: same string in, same record shape out (`Id`, `__c` keys, nested `Tech__r`). Parsed, checked against `fields`, compiled to parameterised SQL |
| `sfUpdateRecord(object, id, fields)` | 105 | `db.update(…)`, same arguments and return |
| `sfCreateRecord(object, fields)` | 21 | `db.create(…)`, returns `{ ok, id }` |
| `sfDeleteRecord(object, id)` | 3 | `db.remove(…)`: sets `deleted_at`; every read leaves deleted rows out |
| `describeObject`, `getRawDescribe`, `getQueryableFields` | 13 | `db.describe(object)`: the same JSON shape, built from `fields` + `picklist_values` |
| `supabase.from(…)` on Supabase-only tables | ~84 | Unchanged |
| `supabase.from(…)` on cache tables (lists, search, names) | ~27 | Same query on the renamed table; freshness logic removed |
| `markStale(…)` after a write | 86, in 9 files | **Deleted.** The Realtime broadcast sent beside it stays |
| Hand-rolled REST write in `sundial-sf-update` (`getSalesforceToken`) | 2 | `db.update` / `db.create` |

### 2.2 Why parse SOQL instead of rewriting 158 queries

The kept queries use only: one `FROM`; field lists and parent paths (`Sundial_Service_Job__r.Sundial_Customer__r.Primary_Email__c` is the deepest); `=`, `!=`, `<`, `>`, `LIKE`, `IN`, `NOT IN`, `INCLUDES`, `= null`; `AND`, `OR`, `NOT`; `ORDER BY … NULLS LAST`; `LIMIT`, `OFFSET`; and one `COUNT(Id)`. There are no child sub-selects, no `GROUP BY` and no date keywords. A parser for that is a few hundred lines. It keeps the money code, which has the most tests, comparable line by line with Harmon's, so fixes can still travel between the repos.

Anything outside that slice must **throw**, never guess. New code should use a small structured API (`db.find`, `db.tx`) and add no new SOQL.

### 2.3 Differences `db.js` must hide

Each of these passes a quick test and then fails in production. Each needs its own test.

| Salesforce | Plain Postgres | Rule |
|---|---|---|
| `Status__c != 'Void'` **includes** blank status | Excludes it | `IS DISTINCT FROM`. Used by invoices, payments and the dispatch board |
| Text `=` and `LIKE` ignore case | Case matters | Ignore case for text; exact for ids, tokens and keys |
| Saves `''` as null | Keeps `''` | Convert on write |
| A checkbox is never null | It can be | `not null` with a default |
| Dates come back as `2026-12-14T17:00:00.000+0000` | Other format, microseconds | Format in `db.js`. The dispatch board compares `baseModstamp` as text, so a difference turns **every** drag into a 409 |
| Numbers come back as numbers | The `pg` driver returns `numeric` as **text**, so `total + tax` joins two strings | Set the type parser once, in `db.js` |
| Ascending sort puts blanks first | Blanks last | Always write it explicitly |
| Rejects text that is too long, or a value not on a restricted list | Accepts both | Check against `fields` before writing |
| Errors carry `sfStatus` and a JSON `sfBody` | Postgres error codes | Translate. The portal shows the message and several files test its text |

**Connection.** `db.js` uses the `pg` driver through Supabase's transaction pooler (port 6543), which Supabase recommends for serverless. It does not support prepared statements, so use none. One connection per Lambda container. The list and search code keeps `supabase-js`.

This also gives us **transactions**, which we never had with Salesforce. Issuing an invoice is several separate writes today, and quick-create deletes the estimate by hand when the job fails. Port first, then wrap the money paths (§6, Phase 2).

### 2.4 Edits outside the data calls

- **Id checks:** 20 patterns in 19 kept files → one `isId()` in `lib/ids.js`. This includes the photo-key patterns in the job and photo reports and the CSV check.
- **Secret names** are written into 14 kept files → `secretName("stripe")`, which adds the instance prefix.
- **The bucket `sfsolproj` and the region** are constants in `lib/file-access.js`, `lib/report-csv.js` and the budget handler → environment. Region also in `lib/secrets.js`.
- **The Supabase project id** is a constant in `lib/supabase-auth.js` → environment.
- **`ACCESS_MODEL_MODE` defaults to "off",** which disables row security on the generic routes when the variable is missing. The template removes the switch and always enforces.
- **"This field may not exist yet" guards** (dispatch board, portal experience, events, cost rate) → delete. The schema is ours now.

### 2.5 Files deleted outright

| Files | Why |
|---|---|
| `lib/salesforce.js`, `sf-describe.js`, `cache-row.js`, `formula-parents.js`, `soql-budget.js`; `lambdas/sundial-cache-sync` | Replaced by `db.js`. Keep the tax refresh from cache-sync for the Acumatica adapter |
| `sundial-sf-query/freshness.js`, `shadow.js` | No cache, no shadow mode. `lib/access-enforce.js` and `sundial-sf-update` import `resolveMode` from `shadow.js`: change those first |
| `lib/tenant-guard.js` | One tenant per instance. Its callers ask `integrations` instead |
| `lib/aurora.js`, `sqs.js`, `dealer-aliases.js`, the three Aurora Lambdas | Not in the template |
| `lambdas/sundial-welcome-call`, `lib/record-lock.js` | Not in the template |
| `lib/hcp-*.js` (8 files), `lambdas/sundial-hcp-media`, `scripts/hcp-*` | Not in the template |
| `lib/bill-to-backfill.js`, `line-tax-backfill.js`; the `backfill-*`, `probe-*`, `repair-*` and `fix-*` scripts | Harmon one-offs |
| `lib/field-manifest/*.json`, `lib/report-catalog/*.json`, `report-columns.js`, `report-catalog-build.js` and their generators | Become rows in `fields` and `field_access` |
| `salesforce/`, `scripts/wire-*.ps1`, `deploy.ps1` | Replaced by migrations and SAM |

`lib/dealer-terms.js` stays but shrinks: its pre-2026-09-04 branch reads Harmon's frozen picklists, and a new client has no such records.

---

## 3. Salesforce features to replace

### 3.1 Auto-numbers

See §1.3.

### 3.2 Formula fields

33 cached columns are formulas. Lists sort and filter on several of them and reports need real columns, so they stay stored columns. The describe gives every expression.

| Formula | Replacement |
|---|---|
| Line total, invoice balance, price-book price, `ns_adder_1..5_price`, `total_adder_price`, `credit_expiration_date`, `days_to_glass_on_roof` | **Generated columns.** They use only their own row |
| `dealer_display_name`, `sales_rep_name` | **Trigger.** Filled when the dealer or rep changes, and refreshed on their records when the name changes |
| The job's `estimate_status`, `estimate_total`, `estimate_approved_amount`, `estimate_deposit_amount` | **Trigger** on the estimate |
| `commission_redline_ppw` → `commission_total` → `commission_total_ppw` | **Trigger.** A generated column cannot read another table or another generated column, and this chain does both. Port only the current rule, the dealer's rate |
| Solar `welcome_call_status` | Dropped |
| Solar `active_days` (`TODAY() - kickoff`) | Computed on read. It was never cached because it changes daily |
| PO `total_credits_amount` (a roll-up) and `net_amount` | Trigger, if PO stays |

Two traps:

- **Percent fields.** Salesforce returns 8.6 for 8.6%, but its formulas treat the same field as 0.086. Copying `1 + markup_percent` literally turns an 8.6% markup into 860%. The SQL needs `/ 100`. This is D-063, which already cost Harmon a bulk data fix.
- **Constants.** `33 * 1.75` (labour rate × burden) is written into ten adder formulas. It is Harmon's number and becomes a tenant setting.

### 3.3 Validation

The describe shows required fields, restricted picklists and unique ids, and Appendix A lists them. `db.js` checks them before writing. Postgres enforces `not null`, unique and foreign keys behind it. The integration user **cannot see validation rules.** The schema doc mentions one (a service call has exactly one parent) that dispatch-board events no longer fit. Assume there are none until Tim checks (§7 Q14).

### 3.4 Flows and alerts

The integration user cannot read Flows either. This is every one the code and docs mention.

| Flow or alert | Template replacement |
|---|---|
| Copy the customer's name, address, phone and email onto a new project | The estimate Lambda and the portal's Create Project already do it. Move it into `db.create` so every project type gets it |
| Service time roll-ups on the job: `Total_Call_Count__c`, `Total_Time_Minutes__c`, `First_Scheduled_Start__c` | **Trigger** on `sundial_service_call`. No deployed Lambda writes these, and the invoice's service date falls back to the last one |
| A job's phone and email copied back to its estimate | In the job update path |
| Stage-based email alerts on Customer and Solar | A `notification_rules` table sent by `sundial-notify`. **What they say and to whom is unknown** (§7 Q14) |
| Follow-up reminders for Service customers | The existing 5-minute sweep in `sundial-notify` |
| The Acumatica project description | Adapter code; gone without Acumatica |
| "Project created" ticks on the customer, if a Flow sets them | Trigger |
| Budget recalculation when a field changes | Never deployed. The button stays |
| Welcome-call trigger and retry; the Constructive Ops mirror | Dropped |

**Rule of thumb:** arithmetic inside the database is a trigger, anything that sends or calls out is a Lambda, and anything on a clock is EventBridge. `pg_cron` would only delete old logs. I would leave it out: one scheduler is easier to watch.

### 3.5 Picklists, the describe and reports

- **`fields`,** one row per object and field: API name, column, type, length, label, help text, required, writable, `sensitive`, `reportable`, `long_text`, cost gate, searchable, default. Seeded from the describe and the field workbooks, then owned by the client's repo.
- **`picklist_values`:** value, label, order, active, default, parent value. Only one dependent picklist exists on these objects: Customer `Stage__c` depends on `Status__c`.
- `GET /sf/meta/{object}/picklists` keeps its response, so the portal does not change.
- **Reports:** `sundial_report_catalog` becomes a view over `fields`. A new field is then reportable at once, with no generator run and no redeploy.
- **Values the code depends on** (job, call, estimate and invoice statuses, line kinds, tax categories, approval methods, access levels, finished solar stages) are marked `system`. Their labels can be edited; the values cannot. Otherwise renaming "Ready to Bill" would silently break `lib/job-status.js`.

### 3.6 Field visibility

Two mechanisms go away: Salesforce field-level security (what the integration user can see at all) and the generated manifest (what a Sales Rep or Sales Dealer sees). Both become `field_access` (object, field, access level, read, edit), loaded with the same fail-closed checks as today.

**This is the biggest security change in the plan.** Several values are kept out of the cache today, so no list or report can return them: the estimate and report public tokens, each tech's pay rate, the Stripe customer id, and utility passwords. Once the cache *is* the table, any `select *` returns them. So:

- `sensitive` fields are stripped inside `db.js` and the list builder unless code asks for them by name;
- the report catalog refuses them;
- a test checks that no route returns one to a caller who should not have it.

### 3.7 What Salesforce gave us that nobody listed

| We lose | Replacement |
|---|---|
| **An admin screen.** Dealer rates, tenant settings, a user's email and the price-book import are Salesforce-only today | Settings pages for dealers and tenant settings (Phase 4). Supabase Studio for the rest, by Constructive Ops only |
| The recycle bin | `deleted_at` and a restore script |
| Field history | `record_history`, written by a trigger: who, when, old, new |
| Org backups | Supabase point-in-time recovery. It is a paid add-on, and **not optional** when this database is the only copy |
| The Salesforce Id as the S3 folder name | The record's uuid, same layout |

---

## 4. Lambda inventory

### 4.1 Verdicts and settings

Runtime Node 22 for all. The full route list is [Appendix C](#appendix-c-routes-by-function): 198 live, of which 187 carry over.

In "Needs", `db` means the database connection plus the Supabase URL and service key, and `email` means `EMAIL_FROM`, `EMAIL_REPLY_TO`, `EMAIL_CONFIG_SET` and `SES_REGION`. Secrets are per instance, e.g. `sundial/acme/stripe`. Memory and timeout are today's live values.

| Function | Verdict | MB / s | Needs | Schedule |
|---|---|---|---|---|
| `auth-proxy` | Keep | 256 / 30 | db, email, portal URL | — |
| `sf-query` | Keep; about half is deleted | 1024 / 30 | db | — |
| `sf-update` | Keep; rewritten on `db.js` | 256 / 30 | db, `push` secret | — |
| `user-admin` | Keep | 256 / 30 | db, email, portal URL | — |
| `list-files`, `list-related-files`, `upload-file`, `delete-file` | Keep; **merge into one `files`** and add the missing download | 256 / 30 | db, bucket | — |
| `dealer` | Keep (dealer module) | 1024 / 30 | db | — |
| `comment-notify` | Keep | 256 / 30 | db, email, portal URL, `push`, `comment-notify` secrets | Called by Postgres |
| `notify` | Keep | 256 / 30 | db, `push`, `stage-notify` secrets | Every 5 min |
| `reports` | Keep | 1024 / 300 | db, email, portal URL, bucket, optional `anthropic`; may invoke itself | Every 15 min |
| `service-estimate` | Keep (service module) | 1769 / 300 | db, email, portal URL, bucket, `push`, `google-maps`; may invoke itself; adapter secrets if on | — |
| `service-public` | Keep (service module) | 256 / 30 | db, portal URL, bucket, `push`; `stripe` if on | — |
| `service-board` | Keep (service module) | 1536 / 30 | db, email, bucket, `push`, `google-maps`; `twilio` if on | — |
| `budget` | Keep (option of the solar module); constants → settings | 256 / 30 | db, bucket, workbook template | — |
| `sms` | **Adapter: Twilio** | 256 / 30 | db, `push`, `twilio`, `SMS_WEBHOOK_BASE` | — |
| Stripe routes; Service Club and SolarFax routes | **Adapters** inside `service-estimate` | — | `stripe`; `service-club` | — |
| `lead-intake` | **Adapter,** generalised: source and field map become config, and the 6 AM vendor report is dropped | 256 / 30 | db, email, `lead-webhooks` | — |
| `acumatica-push` | **Adapter** (§7 Q9) | 256 / 120 | db, `acumatica` | Daily tax refresh |
| `acumatica-budget-push`, `acumatica-commission-po` | Drop: built on Harmon's accounts and templates | | | |
| `aurora-push`, `aurora-webhook`, `aurora-inbound`, `welcome-call`, `hcp-media`, `cache-sync` | Drop | | | |
| `roofing` | Not a Lambda. The folder holds a July draft and a template | | | |
| `acumatica-webhook`, `download-file`, `dropbox-sync`, `cache-invalidator` | **Empty shells in AWS** with no code in this repo. Only the download is worth building | | | |

### 4.2 SAM, and the move to an HTTP API

| Point | What to do |
|---|---|
| **Event format** | Set `PayloadFormatVersion: "1.0"` on every route. Format 2.0 has no `multiValueQueryStringParameters` and joins repeated keys with commas. The Sales and Solar filters repeat keys, and their values can contain commas, so 2.0 breaks them without an error |
| **CORS** | Configure it on the API. API Gateway then answers preflight itself and **ignores** what the Lambda returns, so the six copies of the allowlist go away. The portal origin is a parameter |
| **Time limit** | 30 s, and it cannot be raised. Longer work keeps using self-invoke |
| **Route limit** | 300 by default; we need 187 |
| **Webhook signatures** | Twilio's signature covers the URL, and the code rebuilds it from the REST API's stage prefix. Use a custom domain with the `$default` stage and set `SMS_WEBHOOK_BASE` |
| **Body encoding** | Test whether form posts arrive base64-encoded on the deployed API. The Twilio and Stripe readers already handle both |

One `template.yaml` with parameters `Instance`, `PortalOrigin`, `ApiDomain`, `SupabaseUrl` and one on/off flag per adapter. An adapter that is off creates no function, route or permission. GitHub Actions signs in to AWS through OIDC, so no AWS keys are stored. A pull request runs the tests; a merge to `main` migrates and deploys staging; a tag deploys production after approval.

**Permissions.** Today one role serves every function and carries `AmazonS3FullAccess`, `SecretsManagerReadWrite` and `AmazonSESFullAccess`, so any function can read every secret in the account. The template gives each function its own role, limited to its instance's bucket and named secrets.

### 4.3 Files become private

Harmon's bucket policy is public, and its four public-access blocks are off. `list-files` returns plain S3 links, so anyone holding a link can open the file without signing in, with no expiry. A new client should not start there. The template uses a private bucket and presigned links. That touches the 15 backend files that handle `publicUrl`; in the portal it is mainly the image cache, because a presigned link changes each time. Logos and emailed documents use the token pages or a small public assets folder.

---

## 5. Portal: divergence becomes configuration

The portal is about 64,000 lines in 282 files and talks to the backend almost only through the API, so **no screen needs redesigning.** Start from `harmon-crm` and take the configuration patterns from `conops-demo`, which has already solved most of this section once.

### 5.1 Where configuration lives

- **`client.config.ts`** (in the repo, build time): what is needed before login or baked into files. Instance name, client names, colours, PWA names, API and Supabase addresses.
- **`GET /config`** (from the database, after login): modules, layouts, labels, picklists, intake questions, hours, timezone.
- **`src/assets/brand/`:** logo, wide logo and mark, light and dark.

### 5.2 Every CLIENT_DIVERGENCE row

"Demo ✓" means `conops-demo` already has the pattern to copy.

| harmon-crm row | Replaced by |
|---|---|
| **§1** Logo files and their 14 import sites; the dealer shell's logo | `assets/brand/*` through `Brand.tsx`. Demo ✓ |
| §1 Theme tokens in `index.css` | `branding.colors` → CSS variables at build |
| §1 Page title, favicon, tech and dealer icons, both manifests | Generated from `clientName`, `dealer.appName` and `brand-mark.png`. Demo ✓ for the dealer set |
| §1 `sw.js` `VERSION` | A build stamp: `{instance}-{commit}` |
| §1 Login placeholder and footer | `emailDomain`, `clientName`, `productName`. Demo ✓ |
| §1 Vite leftovers (`hero.png`, `react.svg`, `vite.svg`) | Deleted |
| **§2** `tenantId`, `clientName`, `clientShortName`, `branding.primaryColor`, `dealer.*` | The same keys. Demo ✓ |
| §2 Unread `modules.*`, `features.*`, `integrations.*` | The `modules` and `integrations` tables, read by nav, routes and server alike |
| §2 Unread `stages.*`, `defaultReports.*` | `picklist_values`; seeded `sundial_reports` rows |
| §2 `serviceClub.*` (phone, site, area, terms) | `modules.service_club.settings` |
| **§3** Customer, Solar, Roofing and Dealer generated configs (9,000 lines) and their workbooks | `layouts` (sections, order, visible-when) + `fields` (labels, help). One starter layout, cleaned with the demo's `scrub-configs.mjs` |
| §3 `customer-to-solar-map.ts` | A copy map in the Solar layout. The legacy sales-company converter is deleted |
| §3 `customer-solar-mirror.ts`, `customer-status-columns.ts` | `layouts` rows |
| §3 "Harmon Job #" labels and the Harmon-named fields | Renamed (§7 Q4) |
| §3 Gap-analysis workbooks, `budget-v*` scripts | Not copied |
| Demo's hidden sections and fields (`client-visibility.ts`) | `fields.active` and `layouts` |
| **§4** `SERVICE_STAGES`, request types, resolutions, `PRIORITIES`, `SERVICE_TYPES` (two copies), `BILL_TO_TYPES`, price-book types, `SUB_TYPES`, departments | `picklist_values`, with statuses marked `system` |
| §4 `TAX_CATEGORY_OPTIONS` | The tax category table |
| §4 `INTAKE_FIELDS`, and the backend's own copy | One `layouts` row, `customer.intake`, read by both sides |
| §4 Default state `AZ`, map centre, board hours 6a–7p | `tenant.default_state`, `shop_lat` / `shop_lng`, `board_start` / `board_end` |
| §4 `REPORT_TIME_ZONE` | `tenant.timezone`. **This is a code change, not a setting:** the report engine uses a fixed `-07:00`, which is right only where clocks never change. 17 backend files and the report SQL assume Arizona |
| §4 Payer examples, "Migrated from HCP", "SolarFax", "Harmon Solar or the dealer" | Neutral copy, or the integration's label. Demo ✓ for most |
| §4 Behaviour defaults (no email until ticked, one clock at a time, …) | Platform behaviour; keep |
| **§5** Nav, routes, Service tabs, related-record chips | Filtered by `modules` |
| **§6** Acumatica and Aurora buttons, "Not in Acumatica" | Aurora and budget push are removed (demo ✓). The rest shows only if `integrations.acumatica` |
| §6 Service Club | `modules.service_club` |
| **§7** Phones, domains, addresses | `brand` |
| **§8** Harmon's documents, logs and migration files | Not copied |

The demo's report-catalog scrub and tenant lock are not needed: each instance has its own catalog and its own logins.

Backend settings that are one value per Lambda today move to `sundial_tenant`: timezone, shop location, geofence, reminder hour, day-of hour, company name, portal URL, reply-to address, labour and adder burden, and the budget constants.

### 5.3 Portal files that assume Salesforce

| Assumption | Files | Reads instead |
|---|---|---|
| `row.sf_id` (31 files) and `*_sf_id` lookups (11 files) | Every list page and board, `GlobalSearch`, `RelatedRecordsBar`, `related-records.ts`, `dealerApi.ts`, `service-customers.ts`, `service-api.ts`, `usePagedList.ts`, `notify-api.ts` | **No change.** The API keeps sending `sf_id`, filled from `id`. No portal file checks an id's shape |
| `last_synced_at` | `components/sales/types.ts`, `lib/api.ts`, `DashboardPage.tsx` (Recent Projects) | `updated_at` |
| `is_stale`, `cache_version`, `client_sf_id` | None outside tests | — |
| `source: 'cache'` in list responses | `lib/api.ts` | Keep sending it; remove from the type later |
| The full read, `GET /sf/{object}/{id}?full=true` | `lib/api.ts`, the three detail pages, `ServiceCustomerDetailPage`, `useRecordAccess`, `create-solar-from-customer`, `related-records` | Same route and `__c` keys, from `db.js` |
| Picklists from the describe | `lib/api.ts`, `picklist-labels.ts` and 10 others | Same route, from `picklist_values` |
| "Salesforce" in text people see | `NewCustomerModal`, `ProjectSetupAction`, `record-editing`, `create-solar-from-customer`, `SolarProjectDetailPage`, `RoofingProjectDetailPage`, `ServiceClubPage`, `UserFormModal`, and help text in the generated configs | "Sundial couldn't save…". There is **no** "Loading from Salesforce" string in the code |
| "A Flow changed it" checks after creating a project | `create-solar-from-customer.ts`, `ProjectSetupAction.tsx` | Delete |
| `publicUrl` | 14 files, led by `FilesPanel`, `QueuedImg`, `JobPhotosCard`, `techApi.ts` and the photo report | Presigned links (§4.3) |
| Direct Supabase use: comments, mentions, notifications, Realtime | `comments-data.ts`, `MentionsFeed`, `useMentionComposer`, `CommunicationsPanel`, `NotificationsContext`, `notify-api.ts`, `DispatchBoardPage` | Unchanged. Make the Realtime channels private |

---

## 6. Phases

Days are working days for Tim with Claude Code, including review and tests. They are judgement: the counts in this document are measured, the pace is not.

### Phase 1 — Foundation: schema, config tables, `db.js` (11.5 days)

| Work | Days |
|---|---:|
| New repo: `backend/`, `portal/`, `supabase/migrations/`, `infra/`. Copy the kept code, delete §2.5, existing tests green on their current fakes | 1.5 |
| Migrations generated from Appendix A; keys, indexes and sequences checked by hand | 2.5 |
| Generated columns and triggers (§3.2), `record_history` | 1.5 |
| Functions and policies (§1.4, §1.5) | 1.5 |
| `fields`, `picklist_values`, `layouts`, `field_access` and their seed | 1.5 |
| `db.js`: parser, writer, describe, error translation, transactions | 3 |

**Done when** every migration runs on an empty PGlite and an empty Supabase project, and every distinct kept query compiles and runs. **Also deploy one real route** (`GET /auth/me`) through a minimal SAM stack in this phase. It proves the pooler and the HTTP API before 17 days of work rest on them.

### Phase 2 — Backend on `db.js` (17 days)

| Work | Days |
|---|---:|
| Identity, auth, user admin; access always enforced | 2 |
| Generic read and write Lambdas | 3.5 |
| Estimate, invoice, public pages | 2.5 |
| Board, tech app, payroll, notify, comments, dealer | 2.5 |
| Reports on `fields`, with a real timezone | 2 |
| Private files | 1.5 |
| Settings and budget constants out of code | 1.5 |
| Transactions on the money paths | 1.5 |

**Done when** the ported suites pass against the real `db.js` on PGlite, not only against fakes.

### Phase 3 — Infrastructure (8 days)

| Work | Days |
|---|---:|
| `template.yaml`: functions, 187 routes, schedules, adapter flags | 2.5 |
| One role per function | 1 |
| HTTP API differences, custom domain | 1 |
| GitHub Actions: test, migrate, deploy, approve | 1.5 |
| `bootstrap` script: secrets, seed, first admin, the database's webhook addresses | 1.5 |
| Alarms, log retention, backup check | 0.5 |

**Done when** an empty AWS stack and an empty Supabase project become a working backend from one documented list of commands.

### Phase 4 — Portal (12 days)

| Work | Days |
|---|---:|
| Copy, `Brand.tsx`, `client.config.ts`, PWA generation | 2 |
| `GET /config`; detail pages render from `layouts` | 4 |
| Modules and integrations drive nav, routes and tabs | 1 |
| Salesforce wording, Flow checks, `updated_at`, presigned links | 2 |
| Settings pages for tenant and dealers | 1.5 |
| Tests, and a walk through the feature inventory | 1.5 |

**Done when** every row of `portal-feature-inventory.md` works or is listed as left out, and a search for `harmon`, `salesforce` and `phoenix` finds nothing a user can see.

### Phase 5 — Adapters and proof (10.5 days)

| Work | Days |
|---|---:|
| Stripe, Twilio, SES and SolarFax in test mode | 2 |
| Generic lead intake | 1.5 |
| Acumatica push (or defer, §7 Q9) | 2.5 |
| Demo seed ported to the new database | 1.5 |
| **Create a second client from scratch, following only the README,** and fix what is missing | 2 |
| Docs | 1 |

**Total: 59 days.** The second client is the only real proof of "deployable by copying the repo". Do not skip it.

### Test strategy

1. **SQL on PGlite.** Already the pattern: 12 SQL test files load the real file into a real Postgres. Keep the ones that still apply and add one that applies *every* migration to an empty database, then checks RLS, grants and sensitive fields. PGlite has `pg_trgm` but not `pg_net`, which today's tests stub. Supabase's `auth` schema needs a small stub too.
2. **`db.js` contract tests.** Each row of §2.3, every distinct kept query, and refusal of anything outside the supported slice.
3. **Lambda tests, two ways.** By my count there are about 2,200 backend tests, and about 1,350 cover code we keep. Most handlers take `sfQuery` and friends as injected dependencies, so today's fakes keep working: that is the quick check in Phase 1. Then replace the fake with the real `db.js` on PGlite. A JavaScript fake hides the blank-value and letter-case traps; the real database does not.
4. **Same answers as Harmon.** Run totals, tax, budget and commission on the same invented inputs in both repos. Results must match to the cent.
5. **Portal suite.** 135 test files, reused. Fixtures change for `updated_at`, presigned links and layouts.
6. **Smoke test after each staging deploy.** Sign in at each access level, list, save, upload, send an estimate, and receive one signed webhook per adapter. This covers what no local test can: the pooler, the HTTP API's event shape, encoded bodies.

### Main risks

| Risk | What contains it |
|---|---|
| A quiet difference between SOQL and SQL changes a money result | The §2.3 tests and the same-answers comparison |
| A sensitive field leaks through a wide select | `sensitive` enforced in `db.js`, plus the route test |
| The two codebases drift, and a Harmon fix never reaches the template | Call shapes stay the same on purpose; agree the porting rule early (§7 Q12) |
| The database is the only copy | Point-in-time recovery before the first real record |
| `layouts` grows into a form-builder project | It renders today's pages and nothing more |

---

## 7. Open questions for Tim

**Q1–Q8 are needed before Phase 1 starts.** The rest can wait for their phase.

1. **One AWS account for all clients, or one each?** *Recommend one account with a stack per client,* every name, secret and role prefixed by instance. It is simpler for one person to run. Give a client its own account only if its contract asks.
2. **Database access: direct SQL, or only the Supabase API?** *Recommend direct SQL through the pooler for `db.js`, and the Supabase client for lists.* Only direct SQL gives us transactions.
3. **Keep lookup names ending in `_sf_id`, and the `sundial_` table prefix?** *Recommend yes.* It follows your "same column names" rule, and the portal, the filters and saved reports all use them. It is cosmetic and can change later in one pass.
4. **Rename the Harmon-named fields?** (`Harmon_Job_Number__c`, `Harmon_Documents_Signed_Date__c`, `Existing_Harmon_System__c`, `APS_Reservation_Number__c`.) *Recommend yes, now.* On an empty database it is a small edit; with live clients it is a migration.
5. **How does a client get its own extra field?** *Recommend a real column: a migration plus a `fields` row, done by Constructive Ops.* Lists, reports and layouts then work with no extra code. A general-purpose "custom fields" bucket would need special handling everywhere.
6. **Do customer files become private, with expiring links?** *Recommend yes, from the first instance.* Harmon's bucket is public today, which deserves its own decision.
7. **Keep storing customers' utility passwords?** Harmon stores them as plain text and the portal shows them. *Recommend leaving the field out.* If a client insists, encrypt it and log each reveal.
8. **Are purchase orders and Commercial in the template?** Purchase orders have no rows live, and Commercial is a placeholder page. *Recommend leaving both out* until a client needs them.
9. **Which Acumatica pieces?** *Recommend only the customer and project push, built when a client with Acumatica signs.* Budget push and commission POs are built around Harmon's templates and task codes. Deferring saves 2.5 days. Sales tax still needs its zones and rates loaded by a seed.
10. **Is the solar budget calculator part of the product?** Its structure is general, but its constants and Excel template are Harmon's. *Recommend yes, as an option of the Solar module, off by default,* with the constants in settings.
11. **Which modules does the first client need?** *Recommend building Sales and Service first if it does not need Solar and Roofing.* Those two have the most Harmon-specific fields, so leaving them for later shortens the path to a first go-live.
12. **After the split, how do fixes travel?** *Recommend marking every sundial-core and harmon-crm change "template: yes / no" in PROGRESS.md and porting the "yes" list weekly.* Review after six months whether Harmon should move onto the template.
13. **Who pays for Supabase and backups per client?** Each instance needs a paid plan plus point-in-time recovery. *Recommend building it into the subscription price before quoting the first client.* I did not price it.
14. **Can you export the org's Flows, email alerts and validation rules?** I cannot see them, and §3.4 is only what the docs mention. *Recommend a short session in Setup before Phase 2:* active Flows on the Sundial objects, email alerts, validation rules, and the number formats for Solar, Roofing and PO.
15. **Does the report assistant ship by default?** It uses one shared Constructive Ops AI key today. *Recommend an option, off by default, with a key per instance,* so cost and limits are visible per client.

---

## Appendix A: columns by table

Generated 2026-12-14 from the live describe and the report catalog, with the live Supabase catalog as the check. The seven standard columns of §1.2 are on every table and are not repeated. Names are today's column names; `_sf_id` lookups become uuid foreign keys. Which fields are Harmon history and which are platform was decided by name pattern, so review the ⚑ lists when writing the migrations.

### `sundial_user` — from `sundial_user_cache` + describe `Sundial_User__c` (32 fields)

- **uuid, foreign key** (1): `dealer_sf_id → dealer`
- **text** (6): `name`, `first_name`, `last_name`, `email`, `phone`, `supabase_user_id`
- **text, value in `picklist_values`** (3): `default_department`, `access_level`, `portal_experience`
- **numeric** (2): `hourly_bill_rate`, `dispatch_order`
- **boolean not null, default from the describe** (3): `active`, `super_admin`, `dispatch_board`
- **Add: in Salesforce, not in the cache** (1): `hourly_cost_rate numeric`
- **Not null** (required in Salesforce): `last_name`, `email`
- **Unique**: `supabase_user_id`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `ownerid_sf_id`, `isdeleted`, `createddate`, `createdbyid_sf_id`, `lastmodifieddate`, `lastmodifiedbyid_sf_id`, `systemmodstamp`, `lastactivitydate`, `lastvieweddate`, `lastreferenceddate`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (4): `hierarchy_level`, `roles`, `parent_user_sf_id`, `migration_notes`

### `sundial_dealer` — from `sundial_dealer_cache` + describe `Sundial_Dealer__c` (18 fields)

- **text** (1): `name`
- **numeric** (2): `redline_lightreach_ppw`, `redline_ppw`
- **boolean not null, default from the describe** (2): `active`, `is_internal`
- ⚑ **Adapter-only columns** (2): `acumatica_vendor_id`, `acumatica_vendor_name`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `ownerid_sf_id`, `isdeleted`, `createddate`, `createdbyid_sf_id`, `lastmodifieddate`, `lastmodifiedbyid_sf_id`, `systemmodstamp`, `lastvieweddate`, `lastreferenceddate`, `created_date`, `sf_id`

### `sundial_customer` — from `sundial_customer_cache` + describe `Sundial_Customer__c` (425 fields)

- **uuid, foreign key** (8): `sales_rep_sf_id → user`, `appointment_assigned_to_sf_id → uuid, was a Salesforce User: repoint to user`, `sat_by_sf_id → uuid, was a Salesforce User: repoint to user`, `linked_solar_project_sf_id → solar`, `setter_sf_id → user`, `dealer_sf_id → dealer`, `active_membership_sf_id → membership`, `assigned_to_sf_id → user`
- **text** (50): `company_name`, `warranty_notes`, `name`, `first_name`, `last_name`, `primary_phone`, `secondary_phone`, `primary_email`, `co_owner_name`, `co_owner_phone`, `co_owner_email`, `alternate_contact_name`, `alternate_contact_phone`, `alternate_contact_email`, `street`, `city`, `postal_code`, `county`, `ahj`, `parcel_number`, `year_built`, `fence_gate_code`, `mailing_street`, `mailing_city`, `mailing_postal_code`, `lead_sub_source`, `referred_by`, `referral_phone`, `referral_email`, `setter_name`, `lead_id`, `outreach_notes`, `utility_rate_plan`, `utility_username`, `utility_account_number`, `utility_meter`, `aps_reservation_number`, `for_profit_ppw`, `offset_requested`, `design_notes`, `appointment_notes`, `sales_rep_notes`, `contract_notes`, `notes`, `ns_adder_1_description`, `ns_adder_2_description`, `ns_adder_3_description`, `ns_adder_4_description`, `ns_adder_5_description`, `description`
- **text, value in `picklist_values`** (54): `preferred_contact_method`, `best_time_to_contact`, `preferred_language`, `state`, `country`, `property_type`, `roof_type`, `roof_condition`, `stories`, `audit_type`, `equipment_behind_fence`, `mailing_state`, `status`, `stage`, `lead_source`, `disqualification_reason`, `utility_company`, `project_type`, `design_turnaround`, `proposed_panel_type`, `inverter_type`, `battery_type`, `financing_type`, `financing_partner`, `term (multi)`, `appointment_type`, `appointment_status`, `appointment_outcome`, `requested_project_types (multi)`, `tesla_expansion_pack`, `ev_charger_interest`, `ev_charger_type`, `roof_scope`, `conduit_run_in_attic`, `bird_blocking`, `demand_manager_required`, `active_system_monitoring`, `panel_cleaning`, `ballasted_system`, `domestic_content_eligible`, `roof_warranty_sold`, `mounting`, `derate`, `ses_upgrade_included_in_contract`, `type_of_ses_upgrade`, `solar_tax_pros`, `proposal_status`, `credit_qualified`, `estimated_credit_tier`, `cancellation_reason`, `customer_type (multi)`, `service_request_type`, `service_resolution`, `service_stage`
- **numeric** (126): `square_footage`, `roof_age_years`, `referral_fee`, `call_attempts`, `average_electric_bill`, `annual_usage_kwh`, `kw_demand`, `jan_usage_kw`, `feb_usage_kw`, `mar_usage_kw`, `apr_usage_kw`, `may_usage_kw`, `jun_usage_kw`, `jul_usage_kw`, `aug_usage_kw`, `sep_usage_kw`, `oct_usage_kw`, `nov_usage_kw`, `dec_usage_kw`, `existing_panel_count`, `battery_quantity`, `proposed_panel_count`, `reschedule_count`, `proposed_system_size_kw`, `inverter_quantity`, `gateway_qty`, `panel_cleaning_credit_amount`, `first_year_kw_production`, `derate_to`, `proposals_sent_count`, `proposal_amount`, `proposed_price_per_watt`, `contract_price_per_watt`, `contract_amount`, `final_system_size_kw`, `final_panel_count`, `down_payment_amount`, `due_at_audit_amount`, `due_at_permitting_amount`, `due_at_green_tag_amount`, `loan_term_years`, `monthly_payment`, `energy_rate`, `dealer_fee`, `prepaid_lease_amount`, `system_size_watts`, `module_stc_wattage`, `module_cost_per_watt`, `combiner_unit_cost`, `combiner_qty`, `battery_unit_cost`, `battery_qty`, `gateway_unit_cost`, `tesla_expansion_pack_qty`, `microinverter_unit_cost`, `microinverter_qty`, `bos_solar_cost_per_watt`, `bos_electrical_cost_per_watt`, `roof_material_cost_per_pen`, `penetrations_per_module`, `blended_labor_rate`, `audit_hours`, `qa_commissioning_hours`, `roofing_cost_per_penetration`, `roofing_pens_per_module`, `install_hours_per_module`, `battery_labor_rate`, `battery_install_hours`, `material_other_cost`, `constructive_ops_fee`, `permit_pass_through_cost`, `battery_unit_price`, `tesla_expansion_pack_unit_price`, `adder_sub_panel_price`, `adder_sub_panel_qty`, `adder_flat_roof_price`, `adder_flat_roof_qty`, `adder_bird_blocking_price`, `adder_bird_blocking_qty`, `adder_derate_price`, `adder_derate_qty`, `adder_structural_price`, `adder_structural_qty`, `adder_small_system_10_12_price`, `adder_small_system_10_12_qty`, `adder_small_system_13_15_price`, `adder_small_system_13_15_qty`, `adder_heat_detector_price`, `adder_heat_detector_qty`, `adder_conduit_attic_price`, `adder_conduit_attic_qty`, `adder_roof_tile_price`, `adder_roof_tile_qty`, `adder_software_fee_price`, `adder_software_fee_qty`, `adder_upgrade_225_price`, `adder_upgrade_225_qty`, `adder_upgrade_400_price`, `adder_upgrade_400_qty`, `adder_upgrade_225_ug_price`, `adder_upgrade_225_ug_qty`, `adder_gateway3_price`, `adder_gateway3_qty`, `adder_site_audit_price`, `adder_site_audit_qty`, `adder_travel_price`, `adder_travel_qty`, `adder_active_monitoring_price`, `adder_active_monitoring_qty`, `adder_lr_battery_warranty_price`, `adder_lr_battery_warranty_qty`, `adder_referral_fee_price`, `adder_referral_fee_qty`, `ns_adder_1_material_cost`, `ns_adder_1_labor_hours`, `ns_adder_2_material_cost`, `ns_adder_2_labor_hours`, `ns_adder_3_material_cost`, `ns_adder_3_labor_hours`, `ns_adder_4_material_cost`, `ns_adder_4_labor_hours`, `ns_adder_5_material_cost`, `ns_adder_5_labor_hours`, `sales_mgr_commission_ppw`, `overhead_commission_ppw`, `geo_commission_amount`
- **numeric, percent in display units (§3.2)** (11): `apr`, `proposed_offset`, `escalator`, `dealer_fee_percent`, `labor_burden_rate`, `ns_adder_1_markup_percent`, `ns_adder_2_markup_percent`, `ns_adder_3_markup_percent`, `ns_adder_4_markup_percent`, `ns_adder_5_markup_percent`, `commission_burden_rate`
- **boolean not null, default from the describe** (23): `is_company`, `is_homeowner`, `qualified`, `do_not_contact`, `active`, `shading_concerns`, `home_in_trust`, `mailing_address_differs`, `in_nurture_campaign`, `do_not_call`, `mpu_likely_needed`, `existing_solar_system`, `confirmation_sent`, `appointment_ran`, `follow_up_needed`, `battery_interest`, `re_roof_needed`, `passed_to_operations`, `solar_project_created`, `roofing_project_created`, `commercial_project_created`, `service_project_created`, `archived`
- **date** (19): `qualified_date`, `lead_date`, `first_contact_date`, `assigned_date`, `last_call_attempt_date`, `last_contact_date`, `next_follow_up_date`, `appointment_set_date`, `appt_follow_up_date`, `proposal_sent_date`, `sold_date`, `contract_signed_date`, `harmon_documents_signed_date`, `credit_check_date`, `credit_approved_date`, `down_payment_received_date`, `cancellation_date`, `passed_to_operations_date`, `service_resolved_date`
- **timestamptz** (2): `appointment_datetime`, `original_appointment_datetime`
- **Was a formula, now computed in Postgres** (12, §3.2): `dealer_display_name`, `credit_expiration_date`, `ns_adder_1_price`, `ns_adder_2_price`, `ns_adder_3_price`, `ns_adder_4_price`, `ns_adder_5_price`, `commission_redline_ppw`, `total_adder_price`, `commission_total`, `commission_total_ppw`, `sales_rep_name`
- **Add: in Salesforce, not in the cache** (8): `stripe_customer_id text`, `contact_disposition text`, `system_ownership text`, `existing_harmon_system text`, `inverter_manufacturer text`, `type_of_service text`, `next_step text`, `service_club_interest text`
- **Not null** (required in Salesforce): `status`
- ⚑ **Harmon-named, rename** (§7 Q4): `aps_reservation_number`, `harmon_documents_signed_date`
- ⚑ **Adapter-only columns** (3): `acumatica_customer_id`, `acumatica_project_id`, `synced_to_acumatica`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `ownerid_sf_id`, `createdbyid_sf_id`, `createddate`, `lastmodifiedbyid_sf_id`, `lastmodifieddate`, `systemmodstamp`, `isdeleted`, `lastactivitydate`, `lastvieweddate`, `lastreferenceddate`, `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (11): `sales_company`, `dealer_name`, `sent_to_aurora`, `welcome_call_status`, `welcome_call_attempts`, `welcome_call_log`, `aurora_project_id`, `sunbase_legacy_id`, `external_crm_id`, `last_sync_date`, `hcp_id`
- ⚑ **Do not create**: 59 budget-output fields on the Customer. The budget Lambda writes these names on Solar only; the cache never carried them here.
- ⚑ **In Salesforce, not cached, do not create** (27): `Contract_Type__c`, `Sunbase_Sales_Rep__c`, `Outside_Salesperson__c`, `Utility_Password__c`, `Acumatica_Customer_GUID__c`, `Third_Party_Sales_Rep__c`, `Project_Manager_Name__c`, `Solar_Installer__c`, `Sales_Type__c`, `Leasing_Partner__c`, `Territory__c`, `Sales_Type_Partner__c`, `Sunbase_Created_Date__c`, `Sunbase_Last_Updated__c`, `Budget_Finalized__c`, `Sales_Rep_Commission_PPW__c`, `Design_Request_Email_Sent__c`, `Aurora_Agreement_Status__c`, `Aurora_Agreement_Status_At__c`, `Aurora_Proposal_Link__c`, `Aurora_Signed_Email_Sent__c`, `Aurora_Dealer_Name__c`, `Aurora_Import_Notes__c`, `NSA__c`, `Aurora_Project_Link__c`, `Internal_Rep_Commission_PPW__c`, `Acumatica_Project_Description__c`

### `sundial_solar` — from `sundial_solar_cache` + describe `Sundial_Solar__c` (490 fields)

- **uuid, foreign key** (3): `sales_rep_sf_id → user`, `sundial_customer_sf_id → customer`, `dealer_sf_id → dealer`
- **text** (87): `harmon_job_number`, `first_name`, `last_name`, `spouse_partner_co_signer_name`, `email`, `spouse_email`, `phone`, `cell_phone`, `alternate_phone`, `alternate_contact_email`, `address`, `city`, `county`, `zip_code`, `authority_having_jurisdiction`, `parcel_number`, `square_footage`, `home_construction_year`, `gate_code`, `fence_gate_code`, `referred_by`, `referral_email`, `reason_for_hold`, `cancel_notes`, `description`, `notes`, `internal_notes`, `miscellaneous_notes`, `stage_notes`, `customer_name_at_creation`, `address_at_creation`, `primary_email_at_creation`, `primary_phone_at_creation`, `annual_percentage_rate`, `lease_id_number`, `contract_inverter_model`, `contract_offset`, `contract_state_incentives`, `contract_term_years_annual_percentage`, `contract_utility_account_holder_name`, `preliminary_audit_findings`, `compilation_findings`, `audit_stage_notes`, `reason_for_re_audit`, `re_roof_needs`, `roof_recommendations`, `roofing_notes`, `roofing_job_number`, `azimuth`, `pitch`, `first_year_production`, `first_year_production_add_kilowatt`, `folder_budget_review`, `adder_multi_select_picklist`, `permit_number`, `permit_number_2`, `permitting_notes`, `utility_account_number`, `utility_username`, `meter_number`, `utility_service_request_number`, `utility_application_reference`, `utility_input_findings`, `utility_interconnection_agreement_notes`, `homeowners_association_name`, `homeowners_association_contact`, `homeowners_association_phone`, `homeowners_association_email`, `inverter_brand`, `domestic_content`, `purchase_order_number`, `extended_install_reason`, `post_stanchion_notes`, `go_back_description`, `web_inspection_key_code`, `web_inspection_key_code_2`, `inspection_details`, `dealer_fee_percentage`, `billing_notes`, `ns_adder_1_description`, `ns_adder_2_description`, `ns_adder_3_description`, `ns_adder_4_description`, `ns_adder_5_description`, `budget_calc_error`, `latest_budget_file_path`, `project_name`
- **text, value in `picklist_values`** (30): `job_type`, `stage`, `project_manager (multi)`, `best_method_to_contact`, `state`, `sales_type`, `sales_type_partner`, `contract_type`, `leasing_partner`, `audit_type`, `re_audit_required`, `roof_review_complete`, `roof_type`, `roof_warranty_sold`, `mounting`, `permit_type`, `permit_type_2`, `utility_company`, `homeowners_association_required`, `battery_type`, `electric_vehicle_charger_type`, `panel_type`, `inverter_type`, `inverter_2`, `inverter_3`, `assigned_crew`, `solar_installer`, `service_entrance_section_upgrade`, `commission_deal_type`, `budget_calc_status`
- **numeric** (180): `system_size`, `contract_amount`, `price_per_watt`, `monthly_payment`, `loan_expiration_countdown`, `average_electric_bill`, `annual_usage`, `full_re_roof_quoted_amount`, `partial_re_roof_quoted_amount`, `number_of_arrays`, `solar_offset`, `derate_to`, `permit_fee`, `permit_fee_2`, `battery_quantity`, `tesla_expansion_pack_quantity`, `panel_quantity`, `inverter_quantity`, `number_of_inverters`, `inverter_3_quantity`, `days_for_install`, `down_payment_10_amount_due`, `second_payment_amount_due`, `final_payment_amount_due`, `referral_fee`, `dealer_fee`, `module_stc_wattage`, `module_cost_per_watt`, `combiner_unit_cost`, `combiner_qty`, `battery_unit_cost`, `battery_qty`, `gateway_unit_cost`, `gateway_qty`, `microinverter_unit_cost`, `microinverter_qty`, `bos_solar_cost_per_watt`, `bos_electrical_cost_per_watt`, `roof_material_cost_per_pen`, `penetrations_per_module`, `blended_labor_rate`, `audit_hours`, `qa_commissioning_hours`, `roofing_cost_per_penetration`, `roofing_pens_per_module`, `install_hours_per_module`, `battery_labor_rate`, `battery_install_hours`, `material_other_cost`, `constructive_ops_fee`, `permit_pass_through_cost`, `battery_unit_price`, `tesla_expansion_pack_unit_price`, `adder_sub_panel_price`, `adder_sub_panel_qty`, `adder_flat_roof_price`, `adder_flat_roof_qty`, `adder_bird_blocking_price`, `adder_bird_blocking_qty`, `adder_derate_price`, `adder_derate_qty`, `adder_structural_price`, `adder_structural_qty`, `adder_small_system_10_12_price`, `adder_small_system_10_12_qty`, `adder_small_system_13_15_price`, `adder_small_system_13_15_qty`, `adder_heat_detector_price`, `adder_heat_detector_qty`, `adder_conduit_attic_price`, `adder_conduit_attic_qty`, `adder_roof_tile_price`, `adder_roof_tile_qty`, `adder_software_fee_price`, `adder_software_fee_qty`, `adder_upgrade_225_price`, `adder_upgrade_225_qty`, `adder_upgrade_400_price`, `adder_upgrade_400_qty`, `adder_upgrade_225_ug_price`, `adder_upgrade_225_ug_qty`, `adder_gateway3_price`, `adder_gateway3_qty`, `adder_site_audit_price`, `adder_site_audit_qty`, `adder_travel_price`, `adder_travel_qty`, `adder_active_monitoring_price`, `adder_active_monitoring_qty`, `adder_lr_battery_warranty_price`, `adder_lr_battery_warranty_qty`, `adder_referral_fee_price`, `adder_referral_fee_qty`, `adder_sub_panel_cost`, `adder_derate_cost`, `adder_heat_detector_cost`, `adder_upgrade_225_cost`, `adder_upgrade_400_cost`, `adder_upgrade_225_ug_cost`, `adder_gateway3_cost`, `adder_structural_cost`, `adder_conduit_attic_cost`, `adder_flat_roof_cost`, `adder_roof_tile_cost`, `adder_bird_blocking_cost`, `ns_adder_1_material_cost`, `ns_adder_1_labor_hours`, `ns_adder_2_material_cost`, `ns_adder_2_labor_hours`, `ns_adder_3_material_cost`, `ns_adder_3_labor_hours`, `ns_adder_4_material_cost`, `ns_adder_4_labor_hours`, `ns_adder_5_material_cost`, `ns_adder_5_labor_hours`, `sales_mgr_commission_ppw`, `overhead_commission_ppw`, `geo_commission_amount`, `sales_rep_commission_amt`, `internal_rep_commission_amt`, `sales_mgr_commission_amt`, `overhead_commission_amt`, `management_commission_amt`, `setter_commission_amt`, `commission_subtotal`, `commission_burden_amt`, `total_commissions`, `commission_ppw`, `system_size_watts`, `calculated_module_count`, `module_material_cost`, `combiner_cost`, `gateway_cost`, `microinverter_cost`, `battery_material_cost`, `bos_solar_cost`, `bos_electrical_cost`, `roofing_material_cost`, `audit_labor_cost`, `qa_labor_cost`, `roofing_labor_cost`, `solar_install_labor_total`, `s1_labor_cost`, `s2_labor_cost`, `s3_labor_cost`, `std_adder_material_total`, `std_adder_labor_total`, `std_adder_burden_total`, `std_adder_hours_total`, `std_adder_cost_total`, `ns_adder_1_total`, `ns_adder_2_total`, `ns_adder_3_total`, `ns_adder_material_total`, `adder_labor_total`, `adder_burden_total`, `adder_hours_total`, `total_adder_cost`, `total_material_budget`, `total_other_budget`, `constructive_ops_total`, `engineer_stamps_cost`, `subcontractor_cost`, `total_labor_budget`, `total_labor_burden_budget`, `total_job_cost`, `total_job_cost_with_comm`, `cost_ppw`, `cost_ppw_with_comm`, `gena_hours`, `s1_hours`, `s2_hours`, `s3_hours`, `total_job_hours`, `dc_rebate_amount`, `balance_of_revenue`, `total_labor_and_burden`, `total_other_summary`, `gp_dollars`, `contract_amount_2`
- **numeric, percent in display units (§3.2)** (9): `labor_burden_rate`, `ns_adder_1_markup_percent`, `ns_adder_2_markup_percent`, `ns_adder_3_markup_percent`, `ns_adder_4_markup_percent`, `ns_adder_5_markup_percent`, `commission_burden_rate`, `gp_percent_with_comm`, `gp_percent_no_comm`
- **integer** (1): `number_of_panels`
- **boolean not null, default from the describe** (28): `equipment_behind_fence`, `animals_on_location`, `is_the_home_in_a_trust`, `existing_solar_system`, `appointment_accepted`, `battery_only_sale`, `derated_in_contract`, `audit_ready_to_be_scheduled`, `roof_review_required`, `design_needs_revision`, `requires_engineering_stamp`, `ballasted_system`, `main_panel_upgrade_required`, `notice_to_proceed_granted`, `demand_manager_required`, `battery`, `tesla_expansion_pack`, `electric_vehicle_charger`, `reviewed_job_for_scheduling`, `installation_date_confirmed_customer`, `conduit_run_in_attic`, `bird_blocking`, `sent_city_inspection_complete`, `active_system_monitoring`, `waiting_on_down_payment`, `referral_completed_w_9_form`, `w_9_received`, `budget_finalized`
- **date** (75): `project_kickoff_date_job`, `last_contact_date`, `next_customer_update_date`, `project_on_hold`, `project_released_from_hold`, `project_cancellation_requested`, `project_cancelled`, `sent_to_sales_to_resell`, `project_kickoff_date_customer`, `credit_approved_date`, `credit_expiration_date`, `contract_date`, `sold_date`, `close_date`, `audit_date_and_datetime`, `audit_photos_received`, `compilation_findings_complete`, `audit_finalized_and_complete`, `re_audit_date`, `approved_for_design_date`, `expected_design_complete_date`, `design_internal_review`, `design_internal_review_completed`, `revision_needed_date`, `revision_submitted_date`, `revision_approved_date`, `revision_1_complete`, `revision_2_complete`, `homeowner_approved_plans`, `derate_scheduled`, `plan_set_ready_for_project_manager`, `project_manager_reviewed_plans_and`, `finalized_budget_date`, `internal_cost_adders_captured`, `dealer_responded`, `date_of_change_order`, `notice_to_proceed_submitted_date_when`, `approved_for_permitting`, `permit_applied_date`, `permit_applied_date_2`, `permit_in_office`, `permit_received`, `permit_received_2`, `utility_input_requested`, `utility_input_needed`, `utility_input_complete`, `utility_application_submitted_date`, `utility_application_approved_date`, `utility_application_revisions_sent`, `utility_application_revisions_approved`, `final_documents_uploaded_to_utility`, `homeowners_association_applied`, `homeowners_association_approved`, `tentative_install_date`, `scheduled_install_date`, `estimated_install_complete_date`, `install_complete`, `stanchion_installation`, `service_entrance_section_upgrade_date`, `go_back_needed`, `go_back_completed`, `qaqc_inspection_confirmed_with_customer`, `final_inspection_date`, `inspection_pass_date`, `fire_inspection_date`, `meter_set_requested_notification`, `pto_approved_date`, `commission_of_system`, `closeout_documents_sent_to_homeowner`, `project_closeout`, `down_payment_received`, `second_payment_40_invoiced`, `second_payment_received_date`, `final_payment_50_invoiced`, `final_payment_received_date`
- **timestamptz** (5): `contract_signed_to_audit_scheduled`, `adders_sent_to_salesperson_dealer`, `install_start_datetime`, `install_end_datetime`, `budget_last_calculated`
- **Was a formula, now computed in Postgres** (12, §3.2): `dealer_display_name`, `days_to_glass_on_roof`, `ns_adder_1_price`, `ns_adder_2_price`, `ns_adder_3_price`, `ns_adder_4_price`, `ns_adder_5_price`, `commission_redline_ppw`, `total_adder_price`, `commission_total`, `commission_total_ppw`, `sales_rep_name`
- **Add: in Salesforce, not in the cache** (3): `sales_rep_commission_ppw numeric`, `internal_rep_commission_ppw numeric`, `active_days numeric`
- **Not null** (required in Salesforce): `sundial_customer_sf_id`
- ⚑ **Harmon-named, rename** (§7 Q4): `harmon_job_number`
- ⚑ **Adapter-only columns** (3): `bill_out_in_acumatica_requested`, `bill_out_in_acumatica_requested_2`, `acumatica_project_id`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `lastmodifieddate`, `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (21): `dropbox_link`, `contract_specialist`, `welcome_call_status`, `sales_representative`, `sales_company_harmon_solar_or_third`, `third_party_sales_representative`, `budget_push_status`, `budget_pushed_at`, `budget_push_error`, `commission_po_status`, `commission_po_m1_number`, `commission_po_m1_amount`, `commission_po_m1_created`, `commission_po_m2_number`, `commission_po_m2_amount`, `commission_po_m2_created`, `commission_po_error`, `attribute_sync_status`, `attribute_synced_at`, `attribute_sync_error`, `solar_project_sf_id`
- ⚑ **In Salesforce, not cached, do not create** (20): `Passed_to_Operations_Date__c`, `Arizona_Public_Service_Reservation__c`, `Audit_Date__c`, `Audit_Scheduled_Date__c`, `Audit_Scheduled__c`, `Contract_Date_Sold__c`, `Contract_Signed_Date__c`, `Credit_Expiration_Date_2__c`, `Fire_Inspection_Date_2__c`, `Inspection_Pass_Date_2__c`, `Job_Number__c`, `Utility_Account_Number_2__c`, `Utility_Input_Reason__c`, `Utility_Password__c`, `Project_Created_in_Acumatica__c`, `Legacy_ID__c`, `PM_Name__c`, `Sunbase_Created_Date__c`, `Sales_Rep_Email__c`, `Sunbase_Legacy_Contract_Amount__c`

### `sundial_roofing` — from `sundial_roofing_cache` + describe `Sundial_Roofing__c` (181 fields)

- **uuid, foreign key** (4): `sundial_customer_sf_id → customer`, `sales_rep_sf_id → user`, `project_manager_sf_id → user`, `dealer_sf_id → dealer`
- **text** (8): `name`, `project_name`, `customer_name_at_creation`, `address_at_creation`, `primary_phone_at_creation`, `primary_email_at_creation`, `budget_calc_error`, `latest_budget_file_path`
- **text, value in `picklist_values`** (3): `stage`, `job_city`, `budget_calc_status`
- **numeric** (142): `squares_shingle`, `squares_tile`, `squares_modified`, `squares_recoat`, `labor_rate_shingle`, `labor_rate_tile`, `labor_rate_modified`, `labor_rate_recoat`, `roll_off_qty`, `roll_off_cost`, `misc_other_qty`, `misc_other_cost`, `mat_oc_oakridge_qty`, `mat_oc_oakridge_cost`, `mat_ridge_shingles_qty`, `mat_ridge_shingles_cost`, `mat_gaf_prostart_qty`, `mat_gaf_prostart_cost`, `mat_oc_starter_strip_qty`, `mat_oc_starter_strip_cost`, `mat_boral_ply_40_qty`, `mat_boral_ply_40_cost`, `mat_fontana_g40_qty`, `mat_fontana_g40_cost`, `mat_abc_proguard_qty`, `mat_abc_proguard_cost`, `mat_gaf_felt_buster_qty`, `mat_gaf_felt_buster_cost`, `mat_mulehide_sa_nail_base_qty`, `mat_mulehide_sa_nail_base_cost`, `mat_mulehide_sa_base_sheet_qty`, `mat_mulehide_sa_base_sheet_cost`, `mat_mulehide_sa_app_cap_qty`, `mat_mulehide_sa_app_cap_cost`, `mat_mulehide_a200_flashing_qty`, `mat_mulehide_a200_flashing_cost`, `mat_mulehide_a310_white_qty`, `mat_mulehide_a310_white_cost`, `mat_mulehide_a310_tan_qty`, `mat_mulehide_a310_tan_cost`, `mat_mulehide_210_cement_qty`, `mat_mulehide_210_cement_cost`, `mat_foam_pack_qty`, `mat_foam_pack_cost`, `mat_furring_strip_qty`, `mat_furring_strip_cost`, `mat_drip_edge_galv_qty`, `mat_drip_edge_galv_cost`, `mat_drip_edge_painted_qty`, `mat_drip_edge_painted_cost`, `mat_valley_18_w_galv_qty`, `mat_valley_18_w_galv_cost`, `mat_valley_24_3rib_qty`, `mat_valley_24_3rib_cost`, `mat_tile_pan_galv_qty`, `mat_tile_pan_galv_cost`, `mat_jack_15_alum_sleeve_qty`, `mat_jack_15_alum_sleeve_cost`, `mat_jack_2_alum_sleeve_qty`, `mat_jack_2_alum_sleeve_cost`, `mat_jack_15_alum_qty`, `mat_jack_15_alum_cost`, `mat_jack_2_alum_qty`, `mat_jack_2_alum_cost`, `mat_jack_3_alum_qty`, `mat_jack_3_alum_cost`, `mat_jack_4_alum_qty`, `mat_jack_4_alum_cost`, `mat_jack_15_galv_qty`, `mat_jack_15_galv_cost`, `mat_jack_2_galv_qty`, `mat_jack_2_galv_cost`, `mat_jack_3_galv_qty`, `mat_jack_3_galv_cost`, `mat_ttop_4_alum_qty`, `mat_ttop_4_alum_cost`, `mat_ttop_4_galv_qty`, `mat_ttop_4_galv_cost`, `mat_ttop_7_alum_qty`, `mat_ttop_7_alum_cost`, `mat_ttop_7_galv_qty`, `mat_ttop_7_galv_cost`, `mat_nails_125_coil_qty`, `mat_nails_125_coil_cost`, `mat_nails_75_eg_qty`, `mat_nails_75_eg_cost`, `mat_staples_qty`, `mat_staples_cost`, `mat_nails_1_simplex_qty`, `mat_nails_1_simplex_cost`, `mat_wb_flat_qty`, `mat_wb_flat_cost`, `mat_wb_ridge_qty`, `mat_wb_ridge_cost`, `mat_wb_hips_qty`, `mat_wb_hips_cost`, `mat_birdstop_metal_qty`, `mat_birdstop_metal_cost`, `mat_tile_piece_qty`, `mat_tile_piece_cost`, `mat_tile_pallet_qty`, `mat_tile_pallet_cost`, `mat_ohagen_vent_qty`, `mat_ohagen_vent_cost`, `geo_commission_amount`, `warranty_line_item_amount`, `warranty_cost`, `contract_presented_amount`, `shingle_labor_total`, `tile_labor_total`, `modified_labor_total`, `recoat_labor_total`, `total_labor_budget`, `labor_burden_budget`, `labor_markup_amt`, `labor_total_with_markup`, `total_material_budget`, `material_markup_amt`, `material_total_with_markup`, `roll_off_total`, `misc_other_total`, `other_budget`, `other_markup_amt`, `other_total_with_markup`, `cost_subtotal`, `commission_amt`, `commission_burden_amt`, `commission_markup_amt`, `geo_burden_amt`, `commission_total`, `total_job_cost_client`, `markup_profit_dollars`, `taxable_amount`, `city_tax_amount`, `warranty_delta`, `total_proposal_cost`, `proposal_cost_less_taxes`, `total_squares`, `budgeted_hours`, `days_on_job`, `cost_per_square_all_in`, `cost_per_square_no_tax`
- **numeric, percent in display units (§3.2)** (8): `labor_markup_percent`, `material_markup_percent`, `other_markup_percent`, `commission_markup_percent`, `burden_rate`, `commission_rate_percent`, `city_tax_rate`, `profit_after_commission_pct`
- **boolean not null, default from the describe** (1): `budget_finalized`
- **timestamptz** (1): `budget_last_calculated`
- **Not null** (required in Salesforce): `sundial_customer_sf_id`
- ⚑ **Adapter-only columns** (2): `acumatica_project_id`, `acumatica_budget_total`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `created_date`, `sf_id`

### `sundial_estimate` — from `sundial_estimate_cache` + describe `Sundial_Estimate__c` (73 fields)

- **uuid, foreign key** (9): `sundial_customer_sf_id → customer`, `service_job_sf_id → service_job`, `originating_solar_project_sf_id → solar`, `originating_roofing_project_sf_id → roofing`, `originating_commercial_project_sf_id → commercial`, `sold_by_sf_id → user`, `created_by_service_call_sf_id → service_call`, `membership_sf_id → membership`, `bill_to_customer_sf_id → customer`
- **text** (13): `name`, `customer_name_at_creation`, `address_at_creation`, `primary_phone_at_creation`, `primary_email_at_creation`, `template_name`, `version_log`, `approved_by_name`, `declined_reason`, `tax_jurisdiction`, `scope_summary`, `internal_notes`, `bill_to_name`
- **text, value in `picklist_values`** (9): `status`, `last_sent_via`, `approval_method`, `discount_scope`, `discount_type`, `discount_source`, `markup_type`, `deposit_type`, `bill_to_type`
- **numeric** (15): `version`, `approved_version`, `approved_amount`, `labor_subtotal`, `material_subtotal`, `fee_subtotal`, `subtotal`, `discount_value`, `discount_amount`, `markup_value`, `markup_amount`, `tax_amount`, `total`, `deposit_value`, `deposit_amount`
- **numeric, percent in display units (§3.2)** (1): `tax_rate`
- **boolean not null, default from the describe** (4): `is_template`, `deposit_required`, `created_in_field`, `archived`
- **date** (1): `valid_until`
- **timestamptz** (7): `last_sent_at`, `last_viewed_at`, `approved_at`, `reminder_1_sent_at`, `reminder_2_sent_at`, `public_token_expires_at`, `deposit_paid_at`
- **Add: in Salesforce, not in the cache** (4): `public_token text`, `initial_remote_diagnosis text`, `issue_description text`, `office_notes text`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (1): `hcp_id`

### `sundial_service_job` — from `sundial_service_job_cache` + describe `Sundial_Service_Job__c` (68 fields)

- **uuid, foreign key** (7): `sundial_customer_sf_id → customer`, `estimate_sf_id → estimate`, `assigned_to_sf_id → user`, `originating_solar_project_sf_id → solar`, `originating_roofing_project_sf_id → roofing`, `originating_commercial_project_sf_id → commercial`, `bill_to_customer_sf_id → customer`
- **text** (20): `name`, `customer_name_at_creation`, `address_at_creation`, `primary_phone_at_creation`, `primary_email_at_creation`, `source_email_from`, `source_email_reference`, `issue_description`, `initial_remote_diagnosis`, `notes_for_summary`, `notes_from_service_calls`, `office_notes`, `customer_summary`, `bill_to_name`, `billing_reference`, `street_view_image_key`, `report_sections`, `report_pdf_s3_key`, `tax_zone_code`, `tax_zone_label`
- **text, value in `picklist_values`** (9): `intake_channel`, `status`, `resolution`, `priority`, `service_type`, `system_ownership`, `bill_to_type`, `payment_status`, `geocode_status`
- **numeric** (5): `total_call_count`, `total_time_minutes`, `geocode_lat`, `geocode_lon`, `report_sent_count`
- **boolean not null, default from the describe** (3): `needs_intake_review`, `customer_card_on_file`, `archived`
- **date** (3): `report_uploaded_to_partner_portal`, `report_sent_to_customer`, `notes_reported`
- **timestamptz** (6): `intake_date`, `status_changed_at`, `first_scheduled_start`, `report_token_expires_at`, `report_updated_at`, `report_sent_at`
- **Was a formula, now computed in Postgres** (4, §3.2): `estimate_status`, `estimate_total`, `estimate_approved_amount`, `estimate_deposit_amount`
- **Add: in Salesforce, not in the cache** (1): `report_public_token text`
- **Not null** (required in Salesforce): `estimate_sf_id`, `sundial_customer_sf_id`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (1): `hcp_id`

### `sundial_service_call` — from `sundial_service_call_cache` + describe `Sundial_Service_Call__c` (42 fields)

- **uuid, foreign key** (5): `sundial_service_job_sf_id → service_job`, `sundial_solar_sf_id → solar`, `sundial_roofing_sf_id → roofing`, `sundial_commercial_sf_id → commercial`, `tech_sf_id → user`
- **text** (10): `name`, `cancel_reason`, `clock_intervals`, `work_notes`, `private_notes`, `install_milestones_completed`, `checklist_template_key`, `checklist_state`, `event_details`, `event_name`
- **text, value in `picklist_values`** (3): `visit_type`, `visit_sub_type`, `status`
- **numeric** (8): `duration_minutes`, `clock_in_latitude`, `clock_in_longitude`, `clock_out_latitude`, `clock_out_longitude`, `photos_count`, `billable_hours`, `bill_rate`
- **boolean not null, default from the describe** (2): `geofence_verified`, `billable_to_customer`
- **timestamptz** (4): `scheduled_start`, `scheduled_end`, `actual_start`, `actual_end`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (1): `hcp_id`

### `sundial_service_line` — from `sundial_service_line_cache` + describe `Sundial_Service_Line__c` (31 fields)

- **uuid, foreign key** (3): `estimate_sf_id → estimate`, `price_book_item_sf_id → price_book_item`, `added_by_service_call_sf_id → service_call`
- **text** (2): `name`, `description`
- **text, value in `picklist_values`** (5): `kind`, `unit_of_measure`, `stage`, `source`, `tax_category`
- **numeric** (7): `quantity`, `unit_price`, `unit_labor_price`, `unit_material_price`, `unit_labor_cost`, `unit_material_cost`, `sort_order`
- **boolean not null, default from the describe** (3): `price_overridden`, `taxable`, `show_unit_price`
- **Was a formula, now computed in Postgres** (1, §3.2): `line_total`
- **Not null** (required in Salesforce): `estimate_sf_id`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (1): `hcp_id`

### `sundial_price_book_item` — from `sundial_price_book_item_cache` + describe `Sundial_Price_Book_Item__c` (31 fields)

- **uuid, foreign key** (1): `superseded_by_sf_id → price_book_item`
- **text** (4): `name`, `item_code`, `description`, `internal_notes`
- **text, value in `picklist_values`** (6): `kind`, `job_type`, `service_type`, `category`, `unit_of_measure`, `tax_category`
- **numeric** (7): `version`, `default_quantity`, `estimated_hours`, `labor_cost`, `material_cost`, `labor_price`, `material_price`
- **boolean not null, default from the describe** (2): `is_active`, `taxable`
- **Was a formula, now computed in Postgres** (1, §3.2): `price`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (1): `hcp_id`

### `sundial_service_invoice` — from `sundial_service_invoice_cache` + describe `Sundial_Service_Invoice__c` (35 fields)

- **uuid, foreign key** (2): `service_job_sf_id → service_job`, `bill_to_customer_sf_id → customer`
- **text** (6): `name`, `bill_to_name`, `billing_reference`, `pdf_s3_key`, `void_reason`, `bill_to_address`
- **text, value in `picklist_values`** (2): `status`, `bill_to_type`
- **numeric** (5): `subtotal`, `discount_amount`, `tax_amount`, `total`, `paid_amount`
- **numeric, percent in display units (§3.2)** (1): `tax_rate`
- **date** (2): `invoice_date`, `due_date`
- **timestamptz** (4): `issued_at`, `sent_at`, `paid_at`, `voided_at`
- **Was a formula, now computed in Postgres** (1, §3.2): `balance`
- **Not null** (required in Salesforce): `service_job_sf_id`
- ⚑ **Adapter-only columns** (2): `acumatica_ref`, `acumatica_entered_at`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (1): `hcp_id`

### `sundial_service_payment` — from `sundial_service_payment_cache` + describe `Sundial_Service_Payment__c` (26 fields)

- **uuid, foreign key** (3): `service_job_sf_id → service_job`, `invoice_sf_id → service_invoice`, `recorded_by_sf_id → user`
- **text** (7): `name`, `stripe_payment_intent_id`, `stripe_charge_id`, `stripe_refund_id`, `failure_reason`, `reference`, `notes`
- **text, value in `picklist_values`** (3): `type`, `method`, `status`
- **numeric** (1): `amount`
- **timestamptz** (1): `received_at`
- **Not null** (required in Salesforce): `service_job_sf_id`
- **Unique**: `stripe_payment_intent_id`
- ⚑ **Adapter-only columns** (1): `acumatica_applied_at`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `created_date`, `sf_id`
- ⚑ **Salesforce- or Harmon-history-only, drop** (1): `hcp_id`

### `sundial_service_plan` — from `sundial_service_plan_cache` + describe `Sundial_Service_Plan__c` (31 fields)

- **text** (11): `name`, `discount_description`, `features`, `highlight`, `notes`, `plan_code`, `price_book_item_code`, `stripe_monthly_price_id`, `stripe_product_id`, `stripe_yearly_price_id`, `tagline`
- **text, value in `picklist_values`** (4): `availability`, `discount_scope`, `discount_type`, `kind`
- **numeric** (5): `discount_value`, `monthly_price`, `price`, `sort_order`, `yearly_price`
- **boolean not null, default from the describe** (2): `includes_cleaning`, `includes_tune_up`
- **Not null** (required in Salesforce): `plan_code`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `ownerid_sf_id`, `isdeleted`, `createddate`, `createdbyid_sf_id`, `lastmodifieddate`, `lastmodifiedbyid_sf_id`, `systemmodstamp`, `created_date`, `sf_id`

### `sundial_membership` — from `sundial_membership_cache` + describe `Sundial_Membership__c` (39 fields)

- **uuid, foreign key** (2): `service_plan_sf_id → service_plan`, `sundial_customer_sf_id → customer`
- **text** (10): `name`, `address_at_creation`, `cancel_reason`, `customer_name_at_creation`, `notes`, `primary_email_at_creation`, `primary_phone_at_creation`, `stripe_checkout_session_id`, `stripe_customer_id`, `stripe_subscription_id`
- **text, value in `picklist_values`** (3): `billing_interval`, `source`, `status`
- **numeric** (4): `last_payment_amount`, `lifetime_revenue`, `payment_failures`, `price`
- **boolean not null, default from the describe** (1): `cancel_at_period_end`
- **timestamptz** (5): `cancelled_at`, `current_period_end`, `ended_at`, `last_payment_at`, `started_at`
- **Not null** (required in Salesforce): `service_plan_sf_id`, `sundial_customer_sf_id`
- ⚑ **Adapter-only columns** (5): `solarfacts_last_error`, `solarfacts_last_sent_at`, `solarfacts_status`, `solarfacts_account_id`, `solarfacts_user_id`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `ownerid_sf_id`, `isdeleted`, `createddate`, `createdbyid_sf_id`, `lastmodifieddate`, `lastmodifiedbyid_sf_id`, `systemmodstamp`, `created_date`, `sf_id`

### `sundial_po` — from `sundial_po_cache` + describe `Sundial_PO__c` (25 fields)

- **uuid, foreign key** (4): `linked_solar_project_sf_id → solar`, `linked_commercial_project_sf_id → commercial`, `linked_service_ticket_sf_id → service_job`, `created_by_user_sf_id → user`
- **text** (2): `name`, `notes`
- **text, value in `picklist_values`** (1): `status`
- **numeric** (1): `total_amount`
- **date** (1): `po_date`
- **Was a formula, now computed in Postgres** (2, §3.2): `total_credits_amount`, `net_amount`
- ⚑ **Adapter-only columns** (2): `acumatica_po_id`, `custom_acumatica_field`
- ⚑ **Salesforce system columns** → standard columns (§1.2): `ownerid_sf_id`, `isdeleted`, `createddate`, `createdbyid_sf_id`, `lastmodifieddate`, `lastmodifiedbyid_sf_id`, `systemmodstamp`, `lastactivitydate`, `lastvieweddate`, `lastreferenceddate`, `sf_id`

### `sundial_tenant` — from describe only (no synced cache table)

- `default_tax_rate numeric`, `default_tax_jurisdiction text`, `labor_burden_percent numeric`

### `sundial_tech_day` — from describe only (no synced cache table)

- `day_end timestamptz`, `day_key text`, `day_log text`, `day_start timestamptz`, `end_latitude numeric`, `end_longitude numeric`, `house_notes text`, `outside_minutes numeric`, `start_call_sf_id uuid → service_call`, `start_kind text`, `start_latitude numeric`, `start_longitude numeric`, `status text`, `tech_sf_id uuid → user`, `work_date date`

### `sundial_po_credit` — from describe only (no synced cache table)

- `sundial_po_sf_id uuid → po`, `credit_date date`, `credit_amount numeric`, `credit_reason text`, `description text`, `vendor_credit_reference text`, `acumatica_reference text`, `status text`, `logged_by_user_sf_id uuid → user`

### `sundial_commercial` — from describe only (no synced cache table)

- `project_name text`, `sundial_customer_sf_id uuid → customer`, `dealer_sf_id uuid → dealer`

## Appendix B: every data-access call site

Generated by a parser over `lambdas/` and `lib/`, tests excluded. Paths leave out `lambdas/sundial-`. "×1" means `LIMIT 1`. "Built string" means the query is assembled elsewhere in the function. "By object key" means the table comes from the route. Helper calls such as column lists and projections are included because they change or go away too. `markStale` calls are counted in §2.1 and not listed.

### B1. Keep, on `db.js` (call shape unchanged)

| File | Function | Calls (line: what) |
|---|---|---|
| `auth-proxy/index.js` | `upsertProfile` | 170: PostgREST profiles |
| `auth-proxy/index.js` | `lookupLoginUser` | 274: read (built string) |
| `budget/handler.js` | `recalcOne` | 148: read (built string) · 169: update Solar |
| `budget/handler.js` | `markError` | 210: update Solar |
| `comment-notify/notify.js` | `lookupRecord` | 100: PostgREST source.table · 108: PostgREST source.table |
| `comment-notify/notify.js` | `tenantSlugFor` | 162: PostgREST USER_CACHE_TABLE |
| `comment-notify/notify.js` | `handleMention` | 227: PostgREST MENTIONS_TABLE · 262: PostgREST COMMENTS_TABLE · 268: PostgREST COMMENTS_TABLE · 296: PostgREST PREFERENCES_TABLE · 321: PostgREST PROFILES_TABLE · 350: rpc record_visible_for · 383: rpc comment_readable_for · 509: PostgREST MENTIONS_TABLE |
| `dealer/index.js` | `toListRow` | 165: projectListRow |
| `dealer/index.js` | `picklistsFor` | 219: getRawDescribe |
| `dealer/index.js` | `handleList` | 255: getCacheColumns · 274: buildListSelect · 290: fetchCacheRange |
| `dealer/index.js` | `makeQuery` | 276: PostgREST VIEW |
| `dealer/index.js` | `handleDetail` | 320: readFullRecord · 332: getQueryableFields · 336: read Solar list · 343: readFullRecord |
| `list-files/index.js` | `handleCopyToSolar` | 113: read (built string) |
| `notify/index.js` | `subscribe` | 206: PostgREST SUBSCRIPTIONS_TABLE · 211: PostgREST SUBSCRIPTIONS_TABLE |
| `notify/index.js` | `unsubscribe` | 222: PostgREST SUBSCRIPTIONS_TABLE |
| `notify/index.js` | `dayOfMoves` | 258: read Call list · 274: update Job · 294: PostgREST JOB_CACHE_TABLE |
| `notify/index.js` | `sweep` | 310: read Call list · 339: read Call list · 374: read Call list · 398: read Call list |
| `notify/stage.js` | `readRow` | 119: PostgREST table |
| `notify/stage.js` | `recipientsFor` | 131: PostgREST profiles · 141: PostgREST profiles |
| `reports/assist.js` | `writeLog` | 49: PostgREST LOG_TABLE |
| `reports/assist.js` | `release` | 58: rpc RELEASE_RPC |
| `reports/assist.js` | `assist` | 86: rpc CLAIM_RPC |
| `reports/assist.js` | `cleanupAssist` | 158: PostgREST LOG_TABLE · 161: PostgREST USAGE_TABLE |
| `reports/csv.js` | `queueExport` | 121: PostgREST EXPORTS_TABLE · 141: PostgREST EXPORTS_TABLE |
| `reports/csv.js` | `exportStatus` | 151: PostgREST EXPORTS_TABLE |
| `reports/csv.js` | `runExport` | 266: PostgREST EXPORTS_TABLE · 301: rpc sundial_report_run · 324: PostgREST EXPORTS_TABLE · 334: PostgREST EXPORTS_TABLE |
| `reports/deliver.js` | `bodyTable` | 60: rpc sundial_report_run |
| `reports/deliver.js` | `writeDelivery` | 81: PostgREST EXPORTS_TABLE |
| `reports/deliver.js` | `deliverExport` | 126: PostgREST DOWNLOADS_TABLE |
| `reports/deliver.js` | `publicDownload` | 177: PostgREST DOWNLOADS_TABLE · 195: PostgREST EXPORTS_TABLE · 203: PostgREST DOWNLOADS_TABLE |
| `reports/index.js` | `asOfFor` | 154: PostgREST cache_sync_runs |
| `reports/index.js` | `runDefinition` | 195: rpc RPC |
| `reports/index.js` | `valuesFor` | 281: rpc VALUES_RPC |
| `reports/saved.js` | `loadVisible` | 36: PostgREST REPORTS_TABLE |
| `reports/saved.js` | `listReports` | 46: PostgREST REPORTS_TABLE · 47: PostgREST REPORTS_TABLE |
| `reports/saved.js` | `ownerNames` | 73: PostgREST profiles |
| `reports/saved.js` | `createReport` | 101: PostgREST REPORTS_TABLE |
| `reports/saved.js` | `updateReport` | 137: PostgREST REPORTS_TABLE |
| `reports/saved.js` | `deleteReport` | 155: PostgREST REPORTS_TABLE |
| `reports/schedule.js` | `eligibleUsers` | 71: PostgREST USERS_TABLE |
| `reports/schedule.js` | `putSchedule` | 159: PostgREST REPORTS_TABLE |
| `reports/schedule.js` | `deleteSchedule` | 172: PostgREST REPORTS_TABLE |
| `reports/schedule.js` | `markRunning` | 228: PostgREST REPORTS_TABLE |
| `reports/schedule.js` | `recordOutcome` | 294: PostgREST REPORTS_TABLE · 313: PostgREST REPORTS_TABLE |
| `reports/schedule.js` | `beforeInvoke` | 366: PostgREST REPORTS_TABLE |
| `reports/schedule.js` | `sweepLost` | 380: PostgREST REPORTS_TABLE · 389: PostgREST sundial_report_exports |
| `reports/schedule.js` | `runTick` | 411: PostgREST REPORTS_TABLE · 431: PostgREST REPORTS_TABLE |
| `service-board/day.js` | `loadDay` | 401: read TechDay ×1 |
| `service-board/day.js` | `loadDays` | 405: read TechDay list |
| `service-board/day.js` | `loadCalls` | 408: read Call list |
| `service-board/day.js` | `saveDay` | 425: update TechDay · 428: create TechDay |
| `service-board/index.js` | `markStale` | 556: PostgREST table |
| `service-board/index.js` | `notifyCustomer` | 584: read Customer ×1 |
| `service-board/index.js` | `loadJob` | 610: read Job ×1 |
| `service-board/index.js` | `loadCall` | 617: read Call ×1 |
| `service-board/index.js` | `loadTech` | 624: read User ×1 |
| `service-board/index.js` | `loadTechs` | 640: read (built string) · 647: read (built string) |
| `service-board/index.js` | `loadInvoiceStatuses` | 658: read Invoice list |
| `service-board/index.js` | `loadJobCalls` | 673: read Call list |
| `service-board/index.js` | `settleJobStatus` | 687: update Job |
| `service-board/index.js` | `board` | 721: read Call list · 729: read Job list · 734: read Call list |
| `service-board/index.js` | `createCall` | 801: create Call |
| `service-board/index.js` | `createEvent` | 882: create Call |
| `service-board/index.js` | `patchCall` | 993: update Call |
| `service-board/index.js` | `cancelCall` | 1068: update Call |
| `service-board/index.js` | `unscheduleCall` | 1118: update Call |
| `service-board/job-notes.js` | `syncCallNotesToJob` | 114: read Job ×1 · 121: update Job |
| `service-board/tech.js` | `loadTechCall` | 724: read Call ×1 |
| `service-board/tech.js` | `loadTechCalls` | 728: read Call list |
| `service-board/tech.js` | `geocodeJob` | 792: update Job |
| `service-board/tech.js` | `closeOtherClocks` | 850: update Call |
| `service-board/tech.js` | `removePhoto` | 875: PostgREST FILE_METADATA_TABLE · 890: update Call |
| `service-board/tech.js` | `techJobSummary` | 920: update Job |
| `service-board/tech.js` | `techCall` | 1016: read Estimate ×1 · 1019: read Line list |
| `service-board/tech.js` | `techStatus` | 1151: update Call |
| `service-board/tech.js` | `clockCorrect` | 1252: update Call |
| `service-board/tech.js` | `techNote` | 1317: update Call |
| `service-board/tech.js` | `techChecklist` | 1348: update Call |
| `service-board/tech.js` | `techPhotoConfirm` | 1414: update Call |
| `service-board/tech.js` | `techJobs` | 1589: read Job list |
| `service-board/tech.js` | `techJob` | 1595: read Job ×1 · 1600: read Estimate ×1 · 1602: read Line list |
| `service-board/tech.js` | `techEstimates` | 1620: read Estimate list |
| `service-board/tech.js` | `techEstimate` | 1626: read Estimate ×1 · 1629: read Line list |
| `service-board/tech.js` | `techCustomers` | 1642: read Customer list |
| `service-board/tech.js` | `techCustomer` | 1648: read Customer ×1 · 1652: read Job list · 1653: read Estimate list |
| `service-board/tech.js` | `techPriceBook` | 1667: read PriceBookItem list |
| `service-estimate/club.js` | `tenantIdFor` | 329: read Tenant ×1 |
| `service-estimate/club.js` | `loadPlans` | 333: read Plan list |
| `service-estimate/club.js` | `loadPlan` | 337: read Plan ×1 |
| `service-estimate/club.js` | `loadPlanByCode` | 342: read Plan ×1 |
| `service-estimate/club.js` | `loadMembership` | 347: read Membership ×1 |
| `service-estimate/club.js` | `loadMembershipBy` | 352: read Membership ×1 |
| `service-estimate/club.js` | `loadCustomerMemberships` | 357: read Membership list |
| `service-estimate/club.js` | `loadCustomer` | 361: read Customer ×1 |
| `service-estimate/club.js` | `resolvePublicCustomer` | 388: read (built string) · 401: update Customer |
| `service-estimate/club.js` | `fail` | 429: update Membership |
| `service-estimate/club.js` | `postSolarFacts` | 447: update Membership · 463: update Membership · 470: update Membership |
| `service-estimate/club.js` | `startJoin` | 536: update Customer · 562: create Membership · 588: update Membership · 592: update Membership |
| `service-estimate/club.js` | `setActivePointer` | 601: update Customer |
| `service-estimate/club.js` | `clearActivePointer` | 607: update Customer |
| `service-estimate/club.js` | `applyJoinCompleted` | 639: update Membership · 644: update Customer |
| `service-estimate/club.js` | `applySubscription` | 685: update Membership |
| `service-estimate/club.js` | `applyInvoice` | 725: update Membership · 739: update Membership |
| `service-estimate/club.js` | `clubTruckRoll` | 837: read PriceBookItem ×1 · 849: update Estimate · 850: update Job · 863: update Estimate · 872: update Customer |
| `service-estimate/club.js` | `clubRequest` | 920: update Estimate · 921: update Job · 930: read Job ×1 |
| `service-estimate/club.js` | `clubManage` | 949: read Customer list |
| `service-estimate/club.js` | `clubPatchPlan` | 1005: update Plan · 1019: update Plan |
| `service-estimate/club.js` | `clubMemberships` | 1042: read Membership list |
| `service-estimate/club.js` | `clubReport` | 1049: read Membership list · 1056: PostgREST sundial_stripe_events |
| `service-estimate/club.js` | `clubCancel` | 1127: update Membership · 1146: update Membership |
| `service-estimate/club.js` | `applyPlanDiscount` | 1184: update Estimate |
| `service-estimate/index.js` | `picklistValues` | 685: describeObject |
| `service-estimate/index.js` | `tenantSettings` | 714: read Tenant ×1 |
| `service-estimate/index.js` | `fieldExists` | 732: describeObject |
| `service-estimate/index.js` | `lineDescriptionMax` | 751: describeObject |
| `service-estimate/index.js` | `markStale` | 768: PostgREST table |
| `service-estimate/index.js` | `loadEstimate` | 793: read Estimate ×1 |
| `service-estimate/index.js` | `loadLines` | 801: read Line list |
| `service-estimate/index.js` | `loadItem` | 809: read PriceBookItem ×1 |
| `service-estimate/index.js` | `loadJob` | 817: read Job ×1 |
| `service-estimate/index.js` | `loadCustomer` | 825: read Customer ×1 |
| `service-estimate/index.js` | `countLinesReferencing` | 834: read Line list |
| `service-estimate/index.js` | `slugFor` | 852: read Tenant ×1 |
| `service-estimate/index.js` | `recomputeAndStore` | 907: update Estimate |
| `service-estimate/index.js` | `resolveCustomer` | 979: read Customer ×1 · 993: read Customer ×1 · 1001: update Customer · 1039: read (built string) · 1068: create Customer |
| `service-estimate/index.js` | `loadUserName` | 1089: read User ×1 |
| `service-estimate/index.js` | `createEstimateRecord` | 1163: create Estimate |
| `service-estimate/index.js` | `addLinesToEstimate` | 1194: create Line |
| `service-estimate/index.js` | `cloneTemplateLines` | 1217: read PriceBookItem ×1 · 1234: create Line |
| `service-estimate/index.js` | `estimateJobNotes` | 1266: read Estimate ×1 |
| `service-estimate/index.js` | `createJobRecord` | 1304: create Job |
| `service-estimate/index.js` | `patchEstimate` | 1401: update Estimate |
| `service-estimate/index.js` | `techAddLines` | 1442: read Call ×1 |
| `service-estimate/index.js` | `patchLine` | 1527: update Line |
| `service-estimate/index.js` | `deleteLine` | 1547: delete Line |
| `service-estimate/index.js` | `sendEstimate` | 1668: update Estimate · 1714: read Job ×1 |
| `service-estimate/index.js` | `approveEstimate` | 1786: update Estimate · 1790: update Line |
| `service-estimate/index.js` | `declineEstimate` | 1806: update Estimate |
| `service-estimate/index.js` | `createJobFromEstimate` | 1838: update Estimate |
| `service-estimate/index.js` | `createServiceCustomer` | 1883: read Customer ×1 · 1918: update Customer |
| `service-estimate/index.js` | `createJob` | 1962: update Estimate · 1968: delete Estimate |
| `service-estimate/index.js` | `createItem` | 2017: read PriceBookItem ×1 · 2031: create PriceBookItem |
| `service-estimate/index.js` | `patchItem` | 2060: update PriceBookItem |
| `service-estimate/index.js` | `newItemVersion` | 2084: create PriceBookItem · 2085: update PriceBookItem |
| `service-estimate/index.js` | `deactivateItem` | 2099: update PriceBookItem |
| `service-estimate/index.js` | `setJobTaxZone` | 2139: read Job ×1 · 2156: update Job |
| `service-estimate/index.js` | `reorderLines` | 2242: update Line · 2247: update Estimate |
| `service-estimate/index.js` | `jobStreetView` | 2282: read Job ×1 · 2316: update Job · 2339: update Job |
| `service-estimate/index.js` | `customerEmailFor` | 2361: read Customer ×1 |
| `service-estimate/index.js` | `recipientRecords` | 2381: read Customer list |
| `service-estimate/index.js` | `loadJobCalls` | 2437: read Call list · 2440: read Call list |
| `service-estimate/invoice.js` | `loadJob` | 267: read Job ×1 |
| `service-estimate/invoice.js` | `loadInvoice` | 274: read Invoice ×1 |
| `service-estimate/invoice.js` | `loadJobInvoices` | 281: read Invoice list |
| `service-estimate/invoice.js` | `loadJobPayments` | 289: read Payment list |
| `service-estimate/invoice.js` | `settleMoney` | 313: update Invoice · 323: update Job |
| `service-estimate/invoice.js` | `settleJobWithoutInvoice` | 343: update Job |
| `service-estimate/invoice.js` | `customerLinkFor` | 359: read Estimate ×1 · 365: update Estimate |
| `service-estimate/invoice.js` | `documentExtras` | 444: read Call ×1 |
| `service-estimate/invoice.js` | `renderAndStorePdf` | 492: update Invoice |
| `service-estimate/invoice.js` | `restoreFrozenCategories` | 550: update Line |
| `service-estimate/invoice.js` | `unlockEstimate` | 654: update Estimate |
| `service-estimate/invoice.js` | `invoiceReport` | 708: read Invoice list · 729: read Line list |
| `service-estimate/invoice.js` | `issueInvoice` | 866: create Invoice · 874: update Payment · 878: update Estimate · 885: update Line · 890: update Job |
| `service-estimate/invoice.js` | `recordPayment` | 962: create Payment |
| `service-estimate/invoice.js` | `recordJobDeposit` | 992: create Payment · 1006: update Estimate |
| `service-estimate/invoice.js` | `sendInvoice` | 1074: update Invoice |
| `service-estimate/invoice.js` | `updateInvoice` | 1098: update Invoice |
| `service-estimate/invoice.js` | `voidInvoice` | 1134: update Invoice · 1140: update Payment · 1144: update Estimate · 1157: update Job |
| `service-estimate/labor.js` | `loadJob` | 212: read Job ×1 |
| `service-estimate/labor.js` | `loadCompletedCalls` | 226: read Call list |
| `service-estimate/labor.js` | `loadTimeLines` | 234: read Line list |
| `service-estimate/labor.js` | `saveLabor` | 305: update Call · 319: update Line · 323: create Line · 333: delete Line |
| `service-estimate/labor.js` | `getCosting` | 368: read Invoice ×1 |
| `service-estimate/labor.js` | `listRates` | 387: read User list |
| `service-estimate/labor.js` | `setDefaultCostRate` | 410: read User ×1 · 416: update User |
| `service-estimate/labor.js` | `setDefaultRate` | 431: read User ×1 · 437: update User |
| `service-estimate/photo-report.js` | `loadJob` | 156: read Job ×1 |
| `service-estimate/photo-report.js` | `readRow` | 160: PostgREST PHOTO_REPORT_TABLE |
| `service-estimate/photo-report.js` | `writeRow` | 167: PostgREST PHOTO_REPORT_TABLE · 170: PostgREST PHOTO_REPORT_TABLE |
| `service-estimate/photo-report.js` | `activeRender` | 244: PostgREST RENDERS_TABLE |
| `service-estimate/photo-report.js` | `queueRender` | 447: PostgREST RENDERS_TABLE · 456: PostgREST RENDERS_TABLE |
| `service-estimate/photo-report.js` | `photoReportRender` | 606: PostgREST RENDERS_TABLE |
| `service-estimate/photo-report.js` | `photoReportWorker` | 628: PostgREST RENDERS_TABLE · 635: PostgREST RENDERS_TABLE · 652: PostgREST RENDERS_TABLE · 658: PostgREST RENDERS_TABLE · 663: PostgREST RENDERS_TABLE |
| `service-estimate/photo-report.js` | `fail` | 631: PostgREST RENDERS_TABLE |
| `service-estimate/report.js` | `loadJob` | 108: read Job ×1 |
| `service-estimate/report.js` | `saveReport` | 239: update Job |
| `service-estimate/report.js` | `sendReport` | 391: update Job |
| `service-estimate/stripe.js` | `tenantIdFor` | 119: read Tenant ×1 |
| `service-estimate/stripe.js` | `findPaymentByPI` | 124: read Payment list |
| `service-estimate/stripe.js` | `findPaymentByRefund` | 130: read Payment ×1 |
| `service-estimate/stripe.js` | `loadCustomer` | 135: read Customer ×1 |
| `service-estimate/stripe.js` | `loadEstimateLite` | 140: read Estimate ×1 |
| `service-estimate/stripe.js` | `ledgerGet` | 155: PostgREST STRIPE_EVENTS_TABLE |
| `service-estimate/stripe.js` | `ledgerPut` | 162: PostgREST STRIPE_EVENTS_TABLE |
| `service-estimate/stripe.js` | `ledgerDeferred` | 170: PostgREST STRIPE_EVENTS_TABLE |
| `service-estimate/stripe.js` | `applyCheckoutCompleted` | 196: update Customer · 216: update Job |
| `service-estimate/stripe.js` | `applyIntentSucceeded` | 235: update Estimate · 260: update Payment · 264: create Payment · 271: update Estimate |
| `service-estimate/stripe.js` | `applyIntentFailed` | 307: update Payment |
| `service-estimate/stripe.js` | `applyChargeRefunded` | 342: create Payment |
| `service-estimate/stripe.js` | `cardOnFileFor` | 404: update Job |
| `service-estimate/stripe.js` | `chargeCard` | 464: create Payment · 473: update Payment · 482: update Payment |
| `service-estimate/stripe.js` | `applyDeferred` | 515: update Job |
| `service-estimate/stripe.js` | `jobCardSession` | 600: update Customer |
| `service-public/index.js` | `loadByToken` | 221: read Estimate list |
| `service-public/index.js` | `loadLines` | 230: read Line list |
| `service-public/index.js` | `loadJob` | 258: read Job ×1 |
| `service-public/index.js` | `loadLiveInvoice` | 263: read Invoice list |
| `service-public/index.js` | `loadPayer` | 274: read Customer ×1 |
| `service-public/index.js` | `tenantSlug` | 279: read Tenant ×1 |
| `service-public/index.js` | `view` | 326: update Estimate |
| `service-public/index.js` | `accept` | 379: update Estimate · 381: update Line |
| `service-public/index.js` | `checkout` | 450: update Customer |
| `service-public/index.js` | `decline` | 500: update Estimate |
| `service-public/index.js` | `createHandler` | 520: read Job list · 529: read Call list · 532: read Payment list · 536: read Estimate ×1 · 564: PostgREST PHOTO_REPORT_TABLE · 569: read Job ×1 · 575: read Call list · 580: read Payment list · 584: read Estimate ×1 |
| `sms/index.js` | `techsOnJobToday` | 125: read Call list |
| `sms/index.js` | `tenantIdForSlug` | 182: read Tenant ×1 |
| `sms/index.js` | `loadJob` | 189: read Job ×1 |
| `sms/index.js` | `listThread` | 196: PostgREST SMS_TABLE |
| `sms/index.js` | `matchInbound` | 220: PostgREST SMS_TABLE · 232: read Job list · 241: read Customer list · 246: read Job list |
| `sms/index.js` | `unmatched` | 302: PostgREST SMS_TABLE |
| `sms/index.js` | `inbound` | 342: PostgREST SMS_TABLE |
| `sms/index.js` | `status` | 361: PostgREST SMS_TABLE |
| `user-admin/index.js` | `resolveDealer` | 141: read Dealer ×1 |
| `user-admin/index.js` | `loginLinkedInAnotherTenant` | 246: read User ×1 |
| `user-admin/index.js` | `emailHeldByAnotherTenant` | 254: read User ×1 |
| `user-admin/index.js` | `handleList` | 430: read (built string) |
| `user-admin/index.js` | `listActiveDealers` | 480: read Dealer list |
| `user-admin/index.js` | `handleCreate` | 646: read User ×1 · 775: create User · 783: create User |
| `user-admin/index.js` | `handleUpdate` | 931: read User ×1 · 1029: update User |
| `user-admin/index.js` | `handleResendInvite` | 1067: read User ×1 · 1148: update User |
| `lib/access-enforce.js` | `assertRecordVisible` | 109: read (built string) |
| `lib/bill-to.js` | `billToCustomerLoader` | 83: read Customer ×1 |
| `lib/cache-read.js` | `readColumnMap` | 336: rpc COLUMNS_RPC |
| `lib/file-access.js` | `assertTenantOwnsRecord` | 66: read (built string) |
| `lib/file-access.js` | `registerFileMetadata` | 135: PostgREST FILE_METADATA_TABLE |
| `lib/file-access.js` | `findFileMetadataByKey` | 160: PostgREST FILE_METADATA_TABLE |
| `lib/full-read.js` | `readFullRecord` | 40: getQueryableFields · 52: read (built string) |
| `lib/identity.js` | `queryUser` | 53: read (built string) · 56: read (built string) · 63: read (built string) |
| `lib/intake-comment.js` | `insertSystemComment` | 127: PostgREST COMMENTS_TABLE · 135: PostgREST COMMENTS_TABLE |
| `lib/notify.js` | `profilesForUsers` | 197: PostgREST PROFILES_TABLE |
| `lib/notify.js` | `officeProfiles` | 208: PostgREST PROFILES_TABLE |
| `lib/notify.js` | `prefsFor` | 221: PostgREST PREFERENCES_TABLE |
| `lib/notify.js` | `pushTo` | 237: PostgREST SUBSCRIPTIONS_TABLE · 261: PostgREST NOTIFICATIONS_TABLE · 265: PostgREST SUBSCRIPTIONS_TABLE · 267: PostgREST SUBSCRIPTIONS_TABLE |
| `lib/notify.js` | `deliver` | 315: PostgREST NOTIFICATIONS_TABLE |
| `lib/report-live-picklists.js` | `liveCatalog` | 71: describe |
| `lib/service-activity.js` | `recordActivity` | 136: PostgREST ACTIVITY_TABLE |
| `lib/service-activity.js` | `linkEstimateActivityToJob` | 156: PostgREST ACTIVITY_TABLE |
| `lib/service-activity.js` | `listActivity` | 179: PostgREST ACTIVITY_TABLE |
| `lib/service-intake-alerts.js` | `serviceManagerIds` | 34: read User list |
| `lib/sms-send.js` | `customerPhoneFor` | 110: read Customer ×1 |
| `lib/sms-send.js` | `sendText` | 204: PostgREST SMS_TABLE |
| `lib/tax-zones.js` | `read` | 243: PostgREST table |
| `lib/tax-zones.js` | `estimateTaxContext` | 283: read Job ×1 · 292: read Invoice ×1 · 312: read Customer ×1 |
| `lib/tax-zones.js` | `upsert` | 490: PostgREST table |
| `lib/tax-zones.js` | `syncTaxTables` | 499: PostgREST TABLES.zones · 505: PostgREST table |

### B2. Rewritten: the generic read and write Lambdas

| File | Function | Calls (line: what) |
|---|---|---|
| `sf-query/freshness.js` | `latestOkIncrementalRun` | 68: PostgREST SYNC_RUNS_TABLE |
| `sf-query/index.js` | `getExistingCacheVersion` | 706: PostgREST table |
| `sf-query/index.js` | `upsertCacheRows` | 726: PostgREST cacheTable |
| `sf-query/index.js` | `refetchByIds` | 763: read (built string) |
| `sf-query/index.js` | `handleSingleReadFull` | 799: readFullRecord |
| `sf-query/index.js` | `handleSingleRead` | 885: PostgREST cacheTable · 918: getQueryableFields · 919: buildCacheSelect · 927: read (built string) · 951: mapSfRecordToCacheRow · 959: PostgREST cacheTable |
| `sf-query/index.js` | `handleCacheSearch` | 998: PostgREST cacheTable · 1000: buildListSelect · 1032: projectListRow |
| `sf-query/index.js` | `globalSearchLeg` | 1114: getCacheColumns · 1119: PostgREST entry.cacheTable · 1135: projectListRow |
| `sf-query/index.js` | `handlePipelineRead` | 1290: rpc entry.rpc |
| `sf-query/index.js` | `handleListRead` | 1375: getQueryableFields · 1376: buildCacheSelect · 1503: buildListSelect · 1551: fetchCacheRange · 1599: PostgREST cacheTable · 1653: refetchByIds · 1662: mapSfRecordToCacheRow · 1682: PostgREST cacheTable · 1715: projectListRow |
| `sf-query/index.js` | `makeCacheQuery` | 1505: PostgREST cacheTable |
| `sf-query/index.js` | `listColdCacheFallback` | 1817: read (by object key) list · 1852: read (built string) · 1856: mapSfRecordToCacheRow · 1862: PostgREST cacheTable |
| `sf-query/index.js` | `handlePicklistRead` | 1924: getRawDescribe |
| `sf-query/index.js` | `handlePicklistsRead` | 2047: getRawDescribe |
| `sf-query/index.js` | `handleUsersRead` | 2141: read (built string) |
| `sf-query/index.js` | `handleRequest` | 2427: getCacheColumns |
| `sf-query/shadow.js` | `cacheCount` | 330: PostgREST cacheTable |
| `sf-query/shadow.js` | `probeCacheRow` | 341: PostgREST cacheTable |
| `sf-update/index.js` | `readBeforeForActivity` | 146: read (by object key) ×1 |
| `sf-update/index.js` | `deriveJobBillTo` | 175: read (by object key) ×1 |
| `sf-update/index.js` | `loadUserNameFor` | 274: read User ×1 |
| `sf-update/index.js` | `readCustomerForAlerts` | 284: read (by object key) ×1 |
| `sf-update/index.js` | `run` | 458: getSalesforceToken · 701: getSalesforceToken |
| `sf-update/index.js` | `dealerForNewRep` | 671: read User ×1 |
| `sf-update/index.js` | `handleUpdate` | 795: read (built string) · 899: read (by object key) ×1 · 937: PostgREST entry.cacheTable |
| `sf-update/index.js` | `handleCreate` | 1146: read Customer ×1 |
| `sf-update/index.js` | `handler` | 1362: getRawDescribe |

### B3. Optional adapters (lead intake, Acumatica)

| File | Function | Calls (line: what) |
|---|---|---|
| `acumatica-budget-push/index.js` | `projectIdForRecord` | 947: read (built string) |
| `acumatica-budget-push/index.js` | `handleDryRunWrite` | 1021: read (built string) |
| `acumatica-budget-push/index.js` | `handleHttp` | 1094: read (built string) · 1148: update Solar · 1168: update Solar |
| `acumatica-budget-push/index.js` | `handleWorker` | 1210: read (built string) · 1225: update Solar |
| `acumatica-budget-push/index.js` | `markFailed` | 1612: update Solar |
| `acumatica-push/index.js` | `run` | 397: getSalesforceToken |
| `acumatica-push/index.js` | `handler` | 597: read (built string) · 731: update Customer · 772: read (built string) · 901: update Solar · 954: update Customer |
| `lead-intake/index.js` | `(module)` | 48: createCacheColumnReader |
| `lead-intake/intake.js` | `tenantIdFor` | 404: read Tenant ×1 |
| `lead-intake/intake.js` | `createIntakeHandler` | 460: read (built string) · 467: describeObject · 475: create Customer · 481: getCacheColumns · 482: writeRecordToCache · 485: queryableFields |
| `lead-intake/report.js` | `createReportHandler` | 194: read Tenant ×1 · 199: describeObject · 207: read Customer list · 219: read Solar list |

### B4. Deleted with the file

| File | Function | Calls (line: what) |
|---|---|---|
| `aurora-inbound/customerCreate.js` | `resolveTenantId` | 98: read Tenant ×1 |
| `aurora-inbound/customerCreate.js` | `resolveSundialDealer` | 157: read Dealer list |
| `aurora-inbound/customerCreate.js` | `createCustomerFromAuroraProject` | 473: upsert Customer |
| `aurora-inbound/index.js` | `resolveCustomerSchema` | 165: describeObject |
| `aurora-inbound/index.js` | `resolveCustomerByAuroraProject` | 223: read (built string) |
| `aurora-inbound/index.js` | `loadCustomerById` | 246: read (built string) |
| `aurora-inbound/index.js` | `handleUnmatched` | 301: update Customer |
| `aurora-inbound/index.js` | `processSigned` | 489: update Customer |
| `aurora-inbound/index.js` | `processEvent` | 627: update Customer · 708: update Customer · 759: update Customer · 778: update Customer |
| `aurora-push/index.js` | `run` | 389: getSalesforceToken · 475: getSalesforceToken |
| `aurora-push/index.js` | `markEmailSent` | 451: update Customer |
| `aurora-push/index.js` | `handler` | 659: getRawDescribe · 675: read (built string) · 894: getRawDescribe · 896: update Customer |
| `cache-sync/index.js` | `run` | 184: getSalesforceToken |
| `cache-sync/index.js` | `getQueryableFields` | 205: getRawDescribe |
| `cache-sync/index.js` | `getExistingCacheVersions` | 346: PostgREST table |
| `cache-sync/index.js` | `fetchAllCacheIds` | 401: PostgREST table |
| `cache-sync/index.js` | `reconcileObject` | 452: read (by object key) list · 507: PostgREST entry.cacheTable |
| `cache-sync/index.js` | `readWatermark` | 527: PostgREST SYNC_STATE_TABLE |
| `cache-sync/index.js` | `writeSyncState` | 550: PostgREST SYNC_STATE_TABLE |
| `cache-sync/index.js` | `recordRun` | 559: PostgREST SYNC_RUNS_TABLE |
| `cache-sync/index.js` | `pruneRuns` | 569: PostgREST SYNC_RUNS_TABLE |
| `cache-sync/index.js` | `getParentPaths` | 583: getRawDescribe |
| `cache-sync/index.js` | `syncObject` | 607: getCacheColumns · 622: getQueryableFields · 623: buildCacheSelect · 751: read (built string) |
| `cache-sync/index.js` | `writePage` | 721: mapSfRecordToCacheRow · 736: PostgREST entry.cacheTable |
| `cache-sync/index.js` | `handler` | 851: PostgREST SYNC_STATE_TABLE |
| `hcp-media/index.js` | `tenantIdFor` | 57: read Tenant ×1 |
| `welcome-call/orphanMatch.js` | `freshReader` | 76: read (built string) |
| `welcome-call/orphanMatch.js` | `promoteOrphan` | 505: describeObject · 510: read (built string) |
| `welcome-call/placeCall.js` | `readCustomerFresh` | 102: read (built string) |
| `welcome-call/placeCall.js` | `placeWelcomeCall` | 202: describeObject |
| `welcome-call/webhook.js` | `processCallAnalyzed` | 780: describeObject · 796: read (built string) |
| `welcome-call/webhook.js` | `read` | 855: read (built string) |
| `welcome-call/writeback.js` | `applyWelcomeCallUpdate` | 311: update Customer · 316: getCacheColumns · 325: PostgREST CUSTOMER_CACHE_TABLE |
| `lib/cache-row.js` | `writeRecordToCache` | 166: buildCacheSelect · 167: read (by object key) ×1 · 172: mapSfRecordToCacheRow · 175: PostgREST cacheTable |
| `lib/formula-parents.js` | `getFields` | 56: describe |
| `lib/record-lock.js` | `withRecordLock` | 74: rpc sundial_record_lock_acquire · 90: rpc sundial_record_lock_release |
| `lib/salesforce.js` | `run` | 315: getSalesforceToken · 374: getSalesforceToken · 430: getSalesforceToken · 474: getSalesforceToken · 531: getSalesforceToken · 588: getSalesforceToken · 625: getSalesforceToken · 682: getSalesforceToken · 728: getSalesforceToken |
| `lib/salesforce.js` | `sfUpsertRecord` | 570: read (by object key) ×1 |
| `lib/sf-describe.js` | `run` | 35: getSalesforceToken |
| `lib/sf-describe.js` | `getQueryableFields` | 62: getRawDescribe |

## Appendix C: routes by function

From the live API, 2026-12-14, `OPTIONS` excluded. Methods total 198.

| Function | Verdict | Methods | Routes |
|---|---|---:|---|
| `auth-proxy` | keep | 2 | `GET /auth/me` · `POST /auth/forgot` |
| `sf-query` | keep | 7 | `GET /sf/{object}` · `GET /sf/{object}/pipeline` · `GET /sf/{object}/{id}` · `GET /sf/search` · `GET /sf/users` · `GET /sf/meta/{object}/picklists` · `GET /sf/meta/{object}/picklist/{field}` |
| `sf-update` | keep | 3 | `POST /sf/{object}` · `PATCH /sf/{object}/{id}` · `DELETE /sf/{object}/{id}` (501 today: omit) |
| `user-admin` | keep | 4 | `GET POST /admin/users` · `PATCH /admin/users/{id}` · `GET /admin/dealers` |
| `list-files` | keep | 2 | `GET /files/by-record/{recordId}` · `POST /projects/{recordId}/files/copy-to-solar` |
| `list-related-files` | keep | 1 | `GET /files/by-record/{recordId}/related` |
| `upload-file` | keep | 1 | `POST /files/by-record/{recordId}/upload` |
| `delete-file` | keep | 1 | `DELETE /files/by-id/{fileId}` |
| `dealer` | keep | 2 | `GET /dealer/customers` · `GET /dealer/customers/{id}` |
| `notify` | keep | 5 | `GET /notify/config` · `POST DELETE /notify/subscriptions` · `POST /notify/test` · `POST /webhooks/stage-change` |
| `comment-notify` | keep | 1 | `POST /webhooks/comment-mention` |
| `budget` | keep (solar module) | 1 | `POST /projects/{recordId}/budget/recalc` |
| `reports` | keep | 20 | `GET POST /reports` · `GET PATCH DELETE /reports/{id}` · `GET /reports/{id}/csv` · `GET /reports/{id}/run` · `GET PUT DELETE /reports/{id}/schedule` · `POST /reports/{id}/send-now` · `POST /reports/run` · `POST /reports/assist` · `POST /reports/csv` · `GET /reports/csv/{exportId}` · `GET /reports/catalog` · `GET /reports/recipients` · `GET /reports/types` · `GET /reports/values` · `GET /public/reports/download/{token}` |
| `service-public` | keep | 6 | `GET /public/estimates/{token}` · `POST /public/estimates/{token}/accept` · `POST /public/estimates/{token}/checkout` · `POST /public/estimates/{token}/decline` · `GET /public/reports/{token}` · `GET /public/photo-reports/{token}` |
| `service-board` | keep | 44 | `GET /service/board` · `GET PATCH /service/calls/{id}` · `POST /service/calls/{id}/cancel` · `GET POST /service/calls/{id}/clock` · `POST /service/calls/{id}/unschedule` · `POST /service/events` · `GET POST /service/jobs/{id}/calls` · `GET POST DELETE /service/jobs/{id}/photos` · `POST /service/jobs/{id}/photos/confirm` · `POST /service/jobs/{id}/photos/thumbs` · `GET /service/payroll` · `POST /service/payroll/day` · `PUT DELETE /service/payroll/outside` (dead since 2026-10-12: omit) · `GET /service/techs/locations` · `GET /service/tech/calls/{id}` · `POST /service/tech/calls/{id}/checklist` · `POST /service/tech/calls/{id}/notes` · `GET POST DELETE /service/tech/calls/{id}/photos` · `POST /service/tech/calls/{id}/photos/confirm` · `POST /service/tech/calls/{id}/status` · `GET /service/tech/customers` · `GET /service/tech/customers/{id}` · `GET /service/tech/day` · `POST /service/tech/day/start` · `POST /service/tech/day/end` · `POST /service/tech/day/note` · `GET /service/tech/estimates` · `GET /service/tech/estimates/{id}` · `GET /service/tech/jobs` · `GET /service/tech/jobs/{id}` · `GET /service/tech/jobs/{id}/files` · `GET /service/tech/jobs/{id}/photos` · `POST /service/tech/jobs/{id}/summary` · `GET /service/tech/price-book` · `GET /service/tech/schedule` · `GET /service/tech/timecard` |
| `service-estimate: core` | keep | 60 | `GET /service/address/suggest` · `GET /service/address/place/{placeId}` · `POST /service/customers` · `POST /service/estimates` · `GET PATCH /service/estimates/{id}` · `GET /service/estimates/{id}/activity` · `POST /service/estimates/{id}/add-template` · `POST /service/estimates/{id}/approve` · `POST /service/estimates/{id}/create-job` · `POST /service/estimates/{id}/decline` · `POST /service/estimates/{id}/lines` · `POST /service/estimates/{id}/lines/reorder` · `PATCH DELETE /service/estimates/{id}/lines/{lineId}` · `GET /service/estimates/{id}/pdf` · `GET /service/estimates/{id}/preview` · `POST /service/estimates/{id}/recalculate` · `POST /service/estimates/{id}/send` · `POST /service/estimates/{id}/unlock` · `GET /service/invoices/report` · `GET PATCH /service/invoices/{id}` · `POST /service/invoices/{id}/payments` · `GET /service/invoices/{id}/preview` · `POST /service/invoices/{id}/send` · `POST /service/invoices/{id}/void` · `POST /service/jobs` · `GET /service/jobs/{id}/activity` · `GET /service/jobs/{id}/costing` · `GET POST /service/jobs/{id}/invoice` · `GET POST /service/jobs/{id}/labor` · `POST /service/jobs/{id}/payments` · `GET PUT DELETE /service/jobs/{id}/photo-report` · `GET /service/jobs/{id}/photo-report/pdf` · `POST /service/jobs/{id}/photo-report/prepare` · `GET /service/jobs/{id}/photo-report/preview` · `GET /service/jobs/{id}/photo-report/renders/{renderId}` · `POST /service/jobs/{id}/photo-report/send` · `GET PUT /service/jobs/{id}/report` · `POST /service/jobs/{id}/report/prepare` · `GET /service/jobs/{id}/report/preview` · `POST /service/jobs/{id}/report/send` · `GET /service/jobs/{id}/street-view` · `POST /service/jobs/{id}/tax-zone` · `POST /service/labor/cost-rate` · `POST /service/labor/default-rate` · `GET /service/labor/rates` · `POST /service/price-book-items` · `PATCH /service/price-book-items/{id}` · `POST /service/price-book-items/{id}/deactivate` · `POST /service/price-book-items/{id}/new-version` · `GET /service/tax-zones` · `POST /service/tech/calls/{id}/estimate-lines` · `GET /service/tech/jobs/{id}/street-view` |
| `service-estimate: Stripe` | adapter | 6 | `POST /webhooks/stripe/{tenant}` · `GET /service/jobs/{id}/card` · `POST /service/jobs/{id}/card-link` · `POST /service/jobs/{id}/card-session` · `POST /service/jobs/{id}/charge` · `POST /service/invoices/{id}/charge` |
| `service-estimate: Service Club + SolarFax` | adapter | 15 | `GET /public/club/{tenant}/plans` · `GET /public/club/{tenant}/joined` · `POST /public/club/{tenant}/join` · `POST /public/club/{tenant}/manage` · `POST /public/club/{tenant}/request` · `POST /public/club/{tenant}/truck-roll` · `GET POST /service/club/memberships` · `POST /service/club/memberships/{id}/cancel` · `POST /service/club/memberships/{id}/solarfacts` · `GET /service/club/customers/{id}` · `GET /service/club/plans` · `PATCH /service/club/plans/{id}` · `GET /service/club/report` · `POST /service/estimates/{id}/apply-plan-discount` |
| `sms` | adapter | 5 | `GET POST /service/jobs/{id}/sms` · `GET /service/sms/unmatched` · `POST /sms/inbound` · `POST /sms/status` |
| `lead-intake` | adapter | 2 | `POST /webhooks/leads/tcd` · `POST /webhooks/leads/tcd/{token}` (becomes /webhooks/leads/{source}/{token}) |
| `acumatica-push` | adapter | 1 | `POST /acumatica/push` |
| `acumatica-budget-push` | drop (§7 Q9) | 2 | `POST /projects/{recordId}/budget/push` · `POST /projects/{recordId}/budget/attributes-sync` |
| `aurora-push` | drop | 2 | `POST /aurora/push` · `POST /customers/{recordId}/design-request/submit` |
| `aurora-webhook` | drop | 1 | `GET /webhooks/aurora/agreement-status` |
| `welcome-call` | drop | 2 | `POST /webhooks/retell` · `POST /welcome-call/orphan-match` |
| `download-file` | empty stub today: build it (§4.3) | 1 | `GET /files/by-id/{fileId}/download` |
| `acumatica-webhook` | drop (empty stub) | 1 | `POST /webhooks/acumatica` |
