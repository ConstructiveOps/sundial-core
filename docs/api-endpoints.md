# Sundial — API Endpoints

> Canonical reference for the deployed Sundial API. Every Lambda function reachable from the portal is documented here with its route, methods, parameters, and current implementation status.

---

## Base URL

The API Gateway is deployed in AWS region `us-west-1`.

- **Production base URL:** `https://5sktfwldh1.execute-api.us-west-1.amazonaws.com/prod`
- **Frontend environment variable:** `VITE_API_GATEWAY_URL`

All routes below are relative to this base URL.

---

## CORS

Every resource has an OPTIONS method automatically added for CORS preflight.
**Preflight is answered by API Gateway itself** (it returns `Access-Control-Allow-Origin: *`),
so an `OPTIONS` probe does *not* exercise the allowlist below — verify with a real
`GET`/`POST` carrying an `Origin` header.

Actual responses carry the Lambda's own CORS headers. Allowed origins:

- `https://sundial.harmonelectric.net` (production portal domain)
- `https://sundial.constructiveoperations.com` (the Constructive Operations demo portal, tenant `conops-demo` — added 2026-09-30)
- `https://*.vercel.app` (preview deploys, and `harmon-crm.vercel.app`, retained as a redirect)
- `http://localhost:5173` (local dev)

An allowed origin is echoed back; anything else falls back to `http://localhost:5173`,
so an untrusted origin is never reflected.

**Methods.** The `/service/*` and `/public/*` routes are wired with their own `OPTIONS`
method to the Lambda (`scripts/wire-service-*-routes.ps1`), so for those the Lambda —
not the gateway — answers the preflight, and its `Access-Control-Allow-Methods` must
list every verb the portal uses. `lib/http.js` says `GET, POST, PATCH, PUT, DELETE,
OPTIONS` (2026-09-11: it lacked PATCH, so every estimate money edit and every board
drag failed in the browser as "Save failed." before reaching the API).

⚠️ **The allowlist lives in six places.** `lib/http.js` is bundled into
`sundial-user-admin`, `sundial-list-files`, `sundial-list-related-files`,
`sundial-upload-file`, `sundial-delete-file`, `sundial-budget`,
`sundial-acumatica-budget-push`, `sundial-service-estimate`, `sundial-service-public`
and `sundial-service-board`; five Lambdas carry their own inline copy —
`sundial-auth-proxy`, `sundial-sf-query`, `sundial-sf-update`,
`sundial-acumatica-push`, `sundial-aurora-push`. Adding an origin means editing all
six and redeploying all twelve. (Consolidation is logged as tech debt in TASKS.md.)
**2026-09-30:** the count is out of date — `lib/http.js` is now also bundled into
`sundial-notify`, `sundial-sms` and `sundial-lead-intake`. Take the redeploy list from the
esbuild metafiles, not from this paragraph; `lib/http.test.js` fails if one of the five
inline copies is missing a portal origin that `lib/http.js` allows.

---

## Authentication

All requests except the `/webhooks/*` routes require a Supabase JWT in the `Authorization` header:

```
Authorization: Bearer <supabase-jwt>
```

The auth proxy validates the JWT, resolves the calling user's `Sundial_User__c` record, and includes the tenant context in every downstream Lambda invocation. Unauthenticated requests return 401.

Webhook endpoints use a separate verification mechanism (signed payload from the source system) since they don't have a user context.

---

## Endpoints

### Authentication

#### `GET /auth/me`

**Lambda:** `sundial-auth-proxy`
**Purpose:** Verifies the caller's Supabase token, resolves the matching `Sundial_User__c` record, and returns the user's identity + tenant scope. Side effect: upserts the caller's `public.profiles` row (for Supabase RLS), which never affects the response.

**Auth:** Supabase JWT (`Authorization: Bearer <jwt>`). 401 if missing/invalid; 403 (`NO_SUNDIAL_USER` / `USER_INACTIVE`) if the token has no matching, active `Sundial_User__c`.

**Response shape (200):**
```json
{
  "user": {
    "id": "a01XX0000034ABCD",
    "firstName": "Tim",
    "lastName": "Murphy",
    "email": "tim@example.com",
    "phone": null,
    "hierarchyLevel": "Client",
    "accessLevel": "Executive",
    "superAdmin": true,
    "defaultDepartment": "Residential Solar",
    "parentUserId": null,
    "supabaseUserId": "8f3c…"
  },
  "tenant": { "clientId": "a1W7y000007AszBEAS", "slug": "harmon" }
}
```

- `accessLevel` (`Access_Level__c`) — gates UI tiers (tabs/sections/fields/reports); frontend only.
- `superAdmin` (`Super_Admin__c`) — strict boolean, gates the Manage Users surface. **Salesforce-set only; never writable via any endpoint.**
- `defaultDepartment` (`Default_Department__c`) — portal landing page only, not an access restriction.
- `tenant.clientId` — the Salesforce Client record id (the tenant isolation key), **not** a slug.
- `tenant.slug` (D-078, 2026-09-29, additive) — the tenant's slug (`Sundial_Tenant__c.Name`, e.g. `harmon`), or `null` for a user with no tenant record. A **label**: a portal build compares it with its own tenant and signs the person out on a mismatch (every tenant shares one Supabase project, so a login works at any portal). Never an isolation key — that stays `clientId` (D-035).

- `access.shell` (2026-10-28) — which app a sales login lands in: `"dealer"` (the `/dealer` app) only when the user's `Portal_Experience__c` is `Dealer App`; `"office"` for any other dealer / own-scope user (blank and `Office Portal` alike); `null` for tenant / tech / none. Not a role — scope, modules, actions and manifests are identical either way (`docs/access-model.md` §13.0). `user.portalExperience` carries the raw picklist value (or `null`).

See DECISIONS.md D-043 for the access model.

---

### Salesforce Operations


#### `POST /auth/forgot` (public, 2026-09-22)

