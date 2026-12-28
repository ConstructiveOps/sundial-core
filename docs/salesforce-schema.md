# Sundial — Salesforce Schema

> Full schema reference for the Sundial platform's Salesforce data model.
> Update this file as objects, fields, or relationships change.

---

## Naming Convention

All Sundial custom objects use the `Sundial_` prefix. All custom field API names use snake_case with `__c` suffix per Salesforce convention. Field labels are human-readable (no underscores).

Examples:
- Object: `Sundial_Customer__c` (label: "Customer")
- Field: `Customer_Name_at_Creation__c` (label: "Customer Name at Creation")

---

## Custom Object Catalog

### `Sundial_Tenant__c`

**Purpose:** Tenant anchor for the multi-client model. Each Sundial client (tenant) gets exactly one `Sundial_Tenant__c` record. The `Client__c` lookup on every other Sundial object points to this object, making it the single per-tenant isolation anchor.

**Key Fields:**
- `Name` — Standard Name field holds the tenant slug. The first record is named `harmon`, matching `VITE_TENANT_ID`, the S3 tenant prefix, and the `client-config.ts` tenant identifier.

**Intentionally minimal:** No fields beyond the standard `Name` for now. The object exists to provide a stable, dedicated tenant identity (a tenant is not a person), separate from the user/permission model. Additional tenant metadata fields can be added later if needed.

**Relationships:**
- Referenced by every Sundial object via the `Client__c` lookup (the per-tenant isolation anchor).

**Note:** This supersedes the earlier approach in which the tenant was effectively the top-level `Sundial_User__c` record (`Hierarchy_Level__c` = "Client"). The "Client" hierarchy level still exists as a user permission tier, but it is a separate concept from tenant ownership. See DECISIONS.md D-034.

---

### `Sundial_Dealer__c`

**Status:** package ready (`salesforce/v6-access-model/`), **deploy pending** as of 2026-08-27.
**Purpose:** A selling organization *within* a tenant — the dealers Harmon sells through, plus Harmon Solar itself as the internal one. This is the object that lets row visibility be an **id equality on an indexed column** instead of a name match against a picklist string. Companion: **D-064** and [`access-model.md`](access-model.md) §2.1.

**Key Fields:**
- `Name` — the display name ("Heavenly Power", "Harmon Solar"). The **only** string anything matches on, and only once, in the one-time backfill. No read path resolves a dealer by name.
- `Client__c` — Lookup → `Sundial_Tenant__c`, **required**, delete constraint Restrict. Tenant isolation key, same role as on every other Sundial object (D-034/D-035).
- `Is_Internal__c` — Checkbox, default false. True for Harmon Solar. **Informational only — it grants nothing.** Scope comes from `Access_Level__c` alone, so an internal dealer's rep is an `own`-scope user exactly like an external dealer's rep.
- `Active__c` — Checkbox, **default false**. An inactive dealer's users resolve to scope `none` and see **nothing** — the same answer as a null dealer, deliberately (fail closed). Defaults to false so a dealer created by hand starts with no access and is switched on as a decision.
- **The dealer's commercial terms (D-085, 2026-10-22, package `salesforce/v9-dealer-terms/`):**
  - `Redline_PPW__c` — Currency(14,4), "Redline $/W". The commission redline for every financing partner except LightReach.
  - `Redline_LightReach_PPW__c` — Currency(14,4), "Redline $/W (LightReach)".
  - `Acumatica_Vendor_ID__c` — Text(20). The vendor the commission POs are raised against; set by Constructive Ops once Harmon finance creates it. Left blank on the internal dealer and while a vendor is inactive.
  - `Acumatica_Vendor_Name__c` — Text(80), informational.
  - Read by `Commission_Redline_PPW__c` on Customer (and through it on Solar) for deals created on/after 2026-09-04. A blank rate is a blank redline, never a default. Seeded by `scripts/backfill-dealer-terms.mjs` (Harmon Solar 2.20 / 2.10, Invictus Energy 1.75 / 1.65, everyone else 1.85 / 1.65).

**Relationships:**
- `Dealer__c` on `Sundial_User__c`, `Sundial_Customer__c`, `Sundial_Solar__c`, `Sundial_Roofing__c`, `Sundial_Commercial__c` — all optional lookups, all `deleteConstraint = Restrict`.

**Why Restrict everywhere:** `SetNull` would let deleting a dealer silently unshare every deal it owned. The records would stay, look normal, and quietly become invisible to the people selling them. `Restrict` makes that an error at the moment of deletion. The integration user's permission set grants create and edit but **not delete**, for the same reason.

**`Sales_Company_Value__c` is deliberately absent.** The approved design specified it as a unique per-tenant join key onto the sales-company picklist. Phase 0 proved it cannot exist — the two dealer picklists carry 110 and 56 values with only 36 exact matches, plus near-miss spellings an exact join drops *silently*. D-064 **A1** then removed the need for it by deriving a deal's dealer from its rep. Do not add it back; the residue is a reviewed CSV, [`integrations/dealer-aliases.csv`](integrations/dealer-aliases.csv), used only by the one-time Solar backfill.

---

### `Dealer__c` — the lookup on users and deals

Added by the same package to five objects. Two distinct jobs, worth not confusing:

| Object | What it means | Written by |
|---|---|---|
| `Sundial_User__c` | The dealer this user **sells for**. The only source of a sales user's dealer scope. Null on Harmon staff (tenant scope does not read it); **null on a sales-role user means they see nothing**, not "all dealers". | `sundial-user-admin` only |
| `Sundial_Customer__c`, `Sundial_Solar__c` | The dealer that **owns the deal**. | Server only |
| `Sundial_Roofing__c`, `Sundial_Commercial__c` | Same, but not load-bearing — those modules are denied to every sales scope (§3.1). | Server only |

**On a deal it is derived from the rep, and from nothing else (D-064 A1):**

```
Dealer__c := Sales_Rep__r.Dealer__c
```

stamped by the server on create and **re-stamped on any `Sales_Rep__c` change**. The re-stamp is the half that is easy to omit: stamping only on create leaves a reassigned deal carrying the *old* rep's dealer — shared with an organization that no longer sells it — and nothing surfaces it, because the record looks correct to everyone except the people who should no longer see it.

**The commission redline follows the dealer for deals created on/after 2026-09-04 (D-085).** `Commission_Redline_PPW__c` on Customer reads `Dealer__r.Redline_LightReach_PPW__c` / `Dealer__r.Redline_PPW__c` (no dealer ⇒ blank). On Solar it reads its Customer's redline when the Customer was created on/after the cutover. Records created before it keep the legacy picklist rates. `Dealer_Display_Name__c` ("Dealer (based on Sales Rep)") shows `Dealer__r.Name` on both objects. `Sales_Rep_Name__c` coalesces the lookup's name with the legacy text (Customer `Sunbase_Sales_Rep__c` → `Dealer_Name__c`; Solar `Sales_Representative__c` → `Third_Party_Sales_Representative__c` → the sales company).

**The sales-company picklists are not an ownership source.** `Sundial_Customer__c.Dealer_Name__c`, `Sundial_Customer__c.Sales_Company__c` and `Sundial_Solar__c.Sales_Company_Harmon_Solar_or_Third__c` stay what D19 made them — the commission discriminator, **for records created before 2026-09-04 only** (D-085) — and nothing on a read path consults them. `Dealer_Name__c` is populated on **13 of 31,637** customers and does not contain "Harmon Solar" at all; deriving ownership from it would leave essentially every customer invisible to dealer scope.

**A sales role can never write either field.** `Sales_Rep__c` and `Dealer__c` are on the protected list (§3.4): a PATCH naming one is rejected outright, not ignored.

