# Sundial — CLAUDE.md

> This is the project constitution. Claude Code reads this file at the start of every session.
> It defines architecture, conventions, and standing instructions for the Sundial platform build.

---

## Project Overview

**Product Name:** Sundial
**Client:** Harmon Electric (Phoenix, AZ — established multi-department solar company)
**Vendor:** Constructive Operations LLC (Phoenix, AZ)
**Owner/Developer:** Tim Murphy — sole AI developer, non-professional coder. Claude Code is the co-developer.
**Repository Path:** `C:\Users\TimMurphy\Projects\harmon-crm`
**GitHub Repo (to be created):** `https://github.com/ConstructiveOps/harmon-crm` (working name)

Sundial is a single-tenant, custom-built operations platform for Harmon Electric covering four operational departments: residential solar, roofing, service operations, and commercial solar. It is built on Salesforce data infrastructure (no Salesforce user licenses for Harmon), integrated with Acumatica for accounting, and integrated with Nonstop Automation for marketing intake.

### Business Context

Harmon Electric is replacing Sunbase (their current CRM) and Housecall Pro (their service platform) with a unified custom-built solution. They are keeping Acumatica (accounting), Aurora Solar (design and proposals — for now), Dropbox (document storage, as a mirror), and Nonstop Automation (marketing/AI voice).

Harmon will **not have any Salesforce user licenses**. All Salesforce data access happens through a single integration user in Constructive Operations' existing Sales Cloud Enterprise org. Harmon users authenticate against Supabase and interact with Salesforce data exclusively through the Sundial portal UI. Tim handles all Salesforce administration, Flow development, report and dashboard creation, and ongoing platform configuration.

### Engagement Model

Constructive Operations provides:
1. **One-time build** of Sundial across three phases (fixed price per phase)
2. **Ongoing monthly subscription** per module with volume-based discounts when Harmon uses Constructive Operations for back-office operational services ($800/project)
3. **Future add-on services** (sold separately after platform adoption): AI after-hours intake, inbound/outbound call handling, marketing email campaigns, AI customer troubleshooting, additional automation

All third-party costs (Salesforce licenses, AWS, Supabase, Vercel, FullCalendar Premium, SMS messaging, email delivery, etc.) are absorbed by Constructive Operations as part of the subscription.

### Departments and Workstreams

| Department | Current Tools | Replacing With |
|-----------|--------------|----------------|
| Residential Solar | Sunbase | Sundial (Residential Solar module) |
| Roofing | Sunbase | Sundial (Roofing module) |
| Service Operations | Housecall Pro | Sundial (Service Operations module) |
| Commercial Solar | Sunbase | Sundial (Commercial Solar module) |
| Field Documentation | SiteCapture (basic plan) | Continue using SiteCapture; integrate later if plan supports API |
| Accounting | Acumatica | Keep — integrate via REST API |
| Design/Proposals | Aurora Solar | Keep — integrated (design-request push + agreement webhook). All Aurora integration runs on `Sundial_Customer__c`, never on a project object (D-047) |
| Marketing/Lead Capture | Nonstop Automation | Keep — integrate via webhooks |
| Document Storage | Dropbox | Keep as mirror — AWS S3 is primary, Dropbox receives copy-back for Harmon's ownership comfort |

---

## Architecture

