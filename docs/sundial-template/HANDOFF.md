# Hand-off: the Sundial template (no Salesforce)

*Written 2026-12-21 by Tim's Chief-of-Staff Claude session, for a Claude session that cannot see
that conversation. State below was checked the same day against the two repos on Tim's machine,
Supabase, AWS (us-west-1, us-west-2, us-east-1) and Vercel. No passwords, keys or secrets are in
this file; none are needed to read it.*

## 1. The one-paragraph version

Tim Murphy (Constructive Operations) runs Sundial, a CRM/operations platform, for one live client
(Harmon Electric) on `sundial-core` (backend) + `harmon-crm` (portal), with Salesforce as the system
of record. We decided to build the **next** instance without Salesforce: a new repository,
`sundial-template`, where one client = one copy of the repo = one isolated stack (own Supabase
project, own AWS stack, own Vercel portal), so a client's own AI agent can safely operate its
instance. **Nothing of the template is built yet.** The only artifact is a plan. The next action
is Tim creating the empty repo and pasting the Phase 1 prompt in section 6. Harmon stays on the
current repos, untouched.

## 2. Who you are working with

Tim is not a coder. He clicks through Salesforce Setup, AWS, Supabase and Vercel, runs PowerShell
commands he is given, and pastes prompts into Claude Code sessions (one per repo). Your job is the
one this session did: read the repos, write precise Claude Code prompts, check the reports against
the repos, and give Tim step-by-step instructions that name the app each step runs in. For anything
beyond a one-liner, the Claude Code prompt says "plan first, stop for review"; Tim pastes the plan
back before saying go. Git habits that work for him: `git add -A`, then `git status --short`;
merges with `git merge --no-ff <branch> -m "…"` so no editor opens. sundial-core's main branch is
`master`; harmon-crm's is `main`. Never commit or push from your side. Over the connected folders
use `git --no-optional-locks` for reads and avoid `git diff` (it leaves a lock file).

## 3. What is built, and where (verified 2026-12-21)