---

### `Sundial_User__c`

**Purpose:** Represents portal users (Harmon employees, dealers, sales reps) and their organizational hierarchy. Does NOT represent Salesforce login users; Harmon users authenticate via Supabase.

**Key Fields:**

**Access control (D-043, D-064).** `Access_Level__c` is the ONLY input to role
resolution in the access model; the three hierarchy fields below it are legacy.

- `Access_Level__c` — Restricted picklist: **Executive, Manager, Admin, Sales Dealer,
  Sales Rep, Technician** (nillable). The single input to the D-064 scope resolution:
  Executive/Manager/Admin → `tenant`, Sales Dealer → `dealer`, Sales Rep → `own`,
  Technician → `none`, and null/unknown → `none` (fail closed). Surfaced on
  `GET /auth/me` as `user.accessLevel`.
- `Super_Admin__c` — Checkbox, default false. Gates the Manage Users surface **only**,
  and implies nothing about record scope. **Set exclusively by hand in Salesforce;
  never writable through any Sundial endpoint** (D-043). Read as a strict boolean
  (`=== true`, fail closed). `sundial-user-admin` refuses to create a user that
  combines it with a sales access level (D-064 §1.2).
- `Hierarchy_Level__c` — Restricted picklist, **required**: Client, Dealer, Manager,
  Sales Rep, Sales Manager, Technician. *(The last two were added 2026-08-27; the
  documented list previously read "Client, Dealer, Sales Manager, Sales Rep", which
  never matched the org — `Manager` was live and `Sales Manager` was not.)*
  **DEPRECATED as an input.** Since 2026-08-27 `sundial-user-admin` **derives** it
  from `Access_Level__c` (Sales Rep → `Sales Rep`, Sales Dealer → `Sales Manager`,
  everything else → `Client`) and it is never accepted from request input. It is kept
  and written only because the field is required; after D-064 Phase 3 nothing reads
  it. Until then the TEMP guard in `sundial-sf-query` keys on the exact string
  `"Sales Rep"`, which is why the derivation matters.
- `Parent_User__c` — Lookup to `Sundial_User__c` (self-referential). **UNREAD.**
  `lib/identity.js` returns it as `parentUserId` and no Lambda or frontend consumes
  it. D-064 replaces the intended tree-walk with `Sundial_User__c.Dealer__c`.
- `Supabase_User_Id__c` — External ID, links to Supabase auth user record
- `First_Name__c` — Text
- `Last_Name__c` — Text
- `Email__c` — Email
- `Phone__c` — Phone
- `Active__c` — Checkbox
- `Client__c` — Lookup to `Sundial_Tenant__c` (the tenant anchor; "harmon" record), used for sharing scope across multi-client deployments. (Previously pointed to the top-level `Sundial_User__c` org record; superseded by `Sundial_Tenant__c` per DECISIONS.md D-034. API name unchanged: `Client__c`.)
- `Default_Department__c` — Picklist: Residential Solar, Roofing, Service, Commercial (controls portal landing experience)
- `Roles__c` — Multi-select picklist (Dispatcher, Office Admin, Project Manager, Sales Rep,
  Sales Manager, Technician, Executive). **UNUSED — zero code references in either repo.**
  Intended for cross-departmental access and never wired up. Kept, unread, documented
  as unused (D-064 §10); if cross-department module access is ever needed, the module
  gate in §3.1 of `access-model.md` is the hook and that is a new decision.
- `Dealer__c` — Lookup to `Sundial_Dealer__c`. **DOES NOT EXIST YET** — added in D-064
  Phase 1 (`salesforce/v6-access-model/`). It will carry dealer-scope row visibility;
  a sales-role user with a null `Dealer__c` resolves to scope `none`, never "all dealers".

**Relationships:**
- Self-lookup via `Parent_User__c`
- Referenced by every project object as `Sales_Rep__c`, `Project_Manager__c`, `Assigned_Tech__c`, etc.

---

### `Sundial_Customer__c`

**Purpose:** Customer and address hub. Single record represents an address and the current occupant/contact. Serves as Lead, Opportunity, and ongoing Customer record throughout the lifecycle. New person at same address or existing person at new address updates this record; historical accuracy is preserved via the snapshot pattern on project records.

**Key Fields:**
- `Name` — Text (standard record Name field; holds the current occupant/contact name. NOT a `Customer_Name__c` custom field — corrected 2026-07-21 after the Acumatica push read the wrong API name)
- `Street__c` — Text
- `City__c` — Text
- `State__c` — Picklist or text
- `Postal_Code__c` — Text
- `Country__c` — Picklist (default US)
- `Primary_Phone__c` — Phone
- `Primary_Email__c` — Email
- `Alternate_Contact_Name__c` — Text
- `Alternate_Contact_Phone__c` — Phone
- `Alternate_Contact_Email__c` — Email
- `Is_Company__c` — Checkbox (D-081, 2026-10-07). The record is a COMPANY — SunRun, APS, a manufacturer — that can be a job's payer. Its name is `Company_Name__c`; First / Last on a company are its contact (printed "Attn:" on the invoice), never its name.
- `Company_Name__c` — Text(255) (D-081). The display name of a company (`lib/customer-name.js` `customerDisplayName`: company name when `Is_Company__c` and set, else First + Last, else `Name`). Searched by the customer search (the Bill To picker).
- `Warranty_Notes__c` — Long Text Area(32768) (D-081, 2026-10-07; cache column `warranty_notes`).
- `Description__c` — Long text. **The Service intake's "Tell us more about your issue"** (the popups' `intake.description`, the customer page's Intake tab; the HCP import put HCP's customer notes here). Nothing but a person and the import writes it.
- `Acumatica_Project_Description__c` — Text (2026-10-16, Setup). The Acumatica project's Description, composed by Tim's Flow (`Name - Utility Partner Type`); `sundial-acumatica-push` reads it for `Description` on project create. Until 2026-10-16 the Flow wrote this into `Description__c` and overwrote the office's intake notes on every save (Harmon: Blake Stoddard, Erin McNamara).
- `Status__c` — Picklist: Lead, Opportunity, Customer, Past Customer
- `Lead_Source__c` — Picklist
- `Lead_Date__c` — Date
- `First_Contact_Date__c` — Date
- `Active__c` — Checkbox
- `Client__c` — Lookup to `Sundial_Tenant__c` (tenant anchor) for sharing scope
- `Notes__c` — Long text

**Design Request fields (Aurora integration — D-047).** The Design Request lives on the **Customer**, not on a project: no `Sundial_Solar__c` record exists at design-request time (one is created only after the proposal is done and docs are signed). `POST /customers/{recordId}/design-request/submit` reads these fresh at submit time. Verified against the live describe 2026-08-03 unless noted.