### Tech Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Frontend | React + Vite | Portal UI |
| Styling | Tailwind CSS | Utility-first, dark/light mode |
| Hosting | Vercel | Frontend deployment from GitHub |
| Auth | Supabase Auth | Harmon user login |
| Portal DB | Supabase Postgres | Chat, notifications, user profiles, draft state, audit logs, file metadata, Salesforce data cache |
| Real-time | Supabase Realtime | Live chat, dispatch board updates, notifications, cache invalidation broadcasts |
| API Layer | AWS Lambda + API Gateway | Salesforce and Acumatica integration |
| Queue | AWS SQS | Outbound integration calls (Acumatica rate-limit handling), Dropbox sync retries |
| Event Routing | AWS EventBridge | Scheduled cache refreshes, batch operations, retry orchestration |
| CRM Data | Salesforce (Enterprise) | Source of truth for project, customer, service data |
| Accounting | Acumatica Cloud (2024 R1) | Integrated via REST API, single company. Also the source of the Service module's sales tax (D-083): zones / rates / categories copied daily, never corrected in Sundial |
| Primary File Storage | AWS S3 | Document storage, organized by Salesforce record ID |
| Salesforce-side File Access | XFiles Pro | Reads from the same S3 bucket so admin users see Sundial files inside Salesforce natively |
| Document Mirror | Dropbox (Harmon's existing) | Automated copy-back from S3 for data ownership |
| Lead Intake Routing | Zapier | Aurora and Roofr webhooks create Sundial records (handled by Tim, not in build scope) |
| Direct Lead Webhooks | `sundial-lead-intake` (D-077) | A vendor POSTs leads straight to us: `POST /webhooks/leads/{source}/{token}`, **the URL slug is the only credential** (constant-time vs Secrets Manager `sundial/lead-webhooks`, which also pins the tenant; wrong slug = bare empty 404; never in code or logs). First vendor The Cool Down (TCD), plus its 6 AM Arizona cohort CSV. Runbook `docs/integrations/tcd-leads.md` |
| Payments | Stripe | Service payments (D-072 amendment 8), Service Club subscriptions (D-073) |
| SMS | Twilio (under the hood, not branded in client docs) | Customer texting from the job page (`sundial-sms`, built 2026-09-15); appointment reminders next |
| Email | SendGrid or Salesforce email | Customer comms, automated notifications |
| AI (reports) | Anthropic API (Claude Sonnet, `@anthropic-ai/sdk`) | The report assistant (D-092): plain English → a validated report definition, never rows or SQL. One shared Constructive Ops key in `sundial/anthropic`; a per-tenant monthly and per-user daily turn budget in `private.app_config` |
| AI Voice | Retell.ai | **Welcome Call (built, D-054):** automated post-sale contract verification, triggered from Salesforce via one platform event over Event Relay/EventBridge; no portal UI. **Every write of its status / log is serialised per record and merged into a fresh read under a Supabase lock row (`lockedWelcomeCallUpdate`, `lib/record-lock.js`; 30 s wait → 409 / 503, never a stale write); a result's status only ever moves UP the precedence table (Verified > Verified - Exceptions > Refused > Failed - Max Attempts > Callback Requested > Call Answered - Incomplete > No Answer > Calling > Queued > Not Started; Callback Requested, Call Answered - Incomplete and No Answer are retryable — the dialer calls again, ≥ 5 attempts → Failed - Max Attempts — D-082 amendment 1, 2026-10-14); log entries sit in CALL-time order (`call_at=`)** — D-082, after two parallel sweep iterations erased a Verified result (2026-10-07). Also the engine for after-hours service intake — that one is still an add-on service, not built into the platform. |
| Scheduling Library (Phase 3) | FullCalendar Premium with Scheduler plugin | Drag-and-drop install scheduling board |
| Version Control | GitHub | Source code repository |

### Data Flow

```
Harmon user browser → Supabase Auth (JWT) → React app → API Gateway → Lambda
                                                                        ├── Reads: Supabase cache first, Salesforce on miss
                                                                        ├── Writes: Salesforce, then update cache + Realtime broadcast
                                                                        ├── Acumatica REST API (via SQS queue)
                                                                        ├── S3 (presigned URLs for file ops)
                                                                        ├── Dropbox API (copy-back sync)
                                                                        ├── Stripe API
                                                                        └── SMS provider

Inbound webhooks → API Gateway → Lambda → Salesforce (Acumatica payment events, SMS responses,
                                                     Stripe payment events, Aurora & Roofr via Zapier)

Salesforce Platform Events → Lambda (via EventBridge) → Update Supabase cache → Realtime broadcast
```

See `docs/caching-architecture.md` for the full cache pattern, `docs/file-storage.md` for the file storage architecture, and `docs/multi-client-deployment.md` for the multi-client deployment model.

### Reused Infrastructure from TAG Portal

Sundial leans on patterns and code from the TAG portal build where appropriate:

- Salesforce integration Lambda pattern (JSforce, integration user, JWT flow)
- Supabase auth and real-time chat infrastructure
- S3 presigned URL pattern for uploads
- React component library and Tailwind styling conventions
- Multi-section project detail UI pattern (adapted for Sundial's data model)
- Document checklist UI pattern (adapted for service photos and project documents)

### Key Differences from TAG Portal

- **Single tenant** — Harmon-only, no multi-tenant config, no subdomain resolution, no per-tenant branding logic
- **Four distinct operational departments** in one platform: residential solar, roofing, service, commercial solar
- **Bigger data model** with separate project objects per department (see schema doc)
- **Acumatica integration** as a major workstream (not present in TAG portal)
- **Mobile field tech experience** as a major workstream (PWA with offline capability)
- **GPS tracking and geofenced clock in/out** for service techs AND solar/roofing/commercial install crews
- **Drag-and-drop dispatch board** for service operations (FullCalendar-based, matching HCP capability)
- **Dual document storage** (AWS S3 primary, Dropbox mirror, XFiles Pro for Salesforce-native access)
- **Salesforce data caching in Supabase** to dramatically reduce SF API consumption (different pattern from TAG, which queried SF on every read)
- **Designed for multi-client deployment** — this Harmon build becomes the template for future Sundial clients

---

## Multi-Client Architecture

Sundial is designed from the start for multiple clients, even though Harmon is the first. The pattern is **shared backend, forked frontend**:

- **Shared:** Salesforce org, Sundial_* custom objects, Connected App, Lambda code, all third-party integrations
- **Forked per client:** React/Vite repo, Vercel deployment, Supabase project, branding, custom field configurations, module enablement

**As built (2026-09-29, D-078):** the deployed Lambdas and the Supabase project are shared by every tenant as well — a Supabase project per client was the plan, not what the code does (the project ref is a constant in `lib/supabase-auth.js`). A tenant is a `Sundial_Tenant__c` record plus per-slug blocks in Secrets Manager.

The Harmon repo (`harmon-crm`) evolves into the canonical `sundial-template` as the platform matures. New clients fork from the template, customize via `client-config.ts`, and only fork code when configuration cannot express what's needed.

**As built (D-025 amendment 1, 2026-10-09): `harmon-crm` IS the template** — there is no `sundial-template` repo. A fork is a copy of harmon-crm at a recorded commit; what it must contain is `docs/portal-feature-inventory.md`; what it does differently is its own `CLIENT_DIVERGENCE.md` (the `conops-demo` repo's is the model). The new-client checklist in `docs/multi-client-deployment.md` describes the code as built (one `Sundial_Tenant__c`, per-slug secret blocks, the portal origin in the CORS allowlist + Supabase Auth + the S3 bucket's CORS, a forked repo + Vercel project).

Target scale: under 10 clients in the first two years. If the count grows past that, we revisit toward a true multi-tenant single-frontend architecture.

Every Salesforce record carries a `Client__c` lookup. Every Lambda query enforces tenant filtering. This is a hard architectural rule. The tenant anchor is the dedicated `Sundial_Tenant__c` object (its `Name` holds the tenant slug, e.g. `harmon`); `Client__c` targets `Sundial_Tenant__c`.

**The primary-tenant rule (D-078, 2026-09-29, `lib/tenant-guard.js`).** Harmon predates per-tenant configuration, so everything that exists as ONE value is Harmon's. The primary tenant is `SUNDIAL_PRIMARY_TENANT` (default `harmon`); a missing slug is never the primary tenant. **The slug (`Sundial_Tenant__c.Name`) is load-bearing for integrations and fallbacks** (not for record isolation — that stays `Client__c`): never rename a tenant without setting `SUNDIAL_PRIMARY_TENANT` / re-keying its per-slug secret blocks.

- **A single-credential integration serves the primary tenant only** — Acumatica, Aurora, the Retell welcome call. Any other tenant is refused (`403 INTEGRATION_NOT_ENABLED`) before any read, write or external call, unless its slug is in that Lambda's `SUNDIAL_<NAME>_TENANTS`. A new single-credential integration gets the same first line: `integrationEnabled(name, identity.tenantSlug)` right after identity.
- **An un-keyed fallback serves the primary tenant only** — the shared texting line (the primary tenant and `defaultTenant` may send from it, nobody else), a flat `sundial/stripe` or `sundial/service-club` secret, `SERVICE_BRAND_NAME`. Never write `tenants[slug] ?? theOneValue`: a tenant with no entry is "not configured".
- **An address or a company name in an outbound message is the tenant's own** — `portalUrl` / `publicUrl` / `companyName` in its `sundial/brand` block, through `lib/tenant-settings.js`. `PORTAL_BASE_URL`, `SERVICE_PUBLIC_BASE_URL` and `SERVICE_BRAND_NAME` are the primary tenant's. No address → refuse (`PORTAL_URL_NOT_CONFIGURED`) or send without the link; never the primary tenant's.
- **One email = one login = one tenant** — the Supabase project is shared, so a login is never linked to user records in two tenants (`409 EMAIL_IN_USE_OTHER_TENANT`).
- **The primary tenant pays nothing for any of this** — no new secret read, Salesforce query or failure on its path. A lookup another tenant needs is skipped for the primary one. **One exception (D-078 am. 1, 2026-12-18):** the word for a service job (`jobNoun`, D-096) is read from `sundial/brand` for Harmon too, only where it is printed, through the five-minute brand cache; Harmon's name still never comes from the secret.

Full pattern documented in `docs/multi-client-deployment.md`.

---

## Salesforce Data Caching

The portal does not query Salesforce on every read. Doing so would exhaust the org's API budget and make the portal slow. Instead, Sundial caches Salesforce data in the per-client Supabase project:

- **Reads** hit Supabase cache first; Salesforce only on cache miss or staleness
- **Writes** go to Salesforce first; on success, update the cache and broadcast invalidation via Supabase Realtime
- **Out-of-band changes** (Salesforce Flows, Zapier writes, admin edits) fire Platform Events that Lambda consumes and propagates to the cache
- **Critical operations** (payments, scheduling commits, Acumatica writes) explicitly bypass cache and read fresh from Salesforce
- **Freshness is the sync job's health, not a per-row clock** (D-079, 2026-10-05, `lambdas/sundial-sf-query/freshness.js`): `sundial-cache-sync` runs every 5 min (customer, solar, job, estimate, servicecall, serviceinvoice) and every 30 min (the rest) and logs each run in `public.cache_sync_runs`; while an object's last ok run is within 3 × its interval, a cache row is fresh unless flagged `is_stale`, otherwise the old 10-minute TTL. A cached cross-object formula column is kept fresh by the sync's parent-modstamp OR — run `scripts/check-cache-formula-coverage.mjs` after adding one. List screens ask for `?fields=list` (`LIST_PROJECTION`; never the price book, whose edit modal saves the list row back)
- **A portal save writes the saved values into the cache row** (D-097, 2026-12-21, `lib/cache-write-through.js`): `sundial-sf-update` after a successful PATCH, for job / estimate / servicecall / customer (catalog sfField → column, `is_stale` stays true, `lastmodifieddate` = the save time for the three service objects), so dashboards and reports see it before the sync; refused values fall back to the flag, never a failed save. **Never the customer's sales `Stage__c`, never solar** (the stage push trigger). A job PATCH that really changes `Status__c` stamps `Status_Changed_At__c`. The board, the tech app and the estimate Lambda still only flag stale
- **The Sales page asks for counts and pages, never the whole object** (D-080, 2026-10-05): `GET /sf/customer/pipeline` (`sql/sundial_customer_pipeline.sql`, service role only — EXECUTE revoked from PUBLIC) for badges / stage columns / options; the list takes `f[col]` (repeat = any of, empty = blank), `not[col]` (null-safe) and `sort`. Two rules never to "simplify": the Service exclusion is `IS DISTINCT FROM` (most customers have a NULL type), and repeated query keys are read from `multiValueQueryStringParameters` (API Gateway keeps only the last in `queryStringParameters`)
  - **Solar and the Dashboard too** (D-080 amendment 1, 2026-10-06): `GET /sf/solar/pipeline` (`sql/sundial_solar_pipeline.sql`) gives the Solar page's stage / PM / rep counts and the Dashboard's `stats` in one call; objects come from the `PIPELINE` registry in `sundial-sf-query`. **The Dashboard's "Active" rule has one home**: `SOLAR_TERMINAL_STAGES` in `lib/stage-rules.js` (re-exported by `sundial-sf-query`), an EXACT list passed to the SQL as `p_terminal_stages` — never re-derived in the portal. D-092 (2026-11-10) replaced the old substring rule, which wrongly called "Inspection Completed" / "Go Back Items Complete" finished; the report assistant's glossary uses the same list

- **Search runs on trigram indexes** (2026-12-03, `sql/2026-12-03_search_speed.sql`): one `pg_trgm` GIN index per `SEARCH_FIELDS` column of the customer / solar / roofing / job / estimate caches, so `?q=` and `GET /sf/search` read only matching rows. **A search column added for those tables = a line in that file + a re-run** — its test fails until the list matches `SEARCH_FIELDS`

Estimated API call reduction: 80-95 percent compared to a no-cache design.

Full pattern, including cache table schemas, invalidation strategy, Platform Event integration, and always-fresh-from-Salesforce operation list, is in `docs/caching-architecture.md`.

---

## File Storage Architecture

Files for all Sundial records live in AWS S3, organized by Salesforce record ID. The same folder structure serves three access surfaces:

1. **Sundial portal** — Files tab on every record detail page with upload, download, search, and related-files navigation
2. **Salesforce + XFiles Pro** — Admin users see the same files natively inside Salesforce via XFiles Pro reading from the same S3 bucket
3. **Harmon's Dropbox** — Automated copy-back keeps a human-readable mirror for ownership comfort

S3 bucket: `sfsolproj` (shared with XFiles Pro). Sundial path format: `SUNDIAL/{sf_record_id}/{filename}`. The Salesforce record ID as folder name is the architectural keystone that makes XFiles Pro alignment work without sync logic.

File metadata (filename, uploader, upload date, category, size) lives in Supabase, not Salesforce, to avoid API consumption on file listings.

This is a deliberate move away from the URL-field-per-document pattern used in the TAG portal. Folder-per-record scales better and supports unlimited file categories without schema changes.

Full architecture, Lambda function specs, portal UI requirements, XFiles Pro configuration, and Dropbox sync details in `docs/file-storage.md`.

---

## Salesforce Data Model

Full schema lives in `docs/salesforce-schema.md`. This section is the high-level overview.

### Naming Convention

All Sundial custom objects use the `Sundial_` prefix (e.g., `Sundial_User__c`, `Sundial_Customer__c`).

### Core Custom Objects

| Object | Purpose |
|--------|---------|
| `Sundial_User__c` | Portal users with hierarchy field (Client, Dealer, Sales Manager, Sales Rep) and self-lookup parent |
| `Sundial_Customer__c` | Customer/address hub. Serves as Lead, Opportunity, and ongoing Customer record |
| `Sundial_Solar__c` | Residential solar projects |
| `Sundial_Roofing__c` | Roofing projects (residential or commercial roofing-only, or reroof component of solar projects) |
| `Sundial_Commercial__c` | Commercial solar projects |
| `Sundial_Estimate__c` | Service estimate — the quote **and** the living bill of work; can exist without a job; every job has exactly one (D-072) |
| `Sundial_Service_Job__c` | Service job (parent record for service work; was `Sundial_Service__c`). Bill-To lives here: one job = one payer |
| `Sundial_Service_Call__c` | One tech × one appointment on a job: clock in/out, GPS, notes, photos (was `Sundial_Service_Visit__c`) |
| `Sundial_Price_Book_Item__c` | Tenant-scoped, versioned price book (never edited in place once used — *Update* clones a new version with the same `Item_Code__c`) |
| `Sundial_Service_Line__c` | Junction: estimate × price-book item (+ quantity, price/cost snapshots, ad-hoc lines) |
| `Sundial_Service_Invoice__c` | One invoice per job (reissue = `-2`); amounts frozen from the estimate at billing |
| `Sundial_Service_Payment__c` | One row per deposit / payment / refund (Stripe PaymentIntent id = idempotency key) |
| `Sundial_Service_Plan__c` | The Service Club catalog per tenant (D-073): plans, prices, Stripe ids, member discount, entitlements |
| `Sundial_Membership__c` | One row per customer × plan × Stripe subscription (D-073); `Stripe_Subscription_Id__c` = idempotency key |
| `Sundial_PO__c` | Purchase orders mirrored to Acumatica (service work orders first, D-099) |
| `Sundial_PO_Line__c` | One line of a PO (D-099) |
| `Sundial_PO_Credit__c` | Credit and return tracking against POs (solves the Acumatica gap) |
| `Sundial_Dealer__c` | A selling organization within a tenant (D-064); deals get `Dealer__c` from their rep. Carries the dealer's terms: redlines, internal flag, Acumatica vendor (D-085) |

### Sundial_Solar__c is at the 500-field cap (D-090, 2026-11-04)

Salesforce caps an Enterprise object at 500 custom fields, and Solar hit it. 24 unused fields were deleted (`salesforce/solar-field-cleanup-2026-11/`; audit `docs/audits/solar-fields-2026-11.md`, re-run with `node scripts/audit-solar-fields.mjs`). **To delete a field, take its references out and deploy them first, then delete it in Salesforce, then drop its cache column.** A field leaves the portal by leaving the sheets (`scripts/remove-sheet-fields.mjs`) and regenerating, never by hand-editing a generated config. The report catalog keeps any field that still has a cache column, so regenerate it after the drop.

### Dealer terms (D-085, 2026-10-22, package `salesforce/v9-dealer-terms/`)

**For a deal created on/after 2026-09-04 (the Customer's `CreatedDate`, both objects), the commission redline is the dealer's:** `Dealer__r.Redline_LightReach_PPW__c` when Customer `Financing_Partner__c = "Lightreach"`, else `Dealer__r.Redline_PPW__c`; a linked Solar record takes its Customer's redline. No dealer or a blank rate ⇒ blank, never a default. **The legacy sales-company picklists (`Sales_Company__c` / `Dealer_Name__c` on Customer, `Sales_Company_Harmon_Solar_or_Third__c` on Solar) are read only for records created before that date and are never consulted for later ones** — not as a fallback. `Acumatica_Vendor_ID__c` on the dealer is the commission-PO vendor (set by Constructive Ops; seeded by `scripts/backfill-dealer-terms.mjs`). **The backend follows ONE rule, `lib/dealer-terms.js` `resolveDealerTerms` (D-085 am. 1): `Dealer__c` set → the dealer's `Is_Internal__c` / `Acumatica_Vendor_ID__c` / `Name`; else created before 2026-09-04 → the picklist; else refused `DEALER_MISSING`** — the budget line (`sundial-budget`), the PO vendor (`sundial-acumatica-commission-po`, which also GETs the Vendor in Acumatica before every create: `vendor_not_in_acumatica`) and `SALESPERSO` all call it; a new reader of internal/external, vendor or the selling company's name must too, and SELECT `dealerTermsFieldNames()`. A rep-less Create Project carries the Customer's dealer (`sundial-sf-update`); Aurora auto-creates resolve the partner to a dealer (exact Name, then `dealer-aliases.csv` via the generated `lib/dealer-aliases.js`).

**Updating a commission PO (D-057 am. 1 + 2, 2026-10-23):** **the engine never overwrites a PO amount that differs from what Sundial last wrote** (`Commission_PO_M{n}_Amount__c`) — live = ruled → `reconciled` (adopt, status back), else `manually_set` (adopt, no write, marker in `Commission_PO_Error__c` read back next run; `Manually Set` shows `Frozen` until the picklist value is deployed). A PO is frozen off `Open`/`On Hold` **or with anything received on its line**; a frozen M1 makes **M2 = commission − M1's live amount**. Open POs are edited Hold → amount → release only behind **`HOLD_UPDATE_GATE` (closed until the sandbox proof, runbook Step 10)**; Hold is a field, there is no PurchaseOrder hold action. A Failed record is cleared with `scripts/reconcile-commission-pos.mjs` (budget-push `{ reconcilePos: true }`, never an Acumatica write), not a re-push. `SUNDIAL_ACUMATICA_SECRET_NAME` points a **script** at a sandbox secret — never set it on a Lambda (D-058 am. 1).

**The dealer shell reads one record per customer (dealer module step 3, 2026-10-23, `lambdas/sundial-dealer`):** `GET /dealer/customers[/{id}]`, action `dealer.read` (tenant / dealer / own, always on). Rows are `rowFilter("customer")` only; the customer's solar is read THROUGH it (by `Sundial_Customer__c`, never its own `Dealer__c` / `Sales_Rep__c` — D-086) and the most recently created one leads; fields from the manifests through the same code as `?full=true` (`lib/full-read.js`, `lib/cache-read.js`). Where a deal is on the one Customer → Solar path is `lib/dealer-journey.js` alone. The list reads `sql/sundial_dealer_customer_view.sql` — **re-run that file after adding a column to `sundial_customer_cache`**, or the dealer list will not carry it.

### Snapshot Pattern

When a project record is created, customer name, address, primary phone, and primary email are snapshot-copied from `Sundial_Customer__c` onto the project record itself. The lookup to `Sundial_Customer__c` remains for current-state queries, while the snapshot fields preserve historical accuracy if the Customer record later changes (new owner at the address, person moves, etc.). Applies to all four project objects.

### Standard Objects in Use

| Standard Object | Usage |
|----------------|-------|
| `Asset` | Installed solar systems and equipment, linked to `Sundial_Customer__c` via custom lookup |
| `Pricebook2` / `Product2` / `PricebookEntry` | Service price book (matching the HCP feature Harmon values) |

### Sundial_Solar__c ↔ Solar_Project__c Mirror

When a Sundial residential solar project is handed to Constructive Operations for back-office services, a Salesforce Flow mirrors the relevant data into the existing `Solar_Project__c` object (used by Constructive Operations' internal team). Mirror is via Flow so that Sundial functions whether or not the project is handled by Constructive. Source-of-truth rules are field-by-field (see `docs/salesforce-schema.md`).

### Salesforce Org Architecture

Harmon does not get Salesforce user licenses. All access goes through:

- Tim's named user license (admin, dev, support)
- One **Sundial Integration User** (API-only license) for all portal-to-SF traffic

Data isolation between Harmon and other Constructive clients is handled via:

- A `Client__c` lookup field on all relevant Sundial records
- **Org-wide default Public Read/Write (internal), Private (external) on every `Sundial_*` object** (decided 2026-09-18, `salesforce/pricebook-import/README.md` → Sharing). Salesforce sharing is inert for Sundial: one integration user serves every session and every access decision is `lib/access.js` by tenant scope (D-064). A Private OWD only hides admin-created rows (DataLoader imports, Flows) from the integration user. The `.object` files and both generators declare `<sharingModel>ReadWrite</sharingModel>` so a redeploy cannot flip it back
- Integration user owns the records the portal creates; Tim maintains the org

---

## Acumatica Integration

### Key Constraints

- **Acumatica Cloud, 2024 R1** (upgrade in progress as of discovery)
- **Construction Edition** with Project Accounting, Inventory, PO, Payroll, Banking, Finance modules active
- **Single company** (no multi-entity routing)
- **Concurrent API call limit** — exact number TBD. Workaround: schedule API calls to avoid concurrency with other Harmon integrations
- **Minimal customizations**: few custom inquiries, one custom PO field
- **Volume**: ~275 AR/month, ~300 AP/month, ~250 POs/month, ~70 new customers/month

### Integration Architecture

Queue-based, asynchronous-first design:

1. Salesforce events (Flow, Platform Events) push job messages to AWS SQS
2. Consumer Lambda pulls from SQS at configurable concurrency
3. Consumer makes Acumatica REST API call with exponential backoff on rate-limit errors
4. Permanent failures route to Dead Letter Queue with alerts
5. Inbound webhooks from Acumatica via generic inquiries trigger Lambda → Salesforce writeback

### Integration Scope

**Salesforce → Acumatica:**
- Customer creation (with existence check)
- Project creation from Acumatica templates (residential vs commercial)
- Initial PO creation (template-driven)
- Ad-hoc PO creation (PM-initiated from portal)
- AR Invoice triggering (residential vs commercial patterns)
- Vendor creation

**The Acumatica project's Description is its own field** (2026-10-16): `Sundial_Customer__c.Acumatica_Project_Description__c`, composed by Tim's Flow (`Name - Utility Partner Type`) and read by `sundial-acumatica-push`. **`Description__c` is the Service intake's "Tell us more about your issue"** — a person's words; no Flow, Lambda or import may compose into it (the Flow did, and rewrote Harmon's intake notes on every save until the field was split).

**Acumatica → Salesforce:**
- Payment received events
- Vendor bill status updates
- PO status updates
- Project closeout signals

### Differentiator Features (Pain-Point Solutions)

- **PO credit tracking** — `Sundial_PO_Credit__c` solves the Acumatica gap
- **Cash-basis sales tax reporting** — replicate the manual custom inquiry as a Salesforce report (if data crosses our integration set)

---

## Service Operations Module

### Replacing Housecall Pro Completely

Harmon currently runs 7 service techs on HCP Max (15 seats, ~150-230 tickets/month). The HCP scheduler is a real dispatch board (FullCalendar-based with drag-and-drop, proportional time blocks, edge-drag resize, multi-tech timeline, travel-time suggestions, real-time GPS map). Sundial must match this capability or the service team will revolt.

### Service Object Architecture (v2 — D-072, 2026-09-09; full model in `docs/service-data-model.md`)

- **Seven objects:** `Sundial_Estimate__c` (EST-#) → `Sundial_Service_Job__c` (SVC-#, was `Sundial_Service__c`) → `Sundial_Service_Call__c` (SC-#, was `Sundial_Service_Visit__c`); `Sundial_Service_Line__c` hangs off the **estimate** and points at a versioned `Sundial_Price_Book_Item__c`; `Sundial_Service_Invoice__c` (one per job) and `Sundial_Service_Payment__c` (one per money event) hang off the job. No Asset object (D-065.1).
- **Rules the code enforces, never bypass them:** (1) an estimate can exist without a job, a job never without an estimate — quick-create makes both; (2) lines live on the estimate only — the job's money fields are cross-object formulas; (3) one job = one payer — Bill-To on the job, a second payer is a second job; (4) price-book items are never deleted and never edited in place once a line references them — *Update* = clone with the same `Item_Code__c`, old version `Is_Active__c = false`, exactly one active version per code (Lambda-enforced); lines snapshot price/cost/description at add time regardless; (5) nothing blocks scheduling/sending/invoicing on another record's state — restrictions are per-tenant validation rules added only on request.
- **Money math runs in the estimate Lambda** (kind subtotals → scoped discount → hidden markup → tax → total → deposit) and is stored; a nightly reconcile catches drift. **Time** roll-ups (service call → job) run on the Flow. Estimate versions = append-only `Version_Log__c` JSON + a PDF per send (`SUNDIAL/{estimateId}/estimate-v{n}.pdf`, rendered by `lib/estimate-pdf.js` from the SAME document model as the hosted page — `buildEstimateModel()` in `lib/estimate-document.js` decides what is shown, the two painters only draw it; D-072 amendment 3); templates are estimates with `Is_Template__c`.
- **The hosted estimate page is the payment link** (accept + Stripe SetupIntent/deposit at the bottom). Customers get receipt + photo job report; partners get the invoice document.
- `Sundial_Service_Call__c` is also used for non-service field work (solar/roofing/commercial visits) via `Visit_Type__c` plus optional project lookups (D-027). Files and photos use the Solar module's S3 pattern unchanged (`sfsolproj/SUNDIAL/{jobId}/…`, photos in the `photos/{serviceCallId}/` subfolder, XFiles Pro reads the same prefix, nothing stored in Salesforce); per-photo flags ride on the existing Supabase `sundial_file_metadata` row; photos default internal until flagged customer-visible.
- **Every project-creating popup does customer select-or-create** (D-072 amendment): New Estimate / New Job — and New Roofing / New Commercial when built — search the customer hub first, or create the customer from the basics in the same request; never send the user to Sales to make a customer. The module silently tags `Sundial_Customer__c.Requested_Project_Types__c` **and `Customer_Type__c`** with its value (`Service`, `Roofing`, `Commercial`): set on a new customer, union-added on an existing one. Soft duplicate guard (email / phone / street+zip) before any create; reuse the `POST /sf/customer` validation path.
- **Every service write lands in the activity tracker** (D-072 amendment 2): `sundial_service_activity` in Supabase — event, actor, timestamp, old → new — written best-effort *after* the Salesforce write by `sundial-service-estimate` and `sundial-sf-update` through `lib/service-activity.js`; never a reason to fail the user's action. Keyed by job **and** estimate (pre-job history is re-keyed at Create Job). Lines are editable after they are added (the line is the office's snapshot); a money-affecting edit to an Approved line drops it to Proposed.
- **The dispatch board is always fresh and the job's status follows its calls** (D-072 amendment 4): `sundial-service-board` reads and writes Salesforce directly (no cache on the scheduling path), every move carries `baseModstamp` and a stale one is a 409, and scheduling / progressing / cancelling calls moves the job's `Status__c` through exactly one rule table — `lib/job-status.js` `nextJobStatus`, called by the board's `settleJobStatus` and by the notify sweep's **day-of** move (Scheduled → In Progress on the call's local day, `DAY_OF_HOUR`; D-074 am. 2) — never decided anywhere else (D-072 am. 15, 2026-10-22: unschedule / cancel from In Progress too; a call moved off today puts an In Progress job back to Scheduled only if nobody clocked in; the full table is `docs/service-workflows.md` §2a). A call's window and status are written only by the board's routes — the generic `PATCH /sf/servicecall` refuses them (`CALL_SCHEDULE_READ_ONLY`). Techs = the users ticked **On Dispatch Board** in Manage Users, in their Dispatch Board Order (2026-09-30, `Sundial_User__c.Dispatch_Board__c` / `Dispatch_Order__c`, package `salesforce/dispatch-board-2026-09-30`) — independent of the access level, so an Admin field manager stays a column and a placeholder "Subcontractors" user can be one; while nobody is ticked, users marked Technician or in the Service department. FullCalendar Premium is the later front-end upgrade on the same API.
- **Money is settled in one function, inside the estimate Lambda** (D-072 amendment 5): `invoice.js` issues the job's one live invoice (the estimate's lines frozen; the estimate goes `Invoiced` and locks — the office may reopen it through `POST /service/estimates/{id}/unlock`, 2026-09-30, which first keeps a PDF of the live invoice in the job's Files and never touches the invoice itself), records manual payments, sends, voids. `settleMoney()` alone writes `Paid_Amount__c` / invoice status / `Paid_At__c` and the job's `Payment_Status__c` and `Invoiced ↔ Paid` status — no roll-up Flow, and never anywhere else. Void unhooks payments (keeps them on the job) so the `-2` reissue picks them up. **A check / ACH deposit before the invoice is a job-level row too** (D-072 am. 16, 2026-10-27): `POST /service/jobs/{id}/payments` writes the same unattached `Deposit` row a card deposit is (no card method, `409 INVOICE_EXISTS` once a live invoice exists), stamps the estimate `Deposit_Paid_At__c` when the deposit is covered, and issue adopts it — never issue-then-void to hold money. Action `service.invoice.write`. Stripe rows will arrive by webhook keyed on `Stripe_Payment_Intent_Id__c` and go through the same settle.
- **Street View is fetched once, server-side** (amendment 5): key in Secrets Manager `sundial/google-maps`, still cached at `SUNDIAL/{jobId}/street-view.jpg`, remembered on the job. Never a browser key.
- **Labor is billed per call, opt-in, or not at all** (D-072 amendment 6): `Billable_to_Customer__c` on a Complete call turns its clocked time (rounded UP to the quarter hour, at the call's rate else the tech's `Hourly_Bill_Rate__c`) into exactly one `Source__c = Time` Labor line on the estimate; off means nothing about hours reaches the estimate or invoice. `labor.js` owns the decision in one request and deletes the line when the call is switched off. Never add hours to an invoice any other way.
- **An event is a call with no job** (2026-10-01, Harmon): `Visit_Type__c = Event`, `Event_Name__c` / `Event_Details__c` (`salesforce/service-events-2026-10-01`), one call per attending tech from `POST /service/events` (the board's **New event**). It wears the job's clothes everywhere — `jobNumber "Event"`, the name as the customer — so the board, the phone, the clock and payroll carry it with no second object and no special path; no checklist, no photos, no customer email. **Cancelled calls are off the board** (same day). **The office never emails by accident:** the schedule / reschedule email boxes are off until ticked, and a drag on the board never sends `notifyCustomer`.
- **A call can be `Unscheduled`** (amendment 6): created "schedule later", it waits in the dispatch tray as its own card; giving it a start is a PATCH that moves it to Scheduled. Job status does not move until then. A scheduled call goes back there through `POST /service/calls/{id}/unschedule` (2026-09-29: window cleared, tech kept, the job settles like a cancel) — never by nulling the window in a PATCH.
- **Customer texting is `sundial-sms`** (amendment 6): Twilio on Constructive Ops' account; the *number* is per tenant in Secrets Manager `sundial/twilio` (`tenantNumbers[slug]`, else the shared line; `defaultTenant` routes inbound on the shared line) — never a tenant's number in code. Rows in Supabase `sundial_sms_messages`, browser access revoked. The two webhooks are gated only by Twilio's request signature, constant-time, failing closed. A reply goes to the conversation we started first, the phone snapshot second, and is never dropped. Action `service.sms.send`. Runbook `docs/integrations/sms-twilio.md`.
- **The technician app is `/tech` inside the portal** (D-072 amendment 7, `docs/pwa-architecture.md`): a Technician login has scope `tech` and ONE action, `service.tech.self` — the `/service/tech/*` routes in `sundial-service-board/tech.js` (+ `estimate-lines` in the estimate Lambda) are everything a tech can reach; a call that is not theirs is a 404. **Online-first with a queue**: the phone sends now, else queues the tap with its own time and id, replays in order, and the server treats the id as idempotent — never make a tech route non-idempotent. **The clock is an append-only log** (`Clock_Intervals__c`): the app appends, the office corrects on the board (`POST /service/calls/{id}/clock`, 2026-09-17 — every correction stamped with who / when / why, a removed interval kept and flagged, never a hand-typed actual); `Actual_Start/End__c` and `Duration_Minutes__c` are derived from it, by the phone's taps, the board's status menu and the correction alike. **Completion is gated by the checklist on the server.** **One call on the clock at a time** (2026-09-30): On my way / Clock in are refused with `409 CLOCKED_IN_ELSEWHERE` while the tech has another call In Progress with an open interval — a block, not a warning, at Harmon's request; the phone greys the buttons from `onTheClock` on the call read. **The geofence is a tag, never a gate.** Every customer text — the office's and the tech's "on my way" — goes through `lib/sms-send.js`. **Reads are wider than writes** (addendum 2026-09-16): `service.tech.read` gives a tech the whole Service module read-only (jobs / estimates / customers lists and records, the job's texts and activity) and `sql/sundial_access_p10_tech_scope.sql` teaches the comments RLS the `tech` scope so the tech app reuses the office's `CommunicationsPanel` — never a second write path into `comments`. **Photos are one folder per job** (2026-09-18): `SUNDIAL/{jobId}/photos/{callId}/…` from the phone, `SUNDIAL/{jobId}/photos/…` from the office's job page; every reader (`GET /service/jobs/{id}/photos`, `GET /service/tech/jobs/{id}/photos`) gets the whole folder grouped by call, and the tech app reads the job's Files too (`GET /service/tech/jobs/{id}/files`) — tech reads of files stay on the board Lambda under `service.tech.read`, never by widening `canReadObject`.
- **Payments are Stripe Checkout + a signed webhook into `settleMoney`** (D-072 amendment 8, `docs/integrations/stripe.md`): the customer pays on Stripe's page (`POST /public/estimates/{token}/checkout` — the step offered is re-derived on the server), Stripe reports through `POST /webhooks/stripe/{tenant}` (signature-gated, fail closed, tenant = the URL's slug), and every event lands as a Payment row keyed on the PaymentIntent id and a `sundial_stripe_events` ledger row keyed on the event id — look before you write, always. Keys per tenant in Secrets Manager `sundial/stripe`, read only through `lib/stripe.js`; never a card number, a publishable key or Stripe.js in the browser. Money that arrives before its job (a deposit at approval) is **deferred** and landed by Create Job — a webhook never creates a job. The office's off-session charge writes its Pending row BEFORE confirming. Refunds happen in the Stripe dashboard and are mirrored.
- **The Service Club is rows + Stripe subscriptions + the same webhook** (D-073, 2026-09-18, `docs/integrations/service-club.md`): the catalog is `Sundial_Service_Plan__c` per tenant (the seed script derives the Stripe Products / Prices from it; a price change is a new Price, never an edit), a membership is a `Sundial_Membership__c` row **born only from Sundial's own join** (Pending → Active when Stripe's subscription Checkout completes; a subscription event that names no row we know is `ignored`, never a create), `Sundial_Customer__c.Active_Membership__c` points at the one live row, and money moves only in Stripe (cancel goes through Stripe, the webhook confirms; the office sends a join link, never types a card). The public pages are `/public/club/{tenant}/…` in `club.js` inside the estimate Lambda (they reuse its customer / estimate / job creation), the **SolarFax hand-off is their API through `lib/solarfacts.js` only** (D-073 amendment 1: activation → create the member + SolarFax emails the connect invite; `customer.subscription.deleted` → `disconnect`; Past Due never disconnects), credentials + the team email per tenant in Secrets Manager `sundial/service-club`, and a member's new estimate carries the plan's discount in the estimate's own discount fields (`Discount_Source__c = Service Plan`). Actions `service.club.read` / `service.club.write`.
- **A Complete call's notes roll up onto the job, in the Lambda, one block per call** (D-072 amendment 9, 2026-09-19, `sundial-service-board/job-notes.js`): work notes → `Notes_for_Summary__c`, private notes → `Notes_From_Service_Calls__c`, headed by the call number so a later edit replaces the block; nothing before completion; never a Flow. `Customer_Type__c` (Solar / Roofing / Commercial / Service) is set like `Requested_Project_Types__c`: Sales defaults Solar, the Service module sets / adds Service.
- **The customer's job report + receipt is one document, built by the office section by section, stored on the job, sent with a button** (D-072 amendment 10, 2026-09-19, `sundial-service-estimate/report.js`, `lib/job-report-document.js` + `lib/job-report-pdf.js`): `Report_Sections__c` JSON (photo on the job + caption, text-only allowed), the header merges the customer / job details and `Customer_Summary__c`, the receipt is `buildInvoiceModel`'s rows and is left out for a partner payer; editable after sending, re-sent as often as needed (`job-report-{n}.pdf` per send, one token for the life of the report); the customer page is `GET /public/reports/{token}` / portal `/report/{token}`. Nothing sends itself.
- **The photo report is Housecall Pro's — a cover, then sections of many photos — beside the job report, in Supabase, and its PDF always holds every photo** (D-072 amendment 17, 2026-11-05, `sundial-service-estimate/photo-report.js`, `lib/photo-report-document.js` + `lib/photo-report-pdf.js`): one `sundial_job_photo_reports` row per job (service role only; `sent_report` = what the customer's link shows), validated only by `normalizePhotoReport` (≤60 sections, ≤300 photos, JPEG / PNG under `SUNDIAL/{jobId}/photos/`). The PDF embeds ONLY the shrunk copies in the job report's own `_cache/report-images` cache and is never made with a photo missing — no placeholder; send / download prepare first and, past what fits in 29 s (uncached photos, or > 60), queue a render the Lambda runs by invoking itself (the CSV pattern; `sundial_job_photo_report_renders`, the portal polls), and **nothing is emailed or texted before the PDF exists**. Header: the customer's name + service address when the customer pays, the service address alone otherwise; "Photo report for {address}". Recipients = the bill-to party (`lib/send-to.js`); attached ≤ 20 MB, linked always, link text not URLs. Never stamps `Report_Sent_to_Customer__c`; the old report's code, routes and fields are untouched until it is retired.
- **Notifications go through one notifier, to a bell, an open tab and the person's phones** (D-074, 2026-09-21, `lib/notify.js`, `docs/integrations/push-notifications.md`): a Lambda that has something to tell a person calls `notifier.toUsers / toOffice / toProfile` — a row in Supabase `sundial_notifications` (the bell, read by the browser under RLS on `profile_id = auth.uid()`), a broadcast on `user:{profile_id}:notify`, and Web Push (`web-push`, VAPID pair in Secrets Manager `sundial/push`, subscriptions written only by `sundial-notify` from the verified JWT). Recipients are auth uuids; a `Sundial_User__c` id is translated through `profiles.sundial_user_id`. Techs hear schedule changes, reminders (the `sundial-notify` sweep, EventBridge every 5 min), customer texts on today's job, mentions; the office hears tech activity (never "on my way"), money, **customer approvals & declines** (`customer_approval`, its own switch since D-074 am. 4, 2026-12-08), customer messages, mentions — each switchable off in `user_preferences.notify_prefs` (a missing key is ON). **Two opt-in Service switches** (D-074 am. 5, 2026-12-15): `service_new_intake` and `service_new_customer` start ON only for the Service department's Admin / Manager / Executive and OFF for the rest of the office (`notifier.toAudience`; `GET /notify/config` returns each caller's `defaults` — the portal never derives them). Every emitter names a `dedupeKey`; the unique `(profile_id, dedupe_key)` is what keeps a replay silent. **Dealers and reps hear every stage change of their deal and nobody else does** (D-074 am. 3, 2026-10-26): the hook is a trigger on `sundial_customer_cache` / `sundial_solar_cache` (`sql/sundial_stage_notify.sql`, pg_net → `POST /webhooks/stage-change` in `sundial-notify` `stage.js`, `X-Sundial-Stage-Secret` = `sundial/stage-notify`, fail closed) because the cache is where every path lands — never an emitter in a write Lambda; recipients = the rep (own / dealer scope only) + the dealer's `dealer`-scope profiles, a solar falling back to its customer's; category `stage`, `DEALER_CATEGORIES`, push `app: 'dealer'`. **Delete `private.app_config` `stage_notify_url` before a bulk stage change or a solar-cache rebuild.** Best-effort, never a reason to fail the write; never log a title, a body, an endpoint or a key. Action `notify.self`.
- **The Google key stays on the server, for address lookup too** (2026-09-22, `sundial-service-estimate/address.js`): the Service module's customer create gets Google Places suggestions through `GET /service/address/suggest` / `GET /service/address/place/{placeId}` with the key from Secrets Manager `sundial/google-maps` (Places API (New) enabled on it), one Google session per address entry, never a key or Google's widget in the browser. **Every SES attachment declares `ContentTransferEncoding: BASE64`** (`lib/email.js`) — SES's real default is 7-bit and a PDF sent without it arrives unreadable.
- **The Customer is the Service module's pre-estimate record, in its own view** (D-075, 2026-09-23, `docs/service-customer-layout.md`): `/service/customers` lists the customers whose `Customer_Type__c` includes `Service` (`GET /sf/customer … &op=includes`), as a table or a board by **`Service_Stage__c`** — the Service pipeline's OWN field (New → … → Resolved / Closed; `Stage__c` stays the solar sales pipeline, `Status__c` stays the hub lifecycle), with `Service_Request_Type__c`, `Service_Resolution__c`, `Service_Resolved_Date__c` (package `salesforce/service-customer-2026-09-23/`). The page is the SAME record the Sales page edits (same full read, PATCH, edit engine, Files, Comments) with the Service subset of fields; Create Estimate / Create Job pre-pick the customer; `POST /service/customers` is the standalone New Customer / Add to Service (select-or-create + `Service_Stage__c = New`, never overwriting a stage). Assigned To (`Assigned_To__c`) is shown as a NAME joined from the user list, never an id. Reminders are Tim's Flows, never the portal. **A customer tagged Service and nothing else is not in the Sales pipeline** (2026-09-28): `/customers` filters them out (`isServiceOnly`) — the HCP import's 7,400 service customers buried Sales's real leads under the render cap.
- **A tenant's word for a service job is `jobNoun` in `sundial/brand`** (D-096, 2026-12-18; Harmon "Work Order", "Job" when blank): documents, customer emails / texts, notifications, the error messages the portal shows, report and `service.*` dashboard labels — all through `lib/job-noun.js` (`jobWords`, `relabelServiceJob`, `relabelServiceWidget`), never a hard-coded "job" in a new sentence a person reads. Display text only: no API name, route, key, file name or Files category changes; solar "job" text never goes through it. Salesforce's labels for `Sundial_Service_Job__c` are org-wide "Work Order".
- **The brand on every customer document comes from Secrets Manager `sundial/brand`** (2026-09-24, `lib/brand.js`): per tenant slug — logo (`logoUrl`, shown on the hosted page, embedded in the PDF), identity lines, and the footer's **Terms & Conditions** and **Solar Service Club** links with their copy — on the estimate, invoice and job report alike. One `brandBlock()` feeds the three builders; never a logo, a URL or a blurb in code.
- **The payer is a Customer record; the three documents share Harmon's HCP layout** (D-081, 2026-10-07, `lib/bill-to.js`, `lib/customer-name.js`, `lib/document-html.js` + `lib/document-pdf.js`): `Bill_To_Type__c` says what KIND of payer, **`Bill_To_Customer__c`** (→ `Sundial_Customer__c`, usually `Is_Company__c` with `Company_Name__c`) says WHO — null for type Customer, **required otherwise** (`400 BILL_TO_CUSTOMER_REQUIRED`), tenant-scoped; **`Bill_To_Name__c` is derived** by `resolveBillTo` on both job write paths (estimate Lambda create, `sundial-sf-update` job PATCH) and never accepted from a caller. A customer's name is `customerDisplayName()` everywhere (company name for a company, else First + Last, else `Name`) — the portal's TS copy and the cache's generated `display_name_sort` are pinned to `lib/customer-name.fixtures.json`. Issue snapshots `Bill_To_Customer__c` / `Bill_To_Name__c` / `Bill_To_Address__c` on the invoice (reissue re-snapshots, void never rewrites); that record's `Acumatica_Customer_ID__c` is what the future invoice push uses. The invoice / estimate / job report print the logo with **`brand.companyName` under it**, the payer top-left with no label, a meta box (PAYMENT TERMS = `brand.paymentTerms`, "Upon receipt" when blank; AMOUNT DUE), SERVICE ADDRESS only when someone other than the homeowner pays, CONTACT US, and `name | license · websiteUrl · n of N` on every page — decide what is shown in the builders, draw it only in the two frame files. A payer's rename does not flow back to its jobs (accepted).
- **What is active is a checkbox, and the lists hide the rest** (2026-10-02, Harmon): `Archived__c` on `Sundial_Customer__c` / `Sundial_Estimate__c` / `Sundial_Service_Job__c` (a Setup field, no package; cache column `archived`, `sql/2026-10-02_archived.sql`). Every Service list and board hides archived rows until **Show archived**; search never hides them; Archive / Unarchive on the record pages; a popup that reuses an archived customer un-archives it. **A blank `Service_Stage__c` is not an open request** — the Customers "Open" view is stage set and not Resolved / Closed; "No stage" is its own filter. The HCP import sets the flag from HCP's signals (`lib/hcp-disposition.js`: cancelled / paid / tagged-invoiced / abandoned jobs, converted / closed / stale estimates, **every job-less customer — Harmon opens Sundial with zero Leads / Opportunities on the Service list** — and households with jobs but nothing open and nothing in 90 days; never a linked Sales record) and gives an open lead the stage its `pipeline_status` means. Nothing in Sundial archives a record on its own.
- **Intake is eight questions on every popup; three intake bells** (2026-10-02, Harmon; D-074 am. 5, 2026-12-15): New Customer / New Estimate / New Job open on **Existing customer** and ask the intake questions under the customer block (`INTAKE_FIELDS` in `config/service-customer-config.ts` — `System_Ownership__c`, `Property_Type__c`, `Existing_Harmon_System__c`, `Inverter_Manufacturer__c`, `Type_of_Service__c`, `Description__c`, `Next_Step__c`, `Service_Club_Interest__c`, every picklist the org's own), sent as `intake` and written on the customer whether created or picked; the customer page shows them on the **Intake** tab. `lib/service-intake-alerts.js`: **"New Service intakes"** (`service_new_intake`, switchable) — a popup / Add to Service request that WROTE at least one intake answer, plus the website call-me and online booking (never the answers already on file, never a customer-page edit); **a partner work order never rings either bell** (D-074 am. 6, 2026-12-17: the job's / estimate's `Bill_To_Type__c` set and not Customer — Leasing Partner, Other, Manufacturer, Internal Warranty — even with an answer saved; the TYPE decides, never `Intake_Channel__c`, which the popup defaults to Phone) and **"Came in by" = Internal never rings the intake bell**; **"New Service customers"** (`service_new_customer`, switchable) — created / un-archived / first tagged Service with nobody in Assigned To, only when the same request did not ring an intake; both to the intake audience (Service department Admin / Manager / Executive by default, anyone else in the office who switched it on, minus the actor). **"Assigned to you"** (`service_intake`, no switch) → the assignee. Old dedupe keys kept. Emitted by the estimate Lambda (the popups, Add to Service, the website) and by `sundial-sf-update` (the customer page's own edits). Never ask Harmon to set a user's department to Service for the bell: it also puts them on the rate sheet and the board's fallback. **A real new intake puts the customer back in New** (D-074 am. 7, 2026-12-21): the bell and the stage share ONE rule (`intakeSkipReason`); on all five bell paths (Add to Service, New Estimate, New Job, website call-me, online booking) `Service_Stage__c` blank / Resolved / Closed → New (`serviceStageForIntake`; a reopen clears `Service_Resolution__c` / `Service_Resolved_Date__c`, old values on the activity row); an open working stage is never moved.
- **Costs are an Admin's numbers; tax has a tenant default; an event can span days** (2026-10-05, Harmon): a tech's pay is `Sundial_User__c.Hourly_Cost_Rate__c`, the burden `Sundial_Tenant__c.Labor_Burden_Percent__c` (both Setup fields, describe-guarded), burdened cost = pay × (1 + burden / 100); `labor.js` `jobCosting()` sets material + price-book labor + every Complete call's clock hours at the burdened rate (billable or not, never the Time lines) against the invoice / estimate total. Actions `service.costing.read` / `service.costing.write` (tenant scope AND Admin / Executive); the labor rows' cost columns are blanked for anyone else — never show a pay rate to the office. New estimates take `Sundial_Tenant__c.Default_Tax_Rate__c` / `Default_Tax_Jurisdiction__c` through `tenantSettings()` (Harmon's values live on the tenant row, never in code). `POST /service/events` with `untilDate` + `repeat` is one call per tech per day (`events.js`), the tech told once. HCP's job `notes` is a LIST (`lib/hcp-bill-to.js` `jobNotesText`) and its payer is in the job title (`billToFromTitle`) — fix imported records with `scripts/hcp-backfill-notes-billto.mjs`, never a re-run over the office's edits.
- **A mention link follows the comment's origin, and a search matches every word** (2026-10-07, Harmon): `comments.context` (sales | service | solar | roofing | dealer, set by the composer's page) decides which VIEW of a shared record the alert opens (`sundial-comment-notify` `CONTEXT_PATHS`; the intake alerts link `servicecustomer`) — never the reader's department; a reader without the module is sent to the Sales view with `?from=service`. **A dealer / rep recipient is always linked to `/dealer/customers/{customerId}`** (a solar comment's customer from the cache; D-086).
- **A comment can be Private; a dealer or rep reads the public comments of their Customer and its Solar project** (D-086, 2026-10-23, `sql/sundial_access_p11_comment_privacy.sql`, amends A11): `comments.is_private` (default false) is readable only by tenant / tech scope; only they may insert one. A solar record is visible to own / dealer scope through **its customer** (`record_visible_for` v4). **One read rule, `comment_readable_for(profile, object, id, is_private)`** — the SELECT policy, the mentions INSERT policy and `mentionable_users` (4-arg, `p_is_private`) all call it, so nobody is @-mentioned on a comment they could not read; `sundial-comment-notify` skips a private comment for a dealer / rep (no email, bell or push; an unknown scope asks the RPC and fails closed). **One write path, `set_comment_private()`** (caller AND author tenant / tech — a dealer's own words are never hidden from them); still no UPDATE policy on `comments`. Server system lines (D-084) are written private. Replica identity full, so Realtime UPDATEs carry `is_private`. The comments policies are `to authenticated` — never grant `comment_readable_for` to anon. `sundial-sf-query` `searchOrExpr` is AND-of-words over the searchable columns with the phone-digit pattern as an alternative (`searchWords`), the tech app's `searchWhere` the same in SOQL; the duplicate sweep is seven digits on both phone fields, ordered, 200 rows. A search never hides a row for its status or its archive flag — the lists drop their filters while a term is typed.
- **Housecall Pro history arrives by upsert on `HCP_Id__c`, and only from the import** (2026-09-25, `docs/migration.md`): `scripts/hcp-pull.mjs` reads the MAX-plan API (key in Secrets Manager `sundial/hcp`) into git-ignored `migration/hcp/`, `scripts/hcp-import.mjs` upserts customers (matched to Sales's existing records by exact email, else street+zip; ambiguity → `review.csv`, never a guess), leads, estimates, lines, jobs, calls, invoices and payments on their own `HCP_Id__c`. **The import never writes `Service_Stage__c = New`** (2026-09-29): its first run stamped ~7,400 stage-less customers and buried the office's pipeline; the office sets the stage on the customers it is working, and `scripts/clear-new-service-stage.mjs` clears a tenant's `New` (canary first). No Lambda writes `HCP_Id__c`; a re-run is the go-live delta. Photos and documents are not in the API: **`lib/hcp-media.js` + the `sundial-hcp-media` Lambda** (2026-10-05) read the signed-in web app's own listing (`/api/customers/{cus}/attachments?attachable_uuid={job}`, the login cookie from Secrets Manager `sundial/hcp` → `webCookie`, never a file, never logged) and copy each file S3 → S3 into `SUNDIAL/{jobId}/photos/hcp/` (the "Housecall Pro" photo group) or the job root, with its `sundial_file_metadata` row, idempotently; `scripts/hcp-media-pull.mjs` drives it and keeps the ledger. **HCP's per-address "Address Notes" is not in the API either** (2026-10-07): `listCustomerAddresses` on the same client + `lib/hcp-address-notes.js` + `scripts/hcp-address-notes.mjs` put it in `Sundial_Customer__c.Warranty_Notes__c` (set when blank, append when the office typed, skip when present) — a targeted backfill, never a re-import. Remove the cookie from the secret when the migration is done.
- **One send box, and who pays an estimate** (2026-10-16, D-072 amendment 12 + D-081 amendment 2): estimate and invoice send take `{ via: Email|SMS|Both, to?, toPhone? }`; the recipient is the box → the payer → the customer (`lib/send-to.js`), nothing to send to is `400 RECIPIENT_REQUIRED` before anything is recorded, texts go through `lib/sms-send.js` (the job's thread); reads return `sendDefaults`. **The estimate send takes the office's `message` and records follow-ups** (D-072 am. 23, 2026-12-17): `message` ≤ 500 (`400 MESSAGE_TOO_LONG`, never cut) sits between the greeting and the estimate line (text: message, blank line, the whole link line; blank = today's email and text unchanged); `followUp: 1 | 2` stamps `Reminder_1/2_Sent_At__c` ("First / Second Follow-Up Sent At") in the send's write — only on Sent / Viewed (`409 FOLLOW_UP_NOT_SENT`), in order and once (`409 FOLLOW_UP_ORDER`). **The Estimates board's First / Second Follow-Up columns come from those two dates, never a new `Status__c` value** (a new status would lose the hosted page's accept, re-price stored totals and be flipped to Viewed). **A number is texted only if it can take a text** (D-072 am. 22, 2026-12-15, `lib/twilio.js` `isTextablePhone`: area code + exchange 2–9, not one digit ten times) — a placeholder on file (000-000-0000) is skipped / `NO_PHONE`, a typed one `400 RECIPIENT_INVALID`; the card page's link box is the same shape (`GET …/card` `sendDefaults` + `phoneOptions`, `POST …/card-link` `toPhone`). The estimate has its own Bill To under the job's rule (`resolveBillTo`, name derived), copied at creation both ways (Create Job ← estimate, quick-create estimate ← job), then independent — **the invoice snapshots the JOB's**. The estimate document draws the invoice's payer block (`billToBlocks`).
- **The customer approves the version they read; a markup shows on no printed document** (D-072 amendment 24, 2026-12-31, `lib/estimate-print.js`): the public page's `seen` = `model.fingerprint`, sent back with accept (`409 ESTIMATE_CHANGED` before any write; missing = approved with a log line). A markup is spread over the PRINTED lines only when the estimate's markup amount is above 0 (`printRows` in `lib/estimate-document.js`), never in stored lines or totals; imported records may not add up and print as stored. The page links a version's PDF only while its stored fingerprint (older: its total) matches. **Changing what the fingerprint covers needs a new prefix.**
- **Cost is Admin / Executive; a Manager runs billing** (D-072 amendment 13, 2026-10-16, `lib/cost-gate.js`): `service.card.charge` admits Manager; price-book / line cost columns are removed from every read without `service.costing.read` (sf-query, the estimate read); a write from anyone without `service.costing.write` drops a BLANK cost key and refuses a value with `403 COSTING_FORBIDDEN` (estimate Lambda price-book routes and sf-update's generic route). A new read or write of those four fields goes through `lib/cost-gate.js`. **The estimate's markup is hidden the same way** (`stripMarkup` on every `sundial-service-estimate` response for a non-costing user; `markupType` / `markupValue` blank ignored, a value 403) — still applied, never shown.
- **A card over the phone is typed on Stripe's page; charging a stored card is an Admin's action** (D-072 amendment 11, 2026-09-28, `sundial-service-estimate/stripe.js`; Managers too since amendment 13): the job page's **Card on file** card reads the card live from Stripe (`GET /service/jobs/{id}/card`), "Enter card" opens a Stripe Checkout in setup mode in a new tab (`POST …/card-session` — the number never touches Sundial's page; the no-Stripe.js rule stands), "Text / Email link" sends the customer the estimate page (`POST …/card-link`), and "Charge card" (`POST …/charge`, `service.card.charge` = tenant scope AND Admin / Executive, like payroll) takes any amount up to what is owed — a Deposit before the invoice, a Payment on it after — through one `chargeCard()`. **Issuing an invoice never charges a card** (D-072 amendment 14, 2026-10-19, Harmon): the issue-time tick was ticked by default and charged cards the office never meant to charge; it is gone from the portal and the server ignores `chargeCard` on issue with a warning — money moves only when a payment is created (Charge card, a recorded payment, the customer paying). Invoice email + PDF carry the pay link while money is owed. Never a hold: a card on file is a SetupIntent, the charge is off-session. **The card belongs to WHOEVER PAYS, on any Bill To** (D-072 amendment 18, 2026-11-19, Harmon): `lib/bill-to.js` `payerCustomerIdOf` — the homeowner for Bill To = Customer, the paying company / person (`Bill_To_Customer__c`) for Partner / Other — keys the Stripe customer, the card page, the link, the charge and the customer page's checkout; a payer by name only is `409 PAYER_RECORD_REQUIRED`, never the homeowner's card. **Job notes before the job:** `Issue_Description__c` / `Initial_Remote_Diagnosis__c` / `Office_Notes__c` on the estimate (package `estimate-job-notes-2026-11-19`), copied onto the job at Create Job, shown on the estimate page only while it has no job.
- **The tech's day is a row, payroll is arithmetic, Admin is a level** (D-076, 2026-09-28, `lambdas/sundial-service-board/day.js`): `Sundial_Tech_Day__c` (one per tech per day, `Day_Key__c = tech:date`, append-only `Day_Log__c`) opens on "Start my day" OR the first call clock-in, and "clock out for the day" is refused while a call is on the clock. `GET /service/payroll?week=` computes each tech's hours by job and **Time Outside Calls** (the day's span minus the union of its call intervals) live from the clock logs — never stored, so a board correction is on the report at once. `service.payroll.read` is the first action in `ACTION_LEVELS` (tenant scope AND Admin / Executive). **The office fixes the day, never the week** (2026-10-12, Harmon): `POST /service/payroll/day` (`service.payroll.write`, Admin / Executive) puts a `correction` entry on the day's own `Day_Log__c` — start / end set outright with who / when / why / what it was, the phone's taps kept — and Time Outside Calls recomputes from the corrected span; a typed weekly number was tried and removed the same day because the report must be right by day. Call times are fixed from the same tab through the board's own clock editor (`GET /service/calls/{id}` + `POST …/clock`), never a second write path. `GET /service/techs/locations` is last-clocked, never live tracking; the dispatch map draws it with a **browser** Maps JavaScript key (`VITE_GOOGLE_MAPS_BROWSER_KEY`, API- and referrer-restricted) — the one documented exception to the server-only Google key.
- **Sales tax is Acumatica's, copied exactly, and the zone is never guessed** (D-083, 2026-10-15, `lib/tax-zones.js`, `docs/integrations/acumatica-tax.md`).
  - **The tables.** Supabase `sundial_tax_zones` / `_rates` (each tax's FULL schedule) / `_categories` / `_zone_aliases`, refreshed daily by `sundial-cache-sync` `{ task: "taxzones" }`. A wrong rate is fixed in Acumatica, never in Sundial.
  - **The rule.** Tax per line = Σ rates of the taxes in BOTH the zone and the line's category (`Tax_Category__c`: LABSERV / RETAIL / SOLAR / WARRANTY / RESALE / NONTAXABLE; blank = the kind's default — Material / Equipment → RETAIL always, Equipment Rental → NONTAXABLE, Labor / Fee → LABSERV; warranty-billed jobs → WARRANTY except an explicit Retail material), as of the issue date (an estimate: today). Not a RETAIL special case. A category with Acumatica's "Exclude Listed Taxes" on means the zone's taxes minus the listed ones (`exclude_listed`, 2026-12-08).
  - **`Taxable__c` is derived** (RETAIL = ticked), never an input. **Issue freezes each line's effective category**, so a later Bill To change never re-taxes an issued invoice; a void restores the lines.
  - **The zone.** The job carries it (`Tax_Zone_Code__c` / `_Label__c`), stamped from the customer's city at creation. Unmatched = blank = "Tax zone needed", and invoice issue refuses (`400 TAX_ZONE_REQUIRED`). Its one write path is `POST /service/jobs/{id}/tax-zone` (the generic job PATCH refuses the fields).
  - **The estimate's** `Tax_Rate__c` / `Tax_Jurisdiction__c` are outputs, never typed or defaulted.
  - **A Sent / Viewed / Approved / Invoiced estimate reads its stored totals** (`showsStoredTotals` / `withStoredTotals`), never a recomputation. Only an EDIT re-prices it (`recomputeAndStore` `{ live: true }`); send / approve / Create Job / Recalculate never do. Draft / Declined / Expired compute live; so does the issue. Pre-D-083 untaxed materials, and ticked ones that never charged tax, were made SOLAR by `scripts/backfill-line-tax-categories.mjs` (`--taxed-lines` for the second) — amendment 1, 2026-10-16. **A new `recomputeAndStore` caller that is an edit must pass `live: true`.**
- **The October 22 batch** (2026-10-22): **report dates make a job billable** (D-081 am. 3) — `Report_Uploaded_to_Partner_Portal__c` / `Report_Sent_to_Customer__c` / `Notes_Reported__c` going blank → date on a job before Ready to Bill moves it to Ready to Bill in the same sf-update write (`readyToBillFromReportDates`, never backwards; the report send never stamps one). **The server writes the customer feed's intake / assignment lines** (D-084, `lib/intake-comment.js`, `comments.kind = 'system'`, `is_private = true` since D-086, no mentions — never a portal-side line, never a notification) and **a new follow-up date ticks `Follow_Up_Needed__c`** (`lib/follow-up.js`), in sf-update and the estimate Lambda alike. **Estimates:** `GET /service/estimates/{id}/pdf` is the send path's model, watermarked, nothing stored, returned as JSON base64 (the REST API has no binary media types); `POST …/lines/reorder` writes `Sort_Order__c` and every line reader sorts `Sort_Order__c NULLS LAST, CreatedDate` — a new line read must too. **Photos carry `thumbUrl`** (≤ 400 px JPEG at `SUNDIAL/_cache/photo-thumbs/{jobId}/`, made at upload when the board Lambda has ≥ 1,024 MB, else by `POST /service/jobs/{id}/photos/thumbs` / `scripts/backfill-photo-thumbs.mjs`); never re-encode or move an original, never make a page wait on a thumbnail.
- **"Online" is the customer or partner; Equipment is a labor + material bundle** (D-072 am. 19, 2026-12-08; am. 21, 2026-12-11): `Approval_Method__c = Online` is written ONLY by the public page's accept — the Customer/Partner group the Estimates list filters on (`approval_method` in its list projection); the office route takes Verbal / Signed / Deposit Paid (else Verbal), a Service Club booking writes `Online Booking` (`lib/approval-methods.js`). Kind `Product` was renamed **`Equipment`** in Salesforce, and **Equipment is a labor + material bundle** (D-072 am. 21, 2026-12-11, reversing am. 19's "plain item"): qty × `Unit_Labor_Price__c` is labor — **capped at the line total**, so material is never negative — and the rest material, each under its own discount scope; no labor price = all material, no "unsplit" bucket; tax is on the whole line (RETAIL default, the warranty-job RETAIL exception). `lib/service-kinds.js` `bundleParts` is the one rule (`totals.js`, `hcp-import.js`), and every `totals.lineTotals[]` row carries `laborPart` / `materialPart` for the portal. **Kinds have one home, `lib/service-kinds.js`** (`KINDS`, `MATERIAL_KINDS`, `DEFAULT_TAX_CATEGORY_BY_KIND`) — a new kind is an entry there + its Salesforce picklist value added in Setup FIRST (both picklists are restricted); `Product` is still accepted and written as `Equipment`. **Equipment Rental** (D-072 am. 20, same day) is material too, with tax default `NONTAXABLE` (Acumatica's 0% `OTHER NT`) — every kind has an explicit default, never a LABSERV fall-through.
- **Service purchase orders: the foundation is in, the push is not** (D-099, 2026-12-28). `Status__c` is the PO's life and **alone decides cost** (Synced / Received / Paid / Closed count; Draft, Pending Sync, Cancelled are zero); `Push_Status__c` is the last exchange with Acumatica and never does. Material cost = the `Net_Amount__c` of the POs that count + the material cost of lines no counting PO covers (`Covered_By_PO__c`); a PO covering no line still counts; job costing and the D-094 margin share ONLY that rule (`lib/service-material.js` `materialRule`, am. 1), never their labor rules; the margin's `detail.uncoveredPos` / `uncoveredPoCost` name the counting POs that cover no line, and the card reads POs by job, estimate or not. **The margin asks first whether any PO counts** (`anyCountingPo`, am. 2): none → the pre-D-099 reads exactly; a failed check → not available, never "no POs". Finance: `VendorRef` holds our PO number, a PO never carries tax. **Never repeat test loads against the live database in the working day** (≤ 2 dashboard loads per check, a minute apart). Every PO amount is in `lib/cost-gate.js`; `service.po.write` = Admin / Executive; the generic routes refuse every write to `po` / `po_line` / `po_credit` (`PO_READ_ONLY`), and a cost column cannot be filtered or sorted on without `service.costing.read`. The old `Vendor__c` (Account) lookup is unused. The form's lists (am. 3, `docs/integrations/acumatica-vendors.md`): vendors are a daily copy of Acumatica that is never wiped and never retried after a 406; items are the hand-filled `sundial_service_po_items` — **never a real vendor, item code or subaccount in this public repo**. **Drafts are `sundial-service-po`** (am. 4, live 2026-12-28; contract `docs/integrations/service-po-api.md`): PO + lines + covered lines in ONE all-or-nothing `sfSaveAll` under a per-work-order lock, `Request_Id__c` unique (one per form, never per click), `baseModstamp` on every edit, **never an amount in the activity log**, `coverableLines.materialCost` only with `service.costing.read`. The push will live there too (Phase 3), gated (`SERVICE_PO_GATE`, pinned closed; no Acumatica file may be in the bundle until then), and never retries a lost response.
- **The price book is tenant-scoped** (`Client__c` on every item) — never the standard Salesforce `Pricebook2`/`Product2`, which cannot be isolated per tenant.

### Key Workflows

**Intake:**
- Phone (manual entry by office staff)
- Email (manufacturer referrals, leasing company work orders — AI parsing)
- Web form on portal
- Online booking (Phase 3)
- AI after-hours voice intake (Add-on service, not Phase 1)

**Triage and scheduling:**
- Office staff create a `Sundial_Service_Job__c` (quick-create also creates its `Sundial_Estimate__c`) — or start from an estimate and *Create Job* on acceptance
- Remote troubleshooting attempted first (monitoring portals)
- Quote truck roll / troubleshooting cost
- Schedule via dispatch board (FullCalendar Premium Scheduler)
- Tech receives schedule in mobile PWA

**Field work:**
- Mobile PWA on tech iPhones (offline-capable via service workers + IndexedDB)
- Clock in opens the tech's `Sundial_Service_Call__c` interval with start time + GPS coordinates + geofence tag (never a blocker)
- Clock out closes the visit with end time + GPS
- Notes, photos, materials captured per visit
- Multi-tech jobs handled by parallel `Sundial_Service_Call__c` records (one tech × one appointment) under one parent job

**Post-field:**
- Office review of completed work
- Manufacturer follow-up if needed
- Invoice generation via Stripe (deferred capture: card on file pre-appointment, charge post-completion)
- Payment receipt syncs to Acumatica

---

## Frontend Specifications

### UI/UX

- **Design language:** Modern SaaS, polished, branded to Harmon
- **Brand name:** Sundial
- **Navigation:** Sidebar on desktop, bottom nav on mobile
- **Color mode:** User toggle (light/dark)
- **Mobile:** Fully responsive, with dedicated PWA mode for field techs

### Key UI Components

1. **Department dashboards** — Residential, Roofing, Service, Commercial, plus executive overview
2. **Project Kanban / Pipeline** — Per department, organized by stage
3. **Project Detail** — Multi-section view with snapshot identity, current customer link, fields, Files tab, communication feed
4. **Service Ticket Detail** — Ticket + linked visits + photos + customer history + payment status + Files tab
5. **Service Dispatch Board** — Multi-tech drag-and-drop schedule (FullCalendar Premium Scheduler)
6. **Install Schedule Builder** — Crew-by-week capacity grid (Phase 3 advanced UI; Phase 1 uses Harmon's existing calendar tools with two-way sync for install scheduling)
7. **Customer Hub** — Sundial_Customer__c view with related projects across all four objects, current and historical
8. **Field User PWA** — Offline-capable mobile: today's assigned work (service tickets AND install jobs), clock in/out with geofence, notes, photos, materials, complete. Service techs see Service Visit context; solar installers see Solar project context; same underlying functionality.
9. **Files Tab on Every Record** — S3-backed file management with upload, download, search, category filtering, and a Related Files section pulling from linked records (customer, related projects, POs). Files automatically sync to Dropbox and are visible in Salesforce via XFiles Pro.
10. **Commercial Gantt View** — Phase 3. Visualizes commercial project milestones (Site Assessment, Design, Permitting, Procurement, Construction, Commissioning, Closeout, PTO) with start/end dates and percent complete from direct fields on `Sundial_Commercial__c`.
11. **Reporting** — every report is a query against the Supabase cache tables; Salesforce is never the report engine (D-087). Design and build sequence (R0 reporting-grade cache → R1 engine → R4 AI front door) in `docs/reporting-module.md`. **The engine (D-088, R1a, 2026-11-03) is the `sundial-reports` Lambda** (`POST /reports/run`, `GET /reports/types`, `GET /reports/catalog`; action **`reports.read`** = tenant scope (Executive / Admin / Manager), always enforced; anyone else 403 `MODULE_FORBIDDEN`) over **`public.sundial_report_run`** (plpgsql, SECURITY DEFINER, service role only). The Lambda validates a definition in `lib/report-def.js`: the catalog, Arizona relative dates, ≤ 5,000 rows, and gated (cost / markup) columns stripped for the caller. The function re-checks every identifier against **`public.sundial_report_catalog`** and RAISES on anything else, with the tenant clause inside every join. What a report may touch comes ONLY from the generated catalog (`scripts/generate-report-catalog.mjs` → `lib/report-catalog/*.json` + `sql/2026-11-03_report_catalog.sql`) and the report types (`lib/report-types.js`). **Re-run the catalog generator + its SQL + redeploy `sundial-reports` after any new cache column**, or the column is not reportable (a mismatch is `500 REPORT_CATALOG_MISMATCH`). **A new picklist VALUE needs none of that** (D-089 am. 2): `GET /reports/catalog` and the assistant overlay picklist values from the live describe (`lib/report-live-picklists.js`, 5-minute TTL), the JSON is the fallback. **R1b (D-089, 2026-11-04):**
    - **Ten report types.** Joins are `lookup` / `latest` (the newest child) / `rollup` (declared measures, e.g. `payments.amount_paid` net of refunds, Succeeded only). Each yields ≤ 1 row per base row, so a join never repeats a record. Build `latest` / `rollup` as ONE pass + hash join, never a per-row LATERAL (14 s vs 0.7 s).
    - **`sundial_dealer_cache`** is reports-only and is never in sf-query's allowlist.
    - **The CSV is asynchronous** (`POST /reports/csv` → 202 `{ exportId }`, the Lambda self-invokes `{ task: "csv" }`, `GET /reports/csv/{id}` → a 15-minute presigned URL). The file lives at **`sfsolproj/REPORTS/<client_sf_id>/<date>/<id>.csv`, NEVER `SUNDIAL/`** (XFiles Pro / Dropbox read that tree), with a 7-day lifecycle rule on `REPORTS/` that is merged in by `scripts/add-reports-lifecycle.ps1`, never a bare put-bucket-lifecycle-configuration.
    - **Saved reports** live in `public.sundial_reports`: visible = same tenant AND (owner OR shared), else **404 `RECORD_NOT_FOUND`**. Actions **`reports.write`** (every tenant level: create, and edit / delete your own) and **`reports.share`** (every tenant level, Managers included: the owner shares with the tenant). The owner can always unshare. Only the owner edits or deletes; **`reports.admin`** (R2, Admin / Executive) will see and manage every report in the tenant.
    - **Record links and filter values (D-089 am. 1, 2026-11-09).** An ungrouped run returns `records` parallel to `rows` (`{ alias: { sfId, name } | null }`, read from the rows already joined); **the record-page map lives only in `lib/report-types.js`** (`RECORD_PATHS` / `LINK_VIA`, served by `GET /reports/types`) — never a second copy in the portal. The CSV's link columns take the origin from `lib/tenant-settings.js` `portalUrlFor`, never a hard-coded host. `GET /reports/values` lists a text field's distinct values through `public.sundial_report_values` (`sql/sundial_report_values.sql`); which fields qualify is `lib/report-def.js` `valuesLookupAllowed` alone. The catalog seed carries `long_text` — run it before the values function.
    - **The report assistant (R4, D-092, 2026-11-10): `POST /reports/assist`, action `reports.ai` (every tenant level).** Plain English → a report DEFINITION or ONE question; refine the one in the editor; explain one in a paragraph. **The model never sees rows and never writes SQL: whatever it proposes goes through `normalizeDefinition` with the caller's gates and comes back as `stripDefinition(def, stripped)`** — never trust a definition from the model any other way.
      - The tool schema is GENERATED from the definition rules per type and per caller (`lib/report-assist-schema.js`); `tool_choice: auto` + `strict`, falling back to non-strict if the API refuses the schema; two attempts, then a question.
      - Model: `REPORT_ASSIST_MODEL` (default `claude-sonnet-5-5`), adaptive thinking at effort low, the refusal fallback on.
      - The key is Secrets Manager `sundial/anthropic` `api_key` — one shared platform key, NOT a D-078 integration; never logged.
      - **The budget is `private.app_config`** (`report_assist_tenant_month_limit` 500, `report_assist_user_day_limit` 40), read only inside `sundial_report_assist_claim`. A turn is claimed BEFORE the model and released on an upstream failure; over a limit = `429 ASSIST_BUDGET_EXHAUSTED`.
      - Turns are logged 90 days in `sundial_report_assist_log` (never rows); the tick deletes older ones.
      - **`docs/reporting-glossary.md` is read on every turn through the generated `lib/report-glossary.js` — editing it needs `node scripts/generate-report-glossary.mjs` + a redeploy.**
      - Relative periods now include `today`, `this_week` / `last_week` (Monday), `last_quarter`, `this_year` / `last_year` (`RELATIVE_TOKENS`).
    - **Scheduled delivery (R3, D-091, 2026-11-10).** A saved report's `schedule` (daily / weekly / monthly at a quarter-hour **Arizona** time, ≤ 25 recipients, CSV) is on its `sundial_reports` row; **one** EventBridge rule (`sundial-reports-tick`, `cron(0/15 * * * ? *)`, `{ task: "tick" }`) claims at most 5 due rows a tick by a conditional update of `next_run_at` (a racing tick gets nothing) and queues each down the CSV export path — never a per-schedule AWS object. **The owner is the sender:** a delivery re-reads the owner (`lib/identity.js` `resolveIdentityForProfile`, the login's own code) and runs with THEIR gates; an owner no longer tenant-level turns it off. Recipients are active Executive / Admin / Manager users of the tenant; **anyone else is an outside address and needs `reports.schedule.external` (Admin / Executive)**. Under 8 MB the CSV is attached; at 8 MB or more each recipient gets a 7-day link, `GET /public/reports/download/{token}` — only the token's SHA-256 is stored, 20 follows a link, **logged by hash prefix, never the token or an address**. Three failures in a row disable it and email the owner once. `groupBy` takes `{ field, dateTrunc }` (day / week from Monday / month / quarter / year, Arizona periods).
    - **Summary reports (D-093, 2026-11-11): `showDetails: true` with a `groupBy` lists each record under its group.** The columns are the user's own; the rows are ordered by the group value, then the sort (shown columns only — sorting groups by a total is refused, a later item), then the record id. **ONE `sundial_report_run` call** returns the rows plus `groups` — only the groups ON THE PAGE, each `{ key, first, shown, count, aggregates }` with count / aggregates over ALL its rows — and `groupCount` / `totalRows`; grand totals stay `aggregates`. The CSV puts the group first and one trailing column per aggregate, a `Subtotal:` line after each group and a `Grand total` line last (`lib/report-csv.js` `createSummaryCsv`); a scheduled email draws the first 100 detail rows under their groups. **Run `sql/sundial_report_run.sql` before deploying `sundial-reports`** — an older function returns no `groups` and a summary is `500 REPORT_ENGINE_OUTDATED`. Group labels have one home: `lib/report-groups.js`.
    - **Office dashboards (R2, D-094, 2026-12-16): `GET /dashboards/me`** (action **`dashboards.read`**, tenant scope) — the caller's **user** assignment, else their **`Default_Department__c`**, else their **`Access_Level__c`** (`sundial_dashboard_assignments`), else `NO_DASHBOARD_ASSIGNED`; every widget's data for `mtd` (default, vs the same days of last month) / `last_month` / `qtd` / `ytd` / `custom`, Arizona dates (`lib/dashboards.js`).
      - **Every figure is report definitions run through `normalizeDefinition` with the VIEWER's gates and `sundial_report_run`** (`lib/dashboard-metrics.js`) — never a query of its own, never Salesforce. JS only adds medians, clock hours (over 12 h left out and counted), margin, weighted GP, the D-085 internal / dealer split (`resolveDealerTerms`), prorated spend and coverage.
      - **"Not available", never a zero:** a stripped gate, no sync, coverage under 20%, a zero denominator, a truncated fetch, a timeout or a placeholder is `status: "not_available"` with a `code` and a sentence. A count or sum over a synced source is a real 0.
      - **The layout is `scripts/seed-dashboards.mjs`** (dry run; `--apply`; Harmon + conops-demo) until admin routes exist. **An Executive gets the Executive overview BEFORE their department** (D-094 am. 1, 2026-12-21, `LEVELS_BEFORE_DEPARTMENT`; nearly everyone's department is Residential Solar); Admins / Managers: Service / Residential Solar departments → their dashboards, else the overview; Beth Butts → Service by override; Sales by user override only (Ralph Romano; and the ZZ TEST users zz-exec → Sales, zz-manager → Service for the portal's test coverage); Dan King, Paige King and Julie King are Executive-overview overrides. **Each metric widget carries `drill: { definition }`** — its main report, filtered to the period, stripped for the viewer (`DRILLS` / `drillFor`).
      - **Marketing spend** (`GET / PUT /dashboards/marketing-spend`, **`dashboards.spend.read` / `.write`, Admin / Executive**) is the local catalog object `marketingspend`, its amount gated like cost. **A new metric that filters a period on a customer / solar / invoice date column needs its index in `sql/2026-12-16_dashboard_indexes.sql`** (a test fails otherwise) — without them the overview took 7–22 s.
12. **Dealer module — the `/dealer` app** (steps 0–8, 2026-10-22 → 10-27; `docs/access-model.md` §13, `docs/pwa-architecture.md`) — a Sales Dealer or Sales Rep (scope `dealer` / `own`) lands on `/dealer` **only when their `Portal_Experience__c` is `Dealer App`** — `user.access.shell` on `/auth/me` (`lib/access.js` `shellFor`; blank or `Office Portal` = the office portal; Manage Users stamps `Dealer App` on a new sales user; not a role — no scope, manifest or RLS change; D-064 am. 2, 2026-10-28) (`ShellRouter`, `lib/shell-home.ts`): their customer list (rep = own, dealer = the dealer's; a Service-only customer is not listed), one record per customer with **its solar read through the customer** (`GET /dealer/customers[/{id}]`, `sundial-dealer`, action `dealer.read`), the stage journey bar (`lib/dealer-journey.js` alone, copied into `config/dealer-stages.ts`), fields from Harmon's dealer sheet + `OVERRIDES` (the manifest), the merged Customer + Solar **public** feed posting to the Customer with `context = 'dealer'` (D-086), Welcome Call hand-off (the client's external form), Design Request, the Inbox and **stage-change pushes** (D-074 am. 3). It is its own home-screen app (generated `manifest-dealer.webmanifest` + icons, one manifest per shell, one `sw.js`). Proof: `node scripts/verify-dealer-module.mjs` (ZZ users only); a dealer's install guide is harmon-crm `docs/dealer-portal-install.md`.

13. **Request a change** (D-098, 2026-12-21, `sundial-notify` `requests.js`; contract `docs/sundial-template/CHANGE-REQUESTS.md` §4) — a Super Admin sends a marked-up picture of a page to Constructive Operations; intake only, Supabase only. **Who may do what is `lib/change-requests.js` `changeRequestRights()` alone** (create = `Super_Admin__c`, review = the verified token email in `CHANGE_REQUEST_REVIEWERS`, set on `sundial-notify` AND `sundial-auth-proxy`), never an access level or `Email__c`. **`sfsolproj` is publicly readable**, so the pictures under `SUNDIAL/_requests/` are written with `aws:kms` encryption and served only as 15-minute signed links — never drop the encryption, never return a plain URL for one.

---

## Coding Conventions

(Inherits from TAG portal CLAUDE.md)

### General

- JavaScript/Node.js everywhere; no Python unless unavoidable
- Comments in plain English explaining WHY
- camelCase for variables/functions, PascalCase for components, SCREAMING_SNAKE for constants
- Always wrap async calls in try/catch
- Use `.env` files locally, Vercel env vars for deployment, never commit secrets

### React

- Functional components with hooks only
- Tailwind CSS for all styling
- shadcn/ui component library
- File structure: `/src/components/`, `/src/pages/`, `/src/hooks/`, `/src/lib/`, `/src/config/`
- State management: React Context for global state, local state for component-level

### Lambda Functions

- Node.js runtime
- One function per API endpoint or grouped by resource
- JSforce for Salesforce
- Shared utilities in `/lib`
- API Gateway with CORS configured

### Acumatica-Specific

- All outbound goes through SQS queue
- OAuth 2.0 patterns per Acumatica REST API docs
- Test against their 2024 R1 sandbox before production
- Always handle retry-after on rate limit responses

### Salesforce-Specific

- Custom object API names use `Sundial_` prefix
- Field API names use clear, descriptive snake_case (e.g., `Customer_Name_at_Creation__c`)
- Flows for cross-object automation; Apex only when Flow can't do it
- Use Platform Events for queue-triggering integration calls
- **Production deploys run ONE passing test** (2026-12-18): `sf project deploy validate … --test-level RunSpecifiedTests --tests FileStorageAuditTest`, then `sf project deploy quick --job-id <validation id>`. The org's local tests fail on two unrelated Apex tests (`OrphanedContentCleanerTest`, `TestContentVersionTrigger`, TASKS) and production refuses `NoTestRun`. Until those two are fixed, this is the route

### ⚠️ Portal testing uses the designated test record — never a live customer

**All portal round-trip, save, and field-diff testing runs against the designated test
record. Never a live customer.**

| | |
|---|---|
| **Record** | `Sundial_Customer__c` **`a1P7y00000Cs8xlEAB`** — *"ZZ PORTAL TEST — DO NOT USE"* |
| **Seed / reset** | `node scripts/create-portal-test-record.mjs --apply` (idempotent re-seed) |
| **Known baseline** | `Total_Adder_Price__c` **16,387.50** · `Commission_Total__c` **3,834.50** · `Commission_Redline_PPW__c` **1.85** |

It is deliberately **rich** — adder prices *and* quantities, adders that carry no metadata
default, an NS block with material + hours + markup, a battery, and enough contract/system
data that the commission formulas produce real numbers instead of blanks.

**Why (2026-08-24, the Doug Malde false alarm).** A "blank Adders tab" incident was
triaged against live customer `a1P7y00000AmMy9EAF` on the belief that a portal save had
nulled its fields. It had not. The record was a fresh unlinked lead that had *never* held
adder data — 13 of the 20 adder prices carry no metadata default and are null on
essentially every record in the org (`Adder_Sub_Panel_Price__c`: 0 of 31,626). Hours went
into proving a negative.

Worse, it could not answer the question that mattered. **A record with almost nothing
populated cannot distinguish "the save didn't send that field" from "the save sent it as
null"** — a field that was already blank looks identical either way. The live record was
simultaneously the wrong thing to risk *and* a useless witness.

Two rules follow:

1. **Never test saves against a live customer.** If a save does null fields, you have
   damaged real data to find out.
2. **Test against a record rich enough to fail loudly.** The designated record holds values
   that exist nowhere else in the org, so a blanket-null save is unmissable.

Reset it with the seed script after any test that writes to it, and re-run the script
rather than hand-editing if the baseline ever drifts. Solar-side testing needs its own
designated record when the need arises — note that `Sundial_Budget_Recalc_Trigger` fires
on `Sundial_Solar__c` writes and publishes a recalc platform event, which
`Sundial_Customer__c` does not.

### ⚠️ Access testing uses the designated test USERS — never a live user

**Never log in as, re-level, or reassign the records of a real user to test what they
can see.** Access-model work needs designated test users for the same reason save
testing needs a designated test record, and the reason is sharper one level up.

| | |
|---|---|
| **Users** | 12 ZZ TEST accounts, `tim+zz-*@constructiveoperations.com` (Supabase auth + `Sundial_User__c`) — the ten access-model fixtures plus `zz-tech-2` / `zz-tech-3` for the dispatch board |
| **Passwords** | Secrets Manager **`sundial/test-users`** — never in a file, never in a commit |
| **Seed / reset** | `node scripts/seed-access-test-fixtures.mjs --apply` (idempotent, canary-first) |
| **Records** | `ZZ PORTAL TEST 2` · `ZZ PORTAL TEST B` · `ZZ PORTAL TEST HARMON` + a Solar twin each, `ZZ PORTAL TEST ROOFING`, and the existing designated record stamped to `zz-rep-a1` |
| **Matrix** | `node scripts/verify-access-matrix.mjs` — every test user × every read surface |

**Why a live user is worse here than a live record.** Harmon has exactly **one**
restricted user, Dennis Alessandro, and he is a working salesperson with 3,534
customers. Testing visibility against him means one of three things, all bad:

1. **Logging in as him** — you need his password, so either it gets shared or it gets
   reset out from under him mid-workday. His session is his livelihood.
2. **Re-levelling him** — changing `Access_Level__c` or `Hierarchy_Level__c` to see
   what a different role sees changes *his* access while he is using the portal, and
   the wrong value either blinds him or shows him the whole tenant.
3. **Reassigning his records** — moving `Sales_Rep__c` to observe the filter changes
   who owns real deals, and Salesforce keeps no undo for that.

A test record can be re-seeded. **A person's live access cannot be un-broken while
they are mid-sale**, and the failure is silent from your side and immediate from
theirs.

There is a second reason, the same one the test-record rule rests on: a fixture must
be able to **fail loudly**. The ZZ users span every access level, both dealer sides,
a null dealer and an inactive one, so a scope bug shows up as one user seeing the
wrong set. One live rep can only ever demonstrate one path, and the paths that matter
most — dealer scope, `none` scope, cross-dealer denial — have no live user at all.

**Never substitute a real account to fill a gap in the fixtures.** If a fixture is
missing, add it to the seed script. `scripts/verify-access-matrix.mjs` and
`scripts/probe-cache-reachability.mjs` both take credentials only from
`sundial/test-users` by design.


### ⚠️ Bulk data fixes: canary first, and mind the recalc Flow

**Any script that writes more than a handful of Salesforce records must write ONE record
first, re-read it, and abort if a field it did not write has changed.**
`scripts/fix-burden-rate-percent-domain.mjs` is the reference implementation.

This is not belt-and-braces, it is the *only* check available: **the integration user
cannot read `FlowDefinitionView` or `ApexTrigger`** (both return `INVALID_TYPE` — no View
Setup permission), so there is no way to ask the org what automation is live. The repo
cannot answer it either — `salesforce/flows/` holds drafts that may never have been
deployed. A canary write is empirical where everything else is assumption.

⚠️ **`Sundial_Budget_Recalc_Trigger` is currently a DRAFT — it has never been deployed, and
the SF→AWS platform-event relay was never wired** (see TASKS.md). It lists ~60 fields as
`ISCHANGED` inputs, including every adder, NS block, burden rate and cost parameter.

**When that Flow is activated, bulk data fixes on `Sundial_Solar__c` must deactivate it
first**, then reactivate afterwards. Otherwise a fix touching N records fans out to N
platform events and N Lambda invocations — and today, with 83% of Solar records carrying a
blank sales company, most of those would come back as `SALES_COMPANY_MISSING` errors
written to N records.

On 2026-08-24 a 4,473-record burden-rate fix ran with no fan-out at all. That was **an
accident of sequencing, not a design property** — the Flow simply wasn't live yet. Do not
let its absence today become an assumption tomorrow; the canary is what carries the rule
forward when nobody remembers this note.

`Sundial_Customer__c` has no such trigger, which is why Customer is the safer object to
probe and test against.

### Git Workflow

- **`master` is the mainline in THIS repo (sundial-core) — not `main`.** Deployed code
  lives on the pushed mainline, never on a local-only branch: merge and push `master`
  in the same pass that deploys.
  - Note the asymmetry: the **harmon-crm** repo's mainline is **`main`**. Two repos,
    two names — check which one you are in before merging.
  - History: this repo briefly had an orphan `main` holding only a README, unrelated to
    `master` (no common ancestor). It was the GitHub default branch, which made tooling
    and `git log main` point at an empty tree. The README was ported onto `master` and
    `main` retired.
- Feature branches: `feature/sundial-customer-object`, `feature/acumatica-customer-sync`, etc.
- Descriptive commit messages
- Claude Code handles Git, Tim reviews and approves

---

## Documentation Requirements

Claude Code MUST maintain these files as work progresses:

### PROGRESS.md
- Chronological log of what was built, dated entries
- Bugs found and fixed
- Architectural changes noted

### TASKS.md
- Roadmap and to-do list by phase
- Status markers: `[ ]` TODO, `[x]` DONE, `[~]` IN PROGRESS, `[!]` BLOCKED

### DECISIONS.md — canonical here (sundial-core is self-contained)

sundial-core is the self-contained backend base copied to stand up new tenants, so it carries its OWN decision log and does not depend on harmon-crm docs.

- `DECISIONS.md` (this repo, repo root) — append-only ADRs; **canonical for backend decisions.** Seeded D-001…D-037 from the shared pre-split log; new backend decisions increment here (D-038+). Record any new backend architectural decision here (and update this CLAUDE.md). Numbering caution: coordinate before reusing a D-number on the harmon-crm side (see the provenance note in DECISIONS.md).

**DISCOVERY.md** is NOT carried into sundial-core (it's Harmon discovery prose, product-scoped): it lives only in the harmon-crm repo (`C:\Users\TimMurphy\Projects\harmon-crm\DISCOVERY.md`). A few backend docs still reference it — treat those as pointers to the product repo, not a build dependency.

### docs/ folder

- `docs/salesforce-schema.md` — Full custom object schema, field definitions, relationships, snapshot pattern, sharing architecture. sundial-core owns its copy (self-contained base); synced up to the harmon-crm content 2026-07-21.
- `docs/api-endpoints.md` — Canonical reference for the deployed API Gateway routes, Lambda mappings, request/response shapes
- `docs/caching-architecture.md` — Supabase cache layer, read/write paths, invalidation, Platform Events, always-fresh operations
- `docs/file-storage.md` — S3 bucket structure, file metadata, Lambda functions, portal UI, XFiles Pro integration, Dropbox sync
- `docs/multi-client-deployment.md` — Multi-client deployment pattern, what's shared vs forked, new client checklist, config-driven customization
- `docs/portal-feature-inventory.md` — **The manifest of what the portal platform includes** (D-025 amendment 1): one row per user-facing capability — harmon-crm commit + files, the sundial-core dependency, Platform / Config / Code, the new-client step. A new client's fork is checked against it
- `docs/reporting-module.md` — The reporting module design (D-087): reports on the cache, R0–R4. `docs/reporting-cache-coverage.md` is GENERATED by `scripts/generate-report-columns.mjs` (what each cache table carries, what was refused and why)
- `docs/acumatica-integration.md` — API endpoints, payloads, queue config (create when Acumatica work starts)
- `docs/service-workflows.md` — Service ticket lifecycle, intake patterns, dispatch logic
- `docs/migration.md` — Sunbase, HCP, and Dropbox migration plans
- `docs/integrations/` — One file per external system (acumatica, stripe, dropbox-sync, xfiles-pro, sitecapture). Written so far: `aurora-api-reference.md`, `aurora-inbound.md`, `acumatica-budget-push.md`, `budget-recalc-relay.md`, `auth-email-ses.md`, `retell-welcome-call.md`, `sms-twilio.md`, `stripe.md`, `service-club.md`, `push-notifications.md`, `tcd-leads.md`, `acumatica-tax.md`

**Standing instruction:** After completing any feature, Claude Code must:
1. Update PROGRESS.md
2. Check off the task in TASKS.md
3. Update affected docs/ files
4. If an architectural decision was made or changed, update this repo's `DECISIONS.md` (backend-canonical) and this CLAUDE.md

**Standing rule — the portal feature inventory (D-025 amendment 1, 2026-10-09):** any PROGRESS entry — in this repo or in harmon-crm — that adds a **platform-level portal feature** (something a user of any client's portal would see or do, not a Harmon-only tweak or a backend-only change) must add its row to `docs/portal-feature-inventory.md` **in the same change**: feature · harmon-crm commit + files · the sundial-core dependency (route → Lambda, SQL file, Secrets Manager block, EventBridge rule, S3 CORS, or "client-side only") · Platform / Config / Code · the step a new client must repeat. A change that alters an existing row's dependency or new-client step updates that row. **The inventory is the manifest a new fork is checked against:** every row is present and working in the fork, or named in the fork's `CLIENT_DIVERGENCE.md`; anything else is a missing improvement. A setup step a feature needs that is not on the new-client checklist (`docs/multi-client-deployment.md`) goes on the checklist in the same change.

---

## Communication Style

(From TAG CLAUDE.md, applies here too)

- Tim needs plain English explanations
- Explain trade-offs in practical terms
- Don't assume Tim knows terminal commands, Git concepts, or deployment patterns without checking
- Tim prefers ease of setup over complexity
- Tim prioritizes working software over perfect architecture
- When in doubt, choose simpler and note future improvements
- **Windows-specific:** Use PowerShell commands and Windows file paths. WSL 2 and Docker Desktop for Windows where relevant
- **Always end a session's file changes with the exact git commands to commit them** (branch check, the explicit `git add` list, and the `git commit` with the attribution lines) — Tim runs them; never assume he will compose them (2026-09-11)

---

## Phasing Summary

(Detailed scope in SOW; this is the headline view)

**Phase 1 — Core Platform, Acumatica Integration, Residential Solar, Roofing**
Foundation build. Core Platform, Acumatica integration (full), Sundial_User__c, Sundial_Customer__c, Sundial_Solar__c, Sundial_Roofing__c, Sundial_PO__c, Sundial_PO_Credit__c. Sunbase data migration for residential and roofing. Dropbox documents migrated to S3 with sync-back established. Residential and roofing teams go live.

**Phase 2 — Service Operations**
Service module replacing Housecall Pro: the seven service objects (D-072 — estimate, job, service call, price book item, line, invoice, payment), dispatch board (FullCalendar Premium), mobile PWA with GPS and geofencing, Stripe payments, customer notifications, HCP data migration. Service team goes live, HCP decommissioned.

**Phase 3 — Commercial Solar and Feature Improvements**
Sundial_Commercial__c module, Sunbase commercial migration, Sunbase fully decommissioned. Feature improvements identified through Phase 1 and 2 use. Optional advanced capabilities: install scheduling state machine, service plan e-commerce, customer self-service booking, route optimization.

**Add-On Services (post-Phase 3, separately sold)**
AI after-hours intake (Retell.ai), inbound/outbound call handling, marketing email campaigns, AI customer troubleshooting, continued platform development.

---

## External Service Credentials Needed

Before starting Phase 1 development:

**Completed:**
- [x] GitHub repo created at `https://github.com/ConstructiveOps/harmon-crm`
- [x] Vercel project connected to repo
- [x] Supabase project created, URL and keys captured to `.env`
- [x] AWS access for Lambda + S3 + SQS (existing IAM credentials in use)
- [x] Salesforce Sundial Integration User provisioned
- [x] Salesforce Connected App `Sundial Portal` with JWT bearer flow configured

**Pending:**
- [ ] **Harmon Acumatica API credentials and sandbox tenant URL** (request during ongoing conversations)
- [ ] **Harmon Dropbox API access** for the sync-back Lambda (request alongside Acumatica)
- [ ] Harmon branding: logo (SVG), brand colors, favicon, desired domain
- [ ] **Sunbase export credentials or data export** for migration
- [ ] FullCalendar Premium license (Phase 2)
- [ ] **Harmon Stripe account credentials** (Phase 2)
- [ ] **Housecall Pro export credentials or data export** for migration (Phase 2)
- [ ] **Nonstop Automation webhook configuration** (sometime during Phase 1)

## XFiles Pro Configuration Tasks

XFiles Pro requires manual per-object configuration in Salesforce for the file path pattern. Path pattern uses `SUNDIAL/{record_id}/` (matching the existing OPS prefix pattern Tim's already using for Solar_Project__c). To configure before Phase 1 file features go live:

- [ ] Configure XFiles Pro for `Sundial_Customer__c` with path pattern `SUNDIAL/{record_id}/`
- [ ] Configure XFiles Pro for `Sundial_Solar__c` with path pattern `SUNDIAL/{record_id}/`
- [ ] Configure XFiles Pro for `Sundial_Roofing__c` with path pattern `SUNDIAL/{record_id}/`
- [ ] Configure XFiles Pro for `Sundial_PO__c` with path pattern `SUNDIAL/{record_id}/`
- [ ] Configure XFiles Pro for `Sundial_Service_Job__c` (Phase 2 — after the D-072 package deploys)
- [ ] Configure XFiles Pro for `Sundial_Service_Call__c` and `Sundial_Estimate__c` (Phase 2)
- [ ] Configure XFiles Pro for `Sundial_Commercial__c` (Phase 3, but can be done now)

This is Tim's manual configuration step inside Salesforce; Claude Code does not need to do this. Once configured, files written by Sundial via Lambda to `SUNDIAL/{record_id}/...` will automatically appear in XFiles Pro on the corresponding Salesforce record, and vice versa.
