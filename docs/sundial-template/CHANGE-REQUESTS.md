# Addendum to the template hand-off: in-app change requests

*Written 2026-12-21 by Tim's Chief-of-Staff Claude session (the one that wrote `HANDOFF.md`), for
the session running the `sundial-template` build. Read `HANDOFF.md` first. No secrets here.*

## 1. What Tim wants

Every Sundial instance has a small button (the client's logo or a sundial icon). Clicking it
photographs the page the user is on, lets them draw on the picture and type what they want
changed, and sends it. In a template instance the request goes to that instance's AI agent, which
makes the change, gets a human approval where needed, and deploys it. This is the self-service
Tim wants future clients to have. The model is a friend's product (golden-dorado.com, "the
fish"), which this session inspected.

## 2. Decisions

1. **Split of work.** The Harmon pilot (intake only, no agent) is being built in the other
   channel, in `sundial-core` and `harmon-crm`. The template gets the same intake by porting that
   module, then adds the agent. Do not build a second intake from scratch; wait for the Harmon
   module and copy it, changing only storage (section 4).
2. **Capture** uses the open-source `modern-screenshot` library (MIT), loaded on first click. It
   redraws the visible page into an image, so there is no browser permission prompt. Viewport
   only.
3. **Mark-up** is Draw, Box and Arrow in three colours with Undo, plus one text box.
4. **The request carries context a picture cannot:** page path, route, record type and id, user
   and access level, app version, viewport, and the field names under each mark.
5. **New design rule 11 for the template (act on this now):** every field the portal renders
   carries its field name in the page as `data-field="<api_name>"`, and every section or card
   carries `data-section="<name>"`. With pages rendered from the `layouts` and `fields` tables
   this is one line in the shared renderer. It is what lets a mark be tied to a field.
6. **Three stages.** Stage 1 intake (Harmon pilot, then ported). Stage 2 the agent drafts a
   change and a human approves. Stage 3 settings-only changes apply with no deploy.
7. **Safety rules (Tim has seen these; not yet formally signed off):**
   - Who must approve is decided by which files a change touches, not by the agent. Anything
     touching `supabase/migrations`, money, access, integrations, infrastructure or deletion
     needs Constructive Operations. Everything else can be the client's admin.
   - Request text and pictures are untrusted input. The agent can open pull requests only. It
     cannot merge, deploy or read production secrets.
   - A request from ordinary staff goes to the client's admin first. Each instance has a monthly
     cap on agent runs.

## 3. What the template needs, by phase

| Phase | Addition |
|---|---|
| 1 (schema) — **now, as an amendment** | Tables `change_requests` and `change_request_messages` (section 4). New id prefixes `chg` and `chm` in `id_prefixes`. A `sensitive` flag already planned on `fields` is reused to blank those fields in the picture. |
| 2 (backend) | Routes in section 4 on `db.js`. Pictures stored under `{tenant}/_requests/{requestId}/`. A notifier category `requests`. |
| 3 (infra, CI) | A GitHub Actions workflow, off by default, that runs Claude Code unattended on an issue labelled `change-request`. Path rules (CODEOWNERS or equivalent) that enforce the approval rule in 2.7. A per-instance run cap. |
| 4 (portal) | Design rule 11 in the shared field renderer from the first page built. The ported request button, dialog and Requests page. The button's image comes from the `brand` table. |
| 5 (agent) | The loop: request → issue → branch → tests → pull request → preview build → the agent photographs the same page on the preview and writes back with before and after pictures → Approve in the Requests page merges. Then stage 3: a request that only changes rows in `fields`, `picklist_values`, `layouts` or `brand` is applied as a reviewed data change with no deploy. All of this goes into `AGENT.md`. |

## 4. The shared contract (same on Harmon and the template)

`POST /requests` body:

```
{
  "text": "what the user wants, plain words",
  "image": "data:image/jpeg;base64,…  the picture with the marks drawn on it (optional)",
  "cleanImage": "data:image/jpeg;base64,…  the picture without marks (optional)",
  "marks": [ { "tool": "draw|box|arrow", "color": "#…", "points": [[x,y],…],
               "fields": ["Bill_To_Type__c"], "sections": ["Invoice"], "nearText": "Issue invoice" } ],
  "context": { "path": "/service/jobs/…", "route": "/service/jobs/:id",
               "recordType": "job", "recordId": "…", "appVersion": "<commit>",
               "viewport": { "w": 1456, "h": 822, "dpr": 1 }, "userAgent": "…",
               "consoleErrors": ["…"], "lastFailedCall": { "method": "PATCH", "path": "…", "status": 409 } }
}
```

Mark coordinates are fractions of the picture (0–1), so they survive resizing.

**Who may send, on the Harmon pilot (Tim, 2026-12-21): Super Admins only** — the flag that
gates Manage Users. Nobody else sees the button or the Requests page. Treat that as the
template's starting default too, as a per-instance setting, until Tim says otherwise.

Other routes: `GET /requests` (Super Admins see their tenant's; reviewers see all),
`GET /requests/{id}`, `POST /requests/{id}/messages` (`{ body, image? }`), `PATCH /requests/{id}`
(`{ status }`, reviewers only). Statuses: `new`, `in_progress`, `question`, `done`, `declined`.
The template adds `preview_ready` and `approved` in Phase 5.

Tables (template names; Harmon uses the same columns with a `sundial_` prefix, `uuid` ids and
`client_sf_id`):

- `change_requests`: `id` (`chg_…`), `tenant_id`, `requester_id`, `requester_name`,
  `requester_level`, `text`, `status`, `path`, `route`, `record_type`, `record_id`, `marks` jsonb,
  `context` jsonb, `image_key`, `clean_image_key`, `created_date`, `updated_at`. Phase 5 adds
  `kind` (config, code, question, bug), `issue_url`, `pull_request_url`, `preview_url`,
  `approved_by`, `approved_at`.
- `change_request_messages`: `id` (`chm_…`), `request_id`, `author_id`, `author_name`, `body`,
  `image_key`, `created_date`.

## 5. A prompt for the template's Claude Code session now

Only Phase 1 has started there, so this is cheap to add. Adjust the wording to fit that session's
state before giving it to Tim.

```
Amendment to Phase 1 (decision T-0xx, "in-app change requests"): read
../sundial-core/docs/sundial-template/CHANGE-REQUESTS.md. Add to the schema: tables
change_requests and change_request_messages as in its section 4, with id prefixes chg and chm
in id_prefixes, row-level security (super admins read their tenant's; nobody else reads; only
the service role writes), and tests in the access matrix. Record design rule
11 (data-field and data-section attributes on every rendered field and section) in
DECISIONS.md and CLAUDE.md so Phase 4 applies it from the first page. Add TASKS entries for
the Phase 2, 3, 4 and 5 items in section 3 of that file. No routes or portal code in this
amendment.
```

## 6. Open questions for Tim (template side)

1. Which button: the client's logo, a sundial icon, or a per-client choice in `brand`?
   (Proposed: per-client choice, default a sundial icon beside the notification bell.)
2. Who at a client can send a request. Harmon's pilot is Super Admins only, which makes
   "the client's admin screens staff requests first" unnecessary for now. Open: whether a
   template instance ever widens it, and if so whether an admin screens those requests.
3. The monthly cap on agent runs per instance, and what a request beyond it does.
4. Sign-off on the approval rule in 2.7 as the template's standing rule.
5. Whether new-feature requests are quoted before the agent builds them, and where that
   decision is made in the flow.