- `Project_Type__c` — Picklist: Solar Only, Battery and Solar, Battery Only
- `Existing_Solar_System__c` — Checkbox
- `Existing_Panel_Count__c` — Number
- `Design_Turnaround__c` — Picklist: **In Home**, Within 2 Hours, Next Day
- `Proposed_Panel_Type__c` — Picklist (5 panel SKUs)
- `Inverter_Type__c` — Picklist (24 inverter SKUs)
- `Battery_Type__c` — Picklist: Tesla Powerwall 3, FranklinWH aPower2, Enphase IQ, SolarEdge, Other
- `Battery_Quantity__c` — Number
- `For_Profit_PPW__c` — Text(50)
- `Annual_Usage_kWh__c` — Number
- `Utility_Company__c` — Picklist (AZ utilities)
- `Appointment_DateTime__c` — Datetime
- `Proposed_Panel_Count__c` — Number
- `Offset_Requested__c` — Text(50)
- `Financing_Type__c` — Picklist: Cash, Loan, Lease
- `Financing_Partner__c` — Picklist: Aurora, Cash, Credit Human, Enfin, GoodLeap, ICCU, Lightreach, Mosaic, Other, Sungage, Sunlight
- `Term__c` — **Multi-select** picklist: 5yr, 10yr, 15yr, 20yr, 25yr (values come back semicolon-joined)
- `APR__c` — Percent
- `Design_Notes__c` — Long textarea — **DOES NOT EXIST YET**; to be created. The Lambda filters its field list against the live describe, so it is skipped until then and picked up automatically after.
- `Jan_Usage_kW__c` … `Dec_Usage_kW__c` — Number ×12, calendar order. These feed Aurora's consumption profile (`monthly_energy`, index 0 = January) — never reorder them.
- `Sent_to_Aurora__c` — **Datetime** (set to submit time; the *project-creation* idempotency marker)
- `Aurora_Project_ID__c` — Text(150), **External ID** (`externalId: true`, verified 2026-08-07). Written back after the Aurora project is created, and the upsert key for dealer-originated auto-creates (D-049).
- `Design_Request_Email_Sent__c` — Datetime — **DOES NOT EXIST YET**; to be created. Stamped only when the design-manager notification actually lands. Deliberately **separate** from `Sent_to_Aurora__c`: Aurora project creation must be once-only, but the notification (which *is* the design request, since Aurora has no API for it) must stay retryable, or a failed email would leave an Aurora project that the design team never hears about. Describe-guarded — until it exists, re-submits keep re-sending. See D-047.

Only identity, address, and the 12 monthly usage values reach Aurora's API; every other field above travels to the design manager by email, because no Aurora endpoint accepts them. See `docs/integrations/aurora-api-reference.md`.

**Aurora inbound / signed-agreement fields (D-048).** Written by the `sundial-aurora-inbound` worker when Aurora's `agreement_status_changed` webhook reports `signed`. All on the **Customer** — no `Sundial_Solar__c` exists at signature time.

Existing (verified by describe 2026-08-03):
- `Proposal_Amount__c` — Currency ← `financing.system_price`
- `Contract_Price_Per_Watt__c` — Currency ← `system_price / system_size_stc` (Watts), 2dp
- `Financing_Type__c` — Picklist ← `financing_option` (loans→Loan, cash→Cash, lease→Lease; `ppa`/`levelized_ppa` have no match and are left unset + reported)
- `Financing_Partner__c` — Picklist ← `financier.provider`, matched case-insensitively against the live picklist; unmatched is left unset, never coerced to "Other"
- `Down_Payment_Amount__c` — Currency ← `down_payment` (loans only)
- `Final_System_Size_kW__c` — Number ← `system_size_stc / 1000`, 2dp
- `Final_Panel_Count__c` — Number ← sum of `bill_of_materials` quantity where `component_type = modules`
- `First_Year_kW_Production__c` — Number ← `energy_production.annual`. **⚠️ The label says kW; the value is kWh.** Aurora reports annual production in kWh and that is the number written — the field label is the inaccurate part. Renaming it is a separate cleanup.
- `Contract_Signed_Date__c`, `Sold_Date__c` — **Date** ← webhook **receipt** time as the America/Phoenix calendar date. Aurora's agreement object has **no `signed_at`** and the webhook carries no timestamp, so receipt time is the signing timestamp of record.
- `Loan_Term_Years__c` — Number ← `loans[0].duration_months / 12` (loans only)
- `Monthly_Payment__c` — Currency ← `monthly_payment_first_month` (loans) or `monthly_payment` (lease/ppa)

Lease/PPA-only financing fields (verified present by describe 2026-08-17; written on the non-loan branch, absent for cash and loans):
- `Energy_Rate__c` — Currency ← `financing.solar_rate`, the customer's **$/kWh energy rate**. **Not** `Solar_Price_per_Watt__c` — that is contract amount ÷ system watts, a different metric this pipeline writes as `Contract_Price_Per_Watt__c`. ⚠️ The field is Currency with **scale 2** (re-verified against the live org 2026-08-17 with a forced-refresh describe), so a rate like `$0.1425/kWh` stores as `0.14` — a ~1.8% error on a number that feeds customer-facing math. Widening it to 4 decimal places was attempted but **has not taken effect in the org**; see TASKS.md. Re-check with `describeObject('Sundial_Customer__c', { forceRefresh: true })` after saving.
- `Escalator__c` — Percent(4,2) ← `financing.escalation`. ⚠️ **Unit unverified.** A Salesforce percent field stores the percentage itself (`2.9` = 2.9%); Aurora's docs don't state whether `escalation` is a percentage or a fraction, and Aurora is inconsistent elsewhere (`annual_offset` is the string `"87%"`). The value is written **unconverted** — never a guessed ×100 — and the worker warns when it is `0 < x < 1`, the tell for a fraction. Note the precision ceiling too: `(4,2)` caps the field at `99.99`, which is ample for a percentage and would silently be wrong for a fraction.
- `upfront_payment` — **deliberately unmapped.** Aurora defines it nowhere, and the plausible readings (prepayment reducing the monthly vs. due-at-signing fee) belong in different fields. Not written until a real Participate payload proves its meaning (TASKS.md).