**Lambda:** `sundial-auth-proxy` · **Auth:** none — the person cannot sign in. Body `{ "email" }`. **Always `200 { ok, message }`** with the same body whether or not the address has an account (no user enumeration); garbage is ignored. The Lambda mints the recovery link (`auth.admin.generateLink({ type: "recovery" })` — Supabase sends nothing) and emails `{PORTAL_BASE_URL}/reset-password?token_hash=…&type=recovery` through SES (`lib/auth-email.js`), so a mail scanner's prefetch cannot spend the token; the page redeems it only on submit. Per-IP and per-address limiter (10 / hour, best-effort, per warm container). Without `EMAIL_FROM` on this Lambda it falls back to Supabase's own reset email (the dashboard's Reset Password template must then be the token_hash shape). The login page calls this first and falls back to `supabase.auth.resetPasswordForEmail` only when the route cannot be reached. Wire script: `scripts/wire-auth-forgot-route.ps1`.

**Which portal the link opens (D-078, 2026-09-29).** A request whose `Origin` is the primary tenant's portal (`PORTAL_BASE_URL`, default `https://sundial.harmonelectric.net`) behaves exactly as above. A request whose `Origin` is the in-code default address counts as the primary portal too, whatever `PORTAL_BASE_URL` says (case-insensitive, trailing slash ignored). Any other request — another tenant's portal, a preview deploy, no `Origin` — first reads the login's `Sundial_User__c` (`Client__r.Name`; an active record first, then the oldest; retried once on an error). A person **positively identified as another tenant's user** is linked to that tenant's `portalUrl` (Secrets Manager `sundial/brand`), or gets **nothing** when that tenant has none. **Everyone else gets the primary link, as before D-078** (revised 2026-09-30): a primary-tenant user, a lookup that failed twice, a login with no user record, a user record with no tenant. Still the same `200` in every case. Without `EMAIL_FROM` every origin falls back to Supabase's own reset email with the primary redirect, exactly as before — that degraded mode cannot carry a per-tenant link; SES (`EMAIL_FROM`) is what gives other tenants their own.

**Invites** are the same idea on `POST /admin/users` (`credentialMode: "invite"`): `generateLink({ type: "invite" })` + our email; the response carries `inviteVia: "ses" | "supabase"` and `inviteWarning` when SES refused the send. **Re-send** with `PATCH /admin/users/{id} { "resendInvite": true }` → `{ success, id, linkType: "invite" | "recovery", inviteVia, inviteSent, inviteWarning?, relinked? }`: an unfinished invite gets a fresh invite link, a finished one a recovery link; if the login had been deleted in Supabase the invite creates a new one and the record's `Supabase_User_Id__c` is re-pointed (`relinked: true`) — unless that login is already linked to a user record in another tenant, which is `409 EMAIL_IN_USE_OTHER_TENANT` and the record is left alone (D-078, 2026-09-30). `409 USER_INACTIVE` for an inactive user, `404` cross-tenant. Nothing needs deleting in Salesforce to re-invite anyone.
#### `GET /sf/{object}`

**Lambda:** `sundial-sf-query`
**Purpose:** List or query records of a given Sundial object type. Reads from Supabase cache first, falls back to Salesforce on miss.

**Path parameters:**
- `{object}` — short Sundial object name resolved through a fixed allowlist (Phase 1: `solar`, `customer`, `roofing`, `po`, `user`). Off-allowlist values are rejected with `400 OBJECT_NOT_ALLOWED`. See DECISIONS.md D-035 for the allowlist → Salesforce object → cache table mapping.

**Query string parameters:**
- `limit` — Page size (default **500**, **max 5000**). This is the size of ONE page, not a cap on the dataset — use `offset` to page through everything. Values above the max clamp to 5000; `0`, negative and non-numeric values fall back to the default. At 5000 the 31.6k-row customer sweep is 7 requests instead of 64 (see the G2 note below).
  - The **5000 cap applies to the cache path only.** The live-Salesforce list paths — cold cache, and the TEMP Sales-Rep restrict — keep the original **500** cap, because SOQL `OFFSET` is hard-capped at 2000 and those paths write back every row they return.
  - The cap's real ceiling is Lambda's **6 MB response limit**: 5000 customer rows is ~4.4 MB of JSON. Solar's entire 4,476-row set returns in one request at 3.65 MB.
- `offset` — Start row for the page (default 0). Server-side paginated: the response includes `total` (exact count of all matching rows) and `hasMore`.
- `field` / `value` — Optional single-field filter (string/picklist; a numeric/boolean value may error). A `Client__c` filter from the caller is ignored — tenant scoping is forced.
- `field` + `value` are **typed from the field's describe** (2026-11-25, `lib/caller-filters.js` `singleFilterLiteral`, the same rule as `f[]`): a checkbox takes `true` / `false` (any case), a number field a plain number, a date `YYYY-MM-DD`, a datetime an ISO timestamp — sent to Salesforce UNQUOTED (`Is_Template__c = true`); anything else is quoted and escaped. A value that does not fit is `400 INVALID_FILTER_VALUE` before any query. An empty filtered page answers `total: 0` from the cache while the tenant has cached rows for the object (it used to fall to Salesforce).
- **Upstream timeouts (2026-11-25):** a request that runs out of time (26 s, or the Lambda's remaining time less 2.5 s), or whose Salesforce / Supabase call runs out of its own budget, is **`503 { "error": "upstream_timeout", "code": "UPSTREAM_TIMEOUT" }`** — retryable, and logged as one `{"req":"deadline","cause":"deadline"|"call",…}` line.
- `op` — how `field` is compared (2026-09-23, D-075). Omitted = equality. `includes` = multi-select picklist membership: `?field=Customer_Type__c&value=Service&op=includes` matches `"Solar;Service"` (the Service module's customer list). On the cache path it is a PostgREST `or` of the value alone / first / last / in the middle (`;`-delimited); on the live path `INCLUDES ('value')`. The value may hold letters, digits, spaces, `,()&/.'-` (a picklist value) — anything else is `400 INVALID_FILTER_VALUE`. The shadow count skips an includes query (uncomparable).
- `fields` — `list` (2026-10-05, D-079) returns the **narrow list row**: only the cache columns the list screens render (`LIST_PROJECTION` in `sundial-sf-query`: customer, solar, roofing, job, estimate, serviceinvoice; customer 767 → 391 bytes/row). Applied after the access projection, so it can only narrow; the SELECT is narrowed too. Omitted, any other value, or an object with no projection (`pricebookitem` on purpose — its edit modal saves the list row back) = the full row, unchanged. **job** carries `bill_to_name` (2026-10-21, the payer's name on the Jobs list and the dispatch board's job cards) and sorts by it: `sort=bill_to_name:asc|desc` (blanks last, `sf_id` tie-break; the cold-cache path orders by `Bill_To_Name__c`). The job's sort keys are `created_date` and `bill_to_name`. The response's `source` and freshness rule are unaffected.
- `parentId` — **Related-records filter.** Returns only the children of one parent record, for a record's related list: `GET /sf/solar?parentId=<customerSfId>` is "this customer's solar projects". Composes with `limit`/`offset`, `q`, and `field`/`value`; the response shape is unchanged.
- `q` — free-text search (min 2 characters after trimming; the portal's `useServerSearch`). Case-insensitive *contains* across `SEARCH_FIELDS[object]` — for `customer`: first / last / full name, `customer_name`, **email, primary + alternate phone, street, city, ZIP**; for `estimate` / `job`: number, customer snapshot, template name / partner reference, **address, phone and email at creation** (2026-09-29 — until then only the name columns were searched, though the boxes promised phone / email / address). The term keeps `A-Za-z0-9 .&'@+_#/-`; anything else becomes a space. **Phone terms match however the number was typed**: 7+ digits with no letters (`6025550100`, `602-555-0100`, `(602) 555 0100`, `1 602 555 0100`) also match the phone columns on the pattern `%602%555%0100%` (`phonePattern()`), so `(602) 555-0100` in the record is found by the bare digits. Same on the live Salesforce path (`LIKE` on the `Phone` fields). **Every word on its own (2026-10-07 — Harmon: "search misses customers / jobs for an address")**: the term is split on spaces (one-character words dropped, at most six) and EVERY word must appear in SOME searchable column — `and(or(col ILIKE %123%…), or(col ILIKE %Phoenix%…))` — so `123 Main St Phoenix` finds a customer whose street and city are separate columns, and a job whose `address_at_creation` reads `123 Main St, Phoenix, AZ` (the commas defeated the old single-substring match). The phone pattern is an alternative beside the word group, so `(602) 555-0100` — which splits into `602` and `555-0100` — still finds `6025550100`. `customer` also searches `alternate_contact_email`; `solar` / `roofing` search `address_at_creation` / `address`, phone and email snapshots (a column the cache lacks is skipped); `serviceinvoice` searches `bill_to_name` and the customer snapshot. Archived rows are never excluded from a search.
- `forceFresh` — reserved (not yet honored on the list path).
- `f[<cacheColumn>]=<value>` — (2026-10-05, D-080) **multi-filter on cache columns.** Repeatable: different columns are ANDed; the **same column repeated means any of its values**; an **empty value means blank** (NULL or `''`) — `f[stage]=&f[stage]=Odd` is "blank or Odd", the Sales board's *Other* column in one request. The column must exist in the object's cache table, else `400 INVALID_FILTER_FIELD` with `field` naming it; the tenant and access columns (`client_sf_id`, `tenant_id`, `sales_rep_sf_id`, `dealer_sf_id`, `access_level`, `supabase_user_id`) are **ignored, never honoured** — the access filter is applied first and cannot be replaced or widened. Limits: 20 columns, 100 values per column, 255 characters per value. Applied to the count and the page alike (`total` stays exact), to `q` search, and on the live cold-cache path as typed SOQL (a value that is not a valid literal for the field's type is `400 INVALID_FILTER_VALUE`). **⚠️ Repeated keys are read from `multiValueQueryStringParameters`**: API Gateway's REST proxy keeps only the LAST value of a repeated key in `queryStringParameters`, so reading that alone would silently turn any-of into its last value. An empty filtered page answers `total: 0` from the cache while the tenant has cached rows for the object — it never falls to the live Salesforce path.
- `not[<cacheColumn>]=<value>` — (D-080) **exact-value exclusion, the only negative form.** Keeps blanks: `not[customer_type]=Service` is `customer_type IS NULL OR customer_type <> 'Service'` (**⚠️ a plain `neq` drops NULLs** — on Harmon's customers it returned 21 rows where the answer is 29,770; 29,749 customers have no type). A value is required (`not[x]=` is `400 INVALID_FILTER_VALUE`); repeating it excludes each value. Same column rules as `f[]`.
- `sort` — (D-080) `<column>:<asc|desc>` (direction defaults to `asc`) from a per-object allowlist; customer: `created_date`, `name`, `last_name`, `status`, `stage`, `sales_rep_name`, `lead_source`, `call_attempts`, and (2026-10-05, for the Sales table's Address / Phone / Requested Types headers) `street`, `primary_phone`, `requested_project_types`, and (D-081, 2026-10-07, the Customer header) `display_name_sort` — a generated cache column holding `customerDisplayName` (a company's company name, else "first last", else the record name; `sql/2026-10-07_company_customers.sql`); solar (2026-10-06, D-080 amendment 1 — one key per Solar table header): `created_date`, `project_name`, `customer_name` (a **composite**: `first_name` then `last_name`, both in the asked direction, each NULLS LAST), `address`, `harmon_job_number`, `contract_type`, `stage`, `system_size` (numeric), `authority_having_jurisdiction`, `utility_company`, `project_manager`, `sales_rep_name`; every other object: `created_date` only. On the live cold-cache path a column whose Salesforce type cannot be ORDERed BY in SOQL (`Requested_Project_Types__c` is a multi-select picklist, solar's `Address__c` a text area) falls back to the default order instead of erroring — a composite falls back if either of its columns would; the cache path sorts it as text. NULLS LAST, then `sf_id` ascending as the stable tie-breaker. Anything else is `400 INVALID_SORT` (with `allowed`). Absent = the default order, unchanged (`created_date` DESC NULLS LAST, `sf_id`).

**`?parentId=` — supported objects and behavior**

| `{object}` | Parent lookup (Salesforce) | Cache column |
|---|---|---|
| `solar` | `Sundial_Customer__c` | `sundial_customer_sf_id` |
| `roofing` | `Sundial_Customer__c` | `sundial_customer_sf_id` |
| `customer`, `po`, `user` | — (no parent registered) | — |

Adding a child object is **one entry** in the `PARENT_FILTER` registry in
`lambdas/sundial-sf-query/index.js` — no other code change. The cache column is
`sfFieldToColumn()` of the lookup: API name minus `__c`, lowercased, plus `_sf_id`.

- **Unsupported object → `400 PARENT_FILTER_UNSUPPORTED`.** Deliberately an error, not a silently ignored parameter: dropping the filter would answer a related-list request with the tenant's *entire* table, and the caller could not tell the difference.
- **Malformed id → `400 INVALID_PARENT_ID`**, rejected before any cache or Salesforce query runs. Accepts 15- or 18-char Salesforce ids.
- An **empty** `parentId` is treated as absent (unfiltered list), not as a bad id.
- It only ever **narrows**. It is ANDed with the tenant scope and with the TEMP Sales-Rep restriction, so a restricted rep browsing a customer's related list sees the intersection — their own projects for that customer — never another rep's. The rep clause is applied first and is never relaxed by a caller filter.

> **⚠️ Zero rows is a normal answer here, and it collides with the cold-cache path.**
> A customer with no projects produces an empty cache result, which is
> indistinguishable from "this tenant/object has nothing cached yet" — the trigger for
> the live-Salesforce fallback. The parent clause is therefore carried into that
> fallback's SOQL, so it re-asks Salesforce for *that parent's* children and correctly
> returns an empty list. Without that, an empty related list would fall through and
> return the tenant's whole table. Same reasoning applies to any future filter that can
> legitimately match zero rows.

**Paged response shape:**
```json
{ "source": "cache", "count": 50, "total": 31948, "limit": 50, "offset": 0, "hasMore": true, "records": [ ... ] }
```
- `count` = rows in THIS page; `total` = all matching rows across pages; `hasMore` = `offset + count < total`.
- **LIST and SEARCH rows are a PROJECTION, not the full cache row** (the single-record read is not — it still returns every column):
  - **Null-valued keys are omitted.** A field with no value is ABSENT from the row rather than present as `null`. This has always been true of rows refreshed from Salesforce (`source: "cache+salesforce"`), so it is not a new shape — it is now consistent across every list row. Read fields with `??` / `||` / `?.`, never with `"key" in row`.
  - **Long-text columns are excluded**: `notes`, any column ending `_notes`, any column containing `findings`. Use the single-record read (`GET /sf/{object}/{id}`) or `?full=true` when you need them.

  - **`?full=true` carries an `access` block** (D-064 §4.3):

    ```json
    "access": { "visible": ["Primary_Email__c", …], "editable": [ … ], "manifestVersion": "…" }
    ```

    `visible` = the fields the caller may render, `editable` = the subset they may write. **Both
    `null` means tenant scope** (no restriction); `[]` means "nothing", which is not the same thing.
    The client reflects both and decides neither — the server refuses regardless.

    List and search responses carry **no `access` block**: their rows are projected to `listColumns`
    in snake_case (`sf_id`, …), so the field predicate does not apply to them.
  - Both exist to stay under **Lambda's 6,291,556-byte response cap** — see the warning below.
- Rows are ordered **`created_date` DESC (newest first), NULLs last, with `sf_id` as a stable tiebreaker** — so the first page is the most recent records and paging never shifts rows as they are re-synced. `created_date` is a cache column populated from Salesforce: `CreatedDate` for most objects, **`COALESCE(Contract_Date__c, CreatedDate)` for Solar**. Backed by the `(client_sf_id, created_date DESC NULLS LAST, sf_id)` index. (If the `created_date` column is absent, the endpoint falls back to stable `sf_id` order — no error.) Only the rows on the requested page are freshness-checked/refreshed — a read never scans the whole table.

**Tenant scoping:** Always enforced via the authenticated user's Client__c context — the Salesforce Client record ID resolved from the verified token (`resolveIdentity` → `tenantId`). The cache is filtered on `client_sf_id`; Salesforce is filtered on `Client__c = '<tenantId>'`. The tenant slug is a label only and is never used for isolation. No request input can set or override the tenant. See DECISIONS.md D-035.

**Implementation status:** Built, deployed, and verified end to end against the live org (31,948-row customer set paged correctly with `total`). Cache miss falls through to Salesforce and writes back; an immediate repeat serves `source: "cache"`.

> **Cache completeness:** the cache is kept complete by `sundial-cache-sync` (incremental on a schedule; **full resync** via `{ "mode": "full" }` after a bulk load — see below). The shared `sfQuery` follows the Salesforce query locator (`nextRecordsUrl`) to exhaustion, so neither the sync nor a Salesforce fallback is silently truncated at the 2000-row REST page limit.

> **PostgREST "Max Rows" (why a page over 1000 still works):** Supabase enforces a per-request row ceiling — **1000 by default — and silently truncates past it**: asking PostgREST for 5000 rows returns `206` with 1000 rows and *no error*. Raising this endpoint's own cap alone would therefore have shipped a page size the cache layer quietly ignored. The list read splits any page larger than 1000 into consecutive `.range()` sub-requests (one exact count, on the first), so it returns the full page regardless of the dashboard setting. Raising "Max Rows" in Supabase → Settings → API collapses this back to a single round trip; it does not change correctness.

> **⚠️ Lambda's 6 MB response cap (why list rows are projected):** a Lambda response payload is hard-capped at **6,291,556 bytes**. Past it the runtime never delivers the response — it logs `LAMBDA_RUNTIME Failed to post handler success response. Http response code: 413. {"errorType":"RequestEntityTooLarge"}` and API Gateway returns **502**. Two traps here. First, **the cap applies to the serialized response OBJECT, not the body string**: the body is a JSON string nested inside `{statusCode, headers, body}`, so every quote in it is escaped a second time — measured at ~9% overhead on solar. Second, **the same request can pass or fail depending on cache freshness**: a stale page's rows are rebuilt from Salesforce with null fields omitted (small), while a fresh page serves cache rows with `"column":null` spelled out (large), so a page that 200s right after a refresh can 502 ten minutes later with no code change. Measured on `solar?limit=5000` (4,476 rows): **6.14 MB payload → 413**; dropping long-text columns alone → 6.02 MB, **still over**; dropping null keys → **4.04 MB**. Null omission is what carries this, not the column exclusion. If a list response ever approaches the cap again, lower `MAX_LIMIT` (D-050) — its ceiling was always this limit.

> **⚠️ AWS Lambda concurrency quota (the G2 root cause — fixed):** until 2026-08-18 this account's **"Concurrent executions" quota in us-west-1 was 10**, not the AWS default of 1000, shared by every function. It was raised to **1000** that day; **re-verified live 2026-10-05**: quota `L-B99A9384` = 1000, account `ConcurrentExecutions` = 1000 (all unreserved), no reserved concurrency on `sundial-sf-query`, a 7-day `ConcurrentExecutions` daily maximum of **7–25** (25 on 2026-09-28 — impossible under the old 10) and **0 throttles**. Kept here because the symptom is unmistakable if it ever comes back: invocations past the quota are rejected are rejected with `TooManyRequestsException` *before the function runs*, and API Gateway surfaces that as **`500 {"message": "Internal server error"}` in ~65 ms with no CloudWatch log line and no `Errors` metric**. That generic body is API Gateway's, not ours (this Lambda returns `{"error":"server_error"}`) — so if you ever see it with no matching log entry, suspect the quota, not the code. Diagnose with `ConcurrentExecutions` (Max) and `Throttles` in CloudWatch, and `aws service-quotas get-service-quota --service-code lambda --quota-code L-B99A9384 --region us-west-1`.

#### `GET /sf/{object}/pipeline` (2026-10-05, D-080; solar 2026-10-06, amendment 1)

The Sales page's header in **one small answer**: status badge counts, stage counts per status (board columns, "hide empty", column headers), and the Rep / Source option lists per status — so the page never downloads the ~30k-row customer object to count it. The objects come from the **`PIPELINE` registry** in `sundial-sf-query` (each entry: SQL function, narrowing columns, response shape) — **`customer`** (this section) and **`solar`** (below); an object not in the registry is `400 PIPELINE_UNSUPPORTED`.

**Query**
- `f[stage]`, `f[sales_rep_name]`, `f[lead_source]` — optional narrowing with the list's `f[]` rules (repeat = any of, empty = blank, read from `multiValueQueryStringParameters`). The portal calls it **once without** narrowing (tabs + options) and **once with** the board's Stage / Rep / Source picks (board counts). Any other column, or any `not[]`, is `400 INVALID_FILTER_FIELD`; an access column is ignored, as on the list.

**Response**
```json
{
  "by_status": { "Lead": 17970, "Opportunity": 7739, "Past Customer": 3693, "Customer": 368 },
  "by_stage":  { "Lead": { "Contact Attempt Made": 7239, "New": 4688, "": 26 } },
  "reps":      { "Lead": [["a1O7y00000…", "Ann Example", 4120], ...] },
  "sources":   { "Lead": [["Web", 3011], [null, 120], ...] },
  "narrowed": false
}
```
`reps` / `sources` are **tuples** (`[sales_rep_sf_id, sales_rep_name, n]`, `[lead_source, n]`, most first) — the object form measured 33.7 KB on Harmon's data, tuples 18.3 KB (≈4 KB gzipped). A blank status / stage is the key `""`. **`customer_type = 'Service'` exactly is excluded** (`IS DISTINCT FROM`, so the NULL-typed majority stays; `Solar;Service` stays) — the portal's Sales rule since 2026-09-28.

**Access.** The same identity and `enforce` path as the list: a scope the list would `403` is `403` here. The row filter becomes the function's `p_filters` (`{"eq": {"sales_rep_sf_id": …}}` for a rep, `dealer_sf_id` for a dealer, `{}` for tenant scope); anything it cannot express (an OR group, another column) is a `403`, never a wider count. Not enforcing (`ACCESS_MODEL_MODE` off / shadow) = tenant only, as on the list.

**Implementation.** `public.sundial_customer_pipeline(p_client_sf_id, p_filters, p_narrow)` (`sql/sundial_customer_pipeline.sql`) — `SECURITY DEFINER`, EXECUTE revoked from `PUBLIC`, `anon` and `authenticated` (a definer function the browser could call would read any tenant's counts), granted to `service_role`; static SQL, unknown filter keys raise. ~47 ms over the whole tenant. Counts come from the cache as it stands; no Salesforce call. One log line per request: `{"pipeline":"customer","ms","bytes","narrowed","scoped"}`. Route: its own API Gateway resource (`scripts/wire-sales-pipeline-route.ps1`); the Lambda also recognises it arriving as `/sf/{object}/{id}` with id `pipeline`.

> **Concurrency note for the portal:** the account's Lambda concurrency quota is **1000** (re-verified 2026-10-05; the 7-day peak across every function was 25), so throttling is not a constraint on the Sales page. Load it as *pipeline + one page* for speed — two small requests are the 2-second first paint — and fetch board columns in parallel with a modest cap (the existing `listAllRecords` uses 6), which keeps a busy board from spiking the count needlessly.

##### `GET /sf/solar/pipeline` (2026-10-06, D-080 amendment 1)

The Solar Projects page's stage columns and PM / Sales Rep option counts **and** the Dashboard's four stat cards + Recent Projects, in one answer — so neither page downloads the solar object (once the portal moves over in Prompt B). The Dashboard calls it without narrowing; the Solar board calls it with its pickers.

**Query** — `f[stage]`, `f[project_manager]`, `f[sales_rep_name]`, with the same `f[]` rules as above. Any other column (customer's `f[lead_source]` included) or any `not[]` is `400 INVALID_FILTER_FIELD`; an access column is ignored.

**Response**
```json
{
  "by_stage": { "Archive": 2913, "Cancelled": 1183, "Green Tagged": 172, "": 6 },
  "pms":  [["Pat Example", 1210], [null, 678], ...],
  "reps": [["Ann Example", 402], [null, 1226], ...],
  "stats": {
    "total_projects": 4523,
    "in_progress": 421,
    "contract_total": 151234567.89,
    "system_size_kw_total": 81354.72,
    "recent": [["a1Q…", "Lee Residence", "Ada Lee", "Permitting", "2026-10-06T18:55:01.123+00:00"], ...]
  },
  "narrowed": false
}
```
- **`by_stage`** has no status level — the Solar page has no Status tabs; stage is the grouping. Blank stage under `""`.
- **`pms` / `reps`** are `[value, n]` tuples, most first, a blank value as `null`. They are the COUNTS behind the dropdowns; the page keeps its own option rules (PMs = the picklist's active values, reps = names on records ∩ active users).
- **`stats`** cover the SAME rows as the counts: the access filter AND any narrowing. `in_progress` = stage not blank and not terminal (below). `contract_total` = Σ `contract_amount`; `system_size_kw_total` = Σ **`system_size`** — the column the Dashboard summed, in kW (`system_size_kw` is empty on every Harmon row as of 2026-10-06). Both are `null`, not `0`, when no row has a value (the card shows "—"). `recent` = the 6 most recently synced rows, `[sf_id, project_name, customer_name, stage, last_synced_at]`, `customer_name` = first + last name, else the snapshot name (the page's `customerName()`).
- **The terminal rule has one home** (D-092, 2026-11-10): `SOLAR_TERMINAL_STAGES` in `lib/stage-rules.js`, re-exported by `sundial-sf-query` and passed to the function as **`p_terminal_stages`** — an EXACT list: PTO Approval Granted, Request to Archive, Archive, Cancelled - Awaiting Sales to Resell, Cancelled. Everything else non-blank is in progress, including **Inspection Completed**, **Go Back Items Complete** and Billing Complete - Pending Closeout. (Until D-092 the rule was a substring match on `complete` / `cancel` / `pto` / `closed` / `archive` with Billing Complete as the one exception, which wrongly called the first two finished; the function still accepts the old `p_terminal_terms` / `p_not_terminal` when `p_terminal_stages` is null, for the Lambda deployed before D-092.) Live 2026-11-10: the correction moves **0** Harmon projects and **3** conops-demo ones (2 Inspection Completed, 1 Go Back Items Complete) into in-progress. History: D-080 amendment 1 (421 of 4,523 in progress on 2026-10-06 after `archive` was added).

**Access** — identical to the customer pipeline (rep → `sales_rep_sf_id`, dealer → `dealer_sf_id`, tenant → `{}`; an OR group or another column → `403`), so a rep's Dashboard is the rep's book.

**Implementation** — `public.sundial_solar_pipeline(p_client_sf_id, p_filters, p_narrow, p_terminal_terms, p_not_terminal)` (`sql/sundial_solar_pipeline.sql`), the same grants as the customer one (EXECUTE revoked from `PUBLIC`, `anon`, `authenticated`; granted to `service_role`), static SQL, unknown keys raise. Index: `sql/2026-10-06_solar_pipeline_indexes.sql`. **Same API Gateway resource** as customer (`/sf/{object}/pipeline` — no wiring change). Log line `{"pipeline":"solar",…}`.

#### `GET /sf/users`

**Lambda:** `sundial-sf-query` (`handleUsersRead`)
**Purpose:** the caller's tenant's ACTIVE `Sundial_User__c` records, for lookup dropdowns (Sales Rep) and the @-mention list. Direct Salesforce read (not cache), tenant-filtered on `Client__c` from the token; a sales scope gets the §3.5 union (`userFilter`), `none` is `403`.

**Response shape (200):**
```json
{
  "users": [
    { "id": "a1O7y00000ABCDEAAA", "name": "Pat Lee", "supabaseUserId": "8f3c…", "staff": true }
  ]
}
```

- `name` — First + Last, else Email, else Id. `supabaseUserId` — `null` until the user has a login.
- `staff` (2026-10-23, additive) — `true` when `Access_Level__c` is a tenant-scope level (`TENANT_ACCESS_LEVELS` in `lib/access.js`: Executive, Admin, Manager) or `Technician`; `false` otherwise, including blank. The portal's `isStaffAuthor` reads it when present and falls back when absent, so Lambda and portal deploy in either order. **The level name is never returned** — sales roles call this route and must not learn who is an Admin.

#### `GET /sf/search`

**Lambda:** `sundial-sf-query` (`handleGlobalSearch`, 2026-11-09)
**Purpose:** the header's global search as ONE request. Runs the per-object cache search for every object asked for — customer, solar, roofing, job, estimate — inside one invocation, in parallel, and answers once, grouped. It replaced five requests per pause in typing (`useServerSearch` once per object), which is what made a few people typing at once forty cold starts in a minute (the `sundial-sf-query-errors` alarm, 2026-11-09). Its own API Gateway resource, a literal sibling of `/sf/{object}` like `/sf/users` (`scripts/wire-global-search-route.ps1`).

**Query parameters:**
- `q` — the term (required; `sanitizeSearchTerm`, ≥ 2 characters after cleaning, else `400 SEARCH_TERM_REQUIRED`). Same matching as `GET /sf/{object}?q=`: every word must match some column, a phone matches on its digits.
- `objects` — comma-separated subset of `customer,solar,roofing,job,estimate` (the portal sends the modules the caller may read); unknown names ignored; omitted = all five.
- `limit` — rows PER GROUP, default 5, max 20. `total` is exact regardless.

**Response shape (200):**
```json
{
  "source": "cache", "q": "ann lee", "limit": 5, "total": 14,
  "groups": {
    "customer": { "count": 5, "total": 12, "records": [ { "sf_id": "…", "name": "…", "street": "…" } ] },
    "solar":    { "count": 2, "total": 2, "records": [ … ] },
    "roofing":  { "count": 0, "total": 0, "records": [] },
    "job":      { "count": 0, "total": 0, "records": [], "forbidden": true },
    "estimate": { "count": 0, "total": 0, "records": [], "error": true }
  }
}
```

- Each group: tenant from the token; under `ACCESS_MODEL_MODE=enforce` the module gate (`canReadObject`) and the row filter (`resolveEnforceFilter`) FIRST, the ILIKE group AND-ed after it, the field manifest's projection on every row — the same composition as the per-object search. A module the caller may not read is `forbidden: true` and runs no query; a `none` scope gets every group forbidden (200, not 403 — the search as a whole is not refused).
- `records` carry only the columns a hit renders (`GLOBAL_SEARCH_COLUMNS` in `sundial-sf-query`: name / address / phone / type for a customer, project name + customer + address for solar / roofing, number + customer + address + status for a job / estimate) — never a long-text column.
- **Speed (2026-12-03):** every search column of the five tables has a trigram index (`sql/2026-12-03_search_speed.sql`), so this route and `GET /sf/{object}?q=` read only the matching rows, `total` included. A search that is a single two-letter word ("jo") cannot use a trigram index and still reads the whole tenant; a two-letter word beside a longer one is checked only on the longer word's matches.
- **Cache only.** There is no cold-cache fallback to Salesforce on this route: a tenant with no cache rows gets empty groups and still has every module's own list (which does fall back).
- A group whose query fails is `error: true` with the others intact; the response is 200. The route emits no shadow (`"shadow":true`) lines — it is served by `enforce` directly, and five extra count queries per keystroke would be the load this route exists to remove.

#### `GET /sf/{object}/{id}`

**Lambda:** `sundial-sf-query`
**Purpose:** Fetch a single record by Salesforce ID. Cache-first read.

**Path parameters:**
- `{object}` — short Sundial object name (allowlisted; see above)
- `{id}` — Salesforce record ID (15 or 18 char)

**Tenant scoping:** Same as the list endpoint — isolation keyed on the Salesforce Client record ID. A record outside the caller's tenant (or of the wrong object) returns `404 RECORD_NOT_FOUND`.

**Implementation status:** Built, deployed, and verified end to end against the live org.

> **Routing note:** this resource is verb-split across two Lambdas. `GET` routes to `sundial-sf-query` (read, built). `PATCH` and `DELETE` route to `sundial-sf-update` (writes, not yet built). See DECISIONS.md D-036.

> **Response-shape caveat:** a `source: "cache"` row returns all cache columns (including nulls); a `source: "salesforce"` row returns only describe-selected fields. Shapes are not yet guaranteed identical across sources — the frontend should treat all fields as nullable.

#### `PATCH /sf/{object}/{id}`

**Lambda:** `sundial-sf-update`
**Purpose:** Update fields on a record. Writes to Salesforce, updates cache, broadcasts via Supabase Realtime.

**Request body:** `{ "fields": { … } }` — field API names to new values under `fields`. A body without a non-empty `fields` object is `400 INVALID_BODY` and writes nothing (corrected 2026-10-27: this example used to show the field map at the top level, which the Lambda refuses).

```json
{
  "fields": {
    "Stage__c": "Contract Signed",
    "Project_Manager__c": "a02XX0000045EFGH"
  }
}
```

**Behavior:**
- Validates the authenticated user has permission to edit the record's tenant
- Writes to Salesforce via JSforce
- On success, flags the cache row `is_stale` (it does not write the new values into the cache; the next single-record read or the 5-minute `sundial-cache-sync` refreshes the row — measured 2026-10-27, and the reason a dealer's stage push follows that refresh, `docs/access-model.md` §13.4)
- Broadcasts a change event via Supabase Realtime so other connected clients refresh

**Job Bill To (D-081, 2026-10-07).** On `PATCH /sf/job/{id}` (and `POST /sf/job`) a body that touches `Bill_To_Type__c` or `Bill_To_Customer__c` is judged against the job as it is now by `lib/bill-to.js`: type `Customer` → `Bill_To_Customer__c` and `Bill_To_Name__c` are cleared in the same write; any other type needs a paying customer in the caller's tenant — **`400 BILL_TO_CUSTOMER_REQUIRED`** (none), **`400 BILL_TO_CUSTOMER_NOT_FOUND`** (unknown, or another tenant's), **`400 BILL_TO_CUSTOMER_INVALID`** (not an id); each body carries `field: "Bill_To_Customer__c"`, and nothing is written. `Bill_To_Name__c` is then written from the payer's display name in the same PATCH. **`Bill_To_Name__c` in the body is ignored** (dropped, logged once) on every job write — the rest of the PATCH lands.

**The cache row gets the saved values (D-097, 2026-12-21).** After a successful `PATCH /sf/{object}/{id}` on `job`, `estimate`, `servicecall` or `customer`, the values just written go into the cache row (`lib/cache-write-through.js`; `is_stale` stays true; `lastmodifieddate` = the save time for the three service objects; never the customer's sales `Stage__c`); every other object is flagged stale only. A cache failure never changes the response. **A job status change is stamped:** a `PATCH /sf/job/{id}` whose `Status__c` differs from the job's current value also writes `Status_Changed_At__c` (the same status again, or an unreadable current value, stamps nothing). **The intake routes reopen the customer (D-074 am. 7):** `POST /service/customers`, `POST /service/estimates`, `POST /service/jobs` (when the request is an intake) and `POST /public/club/{tenant}/request` / `truck-roll` set `Service_Stage__c = New` when it is blank / Resolved / Closed; `POST /service/customers` returns the new value in `serviceStage`.

**Job report dates → Ready to Bill (D-081 amendment 3, 2026-10-22).** `PATCH /sf/job/{id}` accepts `Report_Uploaded_to_Partner_Portal__c`, `Report_Sent_to_Customer__c`, `Notes_Reported__c` (a date `YYYY-MM-DD` or null). When one goes from blank to a date and the job's `Status__c` is before `Ready to Bill`, the SAME update writes `Status__c = Ready to Bill` + `Status_Changed_At__c`, a `job_updated` activity row says `via: "report_date"`, and the response carries `jobStatusChanged: "Ready to Bill"`. Never backwards; clearing a date does nothing; a body that sets `Status__c` itself is left alone.

**Service calls: the window and status are the board's (D-072 amendment 15).** `PATCH /sf/servicecall/{id}` naming `Scheduled_Start__c`, `Scheduled_End__c` or `Status__c` is **`400 CALL_SCHEDULE_READ_ONLY`** (`field` names it, nothing is written) — use `PATCH /service/calls/{id}`, `POST /service/calls/{id}/unschedule`, `POST /service/calls/{id}/cancel`, which settle the job's status.

**Customers (2026-10-22).** On `PATCH` / `POST /sf/customer`: a `Next_Follow_Up_Date__c` set to a new non-blank date also writes `Follow_Up_Needed__c = true` (overriding a `false` in the same body; clearing the date leaves the flag alone — `lib/follow-up.js`). After the write, best-effort, the customer's feed gets the server's own line (D-084, `lib/intake-comment.js`): one `comments` row "Intake updated by … : <question> — <answer>; …" for the intake fields this write set or changed, and one "Assigned to <name> by …" / "Unassigned by …" when `Assigned_To__c` changed (`kind: 'system'`, no mentions, nobody notified).

**Purchase orders are read-only here (D-099, deployed 2026-12-28).** `PATCH` / `POST` on `po`, `po_line` or `po_credit` → `400 PO_READ_ONLY` for every office level (a sales role keeps its `403 MODULE_FORBIDDEN`), and so is `Covered_By_PO__c` on a `serviceline`. Reads: `GET /sf/po` (`?parentId=` = the work order) and `GET /sf/po_line` (`?parentId=` = the PO), with every amount removed without `service.costing.read`. `po_credit` has no read route. On any object with cost columns (also `pricebookitem`, `serviceline`), filtering or sorting by one without `service.costing.read` → `403 COSTING_FORBIDDEN` `{ field }`.

#### `DELETE /sf/{object}/{id}`

**Lambda:** `sundial-sf-update`
**Purpose:** Soft-delete or hard-delete a record (depends on object type and business rules). Phase 1 default is soft-delete for project records, hard-delete for draft Lead-status customer records.

---

### File Operations

File storage uses the `{tenant_id}/{object_type}/{sf_record_id}/{filename}` S3 path convention. File metadata lives in Supabase `sundial_file_metadata`. See `docs/file-storage.md` for the full architecture.

The API splits file operations into two paths to satisfy API Gateway's restriction on sibling path variables: `/files/by-record/{recordId}/...` for operations on a Salesforce record's file collection, and `/files/by-id/{fileId}/...` for operations on an individual file metadata record.

#### `GET /files/by-record/{recordId}`

**Lambda:** `sundial-list-files`
**Purpose:** List all files associated with a Salesforce record.

**Path parameters:**
- `{recordId}` — Salesforce record ID of the parent (Sundial_Solar__c, Sundial_Service_Job__c, etc.)

**Object key (`?object=` on GET / `object` in the POST body) — required, allowlisted in `lib/file-access.js`:** `solar`, `customer`, `roofing`, `po`, `user`, and since 2026-09-11 the service keys `estimate`, `job`, `servicecall`. Every key is gated by a matching `files.<key>.<verb>` row in `lib/access.js` — an allowlist entry without action rows is a 403 for everyone (that was Roofing's and PO's state until 2026-09-11; fixed, and `lib/access.test.js` now pins the two lists together). The estimate's folder receives `estimate-v{n}.pdf` on every send; job files (and service-call photos under `photos/{serviceCallId}/`) live under the job.

**Query string parameters:**
- `category` — Filter by category tag (e.g., `Proposal`, `Permit`, `Photo`)
- `includeSoftDeleted` — Default false; if true, returns soft-deleted files for restore
- `search` — Free-text search on file_name and description

**Response shape:**
```json
{
  "files": [
    {
      "id": "uuid",
      "fileName": "proposal-signed.pdf",
      "fileSizeBytes": 1247892,
      "mimeType": "application/pdf",
      "category": "Proposal",
      "uploadedAt": "2026-06-12T14:30:00Z",
      "uploadedByUserName": "Tim Murphy",
      "subfolder": null
    }
  ]
}
```

#### `POST /files/by-record/{recordId}/upload`

**Lambda:** `sundial-upload-file`
**Purpose:** Initiate a file upload. Returns a presigned PUT URL for direct browser-to-S3 upload plus a metadata record ID.

**Path parameters:**
- `{recordId}` — Salesforce record ID of the parent

**Request body:**
```json
{
  "fileName": "proposal-signed.pdf",
  "mimeType": "application/pdf",
  "fileSizeBytes": 1247892,
  "sfObjectType": "Sundial_Solar__c",
  "category": "Proposal",
  "description": "Signed contract from customer",
  "subfolder": null
}
```

**Response shape:**
```json
{
  "metadataId": "uuid",
  "uploadUrl": "https://constructive-sundial-files.s3.us-west-1.amazonaws.com/...",
  "expiresIn": 900
}
```

The frontend then PUTs the file bytes directly to `uploadUrl` (does not go through Lambda).

#### `GET /files/by-record/{recordId}/related`

**Lambda:** `sundial-list-related-files`
**Purpose:** Returns files from records related to this one. For a Sundial_Solar__c, this means files from the linked Sundial_Customer__c, any linked Sundial_Roofing__c, related Sundial_PO__c records, and the originating Sundial_Service__c if applicable.

**Response shape:**
```json
{
  "relatedFileGroups": [
    {
      "sourceObjectType": "Sundial_Customer__c",
      "sourceRecordId": "a03XX0000023XYZW",
      "sourceRecordName": "Smith Family - 123 Main St",
      "files": [ /* same shape as list-files */ ]
    }
  ]
}
```

#### `GET /files/by-id/{fileId}/download`

**Lambda:** `sundial-download-file`
**Purpose:** Returns a presigned GET URL for downloading a specific file.

**Path parameters:**
- `{fileId}` — UUID from `sundial_file_metadata`

**Response shape:**
```json
{
  "downloadUrl": "https://constructive-sundial-files.s3.us-west-1.amazonaws.com/...",
  "fileName": "proposal-signed.pdf",
  "mimeType": "application/pdf",
  "expiresIn": 900
}
```

#### `DELETE /files/by-id/{fileId}`

**Lambda:** `sundial-delete-file`
**Purpose:** Soft-delete a file. Marks metadata as deleted and hides from default lists. Hard delete occurs after the retention period via a scheduled cleanup Lambda.

**Response:** 204 No Content on success.

#### `POST /projects/{customerId}/files/copy-to-solar`

**Lambda:** `sundial-list-files`
**Purpose:** Backs the "Create Project" button. Copies every file in the **Customer's** S3 folder into the newly created **Solar project's** folder, so the new project starts with the customer's documents attached. Server-side S3 `CopyObject` — bytes never pass through the Lambda.

**Path parameters:**
- `{customerId}` — a **`Sundial_Customer__c`** record ID (15 or 18 char).

> **Gateway variable name:** the resource is registered as `/projects/{recordId}/files/copy-to-solar` because `/projects/{recordId}` already exists (budget recalc) and API Gateway forbids sibling path variables with different names (see *Path Variable Notes*). The URL callers use is unchanged — the id in that position is a **customer** id.

**Auth:** Supabase JWT (`Authorization: Bearer <jwt>`), verified in-Lambda via `resolveIdentity`. Both the customer read and the resolved solar project are tenant-scoped (`Client__c = <caller tenant>`, D-035); a missing or cross-tenant customer returns 404.

**Request body:** none required (send `{}`).

**Destination resolution — never client-supplied.** The target is read server-side from the customer's `Linked_Solar_Project__c`. That is the *only* destination; no request input can redirect the copy. If the field is empty → `400 NO_LINKED_PROJECT` (create the Solar project first). If it points outside the caller's tenant (bad data) → `400 LINKED_PROJECT_NOT_ACCESSIBLE`, nothing copied.

**Behavior:**
- Copies `SUNDIAL/{customerId}/*` → `SUNDIAL/{solarRecordId}/*`, preserving filenames **and** any nested subfolder path. Folder-placeholder keys are skipped.
- **Zero files is a success:** `200 { "copied": 0 }`.
- **Idempotent:** destination keys are deterministic, so a re-run overwrites in place rather than duplicating. Re-running is the supported recovery after a partial failure.
- **Per-object fault isolation:** one object failing does not abort the batch — the rest still copy and the failures come back in `failed[]` (the call is still a 200).
- Copies are also registered in Supabase `sundial_file_metadata` (category `Copied from Customer`) **best-effort**. The deployed Files tab lists straight from S3, so files appear regardless; this only keeps the documented metadata-backed design (D-029) in sync, mirroring the budget snapshot writer. A Supabase outage cannot fail the copy.

**Response (200):**
```json
{
  "customerId": "a1P7y00000AUo6TEAT",
  "solarRecordId": "a1Q7y00000JDmqHEAT",
  "copied": 3,
  "failedCount": 0,
  "files": [{ "fileName": "contract.pdf", "key": "SUNDIAL/a1Q.../contract.pdf", "size": 39 }],
  "failed": [],
  "metadataRegistered": 3
}
```
`publicUrl` is deliberately **not** returned — the caller already sees these files on the customer, and the response should not hand out solar-prefixed links (the TEMP Sales Rep solar-files restriction guards those).

**Errors:** 400 (`INVALID_RECORD_ID`, `NO_LINKED_PROJECT`, `LINKED_PROJECT_NOT_ACCESSIBLE`), 401 (no/invalid token), 403 (`NO_TENANT`), 404 (`RECORD_NOT_FOUND`, incl. cross-tenant), 500 (`server_error`).

**IAM:** needs `s3:ListBucket` on `sfsolproj` plus `GetObject`/`PutObject` on `sfsolproj/SUNDIAL/*`. Verified 2026-08-03 — `sundial-lambda-execution-role` has `AmazonS3FullAccess` attached, so **no IAM change was required**.

**Smoke test:** `node scripts/verify-copy-to-solar-e2e.mjs` — creates a throwaway customer + linked solar project + portal user + S3 objects, exercises the live route, and deletes everything (teardown is verified, not assumed). Unit tests: `lambdas/sundial-list-files/test.js` (`npm test`).

```bash
# Manual equivalent (token from the portal's session):
curl -i -X POST \
  "https://5sktfwldh1.execute-api.us-west-1.amazonaws.com/prod/projects/<CUSTOMER_ID>/files/copy-to-solar" \
  -H "Authorization: Bearer <SUPABASE_JWT>" \
  -H "Content-Type: application/json" -d '{}'
```

---

### Budget

#### `POST /projects/{recordId}/budget/attributes-sync`

**Lambda:** `sundial-acumatica-budget-push` (same function as the budget push; it dispatches on the resource path)
**Wiring:** `scripts/wire-attributes-sync-route.ps1`
**Purpose:** Push a project's Acumatica **attributes** — the five lifecycle dates, `KW` and `SALESPERSO` — without touching its budget. Built for **legacy and non-budgeted jobs**: projects that predate the integration, were budgeted by hand, or were calculated by the v1 engine, whose attributes still need to be current because that is what Harmon's accounting reporting reads.

**Synchronous** (200/409/502, not 202). One SOQL, one Acumatica read, one PUT, one verifying re-read, one Salesforce update — five round trips, comfortably inside API Gateway's ~29s cap. The budget push next door self-invokes because it writes ~20 budget lines with retries; this does not, and making it async would cost the caller an immediate answer for nothing.

**Auth:** Supabase JWT in `Authorization`, verified inside the Lambda (`resolveIdentity`). The tenant comes only from the verified token and scopes the record read.

**Primary tenant only (D-078, 2026-09-29).** There is one Acumatica login and it is the primary tenant's. A caller from any other tenant gets `403 { "error": "integration_not_enabled", "code": "INTEGRATION_NOT_ENABLED", "message": "Acumatica isn't enabled for this account." }` before the record is read — unless the slug is listed in this Lambda's `SUNDIAL_ACUMATICA_TENANTS`. The same refusal stands on `POST /projects/{recordId}/budget/push` and `POST /acumatica/push`.

**`POST /acumatica/push` — the project's Description (2026-10-16).** The Acumatica project is created with `Description` = the customer's **`Acumatica_Project_Description__c`** (the Flow's `Name - Utility Partner Type`), never `Description__c` (that is the Service intake's "Tell us more about your issue"). Blank → `Description` is omitted and the summary carries `warnings: [{ code: "project_description_missing", field: "Acumatica_Project_Description__c" }]` — the Flow fills it on the customer's next save.

##### One gate, and only one

The record must carry an `Acumatica_Project_ID__c`. **There is deliberately no `Budget_Calc_Status__c` check and no `Commission_Deal_Type__c` guard.** Those exist to stop a *wrong budget* being posted, and this route posts no budget. A legacy record legitimately has neither, so gating on them would refuse exactly the records this exists to serve.

##### What it writes — and what it structurally cannot

Only `NON_COMMISSION_ATTRIBUTES`: `AUDITDATE`, `INDESIGN`, `INCOMDATE`, `GREENTAG`, `COMDATE`, `KW`, `SALESPERSO`. Populated values only.

**It never writes `SLSCOM1/2`, `MGRCOM1/2`, `MGMTOR1/2` or `JOBTYPE`.** That matters because legacy projects carry commission attributes **Harmon entered by hand** — `R261065` held `SLSCOM1 = 1538.00` / `SLSCOM2 = 2138.00`, matching neither the third-party rule nor the 75/25 one. Three independent mechanics keep those safe:

1. **Scope** — the commission attributes are never in the request body, and the filter lives inside `buildProjectAttributes`, so a caller cannot forget it.
2. **Merge** — a partial `Attributes` PUT leaves what it did not send alone (D24, proved by hand).
3. **Omit-blanks** — a field with no value is left out entirely rather than sent as `""`, so even an empty legacy record cannot blank anything.

Any one would be sufficient. Together, this path is incapable of disturbing a figure a person typed in.

`JOBTYPE` is excluded for a different reason: RS vs RSDC is authoritative at Layer-1 project creation, and nothing here can do better than infer it. Saying nothing lets the merge preserve what created the project.

##### Verification is mandatory

Acumatica returns **200 and silently discards** an `AttributeID` the project's template does not define (D-060). The write is therefore always followed by a fresh re-read, comparing dates by date part (`2026-07-14` comes back as `2026-07-14 00:00:00.000`). An attribute that was accepted and dropped is reported as `missing`.

##### Responses

| Status | Body | Meaning |
|---|---|---|
| `200` | `{ ok: true, action: "synced" \| "nothing_to_write", written, omitted }` | Confirmed by re-read. `nothing_to_write` means the record had no populated values. |
| `400` | `INVALID_RECORD_ID` | Path parameter is not a Salesforce id. |
| `401` / `403` | `AUTH_*`, `NO_TENANT`, `NO_SUNDIAL_USER` | Standard identity mapping. |
| `404` | `RECORD_NOT_FOUND` | Missing or not owned by the tenant — deliberately indistinguishable. |
| `409` | `NO_ACUMATICA_PROJECT` | The one gate. Nothing is written, including the sync fields: a record never linked to Acumatica has not had a *failed* sync. |
| `502` | `{ ok: false, action: "unverified" \| "write_failed" \| ..., missing, mismatched }` | The write failed or could not be confirmed. |

##### Direct invoke

```json
{ "attributesSync": true, "recordId": "a0X...", "tenantId": "harmon" }
```

`tenantId` is optional and scopes the read when present. No token is involved, so this is an operator/back-office entry point at the same trust level as the `reconcile` and `dryRunWrite` payloads on the same function.

##### Commission-PO reconcile (direct invoke, 2026-10-23)

```json
{ "reconcilePos": true, "recordId": "a1Q...", "tenantId": "<Sundial_Tenant__c Id>", "dryRun": true }
```

Runs ONLY the commission-PO stage, in reconcile mode, without re-pushing the budget: reads both POs, **never creates, never PUTs, never checks the vendor**. It adopts a live amount that is already right (`reconciled`) or hand-set (`manually_set`) into `Commission_PO_M{n}_Amount__c` and sets `Commission_PO_Status__c` / `Commission_PO_Error__c`. A milestone that needs an Acumatica write is `needs_push` and the record's status is left alone. **Dry run unless `dryRun: false`** — the dry run returns the field maps it would write (`writes`). Response: `{ mode: "reconcile_pos" | "reconcile_pos_dry_run", recordId, name, before, ok, status, reason, results[], writes[] }`; refusals `BAD_RECORD_ID`, `RECORD_NOT_FOUND`. Driven by `scripts/reconcile-commission-pos.mjs`.

##### Salesforce write-back

`Attribute_Sync_Status__c`, `Attribute_Sync_Error__c` and `Attribute_Synced_At__c` (`salesforce/v5-attribute-sync-fields/`). **The budget push worker's Stage E writes the same three fields from the same mapping function**, so the two paths cannot describe the same outcome differently.

---

#### `POST /projects/{recordId}/budget/recalc`

**Lambda:** `sundial-budget`
**Purpose:** Recalculate a residential solar project's budget on demand (the portal "Recalculate Budget" button). Synchronous: reads the project's budget input fields, runs the pinned calculation engine, writes a datestamped workbook snapshot to S3 (`SUNDIAL/{recordId}/Budget_{Name}_{YYYYMMDD-HHMMSS}.xlsx`), PATCHes the computed output + control fields back to `Sundial_Solar__c`, and returns the computed fields so the UI can refresh instantly.

**Path parameters:**
- `{recordId}` — `Sundial_Solar__c` record ID (15 or 18 char)

**Auth:** Supabase JWT (`Authorization: Bearer <jwt>`), verified in-Lambda via `resolveIdentity`. The record read is tenant-scoped (`Client__c = <caller tenant>`, keyed on the Salesforce Client record ID per D-035); a missing or cross-tenant id returns 404.

**Request body:** none required (the id comes from the path). `{ "recordId": "<id>" }` is also accepted as a fallback.

**Response shape (200):**
```json
{
  "recordId": "a0XXX0000001ABC",
  "source": "Button",
  "s3Key": "SUNDIAL/a0XXX0000001ABC/Budget_HOLLAND_20260721-120000.xlsx",
  "fields": {
    "System_Size_Watts__c": 19800,
    "Total_Material_Budget__c": 60675.44,
    "Total_Labor_Budget__c": 9547.75,
    "Total_Labor_Burden_Budget__c": 7160.8125,
    "Total_Other_Budget__c": 2989.15,
    "Total_Job_Cost__c": 82023.1525,
    "GP_Dollars__c": 21968.6,
    "Total_Job_Hours__c": 268,
    "...": "all computed output fields written back to Sundial_Solar__c"
  }
}
```
The Lambda also sets `Budget_Calc_Status__c = 'Calculated'`, `Budget_Last_Calculated__c`, and `Latest_Budget_File_Path__c` on the record. On failure it flips `Budget_Calc_Status__c = 'Error'` with `Budget_Calc_Error__c` and returns 500.

**Errors:** 401 (no/invalid token), 403 (`NO_SUNDIAL_USER` / `USER_INACTIVE` / `NO_TENANT`), 404 (`RECORD_NOT_FOUND`, incl. cross-tenant), 400 (`MISSING_RECORD_ID`), 500 (`server_error`), and **422 `invalid_input`** with a `code` for bad record data (`Budget_Calc_Status__c = 'Error'` too): `DEALER_MISSING` (D-085 am. 1 — created on/after 2026-09-04 with no `Dealer__c`; the message names the record and says to set the Sales Rep), `DEALER_TERMS_UNAVAILABLE` (dealer or date unreadable), `SALES_COMPANY_MISSING` (pre-cutover, no dealer, blank sales company), `COMMISSION_TOTAL_UNAVAILABLE`, `BURDEN_RATE_IMPLAUSIBLE`, `PPW_PRICE_IMPLAUSIBLE`, `NS_MARKUP_IMPLAUSIBLE`.

**Commission POs (the budget push's Stage B, D-085 am. 1).** Not an HTTP error — written to `Commission_PO_Status__c = 'Failed'` / `Commission_PO_Error__c` and `Budget_Push_Error__c`: `dealer_missing`, `vendor_missing`, `vendor_internal`, `vendor_not_in_acumatica`, `vendor_lookup_failed`, `dealer_terms_unavailable`, and the legacy `vendor_unmapped` / `vendor_inactive` / `vendor_blank`. `internal_deal` / `no_commission` are `None`, not failures.

**Commission-PO update outcomes (2026-10-23, D-057 am. 2)** — per milestone in `downstream.commissionPos.results[]`, with `step` (`hold` / `amount` / `release`) on the update failures:

| Outcome | Record status | Meaning |
|---|---|---|
| `reconciled` | M1 Raised / Both Raised | Live PO amount ≠ what Sundial last stored, but = the ruled amount: adopted, nothing written to Acumatica |
| `manually_set` | `Manually Set` (shows `Frozen` until the picklist value is deployed) | Live amount ≠ stored and ≠ ruled: adopted, **never overwritten**; error carries `PO {n} (M{n}) edited in Acumatica to {amount}; Sundial will not overwrite …`, which the next run reads back. Clearing `Commission_PO_Error__c` releases it |
| `frozen` | Frozen only if it still holds the wrong amount | Off `Open` / `On Hold`, **or anything received / Completed / Cancelled on the line** (`QtyOnReceipts`, `ReceivedAmount`). A frozen M1 is absorbed: M2 = commission − M1's live amount |
| `skip_m2_covered_by_m1` | M1 Raised, or Failed if M1 overpaid / an M2 PO exists | M1 froze at ≥ the whole commission |
| `update_failed` / `update_unverified` + `step` | Failed | `hold` refused or not honoured (nothing changed) · `amount` refused / not verified (**left On Hold**) · `release` refused / re-entered approval (`approvalReentered`; amount written) |
| `needs_push` | unchanged | Reconcile only: this milestone needs an Acumatica write |

**Other recalc trigger (not an HTTP route):** the same Lambda also runs from the `Sundial_Budget_Recalc__e` platform event via the EventBridge/SQS relay (field-change Flow). See `docs/integrations/budget-recalc-relay.md` and the Flow in `salesforce/flows/`. Calc-in-Lambda rationale: D-038.

### Design Request

#### `POST /customers/{recordId}/design-request/submit`

**Lambda:** `sundial-aurora-push`
**Primary tenant only (D-078, 2026-09-29):** one Aurora account and one design-request mailbox, both the primary tenant's. Any other tenant gets `403 INTEGRATION_NOT_ENABLED` ("Aurora isn't enabled for this account.") before any Salesforce read, Aurora call or email, unless its slug is in `SUNDIAL_AURORA_TENANTS`.
**Purpose:** The "Submit Design Request" button on the **Customer** record's Design Request Form tab. It pushes the customer to Aurora Solar (creates the Aurora project + 12-month consumption profile), writes `Sent_to_Aurora__c` + `Aurora_Project_ID__c` back to the customer, and emails the design manager the **full Design Request field set**.

> **Why the customer, not a project:** no `Sundial_Solar__c` record exists at design-request time — a Solar project is created only after the proposal is done and the docs are signed. All Aurora integration operates on `Sundial_Customer__c`. See **D-047** (supersedes the earlier `/projects/{solarId}/…` route, which was wired but never used by any frontend and has been removed).

**Idempotency — two separate guarantees.** Project creation is **once-only**; notification delivery is **independently retryable**:

| Marker | Meaning | Effect on re-submit |
|---|---|---|
| `Sent_to_Aurora__c` / `Aurora_Project_ID__c` | An Aurora project was created | Never creates a second one. Ever. |
| `Design_Request_Email_Sent__c` | A notification actually **landed** | Only this suppresses the email |

Because Aurora has no design-request API, **the email *is* the design request**. If both facts shared one marker, a first submit whose email failed (SES error, env not yet configured) would leave an Aurora project stamped as submitted with nobody notified, and every re-submit would return `already_submitted` — no recovery path from inside the product. So a re-submit whose notification never landed **re-sends it** (same payload, fields re-read fresh) and returns `email.sent: true, resend: true`, making no Aurora calls at all. See D-047.

**Path parameters:**
- `{recordId}` — **`Sundial_Customer__c`** record ID (15 or 18 char).

**Auth:** Supabase JWT (`Authorization: Bearer <jwt>`), verified in-Lambda via `resolveIdentity`. The customer read and write-back are tenant-scoped (`Client__c = <caller tenant>`, D-035); a missing or cross-tenant id returns 404 (indistinguishable, by design).

**Request body:** none required (send `{}`). The path carries the record id, and **every field value is read fresh from Salesforce at submit time** — nothing in the body is trusted beyond the route itself.

**What goes where.** Aurora's project-create API accepts only customer identity + site address; the consumption endpoint accepts the 12 monthly usage values. **None** of the Design Request form fields have an Aurora API home, so the notification email is their delivery channel (the design manager keys them into Aurora). Full mapping: `docs/integrations/aurora-api-reference.md`.

| Data | Aurora API | Email |
|---|---|---|
| `Name`, `First_Name__c`, `Last_Name__c`, `Primary_Email__c`, `Primary_Phone__c` | ✅ `customer_*` | ✅ |
| `Street__c`, `City__c`, `State__c`, `Postal_Code__c` | ✅ `location.property_address` (one geocodable line) | ✅ |
| `Jan_Usage_kW__c` … `Dec_Usage_kW__c` | ✅ `consumption_profile.monthly_energy[12]` | ✅ (compact summary line) |
| `Project_Type__c`, `Existing_Solar_System__c`, `Existing_Panel_Count__c`, `Design_Turnaround__c`, `Proposed_Panel_Type__c`, `Inverter_Type__c`, `Battery_Type__c`, `Battery_Quantity__c`, `For_Profit_PPW__c`, `Annual_Usage_kWh__c`, `Utility_Company__c`, `Appointment_DateTime__c`, `Proposed_Panel_Count__c`, `Offset_Requested__c`, `Financing_Type__c`, `Financing_Partner__c`, `Term__c`, `APR__c`, `Design_Notes__c` | ❌ not accepted by any Aurora endpoint | ✅ **email only** |

The email field list is filtered against the live `Sundial_Customer__c` describe (5-min TTL cache), so a field the org doesn't have yet is skipped rather than breaking the SOQL. Two fields are in that state today:
- **`Design_Notes__c`** — that row is simply absent from the email until it is created in Salesforce.
- **`Design_Request_Email_Sent__c`** — until it exists there is nowhere to record delivery, so the route cannot tell a delivered notification from an undelivered one. It resolves that ambiguity toward **re-sending** (silence is the failure being guarded against), reporting `email.tracking: "unavailable"`. In practice the button doubles as a manual "re-send the design request" until the field is created. Neither field needs a code change or redeploy when created.

**Response shape (200):**
```json
{
  "status": "pushed",
  "auroraProjectId": "43bfd824-…",
  "recordId": "<customer id>",
  "consumption": "sent",
  "email": { "sent": true, "messageId": "…", "recipients": { "to": 1, "cc": 1 } }
}
```
- `status` is one of `pushed`, `already_pushed`, or `pushed_writeback_failed` (Aurora project created but the SF write-back failed — non-retryable, the id is in the body so it isn't lost).
- `consumption` is `sent`, `skipped_no_data`, or `failed`.
- `already_pushed` also carries `sentToAurora`, and `notifiedAt` when a notification had already landed.

**The `email` object:**

| Key | When | Meaning |
|---|---|---|
| `sent` | always | Did a notification go out on this call |
| `messageId`, `recipients: { to, cc }` | `sent: true` | SES message id; recipient **counts** (addresses are never returned or logged) |
| `resend` | `true` on a recovery re-send | This was a re-submit whose earlier notification never landed. No Aurora calls were made. |
| `reason` | `sent: false` | `email_not_configured`, `no_recipient_configured`, `already_submitted` (a notification already landed), or the SES error |
| `tracking: "unavailable"` | when `Design_Request_Email_Sent__c` doesn't exist | Delivery can't be recorded, so re-submits keep re-sending |
| `trackingWriteFailed: true` | rare | The email sent but stamping the marker failed; worst case a later re-submit sends one duplicate |

**Email is always non-fatal** — a failed notification never fails the push, the email is still sent when the Salesforce write-back fails (the request *was* submitted), and a failure never marks the request as notified, so it stays recoverable by re-submitting.

**Errors:** 400 (`INVALID_RECORD_ID`, `MISSING_SITE_ADDRESS`), 401 (no/invalid token), 403 (`NO_TENANT`), 404 (`RECORD_NOT_FOUND`, incl. cross-tenant), 502 (`aurora_create_failed`).

**Also supported (manual, not the button):** the body-based call `POST` with `{ "object": "customer", "recordId": "<customer id>", "retryConsumptionOnly"?: true }` still works for a direct customer push / consumption resend. It sends no email.

**Tests:** `lambdas/sundial-aurora-push/test.js` (`npm test`) — happy path, re-submit after a successful notification (no email) vs. after a failed one (re-sends, no Aurora call), missing customer, cross-tenant rejection, CC set/unset, write-back failure, SES failure, and the describe guard when `Design_Request_Email_Sent__c` is absent.

---

### Admin — User Management

**Lambda:** `sundial-user-admin`

All routes require a Supabase JWT **and** the caller's `Super_Admin__c = true` (verified in-Lambda via `resolveIdentity`; `403 NOT_SUPER_ADMIN` otherwise, fail closed). Every read/write is tenant-scoped on `Client__c` from the token — a Super Admin can only manage their **own** tenant's users. `Super_Admin__c`, `Client__c`, and `Supabase_User_Id__c` are **never** writable from request input; email is not editable via PATCH. See DECISIONS.md D-044.

#### `GET /admin/users`

Lists all `Sundial_User__c` in the caller's tenant, **including inactive**.

**Response (200):**
```json
{
  "users": [
    {
      "id": "a0X...", "firstName": "Jane", "lastName": "Doe",
      "email": "jane@example.com", "phone": null,
      "accessLevel": "Sales Rep", "defaultDepartment": "Roofing",
      "active": true, "superAdmin": false, "hierarchyLevel": "Sales Rep",
      "hasLogin": true
    }
  ]
}
```
`hasLogin` is a boolean (is a Supabase auth user linked); the actual `Supabase_User_Id__c` is never returned.

**The dispatch board (2026-09-30):** every user also carries `dispatchBoard` (`Dispatch_Board__c`, a column on the board) and `dispatchOrder` (`Dispatch_Order__c`, the column's position, `null` = after the numbered ones), and the response carries `dispatchFields: true|false` — false when `salesforce/dispatch-board-2026-09-30` is not deployed yet (the list is re-queried without the two columns and the portal hides the controls). `POST` and `PATCH` accept `dispatchBoard` (boolean) and `dispatchOrder` (whole number 0–999, or `null` / `""` to clear); naming them on an org without the fields is `400 DISPATCH_FIELDS_MISSING`.

**Where a sales login lands (2026-10-28):** every user carries `portalExperience` (`Portal_Experience__c`: `"Dealer App"` | `"Office Portal"` | `null` — `null` = blank = office portal), and the response carries `portalExperienceField: true|false` (false when the integration user cannot read the field; the list is re-queried without it). `POST` and `PATCH` accept `portalExperience` (exactly one of the two values) **for Sales Rep / Sales Dealer only** — any other level is `400 PORTAL_EXPERIENCE_NOT_APPLICABLE`, judged on the level the request leaves the user at (like `dealerId`); another value is `400 VALIDATION_ERROR` (`fields.portalExperience`). **`POST` of a sales role with no value stamps `Dealer App`** (new dealer users start in the dealer app) and returns `portalExperience` in the 201; if the field is not writable yet that default is dropped and the user created anyway (`portalExperience: null`), while an admin-chosen value is `400 PORTAL_EXPERIENCE_FIELD_MISSING` (the fresh login is removed, as for any failed create). **`PATCH` never changes it unless the body names it** — not even when it moves a user into a sales role.

#### `POST /admin/users`

Creates a portal user: a Supabase auth user **and** a `Sundial_User__c`.

**Request:**
```json
{
  "firstName": "Jane", "lastName": "Doe",
  "email": "jane@example.com", "phone": "602-555-0100",
  "accessLevel": "Sales Rep", "defaultDepartment": "Roofing",
  "credentialMode": "invite",
  "tempPassword": "<password mode only, min 8>"
}
```
- `credentialMode: "invite"` emails a set-password link (with `redirectTo` → `<PORTAL_BASE_URL>/reset-password`); `"password"` creates the user with `tempPassword` (email pre-confirmed, `must_change_password` flag).
- `PORTAL_BASE_URL` is a Lambda env var, set to `https://sundial.harmonelectric.net` (the in-code default matches). Point it at the client's real domain per tenant — a config change, no redeploy of code required.
- **D-078 (2026-09-29):** `PORTAL_BASE_URL` is the **primary tenant's** portal. Any other tenant's invite / resend link opens the `portalUrl` in its own block of Secrets Manager `sundial/brand`; a tenant with none gets `503 { error: "not_configured", code: "PORTAL_URL_NOT_CONFIGURED" }` on `credentialMode: "invite"` and on `resendInvite`, before anything is created or sent. `"password"` mode needs no address and always works.
- **One email = one login = one tenant (D-078).** When the email is already registered in Supabase and that login is linked to a `Sundial_User__c` in a **different** tenant: `409 { "error": "email_in_use", "code": "EMAIL_IN_USE_OTHER_TENANT", "message": "That email already has a Sundial login on another account. Use a different email address." }` — nothing is created. A login linked only in this tenant (the retry after a partial failure) is reused as before; a user record with no tenant (`Client__c` empty) never counts as another tenant. **2026-09-30:** `resendInvite` gives the same `409` instead of re-pointing a record at a login that belongs to another tenant's user; and for a caller from a **non-primary** tenant the same `409` is answered up front — on create and on `resendInvite`, before any login is minted or email sent — when another tenant already has a user record with that email (this is what catches an invite that was never accepted). The primary tenant's create makes no such query.
- **Order** (fail-safe): duplicate-guard (409) → Supabase auth create (reuses an existing auth user by email if already registered) → `Sundial_User__c` create (force-stamps `Client__c`, sets the auth id). If the SF create fails after a *fresh* auth user was made, that auth user is deleted (compensating); if the delete also fails, the response includes `orphanAuthUser: true`.

**Response (201):**
```json
{ "id": "a0X...", "email": "jane@example.com", "credentialMode": "invite", "inviteSent": true }
```
**Errors:** 400 `VALIDATION_ERROR` (field-level `fields`), 409 `USER_ALREADY_EXISTS`, 409 `EMAIL_IN_USE_OTHER_TENANT` (D-078), 503 `PORTAL_URL_NOT_CONFIGURED` (D-078, invite mode, non-primary tenant with no `portalUrl`), 502 `SUPABASE_CREATE_FAILED` / `SF_CREATE_FAILED`. `tempPassword` is never logged or returned.

#### `PATCH /admin/users/{id}`

Updates whitelisted fields on one tenant user. Body may contain `firstName`, `lastName`, `phone`, `accessLevel`, `defaultDepartment`, `dispatchBoard`, `dispatchOrder`, `dealerId`, `portalExperience` (sales levels only), `active` (boolean). Any other key (`superAdmin`, `email`, `Client__c`, `Supabase_User_Id__c`, `hierarchyLevel`, …) → 400 `FIELD_NOT_ALLOWED`.
- Tenant pre-check: a cross-tenant or missing id → 404 `RECORD_NOT_FOUND`.
- `active: false` also **bans** the linked Supabase auth user (kills live supabase-direct sessions, e.g. comments RLS); `active: true` unbans. The ban/unban is **retried (3 attempts, backoff)** so a transient blip can't leave a deactivated user un-banned or a reactivated user stuck banned. Salesforce `Active__c` is the source of truth — a persistent ban failure still applies the SF change and returns `supabaseBanFailed: true`.
- A Super Admin **cannot deactivate themselves** → 400 `CANNOT_DEACTIVATE_SELF`.

**Response (200):** `{ "success": true, "id": "a0X..." }`

---

### Webhooks

#### `GET /webhooks/aurora/agreement-status`

**Lambda:** `sundial-aurora-webhook` (doorbell) → SQS `sundial-aurora-inbound` → `sundial-aurora-inbound` (worker)
**Purpose:** Receives Aurora's `agreement_status_changed` webhook. The doorbell **only** authenticates, validates, enqueues, and acks; all retrieval and write-back happens in the worker. Full setup runbook: `docs/integrations/aurora-inbound.md`. Design rationale: **D-048**, extended by **D-049**.

> **Why a doorbell:** Aurora counts a delivery as failed if we don't respond within **10 seconds**, and ~48h of failures **auto-disables the subscription**. The four retrievals + signed-PDF generation cannot fit in that budget.

**Authentication:** shared secret in the `X-Aurora-Webhook-Token` header, constant-time compared in-Lambda against `webhook_token` from Secrets Manager (`sundial/aurora/webhook` if present, else `sundial/aurora/api`; cached 5 min so the token is rotatable without a redeploy). **No Supabase JWT and no API Gateway authorizer** — the caller is a machine with no portal user. A missing or wrong token is a 401 before anything else happens.

**Query parameters** (all five must be in Aurora's `url_template`; `PROJECT_ID`/`AGREEMENT_ID`/`STATUS` are required):
- `project_id` — the Aurora project; resolves the customer via `Aurora_Project_ID__c`
- `design_id` — required for the `signed` path (design summary, proposal, financing)
- `agreement_id` — the agreement whose status changed
- `financing_id` — **empty when no financing option was selected**; the worker then skips the financing retrieval entirely (requesting it would 404)
- `status` — `sent` | `viewed` | `signed` | `cancel-pending` | `canceled` | `declined` | `error` (the subscription takes **all** of them)

**Responses:**
| Code | When | Why it matters |
|---|---|---|
| 200 | enqueued | Aurora considers the delivery successful |
| 400 | missing `project_id`/`agreement_id`/`status` | not retryable by Aurora; nothing enqueued |
| 401 | missing/invalid token | the only gate on a public endpoint |
| 500 | **enqueue failed or `AURORA_INBOUND_QUEUE_URL` unset** | **deliberate** — a 5xx drives Aurora's retry ladder so the event isn't lost. Acking an event we failed to queue would silently drop a signed contract. |

**Worker behavior (not an HTTP route):** every status updates the agreement tracking fields on `Sundial_Customer__c`, deduped on `(agreement_id, status)` with a precedence rank so a late `viewed` cannot regress a `signed`. The negative terminal statuses (`canceled`, `cancel-pending`, `declined`) are **confirmed with a fresh `GET /agreements/{id}`** before precedence is applied: if Aurora agrees the agreement is dead it is applied even over a recorded `signed` and a cancellation email is sent; if Aurora still says `signed` the event is dropped as stale (D-048 amendment). A `signed` event additionally retrieves the agreement (confirming Aurora still says signed — if the re-read shows a dead agreement it records Aurora's status and sends the same cancellation notification instead), design summary, default proposal, and financing; writes the mapped fields; stores the signed PDF at `SUNDIAL/{customerId}/{agreementId}-signed-agreement.pdf`; and emails the design manager once. Failures report `batchItemFailures`, so SQS redrives to `sundial-aurora-inbound-dlq` after 5 receives; permanent classes (ambiguous/mismatched customer, missing `design_id`, any Aurora **403 = endpoint not provisioned for our key**) are logged with a `PERMANENT` marker.

**Dealer origination (D-049):** a **signed** event for an Aurora project no customer carries no longer dead-letters — the worker fetches Retrieve Project and either **creates** the customer (dealer-originated: no `external_provider_id`) or **repairs** the missing `Aurora_Project_ID__c` on our own customer (provider id that resolves). Unmatched **non-signed** events create nothing and are dropped quietly unless they carry a provider id. See the runbook's dealer-origination table.

**Env:** `AURORA_INBOUND_QUEUE_URL` (doorbell, required); `EMAIL_FROM` + `DESIGN_REQUEST_NOTIFY_TO` / `DESIGN_REQUEST_NOTIFY_CC` and `SUNDIAL_TENANT_SLUG` (worker).

**Tests:** `lambdas/sundial-aurora-webhook/test.js` (14) and `lambdas/sundial-aurora-inbound/test.js` (55), via `npm test`.

#### `POST /webhooks/retell`

**Lambda:** `sundial-welcome-call`
**Purpose:** Retell AI's call lifecycle webhook for the automated **Welcome Call** (the post-sale contract-verification call). Forwards every analyzed call to the Zapier billing ledger, then writes the verification result back to `Sundial_Customer__c`. Full runbook: `docs/integrations/retell-welcome-call.md`. Design rationale: **D-054**.

> **This is the only HTTP route the Welcome Call feature adds.** There is no portal UI and no portal-authenticated endpoint. The call-placing side is invoked by EventBridge from a Salesforce platform event, not over HTTP.

**Authentication:** `X-Retell-Signature` — HMAC-SHA256 of the **raw request body**, keyed with `RETELL_WEBHOOK_SECRET`, hex-encoded (Retell sends `v=<hex>`; a bare hex value is also accepted). Constant-time compared in-Lambda. **No Supabase JWT and no API Gateway authorizer** — the caller is a machine with no portal user. An **unset secret fails closed (401)**, never open.

**Request body:** Retell's lifecycle payload, `{ event, call: { … } }`.

| `event` | Behavior |
|---|---|
| `call_started`, `call_ended` | Acked and ignored — 200, no ledger row, no Salesforce write |
| `call_analyzed` | Fully processed (below) |
| anything else | Acked (200) so Retell stops retrying |

**`call_analyzed` order of operations** — the order is the design:
1. **Forward the full raw payload to `ZAPIER_RESULTS_HOOK_URL` FIRST**, before Salesforce is touched (3 attempts, 500 ms → 2 s backoff). That Zap is the billing ledger and records *every* analyzed call, including rep-initiated calls this Lambda never placed. On final failure the payload is logged at ERROR for manual replay and **processing continues** — a forward failure never blocks the writeback.
2. If `call.metadata.sf_record_id` is **absent** (rep-form call, possibly no Salesforce record yet), the forward was the whole job → 200, Salesforce is never queried. *Exception to the ordering above:* the recording is parked **before** the forward here, so its key can be added to the forwarded payload as `s3_recording_key`.
3. Otherwise: **archive the recording** (below), map `call_analysis.custom_analysis_data.verification_result` to `Welcome_Call_Status__c`, append a log line carrying the archived key, then Salesforce → cache → Realtime.

**Recording archival.** `call.recording_url` is downloaded server-side (https only, no credentials attached, 20 s / 50 MB caps) and written to the `sfsolproj` bucket — which puts it on the record's portal Files tab, in XFiles Pro, and in the Dropbox mirror with no further work.

| Case | S3 key | Supabase metadata |
|---|---|---|
| `sf_record_id` present | `SUNDIAL/{sf_record_id}/welcome-call-{YYYY-MM-DD}-attempt-{n}.mp3` | row, category `Welcome Call Recording`, uploader `Wattson (system)` |
| absent (rep-form orphan) | `SUNDIAL/_orphan-welcome-calls/{call_id}.mp3` | **none** — no record to attach to |
| no `recording_url` | — skipped silently (the call never connected) | — |

Date is **America/Phoenix**; `attempt_no` comes from `call.metadata` and falls back to the literal `x`. **The whole step is non-fatal**: any failure logs at ERROR with the `call_id` and the (still-live) `recording_url` for manual retrieval, and the Salesforce writeback proceeds regardless. Keys are deterministic, so a redelivery overwrites in place, and the metadata insert is skipped when a row for that key already exists.

**Idempotency:** a `Welcome_Call_Log__c` line carrying both this `call_id` and the `Result:` marker means the call was already recorded → ack and skip. (Retell may redeliver. The Zapier forward is *not* suppressed on a duplicate, so **dedupe on `call_id` in the Zap**.)

**Responses:**
| Code | When |
|---|---|
| 200 | processed, duplicate, ack-only event, no `sf_record_id`, record deleted |
| 401 | missing/invalid signature, or `RETELL_WEBHOOK_SECRET` not configured |
| **500** | **Salesforce writeback failed — deliberate**, so Retell retries; the ledger already has the call and the idempotency guard makes redelivery safe |

**Wiring (both Welcome Call routes):** `scripts/wire-welcome-call-routes.ps1`.

#### `POST /welcome-call/orphan-match`

**Lambda:** `sundial-welcome-call`
**Purpose:** Promote a parked rep-form recording onto the customer record, once the Zapier orphan sweep has worked out who the call belonged to.

**Authentication:** `X-Sundial-Zap-Secret` compared constant-time against `ZAP_ORPHAN_MATCH_SECRET`. **Not a portal JWT** — the caller is a Zap. An unset secret fails closed (401).

**Request body:** `{ "call_id": "call_abc123", "sf_record_id": "a1P7y00000AUo6TEAT" }`

**Behavior:** verifies `SUNDIAL/_orphan-welcome-calls/{call_id}.mp3` exists → copies it to `SUNDIAL/{sf_record_id}/welcome-call-{YYYY-MM-DD}-{call_id}.mp3` (**date from the holding object's `LastModified`**, Phoenix time — the sweep may run days after the call, and the file should be named for the conversation, not the sweep) → registers Supabase metadata → prepends `rep-form call {call_id} matched, recording attached` to `Welcome_Call_Log__c` (then cache + Realtime) → deletes the holding object **last**.

**Idempotent, and it has to work backwards.** The operation ends by deleting its own input, so a retry cannot re-derive the destination key (that key embeds the holding object's `LastModified`). Instead the retry **searches** `SUNDIAL/{sf_record_id}/` for `welcome-call-*-{call_id}.mp3` and returns `already_matched: true`. It also re-attempts the metadata row and the log line, skipping each if already present — so a partially-failed run converges rather than silently losing the note.

**Response (200):**
```json
{ "already_matched": false, "key": "SUNDIAL/a1P.../welcome-call-2026-08-15-call_abc123.mp3",
  "recordId": "a1P...", "callId": "call_abc123", "sizeBytes": 184320,
  "metadata": "registered", "log": "appended", "holdingDeleted": true }
```

**Errors:** 400 (`MISSING_FIELDS`, `INVALID_RECORD_ID`, `INVALID_CALL_ID`, `INVALID_BODY`), 401 (missing/invalid secret, or none configured), 404 (`RECORD_NOT_FOUND`; `RECORDING_NOT_FOUND` when neither a holding object nor an already-matched file exists).

A failed holding-object delete is **not** a failed match — the bytes are attached and registered, so the call returns 200 with `holdingDeleted: false` and a later retry cleans up.

**IAM:** `sfsolproj` `ListBucket` plus `GetObject`/`PutObject`/`DeleteObject` on `sfsolproj/SUNDIAL/*`. The execution role carries `AmazonS3FullAccess` today (verified 2026-08-03 for copy-to-solar), so no IAM change is expected — but `DeleteObject` is new for this feature, so confirm it if the role is ever tightened.

#### `POST /webhooks/comment-mention`

**Lambda:** `sundial-comment-notify`
**Purpose:** Sends the "you were @-mentioned in a comment" email. Full runbook: `docs/integrations/comment-mention-alerts.md`. Design rationale: **D-056**.

> **The caller is POSTGRES, not a browser.** Comments are written directly from the browser under RLS — there is no server in that path — so the notification is driven by an `AFTER INSERT` trigger on `comment_mentions` posting through `pg_net` (`sql/sundial_comment_mention_notify.sql`). A client-driven alert would be lost whenever the commenter closed their tab, and the person who loses it is not the person who caused it.

**Authentication:** shared secret in the `X-Sundial-Comment-Secret` header, constant-time compared in-Lambda against `COMMENT_NOTIFY_SECRET`. **No Supabase JWT and no API Gateway authorizer** — the caller has no portal user. **An unset secret rejects everything with 401** (fails closed). This is the **third** public non-JWT route, after the Aurora doorbell and the Retell webhook.

**Request body:** `{ "mention_id": "<uuid>", "comment_id": "<uuid>", "mentioned_user_id": "<auth uuid>" }`. `mention_id` alone is enough; `comment_id` + `mentioned_user_id` is accepted as a replay fallback.

**Behavior:** read the mention → read the comment → check preferences → resolve the recipient's address from `auth.users` (service role) → send via `lib/email.js` → stamp `comment_mentions.notified_at`.

**Every skip is a success (200), never an error:**

| `reason` | When |
|---|---|
| `already_notified` | `notified_at` is already set (pg_net can redeliver) |
| `self_mention` | The recipient is the comment's author |
| `alerts_disabled` | `user_preferences.comment_email_alerts = false` |
| `no_recipient_email` | The auth user has no address |
| `email_not_configured` | `EMAIL_FROM` unset — degrades like the Design Request email, so this ships before SES |
| `cross_tenant` | Comment tenant ≠ recipient tenant (defence in depth; should never fire) |

**A missing `user_preferences` row means alerts are ON.** There is no backfill — every existing user has no row, and nobody should have to opt in to keep today's behaviour.

**Idempotency:** `notified_at` is stamped **only after a successful send**. Nothing stamps it on a skip, so a recipient who re-enables alerts — or an SES that comes online later — is still reachable by a replay.

**Errors:** 400 (`MISSING_FIELDS`, `INVALID_BODY`), 401 (missing/invalid secret, or none configured), 404 (`MENTION_NOT_FOUND`, `COMMENT_NOT_FOUND`), 502 (send failed, database read failed, auth lookup failed). A send that succeeded but whose stamp failed returns **200** with `stamped: false` — the email went out, and reporting failure would invite a duplicate.

**Link map** (`${PORTAL_BASE_URL}` + path, from `comments.record_object`): `customer` → `/customers/{id}`, `solar` → `/projects/solar/{id}`, `roofing` → `/projects/roofing/{id}`. **An unknown key falls back to `/dashboard` and logs a warning** — never emit a link that 404s. The Service module gets one entry in `RECORD_PATHS` when it lands.

**Wiring:** `scripts/wire-comment-mention-route.ps1`. **Wire and verify this route before applying the trigger migration** — the trigger swallows post failures by design, so an unwired route loses notifications silently.

#### `POST /webhooks/stage-change` (Postgres, 2026-10-26, dealer module step 6)

**Lambda:** `sundial-notify` (`stage.js`). **Caller:** the cache triggers in `sql/sundial_stage_notify.sql` via `pg_net` — AFTER UPDATE OF stage on `sundial_customer_cache` / `sundial_solar_cache` when the stage really changed, and AFTER INSERT on `sundial_solar_cache`.

**Authentication:** `X-Sundial-Stage-Secret`, constant-time against Secrets Manager `sundial/stage-notify` → `secret` (env `STAGE_NOTIFY_SECRET` second). No JWT. **No secret configured → 401 for everything.**

**Request body:** `{ "object": "customer"|"solar", "sf_id", "client_sf_id", "old_stage", "new_stage", "modstamp", "op": "insert"|"update" }`.

**Behavior:** read the cache row (and, for a solar, its customer's); recipients in the row's tenant = the rep's profile (`sundial_user_id` = `sales_rep_sf_id`, scope own / dealer only) + every `access_scope = 'dealer'` profile with that `dealer_sf_id` — a solar without its own falls back to the customer's. One `lib/notify.js` delivery: category `stage`, kind `customer` / `solar` / `solar_created`, title `<customer> → <new stage>`, url `/dealer/customers/{customerId}`, record type `dealercustomer`, dedupe `stage:{object}:{sf_id}:{new_stage}:{modstamp}`, push `app: 'dealer'`. Harmon staff are never recipients.

**Folded stages** (2026-10-30, `lib/dealer-journey.js` `FOLDED`): if `new_stage` is folded (`Permitting Received`), nothing is sent. The same applies when a folded `old_stage` reads the same as `new_stage`. Both are checked before any read and logged `kind=folded`. If `old_stage` is folded, the body's "Previously:" shows its folded value (`Permit Submitted`).

**Responses:** 200 `{ sent: true, kind, recipients, inserted, skipped, pushed }`; 200 `{ sent: false, reason }` for `folded` / `record_not_found` / `tenant_mismatch` / `no_recipients`; 400 `INVALID_BODY` (missing fields, object not customer / solar); 401. A replay inserts nothing (`inserted: 0`).

**Wiring:** `scripts/wire-notify-routes.ps1`. Runbook: `docs/integrations/push-notifications.md` § One-time setup step 6.

#### `POST /webhooks/acumatica`

**Lambda:** `sundial-acumatica-webhook`
**Purpose:** Inbound webhook from Acumatica for payment events, vendor bill status changes, project closeout signals, etc.

**Authentication:** Validates a shared secret in the request header (configured during Phase 1 Acumatica integration setup). Does NOT use Supabase JWT.

**Request body:** Acumatica's generic inquiry webhook payload format. Schema TBD during Phase 1 integration.

**Behavior:**
- Validates the signature/secret
- Identifies the event type
- Routes to the appropriate handler (payment received, PO status update, etc.)
- Updates Salesforce via the integration user
- Updates Supabase cache
- Broadcasts via Realtime to connected clients

#### `POST /webhooks/leads/tcd/{token}` (public, 2026-09-29, D-077)

**Lambda:** `sundial-lead-intake` · **Runbook:** `docs/integrations/tcd-leads.md`
**Purpose:** The Cool Down's website POSTs a lead; Sundial creates a `Sundial_Customer__c` (Lead / `New` / Solar / Lead Source `TCD`, no sales rep) and writes its cache row so it is in Sales at once.

**Authentication:** none by design. TCD cannot sign requests, so the only guard is `{token}`, a long random slug compared constant-time to `sundial/lead-webhooks` → `tcd.token`. The tenant comes from `tcd.tenant` in the same secret. A wrong or missing slug (and `POST /webhooks/leads/tcd` with no slug) is a **bare 404 with an empty body**, checked before anything else. Throttled at the stage to 5 rps / burst 10; body ≤ 16 KB and `application/json` only (Lambda-enforced).

**Body:** `first_name`, `last_name`, `address1` (alias `address` / `street`), `city`, `state`, `zip_code` (alias `zip` / `postal_code`), `email`, `phone`, all strings; anything else is ignored. Required: `email` or `phone`, and `first_name` or `last_name`.

**Responses:** `200 { ok, id }` created · `200 { ok, id, duplicate: true }` same email (else phone) in the tenant within 30 days (read-then-create; a same-second retry can double-create — accepted, see the runbook) · `400 missing_fields` names the requirement, never a value · `404` empty · `413` · `415` · `502 upstream_error` on a Salesforce failure (TCD retries; one masked log line).

**Also on this Lambda (not an HTTP route):** EventBridge `sundial-tcd-daily-report`, `cron(0 13 * * ? *)` = 6:00 AM Arizona, input `{ "report": "tcd" }` — the cumulative cohort CSV emailed to `TCD_REPORT_TO`, with test records (`Last_Name__c` / `Name` starting `ZZ`) excluded. The rule is created disabled and enabled only by the wiring script's prod-deploy "y". `{ "report": "tcd", "dryRun": true }` returns the CSV without sending.

**Tests:** `lambdas/sundial-lead-intake/test.js` (20), `lib/cache-row.test.js` (4).

---

## Path Variable Notes

API Gateway does not allow two path variables with different names to coexist as siblings at the same level. This is why file operations use `/files/by-record/{recordId}/...` and `/files/by-id/{fileId}/...` rather than `/files/{recordId}/...` and `/files/{fileId}/...` as siblings. The `by-record` and `by-id` segments disambiguate the two paths.

When adding new endpoints with path variables, check that you're not creating a sibling-variable conflict before deploying.

---

## Lambda Function to Endpoint Map

Quick reference of which Lambda handles which routes:

| Lambda | Routes |
|---|---|
| `sundial-auth-proxy` | GET /auth/me, POST /auth/forgot (public — the reset link Sundial sends itself, 2026-09-22) |
| `sundial-sf-query` | GET /sf/{object}, GET /sf/{object}/{id} |
| `sundial-sf-update` | PATCH /sf/{object}/{id}, DELETE /sf/{object}/{id} |
| `sundial-service-po` | Service purchase orders, drafts (D-099): `/service/jobs/{id}/pos`, `/service/pos/{id}[/cancel]`, `/service/po-vendors`, `/service/po-items` (action `service.po.write`) |
| `sundial-dealer` | GET /dealer/customers, GET /dealer/customers/{id} — the dealer shell (dealer module step 3; action `dealer.read`) |
| `sundial-reports` | POST /reports/run, GET /reports/types, GET /reports/catalog — the report engine (D-088, R1a; action `reports.read`); GET /reports/values — a text field's distinct values (D-089 am. 1); POST /reports/csv, GET /reports/csv/{exportId}; GET/POST /reports, GET/PATCH/DELETE /reports/{id}, GET /reports/{id}/run, GET /reports/{id}/csv — CSV export + saved reports (D-089, R1b; `reports.write` / `reports.share`, both every tenant level). 1,024 MB / 300 s (the CSV worker self-invokes); GET /reports/recipients, GET/PUT/DELETE /reports/{id}/schedule, POST /reports/{id}/send-now, GET /public/reports/download/{token} (no login) — scheduled delivery (D-091, R3; `reports.schedule.external` for outside addresses); `{ task: "tick" }` from EventBridge `sundial-reports-tick` (also deletes report-assistant logs past 90 days); POST /reports/assist — the report assistant (D-092, R4; `reports.ai`, a per-tenant / per-user budget); GET /dashboards/me, GET/PUT /dashboards/marketing-spend — the office dashboards (D-094, R2; `dashboards.read`, `dashboards.spend.*`) |
| `sundial-list-files` | GET /files/by-record/{recordId}, POST /projects/{customerId}/files/copy-to-solar |
| `sundial-upload-file` | POST /files/by-record/{recordId}/upload |
| `sundial-list-related-files` | GET /files/by-record/{recordId}/related |
| `sundial-download-file` | GET /files/by-id/{fileId}/download |
| `sundial-delete-file` | DELETE /files/by-id/{fileId} |
| `sundial-budget` | POST /projects/{recordId}/budget/recalc |
| `sundial-acumatica-budget-push` | POST /projects/{recordId}/budget/push, POST /projects/{recordId}/budget/attributes-sync |
| `sundial-user-admin` | GET /admin/users, POST /admin/users, PATCH /admin/users/{id} (incl. `{ resendInvite: true }`) |
| `sundial-aurora-push` | POST /customers/{recordId}/design-request/submit |
| `sundial-service-estimate` | GET /service/jobs/{id}/activity, GET /service/estimates/{id}/{activity|preview|pdf}, POST /service/estimates/{id}/lines/reorder\|preview}, POST /service/estimates, GET+PATCH /service/estimates/{id}, POST /service/estimates/{id}/lines, PATCH+DELETE /service/estimates/{id}/lines/{lineId}, POST /service/estimates/{id}/{add-template\|recalculate\|send\|approve\|decline\|create-job\|apply-plan-discount}, GET+PUT /service/jobs/{id}/report, GET /service/jobs/{id}/report/preview, POST /service/jobs/{id}/report/send, GET+PUT+DELETE /service/jobs/{id}/photo-report, GET /service/jobs/{id}/photo-report/{preview|pdf|renders/{renderId}}, POST /service/jobs/{id}/photo-report/{prepare|send} (D-072 am. 17; + the self-invoked render worker), POST /service/jobs, POST /service/customers (D-075), POST /service/price-book-items, PATCH /service/price-book-items/{id}, POST /service/price-book-items/{id}/{new-version\|deactivate}, POST /service/invoices/{id}/charge, POST /webhooks/stripe/{tenant} (Stripe's signature is the gate); **Service Club (D-073):** GET+PATCH /service/club/plans[/{id}], GET+POST /service/club/memberships, POST /service/club/memberships/{id}/{cancel\|solarfacts}, GET /service/club/report, GET /service/club/customers/{id}; public (no login) GET /public/club/{tenant}/{plans\|joined}, POST /public/club/{tenant}/{join\|truck-roll\|request\|manage} |
| `sundial-service-board` | GET /service/board, GET+POST /service/jobs/{id}/calls, PATCH /service/calls/{id}, POST /service/calls/{id}/cancel, POST /service/calls/{id}/unschedule, GET+POST /service/calls/{id}/clock, GET+POST+DELETE /service/jobs/{id}/photos[/confirm], POST /service/jobs/{id}/photos/thumbs, GET /service/tech/jobs/{id}/{photos\|files}, GET /service/techs/locations, GET /service/payroll (D-076); **the tech app:** GET /service/tech/day, POST /service/tech/day/{start\|end\|note}, GET /service/tech/price-book, GET /service/tech/calls/{id}, POST …/status, …/notes, …/checklist, …/photos, …/photos/confirm, GET …/photos |
| `sundial-service-public` | GET /public/estimates/{token}, POST /public/estimates/{token}/{accept\|decline\|checkout}, GET /public/reports/{token}, GET /public/photo-reports/{token} (D-072 am. 17), GET/POST /public/wifi/{token} (D-095) (no auth — the token is the credential) |
| `sundial-sms` | GET+POST /service/jobs/{id}/sms, GET /service/sms/unmatched, POST /sms/inbound + POST /sms/status (Twilio-signed, no JWT) |
| `sundial-notify` | GET /notify/config, POST+DELETE /notify/subscriptions (`app`: office / tech / dealer), POST /notify/test, POST /webhooks/stage-change (Postgres, shared secret — dealer stage alerts), GET+POST /requests, GET+PATCH /requests/{id}, POST /requests/{id}/messages (D-098) (**also** EventBridge `sundial-notify-sweep` every 5 min — D-074) |
| `sundial-aurora-webhook` | GET /webhooks/aurora/agreement-status (doorbell → SQS) |
| `sundial-welcome-call` | POST /webhooks/retell, POST /welcome-call/orphan-match (**also** EventBridge — see below) |
| `sundial-comment-notify` | POST /webhooks/comment-mention (called by Postgres via pg_net) |
| `sundial-acumatica-webhook` | POST /webhooks/acumatica |
| `sundial-lead-intake` | POST /webhooks/leads/tcd/{token}, POST /webhooks/leads/tcd (bare 404) — public, URL-slug gated (D-077); **also** EventBridge `sundial-tcd-daily-report` |

Lambda functions not exposed through API Gateway:

| Lambda | Trigger | Purpose |
|---|---|---|
| `sundial-aurora-inbound` | SQS (`sundial-aurora-inbound`, DLQ after 5) | Processes Aurora agreement-status events: retrievals, `Sundial_Customer__c` write-back, signed PDF to S3, design-manager email, dealer-origination auto-create (D-048/D-049) |
| `sundial-acumatica-push` | SQS (sundial-acumatica-outbound) | Outbound calls to Acumatica with rate-limit handling |
| `sundial-dropbox-sync` | S3 PUT events on `constructive-sundial-files` | Mirrors uploaded files to Harmon's Dropbox |
| `sundial-cache-invalidator` | Salesforce Platform Events (Phase 2+) | Propagates out-of-band Salesforce changes to the cache |

> `sundial-welcome-call` appears in **both** tables on purpose: one Lambda, two entry points, told apart by the shape of the event. An HTTP event carries `requestContext.http.method`/`httpMethod`; the EventBridge relay of `Sundial_Welcome_Call_Request__e` (field `Customer_Id__c`) does not. The platform-event path reads the customer **fresh from Salesforce** — never the cache — because the values are read aloud to the customer on a recorded call. The EventBridge rule and the Salesforce Event Relay are configured by hand, not in code; the expected rule shape is in `docs/integrations/retell-welcome-call.md`.

---

## Lambda Environment Variables

Config that must not live in code (addresses, domains, regions) is set per-Lambda as an environment variable. Secrets stay in Secrets Manager — **never** put credentials here.

| Variable | Lambda(s) | Required | Purpose |
|---|---|---|---|
| `SERVICE_PUBLIC_BASE_URL` | `sundial-service-estimate` | **Yes** (for the customer link) | The portal's public origin, e.g. `https://harmon.sundialcrm.com` (no trailing slash). `/send` builds the customer link as `{base}/estimate/{token}`. If unset, `/send` still records the version and returns `delivery: "recorded"` with `deliveryDetail` naming this variable — nothing is emailed because there is no link to email. **Per-tenant:** each fork's Vercel origin. |
| `EMAIL_FROM` / `EMAIL_REPLY_TO` / `SES_REGION` / `EMAIL_CONFIG_SET` | `sundial-service-estimate` (in addition to the senders below) | `EMAIL_FROM` yes to send | Same values as the other senders — the estimate email goes through `lib/email.js`. The execution role already carries SES access (see the SES notes). |
| `REPORT_ASSIST_MODEL` | `sundial-reports` | No | The report assistant's model (D-092). Default `claude-sonnet-5-5`. The key is NOT a variable: Secrets Manager **`sundial/anthropic`** `{ "api_key": "…" }` (`apiKey` also read), one shared Constructive Ops key for every tenant; the role's `SecretsManagerReadWrite` covers it. |
| `REPORTS_PUBLIC_API_BASE` | `sundial-reports` | No | Where a scheduled report's download link points (D-091). Default `https://5sktfwldh1.execute-api.us-west-1.amazonaws.com/prod`; set it only if the API moves to a custom domain. |
| *(secret, not a variable)* `sundial/twilio` | `sundial-sms` | Yes to text | Secrets Manager JSON `{ "accountSid", "authToken", "fromNumber", "tenantNumbers"?: { "<slug>": "+1…" }, "defaultTenant"?: "<slug>" }`. The account is Constructive Ops'; the number a tenant texts from is `tenantNumbers[slug]`, else the shared `fromNumber`; an inbound text routes to the tenant whose number it hit, else `defaultTenant`. Re-read every 5 minutes — swapping Harmon onto its own approved number is a secret edit, not a deploy. |
| `SMS_WEBHOOK_BASE` | `sundial-sms` | Yes for webhooks | The public base Twilio calls, e.g. `https://5sktfwldh1.execute-api.us-west-1.amazonaws.com/prod`. Twilio's signature covers the EXACT URL, so this must match the Twilio console character for character; it is also the base of the per-message status callback. |
| `SMS_DEFAULT_TENANT` | `sundial-sms` | No | Overrides the secret's `defaultTenant` (a slug, e.g. `harmon`): the tenant inbound texts on the shared line are routed to, and a tenant allowed to send from it. The primary tenant may always send from the shared line, whatever this says (D-078). |
| *(secret, not a variable)* `sundial/push` | every Lambda that notifies (`lib/notify.js`) | Yes to push | Secrets Manager JSON `{ "publicKey", "privateKey", "subject": "mailto:…" }` — the VAPID pair for Web Push (D-074). Absent → the bell and Realtime still work, push is simply off. Generate once with `web-push`'s `generateVAPIDKeys()`; rotating it orphans every existing subscription (people turn push on again). |
| `CHANGE_REQUEST_REVIEWERS` | `sundial-notify` **and** `sundial-auth-proxy` (same value) | Yes to review | Login emails of the Constructive Operations reviewers of change requests (D-098), comma separated. Compared with the verified token's email. Unset = nobody reviews and nobody is told. `sundial-notify` also needs `EMAIL_FROM` / `EMAIL_REPLY_TO` / `EMAIL_CONFIG_SET` to email them. |
| `REMINDER_HOUR` | `sundial-notify` | No | Local hour (0–23, in `SERVICE_TIMEZONE`) of the techs' day-before digest. Default `17`. |
| `DAY_OF_HOUR` | `sundial-notify` | No | Local hour (0–23) from which a Scheduled job whose call is today is moved to In Progress by the sweep (D-074 am. 2). Default `0` (midnight); `6` = from 6 AM. |
| `THUMB_BUDGET_MS` | `sundial-service-board` | No | How long one `POST /service/jobs/{id}/photos/thumbs` round works before answering with `remaining`. Default `20000` (under API Gateway's 29 s). |
| *(secret, not a variable)* `sundial/google-maps` | `sundial-service-estimate`, `sundial-service-board` | No (Street View card says "not set up" until it exists; the tech app's geofence stays "unverified") | Secrets Manager JSON `{ "apiKey": "…" }` — a Google Cloud API key with the **Street View Static API**, (since amendment 7) the **Geocoding API** and (since 2026-09-22) **Places API (New)** enabled, restricted to those three. Optional `"bias": { "lat", "lng", "radiusMeters" }` nudges address suggestions toward the office's territory. Read by `GET /service/jobs/{id}/street-view` and by the tech app's clock-in (one geocode per job, written to `Geocode_Lat/Lon/Status__c`); the execution role needs `secretsmanager:GetSecretValue` on it (the role's existing `sundial/*` grant covers it if that is how the other secrets are granted). |
| `SERVICE_GEOFENCE_METERS` | `sundial-service-board` | No (defaults `250`) | The tech app's geofence radius: a clock-in within this many metres of the job's geocode (or the shop) sets `Geofence_Verified__c`. A tag, never a gate. |
| `SERVICE_SHOP_LATLNG` | `sundial-service-board` | No | `"33.45,-112.07"` — the shop's coordinates. A clock-in at the shop counts as verified (office work, prep, pickups). |
| `SERVICE_TIMEZONE` | `sundial-service-board` | No (defaults `America/Phoenix`) | The timezone appointment windows are written in for customer emails ("Monday, September 14, 9:00 AM – 11:00 AM"). Per-tenant. |
| `SERVICE_BRAND_NAME` | `sundial-service-public`, `sundial-service-board`, `sundial-service-estimate` | No | Fallback company name when Secrets Manager `sundial/brand` has none for the tenant. Superseded 2026-09-24 by the secret below for everything on the documents. **D-078: the primary tenant's name only** — any other tenant uses the `companyName` of its own `sundial/brand` block (documents, appointment emails, the "on my way" text) and prints none if it has none. |
| `ACCESS_MODEL_MODE` | `sundial-reports` (copied from `sundial-sf-query`) | No | Carried for parity with the other read Lambdas; **`sundial-reports` ignores it** — `reports.read` is always enforced (`alwaysEnforcedAccess`). |
| `SUNDIAL_PRIMARY_TENANT` | every Lambda (`lib/tenant-guard.js`) | No (defaults `harmon`) | **D-078.** The slug of the primary tenant — the one the single-credential integrations and every un-keyed fallback belong to. Leave unset on Harmon's Lambdas. |
| `SUNDIAL_ACUMATICA_TENANTS` / `SUNDIAL_AURORA_TENANTS` / `SUNDIAL_WELCOME_CALL_TENANTS` | `sundial-acumatica-push` + `sundial-acumatica-budget-push` / `sundial-aurora-push` / `sundial-welcome-call` | No (unset = the primary tenant only) | **D-078.** Comma-separated slugs of OTHER tenants allowed to use that integration on the primary tenant's account. Set only when a tenant really should share it; a demo tenant never should. |
| *(secret, not a variable)* `sundial/brand` | `sundial-service-estimate`, `sundial-service-public` | No (documents print the fallback name, no logo, no footer links) | **The tenant's brand on every customer document** (`lib/brand.js`, 2026-09-24): JSON keyed by tenant slug, plus an optional `default` block — `{ "default": {…}, "harmon": { "companyName", "logoUrl" (https, PNG or JPG ≤ 2 MB; the hosted pages show it by URL, the PDFs embed it — fetched once per Lambda and kept a day), "tagline", "addressLine", "phone", "email", "licenseLine", "termsUrl", "termsBlurb", "clubUrl", "clubBlurb", "footerNote", "accentColor" } }`. The footer prints **Terms & Conditions** (`termsUrl` + `termsBlurb`, a generic line when blank) and **Solar Service Club** (`clubUrl` + `clubBlurb`) on the estimate, invoice and job report — page and PDF alike. Re-read every five minutes; a missing secret is not an error. |
| `DESIGN_REQUEST_NOTIFY_TO` | `sundial-aurora-push`, `sundial-aurora-inbound` | **Yes** (for the email step) | The design manager who receives the Design Request notification **and** the signed-agreement / cancellation notifications. Accepts a comma- or semicolon-separated list. If unset, the work still succeeds and the result reports `no_recipient_configured`. |
| `DESIGN_REQUEST_NOTIFY_CC` | `sundial-aurora-push`, `sundial-aurora-inbound` | No | The director (or anyone else) CC'd on those notifications. Same list format. When unset, **no Cc header is sent at all**. |
| `AURORA_INBOUND_QUEUE_URL` | `sundial-aurora-webhook` | **Yes** | The SQS queue the Aurora doorbell enqueues to. If unset the doorbell returns **500 on purpose** so Aurora retries rather than the event being acked into a void. |
| `SUNDIAL_TENANT_SLUG` | `sundial-aurora-inbound` | No (defaults `harmon`) | Tenant slug resolved to the `Sundial_Tenant__c` record id for `Client__c` on auto-created dealer customers (D-049). Same identity as `VITE_TENANT_ID` and the S3 prefix. |
| `EMAIL_FROM` | any sender (`sundial-aurora-push`, `sundial-aurora-inbound`, `sundial-comment-notify`, `sundial-reports` — D-091, copied by `wire-reports-schedule.ps1` with `EMAIL_REPLY_TO` / `EMAIL_CONFIG_SET` / `SES_REGION`) | Yes to send | **Set to `Sundial <no-reply@sundialcrm.com>`** (2026-08-19). The verified identity is the **domain** `sundialcrm.com`. Until it is set, `lib/email.js` reports "not configured" and senders skip the email instead of failing — which is exactly how Design Request notifications degraded silently for weeks. |
| `EMAIL_REPLY_TO` | any sender | No, but **effectively required** | **Set to `tim@constructiveoperations.com`.** No mailbox exists behind `no-reply@sundialcrm.com`, so without this a recipient who hits Reply gets a bounce. **Per-tenant:** the From is correctly tenant-neutral, the reply target is not — a second tenant must point this at their own monitored address. |
| `SES_REGION` | any sender | No (defaults `us-west-1`) | **Set explicitly to `us-west-1`**, which is where `sundialcrm.com` is verified. Matches the in-code default; set anyway so the config is self-describing. |
| `EMAIL_CONFIG_SET` | any sender | No | **Set to `sundial-transactional`.** SES configuration set publishing BOUNCE / COMPLAINT / DELIVERY / REJECT to CloudWatch under the `configuration-set` dimension. These emails reach real Harmon employees on a domain that **also carries auth email**, so a bounce/complaint problem here is a reputation risk to the login flow, not just to notifications. |
| *(key in a secret)* `sundial/brand` → `<slug>.portalUrl` / `.publicUrl` | `sundial-user-admin`, `sundial-auth-proxy`, `sundial-comment-notify`, `sundial-service-estimate`, `sundial-service-public` | For any tenant except the primary | **D-078.** A non-primary tenant's portal origin (`portalUrl`: invite, reset, @-mention links) and customer-page origin (`publicUrl`: estimate, report, pay, club links; defaults to `portalUrl`). https only, no trailing slash, the tenant's own block only. The primary tenant keeps the two env vars (`PORTAL_BASE_URL`, `SERVICE_PUBLIC_BASE_URL`) and the secret is not read for it. |
| `PORTAL_BASE_URL` | `sundial-user-admin`, `sundial-comment-notify` | No | Base URL for invite links and @-mention deep links. Set to `https://sundial.harmonelectric.net` (D-053); the in-code default matches in **both** Lambdas, so a lost env var degrades to the working domain. Point at the client's real domain per tenant. |
| `RETELL_FROM_NUMBER` | `sundial-welcome-call` | **Yes** (to place calls) | The Retell-owned E.164 number the Welcome Call dials from. |
| `RETELL_AGENT_ID` | `sundial-welcome-call` | **Yes** (to place calls) | `override_agent_id` for the Welcome Call agent. |
| `ZAPIER_RESULTS_HOOK_URL` | `sundial-welcome-call` | **Yes** (for the billing ledger) | Catch Hook of the billing-ledger Zap. Unset means analyzed calls are logged at ERROR instead of billed; the Salesforce writeback still runs. |
| `RETELL_API_KEY` | `sundial-welcome-call` | Credential | **Prefer the `sundial/retell/api` secret** — the secret wins over this env var so the key can be rotated without a redeploy. Accepted here as a fallback. |
| `RETELL_WEBHOOK_SECRET` | `sundial-welcome-call` | Credential | Same: secret-first, env fallback. If neither is set the webhook **rejects everything with 401** (fails closed). |
| `ZAP_ORPHAN_MATCH_SECRET` | `sundial-welcome-call` | Credential | Shared secret for `POST /welcome-call/orphan-match` (`X-Sundial-Zap-Secret`). Secret-first, env fallback; fails closed when unset. |
| `SF_FETCH_TIMEOUT_MS` | any Lambda that bundles `lib/salesforce.js` — set it on **`sundial-sf-query`** (`15000` since 2026-11-25; was `25000`) | No (defaults `60000`) | 2026-11-09: the budget for ONE Salesforce query page (`sfQuery` / `sfQueryPages`) **and, since 2026-11-25, each describe** (`describeObject`, `lib/sf-describe.js`), via `AbortSignal.timeout` (`lib/upstream.js`); a call that does not answer in time fails with `UPSTREAM_TIMEOUT` (`"Salesforce query timed out after N s"`) instead of the Lambda dying at its 30 s with no log line. 15 s on `sundial-sf-query` fits inside its 26 s request deadline. Leave unset (60 s) on `sundial-cache-sync` and the scripts, whose pages are long on purpose. The token request (15 s, `SF_TOKEN_TIMEOUT_MS`) and the Secrets Manager read (10 s, `SECRET_TIMEOUT_MS` in `lib/secrets.js`) are fixed, not env. |
| `SUPABASE_FETCH_TIMEOUT_MS` | any Lambda that uses `lib/supabase.js` (and `lib/cache-read.js`'s schema read) — set it on **`sundial-sf-query`** (`10000`) | No (defaults `60000`) | 2026-11-25: the budget for ONE Supabase call (`lib/upstream.js` `createTimedFetch`, the client's `global.fetch`). A stalled call fails as an `AbortError` with `"Supabase request timed out after N s"` — an AbortError so postgrest-js does not retry it three more times. Leave unset (60 s) on `sundial-cache-sync`, whose upserts are long on purpose. |
| `ACCESS_MODEL_MODE` | `sundial-sf-query` | No (defaults `off`) | The D-064 access-model rollout switch: `off` \| `shadow` \| `enforce`. **`off` (unset) is the code path as it was before Phase 2** — no computation, no extra query, no log line. `shadow` computes the new access decision on every read and emits one structured JSON line per request (`{"shadow":true,…}`, read by `scripts/access-shadow-summary.mjs`) while **serving the old answer unchanged**. `enforce` is recognized but not implemented until Phase 3: it warns and behaves as `shadow`, so an early flip degrades to "measure" rather than crashing the function or silently meaning `off`. An **unrecognized** value warns and falls back to `off`. Rollback from shadow is an env change with no redeploy. |
| `COMMENT_NOTIFY_SECRET` | `sundial-comment-notify` | Credential | Shared secret for `POST /webhooks/comment-mention` (`X-Sundial-Comment-Secret`). **Prefer the `sundial/comment-notify` secret** — it wins over this env var so it can rotate without a redeploy. The same value must be stored **in the Supabase database as the `comment_notify_secret` row of `private.app_config`** (NOT a database setting — `alter database … set` is not permitted on managed Supabase; see `docs/integrations/comment-mention-alerts.md`). Fails closed when unset. |

Setting them (⚠️ `update-function-configuration` **replaces** the whole Variables map —
read the current map, merge, and send the complete result in one command):

```powershell
# 1. ALWAYS read what's there first.
aws lambda get-function-configuration --function-name sundial-aurora-push `
  --region us-west-1 --query 'Environment.Variables'

# 2. Merge and apply. Prefer a JSON file over the Variables={...} shorthand: EMAIL_FROM
#    contains spaces and angle brackets, and the shorthand treats , and = as delimiters.
#    (env.json = { "Variables": { "EMAIL_FROM": "...", ... } }, no BOM)
aws lambda update-function-configuration --function-name sundial-aurora-push `
  --region us-west-1 --environment file://env.json --query 'Environment.Variables'

# 3. Re-read and diff against what you intended. A dropped var does not announce
#    itself: losing COMMENT_NOTIFY_SECRET fails the webhook closed, and losing
#    SUNDIAL_TENANT_SLUG silently mis-tenants auto-created customers.
aws lambda get-function-configuration --function-name sundial-aurora-push `
  --region us-west-1 --query 'Environment.Variables'
```

The sending Lambda's execution role also needs `ses:SendEmail`. On Harmon's
`sundial-lambda-execution-role` this comes from the managed **`AmazonSESFullAccess`**;
see `docs/integrations/ses-transactional-email.md` for the scoped alternative and why
it was not applied.

---

## Deployment

API Gateway deployment is manual via the AWS Console (Actions → Deploy API → stage `prod`). When Phase 1 begins, this should be moved to an infrastructure-as-code workflow (Terraform, CDK, or SAM) so changes can be reviewed in pull requests and rolled back if needed.

Until then: any route changes in the Console must be deployed via Actions → Deploy API before they take effect at the prod URL.

---

## Admin routes — dealers (D-064)

### `GET /admin/dealers`

Active `Sundial_Dealer__c` records in the caller's tenant, for the Dealer dropdown on
the user form. **Super-admin gated**, like every route on `sundial-user-admin`.

```json
{ "dealers": [ { "id": "a1X7y00001ASRILEA5", "name": "ZZ TEST DEALER A" } ] }
```

Active only: offering an inactive dealer would let an admin create a user who
authenticates and then sees nothing (§2.1).

⚠️ **Deliberately NOT in `sundial-sf-query`'s `OBJECT_ALLOWLIST`.** That allowlist is
the read surface every portal user reaches; dealers are an admin lookup, and adding them
there would expose the tenant's dealer roster to every authenticated caller for the sake
of one dropdown.

⚠️ **The same list is also returned by `GET /admin/users`** as a `dealers` key, from the
same server function. That exists because a new API Gateway route is a manual step
(`scripts/wire-admin-dealers-route.ps1`) and dealer onboarding could not wait for it.
The two cannot diverge — one function, two callers.

### `POST /admin/users` / `PATCH /admin/users/{id}` — `dealerId`

**Required** when `accessLevel` is `Sales Rep` or `Sales Dealer`; **refused** for
tenant-wide levels.

| Code | Status | When |
|---|---|---|
| `DEALER_REQUIRED_FOR_SALES_ROLE` | 400 | a sales role would end up with no dealer |
| `DEALER_NOT_FOUND` | 400 | unknown id, another tenant's dealer, an INACTIVE dealer, or a value that is not a Salesforce id — all indistinguishable on purpose |
| `DEALER_NOT_APPLICABLE` | 400 | `dealerId` sent for a tenant-wide level |
| `PORTAL_EXPERIENCE_NOT_APPLICABLE` | 400 | `portalExperience` sent for a level that is not Sales Rep / Sales Dealer (2026-10-28) |

On PATCH the rule is evaluated against the state the request **results in**, not against
the body: a PATCH setting only `accessLevel: "Sales Rep"` is refused if the record has
no dealer, and allowed if it already has one. Moving OUT of a sales role leaves
`Dealer__c` untouched.

`GET /admin/users` returns `dealerId` and `dealerName` per user.

---

## Access enforcement — response codes (D-064)

Under `ACCESS_MODEL_MODE=enforce`, every read and write endpoint answers to
`lib/access.js`. The status codes are not interchangeable:

| Situation | Code | Why |
|---|---|---|
| A module closed to this scope, on a **list/search/create** | **403** `MODULE_FORBIDDEN` | Names a module, not a record. Leaks nothing about what exists |
| A record outside the row filter, on a **single read** | **404** `RECORD_NOT_FOUND` | A record you may not see must be indistinguishable from one that does not exist. A 403 on a record id **confirms the record exists** and turns any detail endpoint into an enumeration oracle |
| A field the role may not write, on a PATCH/POST | **403** `FIELD_FORBIDDEN` | Names the field, and **rejects the whole request** — writing the rest would leave the caller believing it all landed |
| An action the role may not perform | **403** `ACTION_FORBIDDEN` | A capability, not a record |
| A picklist for a field the role may not read | **404** `FIELD_NOT_FOUND` | Same oracle reasoning as a record |
| A single-credential integration the caller's **tenant** is not enabled for (D-078) | **403** `INTEGRATION_NOT_ENABLED` | About the tenant, not the record or the role: Acumatica, Aurora. Answered before any read, so it is the same for every id |

**Dealer stamping on create (`POST /sf/{object}`, tenant scope).** A body with `Sales_Rep__c` gets `Dealer__c` from the rep (A1; `400 INVALID_SALES_REP` for an unknown rep; `DEALER_DERIVED_OVERRIDE` logged when it replaces a body value). **`POST /sf/solar` with `Sundial_Customer__c` and no (or a blank) `Sales_Rep__c`** gets the Customer's `Dealer__c` (D-085 am. 1, tenant-scoped read, logged `DEALER_FROM_CUSTOMER`); a Customer with no dealer leaves the body as sent.

⚠️ One deliberate exception: on the **record-addressed file routes**, a `none`-scope
caller gets **403**, not 404. They are refused by the action gate before any record is
considered, and get the same answer for every id — so there is no oracle, and 403 is the
honest answer. A **sales** role still 404s there, because their refusal DOES depend on
which record was asked for.

---

## Dealer shell — `GET /dealer/customers[/{id}]` (dealer module step 3, 2026-10-23) — `sundial-dealer`

The backend of the portal's `/dealer` shell: what a **Sales Dealer** or **Sales Rep** works
from. One record per customer — the `Sundial_Customer__c` they can see under their existing
row filter, plus the `Sundial_Solar__c` whose `Sundial_Customer__c` points at it. The Solar
is visible **through** the Customer, whatever the Solar's own `Dealer__c` / `Sales_Rep__c`
say (D-086's rule, applied here to record reads).

**Access, every request:** the verified JWT → `dealer.read` (tenant, dealer, own; a
technician, a dealer-less rep or an inactive dealer's rep is **403 `ACTION_FORBIDDEN`**
before anything is read). The gate is **always on** — not behind `ACCESS_MODEL_MODE`.
Then `rowFilter("customer")`, ANDed first; field visibility from the manifests, exactly as
`GET /sf/{object}` and `?full=true` (the same code: `lib/cache-read.js`, `lib/full-read.js`).

### `GET /dealer/customers`

| Param | Meaning |
|---|---|
| `q` | Search — the Sales list's word search over the customer's name / company / email / phone / address columns (`SEARCH_FIELDS.customer`, every word must match some column; a phone matches on digits) |
| `stage` | A journey step **key** (`appointment-set`, `permitting`, … — `lib/dealer-journey.js` `JOURNEY`). Matches the deals whose LEADING stage is that step's value or an off-path value anchored to it: the customer's stage when it has no solar, the solar's when it does. **Or a floor key** (2026-10-23, dealer step 4; `FLOOR_FILTERS`: `hold`, `not-interested`, `dnq`, `wants-for-free`, `closed-lost`, `cancelled`, `cancelled-awaiting-sales-to-resell`): the deals whose leading stage is exactly that value. These are the off-path values drawn at the deal's floor, which no step's filter reaches. Both kinds go through `listFilterValues`. Unknown values and blanks match nothing. Any other key → **400 `INVALID_STAGE`** |
| `limit` | Page size, default **50**, max **200** |
| `offset` | Start row, default 0 |
| `sort` | `column:asc|desc` from the customer sort allowlist (`lib/caller-filters.js`), NULLS LAST then `sf_id`; default `created_date` desc. Off the list → **400 `INVALID_SORT`** |

Service-only customers (`Customer_Type__c` = Service and nothing else) are excluded, as on
the Sales page. Read from `sundial_dealer_customer_view` (`sql/sundial_dealer_customer_view.sql`
— the customer cache with its leading solar beside it), served as the cache stands; the
D-079 sync keeps it current and this list does not re-fetch stale rows.

```json
{
  "source": "cache", "count": 50, "total": 3511, "limit": 50, "offset": 0, "hasMore": true,
  "records": [
    {
      "sf_id": "a1P…", "name": "…", "first_name": "…", "stage": "Sold", "status": "Opportunity", "sales_rep_name": "…", "…": "the role's list columns (manifest listColumns), nulls and long text dropped",
      "updatedAt": "2026-10-24T17:05:00.000Z",
      "solar": { "sf_id": "a1S…", "stage": "Permitting", "project_name": "…" },
      "journey": { "stage": "permitting", "source": "solar", "index": 15, "offPath": null }
    }
  ]
}
```

`sales_rep_name` (Customer formula `Sales_Rep_Name__c`) is a list column for both sales
roles since 2026-10-26: a dealer owner sees every rep's customers and needs the name to tell
them apart; a rep's rows are only ever their own.

**`updatedAt`** (2026-10-26) is row metadata, not a customer field: the customer's Salesforce
`LastModifiedDate` (ISO timestamp), from the cache column `lastmodifieddate`
(`sql/2026-10-26_customer_last_modified.sql`). On every row for every role whatever the
manifest says; the raw `lastmodifieddate` column is never in the row. It is the
**customer's** modification time, not its solar's. `null` until that SQL, a re-run of the
view SQL and one full customer resync are done (a row the incremental sync has not touched
since stays `null` until the resync). It is not `last_synced_at`, which is when Sundial last
copied the row and moves for every row on a resync.

`solar` is `null` without a project; its `stage` / `project_name` pass through the **solar**
manifest. **For dealer / own scope `solar.stage` is the folded value** (2026-10-30,
`lib/dealer-journey.js` `FOLDED`): a solar at `Permitting Received` reads `Permit Submitted`,
and the raw value appears nowhere in the response. Tenant scope gets the raw stage. The
`permit-submitted` filter matches both values; `permitting-received` is not a key (400). `journey` is `lib/dealer-journey.js` `journeyFor` over what the role can see:
`stage` is the JOURNEY key the deal is on (null when it is on no step), `index` where it is
drawn, `offPath` `{ value, anchor, tone: info|warn|stop }` for an off-path value (`anchor`
null = drawn at the deal's floor: Audit with a solar, New without). Errors: **403**
`ACTION_FORBIDDEN` / `MODULE_FORBIDDEN`, **400** as above, **503 `DEALER_VIEW_MISSING`**
(the view SQL has not been run), **500**.

### `GET /dealer/customers/{id}`

**404 `RECORD_NOT_FOUND`** unless the customer passes the row filter (one SOQL: the shared
full read with the filter ANDed in — missing, another tenant's and another rep's / dealer's
are indistinguishable). A malformed id is 404 without a query.

```json
{
  "customer": { "Id": "a1P…", "Client__c": "…", "Stage__c": "Sold", "…": "every field the customer manifest lets this role read" },
  "solar": { "Id": "a1S…", "Stage__c": "Permitting", "…": "every field the solar manifest lets this role read" },
  "solarCount": 2,
  "access": {
    "customer": { "visible": ["…"], "editable": ["…"] },
    "solar": { "visible": ["…"] },
    "manifestVersion": "customer:…/roofing:…/solar:…"
  },
  "picklists": {
    "customer": { "Stage__c": { "type": "picklist", "controllingField": "Status__c", "values": [], "dependencies": {} }, "Status__c": { } },
    "solar": { "Stage__c": { } }
  },
  "journey": { "stage": "permitting", "source": "solar", "index": 15, "offPath": null }
}
```

- `solar` — found by `Sundial_Customer__c = :id AND Client__c = :tenant` (never by its own
  dealer / rep); several → the **most recently created** (the first non-empty of
  `Sunbase_Created_Date__c`, `Contract_Date__c`, `CreatedDate`, newest first — the view's
  rule) and `solarCount` says how many. Read with the solar manifest and bound to this
  customer id. `null` (and `access.solar` `null`) without one. Read-only here.
- `access.*.visible` / `editable` — `null` means tenant scope, no restriction (§4.3).
- `picklists` — from the describe, limited to the fields the role may read; a dependent
  picklist carries its `controllingField` + `dependencies` map (`lib/sf-describe.js`).
- **Folded stages, dealer / own scope only** (2026-10-30, `lib/dealer-journey.js` `FOLDED`):
  `solar.Stage__c` is rewritten to the step it is shown as (`Permitting Received` →
  `Permit Submitted`), and the folded value is removed from `picklists.solar.Stage__c`
  (`values` and every `dependencies` list). The `journey` is the target step, with `offPath`
  `null`. Tenant scope gets the raw `Stage__c` and the full picklist. This rewrite is in this
  Lambda only: `GET /sf/solar` and `?full=true` still return the raw value
  (access-model §13.6).

Wire script: `scripts/wire-dealer-routes.ps1` (resources `/dealer/customers` +
`/dealer/customers/{id}`, GET + OPTIONS, invoke permission `apigw-dealer` on `…/*/*/dealer/*`).

---

## Reports — the engine, CSV, saved reports, scheduled delivery (D-087 / D-088 R1a 2026-11-03 / D-089 R1b 2026-11-04 / D-091 R3 2026-11-10) — `sundial-reports`

Every report reads the **Supabase cache** (D-087) through `public.sundial_report_run`
(`sql/sundial_report_run.sql`); Salesforce is never queried. Design: `docs/reporting-module.md` §6.

**Access, every request:** the verified JWT → the tenant (never request input; no tenant =
`403 NO_TENANT`) → action **`reports.read`** = tenant scope (Executive / Admin / Manager).
**Always on**, not behind `ACCESS_MODEL_MODE`. A Sales Rep, Sales Dealer, Technician or a
`none`-scope user gets **`403 { error: "forbidden", code: "MODULE_FORBIDDEN" }`** on EVERY
route below, before anything is read. **Column gates:** a catalog column with a `gate` (the
`lib/cost-gate.js` cost / markup columns, `service.costing.read`) is removed for a caller
without that action, from the catalog they are shown and from any definition they run.

### `POST /reports/run`
Body: a report definition (`docs/reporting-module.md` §6.3), e.g.
```json
{ "type": "solar", "groupBy": ["rep.name"],
  "aggregates": [{ "fn": "count" }, { "fn": "sum", "field": "solar.contract_amount" }],
  "filters": [{ "field": "solar.contract_date", "op": "between", "value": "ytd" }],
  "sort": [{ "field": "sum_solar_contract_amount", "dir": "desc" }] }
```
→ `200`
```json
{ "type": "solar",
  "columns": [{ "field": "rep.name", "label": "User Name", "type": "text", "format": null, "object": "rep" },
              { "field": "count", "label": "Count", "type": "number", "format": null, "aggregate": "count" },
              { "field": "sum_solar_contract_amount", "label": "Sum of Contract Amount", "type": "number", "format": "currency", "aggregate": "sum" }],
  "rows": [["Ann Rep", 12, 410000], …],
  "aggregates": [{ "field": "count", "label": "Count", "type": "number", "format": null, "aggregate": "count", "value": 57 }, …],
  "truncated": false, "limit": 5000, "stripped": [], "asOf": "2026-11-03T17:05:00Z" }
```
- `format` on every column (and aggregate) is `"currency"` | `"percent"` | `null`, from the field's Salesforce type (catalog). A sum / avg / min / max keeps its field's format; a count is `null`. A percent is the number shown (12.5 = 12.5 %), not a fraction. The same on `GET /reports/{id}/run`.
- `rows` are arrays in `columns` order (≤ 5,000; `truncated: true` when more matched).
- `aggregates` are **grand totals over every matching row**, not just the rows returned.
- `stripped` names the gated fields removed for this caller.
- `asOf` = the oldest of the joined objects' newest successful sync (`cache_sync_runs`), or null.
- **`records`** (D-089 am. 1) — **ungrouped runs only**, absent on a grouped one. Parallel to `rows`: one object per row, `{ "<alias>": { "sfId", "name" } | null }` for every record alias of the type (the base, every lookup and latest join; a rollup has no record). `null` = the left join found nothing. `name` is the object's name field (catalog `nameField`; solar's is `project_name`). Map an alias to its page with `GET /reports/types` (`recordPath`, or `linkVia` → use that alias's `sfId` and page). Not a column: never in `columns`, not filterable, not counted against the 50. The same on `GET /reports/{id}/run`. E.g. `"records": [{ "solar": { "sfId": "a1S…", "name": "Sunny Acres" }, "customer": { "sfId": "a1P…", "name": "Ada Lee" }, "rep": null, "dealer": null }]`.

**Summary reports (D-093, 2026-11-11)** — `"showDetails": true` with a `groupBy` lists each record under its group. The columns are the caller's own (the group field may or may not be one); the rows come ordered by the group value (ascending, blanks last), then `sort` (shown columns only), then the record id; `records` are returned as for any ungrouped run. The response adds:
```json
{ "group": { "field": "rep.name", "label": "User Name", "type": "text", "format": null, "object": "rep" },
  "groups": [{ "key": "Ann Rep", "label": "Ann Rep", "count": 12, "aggregates": { "count": 12, "sum_solar_contract_amount": 410000 }, "first": 0, "shown": 12 },
             { "key": null, "label": "(blank)", "count": 40, "aggregates": { … }, "first": 12, "shown": 3 }],
  "groupCount": 57, "totalRows": 4595 }
```
- `groups` = the groups that have a row ON THIS PAGE, in page order. `first` / `shown` = which rows of `rows` are the group's (one unbroken run); `count` / `aggregates` (by aggregate name) cover ALL the group's matching rows, even when the page cut it. `key` is the raw value (a period's first day for a `dateTrunc` group; null = blank); `label` is what to show ("November 2026", "Q4 2026", "Week of Nov 2, 2026", "(blank)").
- `groupCount` = all the groups; `totalRows` = all the matching rows. The grand totals are still `aggregates`.

Errors:
- `400 { error: "invalid_report", code, field, message }`. `field` names the offending part, e.g. `filters[0].value`. The codes are `BAD_DEFINITION`, `UNKNOWN_TYPE`, `UNKNOWN_FIELD`, `FIELD_NOT_REPORTABLE`, `LONG_TEXT_NOT_SELECTABLE`, `BAD_FILTER`, `BAD_OPERATOR`, `BAD_VALUE`, `TOO_MANY_*`, `DUPLICATE_COLUMN`, `COLUMN_NOT_GROUPED`, `BAD_AGGREGATE`, `BAD_SORT`, `BAD_LIMIT`, `NO_COLUMNS`, `DETAILS_NEED_GROUP` (D-093: `showDetails` without a `groupBy`), plus `BODY_REQUIRED` / `BODY_TOO_LARGE` (100 KB) / `INVALID_JSON`. With `showDetails`, a sort on an aggregate or on the group field is `BAD_SORT`.
- `500 REPORT_CATALOG_MISMATCH`: the database's catalog is older than the Lambda's. Re-run the catalog SQL.
- `500 REPORT_ENGINE_OUTDATED` (D-093): a summary run reached a `sundial_report_run` older than D-093 (no `groups`). Run `sql/sundial_report_run.sql`.

### `GET /reports/types`
→ `{ types: [{ key, label, base: { alias, object, label, recordPath, linkVia }, joins: [{ alias, object, label, kind, recordPath, linkVia }], defaultColumns }] }`.
`recordPath` (D-089 am. 1) is the portal page of that alias's record, `{id}` = its `sfId`: customer `/customers/{id}`, solar `/projects/solar/{id}`, roofing `/projects/roofing/{id}`, job `/service/jobs/{id}`, estimate `/service/estimates/{id}`. `linkVia` names the alias (of the same type) whose page the row opens instead — `job` for an invoice, a payment or a service call, `estimate` for a line. Both null = no page (user, dealer, price book item, a rollup). The map lives only in `lib/report-types.js`.
No table names. **Ten types (R1b):** `customers`, `customers_solar`, `solar`, `roofing`, `service_jobs`, `service_calls`, `estimates`, `estimate_lines`, `invoices_payments`, `payments`, then `memberships`, `marketing_spend` (D-094) and `service_pos` (D-099: purchase orders with their job, customer and newest invoice; `estimate_lines` gained the `covered_by` PO) (joins in `docs/reporting-module.md` §6.2). `kind` is `lookup` | `latest` (the newest child) | `rollup` (one row of measures, e.g. `payments.amount_paid`).

### `GET /reports/catalog?type=solar`
→ `{ type, label, aliases: [{ alias, object, label, fields: [{ field, label, section, type, format, picklistValues?, description, longText, nameField?, valuesLookup?, operators, selectable, csvSelectable }] }] }`.
`nameField: true` (D-089 am. 1) marks the object's name field (one per alias of a table). `valuesLookup: true` marks a field `GET /reports/values` will list: a reportable, ungated, short `text` / `picklist` / `multipicklist` column of a table — never an id (`*_sf_id`), long text or a rollup measure.
This is the fields of that report type, **projected for the caller**: non-reportable and gated columns are absent. `selectable: false` = long text (a filter on screen; `csvSelectable: true` — a column in a CSV). A rollup alias lists its measures (a count's `format` is null; a sum / max takes its column's). `format` is `"currency"` | `"percent"` | `null` — it lives in `lib/report-catalog/*.json` only, not in the SQL catalog. A missing or unknown `type` is `400 UNKNOWN_TYPE`.

### `GET /reports/values?type=&field=<alias.column>&q=` (D-089 am. 1)
A text field's distinct values, for a filter's picker. → `200 { type, field, values: [{ value, count }], totalDistinct, partial }`.
- `values`: the tenant's distinct non-blank values of that column, most frequent first, then by value; **at most 200**. `q` (optional, ≤ 100 characters) narrows them: case-insensitive *contains*, `%` and `_` taken literally.
- `totalDistinct`: how many distinct values matched in all; `partial: true` when that is more than the ones returned (type more of `q`).
- `field` resolves through the type's aliases, as a run does: `rep.name` on `customers` lists sales reps' names.
- Errors: `400 UNKNOWN_TYPE`; `400 UNKNOWN_FIELD` (not a field of the type, not reportable, or a gated field the caller does not hold); `400 VALUES_NOT_AVAILABLE` (not `valuesLookup`: a number, date, id, long text or rollup measure); `400 BAD_VALUE` (`q` too long); `500 REPORT_CATALOG_MISMATCH` (`sundial_report_values` refused what the Lambda accepted — re-run the catalog SQL and `sql/sundial_report_values.sql`).
- Backed by `public.sundial_report_values` (`sql/sundial_report_values.sql`), service role only.

### `POST /reports/csv` (R1b) — asynchronous
Body: a report definition, as for `/reports/run`, except that `limit` may be up to **50,000** (the default) and long-text fields may be columns.
→ **`202 { exportId, status: "queued", stripped }`**. The export runs in the background: the Lambda invokes itself with `{ task: "csv", exportId }`. The 400s are those of `/reports/run`; a bad definition is never queued. `502 WORKER_INVOKE_FAILED` = the background run could not start (the export row is marked failed).

### `GET /reports/csv/{exportId}` (R1b)
→ `200 { exportId, type, status, url, rowCount, truncated, stripped, asOf, expiresAt, createdAt, code? }`.
- `status` is `queued` | `running` | `done` | `failed`. Poll every few seconds.
- **When `done`:** `url` is a **presigned S3 GET good for 15 minutes from this read** (`expiresAt`). The object is in `sfsolproj` at `REPORTS/<client_sf_id>/<yyyy-mm-dd>/<exportId>.csv`; it downloads as `<type>-<date>.csv` and S3 deletes it after 7 days. Read the status again for a fresh link.
- **When `failed`:** `code` is `CSV_TOO_SLOW` (over the worker's ~280 s), `REPORT_CATALOG_MISMATCH`, `WORKER_INVOKE_FAILED`, `CSV_EXPORT_LOST` (queued / running for over 10 minutes) or `CSV_FAILED`.
- `truncated: true` = more rows matched than the export's `limit`.

**Only the export's owner, in its tenant, sees it.** Anyone else, or an unknown / malformed id, gets **`404 { error: "not_found", code: "RECORD_NOT_FOUND" }`**.
File format: UTF-8 with a BOM, CRLF, RFC 4180. Headers are "`<object>: <field>`". A text value starting with `= + - @` TAB or CR gets a leading `'`. Datetimes are in Arizona time; booleans are Yes / No. **Link columns (D-089 am. 1):** an ungrouped export ends each row with one `<alias label> link` column per record alias that has a page (e.g. `Customer link`, and `Payment link` → the payment's job), holding the full URL on the tenant's own portal (`lib/tenant-settings.js` `portalUrlFor`, resolved when the export is queued). Grouped exports, and a tenant with no portal address, have none. **A summary export (D-093, `showDetails`):** the group value first, then the columns, then one column per aggregate (blank on a detail row), then the link columns; a `Subtotal: <group label> (n records)` line after each group's last row (its aggregates over ALL its rows — a group cut by the 50,000 cap keeps its full count) and a `Grand total (n records)` line last. An export that reaches a pre-D-093 function fails `REPORT_ENGINE_OUTDATED`.

### Saved reports (R1b) — `GET /reports`, `POST /reports`, `GET` / `PATCH` / `DELETE /reports/{id}`, `GET /reports/{id}/run`, `GET /reports/{id}/csv`
A saved report: `{ id, name, description, type, definition, sharing: "private" | "tenant", mine, canEdit, ownerProfileId, createdAt, updatedAt }`. **`GET /reports` adds `ownerName`** to each: `profiles.full_name` of the owner, read in ONE lookup for the whole list; `"former user"` when the profile is gone (or has no name); `null` if that lookup failed (the list still answers). **`GET /reports/{id}` and `GET /reports/{id}/schedule` carry `ownerName` by the same rule** (one profile lookup; `"former user"`; `null` on a failed lookup, never a failed read) — 2026-11-10.

**Visible** = same tenant AND (yours OR `sharing: "tenant"`). Anything else is **404 `RECORD_NOT_FOUND`**, including someone else's private report and another tenant's report.

| Route | Needs | Answers |
|---|---|---|
| `GET /reports` | reports.read | `{ reports: [...] }`, mine + shared with my tenant, newest first (≤ 500) |
| `POST /reports` `{ name, description?, definition, sharing? }` | reports.write (+ reports.share for `sharing: "tenant"`) | `201` the report + `stripped` |
| `GET /reports/{id}` | visible | the report + `ownerName` |
| `PATCH /reports/{id}` (any of name / description / definition / sharing) | yours (reports.write; + reports.share to set `tenant`) | `200` the report + `stripped` |
| `DELETE /reports/{id}` | as PATCH | `204` |
| `GET /reports/{id}/run` | visible | the `/reports/run` response + `report: { id, name }`, run with **the caller's** gates |
| `GET /reports/{id}/csv` | visible | `202 { exportId }`, as `POST /reports/csv` (the export is the caller's) |

Errors:
- `400 invalid_report` with `code` `BAD_NAME` (1–120 characters), `BAD_DESCRIPTION` (≤ 2,000), `BAD_SHARING`, `BAD_DEFINITION` (an unknown body key, e.g. `owner_profile_id`; the owner always comes from the JWT), or a definition error, whose `field` is prefixed `definition.`.
- `403 SHARE_FORBIDDEN`: sharing needs `reports.share` (every office level has it). The owner may always set `sharing: "private"`.
- `403 REPORT_READ_ONLY`: editing / deleting a report someone else owns. Only the owner changes a report until `reports.admin` (R2).
- `403 ACTION_FORBIDDEN`: a create without `reports.write`.

The stored definition is the saver's **visible** one: columns their gates strip are removed before saving.

### Scheduled delivery (R3, D-091, 2026-11-10) — `GET /reports/recipients`, `GET` / `PUT` / `DELETE /reports/{id}/schedule`, `POST /reports/{id}/send-now`, `GET /public/reports/download/{token}`
A saved report emailed on a schedule. **The owner is the sender:** every delivery runs the report with the OWNER's identity and gates as they are at send time (a Manager on an Admin's cost report receives the costs). Design: `docs/reporting-module.md` §7.1.

| Route | Who | Answer |
|---|---|---|
| `GET /reports/recipients` | reports.read | `{ users: [{ userId, name, email, accessLevel }], canAddExternal, maxRecipients: 25 }` — the tenant's **active Executive / Admin / Manager** users with an email (the picker), by name |
| `GET /reports/{id}/schedule` | visible | `{ reportId, ownerName, schedule }` — `schedule` is `null` when none; `ownerName` as on `GET /reports`. `recipients` only for the owner: `[{ userId, name, email, eligible } \| { email, external: true }]` |
| `PUT /reports/{id}/schedule` | owner (reports.write) | `200 { reportId, schedule }`; sets `next_run_at` and a clean failure count |
| `DELETE /reports/{id}/schedule` | owner | `204`; the last run stays on record |
| `POST /reports/{id}/send-now` (body empty, or `{ "toMe": true }`) | owner | **`202 { exportId, status: "queued", recipients, skipped }`**. Without `toMe`: to the saved recipients, recorded in the schedule's last run (`next_run_at` untouched; `400 NO_SCHEDULE` when there is none, `400 NO_RECIPIENTS` when nobody can receive it now). With `toMe`: to the caller only, recorded nowhere (`400 NO_EMAIL` when the caller's user has no email). Progress: `GET /reports/csv/{exportId}` |
| `GET /public/reports/download/{token}` | **no login** — the token | `302` to a 15-minute S3 link; `404` unknown, `410` expired (7 days), `429` after 20 follows of that link. HTML pages, `Cache-Control: no-store`, `Referrer-Policy: no-referrer` |

**`PUT` body** (`lib/report-schedule.js` `validateSchedule`; unknown keys refused):
```json
{ "cadence": "daily" | "weekly" | "monthly", "time": "07:00",
  "days": ["mon", "thu"],          // weekly only, ≥ 1 of mon…sun
  "dayOfMonth": 31,                // monthly only, 1–31 (past a shorter month's end: its last day)
  "recipients": [{ "userId": "a0U…" }, { "email": "partner@example.com" }],   // 1–25
  "format": "csv", "enabled": true }  // both optional (defaults shown)
```
`time` is **Arizona** wall time on the quarter hour. **The `schedule` view:** `{ cadence, time, days?, dayOfMonth?, format, enabled, summary: "Weekly on Mon, Thu at 7:00 AM (Arizona time)", recipientCount, recipients? (owner), nextRunAt (null when disabled), lastRunAt, lastRunStatus: running | ok | partial | failed | disabled | null, lastRunError, consecutiveFailures }`. **`GET /reports`** carries the same view on every report (`schedule`, never `recipients`).

Errors:
- `400 invalid_schedule` with `code` `BAD_SCHEDULE` (unknown key), `BAD_CADENCE`, `BAD_TIME`, `BAD_DAYS`, `BAD_DAY_OF_MONTH`, `BAD_FORMAT`, `TOO_MANY_RECIPIENTS`, `BAD_RECIPIENT` (malformed, or a `userId` that is not an active Executive / Admin / Manager of this tenant), and `field` naming it (`recipients[2]`).
- **`403 EXTERNAL_RECIPIENT_FORBIDDEN`** — an outside address (anyone who is not an active Executive / Admin / Manager here: a sales rep, a tech, anyone outside) on a schedule by someone without **`reports.schedule.external`** (Admin / Executive). An email that IS an eligible user's is stored as that user, not refused.
- `403 REPORT_READ_ONLY` — someone else's report (shared with you); `404 RECORD_NOT_FOUND` — one you cannot see.

**`GET /reports/csv/{exportId}`** on a delivery's export adds `delivery: { status: pending | sent | partial | failed, sent, failed, skipped, attached, code }` — counts only, never an address.

**The tick** (not a route): EventBridge `sundial-reports-tick`, `cron(0/15 * * * ? *)`, input `{ "task": "tick" }` → `{ lost, due, claimed, queued, failed }`. At most 5 claims a tick; a schedule is claimed by a conditional update of `next_run_at`, so two ticks never run the same slot. Each delivery: under 8 MB the CSV is attached, 8 MB or more a 7-day link per recipient; a grouped report's first 100 rows are drawn in the body (a summary report's first 100 detail rows under their groups, with subtotals and the grand total — D-093); subject `<report name> — <Mon D, YYYY>`. Three failures in a row disable the schedule and email the owner once.

### The report assistant (R4, D-092, 2026-11-10) — `POST /reports/assist`

Plain English → a report **definition** (never rows, never SQL), one question, or a paragraph explaining a definition. Everything the model proposes goes through `lib/report-def.js` `normalizeDefinition` **with the caller's gates**, exactly like a hand-built definition; what comes back is `stripDefinition(def, stripped)` — the object the editor holds (relative tokens such as `this_quarter` kept). Design: `docs/reporting-module.md` §7.2; business words: `docs/reporting-glossary.md`.

**Access:** `reports.read` (above), then **`reports.ai`** = every tenant level (Executive / Admin / Manager); anyone else `403 MODULE_FORBIDDEN` before anything is counted.

**Body** (≤ 100 KB):
```json
{ "mode": "build" | "refine" | "explain",
  "type": "solar",
  "messages": [{ "role": "user", "content": "solar projects sold this quarter by rep" }],
  "currentDefinition": { "type": "solar", … } }
```
- `type` is optional. In build mode without it, the server picks the report type first (one small extra model call, or a question).
- `messages`: 1–20, alternating, starting and ending with the user, ≤ 2,000 characters each. Optional for explain.
- `currentDefinition`: refine / explain only. It is validated first; a 400 names `currentDefinition.<field>`.

→ `200`
```json
{ "outcome": "definition",
  "reply": "Solar projects with a contract signed this quarter, totalled by sales rep, largest first.",
  "definition": { "type": "solar", "filters": [{ "field": "solar.contract_date", "op": "between", "value": "this_quarter" }],
                  "groupBy": ["rep.name"], "aggregates": [{ "fn": "count" }, { "fn": "sum", "field": "solar.contract_amount" }],
                  "sort": [{ "field": "sum_solar_contract_amount", "dir": "desc" }] },
  "type": "solar",
  "usage": { "inputTokens": 1200, "outputTokens": 640, "cacheReadTokens": 48000, "cacheWriteTokens": 0, "ms": 5400,
             "calls": [{ "kind": "build", "ms": 5400, "inputTokens": 1200, "outputTokens": 640, "cacheReadTokens": 48000, "cacheWriteTokens": 0 }] },
  "budget": { "tenantUsed": 12, "tenantLimit": 500, "userUsed": 3, "userLimit": 40 } }
```
- `outcome`: `definition` | `question` | `explained` | `invalid` | `refused`.
- `definition` only when `outcome` is `definition`. Explain puts its paragraph in `reply`.
- `question` (outcomes question / invalid / refused): ONE question for the user. **`invalid`** = the validator refused the model's proposal twice (it is told why once); the question names the problem. **`refused`** = the model declined.
- `stripped` appears only if a gated field had to be removed (not expected: the caller's schema has none).
- `calls[].kind`: `route` (picking the type), `build`, `refine`, `retry`, `explain`.

Errors:
- `400 { error: "invalid_assist", code, field, message }` — `BAD_ASSIST_REQUEST`, `UNKNOWN_TYPE`, `TYPE_MISMATCH`, or any `/reports/run` code for `currentDefinition.*`. **Never counts a turn.**
- **`429 { error: "budget_exhausted", code: "ASSIST_BUDGET_EXHAUSTED", scope: "tenant" | "user", limit, resetsAt, message }`** — the tenant's month (default 500 turns) or the user's Arizona day (default 40) is used up. The report editor does not use this route and keeps working.
- `502 ASSIST_UPSTREAM` — the Anthropic API failed or timed out; **the turn is given back**.
- `503 ASSIST_NOT_CONFIGURED` — Secrets Manager `sundial/anthropic` has no key; no turn counted.

**A turn** is one request that reaches the model, however many calls it makes inside (the type pick, a retry). It is claimed BEFORE the model by `sundial_report_assist_claim` (`sql/2026-11-10_report_assist.sql`) and released on an upstream failure; a refusal or a question counts. The limits are `private.app_config` `report_assist_tenant_month_limit` / `report_assist_user_day_limit`, read inside the claim function (changing one needs no deploy).

**Every turn is logged** in `public.sundial_report_assist_log` (service role only; the 15-minute tick deletes rows older than 90 days): the user's last message, the reply / question, the validated definition, the outcome, attempts, validation codes, model, tokens, ms. Never a data row. CloudWatch gets counts and timings only.

**The model:** `REPORT_ASSIST_MODEL` (default `claude-sonnet-5-5`), adaptive thinking at effort `low`, the server-side refusal fallback on. Two tools: `propose_report` (schema generated per type and per caller from the definition rules) and `ask_question`, with `tool_choice: auto` and `strict: true` (non-strict if the API refuses the schema). The rules, the glossary and the type's catalog are a prompt-cached prefix (1 hour).


---

## Dashboards (R2, D-094, 2026-12-16) — `sundial-reports`

The office dashboards. Every figure is a report-engine run over the Supabase cache with the
CALLER's gates (`lib/dashboard-metrics.js`); Salesforce is never queried for data. Design:
`docs/reporting-module.md` §7.3. Same identity and tenant as the report routes; NOT behind
`reports.read` — each route checks its own action, and a refused caller is
`403 { error: "forbidden", code: "MODULE_FORBIDDEN" }` before anything is read.

### `GET /dashboards/me?period=mtd|last_month|qtd|ytd|custom&from=YYYY-MM-DD&to=YYYY-MM-DD`
Action **`dashboards.read`** (tenant scope: Executive / Admin / Manager). `period` defaults to
`mtd`; `from` / `to` only with `custom` (from ≤ to, ≤ 1,096 days) — anything else is
`400 { error: "invalid_request", code: "BAD_PERIOD", field, message }`.

Order: the user's own assignment; for an **Executive**, the Executive level's (D-094 am. 1); the
department; the access level. → `200 { dashboard: null, reason: "NO_DASHBOARD_ASSIGNED", period }` when none resolves, else:
```json
{
  "dashboard": { "id": "…", "name": "Executive overview", "description": "…", "resolvedBy": "user" },
  "period": { "key": "mtd", "from": "2026-12-01", "to": "2026-12-16", "label": "Dec 1–16, 2026" },
  "periods": ["mtd", "last_month", "qtd", "ytd", "custom"],
  "asOf": "2026-12-16T16:50:00Z",
  "widgets": [
    { "id": "…", "type": "tile", "title": "Service revenue", "position": { "x": 0, "y": 0, "w": 2, "h": 2 },
      "source": "metric", "metricKey": "service.revenue",
      "period": { "key": "mtd", "from": "…", "to": "…", "label": "…" }, "comparison": { "from": "…", "to": "…", "label": "…" },
      "status": "ok", "label": "Revenue", "unit": "currency", "shape": "value",
      "data": { "value": 12500, "compareValue": 10000, "delta": 2500, "deltaPct": 25, "detail": { "invoices": 40 } }, "ms": 98,
      "drill": { "definition": {
        "type": "invoices_payments",
        "columns": ["invoice.name", "job.name", "customer.name", "invoice.status", "invoice.invoice_date", "invoice.total"],
        "filters": [{ "field": "invoice.invoice_date", "op": "between", "value": ["2026-12-01", "2026-12-16"] },
                    { "field": "invoice.status", "op": "neq", "value": "Void" }],
        "aggregates": [{ "fn": "count" }, { "fn": "sum", "field": "invoice.total" }],
        "sort": [{ "field": "invoice.invoice_date", "dir": "desc" }] } } },
    { "id": "…", "type": "tile", "title": "Gross margin (before discounts)", "metricKey": "service.gross_margin",
      "status": "not_available", "code": "GATED", "reason": "Cost figures are limited to Admin and Executive." }
  ]
}
```
`asOf` = the oldest newest-ok sync of the objects the widgets read. A widget is never a 0 in
place of a figure it cannot give: `status: "not_available"` with `code` (`GATED`, `NO_SYNC`,
`LOW_COVERAGE`, `NO_DENOMINATOR`, `TOO_MANY_RECORDS`, `NO_SPEND`, `NO_LINKED_CALLS`,
`PLACEHOLDER`, `TIMED_OUT`, `ERROR`, `REPORT_DELETED`, `REPORT_NOT_SHARED`, `REPORT_INVALID`,
`UNKNOWN_METRIC`, `WIDGET_MISCONFIGURED`, `PO_CHECK_FAILED`) and a one-line `reason`. `data` by shape is in
`docs/reporting-module.md` §7.3. Widgets run six at a time, 8 s each; the response is back
inside 25 s.

**`drill: { definition }`** (2026-12-16) — on every METRIC widget except the placeholders
(`residential.gp_after_install`, `commercial.placeholder`), whether its figure is available or
not: the main report behind the number, a definition `POST /reports/run` and the Reports editor
accept, already filtered to the widget's period with typed dates (the 12-month trend: its 12
months; Service Club and untouched jobs: as of now). Built for the caller's gates — a field
they cannot see is removed, so a Manager's gross-margin drill lists the lines without their
costs. It is the records the figure is counted from, not its arithmetic (a median, a weighted GP
or a prorated cost is worked in the Lambda). A saved-report widget has no `drill` (the report
is the drill).

**`drill.more: [{ key, label, definition }]`** (2026-12-28, D-099) — a second list behind the
same number, only where there is one. Today: `service.gross_margin` carries
`{ key: "purchase_orders", label: "Purchase orders" }`, the purchase orders the margin counts
(report type `service_pos`), under the same viewer rules (a Manager's has no amounts).
Its `data.detail` also gained `poCount`, `poCost`, `uncoveredPos` and `uncoveredPoCost`: how many
counting POs cover no line, and their cost. Those lower the margin, and the usual cause is a
forgotten "covers" tick.

### `GET /dashboards/marketing-spend?year=YYYY` · `PUT /dashboards/marketing-spend`
Actions **`dashboards.spend.read`** / **`dashboards.spend.write`** (tenant scope AND Admin /
Executive — a Manager is 403).
- `GET` → `200 { year, leadSources: [live Lead_Source__c values], rows: [{ month: "YYYY-MM", leadSource, amount, notes, updatedAt }] }` (year defaults to this year).
- `PUT { year, rows: [{ month: "YYYY-MM" | "YYYY-MM-01", leadSource, amount, notes? }] }` REPLACES that year's grid (a row it no longer names is deleted) through `sundial_marketing_spend_put` → `200 { year, rows, upserted, deleted }`. **Every field after `year` is a COUNT, never the saved rows** — re-read them with `GET`:
  - `rows` — how many rows the request sent, i.e. how many the year holds now;
  - `upserted` — how many of those were inserted or changed (a row sent with the same amount and notes it already had is not rewritten and not counted);
  - `deleted` — how many rows the year held that the request no longer names.

  ```json
  PUT  { "year": 2026, "rows": [ { "month": "2026-01", "leadSource": "Website", "amount": 1200 },
                                 { "month": "2026-01", "leadSource": "Referral", "amount": 300, "notes": "flyers" },
                                 { "month": "2026-02", "leadSource": "Website", "amount": 1100 } ] }
  200  { "year": 2026, "rows": 3, "upserted": 1, "deleted": 2 }
  ```
  (Here the year held five rows: the two January rows unchanged, February's Website amount changed, and two rows the grid dropped.)

  400 codes: `BAD_YEAR`, `BAD_ROWS` (≤ 2,400), `BAD_ROW`, `BAD_MONTH` (a month of that year), `UNKNOWN_LEAD_SOURCE` (a live picklist value, or one the year already holds), `BAD_AMOUNT` (0 ≤ amount < 10^10), `BAD_NOTES` (≤ 500), `DUPLICATE_ROW`. Nothing is written on any 400.

## Service module — estimates, jobs, price book (D-072) — `sundial-service-estimate`

The WRITE side of the service data model (`docs/service-data-model.md`). Reads (lists,
search, single records) stay on `GET /sf/{estimate|job|servicecall|pricebookitem|serviceline|serviceinvoice|servicepayment}`
via `sundial-sf-query`. Every route below: Supabase bearer auth, tenant from the token,
**tenant scope only** (`service.*` action keys in `lib/access.js`; sales and none scopes
get **403 `ACTION_FORBIDDEN`** before any Salesforce call). Record ids outside the
caller's tenant are **404** everywhere. Every write recomputes and stores the estimate's
totals (`totals.js` — kind subtotals → scoped discount → hidden markup → tax → total →
deposit) and marks the affected cache rows stale.

### The customer block (New Estimate / New Job popup)

Both `POST /service/estimates` and `POST /service/jobs` take:

```json
"customer": { "id": "a1P…" }
"customer": { "new": { "isCompany","companyName","firstName","lastName","street","city","state","postalCode","email","phone" }, "confirmNew": false }
```

- `id` → the customer is loaded tenant-scoped and `Requested_Project_Types__c` gets
  `Service` **union-added** (skipped silently if already present).
- `new` → name + (email or phone) required. **A company** (D-081, 2026-10-07): `isCompany: true` + `companyName` (required; `400 CUSTOMER_INVALID` `missing: ["companyName"]` without it) — written as `Is_Company__c`, `Company_Name__c` and the record `Name`; `firstName` / `lastName` are then its optional contact. A duplicate candidate's `name` is its display name (`customerDisplayName`). `intake.warrantyNotes` → `Warranty_Notes__c` (free text, like `description`). A **soft duplicate sweep** (exact email, 10-digit
  phone, zip + house number + street token) returns **409 `DUPLICATE_CANDIDATES`** with
  `candidates:[{id,name,email,phone,address,reasons}]`; resend with `confirmNew: true` to
  create anyway. The new customer gets `Requested_Project_Types__c = Service`, `State__c`
  matched against the picklist (value or label; blank + warning if no match), `Client__c`
  from the token. If the tag value is missing from the org's picklist the create still
  succeeds and `warnings[]` says so.
- Responses carry `customerId`, `customerCreated`, `warnings[]`. If the estimate/job
  create fails AFTER a customer was created, the 502 body carries `customerCreated: true`
  and the id — never a silent orphan.

### `POST /service/estimates` → 201

Body: `customer` (above) — or `isTemplate: true` and no customer; `estimate: { discountScope, discountType, discountValue, discountSource, markupType, markupValue, taxRate, taxJurisdiction, depositRequired, depositType, depositValue, scopeSummary, validUntil, soldById, templateName, originatingSolarId, originatingRoofingId, originatingCommercialId }` (all optional); `lines: [ { priceBookItemId, quantity?, unitPrice?, description? } | { description, kind, unitPrice, quantity?, taxable? } ]`; `templateId` (clone a template's lines, re-snapshotted from each item's **active** version). Response: `{ id, customerId, customerCreated, linesCreated, lineProblems[], totals{…__c}, rejectedFields[], warnings[] }`.

### `GET /service/estimates/{id}` → `{ estimate, lines[], totals }` (live totals, computed on read).

### `PATCH /service/estimates/{id}` — the `estimate:{}` keys above at top level. `address` (→ `Address_at_Creation__c`, 2026-09-18) corrects the service address on the estimate; the job's is corrected through the generic `PATCH /sf/job` (the portal also resets `Geocode_Status__c` → Pending and clears `Street_View_Image_Key__c` so the map and the house re-fetch); a Flow mirrors job ↔ estimate. 409 `ESTIMATE_INVOICED` once billed. Unknown keys are reported in `rejectedFields`, not written.

### Lines
- `POST /service/estimates/{id}/lines` — one line object, or `{ lines: [...] }`. Catalog lines snapshot description / unit price / labor+material split / costs / taxable from the item and set `Price_Overridden__c` when `unitPrice` differs. Only the **active** version of an item can be added (`lineProblems` names the rest). → 201 `{ ids[], problems[], totals }`.
- `PATCH /service/estimates/{id}/lines/{lineId}` — `description, quantity, unitPrice, stage (Proposed|Approved|Completed|Removed), sortOrder, showUnitPrice, taxable, kind`, and **`priceBookItemId`** — link the line to an ACTIVE catalog item ("save this ad-hoc line to the price book": the portal creates the item, then links the line). Linking sets `Price_Book_Item__c`, `Source__c = Price Book`, snapshots the item's labor/material price + cost split, unit and taxability, keeps the line's description / quantity / unit price, and recomputes `Price_Overridden__c` against the item; `400 ITEM_NOT_FOUND` / `ITEM_NOT_ACTIVE` otherwise. Response carries `priceBookItemId`. **Lines are editable after they are added** — the line is the office's snapshot of the item. A price edit on a catalog line flips `Price_Overridden__c`. A money-affecting edit (price / quantity / kind / taxable) to an **Approved** line drops it to `Proposed` and the response carries `needsReapproval: true`; a no-op patch returns `unchanged: true`.
- `DELETE /service/estimates/{id}/lines/{lineId}` — real delete (sent versions survive in `Version_Log__c`).
- `POST /service/estimates/{id}/add-template` `{ templateId }` → 201 `{ ids[], totals }`.
- `POST /service/estimates/{id}/recalculate` — recompute from lines (the reconcile hook).

### Lifecycle
- `POST /service/estimates/{id}/send` `{ via?: Email|SMS|Both|Manual, validDays?, to? }` → `Version__c + 1`, one entry appended to `Version_Log__c` (`{version, sentAt, sentBy, sentVia, total, lines[], pdfKey:null, fingerprint}` — `fingerprint` = what this version says, D-072 am. 24), `Status__c = Sent`, `Public_Token__c` (issued once, reused), `Public_Token_Expires_At__c`, `Valid_Until__c` (send + tenant validity days — **default 30 until Harmon confirms**). **Then it delivers (2026-09-11):** the customer link is `SERVICE_PUBLIC_BASE_URL` + `/estimate/{token}` and, for `via` Email/Both, it is emailed through `lib/email.js` (SES) to `to` → the customer's `Primary_Email__c` → the estimate's email snapshot, in that order. Response `{ version, total, publicToken, publicUrl, validUntil, delivery, recipient, deliveryDetail, pdfKey, pdfUrl }` where `delivery` is `"email"` (SES accepted it for `recipient`) or `"recorded"` (version + link exist, nothing went out — `deliveryDetail` says why: base URL unset, `EMAIL_FROM` unset, no customer email, SES error, or SMS not live). The activity row carries the same fields. A delivery failure is **never** a failed request — the version is on the record either way and the office sends the link by hand. **The PDF (D-072 amendment 3):** every send renders this version to `SUNDIAL/{estimateId}/estimate-v{n}.pdf` (pdf-lib, from the same document model as the page), registers a `sundial_file_metadata` row (category `Estimate`), stores the key in `Version_Log__c[].pdfKey`, attaches it to the email, and returns `pdfKey` / `pdfUrl`. A PDF failure never blocks the send: `pdfKey: null`, the email goes without the attachment, `deliveryDetail` says so.
  - **Since 2026-10-16 (D-072 amendment 12): `{ via?: Email|SMS|Both|Manual, to?, toPhone?, validDays? }`.** Recipient, per address: `to` / `toPhone` → the estimate's payer (its `Bill_To_Customer__c`, when the type is not Customer) → the estimate's customer → its snapshot. A `via` that needs an address none of those supply → **`400 RECIPIENT_REQUIRED { missing: ["email"|"phone"] }`**; a typed address that is not one → **`400 RECIPIENT_INVALID { invalid: [...] }`** — both BEFORE the version is recorded. **SMS is real:** the hosted link goes through `lib/sms-send.js` (the job's conversation; before a job, kept against the customer), `sentBy` set. `Both` = email AND text; one failing is in `deliveryDetail` and never undoes the other. `delivery`: `email | sms | both | recorded`; response adds `textedTo` and `recipients: { email, phone }` (what was used); the activity row records `via` + recipients.
  - **Since 2026-12-17 (D-072 amendment 23): `{ …, message?, followUp? }`.** `message` (≤ 500 characters after trimming; longer = **`400 MESSAGE_TOO_LONG`**, never cut; not a string = `400 MESSAGE_INVALID`) goes between "Hello {name}," and "Your estimate … is ready" in the email (one `<p>` per line, escaped) and before the link line in the text (message, blank line, the whole link line). Blank / spaces = the email and text exactly as before. `followUp: 1 | 2` records that send as the First / Second follow-up: stamps `Reminder_1_Sent_At__c` / `Reminder_2_Sent_At__c` ("First / Second Follow-Up Sent At") in the send's own write; `via: Manual` records a phone follow-up. Only on a **Sent or Viewed** estimate (**`409 FOLLOW_UP_NOT_SENT`**), in order and once each (**`409 FOLLOW_UP_ORDER`**); anything but 1 / 2 is `400 FOLLOW_UP_INVALID` — all before anything is recorded. `Status__c` is set to Sent as on every send and never to a follow-up value. Response adds `followUp` (1 | 2 | null), `firstFollowUpAt`, `secondFollowUpAt`; the Version_Log entry and the `estimate_sent` activity row carry `followUp` and `message` (the log entry only when used). The estimate read returns both dates; the Estimates list projection carries `reminder_1_sent_at`, `reminder_2_sent_at`, `last_viewed_at`.
- `POST /service/estimates/{id}/approve` `{ method?: Verbal|Signed|Deposit Paid, name? }` (2026-12-08: `Online` and `Online Booking` are refused as office methods — anything else is recorded as `Verbal`; `Online` means only the public page's accept, `Online Booking` only a club booking) → `Status Approved`, `Approved_Version/Amount/At/Method/By`, every `Proposed` line → `Approved`.
- `POST /service/estimates/{id}/decline` `{ reason? }`.
- `GET /service/invoices/report?from=YYYY-MM-DD&to=YYYY-MM-DD` (`service.estimate.write`, 2026-10-01) → `{ from, to, timeZone, count, taxCategories: ["LABSERV", "RETAIL", "SOLAR", "WARRANTY", "RESALE"], totals: { invoices, void, subtotal, discount, tax, total, paid, balance, taxCategories: { LABSERV, … } }, invoices: [{ id, number, status, issuedAt, dueDate, sentAt, paidAt, voidedAt, voidReason, jobId, jobNumber, jobStatus, customer, customerEmail, address, serviceType, billToType, billToName, billToCustomerId, billToAddress, billingReference, taxZoneCode, taxZoneLabel, taxCategories: { LABSERV, RETAIL, SOLAR, WARRANTY, RESALE }, subtotal, discount, taxRate, tax, total, paid, balance, acumaticaRef }], truncated }`. **By INVOICE DATE (2026-11-02):** the range is `Invoice_Date__c` in [from, to] (an invoice with no date yet — from before the field — is placed by its issue's local day) and the rows come ordered by it, then issue instant, then number; each row carries `invoiceDate` (the field, else that local day) beside `issuedAt`. **For the GL (2026-10-30):** `taxZoneCode` / `taxZoneLabel` are the job's (D-083) and `taxCategories` is the subtotal split by the category each line was frozen in at issue (its lines' totals, pre-discount — the five add up to `subtotal`; one lines query per 200 invoices); `totals.taxCategories` sums the live invoices. The range is any span of dates up to 92 days (the portal offers presets — this / last week, this / last month, last 7 / 30 days — and free From / To). **Every invoice ISSUED in the date range** (inclusive, local days in `SERVICE_TIMEZONE`), void ones included and marked (`balance` 0, excluded from `totals`), at most 92 days / 2,000 rows. The Invoices tab's **Export week (CSV)** turns it into the file accounting keys into Acumatica until the integration carries invoices itself. `400 RANGE_INVALID | RANGE_TOO_WIDE`. Wired by `wire-service-estimate-routes.ps1`.
- `POST /service/estimates/{id}/unlock` (2026-09-30, Harmon) → `{ success, status, invoice: { id, number, status, total } | null, snapshot: { key, url, fileName } | null }`. Reopens an **Invoiced** estimate for editing: a PDF of the live invoice as it stands now is rendered and kept in the job's Files (`SUNDIAL/{jobId}/{INV}-before-edit-{stamp}.pdf`, category Invoice, `sundial_file_metadata` row), then the estimate's status goes back by the void rule (Approved / Sent / Draft) and every edit route works again. The invoice and the job are NOT touched — the invoice keeps its frozen amounts and stays live; a changed total means void + re-issue (`-2`) as before. If the copy cannot be stored the estimate stays locked (`502 INVOICE_SNAPSHOT_FAILED`). Already unlocked → `200 { unchanged: true }`. Activity `estimate_updated` with `details.unlocked`, `invoice`, `snapshotKey`. Action `service.estimate.write`. Wired by `wire-service-estimate-routes.ps1`.
- `POST /service/estimates/{id}/create-job` `{ job: {…} }` → 201 `{ jobId, estimateId }`; 409 `ESTIMATE_HAS_JOB` if already converted. Job `Intake_Channel__c` defaults to `Estimate Conversion`. **Job notes (D-072 am. 18, 2026-11-19):** the estimate's `Issue_Description__c` / `Initial_Remote_Diagnosis__c` / `Office_Notes__c` are copied onto the new job unless `job` names a value (the request wins); blanks are left alone; the estimate keeps its copy. Describe-guarded — an org without the estimate fields (package `salesforce/estimate-job-notes-2026-11-19/`) still gets its job. `GET /service/estimates/{id}` returns the three fields on `estimate` while `Service_Job__c` is blank (the same guarded query; not part of `ESTIMATE_SELECT`).

**Estimate Bill To + read extras (D-081 amendment 2, 2026-10-16).** `POST /service/estimates` takes `estimate: { billToType, billToCustomerId }` and `PATCH /service/estimates/{id}` takes `billToType` / `billToCustomerId` under the job's rule (`400 BILL_TO_CUSTOMER_REQUIRED | _NOT_FOUND | _INVALID`, `field: "Bill_To_Customer__c"`, nothing written); `Bill_To_Name__c` is derived, `billToName` is rejected. Create Job copies the estimate's Bill To onto the job unless `job` names one; quick-create gives the estimate the job's. `GET /service/estimates/{id}` adds `billTo: { type, customerId, name }` and `sendDefaults: { email, phone, source: "billTo"|"customer", name }` (null on a template). **Cost (D-072 amendment 13):** its `lines[]` carry `Unit_Labor_Cost__c` / `Unit_Material_Cost__c` only for Admin / Executive (`service.costing.read`).

**Price-book cost (D-072 amendment 13, 2026-10-16).** On `POST /service/price-book-items`, `PATCH /service/price-book-items/{id}` and `POST …/new-version`, and on `sundial-sf-update`'s `PATCH|POST /sf/pricebookitem` / `/sf/serviceline`: from a caller without `service.costing.write` (anyone but Admin / Executive) a BLANK `laborCost` / `materialCost` (or `Labor_Cost__c`, `Material_Cost__c`, `Unit_Labor_Cost__c`, `Unit_Material_Cost__c`) is dropped — the stored cost is untouched — and a value is **`403 COSTING_FORBIDDEN { fields }`**, nothing written. A generic PATCH carrying only blank cost keys answers `200 { unchanged: true, ignoredFields }`. Reads through `sundial-sf-query` (`/sf/pricebookitem`, `/sf/serviceline`: list, search, single, `?full=true`) drop the same four fields for anyone without `service.costing.read` — always, whatever `ACCESS_MODEL_MODE` says. **`service.card.charge` admits Manager** (`POST /service/jobs/{id}/charge`, `POST /service/invoices/{id}/charge`, the issue-time tick).

**Markup (2026-10-16, later).** Every response `sundial-service-estimate` sends a user without `service.costing.read` has no `Markup_Type__c` / `Markup_Value__c` / `Markup_Amount__c` / `markupAmount` key, at any depth (the estimate record, `totals`, `totals.fields`). The markup is still applied: totals and prices are the same. `PATCH /service/estimates/{id}` and the `estimate` block of `POST /service/estimates` / `POST /service/jobs`: a blank `markupType` / `markupValue` from a user without `service.costing.write` is ignored (a PATCH with nothing else answers `200 { unchanged: true, ignoredFields }`), a value is **`403 COSTING_FORBIDDEN`**.

### `POST /service/customers` (the Service module's New Customer / Add to Service, D-075) → 201 | 200

**Lead Source (2026-10-16).** `customer: { new: { …, leadSource } }` — here and on `POST /service/jobs` / `POST /service/estimates` — writes `Lead_Source__c`, matched case-insensitively against the org's picklist and written in its spelling; an unknown value is **`400 LEAD_SOURCE_INVALID`** (the list is not echoed — the portal reads it from `GET /sf/meta/customer/picklists`, the Sales modal's source), checked before the duplicate guard, nothing created. The older `request.leadSource` (on an existing customer) still warns instead.
Body: `customer` (above — `{ id }` or `{ new: {…}, confirmNew? }`, the same duplicate guard and Service tagging as the popups), optional **`intake`** (2026-10-02 — the intake questions, written on the customer whether created or existing, every picklist describe-guarded with a warning for a value the org lacks: `{ systemOwnership → System_Ownership__c, propertyType → Property_Type__c, existingHarmonSystem → Existing_Harmon_System__c, inverterManufacturer → Inverter_Manufacturer__c, typeOfService → Type_of_Service__c, description → Description__c, nextStep → Next_Step__c, serviceClubInterest → Service_Club_Interest__c }`; `POST /service/estimates` and `POST /service/jobs` take the same `intake` beside `customer`), and optional `request: { requestType, description (ignored when intake.description is given), assignedTo (Sundial_User__c id), nextFollowUp (YYYY-MM-DD), leadSource }`. **Alerts (2026-10-02):** `assignedTo` → the assignee is notified; a customer new to Service with nobody assigned → the Service managers (`docs/integrations/push-notifications.md`, `service_intake`). No estimate, no job. After the select-or-create the Service pipeline is opened: `Service_Stage__c = New` when the customer is new or has no stage yet (an existing stage is never overwritten), `Service_Request_Type__c` / `Lead_Source__c` matched against the org's picklists, `Description__c`, `Assigned_To__c` + `Assigned_Date__c` (today), `Next_Follow_Up_Date__c`. Every Service field is describe-guarded: an org without `salesforce/service-customer-2026-09-23/` still gets its customer and a warning naming the package. 201 when created, 200 when an existing customer was tagged; 409 `DUPLICATE_CANDIDATES` as on the popups. Response `{ success, customerId, customerCreated, serviceStage, warnings }`. Activity: `customer_created` / `customer_tagged` (`details.service = true`). Action `service.estimate.write`. Wired by `scripts/wire-service-customers-route.ps1`.

### `POST /service/jobs` (quick-create) → 201
Body: `customer` (above) **or** `estimateId` (then it behaves as create-job); `job: { issueDescription, priority, serviceType, systemOwnership, intakeChannel, intakeDate, assignedToId, billToType, billToCustomerId, billingReference, originatingSolarId, originatingRoofingId, originatingCommercialId }`; **Bill To (D-081):** `billToType` other than `Customer` needs `billToCustomerId` (a `Sundial_Customer__c` in the tenant, usually a company) — checked BEFORE the customer or estimate is created: `400 BILL_TO_CUSTOMER_REQUIRED | BILL_TO_CUSTOMER_NOT_FOUND | BILL_TO_CUSTOMER_INVALID` (`field: "Bill_To_Customer__c"`), nothing created; `Bill_To_Name__c` is derived from that customer's display name. `billToName` is no longer accepted (ignored, listed in `rejectedFields`, logged). The same applies to `POST /service/estimates/{id}/create-job`'s `job`; plus `estimate`, `lines`, `templateId` as on estimate create. Creates the estimate, then the job (`Estimate__c` required), then links `Service_Job__c` back. If the job create fails the estimate is deleted (compensation) and the 502 reports `estimateRemoved`. Response `{ jobId, estimateId, customerId, customerCreated, linesCreated, totals, warnings }`.

### Price book
- `POST /service/price-book-items` `{ name, itemCode, kind: Labor|Material|Equipment|Equipment Rental|Fee (`Product` is accepted and written as `Equipment`, 2026-12-08), jobType?, serviceType?, category?, description?, internalNotes?, unitOfMeasure?, defaultQuantity?, estimatedHours?, laborCost?, materialCost?, laborPrice?, materialPrice?, taxable? }` → 201 version 1. **Filter fields (2026-09-15):** `jobType` (Solar | Electrical | EV | Commercial), `serviceType` (Installation | Repair | Maintenance | Inspection) and `category` (open list — the picklists are unrestricted, so a new value typed in the portal simply exists) are the three narrowing dropdowns on the Price Book list; the HCP import (`salesforce/pricebook-import/`) fills them from the export's categories and keeps the HCP uuid in `HCP_Id__c` (the DataLoader upsert key). `itemCode` is upper-cased, spaces → `-`. 409 `ITEM_CODE_IN_USE` if an active version of that code exists.
- `PATCH /service/price-book-items/{id}` — in-place edit, **only while no line references the version**; otherwise 409 `ITEM_IN_USE` (`referencingLines`). `itemCode` is never changed here.
- `POST /service/price-book-items/{id}/new-version` `{ …edits }` — the **Update** button: clones with `Version__c + 1`, `Is_Active__c true`; the old version gets `Is_Active__c false` + `Superseded_By__c`. 409 `ITEM_NOT_ACTIVE` if called on a superseded version.
- `POST /service/price-book-items/{id}/deactivate` — removes from the active list without a successor. **There is no delete**, by design.

### Activity tracker (D-072 amendment 2)
Every route above writes one row to `sundial_service_activity` after its Salesforce write (event, actor, timestamp, `details` with old → new). `sundial-sf-update` does the same for a generic `PATCH/POST /sf/{estimate|job|servicecall|serviceline|serviceinvoice|servicepayment|pricebookitem}` (`field_updated` / `record_created`, with the previous values read before the write).
- `GET /service/jobs/{id}/activity?limit=200&before=<iso>` → `{ jobId, estimateId, activity: [ { id, event, record_type, record_sf_id, job_sf_id, estimate_sf_id, actor_user_sf_id, actor_name, details, at } ] }`, newest first. Includes the estimate's pre-job rows (re-keyed at Create Job).
- `GET /service/estimates/{id}/activity` — same shape for one estimate.

### Preview (read-only document)
`GET /service/estimates/{id}/preview` → `{ html, title, version }`. The customer-facing estimate rendered by `lib/estimate-document.js` — the SAME renderer the hosted customer page, the PDF, and the email will use, so the office's preview is exactly what the customer gets. Self-contained HTML (inline CSS, no external assets); the portal shows it in a sandboxed iframe. Edits are never made in the preview. `mode: "preview"` watermarks the page and shows a disabled Approve placeholder where the customer's button + card form will sit. Brand block (company name, license line, contact, terms link, footer note) is tenant config — placeholder until Harmon's identity block is captured.
- Events: `estimate_created | estimate_updated | estimate_sent | estimate_approved | estimate_declined | template_applied | line_added | line_updated | line_removed | job_created | job_updated | customer_created | customer_tagged | service_call_updated | field_updated | record_created | item_created | item_updated | item_new_version | item_deactivated` `| invoice_issued | invoice_sent | invoice_voided | payment_recorded` (the billing routes below) `| labor_billed` (direct labor billing) `| service_call_created | service_call_cancelled` (the board).

### Download the PDF before sending (2026-10-22, D-072 amendment 15)
`GET /service/estimates/{id}/pdf` (`service.estimate.write`) → `200 { fileName: "EST-01234-draft.pdf", contentType: "application/pdf", base64, version, watermark }`. The estimate AS IT STANDS through the send path's `buildEstimateModel` → PDF painter; watermark `DRAFT` while Draft (or a template), `PREVIEW` otherwise. Stores nothing, changes no version or status. JSON + base64 rather than a raw PDF: the REST API has no binary media types, and a signed URL would need a stored file. `502 PDF_RENDER_FAILED` if the painter fails; 404 for another tenant's id.

### Reorder lines (2026-10-22)
`POST /service/estimates/{id}/lines/reorder` `{ lineIds: [...] }` (`service.estimate.write`) → `200 { success, lineIds, moved }` (or `unchanged: true`). Every line of the estimate exactly once, else **`400 REORDER_INVALID`** (`expected` = the line count). Writes `Sort_Order__c` 1..n on the lines whose number moves, recomputes nothing, moves the estimate's SystemModstamp, logs `estimate_updated` with `details.reordered: true`. **`409 ESTIMATE_INVOICED`** once billed. Every reader of lines (office read, hosted page, both PDFs, `Version_Log__c[].lines`, the invoice and its PDF / page, the job report receipt) orders by `Sort_Order__c NULLS LAST, CreatedDate`.

### Street View (the house on the job page)
`GET /service/jobs/{id}/street-view[?refresh=1]` → `{ status: "ready", url, key, cached }` | `{ status: "none" }` (Google has no imagery there) | `{ status: "unconfigured" }` (no key yet) | `{ status: "no_address" }`. The Google key lives in Secrets Manager **`sundial/google-maps`** as `{ "apiKey": "…" }` — never in the browser or an env var. The still is fetched ONCE per job: metadata first (free; `source=outdoor`) to learn whether imagery exists, then the image **by address** (`location=` + `source=outdoor`, so Google aims the camera at the house — a `pano=` request shows the camera car's heading, i.e. the house across the street), stored at `SUNDIAL/{jobId}/street-view.jpg` and remembered in `Street_View_Image_Key__c`; `NONE` in that field means "asked, nothing there" so the page stops asking. `?refresh=1` re-asks after an address fix. `502 STREET_VIEW_FAILED` when Google does not answer. Action `service.estimate.write`.


### Address lookup (customer create in the Service module, 2026-09-22)
`GET /service/address/suggest?q=…&session=…` → `{ status: "ok", suggestions: [{ placeId, main, secondary, text }] }` (up to 6; `q` under 3 characters answers an empty list without asking Google) | `{ status: "unconfigured", suggestions: [] }` (no key — the form just types). `GET /service/address/place/{placeId}?session=…` → `{ status: "ok", address: { street, city, state, postalCode, formatted, lat, lng } }` — street = number + abbreviated route (+ `#unit`), state the two-letter code, ZIP without the +4. Google Places API (New), proxied by `sundial-service-estimate/address.js` with the key from **`sundial/google-maps`** — never in the browser. `session` is a token the browser mints per address entry (letters / digits / `-` / `_`, 8–64) so Google bills one session per address, not one request per keystroke. `400 INVALID_PLACE`, `502 ADDRESS_LOOKUP_FAILED` (Google did not answer; the browser keeps what was typed). Action `service.estimate.write`. Wired by `scripts/wire-address-lookup-routes.ps1`. Portal: `AddressLookup` under the Street box of the New Estimate / New Job popup's "New customer" form.
### Invoices + payments (D-072.6 / .1) — `invoice.js` inside this Lambda
One live invoice per job; the invoice is the estimate's non-removed lines **frozen** at issue; `Paid_Amount__c` is written here from Succeeded payment rows (Payment + Deposit + Adjustment − Refund); invoice status and the job's `Payment_Status__c` (and Invoiced ↔ Paid job status) are settled in one function after every money write. Reads: `service.estimate.write`; writes: **`service.invoice.write`**.
- **Issue snapshots the payer (D-081):** `Bill_To_Customer__c` (the job's payer, or the job's own customer when Bill To is Customer), `Bill_To_Name__c` (its display name) and `Bill_To_Address__c` (its site address as one line, else its mailing address) are frozen on the invoice; the `-2` reissue re-snapshots, a void never rewrites. A pre-D-081 partner job with a name and no payer record still issues (name only) and `warnings[]` says so. The document (PDF, preview, hosted page) follows Harmon's HCP layout: payer top-left with no label (+ `Attn:` for a company's contact, `Ref` for the reference), meta box (INVOICE · SERVICE DATE · PAYMENT TERMS · DUE DATE … AMOUNT DUE), SERVICE ADDRESS when someone other than the homeowner pays, CONTACT US.
- `GET /service/jobs/{id}/invoice` → `{ jobId, jobStatus, paymentStatus, canIssue, issueBlocker, history[{id,name,status,total,issuedAt,voidedAt}], invoice | null, payments[], balance, pdfUrl }`. With no invoice, `payments` are the job's unattached rows (deposits) that will roll onto it. **`depositsTotal`** (2026-10-27) is always present: the unattached money, net of refunds — what the next issue adopts. While the current invoice is Void, `payments` lists those unattached rows too (a void holds no money; they wait for the reissue).
- `POST /service/jobs/{id}/invoice` `{ invoiceDate?, dueDate? | netDays? }` → 201 `{ invoice, payments, balance, pdfUrl, jobStatus, paymentStatus, warnings[] }`. `invoiceDate` (YYYY-MM-DD, 2026-11-02) is written to `Invoice_Date__c` — today in `SERVICE_TIMEZONE` when omitted — and `netDays` counts from it; `400 INVOICE_DATE_INVALID`.
- `PATCH /service/invoices/{id}` `{ invoiceDate }` (`service.invoice.write`, 2026-11-02) → 200 `{ success, id, unchanged, invoice, pdfUrl, warnings[] }` — the office changes the date on an issued invoice; the stored PDF is re-rendered with it and an `invoice_updated` activity row records from → to. `409 INVOICE_VOID`, `400 INVOICE_DATE_INVALID`. Wired by `wire-service-estimate-routes.ps1` (re-run it). Number = job number (`-2`, `-3` after voids); Bill-To frozen from the job; money from `computeTotals` on the estimate's lines; unattached Succeeded payments back-filled; estimate → `Invoiced` (locks it), job → `Invoiced` (→ `Paid` at once if the deposits cover it); PDF at `SUNDIAL/{jobId}/{invoiceNumber}.pdf` (`PDF_S3_Key__c`, Files tab row, category Invoice). Proposed lines are billed but reported in `warnings`. `409 INVOICE_EXISTS` (live invoice), `400 NO_ESTIMATE | NO_LINES | DUE_DATE_INVALID`.
- `GET /service/invoices/{id}` → `{ invoice, payments, balance, pdfUrl, job:{id,name,status,paymentStatus,customerId,customerName,estimateId} }`.
- `GET /service/invoices/{id}/preview` → `{ html, title, number, status, total, balance }` — `buildInvoiceModel()` in `lib/estimate-document.js`, same painters as the estimate ("Bill to", Paid to date / Balance due rows, PAID / VOID watermark).
- `POST /service/invoices/{id}/payments` `{ type: Deposit|Payment|Refund|Adjustment (Payment), method: Card|Check|ACH|Partner Remittance|Other (Check), amount (>0; refunds positive), receivedAt?, reference?, notes? }` → 201 `{ id, invoice, payments, balance, jobStatus, paymentStatus }`. The row is `Succeeded` on write, `Recorded_By__c` = caller. `409 INVOICE_VOID`, `400 PAYMENT_INVALID`.
- `POST /service/jobs/{id}/payments` `{ type: Deposit (only; omitted = Deposit), method: Check|ACH|Partner Remittance|Other (Check), amount (>0), receivedAt?, reference?, notes? }` → 201 `{ id, payments (the job's unattached rows), depositsTotal, jobStatus, paymentStatus, warnings[] }` (2026-10-27, Harmon). A check / ACH deposit **before an invoice exists**: a `Sundial_Service_Payment__c` row on the JOB with no `Invoice__c`, `Succeeded`, `Recorded_By__c` = caller — the row a card deposit is. The job's `Payment_Status__c` follows `jobPaymentStatusFor` (`Deposit Paid`). When the job's unattached money reaches the estimate's required deposit, the estimate is stamped `Deposit_Paid_At__c` (as the card path does) so the customer's page stops offering the deposit; short of it, a warning says the page still asks. Issue adopts the rows; void unhooks them and they stay on the job. `409 INVOICE_EXISTS` (`invoiceId`) while a live invoice exists — record it on the invoice. `400 PAYMENT_INVALID` (the invoice route's validation; a Card method or a non-Deposit type is refused). Activity `payment_recorded`, `details.via: "office-deposit"`. Action `service.invoice.write`.
- `POST /service/invoices/{id}/send` `{ to? }` → `{ delivery: email|recorded, recipient, deliveryDetail, invoice, … }`. Fresh PDF (balance / PAID as of now) attached; customer-billed → the customer's email (current, else snapshot); partner-billed → `to` was required (`deliveryDetail` says so). `Issued` → `Sent`, `Sent_At__c` stamped. Subject is "Receipt for …" once the balance is zero.
  - **Since 2026-10-16 (D-072 amendment 12) the body is `{ via?: Email|SMS|Both (default Email), to?, toPhone? }`** and the recipient is, per address: `to` / `toPhone` → the invoice's frozen payer (`Bill_To_Customer__c`'s `Primary_Email__c` / `Primary_Phone__c`) → the job's customer → the job's snapshot. The partner-only rule above is gone. `400 RECIPIENT_REQUIRED { missing: ["email"|"phone"] }` / `400 RECIPIENT_INVALID { invalid: [...] }` before the PDF is rendered. SMS goes through `lib/sms-send.js` into the job's conversation (the pay link while the homeowner owes; a partner's text says the PDF comes by email). `delivery`: `email | sms | both | recorded`; response adds `via`, `textedTo`, `recipients: { email, phone }`; `Issued` → `Sent` when either went out.
  - **`sendDefaults: { email, phone, source: "billTo"|"customer", name }`** on `GET /service/invoices/{id}` and `GET /service/jobs/{id}/invoice` (before an invoice: the job's Bill To) — what the portal prefills the send box with, and whose it is.
- `POST /service/invoices/{id}/void` `{ reason }` → `{ status: "Void", jobStatus }`. Payments stay on the job (unhooked, so the reissue picks them up), the estimate reopens (`Approved` if ever approved, else `Sent`, else `Draft`), job → `Ready to Bill`. `400 REASON_REQUIRED`.
- Stripe card payments (webhook worker, `Stripe_Payment_Intent_Id__c` idempotency) are the next increment; nothing here changes for them.

**Stripe (D-072 amendment 8, 2026-09-17; `stripe.js` inside this Lambda; runbook `docs/integrations/stripe.md`).**
- `POST /service/invoices/{id}/charge` `{}` (`service.invoice.write`) → **200** `{ success, status: "succeeded" | "processing" | "requires_action", pending?, paymentId, paymentIntentId, amount, invoice, payments, balance, jobStatus, paymentStatus }`. Charges the invoice's balance on the customer's card on file, off-session: PaymentIntent created unconfirmed → a **Pending** Payment row (`Stripe_Payment_Intent_Id__c`) → confirm → Succeeded + `settleMoney`. A decline is **402** `{ code: <Stripe decline code>, message: <Stripe's words>, paymentId }` with the row left **Failed** (`Failure_Reason__c`). `400 NO_CARD | STRIPE_NOT_CONFIGURED`; `409 NOTHING_DUE | INVOICE_VOID | PAYER_RECORD_REQUIRED | CHARGE_PENDING`. Activity `payment_recorded` (`via: "office-charge"`).
- `POST /service/jobs/{id}/invoice` **never charges a card** (2026-10-19; it used to take `chargeCard: true`, and the portal ticked it by default — invoices charged cards the office never meant to charge). A caller still sending the flag gets the invoice issued with `charge: { ok: false, code: "NOT_AT_ISSUE" }` and a warning. Money moves only through `POST /service/jobs/{id}/charge` / `POST /service/invoices/{id}/charge`, a recorded manual payment, or the customer paying on the hosted page. `GET /service/jobs/{id}/invoice` gained `cardOnFile` + `billToType` so the portal knows to offer it. `PAYMENT_SELECT` gained `Stripe_Charge_Id__c, Stripe_Refund_Id__c, Failure_Reason__c`.
- `POST /webhooks/stripe/{tenant}` — **no bearer token**; the `Stripe-Signature` check over the raw body (5-minute tolerance) is the whole gate, fail closed (`503 STRIPE_NOT_CONFIGURED` with no webhook secret for the slug, `400 SIGNATURE_INVALID`). The tenant is the slug → `Sundial_Tenant__c.Name`; an event whose `metadata.tenantId` disagrees, or whose `livemode` does not match the keys, is `ignored`. Every accepted event is upserted into Supabase `sundial_stripe_events` by Stripe's event id (a redelivery is `200 { duplicate: true }`), with what Sundial did: `checkout.session.completed` → the hub's `Stripe_Customer_Id__c`, the job's `Customer_Card_on_File__c`, and Stripe's default card for the customer; `payment_intent.succeeded` → one Payment row per PaymentIntent (Deposit or Payment, Method Card), `Deposit_Paid_At__c` on the estimate, `settleMoney` (or the job's `Payment_Status__c` alone when no invoice exists yet) — **deferred** when the estimate has no job yet (Create Job applies it); `payment_intent.payment_failed` → the Pending row goes Failed; `charge.refunded` → a Refund row per Stripe refund (`Stripe_Refund_Id__c`) and a re-settle. A failure while applying is `500` so Stripe retries. Activity rows carry `via: "stripe"`, actor "Stripe".
- `POST /service/estimates/{id}/create-job` now returns `stripeApplied` — the number of deferred ledger rows (a deposit paid, a card kept) it landed on the new job.

### Direct labor billing (D-072 amendment 6) — `labor.js` inside this Lambda
The techs' clocked time on the job's **Complete** calls, and the office's per-call decision whether the customer pays for it by the hour. Off by default: a call that is not billable leaves **nothing** about hours on the estimate or the invoice (the customer is paying the price-book price). On: **one Labor line per billable call** (`Source__c = Time`, `Added_By_Service_Call__c` = the call, Kind Labor, UoM Hour, not taxable), hours = the office's number or the clock **rounded up to the quarter hour**, rate = the call's `Bill_Rate__c`, else the tech's `Sundial_User__c.Hourly_Bill_Rate__c`. Reads: `service.estimate.write`; writes: **`service.invoice.write`** (it is a billing decision).
- `GET /service/jobs/{id}/labor` → `{ jobId, jobNumber, estimateId, estimateLocked, calls:[{ id, number, status, subType, techId, techName, techDefaultRate, date, actualStart, actualEnd, clockMinutes, clockHours, hours, hoursSource: office|clock|none, rate, rateSource: call|tech|none, billable, amount, lineId, lineTotal }], summary:{ billableCalls, billableHours, billableAmount } }`. Complete calls only; `estimateLocked` once the invoice is issued.
- `POST /service/jobs/{id}/labor` `{ calls:[{ id, billable, hours?, rate? }] }` — the whole decision in one request: writes `Billable_to_Customer__c / Billable_Hours__c / Bill_Rate__c` on each call, then creates / updates / **deletes** its Time line and recomputes the estimate. → `{ success, applied:[{ id, action: created|updated|removed|none|pending, hours, rate, amount }], totals, …the GET view }`. `409 ESTIMATE_INVOICED` (locked); `400 NO_CALLS | CALL_INVALID | LABOR_INVALID | NO_ESTIMATE`. Activity `labor_billed`.
- `POST /service/labor/default-rate` `{ userId, rate | null }` → `{ success, id, name, rate }` — the tech's default bill rate on `Sundial_User__c` (the "save as X's default" link in the portal). Rates are what the customer is charged per hour, standardized across techs by policy, editable per call.
- **`sundial-hcp-media` (2026-10-05, no API Gateway route)** — a plain invoke from `scripts/hcp-media-pull.mjs`: `{ tenant, jobs: [{ hcpJobId, hcpCustomerId, sfJobId }], dryRun? }` → `{ ok, results, done, remaining, totals, error? }`; copies Housecall Pro job attachments into `SUNDIAL/{sfJobId}/photos/hcp/` (photos) / `SUNDIAL/{sfJobId}/` (documents) with their `sundial_file_metadata` rows. `GET /service/jobs/{id}/photos` shows the `hcp` folder as the group "Housecall Pro". See `docs/migration.md`.
- **Costing (2026-10-05, Harmon's burden rate).** A tech's PAY rate is `Sundial_User__c.Hourly_Cost_Rate__c` (Currency, a Setup field, describe-guarded) and the tenant's burden is `Sundial_Tenant__c.Labor_Burden_Percent__c` (Percent, Setup); burdened cost per hour = pay × (1 + burden / 100). The labor rows above carry `techCostRate`, `costRate`, `costHours`, `cost` and the response `burdenPercent` **only for `service.costing.read`** (tenant scope AND Admin / Executive — pay is not the office's to see); everyone else gets `null` in those four. A Time line records the burdened rate in `Unit_Labor_Cost__c`.
  - `GET /service/jobs/{id}/costing` (`service.costing.read`) → `{ jobId, jobNumber, estimateId, burdenPercent, revenue, revenueSource: "invoice" | "estimate" | "none", materialCost, laborLineCost, techLaborCost, techHours, totalCost, margin, marginPercent, calls:[{ id, number, techId, techName, date, hours, techCostRate, costRate, cost, billable, billed }], warnings:[] }`. Revenue is the live invoice's `Total__c` once issued, else the estimate's recomputed total. `materialCost` = `lineMaterialCost` + `poCost` (D-099, 2026-12-28): `lineMaterialCost` = Σ qty × `Unit_Material_Cost__c` over the lines no counting PO covers, `poCost` = the net of the work order's counting POs, `purchaseOrders: [{ id, number, status, vendorName, net, counts }]` = every PO on it, drafts included (no estimate needed; an unreadable PO list is `502 SALESFORCE_ERROR`, never a low cost); `laborLineCost` = Σ qty × `Unit_Labor_Cost__c` over every non-Time line (a flat-rate item's book cost); `techLaborCost` = every **Complete** call's clock hours × the tech's burdened rate, billable or not (the tech was paid either way) — never the Time lines, which would double it. A tech with no pay rate costs nothing and is named in `warnings`.
  - `POST /service/labor/cost-rate` `{ userId, rate | null }` (`service.costing.write`) → `{ success, id, name, rate }` — the tech's pay rate; `400 FIELD_MISSING` until the Setup field exists.
  - `GET /service/labor/rates` (`service.costing.read`) → `{ techs:[{ id, name, level, onBoard, billRate, costRate, burdenedRate }], burdenPercent, costRateField, warnings }` — the rate sheet behind the Payroll page's **Tech rates** table (active users on the board / Technicians / Service department / anyone with a rate).
- ~~**The tenant's default tax (2026-10-05).**~~ **Retired by D-083 (2026-10-15).** `Default_Tax_Rate__c` / `Default_Tax_Jurisdiction__c` are no longer read, and `taxRate` / `taxJurisdiction` are no longer accepted on the estimate (they come back in `rejectedFields`). See *Sales tax* below.

### Sales tax — Acumatica zones (D-083, 2026-10-15)
Runbook: `docs/integrations/acumatica-tax.md`.

- **The rule.** Tax = per line, Σ rates of the taxes in BOTH the job's zone and the line's category, as of the date (issue date / today). The estimate's `Tax_Rate__c` / `Tax_Jurisdiction__c` are written from the zone: the job's `Tax_Zone_Code__c`, or before a job exists the customer's `City__c` through the resolver.
- `GET /service/estimates/{id}` adds `taxZone: { matched, zoneCode, label, rate, source: job|customer, reason, needed }` and `totals.taxByCategory: { RETAIL: { base, rate, tax }, … }`.
- `POST /service/jobs` and `POST /service/estimates/{id}/create-job` stamp `Tax_Zone_Code__c` / `Tax_Zone_Label__c` and return `taxZone: { matched, zoneCode, label, needed, reason }`. When unmatched, `warnings[]` starts "Tax zone needed…".
- **Lines.** `taxCategory` is accepted on add (ad hoc or price book) and on PATCH: `LABSERV | RETAIL | SOLAR | WARRANTY | RESALE | NONTAXABLE`, `null` = back to the default (Material / Equipment → RETAIL, Equipment Rental → NONTAXABLE, Labor / Fee → LABSERV). `GET /service/invoices/report` lists `NONTAXABLE` in `taxCategories` and in each invoice's split (2026-12-08); anything else is `400 LINE_INVALID`.
  - **`taxable` is read-only:** on a line PATCH or a price-book item it comes back in `rejectedFields`, and `Taxable__c` is derived (RETAIL = ticked).
  - A price-book item takes `taxCategory`, and a line snapshots it.
  - `GET /service/estimates/{id}` returns each line's **effective** category in `totals.lineTotals[].taxCategory` (+ `taxRate`).
  - Each `totals.lineTotals[]` row also carries **`laborPart`** / **`materialPart`** (2026-12-11, D-072 am. 21): the line's share of the labor and material subtotals. Labor → (`lineTotal`, 0); Material / Equipment Rental → (0, `lineTotal`); **Equipment** → qty × `Unit_Labor_Price__c` capped at `lineTotal`, and the rest; Fee → (0, 0). Draw the halves from these, never re-derive them.
  - **Issue** writes the effective category onto each line (frozen; the activity row keeps `frozenCategories`). **Void** restores them and reports `categoriesRestored` (plus a warning if it could not).
- `GET /service/tax-zones[?city=]` → `{ zones: [{ code, label, county, cityKey, countyOnly, rate }], configured, resolved? }`. These are the retail zones only, at today's rate. `resolved` is `{ matched, code, label, via: alias|city }` or `{ matched: false, reason, normalized }`.
- `POST /service/jobs/{id}/tax-zone` `{ zoneCode | null }` → `{ success, jobId, taxZone: { zoneCode, label, needed }, totals }`. `400 ZONE_CODE_REQUIRED | TAX_ZONE_UNKNOWN` (not one of the tenant's retail zones). It re-taxes the estimate unless the estimate is invoiced. Action `service.estimate.write`. **The only write path:** `PATCH /sf/job` naming either field is `400 TAX_ZONE_READ_ONLY`.
- **Invoice issue** refuses with `400 TAX_ZONE_REQUIRED` (`field: "Tax_Zone_Code__c"`) while the job's zone is blank. `GET /service/jobs/{id}/invoice` reports it as `issueBlocker.code`. The invoice's `Tax_Rate__c` is the zone's rate on the issue date, and the estimate is stamped with the same totals / rate / jurisdiction as it locks.
- **Documents** print `<Jurisdiction> (<rate>%)` under Total tax, even when the tax is $0.

### Errors
`400` `CUSTOMER_REQUIRED | CUSTOMER_INVALID | LINE_INVALID | ITEM_INVALID | ITEM_NOT_FOUND | NO_FIELDS | INVALID_BODY | TEMPLATE_REQUIRED | ESTIMATE_NO_CUSTOMER | NO_ESTIMATE | NO_LINES | DUE_DATE_INVALID | PAYMENT_INVALID | REASON_REQUIRED | TAX_ZONE_REQUIRED | TAX_ZONE_UNKNOWN | ZONE_CODE_REQUIRED`; `403` `ACTION_FORBIDDEN | NO_TENANT`; `404` `RECORD_NOT_FOUND | ROUTE_NOT_FOUND`; `409` `DUPLICATE_CANDIDATES | ESTIMATE_HAS_JOB | ESTIMATE_INVOICED | ITEM_CODE_IN_USE | ITEM_IN_USE | ITEM_NOT_ACTIVE | INVOICE_EXISTS | INVOICE_VOID`; `502` `SALESFORCE_ERROR` (`where` names the step, `message` carries Salesforce's text) `| ACTIVITY_READ_FAILED | STREET_VIEW_FAILED`.

## Service purchase orders (D-099) — `sundial-service-po`

Live since 2026-12-28, drafts only. The contract, with shapes, errors and activity events, is `docs/integrations/service-po-api.md`. Wire script: `scripts/wire-service-po-routes.ps1`.

## Dispatch board — service calls (D-072 amendment 4) — `sundial-service-board`

The board's backend (`docs/dispatch-board-design.md`). A service call is one tech × one appointment on a job; a multi-tech job is parallel calls. **Always fresh:** every read and every write goes to Salesforce directly — scheduling commits are on the always-fresh list, and a board that snaps a block back because the cache lagged is a board nobody trusts. **Optimistic concurrency:** mutations may carry `baseModstamp` (the `modstamp` the call was rendered with); a fresh read that disagrees is **409 `CALL_CONFLICT`** with the current `call` in the body and nothing written. Actions: `service.board.read`, `service.call.write` (tenant scope). After every write: activity row, cache rows stale, one Realtime broadcast (`tenant:{tenantId}:sundial_service:list`, event `board`, payload `{ kind:"call", action:"created|updated|cancelled", call, jobStatus }`), and — when `notifyCustomer: true` — a customer email with the window (SES; a text is the next increment now that `sundial-sms` exists), reported as `notified` / `detail` / `recipient` and never a reason to fail the write.

**Job status follows the calls (the only automation, all in `settleJobStatus`):** first call scheduled → job `New | Triaging | Remote Investigation | Ready to Schedule | Awaiting Parts` becomes `Scheduled`; a call `In Progress` → job `Scheduled` becomes `In Progress`; the last open call `Complete`/`No-Show` → job becomes `Awaiting Office Review`; the last open call cancelled → job `Scheduled` drops back to `Ready to Schedule`. Each transition is its own `job_updated` activity row (`via: "dispatch"`).

- `GET /service/board?from=<iso>&to=<iso>[&techId=]` → `{ window, techs:[{id,name,level}], techsSource, calls:[BoardCall], unscheduled:[TrayJob], unscheduledCalls:[BoardCall], defaults:{callMinutes,timeZone} }`. **`unscheduledCalls` (2026-09-15)** = calls with `Status__c = Unscheduled` — created "schedule later", each its own tray card (with its tech if one was picked); a job that has one is left out of `unscheduled` so it is not in the tray twice. Dropping such a card schedules THAT call (PATCH with `start`), keeping its notes and tech. Window capped at 42 days — the portal's month view is a fixed 6×7 grid (`400 WINDOW_TOO_WIDE`). **Cancelled calls are not in `calls`** (2026-10-01, Harmon — they were covering live calls in the same window); they stay on the job page's calls list and in the activity. **Techs** (2026-09-30): once any active `Sundial_User__c` of the tenant has `Dispatch_Board__c` ticked, the columns are exactly the ticked users in `Dispatch_Order__c` (blank after the numbered, then by last name) and `techsSource` is `"dispatch-board"` — the access level and department stop mattering, so an Admin field manager stays a column, an office worker in the Service department comes off, and a placeholder user for outside subcontractors can be one (set in Settings → Manage users). While nobody is ticked (or the fields are not deployed — the Lambda falls back), the old rule holds: active users with `Access_Level__c = Technician` or `Default_Department__c = Service` (`"technicians"`), else every active user (`"all-users"`, the portal shows a banner). The same list feeds the phone's Schedule, the payroll report and the map. **Tray** = jobs whose status is one of the five unscheduled statuses, emergencies first then by age, 200 max. `BoardCall` = `{ id, number, jobId, jobNumber, jobStatus, customerId, customerName, address, phone, customerEmail, issueDescription, remoteDiagnosis, paymentStatus, invoiceStatus, invoiceState, priority, serviceType, billToType, techId, techName, visitType, subType, start, end, status, cancelReason, actualStart, actualEnd, durationMinutes, workNotes, privateNotes, billable, billableHours, billRate, createdAt, modstamp }`. `TrayJob` = `{ jobId, jobNumber, status, priority, serviceType, customerId, customerName, address, phone, customerEmail, issue, estimateTotal, ageDays, defaultDurationMin }`. **`customerEmail` (2026-10-09, the tray search)** on every `BoardCall` and `TrayJob`: the job's `Primary_Email_at_Creation__c`, else the customer's current `Primary_Email__c` (`jobEmail()`; read through `Sundial_Service_Job__r.Sundial_Customer__r` / `Sundial_Customer__r` in the same query, no extra call), else `null`; always `null` on an event. **The card's border + hover card (2026-09-23):** `issueDescription` / `paymentStatus` are the job's; `invoiceStatus` is the job's live (non-void) `Sundial_Service_Invoice__c.Status__c`, looked up once per board read for the jobs in the window (a broadcast of one call carries `null`); `invoiceState` = `invoiceStateFor()` — `paid` (job Paid / Payment_Status Paid / invoice Paid) · `sent` (invoice Sent / Partially Paid) · `invoiced` (invoice Issued / Draft, or job Status Invoiced) · `not_invoiced`. The portal paints the border red / amber / amber / green. **`remoteDiagnosis` (2026-10-16)** on every call in `calls` and `unscheduledCalls`: the job's `Initial_Remote_Diagnosis__c`, `null` when blank, always `null` on an event; saved through the job's own write (`PATCH /sf/job/{id}`), no board route.
- `GET /service/jobs/{id}/calls` → `{ jobId, jobStatus, geocode: { lat, lng, status } | null, calls, techs, defaults }` (the job page's card). Every call (here and on the board) carries `clockLog: { intervals: [{ kind: "en_route" | "on_site", in, arrived, out, gps: { in, arrived, out } }], geofenceVerified }` (2026-09-19) — the live intervals with the phone's GPS at each tap, so the office sees where the tech clocked; removed intervals stay in `GET /service/calls/{id}/clock`.
- `POST /service/events` `{ name, details?, start, end?, techIds: [ids], untilDate?, repeat? }` (`service.call.write`, 2026-10-01; range 2026-10-05) → **201** `{ calls: [BoardCall], failures: [{ techId, techName, start?, message }], days }`. **A range:** with `untilDate` (`YYYY-MM-DD`, inclusive) the same local wall-clock window is created on every matching day from the start's date through it — `repeat` `"daily"` (default) | `"weekdays"` (Mon–Fri) | `"weekly"` (the start's weekday) — ONE call per tech per day (`lambdas/sundial-service-board/events.js` `eventOccurrences`, DST-safe, at most 66 days per tech); the tech is notified once, about the first day ("Event · PTO (5 days)"). `400 REPEAT_INVALID | UNTIL_INVALID | UNTIL_BEFORE_START | TOO_MANY | NO_DATES`. **An event on the board** — a meeting, a training, a warehouse day: one `Sundial_Service_Call__c` per tech with `Visit_Type__c = Event`, no job, `Event_Name__c` / `Event_Details__c` (package `salesforce/service-events-2026-10-01`), `Status__c = Scheduled`. `end` defaults to `start` + the default call length. Each tech is notified like any call (`schedule/scheduled`, "Event · name"); no customer, so no email. `BoardCall` carries `isEvent`, `eventName`, `eventDetails`, and — so every card, list and report shows it without a special case — `jobNumber: "Event"`, `customerName: <the name>`, `issueDescription: <the details>`, `jobId: null`. The phone's clock, the board's moves / cancel / unschedule, and the clock correction all work on it; the checklist gate does not apply (`checklist.complete` is always true); photos, the summary and the job routes refuse (`NO_JOB`). **Payroll and the timecard** show it as a job called `Event` whose customer is the event's name (`day.js` `callSubject`). `400 NAME_REQUIRED | START_REQUIRED | WINDOW_INVALID | TECH_REQUIRED | TECH_INVALID`. Before the package deploys the Lambda strips the two fields from every SELECT (one refusal, then remembered) and this route fails on the picklist. Wired by `wire-service-board-routes.ps1`.
- `POST /service/jobs/{id}/calls` `{ techId, start, end?, subType?, privateNotes?, notifyCustomer?, unscheduled? }` → **201** `{ call, jobStatus, jobStatusChanged, notified, detail, recipient }`. `end` defaults to `start` + 120 min. **Times snap to the quarter hour** (2026-10-09, `snapToSlot`): a `start` / `end` off a 15-minute boundary is rounded to the NEAREST one (`:07` → `:00`, `:08` → `:15`, `:07:30` → `:15`) before the write — here, on `PATCH /service/calls/{id}` and on `POST /service/events`. The portal never sends one; a hand-typed `:07` never reaches Salesforce. The `end > start` check runs after rounding. `400` `TECH_REQUIRED | TECH_INVALID | START_REQUIRED | WINDOW_INVALID`; `409 JOB_CLOSED` when the job is Invoiced / Paid / Closed. Creates `Sundial_Service_Call__c` with `Visit_Type__c = Service`, `Status__c = Scheduled`, `Client__c` from the token. **`unscheduled: true`** (or simply no `start`) creates the call with `Status__c = Unscheduled`, tech optional, no window, no email, no job-status change — it waits in the dispatch tray.
- `PATCH /service/calls/{id}` `{ start?, end?, techId?, status?, subType?, workNotes?, privateNotes?, notifyCustomer?, baseModstamp? }` → `{ call, changed:[fields], jobStatusChanged, notified, detail }`; `{ unchanged: true }` when nothing differed. Moving (start / end / techId) a call that is `In Progress` or `Complete` is **409 `CALL_ALREADY_STARTED`**. **`end` alone is a resize** (the board's drag-to-resize sends `{ end, baseModstamp }`): only `Scheduled_End__c` is written — the start, the tech and the status stay; `start` alone keeps the stored end. An end at or before the start (after the quarter-hour snap) is **400 `WINDOW_INVALID`** and nothing is written. Only the times sent are snapped; a stored off-grid value is never rewritten as a side effect. `status` accepts `Scheduled | En Route | In Progress | Complete | No-Show` — `Cancelled` is refused (`400 USE_CANCEL`) so a reason is always recorded. `In Progress` on a `Complete` / `No-Show` call is a **re-open** (2026-09-30: the board card keeps its progress buttons after completion) — a new clock interval opens and the job settles by the `reopened` rule (Awaiting Office Review → In Progress); `Scheduled` on such a call puts it back on the board untouched. Giving an **Unscheduled** call a `start` moves it to `Scheduled` (default length, `TECH_REQUIRED` if it still has no tech, job settles to Scheduled, customer email kind "scheduled"); any other status on a call with no start is `400 CALL_NOT_SCHEDULED`. Marking `In Progress` / `Complete` / `No-Show` by hand moves **the same clock log the phone writes** (2026-09-17): `In Progress` opens an `on_site` interval at now unless one is open, `Complete` and `No-Show` close the open one, and `Actual_Start__c` / `Actual_End__c` / `Duration_Minutes__c` are derived from the log (a never-clocked call marked Complete still gets `Actual_End__c = now`). Activity `service_call_updated` with `fields: { Field: { from, to } }`.
- `POST /service/calls/{id}/cancel` `{ reason, notifyCustomer?, baseModstamp? }` → `{ call, jobStatusChanged, notified }`; `400 REASON_REQUIRED`; `409 CALL_ALREADY_COMPLETE`; a second cancel is `200 { alreadyCancelled: true }`. Activity `service_call_cancelled`.
- `POST /service/calls/{id}/unschedule` `{ baseModstamp? }` → `{ call, changed, jobStatusChanged }` (2026-09-29). Takes a Scheduled / En Route call OFF the schedule: `Scheduled_Start__c` / `Scheduled_End__c` cleared, `Status__c = Unscheduled`, tech kept — it is its own dashed card in the tray again and a drop re-schedules it. Not a cancel (no reason, nothing closes). The job settles like a cancel (its last open call gone → `Ready to Schedule`); the tech hears `schedule/reassigned_away`. `409 CALL_ALREADY_STARTED` (In Progress / Complete), `409 CALL_CLOSED` (Cancelled / No-Show), `409 CALL_CONFLICT` on a stale stamp; already Unscheduled is `200 { alreadyUnscheduled: true }`. Activity `service_call_updated` with `details.unscheduled = true`. Portal: drag a board block onto the Unscheduled tray, or **Remove from schedule** on the call card.
- **Time corrections (2026-09-17)** — the phone appends to `Clock_Intervals__c`, the office corrects here; the log is never edited by hand and nothing is ever lost from it.
  - `GET /service/calls/{id}/clock` (`service.board.read`) → `{ call: TechCall, log: [{ index, in, arrived, out, kind, minutes, gps:{in,arrived,out}, fromPhone, added, removed, corrections:[{ at, by:{id,name}, reason, from:{in,arrived,out} }] }], timeZone, serverTime }`. Every row of the log, **numbered** (`index`), removed rows included (flagged `removed: { at, by, reason }`). `fromPhone` = the row carries a tap's event id.
  - `POST /service/calls/{id}/clock` (`service.call.write`) `{ reason, intervals: [ { index, in, arrived?, out } | { in, arrived?, out, kind? } ], complete?, baseModstamp? }` → `{ call, log, changes:{ corrected:[{index,from,to}], added, removed }, jobStatusChanged, laborFromClock }`. The body is **the office's version of the live rows**: a row with `index` edits that interval (only `in` / `arrived` / `out` may change — GPS and the tap's ids stay), a row without one is a new interval (`kind` defaults to `on_site`, must be closed), and a live interval left out is **removed** (kept in the JSON with a `removed` stamp; counts for nothing afterwards, but its event ids still make a replayed tap a duplicate). Nothing reopens: a closed interval stays closed (`400 NO_REOPEN`), an open one may stay open only as the latest row (`400 OPEN_NOT_LAST`). Rules: `reason` required (`400 REASON_REQUIRED`), times not in the future (`400 TIME_FUTURE`, 5-min grace), `in < out`, `arrived` inside the interval (`400 ORDER_INVALID`), no overlap (`400 OVERLAP`), `400 INDEX_INVALID | INDEX_DUPLICATE | TIME_INVALID | IN_REQUIRED | OUT_REQUIRED`. Every changed row gets a `corrections[]` entry (who / when / why / the previous times); an added row an `added` stamp. Then `Actual_Start__c` / `Actual_End__c` / `Duration_Minutes__c` are **re-derived from the log** — end + duration only when the call is Complete (an In Progress call whose open interval is closed is *paused*, not finished). `complete: true` closes the job's loop: the call goes `Complete` (`409 CALL_STATE` unless Scheduled / En Route / In Progress; `400 STILL_OPEN` while an interval is open; `400 NO_CLOCK` with no clocked time — use the status menu for those) and the job settles as usual. An `En Route` call whose drive is closed off without an arrival goes back to `Scheduled`. Same rows back → `200 { unchanged: true }`, nothing written. `409 CALL_CONFLICT | CALL_CANCELLED | CALL_NOT_SCHEDULED`. Activity `service_call_clock` (`via: "dispatch"`, `reason`, counts, the three fields old → new). `laborFromClock: true` means the call is billable with hours taken from the clock, so the job's Labor billing card must be re-saved for its `Source = Time` line to follow the correction.
- Errors: `404 RECORD_NOT_FOUND | ROUTE_NOT_FOUND` (cross-tenant ids look like missing ones); `403 ACTION_FORBIDDEN | NO_TENANT`; `502 SALESFORCE_ERROR`.

Wire script: `scripts/wire-service-board-routes.ps1` (adds `/service/board`, `/service/jobs/{id}/calls`, `/service/calls/{id}`, `/service/calls/{id}/cancel`, `/service/calls/{id}/unschedule`, `/service/calls/{id}/clock`; invoke permission `apigw-service-board` on `…/*/*/service/*`).

### The office's card on file (D-072 amendment 11, 2026-09-28) — `stripe.js` in `sundial-service-estimate`

- `GET /service/jobs/{id}/card` (`service.invoice.write`) → `{ jobId, configured, mode: test|live, cardOnFile, card:{ brand, last4, expMonth, expYear }|null, stripeError, billToType, customerPays, payer: { id, name }|null, payerRecordMissing, owed, owedBasis: invoice|estimate, invoice:{ id, number, status, balance }|null, estimateTotal, customerUrl, customerEmail, customerPhone, sendDefaults: { email, phone, source: billTo|customer, name }, phoneOptions: [{ phone, label, whose: billTo|customer|coOwner|alternate|snapshot }] }`. **`sendDefaults` / `phoneOptions` (D-072 am. 22, 2026-12-15)** feed the card's Text / Email link box: the prefill is the payer's number and email (the homeowner's, then the job's snapshot, only when the homeowner pays); the dropdown lists the payer's phone ("Bill To: {name}"), the homeowner's primary and secondary, the co-owner's, the alternate contact's and the job's snapshot, E.164, only numbers that can take a text, a repeated number once. `customerPhone` never carries a placeholder. **The card belongs to WHOEVER PAYS (D-072 am. 18, 2026-11-19):** `payer` is the payer record (`lib/bill-to.js` `payerCustomerIdOf` — the homeowner for Bill To = Customer, `Bill_To_Customer__c` for Partner / Other); `customerPays` = the homeowner is the payer; `payerRecordMissing` = a Partner / Other job that names its payer by name only (no record to keep a card on — every card route below answers `409 PAYER_RECORD_REQUIRED` until the office picks the payer in Bill To; the homeowner's card is never the fallback). `customerEmail` / `customerPhone` are the payer's. The card is read live from Stripe (the payer's default payment method); the job's `Customer_Card_on_File__c` is corrected to match. `owed` = the live invoice's balance, else the estimate total less deposits taken. `customerUrl` = the estimate's public page, its token minted here if it never was.
- `POST /service/jobs/{id}/card-session` (`service.invoice.write`) → `{ url, mode }` — a Stripe Checkout Session in **setup** mode on the PAYER's Stripe customer (created if needed, remembered on the payer record's `Stripe_Customer_Id__c`; a company payer by its company name), `success_url` back to the job page with `?card=saved`. The office opens `url` in a new tab and types the card; Stripe's `checkout.session.completed` (kind `office_setup`) sets the default card and the job flag. `409 PAYER_RECORD_REQUIRED | NO_CUSTOMER`; `503 STRIPE_NOT_CONFIGURED | PUBLIC_URL_NOT_SET`.
- `POST /service/jobs/{id}/card-link` `{ via: sms|email, toPhone?, to? }` (`service.invoice.write`) → `{ via, to, url }` — texts (through `lib/sms-send.js`, from the tenant's Sundial number, on the job's conversation; the activity row records `to`) or emails the customer the estimate page with "Keep a card on file" wording. **The send box (D-072 am. 22, 2026-12-15):** SMS takes the typed number as `toPhone` (the estimate box's name; `to` still accepted) and it wins; a typed number that cannot take a text (not 10 digits, area code / exchange starting 0 or 1, one digit ten times — `lib/twilio.js` `isTextablePhone`) is **`400 RECIPIENT_INVALID`**. Nothing typed → the payer's phone, the job's snapshot only when the homeowner pays; a placeholder on file (000-000-0000) counts as none → **`409 NO_PHONE`**, nothing sent. Email: a typed `to` that is not an email is `400 RECIPIENT_INVALID`. `409 NO_PHONE | NO_EMAIL | NO_ESTIMATE_LINK | PAYER_RECORD_REQUIRED`; `503 SMS_NOT_WIRED | EMAIL_NOT_WIRED`.
- `POST /service/jobs/{id}/charge` `{ amount, note? }` (**`service.card.charge` — tenant scope AND Admin / Executive**) → `{ ok, status, amount, type: Deposit|Payment, paymentId, paymentIntentId, pending?, invoice, payments, jobStatus, paymentStatus }`. Off-session on the default card, capped at `owed`: with a live invoice the row is a Payment on it (settleMoney); without one it is a Deposit on the job (the invoice adopts it at issue). Pending row first, then confirm. `400 AMOUNT_INVALID | NO_CARD | STRIPE_NOT_CONFIGURED`; `409 AMOUNT_TOO_HIGH { owed } | NOTHING_DUE | CHARGE_PENDING | PAYER_RECORD_REQUIRED | INVOICE_VOID`; `402` + Stripe's decline code and words. The receipt email goes to the payer.
- **Also changed:** `POST /service/invoices/{id}/charge` now needs `service.card.charge` too, and `chargeCard: true` on `POST /service/jobs/{id}/invoice` was honoured only for an Admin / Executive (anyone else got the invoice issued with `charge.code = FORBIDDEN` and a warning) — **since 2026-10-19 it is honoured for nobody: issuing never charges.** The invoice email and PDF carry a **Pay online** link (the estimate page) while the customer owes money; the estimate email says a card can be kept on that page until one is; the public page offers "Keep a card on file" as soon as a job exists (not only after approval).
- **Whose address the customer link uses (D-078, 2026-09-29).** `SERVICE_PUBLIC_BASE_URL` is the **primary tenant's** customer-page origin. For any other tenant every customer link this Lambda builds — the estimate / pay / card link, the job report, Stripe's return URLs, the Service Club join / booking / manage links — uses `publicUrl` (else `portalUrl`) from its own `sundial/brand` block. With neither: `card-session` → `503 PORTAL_URL_NOT_CONFIGURED`, `card-link` → `409 PORTAL_URL_NOT_CONFIGURED`, `customerUrl` / `publicUrl` are `null`, an estimate or report send is recorded with `deliveryDetail` naming `PORTAL_URL_NOT_CONFIGURED` and nothing is emailed or texted, and the club's join / booking answer their existing "isn't set up yet" 503. The primary tenant's codes and messages are unchanged (`PUBLIC_URL_NOT_SET`, `NO_ESTIMATE_LINK`). `sundial-service-public`'s Checkout return URLs follow the same rule.
- Wire script: `scripts/wire-service-estimate-routes.ps1` (re-run; idempotent).

## The technician app (D-072 amendment 7) — `sundial-service-board` `tech.js` (+ one route in `sundial-service-estimate`)

The routes behind the portal's `/tech` app (`docs/pwa-architecture.md`). All need action **`service.tech.self`** — the ONLY action a Technician login (scope `tech`) has; tenant scope has it too and may act for any tech (`techId=` on the day; any call). A call that is not the caller's is a **404**, never a 403. Every write: activity row (`service_call_clock | service_call_note | service_call_photo`), call cache stale, one board broadcast (`via: "tech"`) so open dispatch boards patch themselves.

- `GET /service/tech/day?date=YYYY-MM-DD[&techId=]` → `{ date, timeZone, window, tech:{id,name}, calls:[TechCall], unscheduled:[TechCall], activeCallId, serverTime }`. `date` is in `SERVICE_TIMEZONE` (default today); `calls` = the tech's calls starting that day **plus** any En Route / In Progress call of theirs on any date; `unscheduled` = their calls with no window. `TechCall` = `BoardCall` + `{ issue, email, estimateId, geocode:{lat,lng,status}|null, geofenceVerified, photosCount, clock:{ state: idle|en_route|on_site, since, openSince, minutes, intervals }, intervals:[…], checklist:{ key, title, items:[{ key, label, required, auto, done, at, by }], missing:[keys], complete } }`. `400 DATE_INVALID`; `403 NO_TECH_USER` when the login has no active `Sundial_User__c`.
- `GET /service/tech/calls/{id}` → `{ call:TechCall, otherTechs:[{ id, techId, techName, status, start, end, isMe }], photos:[{ key, fileName, publicUrl, size, lastModified }], estimate:{ id, number, status, total, subtotal, lines:[{ id, description, kind, quantity, unitPrice, lineTotal, stage, addedByThisCall }] }|null, geofenceMeters, serverTime }`.
- `POST /service/tech/calls/{id}/status` `{ status: En Route | In Progress | Complete | No-Show, at?, gps?:{lat,lng,accuracy}, eventId?, textCustomer?, message?, note?, override? }` → `{ call, jobStatus, jobStatusChanged, closedOthers:[{id,status}], text?:{ sent, to | reason: NO_PHONE|SKIPPED|NOT_CONFIGURED|SEND_FAILED, detail }, geofence?:{ verified, distanceMeters, against: job|shop|null } }`. The clock engine is documented in `docs/pwa-architecture.md`: En Route opens an `en_route` interval and closes the tech's other clocks (+ the "on my way" text via `lib/sms-send.js`); In Progress arrives / opens `on_site` (+ geofence tag; job → In Progress, or a Complete call reopens with a new interval and the job goes Awaiting Office Review → In Progress); Complete runs the checklist gate then closes (`Actual_End__c`, `Duration_Minutes__c` = the sum of intervals); No-Show needs `note`. `at` defaults to now and must not be in the future, older than 7 days, or before the call's last clock event (`400 AT_INVALID | AT_FUTURE | AT_TOO_OLD | AT_OUT_OF_ORDER`); a repeated `eventId` is `200 { duplicate: true }`. `409 CALL_CANCELLED | CALL_NOT_SCHEDULED | CALL_STATE | CALL_NOT_STARTED | CHECKLIST_INCOMPLETE { missing, checklist } | CLOCKED_IN_ELSEWHERE { other: { id, number, jobId, jobNumber, customerName }, message }`; `400 STATUS_INVALID | TECH_REQUIRED | NOTE_REQUIRED`. **`CLOCKED_IN_ELSEWHERE` (Harmon, 2026-09-30 — a block, not a warning):** En Route and In Progress are refused while the tech has ANOTHER call `In Progress` with an open clock interval; that call must be Complete first (the office can also close its clock from the board). A call the tech is merely en route to (never arrived) does not block — leaving for a different job still closes that clock and puts the call back to Scheduled. `GET /service/tech/calls/{id}` carries the same blocker as `onTheClock` (or `null`) so the phone greys the two buttons before the tap.
- `POST /service/tech/calls/{id}/notes` `{ body, private?, at?, eventId? }` → `{ call }` — appends one stamped entry (`── Name · date`) to `Work_Notes__c` or `Private_Notes__c`; never edits what is there. `400 EMPTY_NOTE`; a repeated `eventId` is `{ duplicate: true }`.
- `POST /service/tech/calls/{id}/checklist` `{ key, done, at? }` → `{ checklist }`. `400 ITEM_INVALID | ITEM_AUTOMATIC` (work notes / photos tick themselves).
- `POST /service/tech/calls/{id}/photos` `{ fileName, contentType (image/*), size? }` → `{ uploadUrl, key, publicUrl, expiresIn }` — a 5-minute presigned PUT into `SUNDIAL/{jobId}/photos/{callId}/{stamp}-{name}`. `400 NOT_AN_IMAGE | TOO_LARGE (25 MB) | NO_JOB`.
- `POST /service/tech/calls/{id}/photos/confirm` `{ key, size?, contentType?, caption? }` → `{ photosCount, photos, checklist }` — registers the `sundial_file_metadata` row on the **job** (`category: photo`, `subfolder: photos/{callId}`; idempotent on the key) and sets `Photos_Count__c` from the S3 listing. `400 KEY_INVALID` for a key outside the call's folder.
- `GET /service/tech/calls/{id}/photos` → `{ photos, photosCount }`.
- `POST /service/tech/jobs/{id}/summary` `{ summary }` (`service.tech.self`, 2026-09-30) → `{ success, unchanged?, summary }`. The job's **Summary of work** (`Customer_Summary__c` — the same field the office edits on the job page; printed on the invoice and the customer report), written from the phone. A tech may write it on a job they have a non-cancelled call on (else 404); an office login on any job. Empty clears it. Activity `job_updated` with `via: "tech"`.
- `GET /service/tech/price-book?q=` → `{ q, items:[{ id, name, code, kind, category, description, unit, defaultQuantity, price, taxable }] }` — active items, name / code / description contains `q`, 25 max.
- `POST /service/tech/calls/{id}/estimate-lines` (**estimate Lambda**) `{ lines:[ { priceBookItemId, quantity? } | { description, kind, unitPrice, quantity? } ] }` → **201** `{ estimateId, lines:[{ id, description, kind, quantity, unitPrice, lineTotal, stage, addedByThisCall }], problems, totals }`. Every line lands **Proposed**, `Source__c = Field`, `Added_By_Service_Call__c` = the call, appended after the office's lines, totals recomputed; `stage` / `source` in the body are ignored. `409 CALL_CANCELLED | NO_ESTIMATE | ESTIMATE_INVOICED`; `400 LINE_INVALID { problems }`.
- **Read-only, tenant-wide (2026-09-16; action `service.tech.read`, which a tech and the office hold):** a tech at a house needs the customer's history and any job's estimate, assigned or not.
  - `GET /service/tech/jobs?q=&status=` → `{ q, status, jobs:[{ id, number, status, priority, serviceType, jobType, customerId, customerName, address, phone, email, issue, summary, estimateId, estimateTotal, billToType, paymentStatus, createdAt }] }` — open jobs (not Closed / Cancelled / Paid) newest first, 50 max; `q` searches number / customer / address / phone / email / partner reference (every word in some field, or the whole term as a phone number by digits — `tech.js searchWhere`, 2026-10-07) and then includes closed ones; `status` filters exactly.
  - `GET /service/tech/jobs/{id}` → `{ job, calls:[BoardCall + isMine], estimate:{ …summary, lines } | null }`.
  - `GET /service/tech/estimates?q=&status=` → `{ estimates:[{ id, number, status, version, customerId, customerName, address, phone, jobId, subtotal, discount, tax, total, deposit, sentAt, approvedAt, createdAt }] }` — never templates. `GET /service/tech/estimates/{id}` → `{ estimate: { …, lines } }` (a template id is a 404).
  - `GET /service/tech/customers?q=` → `{ customers:[{ id, name, firstName, lastName, address, phone, email, projectTypes, createdAt }] }` (newest 50 without a search; `q` on name / street / phone / email). `GET /service/tech/customers/{id}` → `{ customer, jobs, estimates }`.
  - The job's Communications for a tech: `GET /service/jobs/{id}/sms` and `GET /service/jobs/{id}/activity` now accept `service.tech.read` alongside `service.estimate.write`; `POST /service/jobs/{id}/sms` (`service.sms.send`) is open to a tech too. Team notes go browser-direct under RLS — `sql/sundial_access_p10_tech_scope.sql` teaches the policies the `tech` scope (job / estimate / customer tenant-wide; a tech is staff for mentions). `GET /sf/users` (the @-mention list) serves a tech the tenant directory.
- Wire script: `scripts/wire-service-tech-routes.ps1`.

### The day clock, the techs' locations, payroll (D-076, 2026-09-28) — `day.js`

- `GET /service/tech/day` now also returns **`day`**: `{ state: none|open|closed, id, date, start, end, startKind: Warehouse|Call|Other, startCallId, note, minutes }` — the tech's day clock for that date (`minutes` counts up while open).
- `POST /service/tech/day/start` `{ at?, gps?, eventId?, kind?: Warehouse|Other, techId? }` → `{ day, reopened? | alreadyStarted? | duplicate? }`. Opens the row for the local day of `at` (`Day_Key__c`); a second start on an open day is `alreadyStarted`; a start on a closed day reopens it. **A call clock-in (`POST …/calls/{id}/status` En Route / In Progress) starts the day by itself** when none is open — `Start_Kind__c = Call`, `Start_Call__c` — and the status response carries `day` when it did.
- `POST /service/tech/day/end` `{ at?, gps?, eventId?, note?, date?, techId? }` → `{ day, outsideMinutes }`. Ends today's day, or (no `date`) the most recent open one — a tap after midnight closes yesterday. **`409 DAY_CALL_OPEN { callId, callNumber, jobNumber }`** while any of the tech's calls has an open clock interval; `409 DAY_NOT_STARTED` with nothing to end; `alreadyEnded` on a repeat; `400 AT_OUT_OF_ORDER` before the start. `note` is the tech's word on the hours outside calls; `Outside_Minutes__c` is stored on the row at close.
- `POST /service/tech/day/note` `{ note, date?, at?, eventId?, techId? }` → `{ day }` — rewrites the day's note (latest wins; the log keeps every version). `400 NOTE_REQUIRED`; `409 DAY_NOT_STARTED`.
- `GET /service/techs/locations` (**`service.board.read`**) → `{ techs:[{ id, name, location:{ lat, lng, at, kind: en_route|clock_in|clock_out|day_start|day_end, callId, callNumber, jobId, jobNumber, customer, address }|null, onCall:{ callId, callNumber, jobId, jobNumber, customer, status }|null, dayOpen:{ since, date }|null }], serverTime }` — each tech's newest GPS-bearing clock event in the last 14 days. Last clocked, not live.
- `GET /service/payroll?week=YYYY-MM-DD[&techId=]` (**`service.payroll.read` — tenant scope AND Access Level Admin / Executive; 403 for a Manager**) → `{ week:{ monday, sunday, dates, from, to }, timeZone, techs:[{ tech:{id,name}, jobs:[{ jobId, jobNumber, customer, address, minutes, hours, calls }], days:[{ date, start, end, open, startKind, note, flag: no_day_clock|no_clock_out|null, callMinutes, outsideMinutes, spanMinutes }], totals:{ callMinutes, outsideMinutes, totalMinutes, callHours, outsideHours, totalHours }, notes:[{date,note}] }], totals, generatedAt }`. `week` is any date in the Mon–Sun week (default: this week); computed live from `Clock_Intervals__c` + the day rows — see D-076 for the arithmetic. `400 WEEK_INVALID | TECH_INVALID`.
- **The Payroll tab's fixes (2026-10-12, Harmon).** The report's job rows gain `callDetails:[{ id, number, date, in, out, open, status, minutes, corrected }]` (the tech's calls on that job in the week, oldest first) and every day row gains `corrected` + `correction:{ at, by:{id,name}, reason, from:{start,end} }|null` (the office's latest fix of that day's clock).
  - `POST /service/payroll/day` `{ techId, date, start, end, reason }` (**`service.payroll.write`** — tenant scope AND Admin / Executive) → `{ success, unchanged, from:{start,end}, to:{start,end}, day }`. Sets the tech's day clock-in / clock-out for `date` (YYYY-MM-DD): a `correction` entry on the day's append-only `Day_Log__c` (who / when / why / what it was; the phone's taps stay), `Day_Start__c` / `Day_End__c` / `Status__c` follow it, a day with no row is created (`Start_Kind__c = Other`), `Outside_Minutes__c` is restored for the closed day — and Time Outside Calls recomputes from the corrected span on every report. `end` may be null only for today. `400 TECH_INVALID | DATE_INVALID | DATE_FUTURE | REASON_REQUIRED | START_REQUIRED | START_NOT_ON_DAY | END_REQUIRED | END_BEFORE_START | END_FUTURE | DAY_TOO_LONG`, `404 TECH_NOT_FOUND`. (The morning's weekly `PUT`/`DELETE /service/payroll/outside` lasted one afternoon — Harmon wanted the day right, not the week patched — and is gone; `sql/2026-10-12_payroll_adjustments_drop.sql` removes its table.)
  - `GET /service/calls/{id}` (`service.board.read`) → `{ call: BoardCall }` — one call as the board sees it (the Fix time editor reads it for the modstamp). `404` when it is not the tenant's.
  - Wire script: `scripts/wire-payroll-fix-routes.ps1`.
- `GET /service/tech/schedule?date=YYYY-MM-DD` (**`service.tech.read`**, 2026-09-29) → `{ date, timeZone, window, techs:[{id,name}], calls:[{ id, number, jobId, jobNumber, customerName, address, techId, techName, start, end, status, priority, serviceType, isMine }], serverTime }` — EVERY tech's calls starting that day (Cancelled left out), read-only: the phone's Schedule tab. `400 DATE_INVALID`.
- `GET /service/tech/timecard?week=YYYY-MM-DD[&techId=]` (`service.tech.self`, 2026-09-29) → `{ week, timeZone, tech, days, jobs, totals, entries:[{ date, callId, callNumber, jobId, jobNumber, customer, address, in, out, open, kind, arrived, minutes, corrected }], serverTime }` — the caller's own Mon–Sun week as the payroll report computes it (`days` / `jobs` / `totals` are that report's rows for one tech) plus one line per clock interval; `corrected` marks an interval the office edited on the board. Read-only by design. `400 WEEK_INVALID`.
- Wire script: `scripts/wire-tech-day-routes.ps1`; the two 2026-09-29 routes are in `scripts/wire-service-tech-routes.ps1` (re-run; idempotent).

**A Complete call's notes roll up onto the job (2026-09-19, `sundial-service-board/job-notes.js`).** When a call becomes Complete — the tech's tap, the board's status menu, or a time correction with `complete` — its `Work_Notes__c` are copied onto the job's `Notes_for_Summary__c` and its `Private_Notes__c` onto `Notes_From_Service_Calls__c`, one block per call headed `— SC-00012 · Sep 18, 2026 · Larry Ng`. Editing a Complete call's notes (the board's PATCH, the tech's later note) REPLACES that call's block; emptied notes remove it; text the office typed ahead of the blocks is kept. Best-effort: never fails the tap; the job's cache is marked stale and a `job_updated` activity row carries `callNotesRolledUp`. Nothing reaches the job before completion.

**The tech app's reads gained (2026-09-19):** `remoteDiagnosis` (`Initial_Remote_Diagnosis__c`) and `streetViewUrl` (the job's cached Street View still) on `GET /service/tech/jobs/{id}` → `job` and on `GET /service/tech/calls/{id}` → `call`; `GET /service/tech/jobs/{id}/street-view` (`service.tech.read`, served by the ESTIMATE Lambda — same handler as the office's, refresh disabled) → `{ status: "ready", url } | { status: "none" | "no_address" | "unconfigured" }`; `GET /service/tech/customers?type=Solar|Roofing|Commercial|Service` filters on `Customer_Type__c` (multi-select INCLUDES; an unknown value is ignored, the answer echoes `type`), and each customer carries `customerType`.

**The customer's job report + receipt (2026-09-19, D-072 amendment 10, `report.js`).** `GET /service/jobs/{id}/report` (`service.estimate.write`) → `{ jobId, jobNumber, sections, receipt, intro, sectionCount, updatedAt, sentAt, sentCount, editedSinceSent, publicUrl, pdfUrl, partnerBilled, summary, photos: [{ key, fileName, publicUrl, size, lastModified, callId, callNumber, visitLabel }], invoice: { number, status, total, paid } | null }` — the saved sections plus every photo on the job to pick from. `PUT …/report` `{ sections: [{ id?, photoKey?, caption }], receipt?, intro? }` (`service.estimate.write`) → the state above; `400 REPORT_INVALID` (shape / caps), `400 PHOTO_NOT_ON_JOB` (a key outside `SUNDIAL/{jobId}/photos/`). `GET …/report/preview` → `{ html, title, sections, receipt }` (PREVIEW watermark). `POST …/report/send` `{ via?: "Email" | "SMS" | "Both", to?, toPhone?, message? }` (`service.estimate.send`) → `{ delivery: "email" | "sms" | "both" | "recorded", recipient, textedTo, deliveryDetail, …state }` — renders `SUNDIAL/{jobId}/job-report-{n}.pdf` (photos embedded — **shrunk for the page** since 2026-10-12: `lib/image-resize.js`, long edge ≤ 1,600 px, JPEG q80, the shrunk copy cached at `SUNDIAL/_cache/report-images/{jobId}/{sha1(key)[:16]}-1600.jpg` so a re-send never shrinks twice; ~2 s per phone photo. **`POST /service/jobs/{id}/report/prepare`** (`service.estimate.send`, 2026-10-12 evening) → `{ total, ready, pending, shrunk, done }` warms that cache in rounds of at most `PREPARE_BUDGET_MS` = 21 s — the portal's Send calls it until `done` ("Preparing photos 6 of 14…"), so a 20-photo report is three short requests and a quick send; the send's own fallback budget (`RESIZE_BUDGET_MS` = 16 s) still applies to anything not yet cached, after which a photo ≤ 3 MB is embedded as it is and a bigger one is left to the hosted page with a placeholder — a 12 MP photo report used to be a 50 MB PDF built in memory, which is what Harmon's "internal server error" / "timeout" were), emails the hosted link + the PDF (attached under 8 MB, linked above), texts the link through the SMS sender; `400 REPORT_EMPTY` with no sections and no Summary of work. **Public:** `GET /public/reports/{token}` (sundial-service-public, no auth) → `{ html, title, jobNumber, customerName, sentAt, pdfUrl, sections, receipt, paid }`; 404 unknown / malformed, 410 expired. The portal page is `/report/{token}`. *(Since 2026-11-05 the HCP-style **photo report** — below — exists beside this one; Harmon has both for a grace period, then this one is removed.)*

**The photo report (2026-11-05, D-072 amendment 17, `photo-report.js`).** Housecall Pro's photo report: a cover, then sections that each hold many of the job's photos. Stored in Supabase **`sundial_job_photo_reports`** (one row per job, service role only — `sql/2026-11-05_job_photo_reports.sql`), never on the job. The report:
`{ cover: { title ≤200, scope ≤4000, coverPhotoKey }, sections: [{ id, name ≤200, description ≤4000, layout: "list" | "grid", photos: [{ key, description ≤500 }] }] ≤60 sections, ≤300 photos, receipt: false }` — every key under `SUNDIAL/{jobId}/photos/` and a JPEG / PNG; a section with no photo, name or description is dropped; a photo may sit in several sections.
- `GET /service/jobs/{id}/photo-report` (`service.estimate.write`) → `{ jobId, jobNumber, report: { cover, sections, receipt } | null, updatedAt, sentAt, sentCount, editedSinceSent, publicUrl, pdfUrl, partnerBilled, summary, title, photos: [{ callId, callNumber, techName, label, photos: [{ key, fileName, publicUrl, thumbUrl, largeUrl, size, lastModified, callId, embeddable }] }], photoCount, missingPhotos, invoice, sendDefaults: { email, phone, source: "billTo" | "customer", name }, rendering: { renderId, kind, status } | null }`. `photos` = `GET /service/jobs/{id}/photos`'s groups (images only; `embeddable: false` for HEIC / GIF / WEBP — they cannot be picked); `largeUrl` = the 1,600 px cached copy when it exists. `missingPhotos` = picked photos since deleted from the job (dropped from every document). `sendDefaults` = the BILL-TO PARTY: the payer record's email / phone when someone other than the homeowner pays, else the job's customer (`lib/send-to.js`). `editedSinceSent` compares what is saved with what was sent.
- `PUT …/photo-report` `{ cover, sections, receipt, baseUpdatedAt? }` (`service.estimate.write`) → the state. Creates the row on first save, the Scope of Work starting as the job's `Customer_Summary__c` when the body sends none (then the report's own copy — never written back). `400 PHOTO_REPORT_INVALID` (shape / caps / a key outside the job's photos), `400 PHOTO_NOT_ON_JOB`, `400 PHOTO_NOT_EMBEDDABLE`, `409 PHOTO_REPORT_CHANGED` (a stale `baseUpdatedAt`, optional). Activity `job_updated` `details.report: "photo"`.
- `DELETE …/photo-report` (`service.estimate.write`) — start over: cover / sections / receipt cleared; the row, its token, last PDF, send count and the report AS SENT are kept, so a link already sent keeps showing what was sent.
- `GET …/photo-report/preview` → `{ html, title, sections, photos, receipt }`, PREVIEW watermark.
- `POST …/photo-report/prepare` (`service.estimate.send`) → `{ total, ready, pending, shrunk, failed: [{ key, reason }], done }` — puts every photo of the report in the SAME `SUNDIAL/_cache/report-images/` cache the job report uses (a JPEG shrunk to 1,600 px; a small JPEG or a PNG copied as it is; never the original touched), ~21 s a round. The portal calls it until `done`.
- `GET …/photo-report/pdf` (`service.estimate.write`) → **the PDF always contains every photo; there is no placeholder.** The request first prepares what is missing (≤ 12 s). Every photo cached and ≤ 60 photos → `200 { fileName, contentType, base64 }` (≤ 4 MB — the Lambda response cap) or `200 { fileName, contentType, url }` (bigger: stored at `sfsolproj/REPORTS/<client_sf_id>/<date>/photo-report-<jobId>-<id>.pdf`, the 7-day folder, a 15-minute signed link). Otherwise → **`202 { renderId, kind: "download", status: "queued" }`** and the background worker makes it. Nothing goes in the job's Files. `400 PHOTO_REPORT_EMPTY | PHOTO_NOT_EMBEDDABLE` (a photo whose bytes are not JPEG / PNG — named in `keys`).
- `POST …/photo-report/send` `{ via: "Email" | "SMS" | "Both", to?, toPhone?, message? }` (`service.estimate.send`). Recipients through `lib/send-to.js` (the box → the payer → the customer) BEFORE anything else: `400 RECIPIENT_REQUIRED | RECIPIENT_INVALID`. `400 PHOTO_REPORT_EMPTY` (no cover photo, title, scope or section photo), `409 PHOTO_REPORT_SENDING` (a send is already rendering). Same split as the download: `200 { success, delivery: "email" | "sms" | "both" | "recorded", recipient, textedTo, deliveryDetail, attached, pdfBytes, sentCount, sentAt, publicUrl, pdfUrl }` when it fits the request, else `202 { renderId, kind: "send" }`. **The email / text go out only once the PDF exists** (`SUNDIAL/{jobId}/photo-report-{n}.pdf`, a `sundial_file_metadata` row, category "Photo Report"). Email: HTML with link text — **"Click here for the report"** (the hosted page) and **"Download the PDF"** — never a bare URL in the HTML; the PDF attached when ≤ **20 MB** (SES v2 takes 40 MB a message; base64 adds a third), linked always. Text: `"<Company>: your photo report is ready: <link>"` through `lib/sms-send.js` into the job's thread. Mints / renews the token (365 days), stamps `sent_at`, `sent_count`, `sent_by_name` ("Prepared by") and `sent_report`. Activity `job_report_sent` `details.report: "photo"`. **Never stamps `Report_Sent_to_Customer__c`.**
- `GET …/photo-report/renders/{renderId}` (`service.estimate.write`) → `{ renderId, kind, status: "queued" | "running" | "done" | "failed", errorCode, progress: { total, ready } | null, createdAt, finishedAt }` + for a done download `{ fileName, url }` (signed, 15 min), for a done send the send's result above, for a failure `keys`. A render not finished in 20 minutes reads `failed` / `RENDER_LOST`. The portal polls it.
- **The background worker** (`{ task: "photo-report-render", renderId }`, the Lambda invoking itself — the sundial-reports CSV pattern; row in `sundial_job_photo_report_renders`): prepares what is left, hands itself on to a fresh invocation when < 60 s remain (≤ 12 hops), renders, and for a send delivers. Measured: 300 photos ≈ 160 MB PDF, < 1 s to draw, 450 MB peak; shrinking (~2 s a photo) is the slow part — ~120 photos per 300 s invocation.
- **The document** (`lib/photo-report-document.js` decides, `renderPhotoReportDocument` / `lib/photo-report-pdf.js` draw; the D-081 frame): header = brand + company name, **the customer's name and the service address when the customer pays (`Bill_To_Type__c` Customer / blank), the service address ONLY for any other payer type** (no payer name anywhere), meta box (Job, Service type, Sent), CONTACT US, footer. Title line **"Photo report for {service address}"** — on the cover, in the PDF's metadata and the file name. Cover: cover photo (full width, in proportion) → title → Scope of work → "Prepared by {sender} · {date}". Sections: name (heading), description (bold, one step up), then `list` (photo at 45 % with its words beside it; no words = full width) or `grid` (three across, no words). A blank leaves no trace. The PDF never splits a photo and never leaves a heading alone at a page's foot. Receipt only when ticked + a live invoice + the customer pays (`buildInvoiceModel`'s rows).
- **Public:** `GET /public/photo-reports/{token}` (sundial-service-public, no auth) → `{ html, title, jobNumber, customerName, sentAt, pdfUrl, paid }`, the report **as sent** (never the office's later edits), list photos from the 1,600 px copies and grid tiles from the thumbnails; 404 unknown / malformed / another tenant's job, 410 expired. The portal page is `/photo-report/{token}`.
- Wired by `wire-service-estimate-routes.ps1` (+ the 300 s timeout, no async retries, the self-invoke policy) and `wire-service-public-routes.ps1`.

**The job's photos + files (2026-09-18).** Photos live in ONE folder per job — `SUNDIAL/{jobId}/photos/{callId}/…` for the visits, `SUNDIAL/{jobId}/photos/…` for what the office adds — so every tech on the job sees every visit's photos and the office sees them all on the job page. `GET /service/jobs/{id}/photos` (`service.board.read`) and `GET /service/tech/jobs/{id}/photos` (`service.tech.read`) → `{ jobId, jobNumber, total, groups: [{ callId | null, callNumber, techName, start, label, photos: [{ key, fileName, publicUrl, size, lastModified, callId }] }] }` — the office's folder first, then visits newest first. `POST /service/jobs/{id}/photos` `{ fileName, contentType, size? }` (`files.job.upload`, images only, 25 MB) → `{ uploadUrl, key, publicUrl, expiresIn }` presigned straight under `photos/`; `POST …/photos/confirm` `{ key, contentType?, size?, caption? }` registers the `sundial_file_metadata` row (`category: photo`, `subfolder: photos`) and refuses a key inside a call's folder (`400 KEY_INVALID`). `GET /service/tech/jobs/{id}/files` (`service.tech.read`) → `{ files: [{ key, fileName, publicUrl, size, lastModified, source: "job" | "estimate" }] }` — the job's folder minus the photos, plus the estimate's folder (the sent PDFs); read-only. **Deleting a photo (2026-09-30):** `DELETE /service/jobs/{id}/photos?key=` (`files.job.delete`, tenant scope — any key under the job's `photos/`, a visit's or the office's) → `{ success, key, total, groups }`; `DELETE /service/tech/calls/{id}/photos?key=` (`service.tech.self`, only a key inside THAT call's folder, and only the call's own tech or an office login) → `{ success, key, photosCount, photos, checklist }`. Both remove the S3 object and its `sundial_file_metadata` row, recount the call's `Photos_Count__c` when the key is in a call's folder, and log `service_photo_deleted` (`details.key`, `callId`, `via`). `400 KEY_INVALID` for a key outside the folder, with `..`, or naming a call not on the job; `502 PHOTO_DELETE_FAILED` when S3 refused (nothing else was touched).

**Thumbnails (2026-10-22, D-072 amendment 15, `lib/photo-thumbs.js`).** Every photo in those responses (and `GET /service/tech/calls/{id}`'s / `…/photos`, and the confirm routes') carries **`thumbUrl`** — a public URL of a JPEG of at most **400 px on the long edge, quality 80**, at `SUNDIAL/_cache/photo-thumbs/{jobId}/{sha1(key)}-400.jpg` — or `null` until it exists (show the original then). `publicUrl` is always the untouched original. Thumbnails are made at upload by both photos/confirm routes (only when the Lambda has ≥ 1,024 MB) and by the backfill: **`POST /service/jobs/{id}/photos/thumbs`** (`files.job.upload`, office) → `{ success, jobId, total, made, copied, already, skipped, failed, remaining }` — works for ~20 s (`THUMB_BUDGET_MS`), call again while `remaining > 0`; non-JPEGs are `skipped` and keep no thumb. `scripts/backfill-photo-thumbs.mjs` does every job from a laptop.

## Customer texting (D-072 amendment 6) — `sundial-sms`

The Service module's SMS thread with the customer, behind the job page's **Communications** panel (`docs/integrations/sms-twilio.md`). Twilio underneath, never branded. Rows live in Supabase `sundial_sms_messages` (`sql/sundial_sms_messages.sql`; browser access revoked — the Lambda is the only reader). After every row change the Lambda broadcasts `tenant:{tenantId}:sundial_service_job:{jobId}`, event `sms`, payload `{ kind: sent|received|status, message }`, so an open job page updates without polling.
- `GET /service/jobs/{id}/sms` → `{ jobId, jobNumber, customerName, customerPhone, customerPhonePretty, fromNumber, fromNumberPretty, canSend, notConfiguredReason, messages:[{ id, direction: in|out, jobId, from, to, fromPretty, toPretty, body, media[{url,contentType}], status, errorCode, sentByName, at, updatedAt }] }` oldest first. `customerPhone` = the customer's CURRENT `Primary_Phone__c`, else the job's snapshot, as E.164. Action `service.estimate.write`.
- `POST /service/jobs/{id}/sms` `{ body (≤1600), to? }` → `{ success, message }` — sends through `lib/sms-send.js` (the shared sender the tech app's "on my way" text also uses) to Twilio from the tenant's number with a status callback, stores the row as `queued`. `400 EMPTY_BODY | BODY_TOO_LONG | NO_PHONE`; `503 SMS_NOT_CONFIGURED` (also a tenant with no number of its own that may not use the shared line — only the primary tenant and `defaultTenant` may, D-078); `502 SMS_SEND_FAILED` (the row is kept as `failed` with Twilio's error code, so the office sees it). Action **`service.sms.send`**.
- `GET /service/sms/unmatched` → `{ messages }` — inbound texts that could not be matched to a job (kept, never dropped). Action `service.estimate.write`.
- `POST /sms/inbound` — **Twilio's messaging webhook** (form-encoded; `From, To, Body, MessageSid, NumMedia, MediaUrlN`). The only gate is `X-Twilio-Signature` (HMAC-SHA1 over the exact URL + params with the auth token, constant-time compared; fails closed with no secret). Tenant = the number it was sent **to**; the job = **(1)** the job we last texted that number from, **(2)** the tenant's most recent open job whose phone snapshot matches (last ten digits), **(3)** the customer with that phone and their latest job — else stored with no job. Idempotent on `MessageSid`. Answers an empty TwiML `<Response/>` so Twilio sends no auto-reply.
- `POST /sms/status` — Twilio's per-message status callback (`MessageSid, MessageStatus, ErrorCode`), same signature gate; updates the row (`sent → delivered | undelivered | failed`) and broadcasts.
- Wire script: `scripts/wire-sms-routes.ps1`. Twilio console: the number's messaging webhook = `POST <SMS_WEBHOOK_BASE>/sms/inbound`.

## Change requests (D-098, 2026-12-21) — `sundial-notify` `requests.js`

"Request a change": a Super Admin sends words and an optional marked-up picture of a page to Constructive Operations. The body is the contract in `docs/sundial-template/CHANGE-REQUESTS.md` §4. The access rule is `lib/change-requests.js` `changeRequestRights()`: **create** = `Super_Admin__c`, whatever the access level; **read / message** = a Super Admin on their own tenant's requests, a reviewer (`CHANGE_REQUEST_REVIEWERS`) on every tenant's; **status** = reviewers only. Anyone else: `403 NOT_SUPER_ADMIN`; a Super Admin setting a status: `403 NOT_REVIEWER`; an unknown id or another tenant's: `404 REQUEST_NOT_FOUND`.

**`GET /auth/me`** carries the top-level key `changeRequests: { canCreate: boolean, canReview: boolean }`.

A **request** is `{ id, clientId, requesterId, requesterName, requesterLevel, text, status, path, route, recordType, recordId, hasImage, createdAt, updatedAt }`; the **detail** adds `{ marks, context, imageUrl, cleanImageUrl, messages: [{ id, authorId, authorName, body, imageUrl, createdAt }] }`. Statuses: `new | in_progress | question | done | declined`. **Every picture URL is a signed link that lasts 15 minutes** (null when there is no picture): re-read the request, never store the link.

- `POST /requests` `{ text, image?, cleanImage?, marks?, context }` → `201 { success, request: detail }`. `400`: `TEXT_REQUIRED | TEXT_TOO_LONG` (1–4,000), `MARKS_INVALID | TOO_MANY_MARKS` (50) `| MARKS_TOO_LARGE` (256 KB), `CONTEXT_INVALID | CONTEXT_TOO_LARGE` (20 KB), `PATH_INVALID` (`context.path` must start with one `/`), `PICTURE_INVALID` (JPEG or PNG, by the bytes) `| PICTURE_TOO_LARGE` (4 MB each). `502 PICTURE_SAVE_FAILED`: nothing was recorded. **A whole request over 6 MB is refused by Lambda before this code runs.**
- `GET /requests?status=&limit=&before=` → `{ requests: [request], nextBefore }`, newest first, 100 at a time (max 200); pass `nextBefore` as `before` for the next page. `400 STATUS_INVALID | BEFORE_INVALID`.
- `GET /requests/{id}` → `{ request: detail }`, messages oldest first.
- `POST /requests/{id}/messages` `{ body, image? }` → `201 { success, message }`. The same text and picture errors.
- `PATCH /requests/{id}` `{ status }` → `{ success, changed, request }`. The same status again is `changed: false` and tells nobody.

**Who is told** (bell category `requests`, plus an email; best-effort): a new request → every reviewer (`new_request`); a reviewer's message (`request_message`) or a status change (`request_status`) → the requester; a Super Admin's message → the reviewers. Never a message's author. The `requests` switch silences the bell and push, not the email. No email carries the picture.

**Storage:** `sql/2026-12-21_change_requests.sql`; pictures at `SUNDIAL/_requests/{client_sf_id}/{requestId}/marked.jpg | clean.jpg | msg-{messageId}.jpg` (the name is fixed; the content type says JPEG or PNG), written with `aws:kms` encryption because the bucket is publicly readable. **IAM:** none beyond the shared role. **Routes:** `scripts/wire-change-request-routes.ps1`.

## Notifications (D-074, 2026-09-21) — `sundial-notify` + `lib/notify.js` in every emitter

The bell, browser pop-ups and Web Push (`docs/integrations/push-notifications.md`). **The rows are Supabase `sundial_notifications`**, one per person per event, written only by the Lambdas through `lib/notify.js` and read by the browser directly under RLS (`profile_id = auth.uid()`; the browser may update `read_at` and nothing else). Every insert is also broadcast on **`user:{profile_id}:notify`**, event `notification`, payload `{ id, title, body, url, category, kind, createdAt }`, and pushed to the person's devices. Recipients are auth uuids; a Salesforce user id is translated through `profiles.sundial_user_id`. Categories: techs `schedule | reminder | customer_text | mention`; office `tech_activity | money | customer_approval | customer_message | service_new_intake | service_new_customer | requests | mention`; always on, no switch: `service_intake` ("Assigned to you"). Per-person switches in `user_preferences.notify_prefs` (`{ "<category>": false, "browser": false }`; a missing key is ON — **except** `service_new_intake` / `service_new_customer` (D-074 am. 5), which start where `GET /notify/config`'s `defaults` says). Dedupe: unique `(profile_id, dedupe_key)`.
- `GET /notify/config` → `{ pushConfigured, publicKey, defaults: { service_new_intake, service_new_customer } }` — the VAPID public key (never the private one), and **where the caller's two opt-in switches start** (D-074 am. 5, 2026-12-15): `true` for an Admin / Manager / Executive at tenant scope whose Default Department is Service, else `false`. The portal shows `notify_prefs[key] ?? defaults[key]` and never derives it. Action **`notify.self`** (every signed-in scope but `none`; the routes only touch the caller's own rows).
- `POST /notify/subscriptions` `{ subscription: { endpoint, keys: { p256dh, auth } } | endpoint, keys, app?: office|tech }` → `{ success, app, devices }` — turn push on for THIS browser / phone. The row is stamped with the verified JWT subject, never request input; the same endpoint re-subscribed replaces the row (and follows whoever is signed in on that device). `400 SUBSCRIPTION_INVALID | ENDPOINT_INVALID`, `503 PUSH_NOT_CONFIGURED`.
- `DELETE /notify/subscriptions` `{ endpoint }` → `{ success, removed }` — only the caller's own row.
- `POST /notify/test` → `{ success, inserted, pushed }` — a bell row + a push to each of the caller's devices.
- **The sweep** (EventBridge rule `sundial-notify-sweep`, `rate(5 minutes)`, the default scheduled-event payload; `{ "sweep": true }` runs it by hand): `reminder/one_hour` — a tech's `Scheduled` call starting within 65 minutes; `reminder/day_before` — once per tech per local day at `REMINDER_HOUR`, tomorrow's calls in one line; `tech_activity/late` — a `Scheduled` call 30+ minutes past its start (within 12 h) with no tap, to the office; **`reminder/overrun` (2026-10-21)** — an `In Progress` call the tech is still clocked into (`Actual_Start__c` set, `Actual_End__c` blank, an open interval in the clock log) 2+ hours past its `Scheduled_End__c` (within 12 h), to **the tech only**: "SVC-01234 was scheduled to end 2 hours ago" (whole hours from 3 up) / "Are you still at <customer>, <address>? Tap to clock out or keep going." → `/tech/calls/{call}`. Keys `reminder:one_hour:{call}`, `reminder:day_before:{tech}:{day}`, `late:{call}`, `overrun:{call}` — a sweep that re-finds the same calls rings nobody twice. Returns `{ ok, oneHour, dayBefore, late, overrun, techsReminded }`.
- **Emitters elsewhere** (each `dedupeKey` in parentheses): board `POST /service/jobs/{id}/calls`, `PATCH /service/calls/{id}`, `POST …/cancel` → the tech, `schedule/scheduled|moved|reassigned_away|cancelled` (`schedule:{kind}:{call}:{tech}:{start}`); tech `POST /service/tech/calls/{id}/status` `In Progress | Complete | No-Show` → the office, `tech_activity/clock_in|complete|no_show` (`tech:{status}:{call}:{eventId}`) — "on my way" is not an office alert; `POST /sms/inbound` → the office `customer_message/text` and the tech on that job today `customer_text/text` (`sms:{MessageSid}`); public `accept` / `decline` → the office `customer_approval/estimate_approved|estimate_declined` (`money:approved:{est}:{version}` — the key kept its old prefix across the 2026-12-08 move); Stripe `payment_intent.succeeded|payment_failed` → the office `money/deposit_paid|invoice_paid|payment_failed` (`money:paid|failed:{pi}`); the club's team emails → the office `money/club_join|club_ended|club_past_due|club_cancel_scheduled`, `customer_message/booking|call_me`; `POST /webhooks/comment-mention` → the mentioned person `mention/comment` (`mention:{id}`), regardless of the email switch.
- **The sweep also moves jobs (D-074 amendment 2, 2026-10-22)** — not a notification: a `Scheduled` job with a `Scheduled` call whose start is on today's local date (from `DAY_OF_HOUR`, default 0) → `In Progress` (`lib/job-status.js` `day_of`), `job_updated` activity `via: "day_of"`, the job's cache row staled. The sweep's summary carries `dayOf` (jobs moved).
- Wire script: `scripts/wire-notify-routes.ps1` (routes + the EventBridge rule). SQL: `sql/sundial_notifications.sql`.

## Service Club (D-073, 2026-09-18) — `sundial-service-estimate/club.js`

Runbook: `docs/integrations/service-club.md`. The catalog is `Sundial_Service_Plan__c` rows; memberships are `Sundial_Membership__c` rows that follow a Stripe subscription. Actions `service.club.read` / `service.club.write` (tenant scope).

**Public (no login; `{tenant}` is the slug, `Sundial_Tenant__c.Name`; unknown slug → 404 `TENANT_UNKNOWN`):**

- `GET /public/club/{tenant}/plans` → `{ tenant, brand, configured, plans: [{ code, name, kind: "subscription", availability, purchasable, highlight, tagline, features[], monthly, yearly, discountDescription, includes: { tuneUp, cleaning } }], oneTime: [{ …, kind: "one-time", price }] }` — Available + Coming Soon rows only (Coming Soon is `purchasable: false`); `configured` false when the tenant has no Stripe keys.
- `POST /public/club/{tenant}/join` `{ planCode, interval: "monthly"|"yearly", customer: { firstName, lastName, email, phone, street, city, state, postalCode }, notes? }` → **200** `{ url, membershipId, plan, interval, price, mode }` — the customer is matched by email / phone / address or created (tagged Service), a **Pending** membership is written, and `url` is a Stripe Checkout Session (`subscription` mode) the browser goes to. **400** `JOIN_INVALID { problems[] }`; **404** unknown plan; **409** `PLAN_NOT_AVAILABLE`, `PLAN_INTERVAL_UNAVAILABLE`, `ALREADY_MEMBER { membershipId, plan }`; **503** `STRIPE_NOT_CONFIGURED` / `PUBLIC_URL_NOT_SET`.
- `GET /public/club/{tenant}/joined?session=cs_…` → `{ status, number, plan: { code, name, includesTuneUp }, interval, price, firstName }` — what the success page may show; the page polls it until `Active`.
- `POST /public/club/{tenant}/truck-roll` `{ customer, issue?, planCode? = "truck-roll" }` → **200** `{ url, jobId, estimateId, amount, mode }` — an estimate **Approved** (Online, deposit = the plan's price) + a job (`Intake_Channel__c Web Form`, `Needs_Intake_Review__c`, `Service_Type__c Paid Service`) with one Approved line (the plan's price-book item by code, else an ad-hoc Fee at `Price__c`), and a `payment`-mode Checkout carrying the existing `kind: "deposit"` metadata — the payment lands through the payments branch of the webhook untouched. The team is emailed.
- `POST /public/club/{tenant}/request` `{ customer, message? }` → **201** `{ success, jobNumber }` — "call me": a job in `Needs_Intake_Review__c` with the message as `Issue_Description__c`; the team is emailed.
- `POST /public/club/{tenant}/manage` `{ email }` → **200** always `{ sent: true, message }` — when the email belongs to a customer with `Active_Membership__c`, a Stripe **customer-portal** session is created and its URL is emailed to that address; the response never says whether the email was known.

**Webhook (the existing `POST /webhooks/stripe/{tenant}`):** `checkout.session.completed` with `mode: "subscription"` → the membership (by `metadata.membershipId`, else the session id) goes Active (`Stripe_Subscription_Id__c`, `Started_At__c`, `Current_Period_End__c`), the customer's `Active_Membership__c` is set, SolarFax is sent the member + connect invite (their API, `lib/solarfacts.js`; the Zapier hook if only that is configured; ids stamped in `SolarFacts_Account_Id__c` / `SolarFacts_User_Id__c`), the team emailed; `customer.subscription.updated` → status / period end / cancel-at-period-end mirrored; `customer.subscription.deleted` → Cancelled + `Ended_At__c`, pointer cleared, SolarFax `disconnect`; `invoice.paid` → `Last_Payment_*`, `Lifetime_Revenue__c` (+ Past Due → Active); `invoice.payment_failed` → Past Due, `Payment_Failures__c` + 1, team email. Ledger rows carry `membership_sf_id`. An unknown subscription is `ignored`, never created.

**Office:**

- `GET /service/club/plans` → `{ plans: [planView], stripeConfigured, stripeMode }`; `PATCH /service/club/plans/{id}` `{ name?, availability?, sortOrder?, highlight?, tagline?, features?: string[], monthlyPrice?, yearlyPrice?, price?, priceBookItemCode?, discountScope?, discountType?, discountValue?, discountDescription?, includesTuneUp?, includesCleaning?, notes? }` → `{ success, plan, rejectedFields, warnings }` — a changed subscription price mints a new Stripe Price and archives the old (`warnings` says when Stripe could not be updated).
- `GET /service/club/memberships?status=&q=` → `{ memberships: [{ id, number, status, customerId, customerName, email, phone, address, plan: { id, code, name, discountDescription }, interval, price, source, startedAt, currentPeriodEnd, cancelAtPeriodEnd, cancelledAt, endedAt, cancelReason, lastPaymentAt, lastPaymentAmount, lifetimeRevenue, paymentFailures, solarFacts: { status, lastSentAt, lastError }, stripeSubscriptionId, notes, createdAt }], plans }` (newest first, 500 max; `status=all` or one status).
- `POST /service/club/memberships` `{ customerId, planCode | planId, interval, source?: "Office"|"Migrated", email?: boolean, notes? }` → **201** `{ membershipId, url, emailed, plan, interval, price, mode }` — a Pending row + the join link; `email: true` sends it to the customer's email. Same 409s as the public join.
- `POST /service/club/memberships/{id}/cancel` `{ reason?, immediately? }` → `{ success, status, cancelAtPeriodEnd, currentPeriodEnd, solarFacts }` — through Stripe (`cancel_at_period_end`, or DELETE); a Pending row becomes Expired without touching Stripe; **409** `MEMBERSHIP_ENDED`.
- `POST /service/club/memberships/{id}/solarfacts` → **200** `{ success: true, event, via: "api" | "hook", membership }` / **502** `{ success: false, reason }` — redoes the hand-off (`member.activated` → invite, or `member.cancelled` → disconnect for an ended row).
- `GET /service/club/report` → `{ total, active, byStatus, byPlan: [{ planId, plan, total, <status>: n }], mrr, revenue: { last30Days, thisMonth, yearToDate, byMonth: [{ month, amount }] }, owedVisits: [{ membershipId, number, customerId, customerName, plan, tuneUp, cleaning, startedAt }], plans }` — revenue from the ledger's applied `invoice.paid` rows.
- `GET /service/club/customers/{customerId}` → `{ customerId, active: membership | null, discount: { Discount_Scope__c, Discount_Type__c, Discount_Value__c } | null, history: [membership] }` — the customer / estimate / job pages' member chip.
- `POST /service/estimates/{id}/apply-plan-discount` → `{ success, totals, plan, discount }` — the member's plan discount onto an existing estimate (`Discount_Source__c Service Plan`, `Membership__c`); **409** `NOT_A_MEMBER`, `PLAN_NO_DISCOUNT`, `ESTIMATE_INVOICED`. A **new** estimate for a member gets it automatically unless the request set its own discount.

---

## Public — the customer's hosted estimate page (D-072.7) — `sundial-service-public`

**No portal login.** These are the routes the customer's email link hits. The only credential is the token in the URL — 24 random bytes (base64url) minted once per estimate by `/send`, stored in `Sundial_Estimate__c.Public_Token__c` (External ID) with `Public_Token_Expires_At__c`. Authorization at the gateway is NONE (there is no bearer token to check); the Lambda answers **404** for any token it cannot resolve to exactly one non-template estimate (wrong and unknown look identical — the URL space cannot be probed for shape), **410** `LINK_EXPIRED` once the token has expired. Nothing here accepts a record id, tenant id, or field name from the caller; the tenant is read from the estimate's `Client__c` and stamped onto the activity row. The portal page is `harmon-crm` `/estimate/:token` (outside `ProtectedRoute`, plain `fetch`, no `Authorization` header).

- `GET /public/estimates/{token}` → `{ html, title, number, status, version, total, depositAmount, depositRequired, validUntil, approvedAt, approvedByName, customerName, canAccept, pdfUrl, seen }`. `pdfUrl` is the PDF of the version being viewed (from `Version_Log__c`), null when that send produced none, or when the estimate has changed since it (D-072 am. 24) — never an older version's. `seen` is the fingerprint of the document shown; send it back with accept. `html` is `lib/estimate-document.js` in `customer` mode — the same renderer as the office preview. The first open of a `Sent` estimate flips it to `Viewed` and stamps `Last_Viewed_At__c` (best-effort; activity actor "Customer"). `canAccept` is true for `Sent | Viewed | Draft` with a version > 0.
- `POST /public/estimates/{token}/accept` `{ name, seen? }` → **200** `{ success, …summary }` — `Status Approved`, `Approved_At/Version/Amount`, `Approval_Method__c = Online`, `Approved_By_Name__c = name`, every `Proposed` line → `Approved`; activity `estimate_approved` with actor `Customer: {name}`. **400** `NAME_REQUIRED` (the typed name is the e-signature); **200** `alreadyApproved: true` on a second accept (idempotent — never a second approval); **409** `ESTIMATE_NOT_OPEN` when the estimate is Declined / Invoiced / unsent. **409** `ESTIMATE_CHANGED` `{ error: "estimate_changed", code, message }` when `seen` is not today's document (D-072 am. 24): nothing is written; reload, show `message`, let them approve again. A missing or blank `seen` approves as before and is logged. Card capture (Stripe SetupIntent / deposit) attaches to this step when Harmon's Stripe keys arrive.
- `POST /public/estimates/{token}/decline` `{ reason? }` → `Status Declined`, `Declined_Reason__c`; **409** `ESTIMATE_NOT_OPEN` once Approved / Invoiced.
- **Payments (D-072 amendment 8, 2026-09-17; `docs/integrations/stripe.md`).** `GET` (and `accept`) now also return `payment: { configured, cardOnFile, depositRequired, depositAmount, depositPaidAt, invoice: { number, status, total, paid, balance } | null, next: "setup" | "deposit" | "balance" | null, unavailable }` — `next` is the ONE step the page offers, derived from the records (approved + unpaid deposit → `deposit`; approved + no card → `setup`; a live invoice with a balance → `balance`; a partner-billed job → never). `POST /public/estimates/{token}/checkout` `{ kind }` → `{ url, kind, mode }` — a Stripe Checkout Session on the tenant's keys (`setup` mode for a card on file; `payment` mode with `setup_future_usage: off_session` for the deposit / the balance, so the card is kept for the final charge); the Stripe customer is found-or-created and remembered on `Sundial_Customer__c.Stripe_Customer_Id__c`; success / cancel URLs return to the page with `?checkout=success&kind=…` / `?checkout=cancel`. `400 KIND_INVALID`; `409 CHECKOUT_NOT_APPLICABLE` when the browser asks for a step that is not due (the page reloads); `503 STRIPE_NOT_CONFIGURED | PUBLIC_URL_NOT_SET`; `502 STRIPE_ERROR`. This Lambda never writes a Payment row — the money arrives through the webhook below.
- Errors: `404` `ESTIMATE_NOT_FOUND | ROUTE_NOT_FOUND`; `410` `LINK_EXPIRED`; `502` `SALESFORCE_ERROR`; `500` `server_error`. Every 4xx body carries a customer-safe `message` the page shows verbatim.

Wire script: `scripts/wire-service-public-routes.ps1` (resources `/public/estimates/{token}` + `/accept` + `/decline` + `/checkout`, invoke permission `apigw-service-public` on `…/*/*/public/*`).


## Wi-Fi form (D-095) — `sundial-service-public`, no auth

The link is `https://sundialcrm.com/wifi#<token>`; the page reads the fragment and calls:

- **`GET /public/wifi/{token}`** → `{ firstName, companyName, logoUrl, phone, accentColor, submitted, expiresAt }`. Never returns the saved network name or password. 404 `WIFI_LINK_NOT_FOUND` (unknown, malformed), 410 `WIFI_LINK_EXPIRED`.
- **`POST /public/wifi/{token}`** `{ networkName, password }` → `{ success: true, submitted: true }`. Writes Customer `WiFi_Network_Name__c` / `WiFi_Password__c` / `WiFi_Submitted_At__c` and both Wi-Fi fields on every project of that Customer not in a Cancelled or Archive stage. 400 with `code` NETWORK_REQUIRED / PASSWORD_REQUIRED / NETWORK_TOO_LONG / PASSWORD_TOO_LONG / INVALID_CHARACTERS. The link can be reused until it expires (30 days).
- CORS: sundialcrm.com (and www), `*.vercel.app` previews, localhost:4321; `Cache-Control: no-store`, `Referrer-Policy: no-referrer`.
- **Sweep:** EventBridge `sundial-wifi-form-tick` every 15 minutes, `{ "task": "wifi-sweep" }` → `{ mode, considered, sent, skipped }`. `WIFI_FORM_SEND_MODE` off / test (ZZ customers only, default) / live. The email signs with the tenant's `solarCompanyName` (else `companyName`) and its Reply-To is the tenant's `wifiReplyTo` list (else `email`), both in `sundial/brand` (D-095 am. 1).
