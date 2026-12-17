# Notifications — the bell, browser pop-ups and Web Push (`lib/notify.js` + `sundial-notify`)

**Status:** built 2026-09-21 (D-074). Three audiences (office, tech, dealer), ten categories, one notifier. Service intake bells reworked 2026-12-15 (D-074 am. 5).

This page is the runbook: what to create, what to paste where, who hears what, and what to check when somebody says they were not told.

## Who hears what

| Audience | Category | Fires when | Where it lands |
|---|---|---|---|
| Tech | `schedule` | the office puts a call on their board, moves it, gives it to someone else, cancels it | `/tech/calls/{id}` (or `/tech`) |
| Tech | `reminder` | ~5 pm the day before (tomorrow's calls in one line); one hour before each call | `/tech` / the call |
| Tech | `customer_text` | the customer texts back on a job the tech is on today (live, or scheduled for today) | `/tech/jobs/{id}` |
| Tech + office | `mention` | someone @-mentions them in a note (after the same guards the email has) | the record |
| Office | `tech_activity` | a tech clocks in, completes, marks a no-show — or a call is still `Scheduled` 30 minutes past its start | the job |
| Office | `money` | deposit or invoice paid, a card failed, club join / ended / past due / cancellation scheduled | the job / membership |
| Office | `customer_approval` | **"Customer approvals & declines"** (2026-12-08): the customer or partner approved or declined an estimate on the public page. Its own switch so it can be muted apart from money; on by default (a missing key is ON — so someone who had muted `money` hears these again) | the estimate |
| Office | `customer_message` | an inbound text (matched or not). (The website call-me and online booking moved to `service_new_intake` on 2026-12-15.) | the job (or `/service`) |
| Intake audience | `service_new_intake` | **"New Service intakes"** (D-074 am. 5, 2026-12-15): a New Customer / New Estimate / New Job popup or Add to Service request that **wrote at least one intake answer** on the customer (new or existing customer; the request's own "Tell us more" counts) — and every website **call-me** (`request:{jobId}`) and **online booking** (`club:booking:{jobId}`). Answers already on the record, old imported text and customer-page edits do not count. **A partner work order never rings** (D-074 am. 6, 2026-12-17): the job's / estimate's Bill To type set and not Customer (Leasing Partner, Other, Manufacturer, Internal Warranty), even with an answer saved; and a job whose "Came in by" is **Internal** never rings. Dedupe `service_new_intake:{customerId}:{jobId \| estimateId}` (Add to Service: `…:customer:{minute}`) | the job / estimate the popup made (Add to Service: the customer's Service view) |
| Intake audience | `service_new_customer` | **"New Service customers"** (was always-on `service_intake` until 2026-12-15): a Service customer created, un-archived or first tagged Service with nobody in Assigned To — **only when the same request did not already ring `service_new_intake`**, and **never for a partner work order** (Bill To type set and not Customer; D-074 am. 6). From the popups, Add to Service, and the customer page's own edits / creates (`sundial-sf-update`). Dedupe key unchanged (`service_intake:unassigned:…`) | `/service/customers/{id}` |
| Dealer + rep | `stage` | **every** stage change of their deal (dealer module step 6, 2026-10-26): the Customer's `Stage__c` moves, the linked Solar's `Stage__c` moves, or a new Solar project appears (`kind` customer / solar / solar_created) — from ANY path (portal, Flows, Aurora, Zapier, Salesforce admin), because the hook is a trigger on the cache. Recipients: the deal's rep (profile `sundial_user_id` = `sales_rep_sf_id`, scope own / dealer only) + every dealer-scope profile of its `dealer_sf_id`; a solar with neither uses its customer's. **Harmon staff are never told by this.** Title `<customer> → <stage>` (raw picklist value), body "Previously: <old stage>". A stage off the journey still notifies. **When:** at the cache row's next refresh — a portal save only flags the row stale, so the push follows the next read of that record (seconds) or the 5-minute sync (worst case); measured end to end 2026-10-27, `scripts/verify-dealer-module.mjs` | `/dealer/customers/{customerId}` (push `app: 'dealer'`) |
| Dealer + rep | `mention` | as above, after D-086's private-comment guard | `/dealer/customers/{customerId}` (push `app: 'dealer'`) |
| The assignee | `service_intake` | **"Assigned to you" — always on, no switch** (Harmon, 2026-10-02): someone was put in a Service customer's Assigned To → that person (not when they assigned themselves). From the popups and Add to Service (estimate Lambda) and the customer page (`sundial-sf-update`). When the same request is also an intake, the assignee is left out of the intake bell | `/service/customers/{id}` |

"The office" = everyone in the tenant whose `profiles.access_scope` is `tenant`, minus whoever did the thing. **"On my way" does not ring the office** — the board's live blocks carry it; seven techs a morning would be noise.

Each person can switch a category off in **Settings → Notifications** (a missing switch is ON; dealers and reps see `DEALER_CATEGORIES` = stage, mention), and can turn browser pop-ups off separately. `service_intake` ("Assigned to you") is deliberately on neither list: it rides on whether the person has notifications at all. The `mention` bell is independent of the "Email me when I'm @-mentioned" switch.

### The intake audience (D-074 amendment 5, 2026-12-15) — the two opt-in switches

`service_new_intake` and `service_new_customer` (`OPT_IN_CATEGORIES`) do **not** start ON for everyone:

- **On by default** for every active **Admin / Manager / Executive whose Default Department is Service** (`lib/service-intake-alerts.js` `serviceManagerIds` / `isIntakeDefaultAudience`). They can switch it off; a missing key is ON.
- **Off by default** for everyone else in the office (`access_scope = tenant`). They hear it only after switching it ON in Settings (`notify_prefs.service_new_intake = true`). Techs, dealers and reps are never in the audience.
- The person who did it is left out; so is an assignee who was just rung by "Assigned to you".
- **The portal never works out the default.** `GET /notify/config` returns `defaults: { service_new_intake, service_new_customer }` for the caller; the switch shows `notify_prefs[key] ?? defaults[key]`, and a click writes an explicit `true` / `false`.
- Delivery: `notifier.toAudience({ defaultUserSfIds, exceptUserSfIds, … })` — the defaults through `profilesForUsers`, everyone else in the office as `optIn` recipients (`prefOptedIn`: only an explicit `true`).

**Office users with a blank Default Department start OFF — and that is deliberate.** On 2026-12-15 Harmon's two busiest Service office users (Yvonne B., Manager; Ellen L., Admin) have no department. Setting it to Service would also put them on the tech rate sheet (`labor.js` `listRates`), on the dispatch board's fallback column list (`sundial-service-board` index.js, while nobody is ticked On Dispatch Board) and change their landing page, so we do not ask for it. They (and anyone else, e.g. Paige King in Residential Solar) turn **New Service intakes** / **New Service customers** on themselves in Settings → Notifications.

## The three deliveries

1. **The bell** — a row in `sundial_notifications`, read by the browser under RLS (own rows). Always.
2. **An open tab** — the Lambda broadcasts on `user:{profile_id}:notify`; the portal prepends the row at once and, if the tab is open but not in front, shows a native browser notification (the `browser` switch).
3. **Push** — every device the person turned push on (`sundial_push_subscriptions`), through the Web Push service of that browser (Apple / Google / Mozilla), no tab needed. A push and a pop-up for the same event collapse by `tag`.

Recipients are Supabase auth uuids. A Salesforce `Sundial_User__c` id (a call's `Tech__c`) is translated through `profiles.sundial_user_id`, which `sundial-auth-proxy` writes on every `/auth/me` — **a tech who has never signed in to Sundial has no profile and gets nothing.**

## One-time setup (Tim)

1. **Supabase SQL editor:** run `sql/sundial_notifications.sql` (two tables + `user_preferences.notify_prefs`; re-runnable).
2. **VAPID keys → Secrets Manager `sundial/push`.** From the `sundial-core` folder (after `npm install`):
   ```powershell
   node -e "console.log(JSON.stringify(require('web-push').generateVAPIDKeys()))"
   ```
   Paste the output into a new secret `sundial/push` and add a subject:
   ```json
   { "publicKey": "B…", "privateKey": "…", "subject": "mailto:support@constructiveoperations.com" }
   ```
   The private key goes there and nowhere else. The Lambda roles that notify need `secretsmanager:GetSecretValue` on it, like the other `sundial/*` secrets (`sundial-lambda-execution-role` already has the wildcard). Rotating the pair later orphans every subscription — everyone turns push on again.
3. **Create the Lambda** `sundial-notify` in the console like `sundial-sms` (Node 22.x, `index.handler`, role `sundial-lambda-execution-role`, 30 s timeout), then `.\deploy.ps1 sundial-notify`. Optional env: `SERVICE_TIMEZONE` (default `America/Phoenix`), `REMINDER_HOUR` (default `17`).
4. `.\scripts\wire-notify-routes.ps1` — the four `/notify/*` routes, the invoke permission, **and** the EventBridge rule `sundial-notify-sweep` (`rate(5 minutes)`) that runs the reminder sweep; deploys the API.
5. **Redeploy the emitters:** `sundial-auth-proxy` (the new `notify.self` action in `lib/access.js`), `sundial-service-board`, `sundial-sms`, `sundial-service-estimate`, `sundial-service-public`, `sundial-comment-notify`.
6. **Dealer stage alerts (dealer module step 6, 2026-10-26):**
   1. Make a long random secret (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) and put it in a new Secrets Manager secret **`sundial/stage-notify`** = `{ "secret": "…" }`. Until it exists the route refuses every post (401).
   2. `.\deploy.ps1 sundial-notify` and `.\deploy.ps1 sundial-comment-notify` (the mention push now carries `app: 'dealer'` for a dealer / rep).
   3. `.\scripts\wire-notify-routes.ps1` again — adds `POST /webhooks/stage-change` and its invoke permission, deploys the API.
   4. **Supabase SQL editor:** `sql/sundial_stage_notify.sql` (after `sql/sundial_comment_mention_notify.sql`, which created `private.app_config`). It adds `lastmodifieddate` to both caches, lets push subscriptions say `app = 'dealer'`, and creates the three triggers.
   5. Then the two config rows (the same secret as step 1):
      ```sql
      insert into private.app_config (key, value) values
        ('stage_notify_url',    'https://5sktfwldh1.execute-api.us-west-1.amazonaws.com/prod/webhooks/stage-change'),
        ('stage_notify_secret', '<the secret>')
      on conflict (key) do update set value = excluded.value, updated_at = now();
      ```
   6. Optional: one full resync of `solar` (and `customer`, if not already done for the dealer list) so `lastmodifieddate` is filled; until then the dedupe stamp is `last_synced_at`, which works.
   7. Test: move the designated test record's stage, then `select status_code, content from net._http_response order by created desc limit 5` — `200` with `reason: no_recipients` is correct for a record with no signed-in dealer / rep.
   - ⚠️ **Turn it off before bulk stage changes** (a Salesforce data fix, an import, a TRUNCATE + full resync of the solar cache — every re-inserted solar is a "new project"): `delete from private.app_config where key = 'stage_notify_url';` and re-insert it afterwards. A routine `{ "mode": "full" }` resync is safe — it upserts and no stage moves.
7. Push the portal (Vercel). Then, in the portal: bell → gear → **Turn on** → **Send me a test**. On a phone: open the tech app from the Home Screen and tap **Turn on** on the banner.

## Devices

- **Desktop Chrome / Edge / Firefox:** works from the tab. Safari on Mac 16+: works.
- **iPhone / iPad:** push works **only from the Home-Screen app** (Share → Add to Home Screen, iOS 16.4+). The banner and Settings say so instead of failing. The tech app already asks to be installed.
- **Android:** works from Chrome, better from the installed app.
- A device that uninstalled / cleared site data answers 404 / 410 to the push service — the subscription row is deleted on the next send. Any other failure is stamped on the row (`failed_at`, `fail_reason`) and retried next time.
- Sign-out / sign-in on a shared device: the endpoint is unique per browser install, so re-subscribing moves the row to whoever is signed in now.

## When somebody says they were not told

1. **Is there a row?** Supabase → `sundial_notifications` where `profile_id` = their auth uuid, newest first. No row → the emitter did not fire (CloudWatch on the Lambda that owned the event: `notify: <category>/<kind> → N of M (K opted out, P pushes)`), or the category is off (`user_preferences.notify_prefs`), or — for a tech — `profiles.sundial_user_id` is empty (they have never signed in).
2. **Row but no push?** `pushed_at` empty + `push_error` names the push service's answer. No subscription row → push is off on that device (Settings shows "Off"). `sundial/push` missing → CloudWatch `push disabled`.
3. **Row, pushed, nothing on the phone?** iPhone from a Safari tab (not installed); notifications off for the site in the browser / OS settings; Focus mode.
4. **Rang twice?** It should not: check the `dedupe_key` — two rows with different keys are two events (a genuine second move carries a new start time).
5. **Reminders missing?** EventBridge → `sundial-notify-sweep` → last invocation; CloudWatch `notify sweep: {"oneHour":…,"overrun":…}`; `REMINDER_HOUR` in the right zone.
   - **"Are you still at the job?" (`reminder/overrun`, 2026-10-21).** The tech — never the office — gets one push per call when they are still clocked into an In Progress call 2 hours after its scheduled end (within 12 hours): "SVC-01234 was scheduled to end 2 hours ago" (3+ hours says the real number), "Are you still at <customer>, <address>? Tap to clock out or keep going.", opening the call in the tech app. A tech who already clocked out of the call (paused — left for the next job) is not asked. Key `overrun:{call}`; nothing changes the call. Not ringing? The tech's **Reminders** switch in Settings is the same one the hour-before reminder uses.

## Security

- The stage webhook (`POST /webhooks/stage-change`) is called by Postgres, not a browser: the `X-Sundial-Stage-Secret` header is compared in constant time and an unconfigured secret refuses everything. The post names a record; who is told and in which tenant come from the cache row (a post whose `client_sf_id` disagrees with the row's is skipped). Every skip is a 200 so pg_net does not retry; the dedupe key `stage:{object}:{sf_id}:{new_stage}:{modstamp}` makes a redelivery silent.

- The recipient / owner of every subscription is the verified JWT subject; the browser cannot subscribe anyone else or read anyone's endpoints (no browser policy on `sundial_push_subscriptions` at all).
- The private VAPID key is only ever in Secrets Manager and Lambda memory; the public key is public by design.
- A notification body is customer data: the module logs counts and categories, never a title, a body, an endpoint or a key.
- `sundial_notifications`: `SELECT` own rows, `UPDATE (read_at)` own rows, nothing for `anon`; every insert comes from the service role.