**DO NOT EXIST YET** — to be created (TASKS.md); the worker drops each from every query and PATCH until it does, and reports the gap in the notification email:
- `Aurora_Agreement_ID__c` — Text(100). Which agreement the status below refers to.
- `Aurora_Agreement_Status__c` — Picklist: `sent`, `viewed`, `signed`, `cancel-pending`, `canceled`, `declined`, `error`. Updated by **every** status event, guarded by a precedence rank so a late `viewed` can't regress a `signed`. The negative terminal values (`canceled`, `cancel-pending`, `declined`) are confirmed against Aurora before being applied, so a real post-signature cancellation **does** overwrite `signed` while a stale one does not (D-048 amendment).
- `Aurora_Agreement_Status_At__c` — Datetime. When that status was received.
- `Aurora_Proposal_Link__c` — URL(255) ← `proposal.proposal_link` (a link into Aurora's web app; there is no PDF from that endpoint).
- `Aurora_Signed_Email_Sent__c` — Datetime. Set only when the signed-agreement notification actually lands; it is the "signed processing completed" marker that makes a duplicate event a no-op and a partial run resumable. Same contract as `Design_Request_Email_Sent__c`.

The signed PDF is stored at `SUNDIAL/{customerId}/{agreementId}-signed-agreement.pdf` (deterministic, so a duplicate overwrites) and mirrored to Dropbox by the existing sync.

**Dealer-origination fields (D-049).** Written when a **signed** Aurora agreement arrives for a project no customer carries and the project has no `external_provider_id` — a third-party dealer's deal, originated entirely inside Aurora. The record is created by **upsert on `Aurora_Project_ID__c`**, which is what makes duplicate deliveries and concurrent workers converge on one record.

**DO NOT EXIST YET** — to be created (TASKS.md); describe-guarded, so the import succeeds without them and reports the gap:
- `Aurora_Dealer_Name__c` — Text(255). The dealer, resolved from the Aurora project's `partner_id` via List Partners (an Aurora "partner" is an external business user group = the dealer firm); falls back to the owning user's name via Retrieve User, then to the raw id.
- `Aurora_Import_Notes__c` — Long Text(32768). Everything Aurora returned that has no field of its own, as `key: value` lines under an `Auto-created from Aurora signed agreement <id> on <ISO date>` header: raw property address, country, salutation, mailing address, project type/status/tags, `partner_id` / `owner_id` / `team_id`, an out-of-picklist state, a skipped lead source or status/stage value.

Fields populated on an auto-created record (all existing): `Name` (from `customer_first_name`/`customer_last_name`, falling back to the Aurora project name, then `Aurora Project <id>`), `First_Name__c`, `Last_Name__c`, `Primary_Email__c`, `Primary_Phone__c`, `Street__c` / `City__c` / `Postal_Code__c` (from `location.property_address_components`), `State__c`, `Active__c` = true, `Client__c` (the tenant, resolved from `SUNDIAL_TENANT_SLUG`), and `Aurora_Project_ID__c` (the upsert key).

**Pipeline position on `signed` — applies to EVERY signed agreement (Tim, 2026-08-10).** Aurora's `signed` status translates to `Status__c` = **`Customer`** and `Stage__c` = **`Sold - Pending Review`** in Sundial, written by **both** paths: a customer auto-created from a dealer project (at insert) and a pre-existing customer matched by `Aurora_Project_ID__c` (on the signed write-back). Both values exist in the org (verified by describe). One shared helper (`customerCreate.js » buildSignedPipelineFields`) produces them so the two paths cannot drift.

`Status__c` is load-bearing — the org default is **`Lead`**, so without it a closed sale would sit in the CRM as a lead. **`Stage__c` is the notification mechanism:** Harmon's Salesforce alerts trigger off that Stage, which is why the SES email channel is deliberately left unconfigured. If the picklist value is ever renamed, the write is skipped with a warning **and those alerts silently stop firing** — the warning says so explicitly.

Not written on any other status: a non-signed event never moves the pipeline, a confirmed cancellation does not promote a dead contract, and a `signed` event that Aurora contradicts on re-read records Aurora's status only.

- `Lead_Source__c` needs a new picklist value **`Aurora - Third-Party Dealer`** (TASKS.md). The org's ~200-value list has no generic Aurora entry today, so the field is left unset with a warning rather than misattributing the sale to an existing partner value.
- Every picklist the import writes (`State__c`, `Lead_Source__c`, `Status__c`, `Stage__c`) goes through the same match-or-skip guard: matched case-insensitively, written in the **org's** canonical casing (their `State__c` list contains the typo `Il`, so a literal `IL` would otherwise fail), and — if the value has been renamed or removed — left unset with a warning and the intended value recorded in `Aurora_Import_Notes__c`. An invalid picklist value fails the entire insert, and a signed contract is not worth losing over a renamed picklist entry.

**Relationships:**
- One-to-many with `Sundial_Solar__c`, `Sundial_Roofing__c`, `Sundial_Commercial__c`, `Sundial_Service__c`
- One-to-many with standard `Asset` records (installed systems via custom lookup field on Asset)

**Important Note:** When ownership changes or address corrections happen, this record is updated in place. The project records' snapshot fields preserve "who was here when this work was done."

### Bill To — the payer is a customer record (D-081, 2026-10-07)

The service job's payer is two fields: **`Bill_To_Type__c`** (Customer / Internal Warranty / Manufacturer / Leasing Partner / Other — what KIND of payer; drives card-on-file, the hosted-page rule and the report marker) and **`Bill_To_Customer__c`** (Lookup → `Sundial_Customer__c` — WHO). The rules, enforced by `lib/bill-to.js` on every job write:

| Object | Field | Rule |
|---|---|---|
| `Sundial_Service_Job__c` | `Bill_To_Customer__c` | Null when the type is `Customer` (the job's own `Sundial_Customer__c` pays). REQUIRED for any other type (`400 BILL_TO_CUSTOMER_REQUIRED`). A customer in the same tenant. |
| `Sundial_Service_Job__c` | `Bill_To_Name__c` | DERIVED from the paying customer's display name on every write that touches the type or the payer. Callers cannot set it. A rename of the payer does not flow back (refreshes on the job's next Bill To save). |
| `Sundial_Estimate__c` | `Bill_To_Type__c` | Picklist, the job's five values (D-081 amendment 2, 2026-10-16). Blank reads as Customer. Copied job ↔ estimate at creation only (Create Job takes the estimate's; quick-create gives the estimate the job's); independent after. Does not change tax (the job's does). |
| `Sundial_Estimate__c` | `Bill_To_Customer__c` | Lookup → `Sundial_Customer__c`. The job's rule: null for type Customer, REQUIRED otherwise, same tenant. The estimate document prints this record's name / "Attn:" / address live. |
| `Sundial_Estimate__c` | `Bill_To_Name__c` | Text. DERIVED from the payer's display name; callers cannot set it. |
| `Sundial_Service_Invoice__c` | `Bill_To_Customer__c` | Snapshot at issue: the job's payer, or the job's own customer when the type is Customer. The record whose `Acumatica_Customer_ID__c` the future invoice push will use. |
| `Sundial_Service_Invoice__c` | `Bill_To_Name__c` | Snapshot at issue: the payer's display name. |
| `Sundial_Service_Invoice__c` | `Bill_To_Address__c` | Text(255). Snapshot at issue: the payer's site address as one line ("street, city, ST zip"), else its mailing address. |

**The invoice snapshots the JOB's Bill To, never the estimate's.** Estimate cache columns `bill_to_type`, `bill_to_customer_sf_id`, `bill_to_name` — `sql/2026-10-16_estimate_bill_to.sql`.

### The job's report dates (D-081 amendment 3, 2026-10-22)

Three Date fields Tim added in Setup on `Sundial_Service_Job__c` (no package; describe-confirmed 2026-10-21), typed by the office on the job page:

| Field | Label | Cache column |
|---|---|---|
| `Report_Uploaded_to_Partner_Portal__c` | Report Uploaded to Partner Portal | `report_uploaded_to_partner_portal` |
| `Report_Sent_to_Customer__c` | Report Sent to Customer | `report_sent_to_customer` |
| `Notes_Reported__c` | Notes Reported | `notes_reported` |

Any one going from blank to a date moves a job still before `Ready to Bill` to `Ready to Bill` in the same write (`sundial-sf-update`, `lib/job-status.js`); never backwards. Sending the job report does not stamp `Report_Sent_to_Customer__c`. Cache columns: `sql/2026-10-22_job_report_dates.sql`, not in the list projection.

**Customer follow-up (2026-10-22):** a write that sets `Sundial_Customer__c.Next_Follow_Up_Date__c` to a new date also sets `Follow_Up_Needed__c = true` (`lib/follow-up.js`, sf-update and the Service popups); clearing the date never touches the flag.

**Service calls:** `Sundial_Service_Call__c.Scheduled_Start__c` / `Scheduled_End__c` / `Status__c` are written only by `sundial-service-board` (the generic `PATCH /sf/servicecall` refuses them, `CALL_SCHEDULE_READ_ONLY`).

**Cost fields are Admin / Executive (D-072 amendment 13, 2026-10-16):** `Sundial_Price_Book_Item__c.Labor_Cost__c` / `Material_Cost__c` and `Sundial_Service_Line__c.Unit_Labor_Cost__c` / `Unit_Material_Cost__c` are never served to, or set by, anyone without `service.costing.read` / `.write` (`lib/cost-gate.js`).