| Thing | State |
|---|---|
| **The plan** | `sundial-core/docs/sundial-template/extraction-plan.md` (123 KB), commit `c6385f9` "Docs: sundial-template extraction plan", on `master` and on `origin/master`. Written by Claude Code from a read-only study of both repos and the live systems. It is the map for everything below. |
| **`sundial-template` repo** | **Not found.** No such folder is connected on Tim's machine (only `sundial-core` and `harmon-crm` are). Whether Tim has created the empty GitHub repo is unknown — ask him. Branch and last commit: none. |
| **Supabase project for the template/demo** | **None.** The account has two projects: `harmon-sundial` (us-west-1, active — Harmon's production; do not touch) and `solar-portal` (us-east-2, inactive — not ours to use here). |
| **AWS stack** | **None.** No CloudFormation stacks in the three regions checked. us-west-1 has 43 hand-created Lambdas, all Harmon's production. |
| **Vercel project** | **None.** The team has `harmon-crm` (Harmon's portal) and `solar-portal`. |
| **Documents delivered to Tim in chat** (not in any repo) | `sundial-without-salesforce.md` (the decision memo), `sundial-template-extraction-spec.md` (repo layout, nine design rules, phases), `sundial-template-phase-1-prompt.md` (superseded by section 6 here). |

Do not confuse the new **`demo` instance** (to be built) with the existing **`conops-demo`**: that
is a demo *tenant* inside Harmon's shared Salesforce/Supabase/Lambda stack plus a fork of the
portal. It stays as it is. Its fork is useful as a pattern source (`Brand.tsx`, a fully-read
`client-config.ts`, `picklist-overrides.ts`, `client-visibility.ts`); its seed plan
(`sundial-core/scripts/demo-seed/`) is pure and reusable.

## 4. What we decided

### Architecture (settled)

1. Postgres, in one Supabase project per instance, is the system of record. No Salesforce.
2. One instance per client: own Supabase project, own AWS stack, own Vercel project, own repo
   copied from `sundial-template` (a GitHub template repository). The client's agent gets that
   repo only.
3. Harmon is not migrated and not changed by this work.
4. The current cache tables (17 of them, not 18) become the real tables, same column names, minus
   the Salesforce bookkeeping columns.
5. Configuration is data: tables for fields, picklists, layouts, brand, modules and tenant
   settings replace the Salesforce describe, the Fields-by-Section spreadsheets and the generated
   page configs.
6. One backend data module (`backend/lib/db.js`) with the same call shapes the Lambdas use today
   for Salesforce reads and writes, so most Lambdas change an import, not their logic.
   `lib/salesforce.js`, `lib/cache-row.js` and `sundial-cache-sync` are not carried over.
7. Infrastructure is code. Nothing console-created. The portal keeps its API contract
   (`__c`-shaped names at the API boundary) so `portal/` changes little.
8. Integrations are optional adapters: Stripe, Twilio, SES, SolarFax, Acumatica push, lead
   webhooks. Aurora, Retell welcome calls, the HCP import, XFiles Pro and the Dropbox mirror are
   Harmon-only and are **not** in the template.
9. **Record ids** (decided after the plan was written; overrides the plan's `uuid` ids):
   every primary key is text of the form `<prefix>_<20 random base-62 characters>`, e.g.
   `cus_7Hq2mT9xLp4KdWv0RzBs`, produced by a Postgres function `sundial_id('<prefix>')` as the
   column default, with a check constraint on the prefix. Prefixes: `ten` tenant, `usr` user,
   `dlr` dealer, `cus` customer, `sol` solar, `roof` roofing, `com` commercial, `job`, `call`,
   `est`, `line`, `pbi` price-book item, `inv`, `pay`, `mem`, `plan`, `file`, `rpt`. Human numbers
   (SVC-, EST-, INV-, MEM-, SL-) are display columns from sequences and never appear in a file
   path. Reason: Tim relied on Salesforce ids to make file links unguessable; these are properly
   random.
10. **Files:** Tim's firm requirement is that a link sent to a customer works forever and office
    users can open files years later. So: no expiring links as the customer-facing mechanism.
    S3 keys are `{tenant}/{recordId}/{filename}` (unguessable because the record id is). My
    proposal on top — a private bucket with a permanent `/f/{token}` link that redirects to a
    short-lived S3 URL on each open — was **not explicitly confirmed** by Tim (see section 7).

### Tim's answers to Q1–Q15 of the extraction plan

"Explicit" = Tim said it. "Not objected" = this session gave a recommendation, told Tim the
remaining items would be taken as agreed unless he objected, and he answered only Q7 and Q11
before saying to move on. Treat "not objected" as the working answer but confirm any that a
phase depends on.

| # | Question | Answer | Basis |
|---|---|---|---|
| 1 | One AWS account or one per client? | One account, a separate stack per client; one IAM role per stack so a client's agent cannot see another stack. | Not objected |
| 2 | Direct SQL or only the Supabase API? | Direct SQL in `db.js` (transactions for money); Supabase client for lists. | Not objected |
| 3 | Keep `_sf_id` lookup names and the `sundial_` table prefix? | **No — drop both now.** This overrules the plan's recommendation. `*_sf_id` → `*_id`; tables have no prefix. | Not objected (this session's recommendation; consistent with Tim's later id decision) |
| 4 | Rename the Harmon-named fields? | Yes, now, while the database is empty. | Not objected |
| 5 | How does a client get its own extra field? | A real column: a migration plus a `fields` row. | Not objected |
| 6 | Private files with expiring links? | **Not as asked.** Links must be permanent (explicit). Unguessable via record ids (explicit). Private bucket + permanent token link: proposed, unconfirmed. Harmon's bucket stays as it is. | Mixed — see rule 10 |
| 7 | Keep storing utility passwords? | **Yes, keep the field** — needed for interconnection applications and PTO. This overrules the plan. This session's design: encrypted at rest with a per-instance key held in Secrets Manager, masked in the portal, a reveal for office roles that writes an audit row, excluded from lists, reports and CSV. | Explicit (the field); design not objected |
| 8 | Purchase orders and Commercial in the template? | No, until a client needs them. | Not objected |
| 9 | Which Acumatica pieces? | Only the customer/project push, as an adapter, built when a client with Acumatica signs. | Not objected |
| 10 | Solar budget calculator? | An option of the Solar module, off by default. | Not objected |
| 11 | Which modules first? | **Sales and Service first; Solar and Roofing after** (a "Phase 4b"). | Explicit ("go with your recommendation") |
| 12 | How do fixes travel between Harmon and the template? | Mark each PROGRESS entry in sundial-core and harmon-crm `template: yes / no`; port the yes list weekly. **Not started** — no entry carries the mark yet. | Not objected |
| 13 | Who pays for Supabase and backups per client? | Built into the subscription. This session promised Tim a per-instance cost note; **not written**. | Not objected |
| 14 | Export the org's Flows, email alerts and validation rules? | Tim's task in Salesforce Setup, needed before Phase 2. **Not known to be done.** | Tim's to-do |
| 15 | Report assistant by default? | No; an option, off by default, with a key per instance. | Not objected |

Three more choices this session recommended and Tim did not object to: **AWS SAM** for
infrastructure, **HTTP API** (API Gateway v2) instead of today's hand-wired REST API, and
**Supabase Pro per instance**.

### Where our decisions differ from the plan document

The plan was written before some decisions. Where they conflict, the decisions win:

- Ids are prefixed random text, not `uuid` (rule 9).
- No `sundial_` table prefix and no `_sf_id` names (Q3).
- Utility passwords are kept, encrypted (Q7). The plan lists `Utility_Password__c` on the customer
  under "do not create"; it must be created.
- The plan's Phase 1 (11.5 days) includes `db.js` and one real deployed route. This session split
  it: Phase 1 = schema, ids, config tables, RLS, seed; `db.js` moves to Phase 2. See section 7,
  item 3, for what that defers.
- The plan's standard columns stand: `created_date`, `updated_at` (by trigger), `created_by`,
  `updated_by`, `deleted_at`, and `tenant_id` as a foreign key to the tenant table (the old
  slug-holding `tenant_id` column is dropped first).

## 5. What is in progress

Nothing is running. Waiting on Tim:

1. Create the empty private GitHub repo `sundial-template`, tick "Template repository", clone it to
   `C:\Users\TimMurphy\Projects\sundial-template`, and connect that folder in the Claude desktop
   app.
2. Paste the Phase 1 prompt (section 6) into a Claude Code session opened in that folder, then
   paste its plan back for review.
3. The Q14 export from Setup (before Phase 2).

Two side findings about **Harmon** came out of the plan; neither is done:

- `sundial_sync_state` (the cache sync's resume marker) is readable and writable with the portal's
  public Supabase key. A Claude Code prompt to lock it down (RLS on, revoke from anon and
  authenticated) was given to Tim on 2026-12-14. No such SQL file is in `sundial-core/sql/` today,
  so it has not been run. Small, worth doing.
- Harmon's file bucket is public with permanent links. Decision: **leave it**; XFiles Pro and the
  Dropbox mirror depend on it and Tim needs the links to keep working.

Harmon work has continued in the two repos since (dashboards, a Wi-Fi email, cache write-through on
save — sundial-core `master` is at `d521401`). None of it is marked for porting yet (Q12).

## 6. The next prompt for Tim

This supersedes `sundial-template-phase-1-prompt.md` from 2026-12-15. Changes from that version:
migrations live in `supabase/migrations/` (what the Supabase CLI expects); the plan's standard
columns are used (`created_date`, not `created_at`); the utility-password field is named. Tim
pastes it into a Claude Code session opened in the empty `sundial-template` folder.

```
You are starting sundial-template: Sundial without Salesforce, one isolated stack per client,
deployable by copying this repo. This repo is EMPTY. Your sources, read-only, are
../sundial-core and ../harmon-crm. Your map is
../sundial-core/docs/sundial-template/extraction-plan.md: read it in full first (sections 1,
3 and Appendix A matter most for this phase), then ../sundial-core/docs/salesforce-schema.md,
the 17 ../sundial-core/sql/sundial_*_cache.sql files, the sundial_access_* SQL and the
comment-privacy SQL, sundial_customer_pipeline.sql, sundial_solar_pipeline.sql,
sundial_report_run.sql and its helpers, ../sundial-core/scripts/demo-seed/ (the pure plan),
and ../sundial-core/CLAUDE.md for the journaling conventions. Plan first, stop for review.

Decisions already made. Where they differ from the extraction plan, these win:
- Postgres (one Supabase project per instance) is the system of record. No Salesforce.
- Tables come from the plan's Appendix A with the same column names, but: no sundial_ table
  prefix; every *_sf_id lookup becomes *_id; rename the Harmon-named fields the plan lists.
  Standard columns as in the plan's section 1.2 (created_date, updated_at by trigger,
  created_by, updated_by, deleted_at, tenant_id as a foreign key to the tenant table), except
  the id.
- Ids: every primary key is text, default sundial_id('<prefix>'), a SQL function returning
  <prefix>_ plus 20 random base-62 characters from gen_random_bytes, with a check constraint
  on the prefix. Prefixes: ten, usr, dlr, cus, sol, roof, com, job, call, est, line, pbi, inv,
  pay, mem, plan, file, rpt, kept in a table id_prefixes. Foreign keys hold the same shape.
  Human numbers (SVC-, EST-, INV-, MEM-, SL-) are display columns filled from per-tenant
  sequences by a formatting function; they are never part of a file path.
- Config is data: fields (object, api_name, label, type, picklist, section, sort, show_when,
  required, visibility by role, sensitive flag), picklists and picklist_values (ordered,
  active flag), layouts (object, sections, fields), brand, modules (sales, service, solar,
  roofing, commercial, club, reports, dealer: on or off), tenant_settings (tax defaults,
  labor burden, default call length, time zone, business hours). Seed Sales and Service
  objects fully. Create the Solar and Roofing tables and fields, with minimal layouts.
  Purchase orders and Commercial are left out.
- Utility passwords are KEPT (the plan says to leave them out; Tim needs them for
  interconnection and PTO). Create the customer's utility password field, and any on solar
  that the describe shows, encrypted at rest with pgcrypto. The key is a per-instance secret
  supplied at runtime, never in a migration or the repo. A SQL function reveals the value
  only to office-scope callers and writes an audit row per reveal. List views, report
  sources and CSV exports must not be able to select it.
- Security: port the row-level security policies and access functions from the
  sundial_access_* SQL and the comment-privacy SQL (office, sales rep and dealer scopes).
  Nothing cache-only is carried over (no sync state, no sync runs).
- Files: a files table (id file_..., tenant_id, record_id, key, name, content_type, size,
  category, public_token unique). The S3 key is {tenant}/{recordId}/{filename}. Customer
  links must be permanent.
- What Salesforce Flows did (follow-up reminders, the stage notification) is not in this
  phase; list each in TASKS for Phase 2.

Deliver, as a plan first and then the work:
1. supabase/migrations/ in dependency order, one concern per file, each safe to run twice;
   supabase/config.toml for local development; a README on numbering and how to apply.
2. The ported SQL functions (pipelines, trigram search, report run and helpers, record
   visibility) with their PGlite tests copied from sundial-core and adjusted.
3. A seed: the demo plan reused, a loader that writes Postgres, and the fields, picklists
   and layouts seed for Sales and Service. One command loads a local database.
4. backend/lib/ids.js (generate, isId(prefix, value), prefixFor(table)) with tests. It is
   the only backend code in this phase.
5. Tests: every migration applied to an empty PGlite database; an id-prefix test per table;
   an access matrix test (office, rep, dealer, anonymous) for customers, jobs, estimates,
   invoices and comments; a test that the utility password cannot be read through any list
   or report path. npm test green.
6. Scaffolding: package.json with workspaces (backend, portal, supabase), .gitignore,
   CLAUDE.md (from sundial-core, Salesforce rules removed, journaling rules kept),
   PROGRESS.md, TASKS.md, DECISIONS.md starting at T-001 with the decisions above,
   docs/data-model.md generated from the migrations, and instance.json for the demo
   (slug "demo", name "Sundial Demo", sales and service on, the rest off, region us-west-1).
Give the phase a day estimate and your open questions with recommendations, then stop.
Do not create any Supabase project, AWS resource or Vercel project in this phase.
```

When its plan comes back, check: every table has the id default and prefix constraint; no
`sf_id`, no `sundial_` prefix; the utility password is unreachable from list and report paths;
the access matrix covers all four caller types; the seed's counts match
`sundial-core/docs/demo-tenant-seed.md`.

After Phase 1, the sequence this session planned: Phase 2 backend on `db.js` (Lambdas switched,
Salesforce code removed, private files, transactions on money paths); Phase 3 infrastructure
(SAM template, GitHub Actions, a bootstrap script, first real deploy = the `demo` instance);
Phase 4 portal (divergence turned into config, pages rendered from `layouts`); Phase 4b Solar and
Roofing; Phase 5 adapters in test mode, a second instance created from the README alone, and
`AGENT.md` (the rules for a client's agent: it proposes changes as pull requests, CI must pass, a
human merges; Constructive Operations approves anything touching money, access, deletion,
integrations or existing data's schema; it never handles secrets or works against production
directly). The plan estimates 59 working days in total (range 50–75).

## 7. Open questions

1. **Does the `sundial-template` GitHub repo exist yet?** Not visible from here.
2. **Files (Q6):** confirm with Tim: private bucket with a permanent `/f/{token}` redirect, or a
   public bucket with unguessable keys. Both keep links permanent; the first allows revoking a
   link. Phase 1 only creates the `files` table, so this can wait until Phase 2.
3. **Early proof of the plumbing.** The plan wanted one real route (`GET /auth/me`) deployed
   through a minimal SAM stack in Phase 1, to prove the database pooler and the HTTP API before
   weeks of work depend on them. This session's Phase 1 creates no cloud resources. Recommend a
   short Phase 1b that does exactly that, which also forces the SAM / HTTP API / Supabase Pro
   confirmations.
4. **Confirm the "not objected" answers** a phase depends on, at least Q1, Q2 and Q3 before
   Phase 2, and SAM / HTTP API / Supabase Pro per instance before any deploy.
5. **Q14:** Tim's export of active Flows, email alerts and validation rules on the Sundial objects.
6. **Q13:** the per-instance cost note (Supabase, AWS, Vercel, SES/Twilio usage) and how it goes
   into the subscription price.
7. **Q12:** start marking Harmon changes `template: yes / no`, and decide who keeps the porting
   list. A week of unmarked Harmon changes already exists.
8. **Who approves a client agent's pull requests** day to day (the client's admin for config-level
   changes was the proposal).
9. **The first paying client's needs** are unknown. If it is solar-heavy, Q11's order changes.

## 8. What "finished" means for the demo

This is this session's definition, assembled from the plan's "done when" lines and the decisions
above. Tim has not signed it off as a list.

- A `demo` instance exists as its own Supabase project, its own AWS stack and its own Vercel
  project, created from the `sundial-template` repo by a documented list of commands, with nothing
  made by hand in a console.
- It contains no Salesforce code, calls or wording. A search of the portal for "harmon",
  "salesforce" and "phoenix" finds nothing a user can see.
- Sales and Service work end to end on seeded demo data: sign in at each access level (office
  admin, manager, technician, sales rep, dealer); customer list, board and search; job, estimate
  (send, approve on the hosted page, PDF), invoice (issue, deposit, payment, void and reissue);
  dispatch board and the technician app; comments, notifications; reports and CSV.
- Every platform row of `sundial-core/docs/portal-feature-inventory.md` either works or is listed
  as left out.
- Money results match Harmon's code to the cent on the same invented inputs (totals, tax).
- Record ids have the prefixed form everywhere; a customer file link opens without signing in and
  does not expire; the utility password is encrypted, masked, and each reveal is logged.
- Stripe, Twilio, SES and SolarFax run in test mode behind on/off switches; an instance without
  them says "not set up" and nothing breaks.
- Tests pass in CI on every pull request; production deploys only from the protected branch;
  database backups with point-in-time recovery are on.
- A second instance has been created from scratch by following only the README, and what was
  missing has been fixed.
- `AGENT.md` is written, the repo is flagged as a template, and a `v1.0.0` tag exists.
- Solar and Roofing are a following milestone, not part of this definition.