The `-2` reissue re-snapshots; a void never rewrites. Cache columns: `bill_to_customer_sf_id` (job, invoice), `bill_to_address` (invoice), `is_company` / `company_name` / `warranty_notes` (customer) and the generated `display_name_sort` (customer; the Customer header's sort) — `sql/2026-10-07_company_customers.sql`.

---

### `Sundial_Solar__c`

**Purpose:** Residential solar projects.

**Key Architectural Fields (this object will have hundreds of fields total; this section lists the architecturally important ones):**

> **The 500-field cap (D-090, 2026-11-04).** `Sundial_Solar__c` reached Salesforce's 500 custom-field limit (Enterprise Edition). 24 unused fields were deleted to make room, listed in `salesforce/solar-field-cleanup-2026-11/fields.json`: the Permit Type / Applied Date / Received / Number / Fee 3 and 4 sets, Web Inspection Key Code 3 and 4, and 12 empty fields (`Sales_Rep_Email__c` was kept). The per-field audit is `docs/audits/solar-fields-2026-11.md`, and the values the deleted fields held are in `docs/audits/solar-fields-2026-11-backup.csv`. Before adding a field to this object, count what is left. When it is full again, start from the audit's C-bucket fields with ≤ 50 records (`node scripts/audit-solar-fields.mjs` re-runs it).

> **Internal-only fields (2026-11-05).** `Extended_Install_Reason__c` (Text 255, "Extended Install Reason") and `PTO_Approved_Date__c` (Date, "PTO Approved Date") were created by Tim in Setup, which brought the object to 478 custom fields. Both are office-only: `hidden` for Sales Rep and Sales Dealer on the Fields-by-Section sheet (pinned in `scripts/apply-dealer-visibility.mjs` OVERRIDES), so the field manifest never gives them to a sales role. Read and write for Admin / Executive / Manager (tenant scope, describe-driven); the integration user's describe says createable + updateable. Cache columns `extended_install_reason` / `pto_approved_date` (`sql/2026-11-05_solar_new_fields.sql`). On the Solar page, Extended Install Reason sits after Days to Glass on Roof and shows only while that formula is over 69 (the sheet's **Visible When** column, `Days_to_Glass_on_Roof__c > 69`; grammar in harmon-crm `scripts/lib/visible-when.mjs`). PTO Approved Date sits before Commission of System.

*Identity and snapshot:*
- `Project_Name__c` — Text
- `Sundial_Customer__c` — Lookup to `Sundial_Customer__c` (required, the current customer)
- `Customer_Name_at_Creation__c` — Snapshot, populated at record creation
- `Address_at_Creation__c` — Snapshot (full address concatenated or use separate snapshot fields)
- `Primary_Phone_at_Creation__c` — Snapshot
- `Primary_Email_at_Creation__c` — Snapshot

*Stage and assignment:*
- `Stage__c` — Picklist driving the sales/install pipeline
- `Sales_Rep__c` — Lookup to `Sundial_User__c`
- `Project_Manager__c` — Lookup to `Sundial_User__c`
- `Client__c` — Lookup to `Sundial_Tenant__c` (tenant anchor)

*System specs:*
- `System_Size_kW__c` — Number
- `Number_of_Panels__c` — Number
- `Inverter_Type__c` — Picklist
- `Battery_Included__c` — Checkbox
- `Battery_Capacity_kWh__c` — Number

*Budget (background calculation from Harmon's calculator):*
- `Project_Budget__c` — Currency (calculated)
- `Estimated_Material_Cost__c` — Currency
- `Estimated_Labor_Cost__c` — Currency
- `Target_Margin__c` — Percent
- `Calculated_Sale_Price__c` — Currency

*Integration:*
- `Acumatica_Project_Id__c` — Text, External ID
- `Solar_Project_Id__c` — Lookup or text reference to existing `Solar_Project__c` when synced for CO operations
- `Synced_to_Solar_Project__c` — Checkbox
- `Last_Sync_Date__c` — Datetime

*Related projects:*
- `Linked_Roofing_Project__c` — Lookup to `Sundial_Roofing__c` (when reroof is part of solar install)

*Plus hundreds of operational and stage-specific fields managed in Salesforce Setup.*

---

**Budget / Acumatica push fields** (used by `lambdas/sundial-acumatica-budget-push`; verified present on the live describe 2026-08-07 except the three `Budget_Push_*`, which the `salesforce/budget-push-fields/` Workbench package adds):

- `Contract_Amount__c` — Currency. The contract value. Feeds the two income budget lines: `GENM/BILLING` income = `Total_Material_Budget__c`, `BALANCE` income = `Contract_Amount__c − Total_Material_Budget__c` (the two sum to the contract). Distinct from the legacy look-alike `Contract_Amount_2__c`, which the budget system does not use.
- `Total_Material_Budget__c` — Currency. Material budget; the `GENM/MATERIAL` expense line and the `GENM/BILLING` income line.
- `Acumatica_Project_ID__c` — Text. The Acumatica `ProjectID` the push targets (e.g. `R269999`). Required before a push.
- `Budget_Calc_Status__c` — Picklist. Must be `Calculated` for the push gate to pass.
- `Budget_Finalized__c` — Checkbox. Set `true` by the worker on the first successful push; left `true` on re-pushes.
- `Budget_Push_Status__c` — Restricted picklist `Pushing` / `Pushed` / `Failed`. `Pushing` on the HTTP request; `Pushed`/`Failed` by the async worker. *(Added by the budget-push-fields package.)*
- `Budget_Pushed_At__c` — Datetime. Stamped on a successful push. *(Added by the package.)*
- `Budget_Push_Error__c` — Long Text Area (32768). Abort/failed-line reason; cleared on success. *(Added by the package.)*

### `Sundial_Roofing__c`

**Purpose:** Roofing projects. Used for roofing-only work (residential or commercial), and as the linked reroof record when a solar project includes a reroof.

**Key Architectural Fields:**
- `Project_Name__c` — Text
- `Sundial_Customer__c` — Lookup, required
- Snapshot fields (same pattern as solar)
- `Project_Type__c` — Picklist: Residential, Commercial, Reroof for Residential Solar, Reroof for Commercial Solar
- `Stage__c` — Picklist
- `Sales_Rep__c` — Lookup to `Sundial_User__c`
- `Project_Manager__c` — Lookup to `Sundial_User__c`
- `Roof_Type__c` — Picklist (asphalt, tile, metal, etc.)
- `Square_Footage__c` — Number
- `Layers_to_Remove__c` — Number
- `Decking_Replacement_Needed__c` — Checkbox
- `Linked_Solar_Project__c` — Lookup to `Sundial_Solar__c` (when part of a solar install)
- `Linked_Commercial_Project__c` — Lookup to `Sundial_Commercial__c` (when part of a commercial install)
- `Acumatica_Project_Id__c` — External ID
- `Client__c` — Lookup to `Sundial_Tenant__c` (tenant anchor)

*Plus hundreds of fields for material specifications, inspection results, warranty terms, etc.*

---

### `Sundial_Commercial__c`

**Purpose:** Commercial solar projects. Longer cycles, progress billing, change orders, AIA documentation.

**Key Architectural Fields:**
- `Project_Name__c` — Text
- `Sundial_Customer__c` — Lookup, required
- Snapshot fields
- `Stage__c` — Picklist
- `Sales_Rep__c` — Lookup to `Sundial_User__c`
- `Project_Manager__c` — Lookup to `Sundial_User__c`
- `System_Size_kW__c` — Number
- `Progress_Billing_Enabled__c` — Checkbox
- `AIA_Documentation_Required__c` — Checkbox
- `Retainage_Percent__c` — Percent
- `Linked_Roofing_Project__c` — Lookup to `Sundial_Roofing__c`
- `Acumatica_Project_Id__c` — External ID
- `Client__c` — Lookup to `Sundial_Tenant__c` (tenant anchor)

**Milestone fields (for Gantt view):**

Commercial projects follow a predictable lifecycle of named milestones. Rather than a child Milestone object, each milestone is represented by a set of fields directly on `Sundial_Commercial__c`. This keeps the data model flat, reportable, and within the 500-field budget while supporting the Gantt visualization in Phase 3.

For each of the following milestones, the object has four fields: `{Milestone}_Start__c` (Date), `{Milestone}_End__c` (Date), `{Milestone}_Status__c` (Picklist: Not Started, In Progress, Complete, Blocked, Cancelled), and `{Milestone}_Percent_Complete__c` (Percent).

Milestones:
- Site_Assessment
- Design_Development
- Permitting
- Procurement
- Construction
- Commissioning
- PTO
- Closeout

Total milestone fields: 8 milestones × 4 fields = 32 fields.

Additionally:
- `Critical_Path_Notes__c` — Long text for project manager commentary on dependencies and risks
- `Overall_Project_Percent_Complete__c` — Formula or stored field aggregating milestone completion

**Gantt Visualization:**

The Phase 3 Commercial dashboard renders a Gantt view by querying the milestone date/status/percent fields directly. No child object traversal needed. The Gantt library (Frappe Gantt or similar) accepts the milestones as a flat array of bars with start/end/percent attributes.

This pattern is Commercial-only. Residential Solar and Roofing projects use the standard `Stage__c` picklist and do not require Gantt visualization.

*Plus hundreds of additional fields for commercial-specific contract terms, change order tracking, etc., to be defined during Phase 3 discovery.*

---

### `Sundial_Service__c`

**Purpose:** Service ticket. Parent record for all service work. Children are individual visits.

**Cross-Module Tie:** Solar, Roofing, and Commercial projects flow into Service after PTO for future warranty and follow-up work. Service tickets carry lookups back to the originating project(s) so service techs can see project history, system specs, and prior work without leaving the ticket.

**Key Architectural Fields:**

*Identity and snapshot:*
- `Ticket_Number__c` — Auto-number
- `Sundial_Customer__c` — Lookup, required
- Snapshot fields (same pattern as solar projects)
- `Installed_System__c` — Lookup to standard `Asset` (when service is on a known system)

*Originating project links (cross-module ties):*
- `Originating_Solar_Project__c` — Lookup to Sundial_Solar__c (when this service is for a solar system installed by Harmon)
- `Originating_Commercial_Project__c` — Lookup to Sundial_Commercial__c (when service is for a commercial solar installation)
- `Originating_Roofing_Project__c` — Lookup to Sundial_Roofing__c (when service is warranty work on a roof installed by Harmon)
- These lookups enable the PWA to show "this is a warranty service on the install completed on [date]" context, surface system specs from the original project, and link to the install photos in the file system.

*Origin (intake):*
- `Intake_Channel__c` — Picklist: Phone, Email, Web Form, Monitoring Alert, Manufacturer Referral, Leasing Company, Online Booking
- `Intake_Date__c` — Datetime
- `Source_Email_From__c` — Email (for manufacturer/leasing intake)
- `Source_Email_Reference__c` — Text (case/ticket reference from sender)

*Triage and assignment:*
- `Priority__c` — Picklist: Low, Standard, High, Emergency
- `Status__c` — Picklist: New, Triaging, Remote Investigation, Scheduled, In Progress, Awaiting Parts, Awaiting Office Review, Ready to Bill, Invoiced, Paid, Closed
- `Service_Type__c` — Picklist: Warranty, Paid Service, Monitoring Follow-up, Maintenance, Upgrade
- `System_Ownership__c` — Picklist: Customer Owned, Leased, Third-Party Owned

*Work description:*
- `Issue_Description__c` — Long text
- `Initial_Remote_Diagnosis__c` — Long text

*Roll-ups from visits:*
- `Total_Visit_Count__c` — Computed by trigger/Flow from related `Sundial_Service_Visit__c` records where Visit_Type = Service
- `Total_Time_Minutes__c` — Computed by trigger/Flow
- `Total_Materials_Cost__c` — Computed by trigger/Flow

*Billing:*
- `Estimated_Cost__c` — Currency
- `Final_Cost__c` — Currency
- `Customer_Card_on_File__c` — Checkbox (Stripe customer reference exists)
- `Stripe_Customer_Id__c` — External ID
- `Stripe_Payment_Intent_Id__c` — Text
- `Payment_Status__c` — Picklist
- `Acumatica_Invoice_Id__c` — External ID
- `Client__c` — Lookup to `Sundial_Tenant__c` (tenant anchor)

---

### `Sundial_Service_Visit__c`

**Purpose:** Individual visit (on-site or remote) associated with field work. Used for service work AND for solar/roofing/commercial install crew time tracking. Same object, same GPS/clock fields, displayed differently in different areas of the PWA based on `Visit_Type__c`.

**Relationship to Parents:** The parent relationship is contextual. The object has lookups to all four project objects plus the service ticket; exactly one is populated per record, enforced by a validation rule. This trade-off (lookup rather than master-detail) gives us multi-purpose use of a single object at the cost of master-detail roll-up summaries. Roll-ups to the parent are handled by Apex triggers or Flow on visit close.

**Key Fields:**
- `Visit_Number__c` — Auto-number across all visits
- `Visit_Type__c` — Picklist: Service, Solar Install, Roofing Install, Commercial Install. Required. Drives validation logic for which parent lookup is required and which UI tab in the PWA displays the visit.
- `Sundial_Service__c` — Lookup to Sundial_Service__c (required when Visit_Type = Service)
- `Sundial_Solar__c` — Lookup to Sundial_Solar__c (required when Visit_Type = Solar Install)
- `Sundial_Roofing__c` — Lookup to Sundial_Roofing__c (required when Visit_Type = Roofing Install)
- `Sundial_Commercial__c` — Lookup to Sundial_Commercial__c (required when Visit_Type = Commercial Install)
- `Tech__c` — Lookup to `Sundial_User__c`
- `Additional_Techs__c` — Multi-record relationship handled by parallel `Sundial_Service_Visit__c` records (each tech on a multi-tech visit gets their own record, all sharing the same parent and time window)
- `Visit_Sub_Type__c` — Picklist: On-Site, Remote, Office Work (for service); In-Field, Travel, Prep (for installs)
- `Scheduled_Start__c` — Datetime
- `Scheduled_End__c` — Datetime
- `Actual_Start__c` — Datetime (set by clock-in)
- `Actual_End__c` — Datetime (set by clock-out)
- `Duration_Minutes__c` — Formula or stored, calculated from actual times
- `Clock_In_Latitude__c` — Number
- `Clock_In_Longitude__c` — Number
- `Clock_Out_Latitude__c` — Number
- `Clock_Out_Longitude__c` — Number
- `Geofence_Verified__c` — Checkbox (true if clock in/out within configured radius of the relevant address)
- `Notes__c` — Long text (tech's notes from this visit)
- `Work_Performed__c` — Long text (service-specific; surfaced only when Visit_Type = Service)
- `Install_Milestones_Completed__c` — Long text or multi-select (install-specific; surfaced only when Visit_Type is an Install type)
- `Materials_Used__c` — Related list of material usage records, or JSON field
- `Photos_Count__c` — Number (count of attached files)
- `Status__c` — Picklist: Scheduled, In Progress, Complete, Cancelled, No-Show

**Validation Rule:** Exactly one of the four parent lookups must be populated, and it must match the `Visit_Type__c` value (Service → Sundial_Service__c, Solar Install → Sundial_Solar__c, etc.).

**PWA Display Logic:**
The PWA has separate tabs/sections for Service and for Install. When a tech opens a visit:
- Under the Service tab: Surface service-related fields (Work_Performed, service ticket details, customer history)
- Under the Solar/Roofing/Commercial tabs: Surface install-related fields (Install_Milestones_Completed, project details, install address)
- GPS, clock in/out, notes, and photo capture are identical across all contexts

---

### `Sundial_PO__c`

**Purpose:** Purchase orders, to be mirrored to Acumatica. As in the org since 2026-12-28 (D-099, package `salesforce/service-po-2026-12/`). Service work orders only for now; only `sundial-service-po` writes one.

| Field | Type | Notes |
|---|---|---|
| `Name` | Auto-number `PO-00001` | The Sundial PO number |
| `Client__c` | Lookup → `Sundial_Tenant__c`, **required** | Tenant anchor. Until 2026-12-28 it pointed at `Sundial_User__c` |
| `Service_Job__c` | Lookup → `Sundial_Service_Job__c` | The work order |
| `Request_Id__c` | Text(100), **unique** | Which save made the PO, so a double click cannot make two (D-099 am. 4). In the package, **not deployed yet**. Not cached |
| `Vendor_ID__c`, `Vendor_Name__c` | Text | Acumatica's vendor |
| `Status__c` | Picklist: Draft, Pending Sync, Synced, Received, Paid, Closed, Cancelled | The PO's life. **Alone decides cost** |
| `Push_Status__c` | Picklist: Not Sent, Sending, Sent, Failed, Needs Check, Changed in Acumatica | The last exchange with Acumatica. Never decides cost |
| `Push_Error__c`, `Push_Attempted_At__c` | Long text, date/time | Never an amount in the error: the whole office can read it |
| `PO_Date__c`, `Notes__c`, `Created_By_User__c` | | |
| `Total_Amount__c` | Currency | **cost** |
| `Total_Credits_Amount__c` | Roll-up of the credits | **cost** |
| `Net_Amount__c` | Formula: total − credits | **cost**; what a PO costs |
| `Pushed_Amount__c` | Currency | **cost**; what Sundial last sent |
| `Acumatica_PO_Id__c` | Text(50), external id, **unique** | The Acumatica order number |
| `Acumatica_PO_Guid__c`, `Acumatica_Status__c`, `Acumatica_Synced_At__c` | | Read back from Acumatica |
| `Acumatica_Total__c` | Currency | **cost**; read back from Acumatica |
| `Linked_Solar_Project__c`, `Linked_Commercial_Project__c` | Lookups | Not used by service POs |
| `Custom_Acumatica_Field__c` | Text(255) | Unused; Harmon has not named the field |
| `Vendor__c` | Lookup → `Account` | **Unused, left in place** (D-099). The integration user cannot see it |

**cost** = in `lib/cost-gate.js`: hidden without `service.costing.read`. `Linked_Service_Ticket__c` was deleted 2026-12-28.

---

### `Sundial_PO_Line__c` (new 2026-12-28, D-099)

**Purpose:** One line of a PO. Auto-number `POL-00001`; sharing follows the PO.

`Sundial_PO__c` (master-detail) · `Client__c` → `Sundial_Tenant__c` (required) · `Item_Code__c` (the Acumatica InventoryID) · `Description__c` · `Quantity__c` · `Unit_Cost__c` (**cost**, 4 decimals) · `Line_Total__c` (**cost**, formula rounded to the cent) · `Sort_Order__c` · `Acumatica_Line_Guid__c`

`Sundial_Service_Line__c.Covered_By_PO__c` (lookup → `Sundial_PO__c`) says which PO buys that line's material.

---

### `Sundial_PO_Credit__c`

**Purpose:** Tracks credits and returns against POs. Solves the Acumatica gap where PO-level credit tracing does not exist natively. It has **no `Client__c`**, so it is not cached or listed by the generic routes.

**Key Fields:**
- `Sundial_PO__c` — Master-Detail to parent PO
- `Credit_Date__c` — Date
- `Credit_Amount__c` — Currency (**cost**)
- `Credit_Reason__c` — Picklist: Return, Damage, Pricing Error, Vendor Adjustment, Other
- `Description__c` — Text
- `Vendor_Credit_Reference__c` — Text (vendor's credit memo number)
- `Acumatica_Reference__c` — Text (if/when Acumatica gets a related AP credit record)
- `Status__c` — Picklist: Pending, Applied, Verified
- `Logged_By_User__c` — Lookup to `Sundial_User__c`

---

## Standard Objects in Use

### `Asset` (standard)

**Purpose:** Installed solar systems and other equipment at customer sites. One Asset per installed system. Links to `Sundial_Customer__c` and to the originating project record.

**Custom fields added to Asset:**
- `Sundial_Customer__c` — Lookup to `Sundial_Customer__c` (this is in addition to or instead of standard Account relationship)
- `Originating_Solar_Project__c` — Lookup to `Sundial_Solar__c`
- `Originating_Commercial_Project__c` — Lookup to `Sundial_Commercial__c`
- `System_Size_kW__c` — Number
- `Inverter_Manufacturer__c` — Picklist
- `Inverter_Model__c` — Text
- `Panel_Manufacturer__c` — Picklist
- `Panel_Count__c` — Number
- `Battery_Manufacturer__c` — Picklist (nullable)
- `Battery_Model__c` — Text
- `Battery_Capacity_kWh__c` — Number
- `Install_Date__c` — Date
- `Warranty_Inverter_Years__c` — Number
- `Warranty_Panels_Years__c` — Number
- `Warranty_Workmanship_Years__c` — Number
- `Warranty_Expiration_Date__c` — Formula

Standard `SerialNumber`, `InstallDate`, `Status` fields used per their normal Salesforce semantics where useful.

### `Pricebook2`, `Product2`, `PricebookEntry` (standard)

**Purpose:** Service price book. Office staff add/update products and prices; service tickets reference products on line items.

Used per standard Salesforce patterns. Single standard price book is fine for Sundial v1.

---

## Snapshot Pattern (Implementation Detail)

When any project record (`Sundial_Solar__c`, `Sundial_Roofing__c`, `Sundial_Commercial__c`, `Sundial_Service__c`) is created with a `Sundial_Customer__c` lookup, a Flow fires on create that copies the following from the linked Customer to the project record:

- `Customer_Name_at_Creation__c` ← `Sundial_Customer__c.Name`
- `Address_at_Creation__c` ← formatted from Customer's address fields
- `Primary_Phone_at_Creation__c` ← `Sundial_Customer__c.Primary_Phone__c`
- `Primary_Email_at_Creation__c` ← `Sundial_Customer__c.Primary_Email__c`

These snapshot fields are set once at creation and never updated automatically. They give historical accuracy if the Customer record later changes. The lookup to the current `Sundial_Customer__c` remains for current-state queries.

For queries:
- "Who was the customer when this project was done?" → use snapshot fields on the project
- "Who is at this address now?" → query the linked `Sundial_Customer__c`

---

## Sundial_Solar__c → Solar_Project__c Mirror

For Sundial residential solar projects that Harmon hands off to Constructive Operations for back-office services, a Flow mirrors data into the existing `Solar_Project__c` object that the Constructive Operations internal team uses.

**Trigger:** Flow fires when `Sundial_Solar__c.Send_to_Constructive_Ops__c` (checkbox) is set to true, or on stage transition to a designated "Ready for CO" stage.

**Direction:** Primarily one-way (Sundial → Solar_Project__c) for most fields. Specific operational fields (install date confirmations, document approvals, status updates) flow back from Solar_Project__c → Sundial.

**Source of Truth:** Field-by-field policy lives in `docs/integrations/co-ops-sync.md` (to be created during Phase 1 development).

**Failure Handling:** Mirror failures land in a Salesforce-side error log; Sundial continues to function independently if the mirror fails.

---

## Sharing Architecture

Sundial data lives alongside other Constructive Operations clients in the same Salesforce org. Data isolation is achieved via:

1. **`Client__c` lookup on every relevant record.** Points to the `Sundial_Tenant__c` record representing the client organization / tenant (e.g., the "harmon" tenant). `Client__c` appears on every Sundial object as the per-tenant isolation anchor. (Previously pointed to the top-level `Sundial_User__c` org record; superseded by `Sundial_Tenant__c` per DECISIONS.md D-034. API name unchanged.)
2. **Org-wide defaults set to Private** on Sundial custom objects.
3. **Criteria-based sharing rules** based on `Client__c` field value.
4. **Sundial Integration User** owns most records by default; explicit sharing is granted to Tim (admin) and any cross-client roles.
5. **Role hierarchy within a client** ~~uses the `Sundial_User__c.Parent_User__c` chain~~ —
   **SUPERSEDED BY D-064.** `Parent_User__c` is unread by any code. Row visibility resolves
   from `Access_Level__c` to a scope (`tenant`/`dealer`/`own`/`none`) and filters on
   `Sales_Rep__c` or `Dealer__c` id equality. See `docs/access-model.md` §1.

**Important:** Salesforce native role hierarchy is NOT used to drive Sundial user visibility because Harmon users don't have Salesforce licenses. Visibility is enforced in the Lambda layer from the verified Supabase JWT (~~based on the `Sundial_User__c.Parent_User__c` chain~~ — **superseded by D-064**: the filter is an id equality on `Sales_Rep__c` / `Dealer__c`, applied before any caller filter). Every portal session reaches Salesforce through ONE integration user, so Salesforce profiles, roles and sharing rules can do nothing per user.

---

## Open Schema Decisions

These are still pending:

- **Vendor data model.** Custom `Sundial_Vendor__c` or standard `Account` with a Vendor record type. Likely Account with record type for simplicity, but confirm during Phase 1.
- **Multi-tech visit handling.** Junction object for multiple techs on one visit, or multiple parallel `Sundial_Service_Visit__c` records per ticket. Both work; decide based on reporting needs.
- **Material/inventory tracking depth.** Per-truck inventory is out of scope per Tim's prior decision. Per-job material usage will be tracked. Confirm exact data model during service module build.
- **Custom PO field name and content.** Awaiting finance discovery answer.
- **Acumatica template IDs and required field maps.** Awaiting finance discovery.
- ~~**Hierarchy_Level__c picklist for non-Harmon clients.**~~ **RESOLVED/OBSOLETE (D-064):** the
  field is derived and unread; `Access_Level__c` is what a new tenant configures. The live
  picklist is Client, Dealer, Manager, Sales Rep, Sales Manager, Technician.
- **Aurora Solar data references.** Out of Phase 1 scope; revisit when Aurora integration is in scope.

---

## Access model objects and fields (D-064, live 2026-08-28)

### `Sundial_Dealer__c` (custom object)

The organization a sales user sells for, and the anchor for `dealer` scope. One record
per dealer per tenant; 57 exist for Harmon, 5 active.

| Field | Type | Purpose |
|---|---|---|
| `Name` | Text | Dealer name, shown in the user form's Dealer dropdown |
| `Active__c` | Checkbox | **The off switch.** A sales user whose dealer is inactive resolves to scope `none` — they authenticate and see nothing (§2.1). Deactivating a dealer is how their people's access is turned off, so it must apply to EXISTING users, not only new ones |
| `Is_Internal__c` | Checkbox | Marks Harmon's own dealer. Carried on the AccessContext and **grants nothing** — an internal rep is still `own` scope |
| `Client__c` | Lookup(`Sundial_Tenant__c`) | Tenant isolation, as on every object |
| `Redline_PPW__c` / `Redline_LightReach_PPW__c` | Currency(14,4) | The dealer's commission redlines (D-085): the redline of every deal created on/after 2026-09-04 |
| `Acumatica_Vendor_ID__c` / `Acumatica_Vendor_Name__c` | Text(20) / Text(80) | The commission-PO vendor (D-085). Not yet read by `sundial-acumatica-commission-po` |

### `Dealer__c` — the lookup, on five objects

`Lookup(Sundial_Dealer__c)` on `Sundial_User__c`, `Sundial_Customer__c`,
`Sundial_Solar__c`, `Sundial_Roofing__c` and `Sundial_Commercial__c`.

**On a USER** it is the attribution: which dealer this person sells for. Required for
`Sales Rep` and `Sales Dealer` (`sundial-user-admin` refuses the create/PATCH without
it); null and unread on tenant-wide roles.

**On a RECORD** it is the sharing key that `dealer` scope filters on, and it is
**always derived from the rep, never set independently** (Amendment A1):

- **Create** stamps it from the creating rep's own dealer (§2.3 invariant 1).
- **Reassignment** re-derives it from the NEW rep in the same PATCH (§2.3 invariant 2).
  Stamping only on create would leave a reassigned deal pointing at the old rep's
  dealer — visible to a dealer that no longer sells it, invisible to the one that does,
  and nothing about the record would look wrong.
- A body that names `Dealer__c` on a create is **refused**; on a reassignment the
  derived value **wins** and the override is logged.

### `Access_Level__c` — the ONLY input to scope

Picklist on `Sundial_User__c`. Maps to a row-visibility scope in `lib/access.js`, and
nothing else feeds that decision:

| Value | Scope | Sees |
|---|---|---|
| `Executive`, `Admin`, `Manager` | `tenant` | every record in the tenant |
| `Sales Dealer` | `dealer` | records whose `Dealer__c` = their dealer |
| `Sales Rep` | `own` | records whose `Sales_Rep__c` = them |
| `Technician` | `none` | nothing (defined in Phase II) |
| null / unmapped | `none` | nothing — **fail closed** |

`Manager` here is an OFFICE manager (Harmon staff). A dealer's sales manager is
`Sales Dealer`. That distinction is the difference between seeing the whole tenant and
seeing one dealer's book.

### `Super_Admin__c`

Checkbox on `Sundial_User__c`. Gates Manage Users **only** and implies nothing about
scope. **Salesforce-set only** — no endpoint writes it (D-043). The combination
"super admin + sales access level" is refused on both doors of `sundial-user-admin`: it
would be a record-scoped account that can provision its way out of its own scope.

### `Hierarchy_Level__c` — DEPRECATED (kept, derived, unread)

Was the input to the TEMP Sales-Rep guard, which is **deleted** (§7.4, 2026-08-28).
Nothing on any read or write path consults it now.

It is still WRITTEN, derived server-side from `Access_Level__c` by
`sundial-user-admin` (`Sales Rep` → `Sales Rep`, `Sales Dealer` → `Sales Manager`,
everything else → `Client`), so the field stays internally consistent for reports and
for anyone reading it in Salesforce. It is never accepted from a request.

⚠️ **Do not reintroduce it as an authorization input.** Its failure mode is on record:
the guard keyed on the literal string `"Sales Rep"`, so a user mis-stamped by an old
`user-admin` default was served a different rep's entire book, and any value the guard
did not recognise got no restriction at all.

### `Roles__c` — UNUSED

Zero code references in either repo. Not read, not written, not part of the access
model. Left in place; a schema deletion is its own decision.

### `Sales_Rep__c` vs the legacy name fields

`Sales_Rep__c` (Lookup to `Sundial_User__c`) is the authoritative rep on
`Sundial_Customer__c` and `Sundial_Solar__c`, and the only one `own` scope filters on.

The legacy TEXT fields — `Sunbase_Sales_Rep__c` (Customer) and
`Sales_Representative__c` (Solar) — are migration artefacts. The TEMP guard filtered on
them by NAME; nothing does now. Phase 0 measured the id match and the name match as
returning identical sets for the one live restricted rep (3,534 Customer / 777 Solar,
zero difference either way), which is why no backfill was needed.
