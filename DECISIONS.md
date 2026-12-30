# Sundial — DECISIONS.md

> Architectural Decision Records (ADRs) for the Sundial platform project.
> Append-only. Superseded decisions are marked but not deleted.
>
> **Provenance & scope (2026-07-21):** sundial-core is the self-contained backend
> base copied to stand up new tenants, so it carries its own decision log — it must
> not depend on the harmon-crm repo. D-001…D-037 were seeded from the shared
> pre-split log; sundial-core is canonical for **backend** decisions going forward
> (D-038+ here). The harmon-crm repo keeps its copy as the product-wide history
> (incl. frontend/product decisions). **Numbering caution:** to avoid D-number
> collisions across the two repos, backend decisions increment here; coordinate
> before reusing a number on the harmon-crm side.

---

## D-001: Single-Tenant Salesforce Architecture for Harmon

**Date:** 2026-05 (discovery phase)
**Status:** Decided

**Context:** Need to decide whether Harmon gets its own Salesforce org or shares Constructive Operations' existing Sales Cloud Enterprise org.

**Decision:** Harmon's data lives in Constructive Operations' existing Salesforce org alongside TAG portal data and Constructive Operations data. Data isolation handled via `Tenant__c` or `Client_Account__c` field on all relevant records, sharing rules, and role hierarchy. Harmon does not get its own Salesforce org.

**Alternatives Considered:**
- Separate Salesforce org for Harmon — Cleaner tenancy story but added licensing cost (~$165+/user/month for Tim as admin), separate maintenance, and operational overhead. Not justified given Tim is the only Salesforce user across all clients.
- Salesforce Experience Cloud / Partner Community — Heavier setup, more rigid licensing, and overkill for the no-Salesforce-users model.

**Rationale:** Tim is the sole admin across all clients. Single org maximizes consistency, minimizes licensing, and matches how the TAG portal already operates. Multi-tenancy is handled at the application layer (portal + integration user) rather than the Salesforce org layer.

**Risks:** API limit consumption is shared across all clients. Need to monitor and possibly batch operations during high-traffic periods.

---

## D-002: No Salesforce Licenses for Harmon Users

**Date:** 2026-05
**Status:** Decided

**Context:** Harmon will have between 15 and 30 users across sales, PM, dispatch, service, office, and admin. Should they have Salesforce user licenses?

**Decision:** No. All Harmon users authenticate against Supabase and interact with Salesforce data exclusively through the custom portal UI. A single Salesforce Integration User handles all portal-to-SF API traffic.

**Alternatives Considered:**
- Per-user Salesforce licenses ($165+/user/month) — Would cost Harmon $30k-60k/year just in SF licensing. Defeats the cost model.
- Salesforce Experience Cloud licenses (~$50-75/user/month) — Still adds material cost and locks the UI into Salesforce's framework.

**Rationale:** Matches the TAG portal model that already works. Keeps Harmon's cost predictable and the UX fully under our control. Tim writes all Flows, builds all reports, and pushes those reports into the portal UI.

**Implications:**
- Tim must build report rendering into the portal (cannot rely on native Salesforce report viewing)
- Audit trail at the Salesforce layer attributes everything to the Integration User; the portal must capture user-level actions in its own audit log
- Real-time multi-user features go through Supabase, not Salesforce

---

## D-003: Service Data Model — Custom Service_Ticket__c + Service_Visit__c

**Date:** 2026-05
**Status:** Decided (object names updated under D-018; pattern unchanged)

**Context:** Need to model service work in Salesforce. Three options: standard Case + WorkOrder + ServiceAppointment (Field Service objects), Case alone with extensions, or fully custom objects.

**Decision:** Custom `Service_Ticket__c` as parent with `Service_Visit__c` as child for per-visit time tracking. Linked to standard `Asset` for the installed system and `Account` for the customer.

**Alternatives Considered:**
- Standard Case + WorkOrder + ServiceAppointment — Built for Field Service Lightning. Inherits FSL-shaped logic and would push us toward FSL licensing.
- Standard Case alone with custom fields — Too constrained for the multi-visit time tracking pattern. Case is built for help-desk style work, not field service.

**Rationale:** Service_Visit__c child object directly solves Harmon's biggest stated HCP pain point: time tracking on paused-and-resumed jobs. Each visit has its own start/end times, assigned tech, and notes; the parent ticket aggregates them. Custom objects give us total schema control without inheriting FSL complexity or licensing pressure.

**Implications:**
- Reporting on ticket vs visit metrics requires both objects to be queryable in the same report (parent-child reporting standard in SF)
- Multi-tech jobs handled via a junction object or via multiple Service_Visit__c records per ticket
- Photos and files attached at the Visit level but linked to Ticket, Asset, and Account using SF's native multi-record file linking

---

## D-004: Mobile Field Tech App as Progressive Web App (PWA)

**Date:** 2026-05
**Status:** Decided

**Context:** Field techs need a mobile experience to view schedule, clock in/out, capture photos, add notes, log materials, and complete jobs. Harmon explicitly stated offline capability is a real requirement (rooftops, basements, hot phones in summer). The field UX does not need to be flashier than HCP, just functional and easy.

**Decision:** Build a Progressive Web App in the existing React/Vite stack with service workers for offline capability and IndexedDB for queued actions. Install to iPhone home screen via Safari's "Add to Home Screen."

**Alternatives Considered:**
- Native iOS app (React Native, Swift) — Better offline UX, push notifications easier, but separate codebase, App Store deployment hassle, longer build time.
- Basic mobile-responsive web (no offline) — Insufficient given explicit offline requirement.
- Continue using HCP's mobile app temporarily — Defeats the unified-platform goal and maintains HCP cost.

**Rationale:** PWA gives us 90% of native app capability with 30% of the engineering effort, keeps everything in one codebase, no App Store gatekeeping, and works well enough for field service requirements when designed carefully. Harmon's "doesn't need to be flashier than HCP" answer takes pressure off the UI polish.

**Implications:**
- Service workers must handle background sync, conflict resolution on reconnect
- Photo uploads need queueing and retry logic
- IndexedDB stores today's schedule, draft notes, captured photos until online
- Push notifications via Web Push API (Safari support landed in iOS 16.4)

---

## D-005: Dispatch Board Phasing — List First, Drag-and-Drop Later

**Date:** 2026-05
**Status:** Decided

**Context:** A drag-and-drop dispatch board is the single hardest UI component in the service module. Harmon currently uses HCP's drag-and-drop board. Building one from scratch is 3-5 months of solo dev work.

**Decision:** Phase 1 ships scheduling via Salesforce-driven list and grid views in the portal, with Google Calendar push to tech phones at lock-in. Phase 2 layers FullCalendar Premium with the Scheduler plugin on top of the existing data model for true drag-and-drop dispatch.

**Alternatives Considered:**
- Build full drag-and-drop dispatch board in Phase 1 — Delays go-live by months and pushes other work off the critical path.
- Use third-party scheduling tool (Skedulo, GeoOp) — Conflicts with no-Salesforce-users model or introduces another platform to integrate.
- Keep HCP running for dispatch only during transition — Maintains the Acumatica integration pain point and the cost of two systems.

**Rationale:** The underlying data model, automations, and state machine are identical regardless of dispatcher UI. Phase 1 list view is genuinely usable for a 7-tech operation doing 150-230 tickets/month. Phase 2 adds the visual polish without architectural rework. Honest with Harmon about the trade-off and the upgrade path.

**Implications:**
- Phase 1 dispatchers operate via form-based assignment rather than drag-and-drop (more clicks per change, but functional)
- Phase 2 effort is mostly UI work, not data model work
- FullCalendar Premium license required for Phase 2 (~$480-960/year, exact pricing TBD)

---

## D-006: Install Scheduling State Machine

**Date:** 2026-05
**Status:** Decided

**Context:** Install scheduling is materially different from service dispatch. Multi-day jobs, capacity balancing across crews by wattage, materials gates, and customer-affirmative-confirmation are all required. Drafts must be reworkable, with no downstream effects firing until explicit progression.

**Decision:** Install projects move through an explicit state machine: Ready for Install → Draft Scheduled → Customer Confirmation Requested → Customer Confirmed → Materials Confirmed → Locked → In Progress → Complete. Each transition is gated by Flow logic and configurable via `Scheduling_Automation_Settings__mdt` Custom Metadata Types.

**Alternatives Considered:**
- Simple "scheduled" vs "not scheduled" status — Doesn't support the draft/rework workflow Harmon described.
- Drag-on-calendar = scheduled-and-confirmed — Triggers customer comms prematurely, can't support the "draft a week, then send confirmations" workflow.

**Rationale:** The state machine separates the dispatcher's planning work from downstream side effects (customer comms, calendar pushes, materials orders). Draft state is a safe playground. Nothing happens to the customer or the crew until the dispatcher explicitly advances state.

**Implications:**
- Every Flow checks current state before firing
- Custom Metadata Types control automation behavior (toggles for SMS, email, days-of-notice, etc.) — Tim can change behavior in Setup without code changes
- Portal Schedule Builder UI shows state as visual indicators (draft = dashed, confirmed = solid, etc.)

---

## D-007: Acumatica Integration via Custom Lambda + SQS Queue

**Date:** 2026-05
**Status:** Decided

**Context:** Acumatica has a "concurrent" API call limit shared across all integrations. Harmon has at least one and possibly several other systems hitting their API. We need to integrate without colliding.

**Decision:** Custom AWS Lambda + SQS architecture. Outbound calls queued in SQS, consumed by Lambda at configurable concurrency, with exponential backoff and dead-letter queue. Inbound via Acumatica webhook generic inquiries. No paid connector (Commercient, Celigo, etc.).

**Alternatives Considered:**
- Commercient SYNC — White-glove but $5-10k setup + $300-800/month ongoing. Not aligned with Tim's cost model.
- Celigo iPaaS — Flexible, ~$600-1,800/month. Better than Commercient but still ongoing third-party cost.
- Direct synchronous Lambda calls (no queue) — Vulnerable to rate-limit collisions and creates user-facing failures.

**Rationale:** Tim already has the Lambda + Salesforce integration pattern from TAG. Adding Acumatica is incremental work, not a new platform. SQS handles the rate-limit problem elegantly. Cost: pennies per month at Harmon's volume.

**Implications:**
- Queue infrastructure is foundational; build it early
- Configurable concurrency lets us tune up after observing Acumatica's actual behavior
- Permanent failure routing to DLQ requires alerting (CloudWatch + email/SMS to Tim)
- Time-sensitive operations (customer creation on deal close) need to be flagged as high-priority in the queue

---

## D-008: Project Templates Driven from Acumatica Side

**Date:** 2026-05
**Status:** Decided

**Context:** Harmon uses pre-built Acumatica templates for both residential and commercial job setup. Many POs are cut at template-driven project creation.

**Decision:** Trigger Acumatica's template-based project creation via REST API rather than replicating template logic in Salesforce. Our integration sends template ID, customer reference, address, watts, and required custom fields. Acumatica handles the template expansion.

**Alternatives Considered:**
- Build all project setup logic in Salesforce and create line items individually — Brittle, duplicates Acumatica's accounting setup, and breaks when their templates change.

**Rationale:** Templates live where the accounting team manages them. Their changes flow through naturally without code updates on our side.

**Implications:**
- Need to capture template IDs from Harmon (residential vs commercial, possibly variants)
- Need to confirm custom PO field mapping with their team
- If template logic changes, our integration adapts automatically as long as the API payload structure remains compatible

---

## D-009: PO Credit Tracking Built on Salesforce Side

**Date:** 2026-05
**Status:** Decided

**Context:** Acumatica's PO system does not natively trace credits and returns against POs. Harmon called this out as a recurring pain point.

**Decision:** Build `PO_Credit__c` custom object in Salesforce, related to a `Purchase_Order__c` parent. Credits captured manually by PMs in the portal initially, with potential to ingest vendor credit events from Acumatica's API if available.

**Alternatives Considered:**
- Wait for Acumatica to add the feature — Indefinite timeline, not actionable.
- Build it in Acumatica via customizations — Requires Acumatica development expertise we don't have, plus VAR involvement.

**Rationale:** Salesforce-side is fully under our control. Surface in the portal as a tab on the PO record. Solves a stated pain point with low engineering cost.

**Implications:**
- Need to define the data structure with Harmon's PM team
- Reporting on PO credits becomes a Salesforce report we surface in the portal
- Phase 2 or later feature, not critical path for Phase 1

---

## D-010: Pricing Model — Per-Module Subscription with Ops-Volume Discounts

**Date:** 2026-05
**Status:** Decided

**Context:** Need a pricing model that works for Harmon and as a template for future clients.

**Decision:** Constructive Operations bills:
1. **Fixed-price buildout per phase** (one-time per phase)
2. **Per-module monthly subscription** based on which CRM modules the client uses (Residential, Commercial, Service, Sales/Core)
3. **Operations volume discount** that reduces the monthly subscription based on how many back-office service projects the client gives Constructive Operations at $800/project. Discount formula: 5% of project ops fees applied as a discount against the subscription, capped at the subscription cost.

**Alternatives Considered:**
- Pure per-user pricing — Doesn't fit because Harmon has no Salesforce users.
- Pure ops-volume pricing — Removes the subscription floor and creates revenue volatility.
- Flat all-in monthly — Doesn't reward clients for engaging Constructive Operations for ops.

**Rationale:** Creates the right incentive: clients who lean on Constructive Operations get the CRM almost free; clients who only want the CRM pay full freight. Predictable revenue floor plus upside as ops volume grows. Modular pricing accommodates future clients who only need part of the platform.

**Implications:**
- Need clear module boundaries in the platform
- Operations volume tracked monthly; discount calculated and applied automatically
- Contract structure needs to spell out how the discount works and the cap

---

## D-011: All Third-Party Infrastructure Costs Absorbed by Constructive Operations

**Date:** 2026-05
**Status:** Decided

**Context:** Salesforce, AWS, Supabase, Vercel, Twilio, FullCalendar Premium, SendGrid, etc. — who pays?

**Decision:** Constructive Operations absorbs all third-party infrastructure costs as part of the per-module subscription. Harmon sees one line-item per module per month.

**Alternatives Considered:**
- Pass-through billing — More transparent but creates procurement complexity for Harmon and exposes our cost basis.

**Rationale:** Simpler procurement for Harmon. Constructive Operations manages all vendor relationships and absorbs cost-of-goods. Margins built into the subscription pricing.

**Implications:**
- Pricing must include realistic projections of infrastructure cost growth as Harmon scales
- Constructive Operations bears the risk of unexpected infrastructure spikes (e.g., Twilio overages from a heavy SMS month)
- Need cost monitoring across all services to avoid margin erosion

---

## D-012: Document Storage Migrated from Dropbox to S3

**Date:** 2026-05
**Status:** Decided

**Context:** Harmon stores documents in Dropbox today. Migration is in scope.

**Decision:** All documents migrate to AWS S3, organized by project, customer, or category. References stored in Salesforce records as URL fields. Portal renders documents inline where possible and provides download links otherwise.

**Alternatives Considered:**
- Continue using Dropbox via API — Adds another vendor relationship and integration to maintain.
- Salesforce Files / Content — Storage limits and per-file costs at scale.

**Rationale:** S3 is already in our stack for TAG. Cheap, reliable, integrates cleanly with our Lambda layer. One less third-party platform.

**Implications:**
- Migration is a real workstream (script and verify file moves from Dropbox to S3)
- Need to preserve folder structure or remap to project-based organization
- Versioning and audit on critical documents handled via S3 versioning + Salesforce-side metadata

---

## D-013: SiteCapture Integration Deferred

**Date:** 2026-05
**Status:** Decided

**Context:** Harmon uses SiteCapture for field documentation but on the basic plan, which does not include API access (the same plan-tier gotcha pattern we surfaced for Acumatica and HCP).

**Decision:** Continue with Harmon's existing SiteCapture workflow as-is. Revisit integration only if Harmon upgrades their SiteCapture plan.

**Alternatives Considered:**
- Replace SiteCapture entirely — Out of scope; they like it and it works for them.
- Build photo capture in our PWA to replace SiteCapture — Possible long-term but not Phase 1 priority.

**Rationale:** Don't fix what isn't broken. Field techs already use SiteCapture comfortably. Integrating later, when their plan allows, is straightforward.

---

## D-014: Platform Naming — Sundial

**Date:** 2026-05
**Status:** Decided

**Context:** Need a product name for the platform that can be used in client-facing documents, the portal UI, and the codebase.

**Decision:** The platform is named **Sundial**.

**Implications:**
- All custom Salesforce objects use `Sundial_` prefix
- The portal UI brand is Sundial (Harmon branding layered on top for their deployment)
- Repository path uses `harmon-crm` for the Harmon-specific build, but the product itself is Sundial across future deployments
- SOW and external documents reference Sundial as the platform name

---

## D-015: Sundial_User__c Custom Object for Portal Users

**Date:** 2026-05
**Status:** Decided (supersedes earlier informal discussion of using standard Account)

**Context:** Portal users need to be represented in Salesforce with a hierarchy (Client, Dealer, Sales Manager, Sales Rep). Considered using standard Account vs a custom object.

**Decision:** Use a custom object `Sundial_User__c` to represent portal users.

**Alternatives Considered:**
- Standard Account — Already used in Constructive Operations org for other purposes. Semantically overloaded (Account = customer in standard SF). Risk of confusion and namespace collision.
- Custom Dealer_Account__c pattern (TAG-style) — Could work but the "Dealer" naming doesn't generalize cleanly across the four-level hierarchy.

**Rationale:** Custom `Sundial_User__c` is namespace-clean, doesn't collide with standard Account semantics, supports all four hierarchy levels uniformly, and matches the pattern that scales for future Sundial tenants beyond Harmon.

**Implications:**
- Standard Account remains available for vendor records and any other use
- Hierarchy is implemented via `Hierarchy_Level__c` picklist + `Parent_User__c` self-lookup
- Salesforce native role hierarchy is NOT used to drive portal visibility (Harmon users don't have SF licenses); visibility is enforced at the portal layer by traversing the `Parent_User__c` chain in SOQL queries

---

## D-016: Sundial_Customer__c as Customer/Address Hub with Snapshot Pattern

**Date:** 2026-05
**Status:** Decided

**Context:** Solar businesses think of "the customer" as both a person and an address. Address is the durable concept (system is bolted to a specific roof); the occupant changes over time. Need a clean way to handle Lead → Opportunity → Customer lifecycle, plus changes of ownership and contact updates over time.

**Decision:** Single custom object `Sundial_Customer__c` serves as the customer/address hub. It represents the current occupant and contact information at a given address. Used as Lead, Opportunity, and ongoing Customer record throughout the lifecycle. Status picklist tracks where in the lifecycle a record is.

To preserve historical accuracy, each project record (Sundial_Solar__c, Sundial_Roofing__c, Sundial_Commercial__c, Sundial_Service__c) snapshots customer name, address, primary phone, and primary email at the time the project is created. The lookup to Sundial_Customer__c remains for current-state queries; the snapshot fields preserve "who was here when this work was done."

**Alternatives Considered:**
- Separate Site/Property object with a child Occupant History object — More technically pure but introduces additional objects and makes portal queries more complex. The snapshot pattern achieves the same goal with simpler architecture.
- Standard Lead → Account/Contact → Opportunity pattern — Familiar to SF veterans but requires three or four objects to model the same data, increases lead conversion friction, and doesn't fit the solar industry mental model.

**Rationale:** "Customer" is how solar companies talk about this concept and how the Harmon team will read the portal. The snapshot pattern gives us historical accuracy without an extra object. Single-object lifecycle eliminates the Lead conversion step.

**Implications:**
- Status field on Sundial_Customer__c drives whether a record appears in Lead pipeline, Opportunity pipeline, or Customer views
- Snapshot Flow fires on project creation to populate the at-the-time fields
- Cross-project queries via the Customer hub work cleanly: "show me all projects at this address" joins through Sundial_Customer__c

---

## D-017: Four Separate Project Objects (Not Record Types)

**Date:** 2026-05
**Status:** Decided (closes the D-014 open question from previous version)

**Context:** Project work falls into four categories at Harmon: residential solar, roofing, commercial solar, and service. Need to decide whether to use a single Project object with Record Types or four separate custom objects.

**Decision:** Four separate custom objects: `Sundial_Solar__c`, `Sundial_Roofing__c`, `Sundial_Commercial__c`, `Sundial_Service__c`.

**Alternatives Considered:**
- Single `Sundial_Project__c` with Record Types per category — Would enable cleaner cross-project reporting and shared automations, BUT Salesforce has a 500-field-per-object limit. Each of the four project types has hundreds of fields. Four record types on one object would exceed the field cap.

**Rationale:** The 500-field limit is the dispositive technical constraint. Combined with the genuine differences in workflows, communications, and automations between the four categories, separation is the right architectural call. Cross-project queries are slightly harder (UNION across objects, or query via the Sundial_Customer__c hub) but manageable.

**Implications:**
- Cross-project reporting requires either parent-child reporting through Sundial_Customer__c, or UNION queries
- Automations and communication flows are maintained per object (with shared helper patterns to reduce duplication)
- Each project object has its own page layouts, validation rules, and field set
- Combined work (e.g., residential solar with a reroof) creates two related records: a Sundial_Solar__c and a Sundial_Roofing__c, linked via lookup fields

---

## D-018: Sundial_Service_Visit__c as Child of Sundial_Service__c

**Date:** 2026-05
**Status:** Decided (refines D-003 with final naming)

**Context:** Service tickets often involve multiple visits (initial diagnosis, parts ordered, return visit to complete). Time tracking across paused-and-resumed work was Harmon's biggest HCP pain point.

**Decision:** `Sundial_Service__c` is the parent ticket. `Sundial_Service_Visit__c` is a child object with master-detail (or required lookup) to the parent. Each visit has its own time fields, tech assignment, clock in/out coordinates, geofence verification, notes, and photos. Roll-up summary fields on the parent ticket aggregate total time, total visits, total materials cost.

**Rationale:** Solves the HCP pain point directly. Each visit is a discrete time-tracked entity. Multi-tech jobs handled via multiple visit records under one ticket. Photos and materials live at the visit level where they're captured, with roll-up visibility at the ticket level.

**Implications:**
- Mobile PWA creates a Sundial_Service_Visit__c record on tech clock-in and updates it on clock-out
- GPS coordinates captured at clock-in and clock-out enable geofence verification
- Office review at ticket completion can see all visits as a timeline
- Reporting on tech utilization aggregates Visit records

---

## D-019: Sundial_Solar__c → Solar_Project__c Mirror via Flow

**Date:** 2026-05
**Status:** Decided

**Context:** Constructive Operations' existing `Solar_Project__c` object is used by the CO internal team for back-office services. When Harmon hands a residential solar project to CO for ops services, the CO team needs the data in their familiar Solar_Project__c object.

**Decision:** Salesforce Flow mirrors data from Sundial_Solar__c to Solar_Project__c when a flag or stage transition indicates handoff to CO. Mirror is primarily one-way (Sundial → Solar_Project__c) with specific operational fields flowing back (install date confirmations, document approvals).

**Alternatives Considered:**
- Bidirectional sync — More complex, requires field-level source-of-truth rules and conflict resolution. Probably overkill.
- Use Sundial_Solar__c as the only object and retire Solar_Project__c — Would require migrating CO's existing tooling and workflows. Out of scope for this engagement.

**Rationale:** Decouples Sundial functionality from CO ops handoff (Sundial works whether or not the project goes to CO). Preserves CO's existing tooling. Flow is configurable and maintainable.

**Implications:**
- Field-by-field source-of-truth map needs to be defined and documented (will live in docs/integrations/co-ops-sync.md)
- Mirror failures must not block Sundial functionality
- Audit log captures every sync event

---

## D-020: Standard Asset for Installed Systems

**Date:** 2026-05
**Status:** Decided

**Context:** Need a Salesforce object to represent installed solar systems (and other equipment) at customer sites. Service tickets need to relate to specific installed systems; warranty queries need to query against them.

**Decision:** Use standard Salesforce `Asset` with custom fields added. Each installed system gets one Asset record. Asset is linked to `Sundial_Customer__c` via a custom lookup field, and to the originating `Sundial_Solar__c` or `Sundial_Commercial__c` via custom lookup fields.

**Rationale:** Standard Asset is purpose-built for this exact use case (equipment installed at customer locations with serial numbers, warranties, and service history). Don't reinvent.

---

## D-021: Standard Pricebook2/Product2/PricebookEntry for Service Catalog

**Date:** 2026-05
**Status:** Decided

**Context:** The HCP price book is a feature Harmon's service team specifically values. Office staff add products and pricing; service tickets reference them.

**Decision:** Use standard `Pricebook2`, `Product2`, and `PricebookEntry` for the service price book.

**Rationale:** Standard objects do exactly what's needed. Salesforce-native reporting works out of the box. Updates by office staff use familiar Salesforce UI patterns (we'll surface this in the portal).

---

## D-022: Sundial Platform Branding

**Date:** 2026-05
**Status:** Decided

**Context:** The platform needs a name for client-facing documents and the portal UI itself.

**Decision:** Platform name is **Sundial**. Used in SOW, terms documents, and the portal UI. Referenced sparingly in formal documents (not as a marketing campaign, just as the product name where it belongs). Custom Salesforce objects use `Sundial_` prefix.

---

## D-023: Three-Phase Delivery Model

**Date:** 2026-05
**Status:** Decided (revised from earlier two-phase and three-phase variants during SOW iteration)

**Context:** Need a phasing model that lets Harmon adopt the platform at a sustainable pace, evaluate outcomes between phases, and prioritize the modules that matter most to their operation first.

**Decision:** Three phases:
- **Phase 1:** Core Platform foundation, Acumatica integration, Residential Solar module, Roofing module ($45,000, 10-14 weeks)
- **Phase 2:** Service Operations module replacing HCP ($30,000, 8-12 weeks)
- **Phase 3:** Commercial Solar module + feature improvements + advanced capabilities ($20,000, 6-10 weeks)

Total: $95,000 across three phases.

**Rationale:** Residential and roofing are Harmon's biggest volume. Service is the biggest pain (no Acumatica integration). Commercial is lower volume and can wait for the platform to mature. Sunbase stays alive through Phases 1 and 2 for modules not yet migrated; fully decommissioned at Phase 3 go-live. HCP decommissioned at Phase 2 go-live.

---

## D-024: Dropbox Retained as Document Mirror

**Date:** 2026-05
**Status:** Decided

**Context:** Originally planned to replace Dropbox entirely with AWS S3. Harmon expressed preference for retaining Dropbox so they have direct access to their document set outside the Sundial platform.

**Decision:** AWS S3 is the primary document storage and manipulation layer for Sundial. Documents are automatically copy-synced to Harmon's existing Dropbox in the background so Harmon retains a familiar, accessible mirror of every document.

**Rationale:** Addresses the data ownership comfort directly. Costs little (Dropbox already paid for; sync logic is straightforward). Mitigates lock-in concern.

**Implications:**
- Lambda function handles the AWS-to-Dropbox sync
- Sync is one-way (AWS → Dropbox); Sundial does not pull changes from Dropbox back into AWS
- Migration moves existing Dropbox documents into S3 as the source of truth, then continues to sync new uploads back

---

## D-025: Multi-Client Deployment Architecture (Shared Backend, Forked Frontend)

**Date:** 2026-06
**Status:** Decided (the `Client__c` tenant-isolation anchor is refined by D-034, which gives the tenant a dedicated `Sundial_Tenant__c` object as its target; the shared-backend/forked-frontend pattern itself is unchanged). **Amended 2026-10-09** (Amendment 1, below): harmon-crm is the template; forks are checked against `docs/portal-feature-inventory.md` + their `CLIENT_DIVERGENCE.md`. As built, the Lambdas and the Supabase project are shared too (D-078).

**Context:** Sundial is being built first for Harmon but is intended as a platform that can serve multiple clients over time. Need a deployment architecture that supports scaling to additional clients without rebuilding the platform per client.

**Decision:** Shared backend, forked frontend pattern.

- **Shared across all Sundial deployments:** Salesforce org, Sundial_* custom objects, Sundial Integration User, Connected App, Lambda code (in a shared NPM package), all third-party integrations, AWS infrastructure
- **Forked per client:** React/Vite repo, Vercel deployment, Supabase project, branding, custom field configurations, module enablement, custom layouts

The Harmon repo evolves into a canonical `sundial-template` repo. New clients fork from the template. Customization defaults to a `client-config.ts` file; code-level forking only when configuration cannot express the customization.

**Alternatives Considered:**
- True multi-tenant single frontend — More architecturally pure but requires upfront investment in tenant context propagation throughout the React tree, branding theming engine, and feature-flag-driven UI rendering. Overkill for the target client count.
- Per-client everything (separate SF orgs, separate Lambda functions, fully independent) — Maximum isolation but unmaintainable economics for a solo dev.

**Rationale:** Right-sized for the target scale (under 10 clients in the first two years per Tim's direction). Salesforce-side sharing via `Client__c` lookup keeps tenant data isolated. Forked frontend gives each client room for genuine customization without polluting the shared layer. Past 10 clients, revisit toward true multi-tenant.

**Implications:**
- Every Lambda query must enforce `Client__c` filtering based on authenticated user's tenant context. Hard rule.
- Lambda code lives in a shared NPM package (`@constructiveops/sundial-core`) consumed by each client's Lambda deployment.
- Frontend customization defaults to config; code-fork is the escape hatch with explicit `CLIENT_DIVERGENCE.md` documentation.
- New client onboarding follows a documented checklist (1-2 days target).

Full pattern documented in `docs/multi-client-deployment.md`.

**Amendment 1 (2026-10-09): the feature inventory and `CLIENT_DIVERGENCE.md` are how a fork is kept whole.**

*Context.* Four weeks of Service-module work (2026-09-10 → 10-07: ~50 harmon-crm commits — the office screens, the tech app, the dispatch board and events, card on file, the hosted pages, the Service Club, notifications and push, the server-side lists, company customers, the photo viewer) landed in harmon-crm and nowhere else. The one fork that exists, `conops-demo`, was copied on 2026-09-30 and already lacks everything after that commit; nothing said so. Several features also carry a setup step nobody had written down — the clearest is **Download all as zip**, which is client-side code but `fetch()`es every photo from S3, so it works only while the `sfsolproj` bucket's own CORS allows the portal origin. And the "Spinning Up a New Client" checklist still described the D-025 design (a Supabase project, Lambdas and an S3 prefix per client, a `sundial-template` repo), not what D-078 built.

*Decision.*
1. **harmon-crm is the template.** There is no `sundial-template` repo; a new client's portal is a copy of harmon-crm at a recorded commit.
2. **`docs/portal-feature-inventory.md` (this repo) is the manifest of what the portal platform includes** — one row per user-facing capability: the harmon-crm commit and files, the sundial-core dependency it needs (route → Lambda, SQL file, Secrets Manager block, EventBridge rule, S3 CORS — or client-side only), whether it is Platform, Config or Harmon-specific Code, and the step a new client repeats. Rows carry the commit they arrived in, so a fork's gap is "every row after its copy commit".
3. **Each fork's `CLIENT_DIVERGENCE.md` (repo root) lists every deliberate difference** — what was removed, re-labelled, hidden or overridden, and the upstream commit it was copied from (`conops-demo`'s is the model). **A fork is checked by walking the inventory: every row is present and working, or named in `CLIENT_DIVERGENCE.md`.** Anything else is a missing improvement.
4. **The inventory is maintained in the same change as the feature:** a PROGRESS entry (here or in harmon-crm) that adds a platform-level portal feature adds its row. Standing rule in CLAUDE.md → Documentation Requirements.
5. **The new-client checklist describes the code as built** (`docs/multi-client-deployment.md`, rewritten 2026-10-09): a `Sundial_Tenant__c` record, per-slug blocks in `sundial/brand` / `twilio` / `stripe` / `service-club`, the portal origin in the six-file CORS allowlist + Supabase Auth's redirect list + the bucket's CORS, a forked repo and Vercel project — and nothing per client in Salesforce sharing, Lambdas, Supabase or S3.

*Consequences.* Porting an improvement to a fork is now an explicit list, not archaeology. The inventory surfaced template debt to clear before the next client: harmon-crm lacks the tenant lock `conops-demo` added (a login works at any tenant's URL on the shared Supabase project); its `client-config.ts` is mostly unread; 13 files import Harmon's logo directly; `SERVICE_TIMEZONE`, `SERVICE_SHOP_LATLNG`, `REMINDER_HOUR` and `EMAIL_REPLY_TO` are one value per Lambda and therefore Harmon's for every tenant. Recorded, not fixed here (TASKS.md). Documentation only — no code, no deploy.

---

## D-026: Commercial Gantt Milestones via Direct Fields, Not Child Object

**Date:** 2026-06
**Status:** Decided

**Context:** Commercial solar projects need a Gantt-style visualization of milestones (Site Assessment, Design, Permitting, Procurement, Construction, Commissioning, PTO, Closeout) with start/end dates and percent complete. Considered using a child Milestone object versus direct fields on `Sundial_Commercial__c`.

**Decision:** Direct fields on `Sundial_Commercial__c`. Each milestone gets four fields: `{Milestone}_Start__c`, `{Milestone}_End__c`, `{Milestone}_Status__c`, `{Milestone}_Percent_Complete__c`. Eight milestones × four fields = 32 fields, well within the 500-field budget for the object.

**Alternatives Considered:**
- Child `Sundial_Project_Milestone__c` object — More flexible (variable milestone count, custom milestones per project) but adds another object to maintain and queries become parent-child. Overkill for Commercial's relatively fixed lifecycle.

**Rationale:** Commercial projects follow predictable milestone phases. Field-based approach keeps the data model flat, reportable, and easy to query for Gantt rendering. Per Tim's direction to minimize object count.

**Implications:**
- Gantt visualization queries flat fields on a single object, no joins
- This pattern is Commercial-only; Residential Solar and Roofing use the standard `Stage__c` picklist
- If a future client needs variable milestones per project, we revisit toward a child object pattern

---

## D-027: Sundial_Service_Visit__c Serves Multiple Work Types via Visit_Type__c Picklist

**Date:** 2026-06
**Status:** Decided (refines D-018)

**Context:** The mobile PWA needs to support not just service techs but also field solar installers, roofing crews, and (future) commercial install crews. All need GPS, clock in/out with geofencing, notes, and photo capture. Considered universal `Sundial_Work_Session__c` object versus parallel `Sundial_Install_Visit__c`, versus extending the existing `Sundial_Service_Visit__c`.

**Decision:** Extend `Sundial_Service_Visit__c` with a `Visit_Type__c` picklist (Service, Solar Install, Roofing Install, Commercial Install) and add lookup fields for each project object. The relationship to the parent becomes a lookup (rather than master-detail), with a validation rule enforcing that exactly one of the four parent lookups is populated and matches the Visit_Type.

The PWA displays different fields based on context: service techs see service-related fields under a Service tab; solar installers see solar project fields under a Solar tab. Same underlying object, same GPS/clock functions, different UI display.

**Alternatives Considered:**
- Universal `Sundial_Work_Session__c` (recommended initially) — Cleanest data model but Tim prefers to keep object count low.
- Separate `Sundial_Install_Visit__c` (parallel objects) — Maintains master-detail relationships but doubles maintenance for fundamentally similar code paths.

**Rationale:** Per Tim's direction, this approach keeps the SF object count flat while still supporting multiple work types. The PWA's UI variation handles display differences; the underlying object captures the universal data points.

**Implications:**
- We lose master-detail roll-up summaries to the parent ticket/project. Roll-ups are rebuilt via Apex trigger or Flow on visit close.
- Validation rules enforce data integrity (exactly one parent lookup populated, matching Visit_Type)
- The PWA has conditional rendering based on Visit_Type
- Same object queried by service reports and install reports with appropriate filters

---

## D-028: Salesforce Data Caching in Supabase

**Date:** 2026-06
**Status:** Decided

**Context:** Salesforce API limits are shared across all uses of the org, including multiple Sundial clients, Zapier automations, admin work, and other integrations. Direct queries to Salesforce on every portal page load would exhaust the API budget under realistic load.

**Decision:** Cache key Salesforce data in the per-client Supabase project. Reads hit cache first; writes go to Salesforce then update cache. Cache invalidation via Supabase Realtime broadcasts and Salesforce Platform Events.

Estimated API call reduction: 80-95 percent versus a no-cache design.

**Alternatives Considered:**
- In-memory caching at the Lambda layer — Doesn't persist across cold starts, fragments across Lambda instances
- Redis/ElastiCache — Adds infrastructure cost and complexity; Supabase Postgres performs adequately

**Rationale:** Supabase is already in the stack for auth, chat, and file metadata. Reusing it as the cache layer adds no new infrastructure. Postgres performance is more than adequate for the read volume.

**Implications:**
- Every Sundial_* object has a corresponding cache table in Supabase
- Lambda read path: cache check → SF fallback on miss
- Lambda write path: SF write → cache update → Realtime broadcast
- Salesforce Platform Events propagate out-of-band changes to the cache
- Critical operations (payments, scheduling commits, Acumatica writes) bypass cache and read fresh

Full pattern documented in `docs/caching-architecture.md`.

---

## D-029: File Storage Architecture (S3 Folder Per Salesforce Record ID)

**Date:** 2026-06
**Status:** Decided (significant departure from the TAG portal's URL-field-per-document pattern)

**Context:** Need a file storage pattern that scales beyond a fixed set of document types, supports tagging/categorization, integrates with Salesforce-native file access, and syncs to Harmon's Dropbox.

**Decision:** Files live in S3 at the path `{tenant_id}/{object_type}/{sf_record_id}/{filename}`. File metadata (filename, uploader, upload date, category, etc.) lives in Supabase, not Salesforce, to avoid API consumption on file listings.

Each Sundial record has a Files tab in the portal showing all files in its folder, with upload, download, search, and related-files navigation. Lambda functions handle list/upload/download/delete with tenant-isolated presigned URLs.

**Alternatives Considered:**
- URL field per document type on Salesforce (TAG portal pattern) — Limits to predefined document types, hits field count limits, doesn't scale across modules
- File metadata in Salesforce — Higher API consumption on every file list
- Salesforce native Files / Content — Storage limits, per-file costs, doesn't align with Dropbox or XFiles Pro

**Rationale:** The folder-per-record pattern is unbounded, supports any file category without schema changes, and aligns cleanly with how XFiles Pro and Dropbox expect to organize files. Salesforce record ID as folder name is the keystone choice.

**Implications:**
- S3 versioning enabled for safety
- Presigned URLs with 15-minute expiration enforce tenant isolation
- Soft delete with configurable retention; hard delete via scheduled cleanup
- Files Tab on every Sundial record (Phase 1 deliverable across all four modules' records)

Full architecture documented in `docs/file-storage.md`.

---

## D-030: XFiles Pro Integration for Salesforce-Native File Access

**Date:** 2026-06
**Status:** Decided

**Context:** Tim uses XFiles Pro (Salesforce AppExchange app) to view S3 files inside Salesforce as if they were native attachments. Want Sundial files to be visible in Salesforce without additional sync logic.

**Decision:** Configure XFiles Pro to read from the same S3 bucket and folder structure that Sundial writes to. Because both use Salesforce record ID as the folder name, XFiles Pro automatically finds the right files for each Sundial_* record without any sync between Sundial and Salesforce.

**Rationale:** Single source of truth (S3), multiple read surfaces (Sundial portal, Salesforce via XFiles Pro, Dropbox mirror). No data duplication, no sync overhead, no risk of drift.

**Implications:**
- Files uploaded via the portal are immediately accessible in Salesforce via XFiles Pro
- Tim has full file visibility in Salesforce without logging into the portal
- IAM configuration: XFiles Pro gets a read role for the bucket; write role optional if Tim wants Salesforce-side uploads
- The folder naming convention (SF record ID) becomes architecturally load-bearing across three systems

---

## D-031: Cross-Module Project Ties (Service Carries Originating Project Lookups)

**Date:** 2026-06
**Status:** Decided

**Context:** Solar, Roofing, and Commercial projects flow into Service after PTO for warranty and future service work. Service techs need context from the original install.

**Decision:** `Sundial_Service__c` carries lookup fields back to the originating project:
- `Originating_Solar_Project__c` → Sundial_Solar__c
- `Originating_Commercial_Project__c` → Sundial_Commercial__c
- `Originating_Roofing_Project__c` → Sundial_Roofing__c

These lookups are populated automatically when a service ticket is created for a system installed by Harmon (via the `Installed_System__c` Asset link, which itself references the originating project), or manually when context is added later.

**Implications:**
- Service Ticket Detail UI surfaces "Original install completed on [date] by [crew]" context
- File system's "Related Files" feature pulls install photos and contracts from the originating project to the service ticket view
- Service tech PWA can show install history and system specs without leaving the ticket

---

## D-032: Aurora and Roofr Integrations via Zapier (Out of Sundial Build Scope)

**Date:** 2026-06
**Status:** ~~Decided~~ — **SUPERSEDED by D-047 (2026-08-03) for the Aurora half.** Aurora is now a first-class, in-build Sundial integration (`sundial-aurora-push`, `sundial-aurora-webhook`, `docs/integrations/aurora-api-reference.md`), not a Zapier flow. The Roofr half of this decision still stands.

**Context:** The signed SOW mentions Aurora integration for project creation and Roofr for roofing budget generation. Need to clarify whether these are built into Sundial or handled externally.

**Decision:** Both Aurora and Roofr integrations are handled by Zapier webhooks that create Salesforce records directly. The Sundial build does not include Aurora or Roofr integration code. Tim manages these Zaps independently.

**Rationale:** Zapier already handles this well for similar use cases at Constructive Operations. No reason to duplicate the work in Sundial Lambda.

**Implications:**
- Salesforce records created by Zapier carry the appropriate `Client__c` value (Harmon) so they appear in the Sundial portal
- Sundial caching layer picks up Zapier-created records via Platform Events the same way it picks up any other out-of-band change
- No Aurora or Roofr documentation needed in the Sundial workspace

---

## D-033: Shared S3 Bucket with XFiles Pro (sfsolproj) and SUNDIAL Prefix

**Date:** 2026-06
**Status:** Decided (refines D-029)

**Context:** D-029 specified a dedicated `sundial-files` S3 bucket with paths formatted as `{tenant_id}/{object_type}/{sf_record_id}/{filename}`. Tim's existing XFiles Pro installation in Salesforce is bound to a single bucket (`sfsolproj`) and cannot point to a separate bucket. To achieve the goal of unified file access across Sundial and Salesforce, both systems must use the same bucket.

**Decision:** Sundial uses the existing `sfsolproj` S3 bucket. All Sundial files live under the top-level prefix `SUNDIAL/`, keeping them clearly separated from XFiles Pro's other files. Path format becomes `SUNDIAL/{sf_record_id}/{filename}`. Full URLs look like `https://sfsolproj.s3.us-west-1.amazonaws.com/SUNDIAL/a01XX000003ABCD/proposal.pdf`.

**Alternatives Considered:**
- Separate Sundial bucket with sync logic between Sundial and XFiles Pro — Defeats the architectural keystone of "one source of truth, three views" and adds sync complexity.
- Reconfigure XFiles Pro to point at a Sundial bucket — XFiles Pro instances are bound to a single bucket and reconfiguring would disrupt the existing Salesforce file workflow.

**Rationale:** A shared bucket with a clear path prefix achieves the unified-access goal with minimum complexity. IAM policy on the Lambda execution role scopes Sundial's permissions to the `SUNDIAL/` prefix only, preventing accidental interference with XFiles Pro's other files.

**Implications:**
- The `{tenant_id}` path segment is dropped. Tenant isolation moves entirely into Lambda code (every Lambda must enforce tenant filtering by checking the SF record's `Client__c` value before granting file access). Acceptable for the under-10-clients scale targeted.
- The `{object_type}` path segment is dropped. Tim's existing XFiles Pro install (Solar_Project__c at `OPS/{record_id}/`) confirms that SF record ID alone is sufficient; Sundial mirrors this pattern as `SUNDIAL/{record_id}/`. XFiles Pro requires manual per-object setup in Salesforce; see CLAUDE.md XFiles Pro Configuration Tasks for the per-object checklist.
- Lambda execution role IAM policy scopes S3 actions to `arn:aws:s3:::sfsolproj/SUNDIAL/*` to prevent Lambda from accessing non-Sundial files in the bucket.
- The `sundial-dropbox-sync` Lambda's S3 trigger is filtered to the `SUNDIAL/` prefix so it does not fire on XFiles Pro's other uploads.
- Lifecycle rules (Glacier transition after 365 days) are scoped to the `SUNDIAL/` prefix to leave XFiles Pro's lifecycle behavior unchanged.

**Future Multi-Client Considerations:**
- If a second Sundial client is onboarded, paths could become `SUNDIAL/{client_id}/{sf_record_id}/` to add some path-level separation, but XFiles Pro for that second client would need its own bucket (since XFiles Pro is single-bucket per instance). Cross-bucket federation in Sundial Lambda code would handle the multi-client read/write.
- Alternative: each future client gets its own bucket and XFiles Pro instance; Sundial Lambda code routes by tenant context.

---

## D-034: Dedicated Sundial_Tenant__c Object as Tenant Anchor

**Date:** 2026-06
**Status:** Decided (refines D-025)

**Context:** The multi-client model isolates tenant data via a `Client__c` lookup on every Sundial object (D-025). That lookup originally targeted the top-level `Sundial_User__c` record (the one with `Hierarchy_Level__c` = "Client") — effectively treating the tenant as a user record. As the model matured, conflating "the tenant" with "a user" became awkward: a tenant is an organization, not a person, and tenant-level metadata had no clean home that wasn't a user record. We needed a stable, dedicated identity for each tenant that maps cleanly to the application-layer tenant identifier (`VITE_TENANT_ID`, the S3 tenant prefix, and `client-config.ts`).

**Decision:** Create a dedicated Salesforce object, `Sundial_Tenant__c`, as the tenant anchor for the multi-client model. Its standard `Name` field holds the tenant slug; the first record is named `harmon`, matching `VITE_TENANT_ID`, the S3 tenant prefix, and `client-config.ts`. The `Client__c` lookup (API name unchanged: `Client__c`) now targets `Sundial_Tenant__c` instead of a `Sundial_User__c` record. `Client__c` still lives on every Sundial object as the per-tenant isolation anchor.

The object is intentionally minimal — no fields beyond `Name` for now. Additional tenant metadata can be added later if a need arises.

The "Client" `Hierarchy_Level__c` value on `Sundial_User__c` still exists as a user permission tier; that is now a separate concept from tenant ownership. The prior "tenant is effectively the top-level Client user" approach is superseded by this ADR for the purpose of tenant anchoring.

**Alternatives Considered:**
- **Top-level Client user as the tenant (prior approach)** — Overloads a user record with organization-level identity. A tenant is not a person; tenant metadata does not belong on a user record. Superseded by this decision.
- **Overload the standard `Account` object as the tenant** — Standard `Account` is already used in the shared Constructive Operations org for customers and vendors. Reusing it for tenant identity risks semantic collision and accidental cross-contamination in an org shared with Constructive's own operations. Rejected.
- **Plain text slug only (no object, just a string field)** — A bare `Client__c` text field would carry the slug but give nothing to look up to, no referential integrity, and no place to hang future tenant metadata. Rejected in favor of a real lookup target.

**Rationale:** A tenant is an organization, not a person — it deserves its own object. A dedicated `Sundial_Tenant__c` keeps tenant identity and metadata off user records, avoids overloading the standard `Account` object in an org shared with Constructive Operations, and gives a clean slug-to-tenant mapping that lines up with the application-layer tenant identifier across the frontend (`VITE_TENANT_ID`, `client-config.ts`) and S3 (tenant prefix).

**Zero-Code-Change Confirmation:** `GET /auth/me` returns `Client__c` as `tenant.clientId`. Because the handler treats that value as an opaque ID and does not depend on what object it points to, repointing `Client__c` from `Sundial_User__c` to `Sundial_Tenant__c` required zero code changes to the auth handler.

**Implications:**
- Each Sundial client gets exactly one `Sundial_Tenant__c` record, named with the tenant slug.
- `Client__c` continues to be the hard per-tenant isolation anchor on every Sundial object; every Lambda query still enforces `Client__c` filtering (per D-025).
- The "Client" hierarchy level on `Sundial_User__c` is retained strictly as a user permission tier, decoupled from tenant ownership.
- Schema reference updated in `docs/salesforce-schema.md`.

---

## D-035: Tenant Isolation Key Is the Salesforce Client Record ID (Client__c), Not the Slug

**Date:** 2026-06
**Status:** Decided (refines D-025 and D-034; cross-references D-034's `Sundial_Tenant__c` anchor)

**Context:** Tenant isolation is the hard architectural rule for the multi-client model (D-025): every Lambda query must filter by tenant. As the first read Lambda (`sundial-sf-query`) was built and proven end to end against the live org, the exact isolation key had to be pinned down precisely. Two candidate values exist for "the tenant": the human-readable slug (`harmon`) and the Salesforce `Sundial_Tenant__c` record ID that `Client__c` points to. Using the wrong one — or letting a request influence it — would be a tenant-isolation defect, not a cosmetic bug.

**Decision:** The canonical tenant isolation key is the **Salesforce Client record ID** (the `Sundial_Tenant__c` record ID held in `Client__c`). All isolation filters use it:
- On the Supabase cache, filter on the `client_sf_id` column.
- On Salesforce, filter with `Client__c = '<tenantId>'`.

The tenant **slug** (e.g. `harmon`, sourced from `Client__r.Name` and stored in the cache `tenant_id` column) is a **human label only** and is NEVER used for isolation.

`resolveIdentity` (in `lib/identity.js`) returns both values: `tenantId` (the Salesforce Client record ID — the isolation key) and `tenantSlug` (the label). The tenant value is derived **only** from the verified Supabase token. No request input — path, query string, body, or header — can set or override it.

**Object allowlist (the security spine).** `sundial-sf-query` resolves a short, public object name to a Salesforce object and its cache table through a fixed allowlist. Anything not on the list is rejected with `400 OBJECT_NOT_ALLOWED`. Phase 1 allowlist:

| Public name | Salesforce object | Cache table |
|---|---|---|
| `solar` | `Sundial_Solar__c` | `sundial_solar_cache` |
| `customer` | `Sundial_Customer__c` | `sundial_customer_cache` |
| `roofing` | `Sundial_Roofing__c` | `sundial_roofing_cache` |
| `po` | `Sundial_PO__c` | `sundial_po_cache` |
| `user` | `Sundial_User__c` | `sundial_user_cache` |

**Proving implementation — `sundial-sf-query`.** A cache-first, tenant-isolated **read** Lambda serving two shapes: `GET /sf/{object}` (list) and `GET /sf/{object}/{id}` (single record). It reuses `lib/identity.js` (`resolveIdentity`), `lib/salesforce.js`, and `lib/supabase.js`. Verified end to end against the live org:
- Cache miss falls through to Salesforce and writes the result back to the cache.
- An immediate repeat of the same read serves `source: "cache"`.
- Both `solar` and `customer` objects work.
- An off-allowlist object is rejected with `400 OBJECT_NOT_ALLOWED`.
- A cross-tenant / cross-object ID returns `404 RECORD_NOT_FOUND` (isolation holds — a record outside the caller's tenant is indistinguishable from one that does not exist).

**Alternatives Considered:**
- **Use the slug as the isolation key** — Human-readable but unstable and weak: slugs can be renamed, are not referentially guaranteed, and reading the slug from `Client__r.Name` couples isolation to a mutable label. The record ID is immutable and referentially exact. Rejected.
- **Accept a tenant value from the request** (e.g. a header or query param) — Any request-supplied tenant is an isolation bypass waiting to happen. The tenant must come only from the verified token. Rejected outright.

**Rationale:** The Salesforce record ID is immutable, referentially exact against `Client__c = '<id>'`, and unambiguous across the cache (`client_sf_id`) and Salesforce. Deriving it solely from the verified token closes the request-tampering hole. The allowlist gives a small, auditable surface and turns "unknown object" into a clean 400 rather than an attempted query against an arbitrary object.

**Implications:**
- Isolation filters everywhere key on `client_sf_id` (cache) / `Client__c` (Salesforce); the slug is presentation only.
- New objects become reachable only by adding them to the allowlist with their cache-table mapping.
- The 404-on-cross-tenant behavior is the intended contract: out-of-tenant records are not distinguishable from nonexistent ones.

---

## D-036: Verb-Split Routing for /sf/{object}/{id} (GET → query, PATCH/DELETE → update)

**Date:** 2026-06
**Status:** Decided (clarifies the routing recorded in `docs/api-endpoints.md`)

**Context:** The single-record resource `/sf/{object}/{id}` carries both a read (`GET`) and writes (`PATCH`, `DELETE`). Reads are now served by the proven `sundial-sf-query` Lambda (D-035); writes belong to a separate `sundial-sf-update` Lambda. An earlier draft of `docs/api-endpoints.md` mapped the single-record `GET` to `sundial-sf-update`, which is incorrect now that the read Lambda exists.

**Decision:** Route the `/sf/{object}/{id}` resource by HTTP verb across two Lambdas:
- `GET /sf/{object}/{id}` → **`sundial-sf-query`** (cache-first read; built and proven).
- `PATCH /sf/{object}/{id}` and `DELETE /sf/{object}/{id}` → **`sundial-sf-update`** (writes; not yet built).

`GET /sf/{object}` (list) also routes to `sundial-sf-query`.

**Rationale:** Reads and writes have different cache semantics, different risk profiles, and a different build status. Splitting by verb keeps the read path (cache-first, already verified) cleanly separated from the write path (Salesforce-first, cache update, Realtime broadcast — still to be built) without introducing a sibling-path-variable conflict in API Gateway.

**Implications:**
- `docs/api-endpoints.md` is corrected to show `GET → sundial-sf-query`, `PATCH`/`DELETE` → `sundial-sf-update`.
- Until `sundial-sf-update` is built, `PATCH`/`DELETE` on this resource are not yet functional; `GET` (list and single) is live.

---

## D-037: Sundial Co-Branding Standard for Client Portals

**Date:** 2026-07
**Status:** Decided as a platform standard; **implementation deferred** (post-Friday-demo). Not yet built. Relates to D-025 (shared backend, forked frontend) and D-014/D-022 (Sundial platform naming/branding).

**Context:** Sundial is a white-label-leaning platform: each client portal (harmon-crm is the first) is forked per client and dressed in that client's branding — logo, colors, company name (e.g. Harmon's red `#b92e33` / yellow `#ffc637` and logos). As the platform grows to multiple client forks, we want the Sundial product identity to be consistently present to the daily users of every portal, without competing with the dominant client brand. We need a single, standard co-branding pattern rather than ad-hoc per-client treatments.

**Decision:** Every Sundial-powered client portal uses **client branding as dominant** (client logo, colors, and name lead the experience) **and carries a subtle, consistent Sundial platform signature as co-branding**. The client brand is primary; the platform provider is present but understated.

Two specific, standard placements:

1. **Login page** — a small Sundial mark centered at the bottom of the page, beneath the existing "Harmon Electric · Powered by Sundial" footer text.
2. **Application shell** — a persistent footer on every authenticated page showing the Sundial logo/mark, as a subtle "Powered by Sundial" treatment, so it appears on every shell page automatically.

Both placements must stay visually subtle (muted, small) so they never compete with client branding.

**Alternatives Considered:**
- **Client branding only, no platform signature** — Cleanest for the client but erases Sundial's product identity with the people who use it every day. Rejected; we want understated platform presence.
- **Prominent Sundial branding (header/sidebar co-lockup)** — Too assertive; competes with the client brand and undercuts the white-label feel. Rejected.
- **Per-client, ad-hoc placement** — Inconsistent across forks and easy to drop. Rejected in favor of one standard applied everywhere.

**Rationale:** A co-branding pattern — client brand dominant, platform provider present but understated — reinforces the Sundial product identity to daily users, stays consistent across all current and future client forks, and respects that the portal is first and foremost the client's tool.

**Implementation Notes (for later):**
- This is **frontend work in each client repo** (starting with harmon-crm). It touches the login page and the app shell only.
- **Asset dependency (blocking):** requires a **Sundial mark asset** (transparent-background SVG or small PNG) added to `src/assets/branding/`. This asset is **not yet present in the repo** and must be supplied before implementation. (Client brand assets already live in `src/assets/branding/`; the Sundial mark is the missing piece.)
- The shell footer should be a **shared layout component** so it renders on every authenticated page automatically (single source of truth, not repeated per page).
- Keep it muted and small (e.g. low-emphasis text + small mark) so it never competes with client branding.
- As a forked-frontend standard, this belongs in the `sundial-template` so every new client fork inherits it by default (see D-025 and `docs/multi-client-deployment.md`).

**Implications:**
- New client onboarding inherits the Sundial signature automatically from the template; no per-client branding decision required for the platform mark.
- Until the Sundial mark asset is supplied and the components are built, this remains a documented standard only — the current LoginPage and AppLayout do not yet render the Sundial mark/footer.

---

## D-038: Budget Calculation Runs in a Lambda, Not Salesforce Flow/Formula Fields

**Date:** 2026-07-21
**Status:** Decided

**Context:** The Sundial_Solar__c budget (ported cell-for-cell from Harmon's Sunbase Budget Sheet, verified against the HOLLAND project) requires ~33 interdependent steps AND a filled, datestamped .xlsx snapshot per calculation. Salesforce cannot author an .xlsx natively, and the GP chain would blow the 5,000-byte formula-field compile limit.

**Decision:** All budget math lives in one place — `lambdas/sundial-budget/budgetCalc.js` (a pure function, record fields in → output fields + workbook cell map out). Salesforce stores inputs/outputs and *requests* recalculation (button or platform event); the Lambda computes, writes outputs back, and drops the snapshot to S3.

**Alternatives considered:** (a) Before-save Flow for the math + Lambda only for the workbook — rejected: two implementations of the same 33-step calc that silently drift (two-sources-of-truth bug). (b) Formula fields — rejected: byte-limit, no history tracking, and a budget that silently re-derives after being pushed to Acumatica is the wrong shape for a financial record.

**Rationale:** One module, three consumers (system-of-record calc, React live-preview import, test suite pinned to HOLLAND — 32 assertions). Trade-off: outputs are eventually consistent; `Budget_Calc_Status__c` (Pending → Calculated/Error) surfaces the window, and anything consuming budget outputs (Acumatica push, reports) requires status = Calculated. Full rationale in `docs/budget-calculator-design.md` §3.

---

## D-039: Budget Workbook Template Embedded as Base64 at Deploy Time

**Date:** 2026-07-21
**Status:** Decided

**Context:** The snapshot writer fills a binary template (`template/budget-template.xlsx`). The org-standard deploy (`deploy.ps1` + esbuild) produces ONE self-contained `index.mjs`; a binary asset addressed by `__dirname` is not present in that single-file bundle.

**Decision:** Keep `template/budget-template.xlsx` as the source of record. A deploy-time `prebuild.mjs` hook (wired into `deploy.ps1`) base64-encodes it into a transient `template.generated.js` that esbuild inlines; a `postbuild.mjs` hook removes it. `npm test` reads the source `.xlsx` directly (artifact absent during tests), so the tested and shipped template are the same bytes by construction. No hand-maintained base64, no runtime S3 GET on the synchronous recalc path.

**Alternatives:** (a) Load template from S3 at runtime — rejected: out-of-band state that could change snapshots without code review, plus a GET on the sync path. (b) Hand-maintained base64 constant — rejected: drift + un-reviewable. (c) Folder-zip deploy with node_modules — rejected: a second deploy mechanism.

**Rationale:** Co-versions template with code (atomic deploy/rollback), keeps the HOLLAND-verified bytes in prod. `deploy.ps1` gained generic `prebuild.mjs`/`postbuild.mjs` hooks (guarded — other functions unaffected).

---

## D-040: Single Shared Salesforce Write Path — `lib/salesforce.js » sfUpdateRecord`

**Date:** 2026-07-21
**Status:** Decided

**Context:** `sundial-sf-update` is an HTTP handler, not a reusable function. As more Lambdas needed to write back to Salesforce (Aurora push, Acumatica push, budget), each was inlining its own REST PATCH helper.

**Decision:** A shared `sfUpdateRecord(sfObject, id, fields)` in `lib/salesforce.js` — REST PATCH with the same token/instance the reads use and one forced-refresh retry on 401. Every Lambda uses this one write path; tenant scoping remains the caller's responsibility (prove ownership before calling).

**Rationale:** One audited write path instead of N copies. The budget Lambda uses it for the output+control-field writeback. (Pre-existing inline `sfPatch` helpers in aurora/acumatica push are candidates to migrate onto this later.)

---

## D-041: Budget Lambda Uses `lib/salesforce.js` (JWT Bearer), Not jsforce

**Date:** 2026-07-21
**Status:** Decided

**Context:** The delivered budget package used jsforce + a stubbed auth block. Every other Sundial Lambda authenticates via `lib/salesforce.js` (Connected App JWT bearer for the integration user, key from Secrets Manager, module-scope token cache).

**Decision:** Rewrite the handler to the org-standard path — reads via `sfQuery`, writes via `sfUpdateRecord` — and remove jsforce entirely.

**Rationale:** One SF auth/client pattern across the whole backend; smaller bundle (6.2 MB → 3.6 MB before other libs); no second SF client to maintain. Also means the budget Lambda needs no `SF_LOGIN_URL`/JWT env vars — the shared helper + the secret provide them.

---

## D-042: Budget Recalc Endpoint — `POST /projects/{recordId}/budget/recalc`

**Date:** 2026-07-21
**Status:** Decided

**Context:** The portal "Recalculate Budget" button needs a synchronous recalc that returns fresh numbers in the same request; field edits need an async path too.

**Decision:** One Lambda, two entry points. HTTP `POST /projects/{recordId}/budget/recalc` (synchronous, Supabase-JWT verified via `resolveIdentity`, tenant-scoped on `Client__c` per D-035) returns the computed fields. The same Lambda also consumes the `Sundial_Budget_Recalc__e` platform event (field-change Flow) via the EventBridge/SQS relay. Documented in `docs/api-endpoints.md`; gateway wiring in `scripts/wire-budget-recalc-route.ps1`.

**Rationale:** Same code path for button and trigger; the button path is authenticated like every other portal endpoint (in-Lambda verification), the internal event path is integration-trusted.

---

## D-043: Portal Access Model — Access_Level__c + Super_Admin__c (UI-Tier Gating)

**Date:** 2026-07-22
**Status:** Decided

**Context:** Sundial needs a portal access model: who sees which tabs/sections/fields/reports, and who can manage users. The hierarchy fields (`Hierarchy_Level__c`, `Parent_User__c`) exist but conflate "org position" with "permission tier," and dealer-based record visibility is a later phase. A simple, explicit tier that the frontend can gate on now — without building record-level authorization yet — is what's needed to ship.

**Decision:** Two new `Sundial_User__c` fields, surfaced on the portal identity (`GET /auth/me` via `lib/identity.js`):
- **`Access_Level__c`** — restricted picklist (Executive, Manager, Admin, Sales Dealer, Sales Rep, Technician). Drives **UI-tier gating**: which tabs/sections/fields and which reports a user sees. Frontend enforcement.
- **`Super_Admin__c`** — checkbox (default false). Gates **only** the upcoming Manage Users surface. **Set exclusively by hand in Salesforce; never writable through any Sundial endpoint.** Surfaced as a strict boolean (`=== true`, fail closed).
- **`Default_Department__c`** — landing page only, not an access restriction.

Reserved / out of scope for now:
- **`Hierarchy_Level__c` + `Parent_User__c`** — reserved for the future dealer-visibility phase (record-level scoping), not used for gating today.
- **No module-level restrictions** — all four departments are visible to all users; access differences are tier-based, not module-based.

**Enforcement:** For now, **UI gating** (frontend reads `accessLevel`/`superAdmin`) plus **server-side checks on the future user-admin endpoints only**. The read/write Lambdas (`sf-query`/`sf-update`) get **no** new authorization/filtering from this decision — tenant isolation via `Client__c` (D-034/D-035) remains the only server-side access control until the dealer-visibility phase.

**Alternatives:** Gate on `Hierarchy_Level__c` — rejected: it's an org-position concept, and overloading it with permissions blocks the clean dealer-visibility model later. Module-enablement flags — rejected: all departments are visible to all users; tiers, not modules, differentiate access.

**Notes:** `public.profiles` does not carry `access_level`/`is_super_admin` columns, so `upsertProfile` is unchanged (Supabase schema changes out of scope). The stale `/auth/me` doc (fictional `roles`/`enabledModules`) was corrected to the real shape in the same change.

---

## D-044: User Provisioning Model — sundial-user-admin (Super-Admin-Gated)

**Date:** 2026-07-23
**Status:** Decided

**Context:** D-043 defined `Super_Admin__c` as the gate for user management. The admin surface needs to create/list/update/deactivate portal users, which means coordinating **two** systems per user — a Supabase auth user (the login) and a `Sundial_User__c` record (the identity/tenant). Two-system writes risk orphans (auth user with no SF record, or vice versa), and a live Supabase session must not outlive a deactivation.

**Decision:** A dedicated `sundial-user-admin` Lambda (`GET/POST /admin/users`, `PATCH /admin/users/{id}`), gated on `Super_Admin__c === true` (fail closed) and tenant-scoped on `Client__c` from the verified token. Specific choices:
- **Credential mode is caller's choice per user:** `invite` (Supabase emails a set-password link) or `password` (admin sets a `tempPassword`, `email_confirm: true`, `must_change_password` flag). Supports both "let them set it" and "read it to them" onboarding.
- **Create order is fail-safe (mirrors the aurora-push philosophy):** duplicate-guard → Supabase auth user → `Sundial_User__c`. If the SF create fails after a **fresh** auth user was made, the auth user is **deleted (compensating action)** so no orphan login survives. An existing auth user (same email) is **reused, not recreated**, so a retry after a partial failure re-links cleanly.
- **Deactivate = SF `Active__c=false` + Supabase ban** (`ban_duration ~100y`), reactivate unbans. Salesforce is the source of truth; the ban is **defense-in-depth** to kill live supabase-direct sessions (comments RLS) — a ban failure is reported (`supabaseBanFailed`) but does not fail the SF change.
- **Email is not editable via PATCH** (deliberate non-feature: an email change would desync the Supabase login and SF record; revisit if needed).
- **Self-deactivation is blocked** (`CANNOT_DEACTIVATE_SELF`) so a Super Admin can't lock the tenant out of user management.
- **Never writable from request input:** `Super_Admin__c` (Salesforce-set only, per D-043), `Client__c`, `Supabase_User_Id__c`. `Super_Admin__c` may appear in list responses; the raw `Supabase_User_Id__c` value is never returned (only a `hasLogin` boolean).

**Enforcement:** This is the **only** server-side enforcement of the D-043 model — `sf-query`/`sf-update` get no new authorization from this decision. Tenant isolation remains `Client__c` (D-034/D-035).

**Alternatives:** Create SF first then Supabase — rejected: a failed auth create would leave a Sundial_User__c that can never log in, and there's no clean compensating "un-create" for the login the user might already be mid-invite on. Hard-delete on deactivate — rejected: loses history and breaks record references; deactivate + ban preserves the audit trail.

---

## D-045: Salesforce describe cache gets a TTL (FLS/schema-change propagation)

**Date:** 2026-07-30
**Status:** Decided

**Context:** `sundial-sf-update` and `sundial-sf-query` cache the Salesforce object `describe` in Lambda module scope and only refreshed it on a 401. The describe carries each field's **per-integration-user FLS** (`updateable`/`createable`) and the field set. When FLS was granted this week (the budget permission set assigned to all users, which added edit access to fields like `Utility_Password__c`), warm containers that had cached the describe **before** the grant kept seeing those fields as non-writable. Because `sundial-sf-update`'s `validateWritableFields` **rejects the entire PATCH if any one field is non-writable** (fail-closed, by design), a single stale field blocked the **whole record save** — an intermittent, un-reproducible failure (per container) that self-healed only when the container recycled. Reproduction confirmed every direct/deployed write path *succeeds* once a container has a fresh describe; the failure was purely stale-cache.

**Decision:** Cache the raw describe with a **5-minute TTL** in both Lambdas (`DESCRIBE_TTL_MS`). On expiry the describe is refetched; in `sundial-sf-query` the derived trimmed-field cache is invalidated on refresh so newly-added fields also appear. A 401 still forces an immediate refresh (auth change). This bounds FLS/schema-change staleness to ≤5 min without a redeploy. A redeploy on 2026-07-30 flushed the then-stale containers immediately.

**Consequences:** One extra describe call per object per 5-min window per warm container — negligible vs. the API budget, and describe is not tenant-scoped so it's shared across all callers. Does not change the fail-closed whole-PATCH rejection (that stays — it's correct; the fix is keeping the writability data fresh, not weakening the gate).

**Note (security, related):** `Utility_Password__c` is a **plaintext** SF string field (not encrypted, not mirrored into the Supabase cache). Storing real utility-portal passwords in the clear is a posture worth revisiting (Shield Platform Encryption or off-platform secret storage) — tracked separately, not part of this ADR.

---

## D-046: Auth email via Supabase Custom SMTP (Amazon SES); invite-first provisioning

**Date:** 2026-08-03
**Status:** Decided (config steps pending Tim; frontend flip staged behind them)

**Context:** The provisioning incident (D-044 surface, incident 2026-07-29) was root-caused to Supabase's **built-in** email sender not delivering to external recipients and being hard rate-limited. That broke both `inviteUserByEmail` (invites) and `resetPasswordForEmail` (resets). As a stopgap the create UI defaulted to a temp-password mode (no email) and disabled the invite radio.

Re-investigation on 2026-08-03 with **live data** established what was NOT broken, correcting the incident's working hypothesis:
- **Tenant binding is intact for every user, including invite-created ones.** `sundial-user-admin` force-stamps `Client__c = identity.tenantId` (fail-closed `NO_TENANT`) since its first commit. Live query of `tmurphy5213+inviteuser1` and all invite users showed `Client__c = harmon`. The reported "invite users miss their tenant binding → can't load Sales" was disproven.
- `scripts/verify-provisioning-e2e.mjs` proves the whole chain green against prod: create → temp-password login → `/auth/me` resolves tenant=harmon → `GET /sf/customer` returns 200 with 31,576 tenant-scoped records → forced change → re-login → old password rejected.
- The one genuinely broken class was **email delivery** (invites + resets) plus a few stray records (orphan auth users, one never-onboarded user) — see recovery.

SES is now verified and out of sandbox for `sundialcrm.com` (us-west-1), sender `harmon@sundialcrm.com`.

**Decision:**
1. **Point Supabase Auth at SES via Custom SMTP** (`email-smtp.us-west-1.amazonaws.com`, port 465, SES SMTP credentials, sender `harmon@sundialcrm.com`). This fixes invite AND reset delivery in one move. Steps + exact values: `docs/integrations/auth-email-ses.md`. This is distinct from `lib/email.js` (SES SDK), which remains for *application* transactional email — the two do not overlap.
2. **Invite-first provisioning.** With delivery working, the create UI defaults to **Send email invite** (invited users set their own password on `/reset-password`); the temp-password path stays as an explicit fallback. Invite links land on `PORTAL_BASE_URL/reset-password` (defaults to `https://harmon-crm.vercel.app`, the real prod URL); resets land on `window.location.origin/reset-password`. Both must be in the Supabase redirect allowlist (Site URL + Redirect URLs).

**Consequences:**
- **Deployment ordering is load-bearing:** the frontend invite-default flip must ship only *after* the SMTP + redirect-allowlist config is live and the manual invite test passes, or new users get undeliverable invites.
- Recovery is email-independent (`scripts/recover-provisioning.mjs`, fix-in-place temp passwords), so it does not block on the SMTP work.
- No backend code change is required for auth email (it's Supabase config); the only backend addition is `sfDeleteRecord` in `lib/salesforce.js` for e2e-verify teardown.

---

## D-047: Aurora Design Request runs on the Customer module, not the Solar module

**Date:** 2026-08-03
**Status:** Decided — **supersedes D-032 (Aurora half)** and the 2026-07-30 solar-route decision recorded in PROGRESS.md ("Aurora 'Submit Design Request' (built + wired)" / TASKS.md), which specified `POST /projects/{solarId}/design-request/submit` with server-side Solar→Customer resolution.

**Context:** The design-request route shipped on 2026-07-30 took a `Sundial_Solar__c` id in the path and resolved the record's linked customer server-side. That route is **unusable in the real business flow**: at design-request time **no `Sundial_Solar__c` record exists**. A Solar project is created only *after* the proposal comes back and the documents are signed — the design request is precisely the step that produces the proposal. The route was wired and verified end-to-end against a hand-made Solar record, which is why the gap wasn't caught: the test data existed, the business precondition did not. Nothing in the frontend ever referenced it, so no client was ever exposed to it.

Two other things forced the shape of this decision:
1. **Aurora accepts almost none of the form.** A live read of Aurora's documented request surface (`docs/integrations/aurora-api-reference.md`) confirms project-create takes only `external_provider_id`, `name`, `status`, `location.property_address`, and the optional `customer_*` identity fields; the consumption endpoint takes the 12 monthly values. There is **no Aurora endpoint that accepts a design request** — panel SKU, inverter SKU, turnaround, battery, financing, offset, notes have no API home at all, and our key is provisioned for none.
2. **A live describe of `Sundial_Customer__c` (2026-08-03)** confirmed all 19 Design Request fields exist on the Customer object with one exception: **`Design_Notes__c` does not exist yet**. `Term__c` is a *multi*-select picklist, and `Design_Turnaround__c`'s first value is "In Home" (not "In House").

**Decision:**
1. **All Aurora integration operates on `Sundial_Customer__c`.** The route is `POST /customers/{recordId}/design-request/submit`, where `{recordId}` is a Customer id. The `/projects/{recordId}/design-request/...` route is **deleted** from API Gateway (`scripts/wire-design-request-route.ps1 -RemoveLegacy`), along with its Lambda invoke permission. `/projects/{recordId}/budget/recalc` is untouched.
2. **Server-side sourcing.** Nothing but the record id is taken from the caller. Every value pushed to Aurora or shown in the email is read fresh from Salesforce at submit time, tenant-scoped on `Client__c` (D-035); a missing or cross-tenant id is an indistinguishable 404.
3. **Project creation is once-only; notification delivery is independently retryable.** Two markers, not one:
   - `Sent_to_Aurora__c` (DATETIME) / `Aurora_Project_ID__c` — an Aurora project exists. Either one means **never create a second**, full stop.
   - `Design_Request_Email_Sent__c` (DATETIME, **new field**) — a notification actually **landed**. Only this suppresses the email.

   On a re-submit: if a notification previously succeeded → `already_pushed` + `email.sent: false, reason: "already_submitted"` (today's behavior, plus `notifiedAt`). If it never succeeded → **send it now** (same payload, fields re-read fresh) and return `email.sent: true, resend: true`, with **no Aurora calls on either path**.
4. **The email IS the delivery channel for the form.** Since Aurora accepts none of the 19 Design Request fields, the notification to the design manager carries the *complete* field set (Aurora-accepted or not) and is how that data reaches Aurora at all — a human keys it in. Recipients are env-driven: `DESIGN_REQUEST_NOTIFY_TO` (required) and `DESIGN_REQUEST_NOTIFY_CC` (optional; no Cc header when unset), matching `lib/email.js`'s existing `EMAIL_FROM` pattern.
5. **Email is best-effort, never fatal — and never self-sealing.** A missing recipient, unconfigured SES, or a rejected send leaves the push at `status: "pushed"` with `email.sent: false` and a reason, and leaves `Design_Request_Email_Sent__c` **unstamped** so a re-submit recovers it. It is still sent when the Salesforce write-back fails — the request *was* submitted, and the design team shouldn't pay for a Salesforce hiccup.
6. **The email field list is describe-filtered** (5-min TTL cache, per D-045). A field the org doesn't have — `Design_Notes__c` and `Design_Request_Email_Sent__c` today — is dropped from the SELECT rather than 400-ing the whole submit, and starts flowing automatically once created. No code change needed. While the tracking field is absent, delivery cannot be recorded, so the route resolves the ambiguity toward **re-sending** (reported as `email.tracking: "unavailable"`): silence is the failure mode being guarded against, and a duplicate notification is the cheaper error.

**Alternatives considered:**
- *Keep the Solar route and create a stub Solar record at design-request time* — rejected: it inverts the real pipeline, pollutes the Solar pipeline with records that may never become projects, and makes Solar stage metrics meaningless.
- *Accept the form values in the request body* — rejected: it would let a caller submit values that don't match the record of truth, and the email would document a design request that Salesforce disagrees with.
- *Re-send the email on every duplicate submit* — rejected: once a notification has landed, a re-submit is a double click, not a new request, and a second copy sends the design manager chasing work they already have. Hence the marker: re-send only when nothing ever landed.
- *One marker for both facts (`Sent_to_Aurora__c` alone)* — **rejected as a trap** (caught in review before first deploy). It couples "the project exists" to "someone was told", so a first submit whose email failed would stamp the customer as submitted with nobody notified, and every re-submit would short-circuit to `already_submitted` forever: an Aurora project with no design request behind it and no in-product recovery. The extra field is the cheapest way to keep the two guarantees independent.
- *Reuse an existing field to track delivery* — rejected after checking the live describe: `Confirmation_Sent__c` (boolean) and `Proposal_Sent_Date__c` both carry unrelated business meaning, and overloading either would corrupt whatever reads them.

**Consequences:**
- The frontend "Submit Design Request" button belongs on the **Customer** record's Design Request Form tab, and posts a Customer id. (Separate harmon-crm task; nothing referenced the old route, so there is no migration.)
- The email step is **live but inert** until `EMAIL_FROM` + `DESIGN_REQUEST_NOTIFY_TO` are set on `sundial-aurora-push` and the role has `ses:SendEmail` — it logs and reports `email_not_configured` in the meantime. Vars documented in `docs/api-endpoints.md`.
- Two fields to create on `Sundial_Customer__c`: **`Design_Notes__c`** (long textarea) so notes reach the design manager, and **`Design_Request_Email_Sent__c`** (datetime, writable by the integration user) so delivery can be recorded. Until the latter exists, a re-submit re-sends the notification every time — correct but chatty.
- If Aurora ever provisions a design-ordering API, fields move from the email block to the payload in `designRequest.js` — the route contract does not change.

---

## D-048: Aurora inbound is doorbell + queue + worker; signed agreements land on the Customer

**Date:** 2026-08-04
**Status:** Decided (built + tested; not deployed, Aurora subscription not created)
**Related:** extends D-047 (all Aurora integration runs on `Sundial_Customer__c`), follows the D-007 Acumatica queue pattern.

**Context:** Aurora's `agreement_status_changed` webhook is the trigger for pulling a signed contract's data into Sundial (design results, financing, proposal link, and the signed PDF). Three constraints in Aurora's contract shape the design:
1. **A 10-second response deadline.** A slower response counts as a failed delivery and enters a retry ladder (30s, 5m, 30m, 3h, 20h); ~48h of consistent failure **auto-disables the subscription**. Four retrievals plus PDF generation and download cannot fit in that budget.
2. **Duplicates are possible and ordering is NOT guaranteed** — a `signed` can arrive before a `viewed`.
3. **403 means "not provisioned for our API key"**, not an auth bug — permanent until Aurora's account team changes it.

**Decision:**
1. **Doorbell + SQS + worker.** `sundial-aurora-webhook` authenticates (shared secret, constant-time compare, no Supabase JWT — the caller is a machine), validates minimally, enqueues to `sundial-aurora-inbound`, and acks. It performs **no** Salesforce or Aurora I/O. `sundial-aurora-inbound` (SQS-triggered) does everything slow. **A failed enqueue returns 5xx on purpose** — that is what drives Aurora's retry ladder; a 200 there would silently drop a signed contract.
2. **Everything writes to `Sundial_Customer__c`.** No `Sundial_Solar__c` exists at signature time and this pipeline must never create one (D-047).
3. **Two idempotency layers.** Status writes dedupe on `(agreement_id, status)` and obey a precedence rank (`sent`<`viewed`<`cancel-pending`<`declined`/`canceled`/`error`<`signed`), so a late `viewed` cannot regress a `signed`. The signed work is gated on `Aurora_Signed_Email_Sent__c`: set means fully processed (a duplicate does nothing), unset means a partial run is **resumed**. Each step is independently idempotent — the field PATCH replays harmlessly, the PDF key is deterministic (overwrite, not duplicate), the email is marker-gated.
4. **Customer resolution is by Aurora project id, cross-checked.** `Aurora_Project_ID__c` finds the record; the design's `external_provider_id` (our SF id) is compared against it. No match, multiple matches, or a mismatch is **permanent** — dead-letter rather than write a signed contract onto a guessed customer.
5. **Error classification drives the DLQ.** Permanent (no/ambiguous customer match, provider-id mismatch, missing `design_id` on signed, any Aurora 403) is logged with a `PERMANENT` marker; retryable is everything else. Both report `batchItemFailures` so SQS redrives to `sundial-aurora-inbound-dlq` per `maxReceiveCount=5` — bounded, not an infinite loop.
6. **New Salesforce fields behind the describe guard.** `Aurora_Agreement_ID__c`, `Aurora_Agreement_Status__c`, `Aurora_Agreement_Status_At__c`, `Aurora_Proposal_Link__c`, `Aurora_Signed_Email_Sent__c` don't exist yet; the worker drops absent fields from every SELECT and PATCH and reports the gap in the notification email. Same pattern as `Design_Notes__c` (D-047). Existing fields carrying other business meaning were **not** overloaded.
7. **Receipt time is the signing timestamp.** The agreement object has no `signed_at` and the webhook carries none, so `Contract_Signed_Date__c` / `Sold_Date__c` come from webhook receipt time, converted to the **America/Phoenix** calendar date (a UTC date would file an evening signature a day late). Stamped at the doorbell so a queue backlog can't drift it.
8. **Unmappable picklist values are reported, never guessed.** `ppa`/`levelized_ppa` have no honest match in `Financing_Type__c` (Cash|Loan|Lease), and an unknown `financier.provider` is not coerced to "Other" — that would erase which lender it actually was. Both are left unset and surfaced in the email.

**Alternatives considered:**
- *Do the retrievals inline in the webhook handler* — rejected: it cannot fit in 10 seconds, and the failure mode is Aurora disabling our subscription.
- *Filter the subscription to `signed` only* (what the reference previously said) — rejected: every status is cheap and makes the pipeline observable; only `signed` triggers retrieval anyway. The stale line is corrected in `aurora-api-reference.md`.
- *Overload an existing field for agreement status* — rejected per the explicit instruction and general principle: `Confirmation_Sent__c` / `Proposal_Sent_Date__c` mean other things.
- *Trust the webhook's status blindly* — rejected for `signed`: the worker re-reads the agreement, and if Aurora says it is no longer signed it records **Aurora's** status and skips the signed-only work.

**Known limitation — RESOLVED 2026-08-04, see the amendment below.** ~~A genuine post-signature cancellation is indistinguishable from an out-of-order delivery (no status timestamp anywhere in Aurora's contract), so a `canceled` after `signed` is ignored by the precedence rule and needs manual handling.~~

**Consequences:**
- New infrastructure Tim must create by hand: the SQS queue + DLQ (redrive `maxReceiveCount=5`, visibility 180s), the `sundial-aurora-inbound` Lambda (60s/512MB), the event-source mapping **with `ReportBatchItemFailures`** (without it SQS ignores partial-batch failures and deletes the batch), and `AURORA_INBOUND_QUEUE_URL` on the doorbell. Runbook: `docs/integrations/aurora-inbound.md`.
- The doorbell's shared-secret cache gained a 5-minute TTL so the token can be rotated without a redeploy — previously it was cached for the container's life.
- `lib/aurora.js` (retrieval client) and `lib/sqs.js` (enqueue/parse) are new shared modules; `lib/salesforce.js` gained `describeObject` so the describe guard isn't copy-pasted per Lambda.

### Amendment (2026-08-04): post-signature cancellations are confirmed with Aurora, not inferred

The limitation above is closed. Ordering could never settle "genuinely canceled after signing" vs. "stale `canceled` delivered late", so the worker **stops inferring and asks**.

On any **negative terminal** status — `canceled`, `cancel-pending`, `declined` — the worker re-reads the agreement from Aurora *before* applying precedence:
- **Aurora reports the negative status** → it is real. Applied **even over a recorded `signed`** (precedence bypassed, because order is no longer what we're reasoning from), `Aurora_Agreement_Status_At__c` stamped, and a **cancellation notification** sent to the same recipients as the signed one — subject flagged `AFTER SIGNING` when it contradicts a recorded signature, since downstream work may already be moving on a dead contract. Aurora's value wins even when it differs from the webhook's (a `cancel-pending` event on an agreement Aurora has already moved to `canceled` records `canceled`).
- **Aurora still reports `signed`** → the event really was stale. Dropped exactly as before: nothing written, nothing sent.
- Any other current status falls through to the ordinary precedence rules.

The **`signed` path is unified with this**: that path already re-read the agreement to confirm the signature, so when the re-read shows a dead agreement it records Aurora's status *and* sends the same cancellation notification, with the same `AFTER SIGNING` flag when it contradicts a recorded signature. A dead contract is announced however Sundial found out about it — via a `canceled` event or via the re-read on a `signed` one. Both paths gate the email on the status actually changing, so a redelivered event on an already-canceled record does not re-alarm.

**Deliberately narrow:** `error` is **not** in the set — it signals a delivery/processing fault, not that the contract is dead, so it stays rank-governed and triggers no re-read. Exact duplicates short-circuit *before* the re-read, so a redelivered `canceled` costs no Aurora call and sends no second email. The notification is gated on the status actually changing, which is what prevents repeats — no additional marker field was needed.

**Cost:** one extra Aurora `GET /agreements/{id}` per non-duplicate negative terminal event — rare, and the correctness it buys is a contract that cannot silently stay "signed" in Sundial after being canceled in Aurora. A 403 while confirming is treated like any other 403: permanent, dead-lettered, never guessed.

---

## D-049 — Budget push triggered by a direct portal API call (relay/SQS dropped from this path)

**Date:** 2026-08-07
**Status:** Accepted

**Context:** Budget Layer 2 (`lambdas/sundial-acumatica-budget-push`) writes the calculated budget onto a project's existing Acumatica `ProjectBudget` lines. The original Layer-2 sketch triggered via the general outbound pattern — a Salesforce record-triggered Flow → Platform Event → relay → SQS → consumer.

**Decision:** For the budget push, trigger the write **directly** from the portal **"Update Budget"** button via `POST /projects/{recordId}/budget/push` on the Sundial REST API. The Flow → Platform Event → relay → SQS chain is **dropped from this path**. The HTTP request validates the gates and returns **202** immediately; the actual write runs in an **async self-invoke** of the same Lambda (`InvocationType: Event`), because a fresh scaffold read plus up to ~15 PUTs with retry can exceed API Gateway's ~29 s synchronous ceiling.

**Rationale:**
- The push is a **user action on one record**, not a data-change reaction — a synchronous request/ack fits better than an eventual queue drain, and gives the user immediate gate feedback (`409` with a reason code) instead of a silent enqueue.
- One fewer moving part (no Flow, no Platform Event, no relay/SQS wiring) for a path that must be hand-proven per project during rollout.
- Re-push is idempotent (update-by-GUID), so SQS's at-least-once delivery guarantee buys nothing here.

**Consequences:**
- The execution role needs `lambda:InvokeFunction` on its own ARN (`SelfInvokeBudgetPush`) for the self-invoke.
- There is **no janitor** for a worker hard-death mid-run, so status can stick on `Pushing`; the UI must treat `Pushing` as non-blocking and rely on idempotent re-push to clear it (see the runbook in `docs/integrations/acumatica-budget-push.md`).
- The relay/SQS pattern **may return** for a future *recalc-triggered* push (a data-change reaction) — a different trigger from this user-action path, not a reversal of this decision.

---

## D-049: Dealer-originated Aurora deals auto-create the Customer on `signed`

**Date:** 2026-08-07
**Status:** Decided (built + tested; not deployed, no live Aurora calls made)
**Supersedes:** the flat `NO_CUSTOMER_MATCH` dead-letter rule in D-048 §4. Customer resolution by Aurora project id is unchanged; what happens when it finds *nothing* is what changed.

**Context:** Harmon works with third-party dealers who originate deals **entirely inside Aurora**, in Harmon's own tenant. Their `agreement_status_changed` events already reach our webhook, but no `Sundial_Customer__c` exists — the Sundial design request that normally creates the Aurora project never happened. Under D-048 every one of those dead-lettered, so a dealer's *sold contract* landed in the DLQ instead of the CRM, and their pre-sale traffic filled the DLQ with noise.

**Verification first (Aurora's public reference, 2026-08-07)** — three findings shaped the design:
1. **Retrieve Project** (`GET /tenants/{t}/projects/{id}`) returns everything needed to build a customer: `customer_first_name` / `_last_name` / `_email` / `_phone` / `_salutation`, `name`, `external_provider_id`, `status`, `tags[]`, `project_type`, `created_at`, and `location.property_address` + `location.property_address_components.{street_address, city, region, postal_code, country}`. **The components are nested under `location`**, not top-level as first assumed.
2. **Dealer attribution is resolvable to a NAME**, contrary to the "maybe only ids" expectation. The project carries `partner_id`, `owner_id`, and `team_id`; Aurora **partners are external business user groups** — users assigned to one see only that partner's projects — which is exactly Harmon's dealer concept. `GET /tenants/{t}/partners` returns `{ id, name }` (no single-partner GET, so we list and cache), and `GET /tenants/{t}/users/{id}` names the owning person as a fallback.
3. `Aurora_Project_ID__c` is **already flagged External ID** (`externalId: true`, `idLookup: true`) — so an atomic upsert is available.

**Decision:**
1. **Branch on `external_provider_id`, not on absence alone.** Unmatched **signed** → Retrieve Project, then: absent provider id = genuine dealer origination → **CREATE**; present and resolves (in-tenant) = our own deal whose design-request write-back failed → **REPAIR** the link and continue, creating nothing; present but unresolvable = `PROVIDER_ID_MISMATCH` → DLQ. Never guess.
2. **Only `signed` creates.** Harmon wants customers for deals that actually sell. Unmatched non-signed events are **dropped quietly** (info log, no DLQ, no retry) — they are normal dealer pipeline traffic. The exception: an unmatched non-signed event that *does* carry a provider id is our own broken deal and still dead-letters.
3. **Idempotent by construction — upsert, not select-then-create.** The create is a Salesforce upsert keyed on `Aurora_Project_ID__c`. A SELECT-then-create has a race window that duplicate deliveries and concurrent workers *will* eventually hit, producing two customers for one Aurora project; the external id makes Salesforce the uniqueness authority instead. Ambiguity (300 Multiple Choices) dead-letters rather than looping.
4. **Every mapped field is describe-guarded, and nothing retrieved is discarded.** A missing optional value never fails the creation of a customer who has just signed. `State__c` is written only on a real picklist match (case-insensitively, in the org's canonical casing — the org's list contains the typo "Il"); the `Lead_Source__c` value `Aurora - Third-Party Dealer` does not exist in the org's ~200-value picklist, so it is skipped with a warning. Both the unmatched state and the skipped lead source, plus raw address, country, salutation, mailing address, tags, and all attribution ids, land in `Aurora_Import_Notes__c`.
5. **Attribution never blocks an import.** 403 on List Partners / Retrieve User degrades to the raw id in `Aurora_Dealer_Name__c` plus a warning. A 403 on **Retrieve Project**, by contrast, is fatal to the feature and dead-letters loudly as `AURORA_NOT_PROVISIONED`.
6. **Tenant comes from configuration, not a hardcoded id.** `SUNDIAL_TENANT_SLUG` (default `harmon`) resolves to the `Sundial_Tenant__c` record id, matching the slug identity already used by `VITE_TENANT_ID`, the S3 prefix, and `client-config.ts` (D-034). Owner stays the integration user — no `OwnerId` write.
7. **The record is marked as machine-built.** The signed-agreement email leads with "This customer was AUTO-CREATED from a dealer-originated Aurora project (dealer: …)" so nobody mistakes it for a qualified Sundial lead.

**Alternatives considered:**
- *Create on any status* — rejected per Harmon: it would fill the CRM with dealers' unsold pipeline.
- *SELECT then create* — rejected: the race is real under duplicate delivery, and the External ID flag was already there.
- *Backfill the earlier statuses after creating* — rejected: the events were already dropped and Aurora exposes no status history. Auto-created records simply start at `signed`; documented, not hidden.
- *Default `Lead_Source__c` to an existing value like "Other"* — rejected: it would misattribute a dealer sale. Skipped and reported instead.
- *Leave `Status__c` / `Stage__c` to the org defaults* — this was the initial position (they are required-with-a-default, so the insert succeeds either way, and the pipeline position is a business call). **Tim decided 2026-08-07:** `Status__c` = `Customer`, `Stage__c` = `Sold - Pending Review`. `Status__c` turned out to be load-bearing rather than cosmetic — the org default is **`Lead`**, so leaving it would have parked closed dealer sales in the CRM as leads. `Stage__c` gives the review these records need an actual queue. Both go through the same match-or-skip picklist guard as everything else, so a renamed value degrades to a warning instead of failing a signed contract's import.

**Consequences:**
- Three Salesforce to-dos (TASKS.md): `Aurora_Dealer_Name__c` (Text 255), `Aurora_Import_Notes__c` (Long Text 32768), and the `Lead_Source__c` picklist value. Until they exist the import still succeeds and reports the gap.
- Auto-created customers carry only what Aurora knows — no Sundial design request, no Harmon qualification — so they need review. The email says so.
- The post-signature cancellation logic (D-048 amendment) works on these records with no special-casing: by the time a cancellation arrives the customer exists like any other.
- ### Amendment (2026-08-10): the signed pipeline position applies to every signed agreement

The `Status__c` = `Customer` / `Stage__c` = `Sold - Pending Review` decision above was originally scoped to **auto-created** dealer customers. It now applies to **every** `signed` event, including a pre-existing customer matched by `Aurora_Project_ID__c`. Aurora's `signed` means exactly that in Sundial regardless of how the customer got there, and the split was arbitrary from the business's point of view.

**This makes the Stage write the notification mechanism, not a status flag.** Harmon has Salesforce alerts triggering off `Sold - Pending Review`, which is why the SES email channel is being left unconfigured on purpose. Two consequences follow:
- A renamed or removed picklist value doesn't just lose a field — **the alerts silently stop firing**. The skip warning says so in those words.
- Both paths now build these fields from one shared helper (`customerCreate.js » buildSignedPipelineFields`) so the auto-create and matched-customer paths cannot drift apart.

Deliberately unchanged: non-signed statuses don't move the pipeline, a confirmed cancellation does not promote a dead contract, and a `signed` event Aurora contradicts on re-read records Aurora's status only. **Also unchanged and worth knowing:** a cancellation *after* signing records `canceled` but does **not** roll `Status__c`/`Stage__c` back — the alert has already fired and the unwind is a human job (tracked in TASKS.md).

**Known edge:** if the project reports no `external_provider_id` but the *design* reports one, Aurora's own objects disagree. Since the customer has been created by then, dead-lettering would strand it — the worker warns loudly (email + log) and flags a possible duplicate instead.

---

## D-050: List page size is capped at 5000 on the cache path, with paging pushed down into the Lambda

**Date:** 2026-08-10
**Context:** punchlist G2 — the Sales list threw intermittent 500s under concurrent paged loads.

**The 500s were not ours.** The AWS account's Lambda **"Concurrent executions" quota in us-west-1 is 10** (the unraised new-account limit; AWS default is 1000), shared across all 32 functions. Throttled invocations are rejected before the function starts and API Gateway renders that as `500 {"message": "Internal server error"}`. Recorded here because the failure signature is genuinely misleading and will otherwise be re-diagnosed as a code bug: **no CloudWatch log line, `Errors` metric flat at 0, ~65 ms response, and a body that is not the one this Lambda emits** (`{"error":"server_error"}`). Diagnose with `ConcurrentExecutions` (Max) + `Throttles`, and `service-quotas get-service-quota --quota-code L-B99A9384`.

**Decision:** the list endpoint's cache-path page cap goes **500 → 5000**, default 500 when `limit` is absent.

**Why a cap raise is the right response to a concurrency ceiling.** The old cap forced 64 round trips to sweep 31.6k customers. Page size and concurrency pressure are the same variable seen from two ends — cutting the sweep to 7 requests removes the burst that collided with the ceiling, and it is the half we control. Raising the quota is the other half, and it is Tim's console action, not a code change. Neither substitutes for the other.

**5000 is bounded by Lambda's 6 MB response limit**, not by preference: 5000 customer rows is ~4.4 MB of JSON. That is the number to re-derive against if the cap is ever revisited or a wider cache table is added.

**Paging is pushed down into the Lambda rather than delegated to a dashboard setting.** Supabase's PostgREST "Max Rows" is **1000 and silently truncates** — a 5000-row request returns `206` with 1000 rows and no error. A clamp raise alone would therefore have advertised a page size the cache layer quietly ignored, which is a worse failure than the one being fixed because it is invisible. `fetchCacheRange()` splits any page over 1000 into consecutive `.range()` sub-requests (exact count on the first only). **The endpoint is correct at any "Max Rows" value**; raising it in the dashboard is a performance optimization that collapses 5 sub-requests to 1, never a correctness prerequisite.

**The raise is cache-path only.** The live-Salesforce list paths — cold-cache fallback and the TEMP Sales-Rep restrict (D-035 lineage) — keep the original 500 cap via `SF_LIVE_MAX_LIMIT`. SOQL `OFFSET` is hard-capped at 2000 and those paths write back every row they return, so a 5000-row page there buys nothing and risks the timeout.

**Consequences that a 10x page forced, each measured rather than assumed:**
- A fully-stale 5000-row page is 25 `IN()` chunks against Salesforce. Sequentially that measured **~35s, past the 30s function timeout**. Chunks now run 5 at a time (`REFETCH_CONCURRENCY`) — 13.2s worst case. **This coupling is load-bearing: raising the cap further without revisiting the refresh fan-out reintroduces the timeout.**
- That fan-out let a cold container fire 5 simultaneous JWT bearer requests for one integration user, so `getSalesforceToken` coalesces concurrent refreshes onto a single in-flight request. It is **cleared on settle, both success and failure** — a rejected promise left in module scope would turn one transient auth blip into a permanently broken warm container.
- Cache upsert and delete-detection are batched, so a max-size page is never one ~4 MB PostgREST write or an over-length `.in()` URL.

**Rejected:** raising "Max Rows" in Supabase and relying on it (silent truncation returns the moment the setting is changed back or a new project is stood up from this base — and sundial-core is copied to stand up tenants). Reserving concurrency for `sundial-sf-query` (with only 10 account-wide it would starve the other 31 functions).

---

## D-051: Cache deletes are reconciled on demand, not propagated

**Date:** 2026-08-11
**Context:** five deleted `Sundial_Solar__c` records kept appearing in the portal.

**The blind spot, stated plainly:** both `sundial-cache-sync` modes are **upsert-only**, so a record deleted in Salesforce is never removed from the cache. A deleted record just stops appearing in the SOQL result, which an upsert cannot distinguish from "unchanged". There is no tombstone and nothing subscribes to Salesforce delete events. The row lingers as a **ghost** — listed in the portal and counted in `total` — until someone opens it and the read path 404s. Worth recording because the instinct when a cache looks wrong is to run a **full resync, and that does nothing here**: re-upserting every live record leaves the ghost exactly where it was.

**Decision: reconcile on demand.** A third mode, `{ "mode": "reconcile" }`, reads the cache's id set, asks Salesforce which of those ids still exist, and deletes the rest.

**Rejected — propagating deletes properly.** Salesforce can emit delete events (Change Data Capture, or a Flow writing tombstones), and that would keep the cache correct continuously. It needs org configuration, a new consumer, and a tombstone table, and deletions in this system are rare and operator-driven. Revisit if deletes ever become routine.

**The check runs cache → Salesforce in batches, NOT "pull all Ids and diff."** The diff is cheaper in API calls and was rejected on failure mode: an incomplete or errored Salesforce result reads as "every row is a ghost" and would empty the cache. Asking "do THESE ids still exist" fails safe — an errored batch leaves its ids untouched and reports them as `unverified`. **For a destructive job, the cheaper algorithm with the catastrophic failure mode is the wrong one.**

**Batch size 400** is set by the REST query endpoint being a `GET`: the SOQL rides in the URL against Salesforce's ~16 KB cap, and URL-encoding inflates each id to ~24 bytes. Cost is one SOQL per 400 cached rows (~79 queries for the 31.6k customer cache).

**Safety rail:** ≥25 ghosts AND >20% of rows checked ⇒ refuse and delete nothing, overridable with `force: true`. **Both conditions are required.** A ratio alone was the first implementation and its own tests killed it: one ghost out of two rows is 50%, and the roofing cache holds a single row where any ghost is 100% — so a ratio-only rail blocks exactly the ordinary small purges this feature exists to serve, while the mass-wipeout case it is actually guarding against is always high-volume.

**Manual invoke only, deliberately not scheduled.** It is the only destructive path in the Lambda and its API cost scales with cache size. Putting it on EventBridge is a decision to be made explicitly.

**Id normalization is on the first 15 characters, case-SENSITIVE.** Those 15 are the unique key; the 18-char suffix is a checksum derived from them. Case sensitivity is load-bearing — two distinct records can differ only by case in the 15-char form, which is the entire reason the 18-char form exists. Deletes target the exact stored value so rows in either form are removed.

**Known limitation, accepted:** a purge is **invisible to open portal sessions**. There is no Realtime signal for a cache deletion — the invalidation triggers all cover changes, not removals — so a user with the list already on screen keeps seeing the ghost until their next fetch or reload.

---

## Open Decisions (Pending Information)

These are decisions we will make after upcoming meetings or as Phase 1 development proceeds:

- **Vendor data model.** Custom Sundial_Vendor__c or standard Account with Vendor record type. Leaning toward Account record type for simplicity.
- **Aurora replacement timing and approach.** Deferred per Harmon; revisit after Phase 3.
- **Customer self-service appointment booking scope.** Deferred to Phase 3.
- **Marketing/campaign feature scope.** Available as post-launch add-on service, not part of build phases.
- **Acumatica API exact concurrent call limit and other integration coordination.** Awaiting Harmon confirmation in upcoming finance meeting.
- **Commercial AR billing pattern (progress, AIA, single-invoice).** Awaiting finance meeting.
- **Service plan e-commerce structure.** Awaiting service department meeting; planned for Phase 3.
- **Custom PO field name and content.** Awaiting finance discovery.
- **Acumatica template IDs and required field maps.** Awaiting finance discovery.
- **Multi-tech visit junction object vs parallel visits.** Decide during service module build.

---

## D-052: Auth email runs on a dedicated SES SMTP IAM user, and SES metrics are the delivery oracle

**Date:** 2026-08-12
**Status:** Accepted

### Context

Supabase auth email (invites, password resets) never delivered. The failure resisted
diagnosis for weeks because every *visible* signal looked healthy: the SMTP host, port,
and sender in Supabase were all correct, and `/auth/v1/recover` returned 200.

The actual cause was the SMTP **username**: Supabase held
`aW5wLWt1NnhraHhzbjdmcTZ1cG9ybXNpbHQ3Nw==` (base64 for `inp-ku6xkhxsn7fq6upormsilt77`),
which is not an SES credential in either form — an SES SMTP username is always the
20-character `AKIA…` access key ID. It matched none of the five access keys in AWS
account 891377232720, and no `ses-smtp-user` existed there at all.

Two false signals extended the outage:

1. **`200` from `/recover` was treated as proof of sending.** It only proves Supabase
   accepted the request. With custom SMTP off, the built-in sender returns 200 and
   then fails to deliver externally. The observed `535 → 200` transition was a toggle
   flip between two broken paths, not an auth fix.
2. **"No sends in SES metrics" was nearly dismissed as metric lag.** It is not lag:
   `SentLast24Hours` and CloudWatch `AWS/SES` both update within ~2 minutes, confirmed
   by watching a known-good send appear.

### Decision

1. **Auth email sends through a dedicated IAM user**, `sundial-ses-smtp`, with inline
   policy `SesSmtpSending` (`ses:SendRawEmail` + `ses:SendEmail` only) — not a shared
   admin key, and not a credential of unknown provenance. The SMTP password is
   *derived* from the IAM secret (region-salted SigV4 chain), never the raw secret.
2. **SES is the only accepted evidence of delivery.** `SentLast24Hours` plus CloudWatch
   `Send`/`Delivery`/`Bounce` in the identity's region. A 2xx from Supabase is not
   evidence and must not be recorded as such.
3. **Diagnose email failures by bisecting around Supabase first** — an SDK send via
   `lib/email.js`, then a raw SMTP session — before touching Supabase config. Each
   isolates a distinct layer; together they localize the fault in two steps.
4. **Verify the SMTP username is `AKIA`-shaped and belongs to the expected account**
   as part of tenant setup. This one check would have caught the whole incident.

### Consequences

- New tenants get their own scoped SMTP user; rotation re-derives the password rather
  than pasting a raw secret.
- The credential can only send email, so exposure via Supabase config is bounded.
- Costs one extra IAM user per tenant — acceptable against the diagnosis time lost here.

### Addendum (same day): auth links must be redeemed on submit, not on load

Once mail delivered, invite/reset links reported "expired" when clicked within
seconds. Cause: recovery links are single-use and mail security scanners prefetch
URLs, so the scanner spends the token before the human clicks. Reproduced directly.

**Decision:** auth emails link to *our* `/reset-password` carrying
`?token_hash=…&type=…`, and the page redeems via `verifyOtp` **on form submit only**.
Loading the page must never redeem — that is what makes it immune, including to
scanners that execute JavaScript. Auth emails must not link to Supabase's
`/auth/v1/verify`, which spends the token on GET. The legacy hash-session path stays
for links already in flight.

**Consequence:** the email templates are now load-bearing. A template reverted to
`{{ .ConfirmationURL }}` silently reintroduces the bug, and it presents as "expired
link", not as a template problem.

**Also fixed:** custom MAIL FROM on `sundialcrm.com` was
`mail.sundialcrm.com.sundialcrm.com` (doubled suffix, never resolvable), so SPF passed
on `amazonses.com` but did not align with the From domain. Repointed at
`mail.sundialcrm.com`, whose DNS was already correct → `SUCCESS`; SPF now aligns and
DMARC is satisfied on SPF and DKIM both. Still outstanding: `_dmarc.sundialcrm.com`
publishes **two** conflicting records (`p=quarantine` and `p=none`), which receivers
treat as no policy at all. Needs one deleted in GoDaddy DNS.

### Related

`docs/integrations/auth-email-ses.md` (setup + the two traps), D-046 (provisioning
incident), `scripts/verify-provisioning-e2e.mjs`.

---

## D-053: The portal's canonical domain is `sundial.harmonelectric.net`; the Vercel URL is retained as a redirect

**Date:** 2026-08-13
**Status:** Accepted

### Context

The portal was reached at `https://harmon-crm.vercel.app`, the Vercel-assigned
production URL. Harmon moved it to a branded domain on their own DNS,
`https://sundial.harmonelectric.net`, keeping the Vercel URL alive as a redirect so
existing links and bookmarks do not break.

Two backend surfaces are domain-aware and do not follow a redirect:

1. **CORS.** The API echoes the caller's `Origin` only if it is allowlisted, and
   otherwise falls back to `http://localhost:5173` — so an unlisted production origin
   fails *every* API call, not just some. A redirect does not help: the browser sends
   the new origin.
2. **Invite links.** `sundial-user-admin` builds the set-password URL server-side from
   `PORTAL_BASE_URL`, so invites keep pointing wherever that variable says.

### Decision

`sundial.harmonelectric.net` is the canonical portal origin.

- It is added to the CORS static allowlist **alongside** `localhost:5173` and the
  `*.vercel.app` host rule, which are retained. The vercel.app origin therefore still
  passes CORS on its own, independent of the redirect.
- `PORTAL_BASE_URL` is set explicitly on `sundial-user-admin`, and the **in-code
  default is changed to match**. Previously the default was the vercel.app URL, so a
  lost env var would silently regress invites to the retired domain; now the fallback
  is the same working link.

### Consequences

- The allowlist lives in **six** files: `lib/http.js` (bundled into seven Lambdas) and
  five inline copies (`sundial-auth-proxy`, `sundial-sf-query`, `sundial-sf-update`,
  `sundial-acumatica-push`, `sundial-aurora-push`). Adding one origin meant editing six
  files and redeploying twelve Lambdas. Consolidating the inline copies into
  `lib/http.js` is logged as tech debt in TASKS.md — this cutover is the argument for it.
- **Preflight does not exercise this.** API Gateway answers `OPTIONS` itself with
  `Access-Control-Allow-Origin: *`, so a preflight probe passes for *any* origin,
  including one the Lambda would reject. Verify a domain change with a real
  `GET`/`POST` carrying an `Origin` header, never with `OPTIONS`.
- **Supabase's redirect allowlist is a dashboard change and is not covered by a repo
  deploy.** Password resets redirect to `window.location.origin + /reset-password`, so
  they break the moment a user lands on the new domain until the origin is allowlisted
  (Site URL + Redirect URLs). Same for the Vercel domain attachment and DNS.
- The domain is now hardcoded per-tenant in shared backend code. `PORTAL_BASE_URL` is
  env-overridable; the CORS allowlist is not. Logged under multi-tenant readiness.

### Related

`docs/integrations/auth-email-ses.md` (Parts C and D), `docs/api-endpoints.md` (CORS
section + env var table), D-046 (provisioning), D-052 (auth email delivery).

---

## D-054: Welcome calls trigger through ONE platform event over Event Relay; the Retell webhook fans out Lambda-first to the Zapier billing ledger

**Date:** 2026-08-17
**Status:** Accepted

### Context

Harmon's back office calls every sold customer to verify the contract terms before the
project moves into design. Retell AI's voice agent can make that call if it is handed
the customer's terms as dynamic variables. Three questions had to be settled:

1. **What starts a call?** A sold-stage transition needs to start one, and a no-answer
   needs to start another later. Both are Salesforce-side facts.
2. **Does the portal get a button?** Every other integration in Sundial has one.
3. **Who hears the result?** Two consumers want it: Salesforce (the verification
   status) and a Zapier Zap that maintains the billing ledger for the calls.

### Decision

**One platform event, two publishers, no button, and a Lambda-first fan-out.**

1. **`Sundial_Welcome_Call_Request__e` (field `Customer_Id__c`) is the only trigger**,
   published by two Flows — a record-triggered Flow on the `Stage__c` change, and a
   scheduled retry Flow for `No Answer` records under the attempt ceiling. It reaches
   the Lambda via Salesforce **Event Relay → Amazon EventBridge**.
2. **No portal UI and no portal-authenticated route.** The only HTTP surface the
   feature adds is `POST /webhooks/retell`.
3. **The eligibility guard lives in the Lambda, not in the Flows.** Status, attempt
   ceiling, phone validity, calling hours and financing mapping are all checked in one
   place, immediately before dialing, against a **fresh Salesforce read**.
4. **Retell's webhook hits the Lambda, and the Lambda forwards to Zapier** — first,
   unconditionally, before Salesforce is touched.

### Why

**One event, not two.** A separate "retry" event would double the Salesforce metadata,
the relay config, the EventBridge rules and the Lambda's parsing, to express a
difference the Lambda does not act on: a retry and a first call run identical code. The
attempt number lives on the record, so the event does not need to carry it.

**Event Relay, not a portal endpoint or a scheduled poll.** The trigger is a Salesforce
state change, so Salesforce should announce it. A poll would burn API budget on a
question that is almost always "no", and a portal endpoint would need a signed-in user
for something no user initiates. This also reuses the relay pattern already documented
for budget recalc (`docs/integrations/budget-recalc-relay.md`) — and, as there, the
Lambda parses both the EventBridge and SQS-wrapped envelopes, so the relay mechanism
can change without a code change.

**No button, deliberately.** A "Call now" button reads as harmless and is not: it puts
the decision to dial a customer in the hands of whoever is looking at the record, at
whatever hour, bypassing the attempt ceiling and the calling-hours check unless those
are duplicated on the UI path. The guard is only trustworthy if there is exactly one
way in. Harmon can still force a call by moving the stage, or by letting the retry Flow
pick the record up.

**Guard in the Lambda, not the Flows.** Flow entry criteria are edited by an admin in a
browser; a mistake there dials real customers. Keeping the guard in one tested place
means a Flow that fires too eagerly is *harmless* — publishing for a record already
`Calling`, or at attempt 5, is a logged no-op. It also means the check runs against
data read seconds before the dial, not whenever the Flow evaluated.

**Fresh read, never the cache.** These values are spoken to a customer as the terms of
a contract they signed. The cache has a documented TTL and a documented deletion blind
spot (D-051); a stale monthly payment on a recorded call is a trust and compliance
problem, not a rendering glitch. This is squarely the always-fresh class in
`docs/caching-architecture.md`.

**Lambda-first fan-out, not Zapier-first.** Retell can only call one webhook URL, so
one consumer has to relay to the other. Pointing Retell at Zapier and having the Zap
call our API would put a third party in the path of the Salesforce writeback, and would
mean authenticating a Zap into the API. Pointing Retell at the Lambda keeps the
signature check at the edge and makes the Salesforce write a first-class step.

**And within that, the ledger is forwarded FIRST.** The Zap bills for calls — including
rep-initiated calls that carry no `sf_record_id` and may have no Salesforce record at
all. Forwarding before the Salesforce work means a Salesforce outage costs a
verification status (recoverable — Retell retries on our deliberate 500) rather than a
billing row (not recoverable — Retell will not redeliver once we 200). A forward
failure is retried twice, then logged at ERROR with the payload for manual replay, and
never blocks the writeback.

### Consequences

- **The Zap must dedupe on `call_id`.** Because the forward is unconditional and comes
  first, a Retell redelivery posts to the ledger twice even though the Salesforce side
  is idempotent. Moving the idempotency check ahead of the forward was rejected: it
  would put a Salesforce read in front of billing.
- **Idempotency is carried by the log field**, not a dedicated one: a
  `Welcome_Call_Log__c` line containing both the `call_id` and the marker `Result:`
  means the call is already recorded. Matching the `call_id` alone would misfire,
  because the "Call placed" line carries the same id.
- **`No Answer` is the only non-terminal outcome**, which is what makes the retry Flow
  meaningful, and the 5-attempt ceiling (which rewrites it to `Failed - Max Attempts`)
  is what makes it terminate. An **unrecognized** outcome resolves to
  `Verified - Exceptions`, not `No Answer` — parking it for a human rather than
  silently queueing another call on a result we did not understand.
- **A skip is a success.** The eligibility guard logs and returns; only the unmappable
  financing partner writes to Salesforce, because it is the only skip a human must
  change data to clear.
- **`finance_source` is derived from `Financing_Partner__c` alone**, not combined with
  `Financing_Type__c`, so there is exactly one field to look at when a mapping is
  wrong. Seven of the org's thirteen partner values are intentionally unmapped and will
  skip until a mapping is agreed. Partner comparison **folds dash variants**: the live
  picklist mixes an EN DASH (`Participate Prepaid Lease – Cash`) with an ASCII hyphen
  (`… - Financed`), and a literal compare would silently skip half of them.
- **Tim owns the platform event, both Flows, the Event Relay and the EventBridge rule.**
  None are built in code. `Sundial_Welcome_Call_Request__e` does not exist in the org
  yet.
- **Credentials resolve secret-first, config env-first** (`sundial/retell/api` vs. the
  three env vars). Consistent with D-045's rotation argument and with
  `docs/api-endpoints.md`'s rule that credentials never live in a Lambda env var.
- The webhook is the **second** public, non-JWT route in the API (after the Aurora
  doorbell). Both are gated solely by a shared secret in a header; both fail closed
  when the secret is unreadable.
- **New shared code: `lib/realtime.js`** — the first actual Supabase Realtime *sender*
  in the backend. The caching doc has described this broadcast since Phase 1 but no
  Lambda implemented it; `sundial-sf-update` only flags `is_stale`. It uses Supabase's
  stateless HTTP broadcast endpoint rather than a WebSocket channel, because a socket
  whose Lambda container may freeze mid-handshake is a silently dropped message.

### Related

`docs/integrations/retell-welcome-call.md` (runbook, finance table, state machine, log
format), `docs/api-endpoints.md` (`POST /webhooks/retell`, env var table),
`docs/integrations/budget-recalc-relay.md` (the platform-event relay pattern), D-045
(secret/describe TTL and rotation), D-048 (the other public webhook), D-051 (cache
deletion blind spot — part of why this read is always fresh).

### D-054 addendum (2026-08-17): call recordings are archived into the normal file convention, and rep-form orphans get a holding prefix

**Status:** Accepted, same day as D-054.

**Context.** Retell's `recording_url` expires. The base design put it in
`Welcome_Call_Log__c`, which means the link works today and 404s exactly when someone
needs it — when a customer disputes what they agreed to. And a rep-form call has no
Salesforce record to attach a recording to, sometimes not yet and sometimes not ever.

**Decision.**

1. **The recording is archived into the ordinary Sundial file convention** —
   `SUNDIAL/{customerId}/welcome-call-{YYYY-MM-DD}-attempt-{n}.mp3` in `sfsolproj`,
   with a `sundial_file_metadata` row (category `Welcome Call Recording`, uploader
   `Wattson (system)`). Not a recordings bucket, not a new prefix: the existing
   convention is what makes it appear on the portal Files tab, in XFiles Pro, and in
   the Dropbox mirror with **no additional code** (docs/file-storage.md). The date is
   **America/Phoenix** and the attempt number is in the filename, so a file is never
   dated to a day the office did not dial on and attempt 2 never clobbers attempt 1.
2. **Rep-form orphans park at `SUNDIAL/_orphan-welcome-calls/{call_id}.mp3`** with **no
   metadata row**, and the key is forwarded to the billing ledger as
   `s3_recording_key`. A new endpoint, `POST /welcome-call/orphan-match`, promotes the
   file onto a record once the Zapier sweep identifies the customer.
3. **The orphan path forwards to the ledger AFTER archiving; the attached path forwards
   before.** This inverts D-054's "ledger first, always" — for the orphan case only.

**Why.**

**The leading underscore on `_orphan-welcome-calls` is deliberate.** It is not a valid
Salesforce id, so the prefix can never collide with a record folder and XFiles Pro
never resolves a record to it.

**No metadata row for orphans.** Every file list query is scoped by `sf_record_id`. A
row with a null one is unreachable by any surface — worse than no row, because it looks
registered.

**The ordering inversion is forced, not stylistic.** For a rep-form call the ledger row
is the *only* trace of the call, and the sweep needs the recording's key. There is
nothing to put in the payload unless the upload has already happened. The key is
technically derivable from `call_id`, but a derived key cannot tell the sweep whether
the upload *succeeded*; an explicit field can, and its absence means "nothing to match".
The cost is bounded (a 20 s download cap) and the step cannot throw or skip the forward.

**Idempotency had to be built backwards, because the match operation deletes its own
input.** A retry cannot re-derive the destination key: that key embeds the holding
object's `LastModified`, and the holding object is gone. So the retry path **searches**
`SUNDIAL/{recordId}/` for `welcome-call-*-{call_id}.mp3` and reports `already_matched`.
It also re-attempts the metadata row and the log line, each a no-op when present —
without that, a run whose log append failed would have deleted the holding object and
the note could never be written.

**The destination is dated from the holding object, not from `now()`.** The sweep may
run days after the call; the file should be named for the conversation it contains.

**Consequences.**

- **A second shared-secret gate** (`X-Sundial-Zap-Secret` / `ZAP_ORPHAN_MATCH_SECRET`),
  fail-closed, credential-resolution identical to the Retell secret. The constant-time
  compare is now a shared helper so the two gates cannot drift apart.
- **`s3:DeleteObject` on `sfsolproj/SUNDIAL/*` is newly required** (orphan-match removes
  the holding object). `AmazonS3FullAccess` covers it today; it matters only if the role
  is ever tightened.
- **A failed holding-object delete is not a failed match** — the bytes are attached and
  registered. The response reports `holdingDeleted: false` and a retry cleans up.
- **`findFileMetadataByKey` added to `lib/file-access.js`.** Deterministic keys mean a
  re-run overwrites the S3 object harmlessly but would INSERT a second metadata row,
  showing the file twice in the Files tab with no way to tell the rows apart. Shared, so
  the other best-effort writers (copy-to-solar, budget snapshots, Aurora signed PDFs)
  can close the same trap.
- **Nothing accumulates in the holding prefix on its own, and there is no lifecycle
  rule** — auto-deleting an unmatched recording of a contract conversation is the wrong
  default. It needs periodic eyeballing instead.
- **The Lambda's timeout floor rises to 60 s** (Zapier retries + a 20 s download + the
  Salesforce round trips), and it now buffers a file in memory — capped at 50 MB, far
  above any real phone recording.
- The archived key is appended to the result log line as `archived=<key>`, so its
  presence in Salesforce is also the record that archival succeeded.

---

## D-055: Salesforce is the system of record for call RESULTS regardless of origin; the ledger is billing only

**Date:** 2026-08-19
**Status:** Accepted
**Extends:** D-054

### Context

Welcome Calls arrive two ways. A Salesforce-initiated call carries `sf_record_id` in
its Retell metadata and writes its result back to the customer. A **rep-form** call —
started by a rep for a customer who may not exist in Salesforce yet — carries no record
id, so the webhook parks its recording and forwards the payload to the Zapier billing
ledger, and that was the end of it.

The orphan sweep then attached the audio and wrote one line: `rep-form call <id>
matched, recording attached`. It said a call happened and nothing about what was said.

The first three live calls were **all** rep-form. So in practice the analysis Harmon
actually needs — which contract values the customer disputed, what they asked for,
whether identity was confirmed — existed only in a Zapier ledger built for billing.
Anyone asking "what went wrong on this call?" had to leave Salesforce to find out, and
the answer lived in a system nobody in operations opens.

### Decision

**Salesforce holds the result of every Welcome Call, however it started.** The Zapier
ledger is for billing and stays exactly as it was — it still receives every call. This
is additive on the Salesforce side.

1. **`POST /welcome-call/orphan-match` backfills the full result.** It re-reads the
   call from Retell (`GET /v2/get-call/{call_id}`) rather than having Zapier re-send
   the analysis: same data, same authority the webhook used, and no new contract with
   Zapier.
2. **One formatter, both origins.** `mapOutcomeToStatus` and `buildResultLogEntry` are
   shared, so a backfilled entry and a webhook-written entry are structurally identical
   — only the origin segment and the recording filename differ. A test asserts this
   byte-for-byte. A reader, or an email alert merging the field, must never have to
   know which path produced an entry.
3. **A terminal status is never overwritten by a backfill.** A rep-form call is a
   second conversation with a customer whose verification may already be settled, and a
   sweep running days later must not reopen it. The entry is still appended, marked so
   the reader can see why the status doesn't match that line's result. `Calling` is
   explicitly NOT terminal — it means a call is in flight, not that a result exists.
4. **`Welcome_Call_Attempts__c` is never incremented by a backfill.** That counter is
   the retry ceiling for Salesforce-initiated dials; counting a rep-form call against
   it would silently consume a customer's retry budget.
5. **Nothing from a call is truncated.** Segments were clipped at 200/300/400 chars to
   protect a 32k field. That traded away the wrong thing: this text is merged into
   email alerts and read by a human deciding what went wrong, and a mismatch
   description cut at 200 characters is exactly the half they needed. Entries are now
   multi-line blocks carrying every analysis field in full.
6. **Capacity is read from the describe, never hardcoded**, and overflow drops WHOLE
   OLDEST ENTRIES with a visible `… older entries trimmed …` marker. Character-level
   clipping could leave a header with no analysis under it, or analysis lines with no
   header naming the call — both worse than a missing entry, because they read as real
   data.

### Consequences

- The sweep now depends on Retell being reachable. It degrades rather than fails: the
  recording is attached first, and an unreachable Retell falls back to the old one-line
  note without inventing a status from a call it could not read.
- One extra Retell API call per swept call. Negligible against the sweep's daily cadence.
- Entries are ~1 kB instead of ~300 chars, so a 32,768-char field holds roughly 30 of
  them before trimming (and ~130 once the field is raised to 131,072). Trimming is now
  a normal, marked event rather than a pathological one.
- The log format changed. Anything parsing it — an email template, a report formula —
  should key on the `── ` marker and the `Label: value` lines rather than the old
  ` · `-delimited single line.

### Related

`docs/integrations/retell-welcome-call.md` (backfill flow, entry format, capacity),
D-054 (the trigger and ledger-first fan-out), `lambdas/sundial-welcome-call/`.

---

## D-056: @-mention alerts are triggered by the database, and user preferences live in their own table

**Date:** 2026-08-18
**Status:** Accepted

### Context

Comments are **not a backend feature**. harmon-crm's `CommentThread.tsx` inserts into
`comments` and then into `comment_mentions` **directly from the browser** under RLS.
There is no server anywhere in that path, no Lambda, and no code in this repo. The
mention insert is explicitly best-effort in that component.

Two things then had to be decided to add email alerts:

1. **Who fires the notification** — the client that already writes the mention, or
   something server-side.
2. **Where the "email me on mentions" toggle is stored.** The obvious home is
   `public.profiles`, which already has a row per user.

### Decision

1. **An `AFTER INSERT` trigger on `comment_mentions` posts to a Lambda via `pg_net`**
   (`sql/sundial_comment_mention_notify.sql` → `POST /webhooks/comment-mention` →
   `sundial-comment-notify`). The client is not involved.
2. **Preferences live in a new `user_preferences` table**, not on `profiles`.
3. The trigger **can never block or fail the insert**, and the Lambda treats every
   business reason not to send as a **success**.
4. Idempotency is a `notified_at` column on `comment_mentions`, stamped **only after a
   successful send**.

### Why the database and not the client

**Because the person who loses the notification is not the person who caused it.** A
client-driven alert dies with the tab: close it, navigate away, or drop the network a
second after posting, and *somebody else's* notification is silently gone. Neither
party ever finds out. The mention insert is already best-effort for the same structural
reason, and that was tolerable when the only consequence was a missing highlight in the
UI — it is not tolerable when the consequence is a colleague never learning they were
asked a question.

Once the mention row is **committed**, the notification becomes the database's problem,
and a database cannot navigate away.

Three alternatives were rejected:

- **Have the client call the Lambda.** Same failure mode, plus it would need the client
  to hold a shared secret, or the route to accept a portal JWT and then re-derive
  everything it was told — at which point it may as well read the row itself.
- **Poll for unnotified mentions on a schedule.** Works, but adds a scheduled Lambda and
  a minutes-long delay to something that should feel immediate, to solve a problem the
  trigger solves at insert time.
- **A Supabase Dashboard Database Webhook.** Two clicks, same behaviour, and it lives
  nowhere in this repo. **We were already burned once by a load-bearing untracked
  dashboard setting** (the Supabase auth email templates). A SQL file is reviewable,
  diffable, and re-runnable; a dashboard toggle is none of those.

`pg_net` posts **after the transaction commits** (its worker drains a transactional
queue), which is both what makes the call non-blocking and what guarantees the Lambda
can read the row it was told about.

### Why preferences are their own table

`profiles` is **server-owned**. `sundial-auth-proxy` upserts `tenant_id` / `role` /
`email` into it on every `/auth/me`, and RLS on the cache tables resolves tenancy from
it. It is the row that decides what data a session can see.

The toggle is self-serve — written straight from the browser, like the comments
themselves. Putting it on `profiles` therefore means granting the client `UPDATE` on
that row, and **Postgres RLS is row-level, not column-level**: a policy that permits
"update your preferences" permits `update profiles set tenant_id = '<another client>',
role = 'admin'` in the same statement. That is privilege escalation and a
tenant-isolation break in one, and no amount of client-side care closes it, because in
that threat model the client *is* the attacker.

Column-level `GRANT`s can narrow it, but they are a second, independent mechanism that
must stay in sync with the policy forever, and a future column added to `profiles` is
writable-by-default under that scheme unless someone remembers. A separate table has no
such edge to keep sharp: **every column in `user_preferences` is safe for its owner to
write**, and the worst a malicious user can do is turn off their own alerts.

### Why absence means "alerts on", with no backfill

Every existing user has no row, and that is the intended steady state for anyone who
never opens Settings. **Reading a missing row as `comment_email_alerts = true`** means
nobody has to opt in to keep working the way they do today. Backfilling rows would
create a row per user to encode the default that the *absence* already encodes, and
would then need re-running for every new user.

The cost is that the default lives in two readers (the Lambda and the Settings page)
rather than in the schema. That is stated in the migration header, in the runbook, and
pinned by a test named for it.

### Consequences

- **A third public, non-JWT route.** Same discipline as the Aurora doorbell and the
  Retell webhook: a shared secret in a header, constant-time compared, failing closed
  when unreadable. `constantTimeEquals` moved to **`lib/secure-compare.js`** so all three
  gates share one comparison and none can drift into a `===`.
- **The URL and secret are database settings** (`sundial.comment_notify_url`,
  `sundial.comment_notify_secret`), not literals in the migration — so the file is safe
  to commit and the secret rotates without a repo edit. They are set with
  `ALTER DATABASE ... SET`, which **applies to new connections only**. An unset setting
  makes the trigger `RAISE WARNING` on every mention rather than no-op silently, because
  a quiet notification path is exactly the kind that rots unnoticed.
- **Vault was not used**, though it is the better home for a secret. It is a second
  extension dependency and its read path inside a `SECURITY DEFINER` trigger is fiddlier;
  the exposure is bounded because a database setting is readable by the `postgres`
  superuser role, which can already read every comment directly. Swapping to vault is a
  change to one function.
- **The feature ships before SES.** `EMAIL_FROM` is unset everywhere today, so the
  Lambda returns `email_not_configured` as a degraded success (mirroring the Design
  Request email). Because nothing stamps `notified_at` on a skip, the backlog is
  replayable once SES lands.
- **`'list'` is stored, not `'table'`.** harmon-crm's `ViewMode` union happens to be
  `'table' | 'board'`, but that is a detail of one component. The stored value is the
  cross-repo contract and matches the user-facing word; harmon-crm maps it in one place.
  Renaming a React type must never require a data migration.
- **An unknown `record_object` links to `/dashboard`**, never a guessed path. A 404 from
  a notification email reads as "the portal is broken", and the reader cannot tell that
  apart from "we don't support that link yet". The Service module gets one entry in
  `RECORD_PATHS` when it lands.
- **A tenant guard was added beyond the specified skip list.** This path emails a
  comment body, so a cross-tenant mention would be a data leak nobody ever sees. It
  skips only when both tenants are known and differ, so a user who has never hit
  `/auth/me` still gets their alerts.
- **Deploy order is load-bearing:** wire and verify the route *before* applying the
  trigger migration. The trigger swallows post failures by design, so an unwired route
  loses notifications silently.

### Related

`docs/integrations/comment-mention-alerts.md` (runbook), `docs/api-endpoints.md`
(`POST /webhooks/comment-mention`, env vars), `sql/sundial_user_preferences.sql`,
`sql/sundial_comment_mention_notify.sql`, D-043 (the access model `profiles` backs),
D-045 (secret TTL / rotation), D-046 and D-052 (the auth-email templates that were the
untracked dashboard state this decision avoids repeating), D-054 (the previous public
webhook and its fail-closed gate).

### Amendment (2026-08-19): trigger config lives in `private.app_config`, not database settings

The original decision put the notification URL and shared secret in **database
settings** (`alter database postgres set sundial.*`, read with `current_setting()`).
**That is impossible on managed Supabase** and the first apply proved it:

```
ERROR: 42501: permission denied to set parameter "sundial.comment_notify_url"
```

Setting a custom parameter at database scope requires superuser or database ownership.
Supabase's `postgres` role is not a superuser and `supabase_admin` owns the database.
It is not grantable, so there is no request to make — the option simply does not exist
on this platform. The original reasoning (settings vs. Vault) was sound in the abstract
and irrelevant in practice, and has been removed from the SQL file rather than left to
mislead.

**Replacement:** a `private.app_config (key, value, updated_at)` table read by the
`SECURITY DEFINER` trigger function.

- `private` is **not** in PostgREST's exposed-schema list and must stay out of it —
  adding it would publish the table, secret included, to the REST API.
- RLS enabled with **no policies** (deny by default), plus an explicit `revoke all`
  from `anon` and `authenticated`. Two independent locks, because either alone is a
  single point of failure for a table holding a shared secret.
- The function reads it because `SECURITY DEFINER` runs as the table owner and an owner
  bypasses RLS. The table is therefore deliberately **not** `force row level security`,
  which would apply RLS to the owner too and silently break every notification.
- Reads are **schema-qualified** (`private.app_config`) and `private` is **not** added
  to the function's `set search_path`. Widening a `SECURITY DEFINER` function's
  search_path is exactly what that hardening prevents.

**Explicitly rejected:** `alter role authenticator set sundial.*`. It may work today,
it depends on Supabase internals, and a notification path that silently stops working
after a platform change is the failure mode this design avoids everywhere else. A
config mechanism that is *documented* to be unavailable is better than one that
*happens* to work.

**Incidental improvement:** the old approach applied to new connections only, so a
pooled deployment could take a minute to see a change. A table read per invocation
takes effect immediately — which also makes "pause notifications during a mail
incident" (`delete from private.app_config where key = 'comment_notify_url'`) actually
instant.

**Generalises beyond this feature:** any future `SECURITY DEFINER` function on Supabase
needing server-side config should use `private.app_config` rather than rediscovering
this. That is the reason it is a shared table with a generic name and not
`private.comment_notify_config`.

## D-057: Both commission POs are raised on the first budget push; the milestone dates are cargo, not gates

**Date:** 2026-08-24
**Status:** Accepted
**Cross-reference:** D22/D23 in `docs/integrations/acumatica-budget-rework-v2.md` (that
document keeps its own D-number series for budget-rework decisions; this is the ADR).

### Context

§6 of the budget rework described the two dealer commission purchase orders as firing at
milestones — M1 "at Site Audit Complete", M2 "at Glass on Roof". Read that way, the engine
needed to know *which Salesforce field means each milestone* before it could run at all,
and neither existed under those names. That became Q13, and it blocked the PO engine
alongside the missing §4f write-back fields.

Two describes and a live probe turned out to be answering the wrong question.

### Decision

1. **Both POs are created on the first budget push**, and updated by every later push
   until Acumatica freezes them. Nothing waits on a date. A job with neither milestone
   date set still gets both POs.
2. **The two dates are what each PO carries, not when it is raised.**
   `Audit_Date_and_DateTime__c` → M1, `Scheduled_Install_Date__c` → M2 — the same two
   fields that already feed the `AUDITDATE` and `INCOMDATE` Acumatica attributes.
3. They are written to the PO **line's `Requested` and `Promised`** (both, because the
   specimen keeps them equal). **A blank date sends nothing**, and never clears a date
   already on the PO.
4. **`Terms` is recorded, not asserted.** It came out of `SPECIMEN_DEFAULTS`.

### Why the workflow reading mattered more than the field names

Had the trigger design been implemented, it would have been implemented correctly against
a description of a process Harmon does not follow — and the failure mode is silent. A
dealer's M1 would simply never be raised on any job where the audit date field was not the
one we picked, and nothing anywhere would say so; the record would look normal, the budget
would look normal, and the first symptom would be a dealer asking where their money was.
Reading `Days_to_Glass_on_Roof__c`'s formula, which is what Q13 asked for, would have
produced a confident wrong answer faster.

The engine already did the right thing. `planMilestone()` has always keyed on "is there a
stored OrderNbr" and never on a date. Closing Q13 was therefore mostly a **deletion** — of
a trigger design that was never built — plus the date wiring above.

### Why the dates go on Requested/Promised despite the specimen

A live probe (`scripts/probe-po-date-fields.mjs`, 2026-08-24) found the header exposes
`Date` / `PromisedOn` and the line `Requested` / `Promised`. On specimen PO 016102 all four
equal the order date, and the same is true of the hand-proof PO — because nobody typing a
PO by hand changes them. **So the specimen records the default, not a preference**, and it
cannot tell us what Harmon wants there.

Carrying the milestone date makes the document say when the payment is actually expected,
which is what those fields are for. The two guards are what make it safe rather than a
silent divergence: a blank date reproduces the specimen exactly, and a date we do send is
**verified on re-read** as something we asked for rather than accepted as derived — so if
Acumatica ignores or rewrites it, we find out on the create instead of never.

### Why `Terms` stopped being a verified specimen value

The specimen (vendor 02118) has `Terms: 30D`. The hand-proof PO on vendor 01736 came back
`DOR`. **Both are right** — Terms derives from the vendor's payment terms, so it is a fact
about whoever is being paid, not a constant of "a commission PO".

Left as it was, `verifyCommissionPo` would have rejected a perfectly good Blue Sky Solar
purchase order on the first live job, reported it as a specimen mismatch, and pointed
whoever investigated at entirely the wrong thing. The D4 map has 35 resolvable dealers and
they will not share payment terms.

The distinction now drawn: a derived value is **asserted** when it is a property of the
document (Branch, CurrencyID, Location, Type, and the whole line-level set including
Account and Subaccount) and **recorded** when it is a property of the vendor (Terms). This
is the same lesson as the earlier `Status` mistake — asserting mutable or
externally-owned state under a message about the specimen — arrived at from live evidence
rather than in review.

### Consequence for the write-back

Storing the OrderNbr is now possible (the §4f fields are approved and packaged), so
`syncCommissionPos()` exists. **Its write ORDER is load-bearing:** M1's number is persisted
before M2 is attempted, so an M2 failure — or a Lambda dying between the two — cannot lose
the fact that M1 was raised. Batching all eight fields into one update at the end would be
neater code and a duplicate payment the first time anything went wrong halfway.

`PO_GATE.enabled` stays `false`. The remaining blocker is the hand-proof, whose duplicate
check and freeze test did not land on 2026-08-24 — see the runbook's §Results.

### Amendment 1 (2026-10-23, Tim): a frozen M1 moves M2 — M2 = commission − the REAL M1

**Ruling.** When M1 is frozen (Closed, Completed, or anything received against it) at an
amount other than the rule's M1 (`min(50 %, 2,500)`), **M2 = commission − the amount M1
actually holds**, not commission − the rule's M1. The dealer is paid the commission in
total, whatever M1 froze at. Rounded to the cent; an M2 that would go negative is refused,
never written.

**Why.** It is what Harmon's accounting has been doing by hand: on 2026-10-23 every one of
the 27 projects whose update had failed already held exactly this amount in Acumatica
(SOL-10061: M1 froze at 2,195, M2 = 4,138 − 2,195 = 1,943; SOL-10124: M1 186, M2 441.75).
The engine's old arithmetic would have moved those M2s away from the commission total —
SOL-10061 by +126.

**Status.** Ruled, **not yet built** — the engine still computes M2 from the rule's M1 and
reports the difference. It ships with the commission-PO update fix (runbook
`acumatica-commission-po-runbook.md` → 2026-10-23, items C + D).

### Amendment 2 (2026-10-23, Tim): the engine never overwrites a hand edit; Open POs are held to be edited (built, not deployed)

**Rulings.** (1) When M1 is frozen, M2 = commission − M1's **live** amount read from
Acumatica that run (amendment 1, now built). (2) **The engine never overwrites a PO amount
that differs from what Sundial last wrote.**

**What the code does** (`sundial-acumatica-commission-po`):

1. **Manual-edit guard, always on.** Before any update the live line amount is compared with
   `Commission_PO_M{n}_Amount__c`. Different and equal to the ruled amount → `reconciled`
   (the PO is right, Salesforce was behind: adopt, clear the error, M1 Raised / Both Raised).
   Different and not the ruled amount → `manually_set`: adopt, write nothing, status
   **Manually Set** — a new picklist value for the next package; until it exists the record
   shows `Frozen` and the error says so. The error text is the durable marker
   (`PO {n} (M{n}) edited in Acumatica to {amount}; Sundial will not overwrite`): once the
   amount is adopted the guard alone would no longer see the edit, so the next run reads the
   marker back. Clearing `Commission_PO_Error__c` is how a person releases it. A blank stored
   amount counts as "differs".
2. **Frozen includes received.** A PO is frozen off `UPDATABLE_STATUSES` **or** when its line
   shows anything received (`QtyOnReceipts`, `ReceivedAmount`) or is Completed / Cancelled —
   even on an `Open` PO. A frozen M1 is absorbed by M2 and no longer marks the record
   `Frozen`; M1 frozen at ≥ the commission skips M2 by name (`skip_m2_covered_by_m1`), Failed
   if M1 overpaid or an M2 PO exists.
3. **Open POs are put on hold to be edited — behind `HOLD_UPDATE_GATE`, committed closed.**
   Gate open: `Hold = true` → amount → verify → `Hold = false` → verify; any failure leaves
   the PO On Hold (it cannot be received or billed there) with the step named. Gate closed:
   today's single PUT, now logged with Acumatica's echo. **Hold is a field, not an action**:
   the Default/25.200.001 swagger (read 2026-10-23) has no PurchaseOrder hold / release
   action — `PutOnHold` / `ReleaseFromHold` exist for Subcontract only.
4. **A reconcile path** (`{ reconcilePos: true }` on the budget-push Lambda,
   `scripts/reconcile-commission-pos.mjs`) runs the same decisions with every Acumatica write
   removed — for the 27 October failures, every one of which already held the right amount.

**Why the gate and not just the fix.** The cause — Acumatica discarding detail edits to an
Open PO — is the best-supported hypothesis, not a proven one. Toggling Hold on a live,
vendor-facing document is a real change; it opens after `scripts/probe-po-hold-update.mjs`
shows it on a sandbox. The guards do not wait for that: they only ever write *less*.

**Accepted.** A Manually Set M1 (Open, hand-edited) does not move M2 — the ruling is about
frozen M1s. The marker lives in free text until a per-milestone field exists.

## D-058: The Acumatica secret is a pointer, not a tenant — and no doc may name the tenant it holds

**Date:** 2026-08-24
**Status:** Accepted

### Context

Two hand-proof runbooks each opened with a mandatory "prove which tenant you are on" step.
Both called `GET /entity/Default/25.200.001/Company`, which does not exist — it returns
`Entity Company not found` — so neither step had ever run, and neither run could certify
where its writes had landed. One of those runbooks creates purchase orders.

Chasing that turned up a second, worse problem. `acumatica-budget-push.md` described
`sundial/acumatica/connected-app` as the **sandbox**; §1 of `acumatica-budget-rework-v2.md`
described the same secret as **"(live-tenant)"**. Both were written in good faith and both
were wrong in the same way.

### Decision

1. **`sundial/acumatica/connected-app` is a POINTER whose contents change** — it holds
   BizRun (the sandbox) through the rework and is repointed at live at the end of the
   release window. **No document may describe it as "the live secret" or "the sandbox
   secret."**
2. **The tenant is read from the credential**, because Acumatica suffixes the ROPC
   `client_id` with the tenant the grant is scoped to: `client_id.Split('@')[-1]`.
   `BizRun Tenant` is the sandbox.
3. **Every runbook's step 2 uses that check, and says why it is not skippable** — the
   answer changes over the life of the project, so "I saw it pass last time" is not
   evidence.

### Why the pointer is right and naming the tenant is wrong

The repointing is the feature: at cutover, nothing in the repo, no Lambda environment
variable and no runbook needs editing. That is exactly why a doc that names the tenant is
dangerous rather than merely inaccurate — **it goes stale silently.** Nothing fails, no
test goes red, and the sentence keeps reading as authoritative while quietly describing
last quarter's configuration. The two contradictory descriptions were not a mistake anyone
made; they were the predictable result of writing down a moving value.

Reading the tenant from the credential has the opposite property: it cannot disagree with
reality, because it *is* the thing that determines reality. A grant scoped to BizRun cannot
write to live no matter what any document says.

### Consequence

Both 2026-08-24 hand-proof runs are retroactively certified — BizRun, confirmed in both
UIs. The check itself moves from "a formality at the top of a runbook" to the one step that
cannot be skipped, and it is now one line instead of a call to a nonexistent entity.

### Amendment 1 (2026-10-23): a script-only override, so a sandbox proof can run while the pointer holds live

The pointer was repointed at live (its `client_id` reads `@Harmon Electric`, checked
2026-10-23) and no sandbox secret exists (`sundial/acumatica/api` is a placeholder). The hold
proof must run on a sandbox, and the pointer must not move to make that happen.
`lib/acumatica.js` therefore reads **`SUNDIAL_ACUMATICA_SECRET_NAME`** when set
(`acumaticaSecretName()`), else the pointer. **Scripts only — never set on a Lambda**, so
repointing stays a one-secret change. A script that writes still proves its tenant from the
credential (`acumaticaTenant()`) and refuses the pointer's own tenant —
`scripts/probe-po-hold-update.mjs` does both.

## D-059: Attribute writes are verified by re-read, and match Harmon's number formatting

**Date:** 2026-08-24
**Status:** Accepted
**Cross-reference:** D24 in `docs/integrations/acumatica-budget-rework-v2.md`;
`acumatica-attribute-sync-runbook.md` §Results.

### Context

The attribute hand-proof answered its one dangerous question — a partial `Attributes` PUT
**merges**, so the omit-blanks builder is safe as designed. It also turned up two things
nobody had asked about.

### Decision

1. **The sync verifies every write by re-reading** (`verifyAttributeWrite`), separating
   `missing` from `mismatched`, and **comparing dates by date part**.
2. **Numbers match Harmon's existing convention** (`ATTRIBUTE_DECIMALS`): money to two
   decimals, `KW` to three. Per-attribute, not one rule for all numbers.
3. **The silent-200 is documented as a standing hazard**, not a finding.
4. **On integration-managed jobs the sync is authoritative** and overwrites hand-entered
   commission attributes. Intended; **flagged to Harmon as a behaviour change** rather than
   left to be discovered.

### Why verification is mandatory here rather than prudent

An unknown `AttributeID` returns **200 and is silently discarded** — proved with
`NOTAREALATTR`. Combined with the merge behaviour, the failure mode is invisible: if a
template change ever drops an attribute, the sync keeps sending it, keeps getting 200, and
that value simply stops updating. No error, no log line, no red test — just a reporting
field that quietly stopped tracking reality, discovered whenever someone next reconciles a
commission by hand. A status code cannot distinguish "written" from "thrown away"; only a
re-read can.

This is the same conclusion as the referral line and the commission PO, reached from the
same premise, and it is worth noting that all three arrived independently: **an HTTP 200
from Acumatica is an acknowledgement of receipt, not evidence of effect.**

### Why the date comparison is load-bearing, not lenient

We send `2026-07-14`; Acumatica echoes `2026-07-14 00:00:00.000`. A strict string
comparison would report **all five** lifecycle dates as failed writes on **every single
run**. The practical consequence is not noise, it is abandonment — a verification that
always fires gets ignored, then switched off, and the check that was meant to catch the
silent discard catches nothing because nobody reads it any more. Being right about dates is
what makes the rest of the verification survivable.

### Why formatting was Harmon's call and not a tidy-up

Attributes are string-valued and Acumatica stores exactly what it is given, so `String(2500)`
really does land in a reporting field as `2500` beside a hand-entered `1538.00`. That is a
formatting difference, not a rounding one, and which one is *correct* depends on whether
Harmon's reporting parses the string or displays it — a fact about their reports, not about
our code. Harmon ruled: match what is already there. Note the convention is not uniform
(money 2, KW 3), which is why the implementation is a per-attribute map rather than a single
`toFixed(2)`.

### The hand-entered values, and why they are recorded

`R261065` carried `SLSCOM1 = 1538.00` / `SLSCOM2 = 2138.00` — a total matching neither the
third-party rule nor the internal 75/25 one, while the manager and overhead pairs checked
out to the cent. Harmon confirmed these are hand-entered today.

Two things follow. It is direct evidence that the omit-blanks rule and the merge answer
matter — those are precisely the fields a REPLACE would have wiped, and they demonstrably
contain values no rule in this repo produces. And it makes the authority question real
rather than theoretical: once the sync runs on a job, it wins. That is the right design, and
it is the kind of change that generates a support call if the first person to notice is
whoever typed the old number.

## D-060: Both Acumatica write gates open; the PO freeze rule is the only freeze there is

**Date:** 2026-08-24
**Status:** Accepted
**Supersedes in part:** the gated-off status of D22/D24.

### Context

Three things had to be true before the commission PO engine could raise a real purchase
order: the §4f write-back fields deployed with FLS, the milestone dates named (D23), and
the sandbox hand-proof clean. The first two landed earlier the same day. The hand-proof was
re-run, and the attribute sync's own hand-proof had already come back MERGE (D24).

### Decision

1. **`PO_GATE.enabled = true`** — the commission PO engine raises real purchase orders.
2. **`ATTR_GATE.enabled = true`** — the attribute sync writes real project attributes.
3. **Both stages are wired into the budget push worker**, after a successful budget write,
   in `runDownstreamStages`.
4. **A downstream failure does not fail the budget push**, but is never silent.
5. Both gates remain repo constants with tests pinning the committed value, so **closing
   them is also a reviewed diff.**

### The finding that matters most: Acumatica does not enforce the freeze

Step 8 of the re-run put a PUT into a **Canceled** purchase order. It returned **200 and
the change persisted.**

`UPDATABLE_STATUSES` is therefore not the integration agreeing with a rule the ERP
enforces. **It is the entire rule.** Nothing else, at any layer, prevents a silent edit to
a released document that somebody downstream has already worked from. Three consequences,
all now in code:

- The check is **deny-by-default** — `!UPDATABLE_STATUSES.includes(status)` — so an
  unrecognised, empty, null or absent status is frozen. A future Acumatica release adding
  a status we have never heard of fails safe rather than open.
- Tests assert it is unbypassable, including the "no `Status` field at all" response shape
  and casing variants, because the allow-list is case-sensitive.
- **Only `Canceled` was tested.** `Completed` and `Closed` were not, and the decision is
  that this does not matter: every status off the allow-list is never-touch whether or not
  the API happens to refuse it. We do not want the code's safety to depend on which
  statuses somebody got round to probing.

**A spelling bug surfaced while pinning this.** Acumatica returns `Canceled`, one L;
`FROZEN_STATUSES` said `Cancelled` and had never matched anything. It was harmless *only*
because that list is documentation and the guard is the allow-list. Had anyone ever written
the guard the tidier-looking way — `FROZEN_STATUSES.includes(status)` — a canceled PO would
have sailed through it. That is the argument for deny-by-default stated as a near miss
rather than a principle.

### What was NOT proven, and why the gate opened anyway

**Step 7's duplicate probe is buggy.** Both runs returned 28 — the vendor's entire PO
history on that project — so the description-scoped filter is not comparing what it claims.
Ruled a runbook defect to fix separately rather than a gate blocker, on three grounds:
idempotency in the engine is the **stored OrderNbr and never a scan**, so the probe does not
measure what the engine relies on; the first run's guid and OrderNbr were unchanged across
an update that moved the amount; and the behaviour is covered by tests.

That reasoning is sound and it is still **an accepted residual risk rather than a proven
negative.** Recording it as such is the point: the first-live-job watch — *exactly one PO
per milestone per project, ever* — is not boilerplate, it is the compensating control for
the one check that never ran. If a project grows a second M1, close `PO_GATE` before
anything else.

### Why a downstream failure leaves the budget push "Pushed"

The budget lines are written. Reporting that as `Failed` would be untrue, would leave
`Budget_Finalized__c` false, and would make the next re-push redo work that had succeeded.
The PO stage also owns its own reporting — `Commission_PO_Status__c` /
`Commission_PO_Error__c` exist precisely so a refusal is not a log line nobody reads.

So the status stays `Pushed` and the problem still surfaces, through a note on
`Budget_Push_Error__c`. **`Pushed` with a non-null error is a deliberate combination**
meaning exactly what it says: the budget pushed, and something after it needs a human.

Two supporting rules. An **internal deal or a zero commission is not a problem** — the PO
engine has already recorded `None`, and surfacing that as a push failure would train people
to ignore the field. And **neither stage may throw past `runDownstreamStages`**: an escaping
exception would land in the worker's catch and mark a genuinely successful budget push as
failed.

### Known gap accepted at ship

The attribute stage has **no status/error fields of its own** — only the §4f PO fields were
deployed — so a failed attribute verification lives in the shared note and in CloudWatch.
That is thinner than the PO side and is the next field package. It is recorded here rather
than left implicit because it is the same weakness the §4f document argued against, and
shipping it knowingly is a different thing from shipping it by accident.

## D-061: An attribute-only sync path, gated on nothing but a linked Acumatica project

**Date:** 2026-08-24
**Status:** Accepted
**Cross-reference:** D26 in `docs/integrations/acumatica-budget-rework-v2.md`.

### Context

Harmon has projects that will never go through the budget push: jobs predating the
integration, jobs budgeted by hand, jobs calculated by the v1 engine. Their Acumatica
attributes — the lifecycle dates and system size — still need to be current, because that
is what the accounting reporting reads. The budget push cannot serve them: every one of its
gates would refuse, correctly.

### Decision

1. **A new mode on the budget-push Lambda**, not a new function:
   `POST /projects/{recordId}/budget/attributes-sync` plus a direct-invoke equivalent.
2. **The only gate is a linked `Acumatica_Project_ID__c`.**
3. **It writes `NON_COMMISSION_ATTRIBUTES` only** — five dates, `KW`, `SALESPERSO`.
4. **Synchronous**, not the async self-invoke the budget push uses.
5. **Verify-by-re-read is mandatory**, exactly as on the push path.
6. **No gate constant.** It writes only attributes, the proven-safe mechanic.

### Why the push's gates are the wrong gates here

`Budget_Calc_Status__c = 'Calculated'` and the `Commission_Deal_Type__c` v2-rollout guard
both exist to stop a **wrong budget** being posted. This path posts no budget, so neither
protects anything — and both would fire on exactly the records the path exists to serve,
because a legacy record legitimately has a blank calc status and a blank deal type. Reusing
them out of consistency would have produced a feature that refuses its own use case.

The one gate that survives is the one that is about capability rather than correctness:
without a project id there is nothing to write to.

### Why the commission attributes are excluded, and why that needed three mechanisms

Legacy projects carry commission attributes **Harmon typed in**. `R261065` held
`SLSCOM1 = 1538.00` / `SLSCOM2 = 2138.00` — a total matching neither the third-party rule
(1,838) nor the internal 75/25 one (2,757), while the manager and overhead pairs checked out
to the cent. That is what hand-entry looks like, and it is the strongest argument against
letting a path that knows nothing about a job write numbers onto it.

Three independent things prevent it:

1. **Scope** — the commission attributes never enter the request body. The filter lives
   inside `buildProjectAttributes` via `opts.only`, so the restriction travels with the
   build rather than depending on each caller remembering it.
2. **Merge** — a partial `Attributes` PUT leaves what it did not send alone (D24).
3. **Omit-blanks** — a field with no value is omitted, not sent as `""`.

Any one would be sufficient. Specifying all three is not belt-and-braces theatre: they fail
in different ways. Scope fails if someone adds an id to a list; merge fails if Acumatica
changes semantics; omit-blanks fails if someone "helpfully" normalises blanks to empty
strings. Depending on one would make an unrelated future edit capable of overwriting
Harmon's data.

`JOBTYPE` is excluded for a different reason — RS vs RSDC is authoritative at Layer-1
creation and nothing here can do better than infer it. Inference is not authority.

### Why synchronous, when the budget push is not

The budget push self-invokes because it writes ~20 budget lines with retries and can
genuinely approach API Gateway's ~29s cap. This does one SOQL, one Acumatica read, one PUT,
one verifying re-read and one Salesforce update. Async would buy nothing and cost the caller
an immediate answer, forcing a UI to poll a status field to learn what a single PUT did.

The inconsistency is deliberate and worth naming, because "match the neighbouring route" is
otherwise a reasonable instinct. If this ever grows — batching many records, say — the
worker pattern next door is the template.

### Why no gate constant

`CREATE_GATE`, `PO_GATE` and `ATTR_GATE` each guarded a write mechanic that had never been
proved: creating a budget line, raising a purchase order, writing attributes at all. This
path uses a mechanic that is now hand-proved and running in production, on a strictly
smaller attribute set, with a strictly smaller blast radius. A fourth gate would be
ceremony — and `ATTR_GATE` already stops this path too, since it runs through the same
`syncProjectAttributes`.

Verification, by contrast, is **not** ceremony and stays mandatory: the silent-200 hazard is
a property of the API, not of the caller, and it is exactly as true here.

### Closing the D-060 gap, deliberately, as part of this

D-060 shipped the attribute stage knowing it had nowhere of its own to report. A second
writer made that untenable — the attribute-only path has no budget push to borrow an error
field from — so the deferred package is built here:
`Attribute_Sync_Status__c` / `Attribute_Sync_Error__c` / `Attribute_Synced_At__c`.

**Both paths write them from one function** (`buildAttributeSyncWriteback`). Two callers
each building their own field map would eventually disagree about the same outcome, and a
status field two systems disagree about is worse than no status field.

Two details that are decisions rather than defaults: `Unverified` is a separate value from
`Failed`, because a write that may have partly happened needs a different response from one
that did not happen — collapsing them would hide the case the verification exists to
surface. And `Attribute_Synced_At__c` means *last known good* and does not move on a failed
run, so a stale record cannot look fresh because we tried and could not.


---

## D-062: Storage is priced as an adder outside the redline, and per-watt prices above $10/W are a hard error

**Date:** 2026-08-24 · **Decided by:** Tim
**Amends:** D19 (the redline commission model) as recorded in
`docs/integrations/acumatica-budget-rework-v2.md` — see **D27** and **D28** in that doc's
decision table, and §4h / §4j for the implementation. Recorded here because it changes what
a rep is paid.

### Storage is an adder (D27)

Batteries and Tesla expansion packs are sold **outside** the `Redline × watts` model.
Nothing in `Redline × watts` accounts for them, so unless their price is deducted from the
commission base the rep is paid commission on the full battery revenue as though it were
margin. It was not being deducted anywhere: **every battery deal's commission was overpaid
by the full battery + expansion price.**

Two terms are added to the `Total_Adder_Price__c` formula on both objects:

| Object | Battery | Expansion pack |
|---|---|---|
| `Sundial_Customer__c` | `Battery_Unit_Price__c × Battery_Qty__c` | `Tesla_Expansion_Pack_Unit_Price__c × Tesla_Expansion_Pack_Qty__c` |
| `Sundial_Solar__c` | `Battery_Unit_Price__c × Battery_Qty__c` | `Tesla_Expansion_Pack_Unit_Price__c × **Gateway_Qty__c**` |

**The mismatched Solar pair is the decision, not an accident.** `Gateway_*` IS the Tesla
expansion pack on Solar — the group was reused for it, its label reads "Tesla Expansion Pack
Qty", `budgetCalc` reads `Gateway_Qty__c`, and the Create Project map writes it. Solar's
`Tesla_Expansion_Pack_Quantity__c` (note `_Quantity__c`, not `_Qty__c`) is an orphan that
nothing maintains. Renaming the pair into agreement would repoint the formula at a
permanently blank field and price every expansion pack at **zero**, so the mismatch is
documented and asserted rather than tidied.

**Three places have to agree** — the Salesforce formula, `budgetCalc.js`, and the fixture —
because the documented joint of the budget fixture is that the workbook and the formula land
on the same adder total. The Lambda change is **price-side only**; the cost side was already
complete and adding cost there would double-count.

**Existing records needed a backfill, and that is not a detail.** A Salesforce field default
only applies to records created after the field existed, so every pre-existing
battery/expansion record had a null price — and a null price contributes 0. The formula
change alone fixes nothing for history. 29 records were backfilled (null-only, never
overwriting a human-entered price), **before** the formula deploy, so the commission shift
lands atomically rather than record by record.

### Per-watt prices above $10/W are an ERROR (D28)

The four per-watt adder prices multiply by **watts**. A flat dollar total typed into one is
not a rounding error, it is a factor-of-thousands error — and it is the root cause of the
$2.5M incident on `a1P7y00000AlufJEAR`, where a flat amount sat in
`Adder_Roof_Tile_Price__c`. **The formula was right; the data was wrong.**

`budgetCalc` now throws `BudgetInputError` / `PPW_PRICE_IMPLAUSIBLE` naming the field and
the value, before any adder maths runs, gated on the price alone rather than on quantity.

**Deliberately an error rather than a warning**, which is where this differs from the Aurora
escalation-fraction case it is otherwise modelled on. There the ambiguity is genuine and the
value is merely suspicious, so a warning is honest. Here a recalc that carried on would post
a commission nobody can defend — refusing is the correct answer, and the fix is always on the
record rather than in the code.

The guard covers all four fields even though they span two lists in the calc
(`Bird_Blocking` is a SUBCON adder with `priceKind: 'ppw'`). Deriving the list from
`PPW_ADDERS` alone would have left `Bird_Blocking` unguarded — the one shape of this bug the
guard must not miss.


---

## D-063: Salesforce Percent fields have THREE domains — metadata defaults are decimal, the API is display, formulas are decimal

**Date:** 2026-08-24 · **Decided by:** Tim (root-caused), measured empirically
**Recorded here because this WILL recur on the next Percent field anyone creates.**

### The finding

Salesforce does not use one representation for a Percent field. It uses three, and they do
not agree. These rows were **measured on a live record** by
`scripts/probe-percent-field-domain.mjs` — written through `sfUpdateRecord`, read back raw,
and cross-checked against a dependent formula field — not taken from documentation:

| Layer | Domain | A true **25%** is |
|---|---|---|
| metadata `<defaultValue>` | **decimal** | `0.25` |
| REST API / SOQL, read *and* write | **display** | `25` |
| formula field referencing it | **decimal** | `0.25` |

### What went wrong

`<defaultValue>25</defaultValue>` is a formula expression evaluated in the decimal domain,
so it never meant 25%. It meant **2500%**, and every record created since carried a stored
API value of `2500`. **Setup renders the default expression back as `"25"`**, so the bug is
invisible in the UI — which is the part that makes it worth an ADR rather than a code
comment.

The formula domain is the same trap wearing different clothes: `Markup/100` inside a
formula divides a value that has *already* been divided. `Total_Adder_Price__c` had exactly
that.

### Why it survived: two errors cancelled

| | data `2500` | data `25` (correct) |
|---|---|---|
| **formula `/100`** (old) | `1.25` ✔ *by accident* | `1.0025` ✗ |
| **formula no `/100`** (new) | `26` ✗ | `1.25` ✔ |

The only correct cell is the bottom-right, and reaching it requires changing both. Fixing
either alone is worse than fixing neither — which is why the data fix and the formula
package are a pair, and why the data fix runs **first** (its window understates a deduction;
the other direction is a 26x multiplier).

### The rules that follow

1. **A Percent field's `<defaultValue>` is written as a decimal.** 25% is `0.25`.
2. **REST/SOQL is the display domain.** Code reading Salesforce through the API divides by
   100 itself — `budgetCalc.js` does, and that is correct.
3. **A Salesforce formula must NOT divide by 100.** It already received the decimal.
4. **Points 2 and 3 look inconsistent and are not.** Do not "align" them. Both land on the
   same multiplier because they start from different domains.
5. **Assert the domain in tests, in the units of the layer being tested.** `verify.mjs`
   evaluates formula text so it uses `0.25`; `lambdas/sundial-budget/test.js` feeds the calc
   through the REST domain so it uses `25`. The literals differ on purpose.
6. **Measure, do not reason.** Tim's report of "`25` saved, `.25` read back" did not fit the
   2500 theory and would have been easy to dismiss. It was real — it was the formula domain
   — and probing settled in one run what argument would not have.

### Blast radius, for the record

Nil, and worth stating so the severity is not overstated later. Only **7 records** carried
`2500`, all `Sundial_Customer__c`, and **all had zero NS material cost** — the markup
multiplied nothing. Org-wide only 5 records have any NS material at all. This was a loaded
gun, not a wound: the first person to enter a material cost on one of those records would
have posted a 26x markup through budgetCalc.

Guarded going forward by `NS_MARKUP_IMPLAUSIBLE` (>100%), the same shape as
`PPW_PRICE_IMPLAUSIBLE` in D-062.

### Two incidental fixes this uncovered

- **The MODIFY generator was not idempotent.** `v2-field-alignments` re-reads live labels
  and applies a delta, but its `225 Upgrade` relabel used a blind `.replace()`. Regenerating
  against an org where it had already deployed produced `225 Upgrade-Overhead-Overhead`, and
  it would have shipped in this deploy. **Any transformation in a read-live-and-re-emit
  generator has to be safe to run twice.**
- **Zipping is now `scripts/zip-package.mjs`.** The standing rule was "Explorer only, never
  `Compress-Archive`" (PS 5.1 writes backslash entry paths the ZIP spec forbids). A rule
  people must remember is worse than a script that cannot get it wrong — and the script also
  prints each entry's mtime, because we shipped a **stale zip** once, and excludes
  `generate.mjs` / `README.md`, which Explorer had been uploading to Harmon's org.


---

## D-063a (amendment to D-063): the percent-domain class, audited to extinction

**Date:** 2026-08-24 · **Decided by:** Tim
**Amends:** [D-063](#d-063-salesforce-percent-fields-have-three-domains--metadata-defaults-are-decimal-the-api-is-display-formulas-are-decimal). Same defect, six more instances, plus the audit that makes the class closed rather than open.

### Two more fields found the same way the first two were — by eye

`Labor_Burden_Rate__c` and `Commission_Burden_Rate__c` on `Sundial_Solar__c` were created
with `<defaultValue>75</defaultValue>`, so they stored **7500**. **4,473 of 4,474 Solar
records** carried it.

**This instance had no cancelling error.** The NS markup bug survived undetected because a
matching `/100` in the Salesforce formula happened to undo it. Nothing undid this one:
these fields are read only through SOQL, `budgetCalc` divides by 100 once and correctly,
and 7500 becomes a **75.0 multiplier** — every burden figure 100× too large.

It never bit for a reason worth writing down: **exactly one `Sundial_Solar__c` record has
ever completed a budget calc** (`SOL-10014`, a test clone), and that record holds the
correct 75. Not a control — luck.

Also found, and deliberately **not** touched: `Commission_Burden_Rate__c = 0.75` on two
Solar records and `0.75` / `1.75` on two Customer records. Those are the **mirror-image
error** — someone writing the *decimal* form into the *display* domain, yielding a 0.75%
burden. Human-set, listed for review.

### The class audit — `scripts/audit-percent-field-defaults.mjs`

Chasing this field by field is how it took three rounds to find. The audit sweeps **every
Percent field on every Sundial object**, checks the default literal against the decimal
rule *and* the stored data, and exits non-zero on any suspect. Run it before any deploy
that adds a Percent field.

| Object | Field | Default | Stores | Verdict |
|---|---|---|---|---|
| Customer | `NS_Adder_1..5_Markup_Percent__c` | `0.25` | 25% | ✅ fixed (D-063) |
| Solar | `NS_Adder_1..5_Markup_Percent__c` | `0.25` | 25% | ✅ fixed (D-063) |
| Solar | `Labor_Burden_Rate__c` | `75` → **`0.75`** | 7500% → 75% | ✅ fixed here |
| Solar | `Commission_Burden_Rate__c` | `75` → **`0.75`** | 7500% → 75% | ✅ fixed here |
| Roofing | `Burden_Rate__c` | `20` → **`0.20`** | 2000% → 20% | ✅ **found by the audit**, fixed by Tim in Setup |
| Roofing | `Commission_Markup_Percent__c` | `20` → **`0.20`** | 2000% → 20% | ✅ found by the audit, fixed by Tim |
| Roofing | `Commission_Rate_Percent__c` | `2.5` → **`0.025`** | 250% → 2.5% | ✅ found by the audit, fixed by Tim |
| Roofing | `Labor_Markup_Percent__c` | `35` → **`0.35`** | 3500% → 35% | ✅ found by the audit, fixed by Tim |
| Roofing | `Material_Markup_Percent__c` | `30` → **`0.30`** | 3000% → 30% | ✅ found by the audit, fixed by Tim |
| Roofing | `Other_Markup_Percent__c` | `30` → **`0.30`** | 3000% → 30% | ✅ found by the audit, fixed by Tim |
| Roofing | `City_Tax_Rate__c` | `0` | 0% | ✅ correct either way |

**Six of the ten instances were found by the audit, not by anyone noticing.** That is the
argument for the audit existing. The Roofing six carried one bad record each; Tim corrected
both the defaults and the six records directly in Setup.

**Roofing has no calc engine yet.** Nothing reads those fields today, which is why one bad
record each sat there unnoticed. **When the Roofing budget work starts, the burden and
markup guards come with it** — the equivalents of `BURDEN_RATE_IMPLAUSIBLE` and
`NS_MARKUP_IMPLAUSIBLE`, in the same shape, from day one rather than after an incident.

**One documented false positive.** `Customer.Proposed_Offset__c` has 1,563 records above
100%, and that is *correct* — a solar system routinely produces more than a customer's
usage. Fractional values (104.76, 113.03, 151.92) confirm real measurements; a 100×-inflated
1% would read as a round 100. It is exempted by name in `STORED_EXEMPT`, with the reasoning
inline, because an unexplained exemption is how a real defect eventually hides.

### Guard

`BURDEN_RATE_IMPLAUSIBLE` throws above **100%** on both burden fields, before either is
read into a multiplier — they feed almost every cost line, so an implausible one does not
produce a localised wrong number, it moves the whole budget.

### The automation lesson — we were safe by sequencing, not by design

`salesforce/flows/Sundial_Budget_Recalc_Trigger.flow-meta.xml` lists both burden fields as
`ISCHANGED` inputs. On paper, 4,473 writes meant 4,473 platform events. **That flow was
never deployed** (TASKS.md still lists activating it and wiring the relay as open), and the
SF→AWS relay was never wired, so nothing could fan out.

Two things follow:

1. **The repo is not the org.** The integration user cannot read `FlowDefinitionView` or
   `ApexTrigger` (both `INVALID_TYPE` — no View Setup), so a metadata check was not
   available. `scripts/fix-burden-rate-percent-domain.mjs` therefore writes **one record
   first**, re-reads it, and aborts if any field it did not write has changed. It passed,
   and `Budget_Calc_Status__c = 'Pending'` stayed at 0 across the whole run — empirical
   proof rather than an assumption. Every future bulk fix should carry the same canary.
2. ⚠️ **When the recalc Flow IS activated, bulk data fixes must deactivate it first.**
   Today's safety is an accident of sequencing. Written into CLAUDE.md as a standing rule
   so it does not have to be rediscovered.

### Addendum, 2026-08-25 — the zip builder validated everything except the thing that mattered

The `v2-field-alignments.zip` produced for this fix failed Workbench Check with five
"Not in package.xml" errors. The MODIFY generator only writes an `.object` for objects with
pending changes, so once the NS markup fix deployed it stopped writing Customer — and left
the **previous run's file on disk** while rewriting `package.xml` without it.

The builder had been reporting both files' mtimes, six minutes apart, on every run. Nobody
noticed, because **a report a human has to read carefully is not a check**. It verified
CRCs and printed timestamps — neither of which can express "the manifest and the contents
disagree about what is being deployed".

`zip-package.mjs` now compares `package.xml` members against the field list in every
`.object`, both directions, and **refuses to write** on a mismatch. The generator deletes
object files for objects that drop out. Two ends of the same defect: the tool cannot emit
it, and the source cannot create it.

The general rule, worth carrying to any future build step: **if a build tool prints
something a person is expected to notice, that thing should be an assertion instead.**

---

## D-064: Sales-rep and dealer access model (row + field security in the Lambda layer and RLS)

**Date:** 2026-08-26 · **Status:** **Accepted** — Phase 0 and **Phase 1 shipped 2026-08-27**; **amended 2026-08-27 (A1-A6, below)**; Phase 1b next
**Supersedes:** enforcement scope of D-043; the TEMP restrict (TASKS "Sales Rep visibility", shipped 2026-08-03); harmon-crm D-048
**Refines:** D-015 (dealer modeled as an object, not a `Parent_User__c` tree), D-035 (rowFilter composes like tenant scope), D-056 (scope materialized into server-owned `profiles` columns; no client update grant)
**Full design:** [`docs/access-model.md`](docs/access-model.md) — this entry is the ADR; the document is the spec.

**Context.** One Salesforce integration user serves every portal session, so Salesforce profiles, roles and sharing rules are inert per user. The only server-side access control is tenant scope plus a TEMP guard that name-matches one hardcoded rep on two objects, bypasses the cache, keys on a field D-043 reserved for something else, and defaults **open**. Manage Users stamps that key on every new user. Field visibility is a client-side rail-id list that has leaked twice. Harmon is onboarding outside dealers, each with reps and a manager.

**Decision.**

1. Role comes from `Access_Level__c` alone and resolves to a scope: `tenant` / `dealer` / `own` / `none`; unknown is `none`.
2. Dealers are `Sundial_Dealer__c` rows; users and deals carry `Dealer__c`; reps are `Sales_Rep__c`. The server stamps and maintains both on deals; sales roles can never write them.
3. `lib/access.js` is the single authority; every read/write/action Lambda calls it. Row filters are id equalities on cached, indexed columns and are applied before any caller filter.
4. Field visibility is a per-role column in the field-design workbooks, generated into a server manifest and the client layout by one script in sundial-core; the server selects only visible fields and returns the editable set; the client renders what it is given.
5. Roofing, Service, Commercial, PO and all action endpoints are denied to sales roles. Customer files are read/upload only on visible records; Solar files are denied.
6. Browser-direct tables get RLS built on `security definer` helpers over server-owned scope columns on `profiles` and the rep/dealer columns on the cache tables; cache tables are RLS-denied to clients.
7. Cutover runs shadow → enforce-with-overlap → remove, gated by a scripted per-user diff that must show no widening for the live rep.

**Consequences.** Two new SF fields per deal object, one new object, five cache columns, a backfill, a manifest loader that fails cold start on a bad manifest, cross-repo generation with a version check, and `Hierarchy_Level__c` / `Roles__c` / `Parent_User__c` retired from code. Deals with a blank sales company remain invisible to dealers until attributed — by design. The client keeps no authorization tables. Adding a role is a sheet column plus one row in the scope table.

**Alternatives rejected.** `Parent_User__c` tree walk (D-015) · name-string filtering (the current jank) · Salesforce sharing (inert under one integration user) · client-side field hiding (the current jank) · a `record_access` join table maintained by sync (more state to keep consistent than two columns; revisit if per-record sharing overrides are ever needed).

### Phase 0 findings that amend the design before it is built (2026-08-27)

Phase 0 was discovery and hardening only — no behaviour changed for any user. Four things it measured contradict assumptions the design was written on, and are recorded here because they change Phase 1's work, not just its documentation:

1. **`Sales_Representative__c` is a PICKLIST**, not the REFERENCE the solar sheet claims nor the plain string `sf-query/test.js` assumes. Not a lookup, so it can never be filtered by id — name-resolution is the only backfill route. Same for `Sunbase_Sales_Rep__c`. (§2.4a)
2. **The two dealer picklists do not match.** Customer `Dealer_Name__c` has 110 active values, Solar `Sales_Company_Harmon_Solar_or_Third__c` has 56, and only 36 match exactly — with near-misses (`ReFract Solar`/`Refract Solar`, `Sky's the Limit Solar`/`Skys the Limit Solar`) that an exact join drops silently. **`Sales_Company_Value__c` therefore cannot be one unique string per dealer**; `Sundial_Dealer__c` needs a value per object or an alias child, and the backfill needs the normalize-and-match step the vendor map already uses (D-060).
3. **`Harmon Solar` is not a value on Customer `Dealer_Name__c` at all**, and that field is populated on 13 of 31,637 customers. Deriving a customer's dealer from it would leave essentially every customer with a null `Dealer__c` and therefore invisible to dealer scope. The workable derivation is `Sales_Rep__r.Dealer__c`, with the deal's own `Dealer__c` as the exception path.
4. **The §7.2 cutover gate already passes for the live restricted user, before any backfill.** For Dennis Alessandro the legacy name match and the `Sales_Rep__c` id match return **identical id sets** — 3,534 on Customer, 777 on Solar, `onlyInOld` and `onlyInNew` both zero. The Phase 1 deal-ownership backfill has no work to do for him, and Phase 3's enforce step cannot change what he sees.

Two further facts about the *current* system, measured by `scripts/verify-access-matrix.mjs` against ZZ TEST users:

- The TEMP guard filters on a hardcoded rep **name**, so **any** user carrying `Hierarchy_Level__c = "Sales Rep"` is served Dennis's book of business — not their own records, which 404.
- A `Technician` sees **everything** (all 31,638 customers, all solar, roofing, PO, and Solar files), because their hierarchy value does not match the guard and the guard's default is "no match → unrestricted". §1.2's note that this default is inverted, made concrete.

### Amended 2026-08-27 — six decisions taken before Phase 1 was built

The findings above are measurements. These are the **decisions** taken in response, before a line of Phase 1 existed. They amend the numbered Decision list, and `docs/access-model.md` applies each one in place in the section it touches — the amendments are not a separate layer of caveats sitting on top of a spec that still says something else.

**A1 — a deal's dealer is derived from its rep, and from nothing else.** `Dealer__c := Sales_Rep__r.Dealer__c`, stamped by the server on create and **re-stamped on any `Sales_Rep__c` change**. The sales-company picklists (Customer `Dealer_Name__c` / `Sales_Company__c`, Solar `Sales_Company_Harmon_Solar_or_Third__c`) stay the **commission discriminator only** (D19) and are not an ownership source on any path. This resolves the contradiction the design shipped with — §2.2 preferred rep-derivation while §2.4 specified the picklist — in favour of the rep, on evidence: `Dealer_Name__c` is populated on **13 of 31,637** customers and does not contain "Harmon Solar", so a picklist-derived `Dealer__c` would be null almost everywhere, and null is invisible to every dealer-scope user. `Sales_Rep__c` is a real `Sundial_User__c` lookup on both objects, populated on 14,124 customers and 3,262 solar projects. The re-stamp half is the one that is easy to omit and expensive to omit: stamping only on create leaves a reassigned deal shared with the *losing* dealer, and nothing ever notices, because the record looks correct to everyone except the people who should no longer see it.

**A2 — `Sundial_Dealer__c.Sales_Company_Value__c` is dropped.** Finding 2 above said the column "cannot be one unique string per dealer" and proposed a value-per-object or an alias child. Both keep the picklist as the source; A1 removes it as the source, so neither is needed. What remains is one backfill's worth of name matching, and it lives in a reviewed CSV — `docs/integrations/dealer-aliases.csv` (`DealerName,Alias,Object,Note`) — used **only** by the Solar-side backfill, for deals that carry a dealer picklist value but **no** `Sales_Rep__c`. Exact matches auto-map; near-misses (case, punctuation, whitespace) are listed for approval and **never** auto-applied; unmatched stay null. Same rule as `dealer-vendor-map.csv` under D-060, for the same reason: which two spellings are one organization is a judgement, and judgements belong in a file someone diffed rather than in normalization code that will later be "improved".

**A3 — Dennis needs no rep backfill, and the backfill checks anyway.** Finding 4 measured `Sales_Rep__c` as already equal to the legacy name match — 3,534 Customer, 777 Solar, zero difference. `scripts/backfill-deal-ownership.mjs` still runs that set comparison on every run and **aborts** if it is no longer true. The Phase 0 number is a point-in-time snapshot of a live org; one record created or reassigned since breaks the equality, and the failure would be silent — a completed backfill, an ordinary-looking report, and the one live restricted user quietly missing records. An abort makes that arrive as a question instead of as a support ticket.

**A4 — the cache-table `REVOKE` moves from Phase 6 to the first SQL of Phase 1.** `anon` and `authenticated` hold `arwdDxtm` on all six `sundial_*_cache` tables and always have; the only thing between a browser session and 31,640 customer rows is an RLS policy that denies **by accident** (it filters on `public.portal_users`, which holds zero rows). **`public.portal_users` and `current_user_tenant_id()` are load-bearing accidents: populating that table or repointing that helper at `profiles` would expose the entire cache to any authenticated session, and neither may be "fixed" before the revoke is applied.** Both edits read as obvious housekeeping, which is exactly why this sentence exists. The revoke costs nothing — nothing reads a cache table from a browser, verified file-by-file (§5.1c). RLS stays enabled and **no policy is touched**, so Phase 6's diff shows the policy drop alone.

**A5 — the comments/mentions RLS (§5.3) becomes Phase 1b**, immediately after Phase 1. Phase 0 measured a Sales Rep reading **all 485 comments in the tenant**, none of them their own, on records they cannot open. That is a live cross-user leak, not a hardening item. It needs `record_visible()`, which needs Phase 1's cache columns, so Phase 1b is the earliest it can run — and there is no argument for carrying it through four phases of unrelated work.

**A6 — the mis-stamped users are repaired through the endpoint, not by direct field writes.** `scripts/repair-mis-stamped-users.mjs` re-PATCHes each affected user's **current** `accessLevel` through the live `/admin/users` endpoint as `tim+zz-admin`, so the server's own derivation runs and produces the value. Writing `Hierarchy_Level__c` directly would fix the data while leaving the derivation untested against the live restricted picklist — the failure mode Phase 0's e2e assertion was built to catch. Report-only by default, `--apply` to run, canary-first, and it **skips Dennis and any user whose `Access_Level__c` is `Sales Rep`**. The scope is small and worth stating so nobody looks for a bigger list: exactly **one** live user qualifies (`Temp Passtwo`, a test account, `Manager` stored as `Sales Rep`). The 13 users the Phase 0 audit calls "derivation differs" are **not** in scope — they store `Manager`/`Client`, which the old default never wrote, and PATCHing them would rewrite `Manager → Client` for no behavioural gain.

**Consequences of the amendments.** One fewer field on `Sundial_Dealer__c`. One new reviewed CSV. The `Sales_Rep__c` name-resolution backfill is **not built** — records with no rep and no alias match stay visibly unowned in the report, which is a better input to a human decision than a guessed rep. Phase 6 shrinks to a policy drop. Phase 1 grows by one SQL file, applied first.

### Phase 1 outcome (2026-08-27) — and one thing the amendments missed

Phase 1 shipped: `Sundial_Dealer__c` with 57 rows (5 active), `Dealer__c` on 4,312 customers and 1,203 solar projects, the cache filter columns populated and reconciled against SOQL rep-by-rep, `lib/access.js` behind 112 unit tests, and the `access` block live on `/auth/me`. All six §8 gates pass; the evidence table is in `docs/access-model.md` §8. Nothing any live user sees changed, measured twice — the shadow report shows 20 of 34 active users with `no change`, and `verify-access-matrix.mjs` shows the TEMP guard behaving identically after the deploy.

**A4 was right about the pattern and wrong about its extent.** It pulled the cache-table REVOKE forward because `anon`/`authenticated` held full privileges there, protected only by a policy that denies by accident. Applying it exposed the same shape one table over: `public.profiles` also held `arwdDxtm` for both roles, with a single SELECT policy — and Phase 1 is what put `access_scope` in that table. So the wide grant that had been guarding a display name became the wide grant guarding an authorization decision, and the only thing between them was the absence of an UPDATE policy that a reasonable person might add without a second thought.

`sql/sundial_access_p1_profiles_revoke.sql` closes it, on `profiles` alone: `comments`, `comment_mentions` and `user_preferences` carry the identical grant and are deliberately left, because unlike `profiles` their write grants are used by the browser and constrained by real policies.

The generalisation worth carrying into Phase 1b and Phase 6: **in this project a wide grant is the default and a narrow one is the exception, so "RLS denies it" is never a complete answer to "who can write this".** Ask what the grant is, then ask what the policy is. Every table this design newly depends on needs both questions answered before it is depended on, not after.

### Phase 1b outcome (2026-08-27) — the lesson repeated one layer down, and a false green

Phase 1b shipped `sql/sundial_access_p1b_comment_rls.sql` (Parts A/B/C) and the §3.7 re-check in `sundial-comment-notify`. It is **the first change in this design that alters what a live user sees**: Dennis goes from all 511 tenant comments to the 79 on his own records, keeping all 26 he authored; 23 tenant-scope users are unchanged; 14 of 14 mention rows stay readable by their recipient. Gates: 44/44 as the ZZ users, 11/11 on the notify chain, 644 unit tests. Evidence table in `docs/access-model.md` §8.

**Three measurements amended the design as written (A7 in §5.2).** `profiles.access_scope`, which §5.2 named as the only scope source, was **NULL on 21 of 35 rows** — it is written only on a `/auth/me` since the Phase 1 deploy, so "read profiles, deny NULL" would have blacked out 17 Harmon staff including 11 of 14 Executives. Scope is now the **narrower** of that column and a `sundial_user_cache` derivation, nulls ignored; `profiles` keeps authority because it alone knows `Dealer__c.Active__c`, and the cache covers everyone regardless of login. `sundial_user_cache` gained `supabase_user_id` so a mentioned user with no `profiles` row still resolves — needed by exactly one live user, an Executive provisioned but never signed in, who would otherwise have been permanently unmentionable with no symptom but a mention insert that quietly failed. And the `tenant` branch stopped consulting the cache, because 18 commented records (28 comments) are no longer in it and the pseudocode would have hidden them from admins too.

**The Phase 1 lesson repeated itself immediately, one layer down.** Part B did `revoke all on function ... from public` and V2 still reported `anon_exec = true` on all four helpers. Supabase ships `alter default privileges in schema public grant all on functions to anon, authenticated, service_role`, so each function had a **direct** grant per role and the PUBLIC revoke removed an entry that was not doing the work. The tell was `private.resolve_access` coming back correctly locked — those defaults are scoped `in schema public`. Only `record_visible_for` was materially exposed (it takes its subject as an argument, so it never consults `auth.uid()`, making it an unauthenticated boolean oracle), and Part C closes it. **The generalisation above needs one more clause: a revoke from PUBLIC is not a revoke from a role that holds the privilege directly, and on this project the platform re-grants directly by default.**

**The other finding is about verification, not access.** V10–V12 impersonated a test session by resolving its uuid with a subquery placed **after** `set local role authenticated` — where `own_profile_select` hides the row, so `sub` was NULL and the block measured a session that was nobody. It returned `uid null / 0 / 0`, **which is precisely what a correctly-scoped rep with no seeded comments returns.** A verification query that cannot fail is worse than no verification query, because it is recorded as evidence. Caught by Tim running it rather than by anyone reading it. The fix is an ordering swap; the standing rule added to the file is to **assert the identity column is non-null before believing any count beside it** — which generalises to every impersonation-based check this project adds later.

---

## Numbering note (2026-08-27): D-045…D-050 collide across the two repos, and D-049 collides inside this one

**Across repos.** `D-045` through `D-050` name **six entirely different decisions** in sundial-core and in harmon-crm. They were assigned independently after the 2026-07-21 split, before the provenance note's "coordinate before reusing a number" rule had teeth:

| # | sundial-core (backend) | harmon-crm (product/frontend) |
|---|---|---|
| D-045 | Salesforce describe cache gets a TTL | Frontend user-admin pattern, must-change-password gate |
| D-046 | Auth email via Supabase Custom SMTP (SES) | Harmon feedback batch — persistent notes/comments |
| D-047 | Aurora Design Request runs on the Customer module | Create Project — config-driven field map |
| D-048 | Aurora inbound is doorbell + queue + worker | TEMP client-side role tab hiding |
| D-049 | Dealer-originated Aurora deals auto-create the Customer | Customer config generated from the field-design sheet |
| D-050 | List page size capped at 5000 on the cache path | "Send to Aurora" submits behind a confirm |

**A bare "D-047" is therefore ambiguous and must always be qualified with its repo.** Note that access-model.md §11 (D-064) cites *harmon-crm's* D-048 as superseded, not this repo's.

**Inside this repo.** `D-049` is additionally used **twice** here: "Budget push triggered by a direct portal API call (relay/SQS dropped from this path)" and "Dealer-originated Aurora deals auto-create the Customer on `signed`". Deliberately **not renumbered** — inbound references in PROGRESS, TASKS and the integration docs would silently point at the wrong decision, which is worse than a duplicate that is documented. Cite this one by title, not by number.

Neither collision is being repaired retroactively. New backend decisions continue from the highest number in **this** file (D-064 as of today), and the coordination rule in the provenance note above stands.

---

---

## D-064 status change — ACCEPTED, 2026-08-28

D-064 (sales-rep and dealer access model) moves from **Proposed/Building** to
**ACCEPTED and LIVE**. Phases 0 through 5 are deployed and verified; Phases 6 and 7
remain and are non-blocking cleanup.

**What is enforced, and where.** `lib/access.js` is the single authority — the module
gate, the row filter, the §3.5 users union — with `lib/field-manifest/` for field
visibility and `lib/access-enforce.js` as the shared action/record gate. Nine Lambdas
consult them: `sf-query`, `sf-update`, the four file Lambdas, `budget`,
`acumatica-push`, `aurora-push`. No Lambda re-implements a rule.

**The TEMP guard is gone.** `repRestrictFor`, the `TEMP_*` constants, all five guarded
sites in `sf-query`, and `list-files`'s hierarchy 403 are deleted. Recorded for the
history: it keyed on a hardcoded NAME so any user carrying `Hierarchy_Level__c = "Sales
Rep"` was served Dennis's book and 404'd on their own records; its default was OPEN so an
unrecognised hierarchy saw all 31,653 customers; and it bypassed the cache, forcing live
SOQL whose OFFSET cap of 2000 left ~1,500 of Dennis's 3,536 customers unreachable.

**Amendment A9 (2026-08-28) — the switch may tighten, never loosen.**
`ACCESS_MODEL_MODE` exists so enforcement code can ship inert and be turned on
separately. That is correct when a new gate REPLACES NOTHING. It is wrong when a change
REMOVES an existing control: Phase 5 replaced `list-files`'s TEMP 403 with a switchable
gate, and "mode off" stopped meaning "yesterday's behaviour" and started meaning
something looser. For four minutes between deploy and flag, that endpoint had no rep
restriction (CloudWatch: zero invocations, nothing exposed). The sharper hazard is that
`ACCESS_MODEL_MODE=off` is the documented incident rollback, which would have re-opened
Solar files at exactly the moment somebody was already handling a problem.

**Rule:** a gate that replaces an existing control is NOT switchable. Phase 5's gates
read `alwaysEnforcedAccess()` and ignore the mode; rolling them back is a previous-zip
redeploy — the slower, more deliberate action that removing a security control should
require.

**Amendment A10 (2026-08-28) — `none` scope gets 403 on record-addressed file routes,
not 404.** The 404 rule exists so a status code cannot distinguish an existing record
from a missing one. A `none`-scope caller is refused by the ACTION gate before any record
is considered, and gets 403 for every id, real or invented — so there is no oracle, and
403 is the honest answer. A SALES role still 404s on those routes, because their refusal
DOES depend on which record was asked for.

**Evidence.** Dennis zero-diff (3,536 / 781, both directions) before any enforcement;
302 shadow lines with 8 classified and 0 unexplained widenings; after the cutover, the
full access matrix green across 140 surfaces with zero pending rows, 24/24 live field
assertions, 24/24 live write probes, and a shadow summary under enforce showing 0
disagreements. Unit tests 652 → 743.


---

## D-064 amendment A11 — sales-role comments are Customer-only, 2026-08-28

**Amends the answer-9 comment scope.** Answer 9 gave a sales role comments on any record
they could see, which included Solar. It no longer does.

**Decision.** For `own` and `dealer` scope, comments are **CUSTOMER-ONLY**. A rep or
dealer manager may not read, write, or be @-mentioned into comments on a Solar record —
**including their own solar projects**. Tenant scope is unchanged: Harmon staff keep full
comments on both objects.

**Why, given a rep can see the Solar record itself.** Because a comment is not a field,
and the field manifest already answered the underlying question: the Solar sheet gives a
sales role READ on 115 of 473 fields and EDIT on **none**. A Solar project is, to a rep,
a record they may look at and not touch.

A comment thread on it is neither. It is staff prose about engineering, permitting,
budget and scheduling — the parts of the record the manifest hides — written on the
assumption that only staff read it. Leaving comments open on Solar lets the prose route
around the field rules: the numbers are hidden, the sentence quoting the numbers is not.

**The mention half is the sharper one.** `comment_mentions` insert is gated on
`record_visible_for(mentioned_user, …)`, so a staff member now simply *cannot* mention a
rep onto a solar comment — refused at the database. That is what stops
`sundial-comment-notify` emailing a rep the **body** of a comment they could not open:
the mention row cannot exist to trigger it. Receiving the contents by email would be a
worse leak than seeing the tab.

**Implemented in one predicate, three layers.**

| Layer | Change |
|---|---|
| RLS | `sql/sundial_access_p8_comments_customer_only.sql` — `record_visible_for()` returns `false` for `solar` at `own`/`dealer`. `record_visible()` is a wrapper and inherits it; V4 proves that rather than assuming it. Both comments policies and both mentions policies call these, so read, write and mention move together |
| `sundial-comment-notify` | **No code change.** The §3.7 re-check calls the same RPC, so it inherits the rule and skips. Pinned by two tests rather than assumed — a Lambda with its own quietly-diverging copy of an authorization rule is the exact failure D-064 exists to end |
| Client | The Comments panel is gated from the access block on both detail pages |

**One implementation note worth keeping.** The instruction was to gate comments "the same
way as Files". Files is a rail **tab**; the Comments panel is **persistent** — it renders
alongside whichever tab is active. Gating it through the hidden-tab set would have added
an id matching no rail item: a silent no-op, and precisely how the deleted
`temp-role-tab-visibility.ts` failed. It is gated at its render site instead.

**And comments are browser-direct (D-056)**, so unlike every other client rule in this
model the browser is not merely reflecting a refusal it would meet anyway — it talks to
Supabase itself. RLS remains the control; not rendering the panel stops it mounting and
subscribing to a realtime channel for threads RLS will refuse.

---

## D-064 amendment A12 — the server states the renderable field set, 2026-08-30

**Refines §4.3.** `GET /sf/{object}/{id}?full=true` now returns `access.visible` — the
caller's manifest read set, or `null` for tenant scope — alongside `access.editable`.

**What changed, and what did not.** Nothing observable changed. The client had been
deciding "may I render this field?" by asking `'Foo__c' in record`, and against current
data the two predicates agree exactly: for zz-rep-a1 the manifest read set is **232**
names, the record carried **234** keys, and the difference is precisely `Id` and
`Client__c`. That equivalence is why this is worth writing down — a change with no visible
effect gets reverted by the next person who reads it as redundant.

**Why state it rather than infer it.** Key presence is a property of the *payload*; it was
being read as a statement of *intent*. It answers correctly today and is one schema change
away from not:

- `Id` and `Client__c` are **always retained** — the record key and the tenant control
  field. Any section that ever lists one of them renders for a caller entitled to nothing
  else inside it. No section does today — all 14 customer and 18 solar sections were
  checked — which is luck, not design.
- anything that later fills nulls in for absent fields (a cache shim, a mapper, a
  defensive `?? null`) turns "hidden" into "visible" with no code change on either side,
  no test failure, and no error anywhere.

Neither is possible against the list: `Id` is not in it, and a null-filling mapper cannot
add a name to it.

**The safety property.** **0** names in the read set are absent from the record, on every
surface measured. The list is therefore a strict subset of what the payload already
carried, so switching the predicate to it can only ever hide **more**, never less — which
is what makes the change fail-closed rather than a widening risk.

**`visible` and `editable` stay separate because read is not edit.** The Solar sheet gives
a sales role read on **115** fields and edit on **none**, so every one of those is
renderable *and* read-only. One combined list would either hide all 115 or make them
writable. `null` on either means tenant scope; `[]` is a real answer meaning "nothing
here" and is not the same thing — the client tests `Array.isArray`, not truthiness.

**Deploy order does not matter.** `computeRecordAccess()` falls back to key presence when
`access.visible` is absent, so client and Lambda can ship in either order without a blank
detail page in between.

| Layer | Change |
|---|---|
| `sundial-sf-query` | `access.visible` on `?full=true`. Deployed 2026-08-30, matrix 0 surfaces differ, `ACCESS_MODEL_MODE=enforce` preserved |
| Client | `computeRecordAccess()` reads the list, falls back to key presence. `harmon-crm` `feature/access-visible` |
| List / search | **Unchanged and deliberately untouched** — rows are projected to `listColumns` in snake_case (`sf_id`, …) and carry no `access` block, so neither predicate applies to them |

**One testing note worth keeping.** The first sabotage run — client ignores
`access.visible` — **passed**, because the two predicates agree on today's data. That is
the correct result and it showed the DOM test could not tell them apart. Three unit tests
were then written specifically to discriminate them, the load-bearing one being a section
whose only field is a control field: hidden against the list, visible under key presence.
A test that cannot fail is not evidence.

---

## D-064 amendment A13 — the mention picker asks the database, 2026-08-31

**Adds `mentionable_users()`.** The @-mention picker greys out a name whose mention RLS
would refuse, and gets that answer from `sql/sundial_access_p9_mentionable_users.sql`
rather than working it out in TypeScript.

**Why not compute it client-side.** The question "would this mention be refused?" is
exactly the `mentions_insert_scoped` WITH CHECK:
`record_visible_for(mentioned_user_id, object, id) AND user_visible(mentioned_user_id)`.
Answering it in the browser would need every user's access level, dealer and Sundial id
shipped down, plus the record's `Sales_Rep__c` — which a Sales Rep cannot read at all, it
is not in their manifest set. It would also be a **second copy of an authorization rule**,
free to drift from the policy it mirrors. A11 already made the opposite choice correctly
by having `sundial-comment-notify` call the same predicate instead of restating it, and
this follows it.

**The caller-visibility gate is load-bearing.** `record_visible_for(u, …)` says whether
*u* can see a record; it says nothing about the caller. The function's first conjunct is
therefore `record_visible(p_object, p_id)` — without it, any authenticated user could pass
an arbitrary record id and learn which staff can see it, an enumeration oracle over records
they have no access to, built from a function whose purpose is to protect them. On an
unseen record it returns **zero rows**, so the picker greys out everyone.

**It is a hint, never a control.** RLS still refuses the insert and remains the only thing
that does. Every failure path — RPC error, function not yet applied, empty list — leaves
the hint null and greys out nobody, because a hint that wrongly *denies* is worse than no
hint. `grant execute` to `authenticated` only; `anon` is deliberately not granted.

**One correction to the record.** The bug this came from (reps could not tag staff) was
diagnosed mid-session as an RLS refusal, on the strength of a 42501 from a probe that used
`.insert().select('id')`. That `.select()` makes it `INSERT … RETURNING`, which
`mentions_select_own` filters, and **Postgres reports it with the same 42501 text as a
WITH CHECK failure**. RLS was correct throughout; the bug was a `.slice(0, 6)` in the
picker. Recorded because the error code is not self-describing and the same false finding
is easy to reach twice — see PROGRESS 2026-08-31 for the two-shape proof.

---

## D-065: Service Operations (Phase 2) design baseline

**Date:** 2026-09-01
**Status:** Accepted (design; nothing built yet)
**Related:** D-003/D-018 (service objects), D-020/D-031 (partially superseded — Asset linkage), D-027 (dual-purpose visit), D-021 (price book), D-048 (doorbell pattern reused for intake), `docs/service-workflows.md` (the full design), `docs/service-discovery-2026-08.md` (requirements source, attributed to Harmon's team).

### Context

Phase 2 design was worked through with Tim against three recorded HCP scoping meetings with Harmon's service department (Ben Wollschlager; Paige King + Beth; Larry Aegerter). Several calls change or sharpen earlier ADRs; they are recorded together because they were made as one design pass. Rationale detail lives in `docs/service-workflows.md`; this entry is the authoritative record that the calls were made.

### Decisions

1. **No Asset object in Phase 2** (supersedes the Asset linkage in D-020/D-031). Tickets link `Sundial_Customer__c` (required) plus optional originating-project lookups; system specs read from the Solar record. There are no Asset records in the org (Sunbase migrated as Solar records), and Customer+Solar linkage delivers the history Harmon needs. Asset can be introduced later without disturbing this model.
2. **Multi-tech work = parallel visit records** (closes the open decision in D-027/schema doc). A visit is one tech × one scheduled appointment with its own clock and GPS; ticket totals sum across visits. Per-tech time is Harmon's #1 pain across three years of service apps, and visit time feeds payroll. Re-clock-in on the same appointment reopens the visit; intervals append to a Lambda-written JSON log (`Clock_Intervals__c`), with first-in/last-out/duration mirrored to dedicated fields.
3. **Roll-ups via record-triggered Flow on the visit** (the D-027 lookup trade-off's repayment). Migration bulk-loads write totals directly; a nightly reconcile recomputes as a drift net. Apex rejected (first Apex in org, test burden); Lambda-only rejected (misses out-of-band edits).
4. **Estimates are ticket states, not a module.** `Status__c` gains `Estimate Sent` / `Estimate Approved` / `Ready to Schedule`; a new `Resolution__c` records terminal disposition (incl. `Resolved Remotely – No Charge` — HCP's won/lost-only wrecks Harmon's KPIs). New object **`Sundial_Service_Line__c`**: price-book-driven lines that carry estimate → work order → invoice without retyping (Tim approved 2026-09-01).
5. **Billing is multi-payer.** New object **`Sundial_Service_Invoice__c`** (Tim approved 2026-09-01): one ticket → 0..n invoices; Bill-To (`Customer` / `Harmon Warranty` / `Manufacturer` / `Leasing Partner` / `Other`) defaults on the ticket and overrides per visit; `Billing_Reference__c` (partner work-order number) is indexed and printed on invoices; partner invoices are PDF-download (portal upload), never emailed. Ticket-level Stripe/invoice fields from the schema draft move to the invoice object.
6. **Payments = SetupIntent + off-session charge, never auth-and-capture.** Card-network holds expire in 5–7 days — shorter than an `Awaiting Parts` ticket. Stripe webhook (doorbell → SQS → worker, shared-secret/signature, fail closed) marks invoices paid. **Acumatica AR push lands after service go-live** (bridge: bulk mark-paid grid; a read-only scheduled Acumatica payment check may come earlier). Harmon uses its own existing Stripe account (Julie); cards vaulted in HCP's embedded Stripe do not transfer — card re-onboarding is a rollout task.
7. **Techs get field estimates, not collections, at launch.** Field invoicing/payment is built behind a per-tenant flag, off at launch (office: "our techs are not bill collectors"; owner wants sales-forward techs eventually — enabling later is config, not construction).
8. **Notes are append-only stamped entries** (user + timestamp, edit-own-only) in two long-text fields (`Work_Notes__c` customer-facing candidates, `Private_Notes__c` internal), Welcome-Call-log entry format precedent. An AI summary of work notes into the invoice's customer-facing paragraph is in scope as a stretch (office edits before send).
9. **Checklist templates are per-tenant config, not Salesforce objects** (Tim approved 2026-09-01). Templates live in tenant config; completed state snapshots onto the visit. Keeps object count flat per the standing preference.
10. **Time corrections are office/manager-only.** The PWA exposes no time editing (HCP lets techs edit their own hours; both service managers want that gone). Geofence is a **tag, not a blocker** — clock events record location and a verified flag (service address or shop within per-tenant radius); out-of-fence clock-ins are flagged, never refused.

### Consequences

- Four Phase 2 blockers, not three: FullCalendar Premium, Harmon Stripe keys, HCP export (Ben's login available; API included on the MAX plan), **and Twilio** (+ A2P 10DLC registration lead time) for schedule/on-my-way/estimate-reminder SMS. All SMS degrades to SES email until Twilio is live.
- D-013's premise is stale: Harmon upgraded SiteCapture and API access now exists. Phase 2 ships only a deep link; real integration is a later increment.
- New per-tenant config surface (geofence radius, shop locations, board hours/granularity, notify defaults, reminder cadence, tax table, Bill-To partner list, checklist templates, field-collection flag, drive-time rule) — inventoried in `docs/service-workflows.md` §12 so none of it lands hardcoded.
- PO-from-ticket is a cheap early win: `Sundial_PO__c.Linked_Service_Ticket__c` + the Phase 1 Acumatica PO push already exist; Phase 2 adds only the portal affordance.
- Open: partner/vendor representation for Bill-To (ties to the standing vendor-model decision, and to the D-064 access model for any rep-visible service surfaces); invoice numbering vs Acumatica AR (Heather/Julie); checklist template content, reminder cadence, geofence radius (Harmon).

### D-065 amendment (2026-09-01): punchlist answers locked in; Service Club e-commerce pulled forward; customer receipts, not invoices

From the fourth scoping meeting (Paige + Beth, 2026-09-01), with Tim and Matt on the call. Details and attribution: `docs/service-discovery-2026-08.md` addendum.

1. **Config values locked:** notify-customer default **OFF** (opt-in per scheduling action); estimate reminders **+3d and +5d then stop**, stale estimates hand off to **Nonstop Automation's drip** (internal CC rejected); invoice number = ticket number, one sequential series, no department prefixes (matches HCP's job=invoice numbering); tax scope AZ-statewide with office self-serve add-a-city; price book migrates as-is after Beth ticks removals on an exported sheet (solar + EV items only).
2. **Warranty is informational, not automated.** Terms are layered and era-dependent (current: 5-yr labor / 10-yr workmanship; ~20–25-yr roof/stanchions; **2-yr on service work**; older installs shorter). The ticket shows known terms from the linked project; the office makes the warranty-vs-billable call. No warranty rules engine.
3. **Customer deliverable = receipt + job report; partner deliverable = invoice document.** Customers pay up front/on completion and rarely want invoices; the pretty document is the estimate. `Sundial_Service_Invoice__c` stays as the billing record and partner document. **Direction for the AR push (priority raised):** generate partner invoices *in* Acumatica and pull the PDF onto the ticket's Files tab — today every HCP invoice is manually duplicated into Acumatica (AR + payments live there), producing 505 phantom open invoices; that double-entry is the thing to kill. Deposits (rare, e.g. removal/reinstall paid ahead) handled explicitly in the AR design.
4. **Plan discounts are line-kind-scoped** (labor / material / both, selectable) — HCP's whole-job-only discounting forced inflated markups. Implemented against `Sundial_Service_Line__c.Kind__c`.
5. **Service Club e-commerce is pulled forward as a parallel workstream** (was Phase 3): plan purchase online via Stripe subscription → team ping → **webhook to SolarFacts' existing Zapier catch-hook** (monitoring signup link to the customer; reverse trigger on cancel/decline); plus buy-a-truck-roll online and a "call me" request. Nearly independent of the HCP cutover, so it can ship early. See `docs/phase2-build-sequence.md` Workstream S. **Member self-service portal** is the new top-of-future-scope item — evaluate Stripe's hosted customer portal before building custom.
6. **SiteCapture integration path = Zapier, not direct API** (Tim). Upgrade confirmed done; Beth supplies the template → job-type mapping.
7. **Intake mailbox identified:** `solarservice@harmonelectric.net` (M365 shared mailbox); Ryan (IT) will forward into Sundial intake when ready. SolarFacts' daily monitoring digest routes there too, eventually feeding monitoring-alert auto-tickets.

---

## D-066: Layer-1 writes customer address and parent account at create

**Date:** 2026-09-08
**Status:** Accepted (built, NOT deployed)
**Related:** D-058 (the Acumatica secret is a pointer, not a tenant), `docs/integrations/acumatica-budget-rework-v2.md` D32.

### Context

`sundial-acumatica-push` created Acumatica customers with a name, class, email, phone and
tax zone, and nothing else. Address and the Billing-tab parent account were typed in by
hand afterwards — visible in the live data as customers the Lambda created on 2026-08-28
that carry a full address and a `ParentRecord` the Lambda never sent.

### Decision

Both are written from Salesforce at create. Address goes to **`MainContact.Address`** —
there is no `MainAddress` field on the `Customer` entity — from `Street__c` / `City__c` /
`State__c` / `Postal_Code__c`, with `Country` always `"US"`. Parent account goes to
**`ParentRecord`** (a top-level `StringValue` holding a CustomerID) via a four-row map off
`Financing_Partner__c`.

Three rules, each the same shape as the existing phone-mask and tax-zone rules:

1. **Omit-empty.** A blank street or postal code is left out, never sent as `""`, so a push
   cannot blank an address someone completed by hand. State and Country always send.
2. **NEW customers only.** This runs on the create branch, so a correction made in
   Acumatica on an existing customer is never reached.
3. **Never guess.** An unrecognised state files under `AZ` **and warns**; an unmapped
   financing partner gets no parent **and warns**.

### Consequences

- ⚠️ **The financing-partner picklist is not ASCII.** `Participate Prepaid Lease – Cash`
  uses an EN DASH (U+2013, 4 live records) while its sibling `… - Financed` uses a hyphen
  (1 record). Matching is trimmed, case-insensitive **and dash-folded**; without the fold,
  four real Participate customers would get no parent and no warning. A test pins all eight
  dash codepoints.
- `Cash` and blank produce no parent and **no** warning — 256 live Cash records, and warning
  on the correct answer is how a warning gets ignored.
- The state list is the USPS set rather than an enumeration of Acumatica's, because the
  `Default/25.200.001` endpoint exposes no `State` entity. That is exactly why the fallback
  warns instead of failing: a state code Acumatica rejects would 422 the whole customer.

---

## D-067: Layer-1 writes JOBTYPE = RS on every project, and verifies it landed

**Date:** 2026-09-08
**Status:** Accepted (built, NOT deployed)
**Related:** D-060 / D-061 (attribute sync + its observability), `docs/integrations/acumatica-budget-rework-v2.md` D24 (the silent-200 hazard) and D31.

### Context

The `JOBTYPE` project attribute was written by hand. `lib/acumatica-attributes.js`
deliberately excludes it from both sync paths on the grounds that "RS vs RSDC is
authoritative at Layer-1 project creation" — but Layer-1 was not writing it either, so
nobody was.

### Decision

Layer-1 sends `JOBTYPE` in the project-create body, on **every** project, and proves it
landed with a re-read through `verifyAttributeWrite`.

**The value is the code `RS`, on both templates.** JOBTYPE is a Combo attribute: it stores
a `ValueID` and displays a description. The allowed ValueIDs are `CE`, `CS`, `EV`, `RE`,
`RS`, `SE`; there is **no `RSDC`**, and all 35 live RSDC-template projects carry `RS`. The
attribute answers *what kind of job*; the template answers *did they elect domestic
content*.

### Consequences

- This change was specified as `JOBTYPE = "Residential Solar"`. That value does not exist —
  it is neither the ValueID (`RS`) nor the label (`Residential - Solar`) — and Acumatica
  would have accepted it with a 200 and discarded it. Built as `RS`; a test asserts the
  constant is not either human phrasing.
- A failed verification **warns, it does not fail the push**: the project exists and is
  correctly scaffolded, and a missing reporting attribute is a one-field fix. The summary
  distinguishes `false` (discarded) from `null` (the re-read itself failed) — "we could not
  tell" is not "verified".
- `NON_COMMISSION_ATTRIBUTES` still excludes JOBTYPE, and now has a better reason to:
  Layer-1 owns it.

---

## D-068: Layer-1 sets the Acumatica project manager, from a multipicklist

**Date:** 2026-09-08
**Status:** Accepted (built, NOT deployed)
**Related:** D-066, D-067, `docs/integrations/acumatica-budget-rework-v2.md` D33.

### Context

`ProjectProperties.ProjectManager` was set by hand after every create. It holds an Acumatica
**EmployeeID**, not a name.

### Decision

Map `Sundial_Solar__c.Project_Manager__c` → EmployeeID: `Lindsay McCormack` → `E00675`,
`Cameron Labonte` → `E01177` (both read back Active from the live tenant). Blank omits;
anything unmapped omits **and warns**; a push never fails over a project manager.

### Consequences

- ⚠️ **`Project_Manager__c` is a multipicklist** (`type: "multipicklist"`, length 4099), so
  its value can be a semicolon-separated list, while an Acumatica project has one manager
  slot. The resolver splits on `;` and requires **exactly one** distinct mapped employee.
  Two different ones omit and warn — silently picking one of two people would put a name on
  a job with no record of the choice.
- Unmapped is the normal case, not the edge: 3,815 of 4,494 Solar records carry a PM, and
  nine of the eleven distinct stored values are retired names with no Acumatica employee
  (`Breana Evans` 683, `Selena Bribiescas` 239, …). The two mapped names are exactly the
  two *active* picklist values. Expect this warning often; it is not a defect.

---

## D-069: The Create Project log line carries the decision AND its input

**Date:** 2026-09-08
**Status:** Accepted (built, NOT deployed)
**Related:** D-060 (the observability gap this is the same species as), `docs/integrations/acumatica-budget-rework-v2.md` §8.

### Context

Harmon reported Acumatica projects scaffolded RSDC whose `Domestic_Content_Eligible__c`
read blank. `sundial-acumatica-push` logged only failures: `templateId` and
`domesticContentEligible` went into the HTTP response and nowhere else. Six invocations
since the RSDC fix produced four CloudWatch lines each — INIT, START, END, REPORT — so the
question had to be answered by joining live Acumatica to live Salesforce eleven days later,
against records that had moved on. (It was answered: no code defect. The one apparent case
was two customer records sharing one `Acumatica_Project_ID__c`; five more RSDC projects were
hand-created and Salesforce has no project id for them at all.)

### Decision

Emit one INFO line per project create carrying the chosen template, the **raw
`Domestic_Content_Eligible__c` string as it was read**, the resolved boolean, JOBTYPE and
its verification result, the project manager, the customer id and stage, the parent account
and the financing partner.

### Consequences

- Logging the raw value rather than only the boolean is the point. If someone edits the
  field after the push, the log line and the record now visibly disagree, which is an
  answer; a boolean alone would just be a second thing to doubt.
- The same line makes D-066/D-067/D-068 answerable from logs too — a missing parent account
  or an omitted project manager is now attributable without re-reading either system.
- Generalises the D-060 lesson: a decision worth making is worth writing down where it can
  be read after the records change.

---

## D-070: Stage E writes JOBTYPE and refreshes the project manager on every budget push

**Date:** 2026-09-08
**Status:** Accepted (built, NOT deployed)
**Related:** D-067 / D-068 (Layer-1 writes both at create), D-060 (Stage E wiring), D-061 (the attribute-only path, deliberately NOT widened), rework doc D24 (partial PUTs merge; the silent-200 hazard) and D34.

### Context

Two things Layer-1 now sets at project creation only ever get set once, and one of them
is usually not knowable yet at that moment.

`sundial-acumatica-budget-push` explicitly declined to send JOBTYPE, on this reasoning:

> RS vs RSDC is authoritative at Layer-1 creation and this worker only infers it from
> which lines the scaffold has — inference is not authority.

The premise is false. JOBTYPE does not hold RS vs RSDC: its allowed ValueIDs are
`CE CS EV RE RS SE`, there is no RSDC job type, and all 35 live RSDC-template projects
carry `RS` (D-067). It is a constant for every job either Lambda touches, so nothing is
inferred and there is no authority to defer to.

The project manager is a sharper case. **Managers are assigned after the project exists.**
Layer-1 sees `Project_Manager__c` once, at create, when it is usually still blank — so
without a refresh the field is set correctly on almost nothing.

### Decision

Stage E sends both, on every budget push, riding the **same `Project` PUT** that already
carries the attributes and proven by the **same verifying re-read**. One round trip, one
proof, nothing that can half-succeed.

⚠️ **THE REFRESH NEVER CLEARS.** A blank field, an unmapped name and two mapped names all
resolve to "say nothing", so `ProjectProperties` is omitted from the body entirely and the
merge leaves whatever is there alone.

An unmapped name is a **note on a pushed budget** — status stays `Pushed`,
`Budget_Push_Error__c` says what was skipped — never a failed push, and never a `Failed`
on the attribute sync, because those are separate facts about the job.

Both definitions moved to `lib/`: `JOBTYPE_ATTRIBUTE_ID` / `JOBTYPE_VALUE` into
`acumatica-attributes.js`, and `normalizePicklist` / `PROJECT_MANAGER_EMPLOYEE_IDS` /
`resolveProjectManager` into a new `acumatica-project-manager.js`, imported by both
Lambdas.

### Consequences

- **Clearing on a blank would have been worse than not running at all.** There is one
  manager slot; most Solar records carry a retired name that maps to no Acumatica
  employee; and the first push after go-live would have stripped the manager off every
  one of them. That is the single rule most worth not getting wrong here.
- **Two copies of a name map become two different name maps, silently.** A job created
  under one Lambda's spelling and refreshed under the other's would just stop having a
  manager, and nothing would report it. Hence one definition each, in `lib/`.
- **D-061 is NOT widened.** The attribute-only path still sends neither. Its whole claim
  to safety on legacy and hand-budgeted projects is that it writes only what it was asked
  to, and adding a field because the field happens to be safe is how that claim erodes.
  Back-filling legacy JOBTYPE is a decision to take deliberately.
- A latent bug surfaced while building this and is fixed: the `unverified` return spread
  `...check` **after** `ok: false`, so `check.ok === true` overwrote it. Harmless while
  that branch only ran on `!check.ok`; it would have reported a failed manager write as a
  clean sync the moment a second thing could fail. `ok` is now set after the spread, with
  a comment saying why the order matters.
- Expect the unmapped-manager note often, and do not treat it as a defect: 3,815 of 4,494
  Solar records carry a PM, and nine of the eleven distinct stored values are retired
  picklist entries with no Acumatica employee.

---

## D-071: Commission burden includes the internal rep again — burden follows payroll

**Date:** 2026-09-08
**Status:** Accepted (built, NOT deployed)
**Supersedes:** the commission-burden basis set by rework-doc D21 (2026-08-22), partially — the external half of that ruling stands.
**Related:** rework doc D19 (redline commission model), D16 (internal deals raise no PO), D35 (the same ruling in the integration doc's own series), D-070 (part 2 of this batch).

### Context

`budgetCalc.js` computed `commBurden = (mgmtComm + setterComm) × rate` and carried a
warning comment telling the next reader **not** to re-add the rep component, because the
REVISED workbook's J12 includes it and D21 had ruled the workbook superseded.

That comment was doing its job — it is why this change was made deliberately rather than
by someone "fixing" the calc to match the sheet. But the ruling behind it was wrong, and
Harmon has reversed the half of it that was.

This line has now been ruled on three times:

| | basis | |
|---|---|---|
| D19 Stage 2 | 2026-08-21 | rate × (mgmt + setter + internal rep) |
| D21 | 2026-08-22 | rate × (mgmt + setter) — neither rep |
| **D-071** | **2026-09-08** | **rate × (mgmt + setter + internal rep)** |

### Decision

`commBurden = (mgmtComm + setterComm + internalComm) × commBurdenRate`.

**The principle, which was never written down before and is the reason the answer
oscillated: burden follows PAYROLL, and only payroll.**

- An **internal** rep is paid through payroll. D16 is explicit that internal deals raise
  no purchase order for exactly that reason. The employer costs burden represents are
  real, so the commission carries burden.
- An **external** rep is paid by a **dealer purchase order**. No payroll, no employer tax,
  nothing to burden.
- Management and the setter are payroll, and always were.

D21's error was treating the two rep lines as one category because both are "rep
commission". They are two different **payment mechanisms**, and burden is a fact about the
mechanism, not about who earned the money.

The internal term is `internalComm`, which the existing deal-type routing already sets —
reused rather than re-deriving `isInternal`, so the routing decision is made in exactly
one place.

### Consequences

- **External jobs are unchanged by construction.** `internalComm` is zero on an external
  deal, so every external job computes exactly as it did under D21. The HOLLAND fixture is
  external: its 415.50 does not move, which makes it the regression proof that external
  did not change — and simultaneously **blind to which of the three rules is in force**.
  The internal-deal behaviour tests are the only thing pinning the basis, and the fixture
  header now says so rather than leaving it to be rediscovered.
- **Worked delta, fixture job sold internally** (rate 0.75, mgmt 484, setter 70, internal
  rep 14,032):

  | | D21 | D-071 |
  |---|---|---|
  | Commission burden (J12) | 415.50 | **10,939.50** |
  | Total commissions (J13) | 15,001.50 | 25,525.50 |
  | Job cost w/ commission (J29) | 39,558.98 | 50,082.98 |
  | Balance of revenue (N10) | 21,500.50 | 10,976.50 |
  | GP $ (N14) | −3,056.98 | −13,580.98 |

  The +10,524.00 is 0.75 × 14,032. **The magnitude is expected, not a bug:** under the
  redline model the internal rep amount is an order of magnitude larger than when the
  sheet's burden array was written, so this term now dominates an internal job's burden.
  (The negative GP is the fixture's own pre-existing property — see COMMISSION_REPIN in
  the test file — not an effect of this change.)
- **The sheet agrees again.** D21's standing instruction not to "restore" the workbook's
  K8-in-the-burden-array behaviour is withdrawn; the workbook was right.
- The `BURDENEXR · SALESCOMM` budget line reads `Commission_Burden_Amt__c` directly, so it
  needed no arithmetic change — but its mapping note stated D21's rule, and a note is what
  a reader checks a number against, so it was corrected. `BURDENEXR · RESIDENTAL` (labor
  burden) is untouched, and a test pins that the two burdens do not leak into each other.
- **Every already-pushed internal job now has a stale budget in Acumatica.** Nothing
  recalculates on its own; those projects carry the D21 burden until they are re-pushed.
  Identifying and re-pushing them is a data task, listed in TASKS.md, not something this
  change does.

## D-072: Service module data model v2 — estimates are records, jobs always have one, pricing comes from a versioned price book

**Date:** 2026-09-09
**Status:** Accepted (design; Stage 1 package to be reworked before its first deploy — nothing from D-065's object layout has been deployed)
**Supersedes:** D-065 decisions 4 and 5 (estimates-as-ticket-states; multi-payer invoices with per-visit Bill-To override); D-065.3 for **money** roll-ups (time roll-ups unchanged). Object renames: `Sundial_Service__c` → `Sundial_Service_Job__c`, `Sundial_Service_Visit__c` → `Sundial_Service_Call__c`.
**Related:** D-021 (price book), D-027 (dual-purpose visit — stands), D-035 (tenant isolation — the price book is tenant-scoped), D-065 + its 2026-09-01 amendment (everything not named above stands), `docs/service-data-model.md` (the full model — authoritative), 2026-09-09 meeting (Paige, Beth, Matt, Tim).

### Context

The 2026-09-09 meeting settled three things the D-065 design had guessed differently: Paige needs estimates that exist **before** any job (proposals she may not win), Matt and Paige agreed that **every job carries an estimate that lives and grows until it becomes the invoice**, and Matt ruled that **one job has one payer** (a second payer at an address is a second job — replacing HCP's "segments"). Tim then proposed the object structure recorded here; Claude's review added the junction, versioning, payment, and math-placement details.

### Decisions

1. **Seven objects.** `Sundial_Estimate__c` (EST-#), `Sundial_Service_Job__c` (SVC-#), `Sundial_Service_Call__c` (SC-#), `Sundial_Price_Book_Item__c` (versioned catalog, tenant-scoped), `Sundial_Service_Line__c` (junction estimate × item, re-parented from the ticket), `Sundial_Service_Invoice__c` (one per job, `-2` on reissue), and new `Sundial_Service_Payment__c` (PAY-# — one row per deposit / payment / refund / adjustment, Stripe PaymentIntent id as the idempotency key). No Asset (D-065.1 stands), no Version object, no Template object.
2. **An estimate can exist without a job; a job never exists without an estimate** (Tim). Quick-creating a job creates its estimate in the same transaction (optionally pre-loaded from the tenant's default template). *Create Job* on a job-less estimate links the pair 1:1. Nothing blocks scheduling, sending, or invoicing on any other state — HCP's approve-before-job rule is designed out; restrictions come later as per-tenant validation rules only if asked.
3. **Lines belong to the estimate, never the job.** One living set of lines; after conversion the job's "Estimate" tab *is* the estimate. Field estimates add lines with `Stage = Proposed`. Job money fields are cross-object formulas onto the estimate — no sync.
4. **Pricing is a versioned price book.** Items carry a stable `Item_Code__c`; *Update* clones to a new version with the same code and deactivates the old (Tim). Items are never deleted; in-place edit is allowed only until a line references the version. Lines point at a specific version **and** snapshot description/price/cost — history survives both ways. Items carry split sell prices (`Labor_Price__c` / `Material_Price__c`, `Price__c` = sum) so labor-only / material-only discounts (D-065 amendment 4) have something to act on, plus `Taxable__c` and `Estimated_Hours__c`.
5. **Templates are estimates** (`Is_Template__c`, no customer); "add from template" clones their lines. Estimate **versions are a JSON log + PDF per send** (`Version_Log__c`, append-only), not records.
6. **One job = one payer.** Bill-To (`Bill_To_Type__c` / partner / `Billing_Reference__c`) lives on the job only; the customer record carries no default; the service call's override is removed. Invoice = the estimate's lines frozen at `Ready to Bill`; invoice number = job number (amendment 1 stands).
7. **The hosted estimate page is the payment link** — accept + Stripe SetupIntent (or deposit charge) at the bottom of the estimate; no bare card-capture links. Sending the estimate is the pre-appointment card capture Paige asked for.
8. **Money math runs in the line-write Lambda** (subtotal by kind → scoped discount → markup → tax → total → deposit) with a nightly reconcile; **time** roll-ups stay on the Flow per D-065.3. Markup (% or amount, hidden from the customer) and `Sold_By__c` on the estimate are the commission mechanism Tim asked for.
9. **Files and photos follow the Solar module's S3 pattern unchanged** — `sfsolproj/SUNDIAL/{jobId}/…` for files, `SUNDIAL/{jobId}/photos/{serviceCallId}/…` for photos, `SUNDIAL/{estimateId}/estimate-v{n}.pdf` for sent estimates; XFiles Pro reads the same prefix; nothing is stored in Salesforce. Per-photo flags (customer-visible, caption, GPS, pair, service call) are a Supabase side table on the existing `sundial_file_metadata` row, per `docs/file-storage.md`. Photos default internal until flagged customer-visible.

### Consequences

- The built-not-deployed Stage 1 package (objects, permission set, 4 SQL files, allowlist/registry entries, access matrix, field workbooks) is **reworked, not deployed** — renames are free only while that remains true (Tim to confirm before the rework lands).
- `Stripe_Customer_Id__c` moves to `Sundial_Customer__c` (one field — Tim confirms the customer object's spare-field budget; fallback is per-job card capture).
- `docs/service-workflows.md` §2/§6/§7 and the two field workbooks are superseded where they conflict; the workbooks are regenerated from `docs/service-data-model.md`.
- Migration doubles record volume (each HCP job → estimate + job + lines + invoice + payments); acceptable.
- Get from Harmon before the price-book build: category list + item codes (Beth, from the HCP export), labor-vs-material tax treatment (Heather), the quick-create default template (Paige), estimate validity days, deposit threshold, any manager sign-off rule.

### D-072 amendment (2026-09-09): the customer is created inside the project-creating popup, and tagged

Tim, same day. **New Estimate / New Job** (and the future New Roofing Project / New Commercial
Project) open one popup that either selects an existing `Sundial_Customer__c` or creates one
from the basics (first, last, address, email, phone) in the same request — no detour through
the Sales module. `Requested_Project_Types__c` (existing multipicklist) is set silently:
`Service` on a new customer, `Service` union-added on an existing one; Roofing / Commercial do
the same with their own value when built. This makes the field the product-history tag for
sorting customers/leads/opportunities. Guardrails: soft duplicate check (email / phone /
street+zip → 409 with candidates, `confirmNew` to override); the create reuses the
`POST /sf/customer` validation path; a partial failure reports the created customer id rather
than leaving a silent orphan. Nothing in the deploy package changes; the verify script now
checks the "Service" picklist value exists. Open: Stage/Status/Lead_Source defaults for a
service-originated customer (Tim). Detail: `docs/service-data-model.md` §3.1a.

### D-072 amendment 2 (2026-09-11): activity tracker on the job; lines stay editable after they are added

Tim, before the estimate Lambda's first deploy. **(a) Activity tracker.** Every field
update, line add/edit/remove, estimate or invoice send, approval, job creation, and
price-book change writes one row — event, actor (Sundial user id + name), timestamp,
`details` JSON (fields with old → new, version, line id) — to the Supabase table
`sundial_service_activity` (`lib/service-activity.js`), keyed by both job and estimate so
a pre-job estimate's history is re-keyed to the job at Create Job. Supabase, not
Salesforce, because CLAUDE.md already designates it for audit logs (unbounded, queryable,
zero SF API cost per event, Realtime-capable). Written best-effort after the Salesforce
write by `sundial-service-estimate` (all routes) and by `sundial-sf-update` (generic
PATCH/POST on service object keys, with a pre-read so old values are captured). Read via
`GET /service/jobs/{id}/activity` and `/service/estimates/{id}/activity`. Known gap:
changes made outside Sundial; Field History Tracking is the backstop if needed.
**(b) Editable lines.** Confirmed as designed: the line is the office's snapshot of the
price-book item and description / quantity / unit price / taxable / kind are editable
per estimate (`PATCH …/lines/{lineId}`), `Price_Overridden__c` flags a divergent price,
and the activity row records old → new. Added rule: a money-affecting edit to an
**Approved** line drops it to `Proposed` for re-approval on the next send;
description-only edits do not. Package unchanged; one new SQL file; `sundial-sf-update`
redeploy. Detail: `docs/service-data-model.md` §5.4, §11.

### D-072 amendment 3 (2026-09-11): the estimate document is one model with two painters; the PDF is a file on the estimate

The PDF per send (D-072.5) is built. **How:** `lib/estimate-document.js` now exports
`buildEstimateModel()` — every row, label, total and note the customer sees, as plain
data — and two painters draw it: `renderEstimateDocument()` (HTML: office preview,
hosted page, email) and `lib/estimate-pdf.js` (PDF via pdf-lib). Anything that decides
*what* is shown lives in the model, so the PDF the customer files away cannot disagree
with the page they approved; only typography differs. **Why pdf-lib and not an
HTML-to-PDF engine:** pure JavaScript bundles into the single-file esbuild artifact
`deploy.ps1` produces; a headless browser needs a Lambda layer, a bigger memory setting
and a cold start Tim would have to operate. The cost is hand-drawn layout (wrapping,
page flow) and standard Helvetica — acceptable for an estimate. **Where:** each Send
writes `SUNDIAL/{estimateId}/estimate-v{n}.pdf` (deterministic — a retry overwrites),
registers a `sundial_file_metadata` row (category `Estimate`), records the key in
`Version_Log__c[].pdfKey`, attaches the bytes to the customer email
(`Content.Simple.Attachments` — still `ses:SendEmail`, no raw-mail permission), and
returns `pdfKey` / `pdfUrl`. The public page exposes the current version's PDF as a
download link. **Failure posture:** a PDF that cannot render or store never blocks the
send — `pdfKey` is null, the email goes without the attachment, and `deliveryDetail`
says so; the hosted link is the document of record. **Files tab:** `lib/file-access.js`'s
allowlist gains `estimate`, `job`, `servicecall`, and `lib/access.js` gains the matching
`files.<key>.{list,related,upload,delete}` rows (tenant scope). Found while doing it:
`roofing` and `po` had allowlist entries but no action rows, so their Files tabs
answered 403 to everyone — rows added, and a test now pins the two lists together.

### D-072 amendment 4 (2026-09-11): the dispatch board ships hand-built on the API contract FullCalendar will use; the board is always fresh; job status follows the calls

**Built:** `lambdas/sundial-service-board` (board read, schedule, move / reassign /
progress, cancel) and the portal's `/service/dispatch` day board + the job page's calls
card. **Three decisions inside it.** (1) **Hand-built board first, FullCalendar Premium
later.** The license is still pending and Beth's daily flow (tray → column drop, move a
block, click for progress / cancel) does not need edge-drag resize or the week timeline
to be usable. The API contract (`GET /service/board`, `POST …/calls`, `PATCH
/service/calls/{id}` with `baseModstamp`, `cancel`) is the one design §3 specified for
FullCalendar, so swapping the front end later changes no server code. (2) **The board is
always fresh, reads included** — a deliberate narrowing of design §5's "cache-first
reads". The volume (7 techs × ~10 calls a day) makes the cache a saving of nothing, and
a dispatcher whose move snaps back because a cache row lagged stops trusting the board
on day one. Optimistic concurrency stays exactly as designed: `baseModstamp` in, `409
CALL_CONFLICT` with the current state out, nothing written. (3) **Job status follows the
calls, in one function.** Scheduling the first call moves an unscheduled job to
`Scheduled`; a call going `In Progress` moves the job; the last open call completing
moves it to `Awaiting Office Review`; the last open call cancelled drops it back to
`Ready to Schedule`. Each is its own `job_updated` activity row. Anything more
opinionated is a per-tenant rule added on request (D-072 rule 5). **Techs** = users
marked `Technician` or in the `Service` department; every active user until then, with
a banner, so the board is usable before the users are curated. **Customer notify** =
SES email per action when the dispatcher ticks the box (SMS when Twilio lands),
best-effort and reported, never blocking. Detail: `docs/api-endpoints.md` "Dispatch
board"; `docs/dispatch-board-design.md` remains the target design.

### D-072 amendment 5 (2026-09-11): the invoice ships inside the estimate Lambda; money is settled in one function; Street View is fetched once, server-side

**Invoices + payments are routes inside `sundial-service-estimate`** (`invoice.js`), not a fourth Lambda. Reason: the invoice is the estimate's lines frozen (decision 6), so issuing it needs the estimate loader, the totals math, the document painters, the activity tracker and the S3/email pipe that Lambda already has; one function and one wire script is also the ops shape Tim prefers. Facts that hold: one live invoice per job (`409 INVOICE_EXISTS` until void), number = job number with `-2`, `-3` after voids, money frozen at issue (the estimate goes `Invoiced` and its PATCH refuses), Proposed lines are billed but flagged — nothing blocks invoicing on approval state (rule 5).

**`Paid_Amount__c` is written by the Lambda, not a Flow.** The data model pencilled a roll-up Flow; none is built, and the money rules (Refund rows subtract, Failed rows do not count, deposits taken before the invoice roll onto it at issue, a refund reopens a Paid invoice) belong in tested code. `settleMoney()` is the one place that writes the invoice's paid amount / status / paid-at and the job's `Payment_Status__c` and its `Invoiced ↔ Paid` status — the same "one function owns the transition" rule `settleJobStatus` set for scheduling. Manual rows (check / ACH / remittance / refund) are `Succeeded` when the office records them; Stripe rows arrive later through the webhook worker keyed on `Stripe_Payment_Intent_Id__c` and go through the same settle.

**Void keeps the money on the job.** Payments are unhooked (`Invoice__c` cleared), never deleted, so the reissue picks them up; the estimate reopens to Approved / Sent / Draft by what it had been; the job returns to `Ready to Bill`. `service.invoice.write` is its own action ("who may take money" is a tenant question separate from "who may edit an estimate"); reads ride on `service.estimate.write`.

**The invoice document is the estimate's model shape with a second builder** (`buildInvoiceModel`), so both painters are unchanged apart from two labels (`docLabel`, `customerLabel`). "Bill to" is the job's one payer; a partner invoice names the partner and its reference and shows the service address as a line.

**Street View (data model §5.2, the 9/9 ask) is fetched once, server-side.** The Google key sits in Secrets Manager (`sundial/google-maps`); `GET /service/jobs/{id}/street-view` asks the free metadata endpoint for an outdoor panorama, fetches the still by panorama id, stores it at `SUNDIAL/{jobId}/street-view.jpg` and remembers the key on the job (`NONE` = asked, nothing there). No browser key, no per-view Google call, one image per job for the life of the job. Geocoding proper (lat/lng for the geofence) is still the later AWS Location step; the panorama's location is deliberately not written to the geocode fields.

### D-072 amendment 6 (2026-09-15): direct labor billing is opt-in per call; calls can exist before they are scheduled; the job talks to the customer from one panel

**Direct labor billing is a per-call opt-in, and off means invisible.** Techs' real clocked time (`Actual_Start__c → Actual_End__c`, or `Duration_Minutes__c`) on **Complete** calls can be billed to the customer by the hour, but only when the office ticks `Billable_to_Customer__c` on that call. Most jobs are priced from the book, and Tim's rule is explicit: when the customer is not billed for labor directly, "this information should be kept off the invoice entirely" — so a non-billable call contributes nothing, not a zero line. A billable call becomes **exactly one Labor line on the estimate** (`Source__c = Time`, `Added_By_Service_Call__c` = the call, UoM Hour, not taxable), hours = the office's override else the clock **rounded up to the quarter hour**, rate = the call's `Bill_Rate__c` else the tech's new `Sundial_User__c.Hourly_Bill_Rate__c` (what the customer is charged per hour — rates are standardized across techs by policy, edited per call by exception). `labor.js` inside `sundial-service-estimate` owns the whole decision in one request (`POST /service/jobs/{id}/labor`) — it writes the call fields, creates / updates / **deletes** the Time line and recomputes, so a line can never outlive the decision that created it; the write is refused once the invoice is issued (`ESTIMATE_INVOICED`), and it is a `service.invoice.write` action because it is a billing decision. No Flow, no roll-up field: the line is the record.

**A service call can exist before it has a time.** `Status__c` gains `Unscheduled`: the office creates the call (tech optional, notes, type) from the job page with "Schedule later", it appears in the dispatch tray as its own card, and dropping it on the board is a PATCH that gives it a start (→ `Scheduled`, job settles, customer email) rather than a create. A job with an unscheduled call steps out of the jobs tray so nothing is listed twice; a job with no calls still appears as before. Scheduling without a tech is refused (`TECH_REQUIRED`); any status past Unscheduled without a start is `CALL_NOT_SCHEDULED`. `settleJobStatus` is untouched: an unscheduled call moves no job status, only its scheduling does.

**Price-book items carry three filter fields, not a category tree.** `Job_Type__c` (Solar | Electrical | EV | Commercial), `Service_Type__c` (Installation | Repair | Maintenance | Inspection) and `Category__c` — all unrestricted picklists so the office can add a value from the portal without a metadata deploy — are the three narrowing dropdowns on the list (HCP's "find it fast"). The HCP import (`scripts/build-pricebook-import.mjs` → `salesforce/pricebook-import/`) is a pure transform: generated codes (`SVC-ELEC-0012`, `MAT-INV-0003`), the HCP uuid kept in `HCP_Id__c` as the DataLoader upsert key, `$0`-price-and-cost rows imported **inactive** so history resolves but nothing bills for nothing.

**The job talks to the customer from one panel.** The job page's Comments card is replaced by **Communications**: one newest-first timeline of team notes (the shared `comments` table on `record_object = 'job'`, with @-mentions — the composer is now shared code, `useMentionComposer` + `MentionUi`, so tagging behaves identically everywhere), customer texts in both directions, and a **short list** of activity events (estimate sent / approved / declined, invoice issued / sent / voided, payment recorded, calls created / cancelled, job stage changes) — the full log stays in the Activity panel, which is now collapsed by default. Texting is its own Lambda, **`sundial-sms`**: Twilio under the hood on Constructive Ops' account, the *number* per tenant from Secrets Manager `sundial/twilio` (`tenantNumbers[slug]`, else the shared A2P-registered line; Harmon moves to its own number by editing the secret, no deploy), rows in Supabase `sundial_sms_messages` (browser access revoked; the Lambda is the only reader), the two Twilio webhooks gated solely by Twilio's request signature (constant-time, fail closed), a reply matched to the conversation we started first and to the phone-number snapshot second, and an unmatched text kept rather than dropped. `service.sms.send` is its own action for the same reason `service.invoice.write` is. The "Summary of work" the invoice prints is the job's existing `Customer_Summary__c`, now editable on the job page, preferred over the estimate's scope on the invoice document.

### D-072 amendment 7 (2026-09-16): the technician app lives inside the portal at /tech, is online-first with an ordered replay queue, and the clock is an append-only log the tech can never edit

**One portal, one login, one deploy.** The tech app is `/tech` inside `harmon-crm` (its own phone-first `TechLayout`, not `AppLayout`), installable through a manifest + a shell-only service worker registered from `/tech` alone. A Technician login (`lib/access.js` scope **`tech`**, the new `Access_Level__c = Technician` mapping) has exactly one action, **`service.tech.self`**, and nothing else — no `/sf` reads, no modules — so the app's routes are the whole of what a tech can reach, and the office's routes never learn a tech exists. Every office route redirects a Technician to `/tech`; the office can open `/tech` too and look at any tech's day (`techId=`). A separate app, a separate repo, or a native wrapper would each have added a build and a login for no capability the phone's browser lacks.

**Online-first with a queue, not offline-first.** A tap is sent at once when there is signal. When there is not — or the request dies (network, 5xx, 429, 401) — it is queued on the phone with **its tap time and its own id**, painted onto the local copy immediately, and replayed **in order, one at a time** on the next `online` / app open / tab focus. The id is the server's idempotency key (`eventId`), so a lost response never doubles an interval, a note or a text; the tap time is what the server stamps, so a note written in a basement at 9:41 says 9:41. A tap the server refuses (any other 4xx) is kept as *failed* with the server's reason and replay continues — the tech sees it and discards it; it is never retried forever and never silently dropped. Anything already waiting for a call makes the next tap on that call queue behind it. A full offline-first design (a local database as the source of truth, conflict resolution) was rejected: seven techs in Phoenix are rarely without signal for long, and the office's board must be the referee — the queue keeps the phone honest without making it authoritative.

**The clock is a log.** `Clock_Intervals__c` is append-only JSON: "On my way" opens an `en_route` interval (drive time belongs to the destination) and ends whatever the tech had open on another call (an En Route one drops back to Scheduled — they never arrived; an In Progress one stays In Progress, paused); "Clock in" continues it (`arrived`) or opens `on_site`; "Complete" closes it. `Actual_Start__c` = the first `in`, `Actual_End__c` = the last `out`, `Duration_Minutes__c` = the sum — so labor billing (amendment 6) reads the same numbers the office sees. A reopen adds an interval; nothing is ever edited or deleted by the app, and a tap dated before the log's last event is refused (`AT_OUT_OF_ORDER`): time corrections are the office's job on the board. **Completion is gated** by the checklist — one generic default today (notes ✓auto, a photo ✓auto, walk the customer through, pick up your tools; review optional), a per-tenant template library keyed by `Checklist_Template_Key__c` later — and the gate is enforced on the server; the phone only pre-checks it.

**The geofence is a tag.** On clock-in with GPS the job is geocoded once (Google Geocoding on the existing `sundial/google-maps` key — the same account, no AWS Location today — written to `Geocode_*` on the job; `Failed` is remembered, a Google error is retried) and the fix is compared with the job **or** the shop (`SERVICE_SHOP_LATLNG`) within `SERVICE_GEOFENCE_METERS` (250). Within → `Geofence_Verified__c`. It never blocks a tap: no permission, no fix, no key, no geocode all mean "unverified", which is information for the office, not a wall in front of the tech.

**One sender for every customer text.** The "on my way" text goes through **`lib/sms-send.js`**, extracted from `sundial-sms` so that the board Lambda and the office's Communications panel share one code path: same secret, same tenant→number rule, same `sundial_sms_messages` row, same broadcast — a reply matches back to the job by the conversation rule regardless of who started it. No mobile number = no text and a reported reason, never a failed tap. Field lines (`POST /service/tech/calls/{id}/estimate-lines`) stay in the estimate Lambda so the money math has one home: every line a tech adds is **Proposed**, `Source__c = Field`, tagged with the call, for the office to review and the customer to approve as usual; a tech can never approve.

#### Amendment 7 addendum (2026-09-16): a tech can see the whole Service module, read-only, and talk through the same Communications panel as the office

After the first day on a phone Tim asked for three things: team notes with @-tagging (or better, the job's Communications feed), lists of customers / estimates / jobs a tech can look up whether or not the work is theirs, and a menu with room to grow. The scope model gains **`service.tech.read`** (tech + tenant): read-only, tenant-wide routes for jobs, estimates and customers in `tech.js`, and the sms-thread + job-activity reads in the sms / estimate Lambdas accept it alongside `service.estimate.write` (`assertAction` now takes a list). `service.sms.send` extends to a tech — the same number, the same thread, the office sees every message. The user directory (`/sf/users`) serves a tech, because a tech is staff and the directory is the mention list. Writes are unchanged: still only `service.tech.self` on the tech's own calls, plus texting.

Team notes stay **browser-direct under RLS**, as everywhere else in the portal, so the database's copy of the scope table had to learn the word: `sql/sundial_access_p10_tech_scope.sql` gives `private.resolve_access()` a `tech` lane (the cache's "active Technician" or the profile's `tech`, never over a `none`), makes `record_visible_for()` answer true for `job` / `estimate` / `customer` in the tech's tenant and false for everything else, and treats a tech as staff in `user_visible()`. The policies and `mentionable_users()` are untouched — they call these helpers. The tech app then reuses `CommunicationsPanel` itself inside a `.dark` wrapper (CLAUDE.md's rule: change tagging in the shared code, never in a copy).

On the alternative — routing comments through a Lambda for techs — no: it would have been a second write path into `comments` that the RLS-based mention picker, the mentions feed and `sundial-comment-notify` all reason about from the policy side, and a second path is a drift waiting to happen.

**Scope of D-064 (Tim, 2026-09-17).** A parallel session had asked that these changes go through the D-064 design → report → approval process first. Tim's decision: D-064 is the **sales-rep and dealer** sharing model — who may see whose customers and deals — and it does not govern technicians, who are all Harmon employees working inside one tenant. The `tech` scope is a separate lane (`Technician → SCOPES.TECH` in `lib/access.js`, the `tech` lane in `private.resolve_access()`), not a variant of `dealer` / `own`, and future tech-app access changes need no D-064 report. The D-064 rule that *does* carry over unchanged is the structural one: every authorization decision lives in `lib/access.js` and the database helpers that mirror it — never a second implementation in a Lambda or the portal.

### D-072 amendment 8 (2026-09-17): payments are Stripe Checkout + a signed webhook into settleMoney; money that arrives before its job is deferred, never lost

**Context.** D-065 decision 6 set the payment shape (SetupIntent + off-session charge, never auth-and-capture; Harmon's own Stripe account; webhook fail closed) and D-072.7 made the hosted estimate page the payment link. Tim got a user on Harmon's Stripe account on 2026-09-17, so this is the build.

**Decision.**
1. **The customer pays on Stripe's page, never ours.** `POST /public/estimates/{token}/checkout` mints a Stripe **Checkout Session** — `setup` mode to keep a card on file, `payment` mode (with `setup_future_usage: off_session`) for the deposit or the invoice balance — and the portal sends the customer to it. No card field, no Stripe.js, no publishable key in the browser: the page only ever holds a Checkout URL. The step offered is **re-derived from the records on the server** (`paymentSummary`); the browser's word for it is refused with a 409.
2. **Stripe tells Sundial through one signed webhook** (`POST /webhooks/stripe/{tenant}`, in the estimate Lambda so it reaches `settleMoney` directly). Gate: the `Stripe-Signature` HMAC over the raw body, 5-minute tolerance, constant-time, **503 with no secret** — the same doorbell discipline as `sundial-sms` and the Aurora webhook. The tenant is the URL's slug, cross-checked against the event's metadata and the keys' live/test mode.
3. **The PaymentIntent id is the idempotency key** (`Stripe_Payment_Intent_Id__c`), a refund's id for refunds, and Stripe's event id for the ledger (`sundial_stripe_events`). Every path looks before it writes; a redelivered event, or a webhook that beats the office's own confirm, cannot double-count. The office's off-session charge writes its **Pending row before confirming** so the webhook only ever updates.
4. **Money before the job exists is deferred.** A deposit paid at approval usually precedes Create Job. A Payment row needs a job, so the webhook stamps `Deposit_Paid_At__c`, keeps the event `deferred` in the ledger, and Create Job writes the row (and the card-on-file flag) then. Rejected alternative: quick-creating the job from the webhook — the office chooses when and how a job is created, and a webhook must never create operational records.
5. **Keys are per tenant in `sundial/stripe`** (`tenants[slug]`), read through `lib/stripe.js` — a page of REST over `fetch` rather than the SDK, because five calls do not justify bundling an SDK into three Lambdas, and a signature check we can read is worth more than one we import.
6. **Refunds are made in the Stripe dashboard** and mirrored by `charge.refunded` — no refund button in Sundial today (the office has the dashboard; a Sundial button would be a second place money leaves).

**Consequences.** `Customer_Card_on_File__c` is a mirror of Stripe's default payment method, set by the webhook; `Stripe_Customer_Id__c` lives on the customer hub (per §3.6). Receipts are Stripe's own for now; the "receipt + photo job report" email is the next increment. Stripe's webhook must be subscribed to exactly four event types (runbook). Test-mode and live keys are the same shape; the code refuses a live event on test keys.


### D-072 amendment 9 (2026-09-19): a Complete call's notes roll up onto the job in the Lambda, never by a Flow; `Customer_Type__c` is the department tag

**Context.** Tim added two Long Text Area fields to the job — `Notes_for_Summary__c` and `Notes_From_Service_Calls__c` — and asked for the tech's visit notes to land there: private notes in the second, everything else in the first, appended to what is already there, while the call keeps its own copy. He asked whether a Salesforce Flow would be easier. He also added `Customer_Type__c` (multi-select: Solar / Roofing / Commercial / Service) on the customer hub.

**Decision.**
1. **The roll-up runs in `sundial-service-board/job-notes.js`, at completion, one block per call.** A Flow was rejected on three counts: a record-triggered Flow fires on every save and cannot tell an append from an edit, so a corrected note lands twice; it cannot know the call is *done* (notes are typed all visit long — the office wants the finished visit, not a live stream); and a Flow's write bypasses the job cache and the activity feed. In the Lambda the moment is exact (the same code path that marks the call Complete), the block is keyed by the call number so a later edit replaces it rather than stacking, emptied notes remove it, and the office's own text ahead of the blocks is never touched.
2. **Before completion nothing reaches the job.** A half-written note is not a summary. After completion, every edit to the call's notes (board PATCH, tech note) re-rolls that call's block.
3. **`Customer_Type__c` is set the way `Requested_Project_Types__c` is:** the Sales module's New Customer defaults `Solar` (portal default + a describe-guarded server default in `sundial-sf-update`); the Service module's popups and the Service Club join set `Service` on a new customer and union-add it to an existing one (the estimate Lambda's `resolveCustomer`, same guarded picklist match). The field lives in `salesforce/service-objects/` as a delta on the customer (with the permission set's FLS) so the repo is the record; cache column `customer_type`.

**Consequences.** `GET /service/jobs/{id}/calls` carries each call's clock log with GPS and the job's geocode so the office sees where the tech clocked (ask #1); the tech app reads the job's Street View still and `Initial_Remote_Diagnosis__c` (asks #2, #4) and filters Customers by type (#3). The job cache gains the two notes columns (`sql/2026-09-19_customer_type_job_notes.sql`). The Sales-rep field manifest does not yet list `Customer_Type__c` — a sheet row when reps need to see it.

### D-072 amendment 10 (2026-09-19): the customer's job report + receipt is built by the office one section at a time, lives on the job, and is sent (and re-sent) with a button

**Context.** D-072.7 promised "customers get receipt + photo job report". Tim's brief: not all the photos by default — the office picks each photo and writes what it shows, section by section, in a Create Report popup; the Summary of work and the customer / job details merge in as the header; it is editable after it is finished and even after it is sent, and can be sent again; it goes out with a button like the estimate and the invoice; report and receipt are one document.

**Decision.**
1. **The report is a document ABOUT the job, stored ON the job** — `Report_Sections__c` (JSON `{ version, sections: [{ id, photoKey, caption }], receipt, intro }`), `Report_Public_Token__c` (+ expiry), `Report_Updated_At__c`, `Report_Sent_At__c`, `Report_Sent_Count__c`, `Report_PDF_S3_Key__c`. No report object, no version log: the send count and stamps are the history, every send's PDF stays in the job's Files (`job-report-{n}.pdf`), and the hosted link is the document of record. Rejected: a `Sundial_Job_Report__c` object (a second record to open for one page the customer keeps) and a Supabase-only table (the token lookup and the PDF key belong with the job, and a new tenant's Salesforce should carry its reports).
2. **One model, two painters, same as the estimate and the invoice.** `lib/job-report-document.js` decides what is shown — header (customer / job, `Customer_Summary__c`), the office's opening line, the sections (photo + caption, labelled by the visit), the receipt — and `renderJobReportDocument` (HTML) and `lib/job-report-pdf.js` (pdf-lib, photos embedded from their bytes) only draw it. **The receipt is `buildInvoiceModel`'s own rows and totals**, never a second set of numbers, and it is **left out when a partner pays** the job (the customer's copy never shows a partner's bill), when there is no live invoice, or when the office switches it off.
3. **A section's photo must be on the job** (`SUNDIAL/{jobId}/photos/…`, checked against the folder listing on save), captions capped, at most 60 sections. Text-only sections are allowed. The office edits after sending; the card flags "edited since sent".
4. **Send = render + store + email + optional text, best-effort past the write.** `POST /service/jobs/{id}/report/send` (action `service.estimate.send`) issues the token once (renewed for a year on every send), renders the PDF of this send, attaches it when under 8 MB (SES) and links it otherwise, emails the customer (or `to`) the hosted link, and texts the link through `lib/sms-send.js` when asked — the text lands on the job's conversation like every other. Each failure is reported in `deliveryDetail`, none loses the sections. The customer page is `GET /public/reports/{token}` on the public Lambda (read-only; 404 / 410 like the estimate).

**Consequences.** Nothing is sent automatically — the job page nudges when a job is Paid / Closed / Awaiting Office Review with no report sent. The generator now emits `service-delta-YYYY-MM-DD/` packages for fields tagged `added=` (this one carries the report fields, the two notes fields and `Customer_Type__c`). `sundial-service-estimate` gains S3 `getObject` / `listFiles` and the SMS sender; `sundial-service-public` gains `listFiles`. `EVENTS.JOB_REPORT_SENT`. Follow-ups: a "report not sent" marker on the Service jobs list; a customer-visible flag per photo was NOT built — the report's picks are the flag.

## D-073: Service Club memberships — Stripe subscriptions sold from Sundial's own pages, mirrored to Salesforce, with plan discounts on estimates (2026-09-18)

**Context.** Harmon pulled the Service Club forward on 9/1 (it is why they bought Housecall Pro, and HCP never delivered it). solarserviceclub.com today is a Replit landing page whose "Join Now" is a form that ends in "we'll email you an invoice" — a human step for every member. Stripe is now on (D-072 amendment 8), so the club can sell itself: pick a plan, pay on Stripe's hosted page, be a member. The catalog was read off the live site on 2026-09-18: Monitor $8.99/mo or $99.99/yr (monitoring, remote troubleshooting, priority scheduling, $50 off inspections, 10% off repair work, 5% off add-on equipment); Maintain $19.99/mo or $219.99/yr (+ annual tune-up); Clean $39.99/mo or $439.99/yr (+ annual panel cleaning); Protect $39.99/mo or $439.99/yr, "coming soon". ~24 existing members are on hand billing; Ben moves them.

**Decision.**

1. **Two new objects, tenant-scoped like everything else.** `Sundial_Service_Plan__c` is the catalog — one row per thing sold online (`Kind__c` Subscription or One-time), with the prices, the Stripe product/price ids, `Availability__c` (Available / Coming Soon / Hidden / Retired — "coming soon" is a real state, not a hack), the feature list, and the **member discount** in the estimate's own vocabulary (`Discount_Scope__c` Labor / Material / Both, `Discount_Type__c`, `Discount_Value__c`). `Sundial_Membership__c` (MEM-#) is one row per customer × plan × subscription: status (Pending / Active / Past Due / Cancelled / Expired), interval, price, the Stripe subscription id (the idempotency key for every subscription event), period end, cancellation stamps, lifetime revenue, the SolarFacts hand-off status, and the customer snapshot. `Sundial_Customer__c.Active_Membership__c` is a Lambda-maintained pointer to the one live row — the customer hub, the estimate and the job read membership through it in one hop. Generated by `scripts/gen-service-club.py` into `salesforce/service-club/` (same rule as D-072: edit the spec, never the outputs).
2. **The catalog is data, the Stripe side is derived from it.** `scripts/seed-service-club.mjs --tenant harmon --apply` upserts the plan rows and creates the Stripe Products and Prices from them, writing the ids back; a price change is a new Stripe Price and an archived old one (Stripe prices are immutable, so are ours). Nothing about Harmon's plans is in Lambda code.
3. **Everything public lives in the estimate Lambda under `/public/club/{tenant}/…`**, no login, the tenant slug in the URL exactly like the Stripe webhook: `GET plans`, `POST join` (customer find-or-create with the D-072 duplicate guard — a public visitor whose email or phone already matches is that customer, silently, never a 409 — then a **Pending** membership row, then a Stripe Checkout Session in `subscription` mode), `POST truck-roll` (an approved estimate + a job with the plan's one-time price, paid through the existing `deposit` Checkout so it lands through the existing webhook untouched), `POST request` ("I don't know what I need — call me": a job in `Needs_Intake_Review__c` + a team email), `POST manage` (emails the member a Stripe **customer-portal** link — card update, receipts, cancel — without ever returning it to the browser), `GET joined` (what the success page may show: plan, interval, status; nothing else). It lives in the estimate Lambda, not `sundial-service-public`, because the join and the truck roll reuse its customer, estimate and job creation code rather than copying it.
4. **Membership follows Stripe, through the same webhook.** `POST /webhooks/stripe/{tenant}` now also accepts `checkout.session.completed` in `subscription` mode (→ Active, subscription id stamped, `Active_Membership__c` set), `customer.subscription.updated` / `.deleted` (status, period end, cancel-at-period-end, Cancelled → pointer cleared), `invoice.paid` / `invoice.payment_failed` on a subscription (Last payment / Lifetime revenue, Past Due). Same signature gate, same ledger, same look-before-you-write on the subscription id. A subscription event that names no membership we know is `ignored` in the ledger, never a create — a membership is only ever born from our own join.
5. **The office manages memberships from Sundial, money moves only in Stripe.** `GET /service/club/memberships`, `GET /service/club/report`, `GET /service/club/customers/{id}`, `POST /service/club/memberships` (record a member and get a join link — Ben's migration: the customer enters their own card, the office never types one), `POST …/{id}/cancel` (cancel now or at period end, through Stripe, then the webhook confirms), `POST …/{id}/solarfacts` (resend), `GET/PATCH /service/club/plans`. Actions `service.club.read` and `service.club.write` (tenant scope) in `lib/access.js`.
6. **SolarFacts is a hook, stamped, retriable.** On activation Sundial POSTs the member (name, email, phone, address, plan, interval, membership number) to the tenant's Zapier catch-hook; on the end of a subscription it POSTs the same shape with `event: member.cancelled` to the cancel hook (or the same hook with the event name). Both URLs and the team's notification address are per tenant in Secrets Manager `sundial/service-club` (`tenants[slug]: { solarFactsHookUrl, solarFactsCancelHookUrl?, teamEmail }`) — a catch-hook URL is a credential. The result is stamped on the membership (`SolarFacts_Status__c`, last sent, last error); a failure never fails the webhook, and the office has a resend.
7. **Member discounts are applied at estimate creation and on demand, in the estimate's existing discount fields.** A new estimate for a customer with an Active membership gets the plan's discount (`Discount_Source__c = Service Plan`, `Membership__c` pointing at the row); the office can change or clear it like any discount, and `POST /service/estimates/{id}/apply-plan-discount` puts it back. One discount per plan, in the scope/type/value the estimate already computes — the site's three-way "$50 off inspections / 10% off repair / 5% off equipment" is expressed as the plan's one discount plus the office's judgment on the rest; a per-kind discount table is a later amendment if Harmon wants it exact.

**Consequences.** Team notification is email (SES, `lib/email.js`) to the tenant's club address on join, payment failure, cancellation and every "call me". The plans report is computed live (counts by plan × status, MRR as monthly-equivalent of Active rows, revenue from the Stripe ledger's `invoice.paid` rows). Stripe's customer portal must be enabled in the dashboard once (Tim). The Protect plan ships as Coming Soon and is switched on by editing the row. `Sundial_Service_Plan__c` and `Sundial_Membership__c` join the sf-query / cache-sync registries (`serviceplan`, `membership`, parent filter `Sundial_Customer__c`) so the portal lists them like any object. Never a card number, a publishable key or Stripe.js in the browser (amendment 8 stands).

### D-073 amendment 1 (2026-09-18, same day): SolarFax is their API, not a Zapier hook — invite on activation, disconnect at the end

**Context.** D-073.6 assumed SolarFacts (Solar Data Pros, "SolarFax") would take a Zapier catch-hook because that was the 9/1 plan. They have a real REST API (solardatapros.crunch.help → System Guides → API Docs): `POST /api/v1/users`, authenticated by two headers, `Api-Key` and `Access-Token`, which creates-or-updates a user + account (name, email, phone, address), can enable login and emails, can send a named email template, and takes a `disconnect` flag described as "full disconnect and data deletion for utility and solar". Harmon's requirement, in Tim's words: when a customer successfully pays, the connect-invite email goes to the customer; when the subscription ends (lapses or cancels), the customer is disconnected.

**Decision.**
1. **`lib/solarfacts.js` is the only place SolarFax is spoken to.** Two calls: `invite(member)` — `POST users` with `user { firstName, lastName, email, enableAccess: "1", enableEmails: "1" }`, `account { phone, addressOne, city, state, zip, isLead: "0" }`, `newOnly: "0"` (a member SolarFax already knows is updated, never refused), `sendEmailTemplate: "<name>"` (a plain string — corrected 2026-10-28 per SolarFax support; first built as `{ Name }`) = the tenant's white-labelled connect template — **SolarFax sends the invite email, Sundial never does**; `disconnect(member)` — the same endpoint with `disconnect: "1"`. `fetch` is injectable; the key and token never reach a log line.
2. **Activation invites, the end disconnects — and only the end.** `checkout.session.completed` (Active) → invite; `customer.subscription.deleted` (Cancelled) → disconnect. **Past Due is not the end**: a failed renewal keeps the member connected until Stripe's retry schedule gives up and cancels the subscription (dashboard setting, runbook step 4), and that cancellation is the lapse. Rejected: disconnecting on the first failed payment — one declined card would delete a paying customer's monitoring history.
3. **Config per tenant in `sundial/service-club`:** `tenants[slug].solarFacts = { apiKey, accessToken, inviteTemplate, baseUrl?, test? }` — credentials, so Secrets Manager only. The Zapier shape (`solarFactsHookUrl` / `solarFactsCancelHookUrl`) stays as the fallback when `solarFacts` is absent; neither → `Not Applicable`. `test: true` sends SolarFax's own `test: "1"` (validate, do nothing) for dry runs. **`test` is always sent** — `"0"` otherwise — because SolarFax's API treats an absent `test` as ON (corrected 2026-10-28 per SolarFax support; first built to omit it, which created no real users).
4. **The membership remembers SolarFax's ids** (`SolarFacts_Account_Id__c`, `SolarFacts_User_Id__c`, from the API's `account_id` / `user_id`) next to the existing status / last sent / last error stamps. Everything else in D-073.6 stands: a refusal (`success: false`) or an outage is stamped `Failed` with SolarFax's message, named in the team email, never fails the webhook, and the office's Resend retries it.

**Consequences.** Tim asks SolarFax support for the Api-Key, the Access-Token, the invite template's name, and confirmation that `disconnect` is the right end-of-membership call (if they would rather stop monitoring without deleting, `disconnectBody` changes in one place). `salesforce/service-club/` gains the two id fields (redeploy); `sql/2026-09-18_service_club.sql` gains the two cache columns. `lib/solarfacts.test.js` covers the bodies, headers and error shapes; the estimate suite walks join → invite → delete → disconnect → refusal → resend against a fake SolarFax.


## D-074: Notifications — one notifier, a bell, browser pop-ups and Web Push, for the two audiences that need to be told (2026-09-21)

**Context.** Until now the only thing Sundial pushed to a person was an @-mention email (D-056), and the only thing the team heard about the club was an email to a shared address (D-073). Everything else — a call moved onto a tech's board, a customer texting back, an estimate approved online, a deposit paid, a tech clocking in — was visible only to whoever happened to be looking at the right page. Housecall Pro notified techs of schedule changes on their phones and the office of tech activity; the service team expects that. Tim's scope (2026-09-19): techs get **schedule changes, office @-mentions, customer text replies, day-before + one-hour reminders**; the office gets **tech activity** (clock in / complete / no-show / a call unstarted 30 minutes past its window), **money + approvals** (approved / declined online, deposit / invoice paid, payment failed, club join / cancel), **customer messages** (an inbound text, a website call-me) and **@-mentions**; the office style is **a bell in the header + browser notifications + push, opt-in in Settings**.

**Decision.**

1. **One module, three deliveries.** `lib/notify.js` `createNotifier()` is the only way a Lambda tells a person something: it inserts a row in `sundial_notifications` (the bell's list), broadcasts it on the Realtime channel `user:{profile_id}:notify` (an open tab rings at once), and Web-Pushes it to every device in `sundial_push_subscriptions` for that person. `toUsers({ userSfIds })` for techs and assignees, `toOffice()` for everyone in the tenant with `access_scope = 'tenant'` (minus the actor), `toProfile()` when the caller already holds the auth uuid (mentions). **Best-effort, always**: a notification rides on a write that has already succeeded, so nothing in the module throws to its caller — every entry point is guarded.
2. **The recipient key is the Supabase auth uuid** (`profiles.id`), never a `Sundial_User__c` id — it is what the browser's RLS compares against, so the read policy is the plainest possible `profile_id = auth.uid()` and the browser reads its own rows straight from Supabase (like comments and preferences), marking `read_at` as the one column it may update. The Lambdas translate Salesforce ids through `profiles.sundial_user_id`, which sundial-auth-proxy stamps on every `/auth/me`. A tech who has never signed in has no profile and gets nothing — there is no device to reach anyway.
3. **Dedupe is the unique `(profile_id, dedupe_key)`.** Every emitter names the event it is reporting (`money:paid:{pi}`, `schedule:moved:{call}:{tech}:{start}`, `late:{call}`, `mention:{id}`, `sms:{sid}`): a replayed webhook, a five-minute sweep that re-finds the same call, a tech who taps twice, a pg_net redelivery — the second insert is a no-op and rings nobody. A genuine second move carries a new start and rings again.
4. **Each person switches categories off, never on.** `user_preferences.notify_prefs` jsonb (`{ money: false }`); a missing key is ON — the comment-alert convention, so nobody has to opt in. `browser: false` silences native pop-ups while a tab is open. The `mention` bell is independent of the `comment_email_alerts` email switch: email off is not bell off.
5. **Push is `web-push` + VAPID, per device, through `sundial-notify`.** The pair lives in Secrets Manager `sundial/push` (`publicKey`, `privateKey`, `subject`); the private key never leaves the Lambda, the public key is what the browser subscribes with (`GET /notify/config`). `POST /notify/subscriptions` stores the browser's endpoint + keys **stamped with the verified JWT subject, never request input**; `DELETE` removes only the caller's own row; `POST /notify/test` rings the caller. A 404 / 410 from the push service deletes the subscription; anything else is stamped on the row and retried next time. The browser never reads `sundial_push_subscriptions` (no policy at all). Action `notify.self` — every signed-in scope but `none`, because it only ever touches the caller's own rows.
6. **Time-based events are a sweep, not a Flow.** `sundial-notify` is also invoked by EventBridge every 5 minutes (`sundial-notify-sweep`): one-hour reminders (`Scheduled`, starting within 65 minutes → the tech), the day-before digest (once per tech per local day at `REMINDER_HOUR`, default 5 pm, listing tomorrow's calls), and the late call (`Scheduled` 30+ minutes past its start with no tap → the office). One cross-tenant query, routed per `Client__c`, every row tenant-stamped.
7. **The emitters live where the event happens.** Dispatch board: `createCall` / `patchCall` / `cancelCall` → the tech (`scheduled`, `moved`, `reassigned_away`, `cancelled`; an Unscheduled call tells nobody until it is on the board); the tech's status taps → the office (`clock_in`, `complete`, `no_show` — **"on my way" is deliberately not an office alert**: seven techs a morning is noise). `sundial-sms` inbound → the office, and the tech on that job today (live, or scheduled for today's local date). `sundial-service-public` accept / decline → the office. `stripe.js` intent succeeded / failed → the office. `club.js` `notifyTeam()` now rings the bell before it emails (join, ended, past due, cancellation scheduled, online booking, call-me). `sundial-comment-notify` → the mentioned person, after every existing guard (self-mention, tenant, visibility) and regardless of the email switch.
8. **One service worker, two shells.** `public/sw.js` gains `push` / `notificationclick` (opens the portal path, focusing an open Sundial window; pushes and open-tab pop-ups collapse by `tag` = the row id). The tech app registers it on every load as before; the office registers it only when someone turns push on. The offline shell fallback is narrowed to `/tech/*` navigations — an office page that fails to load must fail visibly, never open the tech app. iPhone push works only from the Home-Screen app; the UI says so instead of failing.

**Consequences.** `sql/sundial_notifications.sql` (two tables + the column; the dedupe index is deliberately non-partial so `ON CONFLICT` can name it). New Lambda `sundial-notify` (console-created, `deploy.ps1`), `scripts/wire-notify-routes.ps1` (routes + the EventBridge rule), `web-push` in `package.json`. Portal: `NotificationsProvider`, the header bell, Settings → Notifications (push on this device, a test, the audience's four switches, browser pop-ups), the tech app's push banner + More → Notifications. Redeploy: auth-proxy (`lib/access.js`), board, sms, estimate, public, comment-notify, notify. Rejected: Supabase Realtime *postgres_changes* on the table (a replication slot and per-row RLS on the socket for something the Lambda already knows it wrote); SMS to techs (they have the app); Salesforce Flows for the reminders (no way to reach a browser from there). Later: a per-tech quiet-hours window; digest emails for people who never open the portal.

**Amendment 1 (2026-10-21, Harmon) — a fourth sweep kind, the overrun, to the tech only.** `reminder/overrun`: a call the tech clocked into and never out (`Status__c = In Progress`, `Actual_Start__c` set, `Actual_End__c` blank, **and an open interval in `Clock_Intervals__c`**) whose `Scheduled_End__c` is `OVERRUN_AFTER_MIN` (120) minutes or more gone, within `OVERRUN_LOOKBACK_HOURS` (12). Title `SVC-01234 was scheduled to end 2 hours ago` (whole hours from 3 up), body `Are you still at <customer>, <address>? Tap to clock out or keep going.`, the call's tech-app page, category `reminder`, key `overrun:{call}` — once per call. The office is not told (Harmon asked for the tech only; the late kind already covers a call nobody started). The open-interval test is deliberate: a tech who leaves for the next job has the old call's interval closed with `Actual_End__c` left blank (paused — only Complete sets it), and asking them whether they are still there would be wrong; a call with no clock log at all (office-started) falls back to the blank end. Nothing in the sweep changes the call.

## D-075: The Customer in the Service module — one record, a second view, its own pipeline field (2026-09-23)

**Context.** Harmon's service office needs the Customer as the **pre-estimate record**: every call, email or web contact — a new lead or an existing solar customer with a question — lands there, stays a Lead until an estimate is warranted, gets assigned to a person in any department, and is tracked as open / unresolved by stage, assignee and follow-up date. Some of it is answered on the phone, referred to the manufacturer or the finance partner, or handed to another department, and never becomes a job. The Sales module's Customer page is the solar pipeline (adders, budget, commissions, appointment, proposal, contract — 300+ fields) and is exactly right for Sales; it is unusable for a service call. Tim: keep Sales as-is; give Service its own Customers tab, list, board and a smaller detail page; reuse existing fields wherever one exists; Files and Comments must be the hub's, because the solar install's documents and notes are where service insight comes from; Tim's Flows handle the follow-up reminders.

**Decision.**

1. **One record, two views.** The Service page (`/service/customers/{id}`) reads and writes the SAME `Sundial_Customer__c` through the same `GET /sf/customer/{id}?full=true` and `PATCH /sf/customer/{id}`, the same edit engine, field component, access helper, `FilesPanel` (`SUNDIAL/{customerId}/`) and `CommentsPanel` (`record_object = 'customer'`). Nothing is copied anywhere. The layout is a hand-written config (`harmon-crm/src/config/service-customer-config.ts`, schema `docs/service-customer-layout.md`): Request · Contact · Property · System & Accounts · Files, with the installed-system facts read-only (they are the solar project's).
2. **The Service pipeline is its own field, `Service_Stage__c`** (New → Contact Attempt Made → In Progress → Waiting on Customer → Waiting on Other Department → Estimate Created → Resolved → Closed), with `Service_Request_Type__c`, `Service_Resolution__c` and `Service_Resolved_Date__c` — four new fields (`salesforce/service-customer-2026-09-23/`). `Status__c` stays the hub's lifecycle and `Stage__c` stays the solar sales pipeline: reusing `Stage__c` would have put Service stages into every Sales dropdown and meant editing the Status→Stage dependency matrix. Everything else on the page is an existing field (`Description__c` = the request, `Outreach_Notes__c` = the contact log, `Assigned_To__c`, the follow-up dates).
3. **The Service list is the tagged set.** `GET /sf/customer?field=Customer_Type__c&value=Service&op=includes` — a new `op=includes` on the list read: a multi-select INCLUDES on the cache (`col.eq | like "v;*" | like "*;v" | like "*;v;*"`) and on the live SOQL path alike; the shadow count treats it as uncomparable. The search reaches the whole hub; an untagged customer opened in the Service view gets **Add to Service**.
4. **`POST /service/customers`** (estimate Lambda, `service.estimate.write`): the popups' select-or-create (`resolveCustomer` — duplicate guard, the Service tag on both department fields) followed by `Service_Stage__c = New` (never overwriting a stage already set) and the request the office typed (type, description, assignee + assigned date, next follow-up, lead source). Every Service field is describe-guarded so an org without the package still gets its customer, with a warning. Create Estimate / Create Job on the page are the existing popup with the customer pre-picked.
5. **Assigned To is a name, never an id.** The record carries the `Sundial_User__c` id (`assigned_to_sf_id` in the cache); the browser joins it to the tenant's user list. No formula field was added for it — a second Flow-visible field for the same fact was not worth a package member.

**Consequences.** `sql/2026-09-23_service_customer.sql` (ten customer-cache columns + two indexes) and one full customer resync. Routes: `POST /service/customers` (`scripts/wire-service-customers-route.ps1`). Portal: `ServiceCustomersPage` (table / board, filters: stage — default open —, assignee incl. "mine" / unassigned, status, request type; New Customer / New Estimate / New Job), `ServiceCustomerDetailPage`, `NewServiceCustomerModal`, `src/lib/service-customers.ts`; the customer's related bar gains **Estimates**. Not done yet: drag-to-stage on the board; the Sales side's New Customer popup keeps its own form. Tim's Flows: reminders off `Next_Follow_Up_Date__c` / `Last_Contact_Date__c` / `Assigned_To__c`, and (optionally) `Service_Resolved_Date__c` when the stage reaches Resolved / Closed.

## D-076: The technician's day clock, Time Outside Calls, and the weekly payroll report (2026-09-28)

**Context.** Harmon's techs are paid for the whole working day, not only the minutes clocked to a service call: the drive in, a parts run, shop time, a training. HCP had a day clock and a timesheet; Sundial's clock (D-072 amendment 7) is per call. Tim, 2026-09-28: a way to clock in at the start of the day — on a call or at the warehouse — and "clock out for the day" at the end; everything between the first and last clock that is not on a call bucketed as a house account, "Time Outside Calls"; a weekly payroll report for Admins with each tech's hours by job and the unassociated total; and a place for the tech to say what the house hours were, on the report. Decided with Tim: Mon–Sun weeks, decimal hours with the minutes underneath, CSV; clocking in on a call starts the day by itself; clocking out for the day is refused while a call is on the clock.

**Decision.**

1. **A day is a row: `Sundial_Tech_Day__c`** (package `salesforce/tech-day-2026-09-28/`), one per tech per calendar day in the tenant's timezone, `Day_Key__c = "{tech}:{YYYY-MM-DD}"` (external id, unique) — the idempotency key the phone's taps land on. `Day_Log__c` is the append-only JSON log (`[{ kind: start|end|note, at, gps?, eventId?, via }]`, the same discipline as `Clock_Intervals__c`: the app appends, a replayed `eventId` is a no-op); `Day_Start__c`, `Day_End__c`, `Status__c`, the start / end GPS and `House_Notes__c` are derived from it. `Start_Kind__c` says how the day began (Warehouse / Other from the phone's "Start my day"; Call with `Start_Call__c` when a call clock-in opened it). `Outside_Minutes__c` is stored at close for Salesforce reports; the portal never reads it (below). No Supabase cache table: the board Lambda reads these rows straight from Salesforce like every scheduling read (D-072 amendment 4).
2. **A call clock-in starts the day; a day cannot end with a call open.** `POST /service/tech/calls/{id}/status` (En Route / In Progress) calls `days.autoStart` after the call's own write — best-effort, never a reason to fail the clock — so nobody has to remember two taps. `POST /service/tech/day/end` answers `409 DAY_CALL_OPEN { callId, jobNumber }` while any of the tech's calls has an open interval; the phone disables the button for the same reason. The end takes the tech's note in the same request; `POST /service/tech/day/note` rewrites it later (latest wins on the row, the log keeps every version). `POST /service/tech/day/start` on a closed day reopens it. All three live in `lambdas/sundial-service-board/day.js` under `service.tech.self`, with `techId` for the office acting as a tech.
3. **Payroll is computed live, never stored.** `GET /service/payroll?week=` (any date in the Mon–Sun week; `techId=` optional) reads the week's day rows and the calls whose clock could touch it, and `buildPayroll()` (pure, tested) does the arithmetic: a call interval's minutes go to the job and to the local day the interval **started** on (clipped to the week); a day's **Time Outside Calls** = its span (start → end) minus the union of the call intervals inside it (overlaps counted once; a removed interval counts for nothing). A past day left open ends at that day's last call clock-out and is flagged `no_clock_out`; a day with call time and no day row is flagged `no_day_clock` (call hours only). Decimal hours are rounded to 2 places from the minutes, which are also returned. A board correction (the office fixing a clock) shows on the report the moment it is saved — that is why nothing is stored.
4. **Admin-only means a level, not a scope — the first level-gated action.** `service.payroll.read` is `[TENANT]` in `ACTION_SCOPES` **and** `["Admin", "Executive"]` in the new `ACTION_LEVELS` table in `lib/access.js`; `canAction` requires both, `ctx()` now carries `level`, and `/auth/me`'s `actions` list follows, so the portal's Payroll tab appears only for those levels (cosmetic; the route refuses everyone else with 403). A Manager keeps the board and loses nothing else. `Super_Admin__c` grants nothing here — it is the Manage Users switch, not a level.
5. **The dispatch map is last-clocked, not live.** `GET /service/techs/locations` (`service.board.read`) returns each tech's newest GPS-bearing clock event in the last 14 days — a call's en-route / clock-in / clock-out stamp or the day's start / end — plus whether they are on a call and whether their day is open. The phone reports a position with each tap and never continuously (the geofence is a tag; nothing tracks). The portal draws it with the Maps JavaScript API and **a browser key** — the one deliberate exception to "the Google key stays on the server": a separate key, API-restricted to Maps JavaScript and referrer-restricted to the portal's domains, in Vercel as `VITE_GOOGLE_MAPS_BROWSER_KEY`. With no key the panel is a list with Google Maps links.

**Consequences.** Package `salesforce/tech-day-2026-09-28/` (object + permission set `Sundial_Tech_Day`, assign to the integration user). Routes: `scripts/wire-tech-day-routes.ps1` (`POST /service/tech/day/{start,end,note}`, `GET /service/techs/locations`, `GET /service/payroll`). `.\deploy.ps1 sundial-service-board` and `sundial-auth-proxy` (the access table). Portal: "My day" card on the tech Today page (`TechDayCard`; queue kind `day`, `DAY_ID`; a queued day end waits for everything ahead of it), `/service/payroll` (`PayrollPage`, CSV), the Map panel on the dispatch board (`TechMap`, `src/lib/google-maps.ts`). Tests: board suite +2 (helpers; the phone flow incl. the refusal, the note, locations, the Manager's 403), access +1, portal: card 5, queue 2, payroll helpers 3, dispatch map 1.

## D-072 amendment 11: A card over the phone, on Stripe's page; charging it is an Admin's action (2026-09-28)

**Context.** Harmon is about to switch Stripe to live keys. Before that (Tim, 2026-09-28): the office needs to take a card over the phone from the desktop and keep it in Stripe, and to charge a kept card; invoices carry no payment link; estimates should say a card can be kept when none is. Decided with Tim: the office types the card on Stripe's own page (and can also send the customer a link); "authorization" means a card on file with consent to charge later, not a hold; charging is Admin / Executive only, for any amount up to what is owed.

**Decision.**

1. **The number never touches Sundial's page.** "Enter card" is a Stripe Checkout Session in setup mode (`POST /service/jobs/{id}/card-session`) opened in a new tab; the office types what the customer reads out on Stripe's domain, Stripe's `checkout.session.completed` (kind `office_setup`) makes it the customer's default card. The standing rule (never Stripe.js, a card field or a publishable key in the portal) holds unchanged. "Text / Email link" (`POST …/card-link`) sends the estimate page, which now offers "Keep a card on file" as soon as a job exists.
2. **The card is a fact read from Stripe, not a flag.** `GET /service/jobs/{id}/card` asks Stripe for the default payment method (brand, last 4, expiry) and corrects `Customer_Card_on_File__c` to match — a card added from another job, or before the webhook ran, still shows.
3. **Charging a stored card is `service.card.charge`: tenant scope AND Admin / Executive** (the second `ACTION_LEVELS` entry). It covers the new any-amount charge (`POST /service/jobs/{id}/charge`), the invoice-balance charge, and the issue-time tick (which now issues without charging for anyone else, and says so). Issuing, sending, recording a check stay `service.invoice.write`.
4. **Any amount up to what is owed, one code path.** `chargeCard()` in `stripe.js` takes an amount and caps it at `owedOn()`: the live invoice's balance, else the estimate total less deposits already taken. Before an invoice the row is a `Deposit` on the job (adopted by the invoice at issue, as before); after, a `Payment` on the invoice through `settleMoney`. Pending row first, then confirm; a decline is a Failed row in Stripe's words. `chargeInvoice()` is now that function with the balance.
5. **The link is on the bill.** `money.customerLinkFor()` mints the estimate's public token on first use; the invoice PDF and email carry "Pay this invoice / Pay $X online" while the customer owes money (never for a partner payer); the estimate email says a card can be kept on the page until one is.

**Consequences.** Routes `GET /service/jobs/{id}/card`, `POST …/card-session`, `…/card-link`, `…/charge` (re-run `scripts/wire-service-estimate-routes.ps1`); `.\deploy.ps1 sundial-service-estimate`, `sundial-service-public`, `sundial-auth-proxy` (the action table). Portal: `JobCardOnFileCard` on the job page, the invoice card's charge controls shown to Admins only. Tests: estimate suite +1 (the whole office flow incl. the Manager's refusals), public suite (the card step with a job), access +1, portal card 3, invoice card mocks the level. Runbook: `docs/integrations/stripe.md` gained **Going LIVE**.


## D-077: Inbound lead webhooks are unauthenticated by URL secret, tenant-pinned in Secrets Manager (2026-09-29)

**Context.** Harmon has a new lead vendor, The Cool Down ("TCD"), whose website will POST leads to us directly, with no Zapier in between. TCD's system cannot sign a request or send a custom header, so the Aurora doorbell's header token (D-048) and the Twilio / Stripe signatures are not available. Tim had already given TCD the full URL. TCD also wants a daily report of how its leads are progressing.

**Decision.**

1. **The URL is the credential.** `POST /webhooks/leads/{source}/{token}`. The last segment is a long random slug known only to the vendor, stored in Secrets Manager `sundial/lead-webhooks` as `{ "<source>": { "token", "tenant" } }`. It is compared with `constantTimeEquals` (`lib/secure-compare.js`), and never appears in code, the wiring script, the repo or a log. The route is a **path parameter**, so every slug reaches the Lambda: a wrong or missing slug gets a **bare 404 with an empty body**, the same answer as a route that does not exist, and is checked before content type, size or body. A literal resource would have let API Gateway answer "Missing Authentication Token" and confirm the route exists.
2. **The tenant is pinned by the secret, never the request.** `tenant` is a slug resolved to `Sundial_Tenant__c` the way `club.js` does it. A vendor's URL can only ever create records in one tenant.
3. **Blast radius is bounded outside the code as well as inside it.** Stage method throttle 5 rps / burst 10; 16 KB body cap and JSON-only in the Lambda (REST API Gateway cannot cap a body below 10 MB). The worst a leaked slug can do is create Lead records in one tenant, at a throttled rate. The fix is to rotate the slug: the secret is re-read every 5 minutes, so no redeploy is needed.
4. **A lead is created like the portal creates one, and never lost to a picklist.** Status `Lead`, Stage = the first active stage describe allows under Lead (`New`), Customer Type `Solar`, Country `United States`, the vendor's Lead Source, `Lead_Date__c` today in Arizona, no sales rep (Tim's Salesforce alert routes it). Every picklist uses the match-or-skip guard, with the unmatched value recorded in `Outreach_Notes__c`. The payload's `key: value` block goes there too, so it is visible to the setter on the Sales page.
5. **Duplicates are a read before the create, not an upsert.** The same email (or, when there is none, the same phone digits) in the tenant within 30 days returns the existing id with `duplicate: true`. A same-second retry can still double-create. Accepted by Tim; revisit with an external-id upsert if it happens.
6. **The new record's cache row is written by the intake**, through `lib/cache-row.js`. That module is the cache mapper, moved out of `sundial-sf-query` / `sundial-cache-sync` now that there is a third consumer. Only the intake uses it for now; `lib/cache-row.test.js` asserts it maps a fixture record exactly as sf-query's copy does, until those two are switched over.
7. **The vendor's report is the same Lambda on a schedule.** EventBridge `{ "report": "tcd" }` at `cron(0 13 * * ? *)` (6:00 AM Arizona, a fixed UTC−7). It is a cumulative cohort CSV built from live SOQL and is **sent even with zero rows**, so a missing email always means a failure. `dryRun` returns the CSV without sending it. Test records (`Last_Name__c` / `Name` starting `ZZ`) never leave in it. The rule is created DISABLED and switched on only by the prod-deploy "y" in the wiring script. "Appointment Disposition" uses the existing `Appointment_Outcome__c` rather than a new field.

**Consequences.** New Lambda `sundial-lead-intake`, `scripts/wire-lead-intake.ps1`, the secret `sundial/lead-webhooks`, the `Contact_Disposition__c` picklist on Customer (Tim, created 2026-09-29), and the runbook `docs/integrations/tcd-leads.md`. A second vendor is a `LEAD_SOURCES` entry, a secret key and a route. `sundial-sf-query` now exports its mapper functions (no behaviour change) so the drift test can reach them.


## D-078: Primary-tenant rule — single-credential integrations and un-keyed fallbacks serve the primary tenant only (2026-09-29)

**Context.** A second tenant — `conops-demo`, a marketing demo with fake data used only by Constructive Operations' own team — is about to be added on the SAME deployed Lambdas, the same Salesforce org and the same Supabase project as Harmon. The records are already kept apart: every read and write is scoped by `Client__c` (D-034, D-035, D-064), and the study that preceded this decision found no path by which one tenant reads another's records. What is NOT kept apart is everything around the records. Harmon predates per-tenant configuration, so each integration has one credential and each fallback one value, and all of them are Harmon's: the one Acumatica login (D-058 — "a pointer, not a tenant"), the one Aurora account and design-request mailbox, the one Retell agent / caller-id number / billing ledger, the shared texting line whose replies route to `defaultTenant`, the flat-secret fallbacks in `lib/stripe.js` and `club.js`, and three per-Lambda values — `PORTAL_BASE_URL` (D-053), `SERVICE_PUBLIC_BASE_URL`, `SERVICE_BRAND_NAME`. With a second tenant on those Lambdas, a button pressed in the demo would create a real customer, project, budget line or purchase order in Harmon's ERP, a project in Harmon's Aurora, a real phone call on Harmon's Retell agent; a demo text would go out from Harmon's line and the reply would ring Harmon's office; and a demo user's invite, a demo customer's estimate and an "on my way" text would carry Harmon's portal address and Harmon's name. Separately, one Supabase project means one login per email address, while `resolveIdentity` picks the user record by `Supabase_User_Id__c` with `LIMIT 1` — the same login linked in two tenants lands in either, request by request.

**Decision.**

1. **The rule.** Every single-credential integration and every un-keyed fallback belongs to the **primary tenant** and nobody else. Any other tenant gets an integration only by being named explicitly — its own per-slug entry in a secret, or its slug in that integration's allowlist — and otherwise gets a clean refusal or "not configured". Never the primary tenant's credentials, phone line, company name or portal address. A missing slug is never the primary tenant: every check fails closed.
2. **The primary tenant is named by slug, with a literal default** (`lib/tenant-guard.js`): `SUNDIAL_PRIMARY_TENANT`, default `harmon` — the same shape as `SUNDIAL_TENANT_SLUG || "harmon"` in `sundial-aurora-inbound` (D-049). The slug is already on every identity and every record read (`Client__r.Name`), so the check needs no lookup, and the deployed Lambdas need no new configuration to keep behaving as they do. `integrationEnabled(name, slug)` is true for the primary tenant, else only when the slug is listed in **`SUNDIAL_<NAME>_TENANTS`** (comma-separated, per Lambda).
3. **The single-credential integrations are guarded** with `403 { error: "integration_not_enabled", code: "INTEGRATION_NOT_ENABLED", message: "<Name> isn't enabled for this account." }`, right after identity is resolved and before any Salesforce read or write or external call: `sundial-acumatica-push` (`acumatica`); `sundial-acumatica-budget-push` on both HTTP routes — the push and `attributes-sync` — and again in its worker, which is the only thing that runs the commission-PO stage (`acumatica`; a worker payload with no slug is an operator's direct invoke and runs as before); `sundial-aurora-push` (`aurora`). `sundial-welcome-call` (`welcome_call`) has no caller — a Salesforce Flow fires it — so it reads the record's tenant slug on the SAME SELECT it already makes and skips a record whose tenant is not enabled, before the eligibility guard, without calling Retell and without writing to the record. NOT guarded, on purpose: `sundial-budget` (the recalc stays available to a demo), `sundial-aurora-webhook` / `sundial-aurora-inbound` and `sundial-lead-intake` (inbound, already pinned to one tenant), the Retell webhook and orphan-match (they act on calls already placed).
4. **The shared texting line is fenced** (`lib/sms-send.js` `fromNumberFor`): a tenant sends from `tenantNumbers[slug]`; the shared `fromNumber` may be used by the primary tenant **and** by `defaultTenant` when the secret / `SMS_DEFAULT_TENANT` names one (the tenant replies are routed to — in production the same tenant). Either match is enough, so a mis-set `defaultTenant` can add a sender but can never switch off the primary tenant's texting *(revised 2026-09-30; the first draft made `defaultTenant` the sole owner)*. Everyone else gets no number, which every caller already handles as "texting isn't set up". Inbound routing is unchanged.
5. **The flat secret shapes are the primary tenant's.** `stripeConfigFor` serves a top-level `{ secretKey }` to the primary tenant only; `clubConfigFor` treats a secret with no `tenants` key the same way, which also fences the SolarFax credentials and the team inbox (`lib/solarfacts.js` is only ever fed that entry). Production already uses the `tenants` shape in both secrets, so nothing moves.
6. **A tenant's addresses and name are its own.** `sundial/brand` gains two optional https-only keys per tenant — **`portalUrl`** (the portal's origin: invite, password-reset and @-mention links) and **`publicUrl`** (the origin of the customer-facing pages: estimate, report, pay and Service Club links; defaults to `portalUrl`) — read from the tenant's own block only, never inherited from `default`. `mergeBrand`'s `SERVICE_BRAND_NAME` fallback now applies to the primary tenant only. `lib/tenant-settings.js` is the resolver: the primary tenant gets exactly the value its Lambda computed before (handed in by the caller; the brand secret is not read for it), any other tenant gets its block's value or null. Converted: `lib/auth-email.js`, `sundial-user-admin` (invite, resend), `sundial-auth-proxy` (forgot password), `sundial-comment-notify`, `sundial-service-estimate` (estimate / invoice / report / card links, Stripe return URLs, the club's join / booking / manage links), `sundial-service-public` (Checkout return URLs and the name on Stripe's page), `sundial-service-board` (appointment emails, the "on my way" text). With no address configured: a link that must be sent is refused with **`PORTAL_URL_NOT_CONFIGURED`** (invite, resend, card session, card link); a best-effort message goes without the link (@-mention email) or is recorded unsent with the reason (estimate, report), as its surrounding code already did for an unset env var. Password-mode user creation needs no address.
7. **Forgot password resolves the tenant only when it has to.** `POST /auth/forgot` is public and tenant-blind. A request whose `Origin` is the primary tenant's portal is handled exactly as before. Any other request reads the login's `Sundial_User__c` (`Client__r.Name`; an active record first, then the oldest) after Supabase has found the login, and a person positively identified as another tenant's user is linked to that tenant's portal — or gets nothing when that tenant has no `portalUrl`. The answer is the same `200` either way. *Revised 2026-09-30 so the primary tenant's reliability wins:* the `Origin` counts as the primary portal when it equals `PORTAL_BASE_URL` **or** the in-code default address; the lookup is retried once, and a lookup that still fails, a login with no user record and a user record with no tenant all get the **primary** link — exactly what the route sent before this decision — instead of nothing; and without `EMAIL_FROM` every origin gets Supabase's own reset email with the primary redirect, as before (that degraded mode cannot carry a per-tenant link; SES is what gives other tenants their own).
8. **One email = one login = one tenant.** `POST /admin/users` refuses to reuse an "already registered" login that is linked to a `Sundial_User__c` in a different tenant: `409 { error: "email_in_use", code: "EMAIL_IN_USE_OTHER_TENANT" }`. Same-tenant reuse (the retry after a partial failure) is unchanged. *Added 2026-09-30:* the resend-invite path runs the same check before it re-points a record's `Supabase_User_Id__c` at a different login; a user record with no tenant (`Client__c = null`) never counts as "another tenant"; and a **non-primary** tenant is refused up front — on create and on resend, before any login is minted or email sent — when another tenant already has a user record with that email, which closes the pending-invite gap from that side. The primary tenant's create path is deliberately untouched (no new query).
9. **`GET /auth/me` returns `tenant.slug`** next to `tenant.clientId`, so a portal build can check that the person who signed in belongs to its tenant. A label, never an isolation key (D-035 stands).
10. **The primary tenant pays nothing.** On its paths there is no new Secrets Manager read, no new Salesforce query and no new response. The exceptions are deliberate and narrow: the welcome-call SELECT carries one more column; the user-admin reuse path (a rare retry) makes one more query, which is what item 8 is — and so does a resend-invite that has to re-point the record at a different login (rarer still; an ordinary resend makes none); `sundial-comment-notify` reads two more columns on the label row it already reads, and, when that row is missing, one `sundial_user_cache` row per warm container to learn the tenant's slug.

**What this does NOT solve** (recorded so nobody assumes it): the **CORS allowlist** is still hardcoded in six places (`lib/http.js` and five Lambdas) — a `*.vercel.app` origin works today, a custom demo domain does not until it is added by hand (2026-09-30: `https://sundial.constructiveoperations.com`, the demo portal, was added to all six; `lib/http.test.js` pins them); the tenants **share one Supabase project** (one `auth.users`, Realtime broadcast channels that are not private, and a login that works at either portal until the frontend checks `tenant.slug`); **picklists and the field manifest are org-wide**; **auto-number sequences are shared** (demo estimates and jobs consume `EST-` / `SVC-` numbers); **Salesforce Flows, alerts and the D-019 mirror are not tenant-filtered by this change** — they must be checked in the org; the S3 bucket and prefix carry no tenant segment (D-033); `EMAIL_FROM` / `EMAIL_REPLY_TO`, the timezone, the shop location and the reminder hour remain one value per Lambda. Known gaps inside the rule itself: an email with a PENDING (never accepted) invite in another tenant is re-issued by Supabase rather than refused, so item 8's login check does not catch it — closed 2026-09-30 for a non-primary caller (the email check in item 8), still open when the **primary** tenant invites an address that has an unaccepted invite elsewhere, because its create path is left untouched; a reset asked for from the primary tenant's own login page links to the primary portal whoever asks, and so does any reset whose tenant lookup fails or finds no user record (item 7); **`sundial-aurora-inbound`** finds the customer by Aurora project id with no `Client__c` filter and names its tenant with its own knob (`SUNDIAL_TENANT_SLUG`), not `SUNDIAL_PRIMARY_TENANT`; the **Supabase-native email fallback** (a Lambda with no `EMAIL_FROM`) links to the project's Site URL unless the tenant's portal address is in Supabase's redirect allowlist, whatever `redirectTo` we pass; the **Google Maps key is shared** by every tenant (billing only — it reaches no tenant's data); the brand secret's `default` block is still merged into every tenant (keep it to shared, non-identifying values such as `accentColor`); `lib/notify.js` `absoluteUrl()` still builds on the primary address (nothing calls it — notification URLs are relative portal paths).

**Consequences.** New `lib/tenant-guard.js`, `lib/tenant-settings.js` (+ tests); changed `lib/brand.js`, `lib/sms-send.js`, `lib/stripe.js`, `lib/auth-email.js` and eleven Lambdas — `.\deploy.ps1` `sundial-acumatica-budget-push`, `sundial-acumatica-push`, `sundial-aurora-push`, `sundial-auth-proxy`, `sundial-comment-notify`, `sundial-service-board`, `sundial-service-estimate`, `sundial-service-public`, `sundial-sms`, `sundial-user-admin`, `sundial-welcome-call` (every function whose bundle includes a changed file, from the esbuild metafiles). No Salesforce package, no SQL, no new route, no env var required for Harmon. New error codes `INTEGRATION_NOT_ENABLED`, `PORTAL_URL_NOT_CONFIGURED`, `EMAIL_IN_USE_OTHER_TENANT`. A second tenant is configuration: a `Sundial_Tenant__c`, a `sundial/brand` block with `companyName` + `portalUrl`, and — only for what it should have — `sundial/twilio.tenantNumbers[slug]`, `sundial/stripe.tenants[slug]`, `sundial/service-club.tenants[slug]`; `SUNDIAL_<NAME>_TENANTS` only if it should ever share the primary tenant's Acumatica, Aurora or Retell. Suite 1181 (was 1113); 1190 after the 2026-09-30 review fixes. **The slug is now load-bearing.** Until this decision `tenantSlug` (`Sundial_Tenant__c.Name`) was a human label only. It still plays no part in record isolation — that is `Client__c` / `tenantId` (D-035) — but it now decides which integrations, fallbacks, secret blocks and addresses a tenant gets. Renaming a tenant's `Sundial_Tenant__c.Name` therefore silently disables its integrations: a renamed primary tenant stops being the primary tenant (Acumatica, Aurora, the welcome call, the shared texting line, `SERVICE_BRAND_NAME` and the env-var addresses all go quiet) and any tenant loses its per-slug blocks in `sundial/brand`, `sundial/stripe`, `sundial/twilio` and `sundial/service-club`. **Never rename a tenant without, in the same change, setting `SUNDIAL_PRIMARY_TENANT` on every Lambda (for the primary tenant) and re-keying the per-slug secret blocks.** D-025's "Supabase project forked per client" and the per-tenant S3 prefix in `docs/multi-client-deployment.md` describe a design that was not built; that doc now opens with what the code does.

## D-079: Cache freshness is the sync job's health, not a per-row TTL (2026-10-05)

**Context.** Harmon reported the Sales list "takes forever". The list read (`sundial-sf-query`) trusted a cache row only if `is_stale` was false AND `last_synced_at` was under 10 minutes old (`CACHE_TTL_MS`), and re-fetched every other row on the page from Salesforce by Id (200 per SOQL, 5 at a time) before answering. `sundial-cache-sync` was on no schedule, so nothing but a read or a portal write ever renewed `last_synced_at`. The Sales page downloads the whole customer object (~39,300 rows, eight 5,000-row pages fired together), so the first load after any 10-minute quiet gap re-fetched all of it: ~197 SOQL and ~39k upserts. Measured from CloudWatch, 2026-09-21 → 10-05 (2,975 customer pages): 44% of pages were refetch-bound at **11.9 s p50 / 16.8 s p90**, 37 at ≥ 25 s, the worst at the **30 s timeout** (a failed page); cache-only pages 3.3 s p50. On 2026-10-05 every one of the 39,316 rows carried the same `last_synced_at`, so the next load was certain to refetch them all. About 2,300 SOQL a day went to this for the customer list alone. On top, each page was ~3.8 MB of JSON (767 bytes/row) for a table that renders a dozen columns, uncompressed.

**Decision.**

1. **The cache is authoritative while the incremental sync is healthy for the object.** `sundial-sf-query` reads the latest ok incremental run for the object from `public.cache_sync_runs` once per request (memoised 60 s per warm container). Healthy = finished within **3 × the interval that run recorded** (`expected_interval_s`), or within `CACHE_SYNC_HEALTHY_MS` (default 15 min) for a run with no interval. Healthy → a row is fresh iff `is_stale` is not true; the list read then only re-fetches rows something explicitly flagged. One function (`freshness.js`) serves the list read and the single-record cache read.
2. **Fallback, exactly the old rule.** No run, an old run, a failed run, the table missing or the lookup erroring → `is_stale` false AND `last_synced_at` within `CACHE_TTL_MS` (default 10 min, now env-overridable). A dead schedule degrades to slow-but-correct, never to stale-and-silent. Each request logs one line naming the rule (`{"freshness":"sync"|"ttl", …}`) with the stale count, SOQL count and refetch time.
3. **The sync runs on two schedules** (`scripts/wire-cache-sync-schedule.ps1`): `rate(5 minutes)` for customer, solar, job, estimate, servicecall, serviceinvoice; `rate(30 minutes)` for roofing, po, user, pricebookitem, serviceline, servicepayment, serviceplan, membership. Each rule passes `{ objects, intervalMinutes }`; the interval is written on every run row so each object is judged by its own schedule. Every run writes one `cache_sync_runs` row per object, ok or not (14-day retention, pruned by the Lambda). A zero-change run is one SOQL per object and no cache write. Daily cost when nothing changes: 6 × 288 + 8 × 48 ≈ **2,112 SOQL** (vs ≈ 2,300 a day for the customer list's refetches alone before).
4. **Cross-object formula columns are covered by the sync's query, not by the clock.** A formula changing value does not move the child's `SystemModstamp`, so the incremental WHERE also takes rows whose parent changed — `(SystemModstamp > wm OR Estimate__r.SystemModstamp > wm)` — with the parents derived from the describe's `calculatedFormula` (`lib/formula-parents.js`, every hop of a multi-hop reference). The watermark includes the parents' modstamps and never moves backwards. `scripts/check-cache-formula-coverage.mjs` exits 1 on a cached column the sync cannot keep fresh (TODAY()/NOW(), `$` globals, polymorphic lookups). On 2026-10-05: job `estimate_*` ×4 via `Estimate__r`, customer/solar `sales_rep_name` via `Sales_Rep__r`; nothing uncoverable. Without this, the Jobs list would have shown an estimate's old total indefinitely — the estimate Lambda flags only the estimate's cache row.
5. **`?fields=list` returns the narrow list row.** `LIST_PROJECTION` in `sundial-sf-query` lists, per object, the columns the harmon-crm list screens read (traced through tables, boards, filters, sorts and helpers; the evidence lives in `list-projection.test.js`). It narrows the SELECT and the response, after the access projection, so it can only remove. Without it, the response is unchanged. `pricebookitem` has no projection on purpose: `PriceBookItemModal` edits the list row and saves every field back. Customer: 767 → 391 bytes/row.
6. **Compression is API Gateway's** (content encoding, minimum 1 KB) — no Lambda change; the Lambda returns plain JSON and never sets `isBase64Encoded`. Customer 767 → 77 bytes/row gzipped, 40 with `?fields=list`: a Sales load goes from ~30 MB to ~1.6 MB.

**What this does NOT solve.** **Lag:** a change made directly in Salesforce (DataLoader, a Flow, an admin) reaches the portal within one interval — ≤ 5 min hot, ≤ 30 min cold — where the old TTL caught a viewed row within 10. Portal writes are unaffected (write-through / `markStale`). **Deletes** still do not propagate on the sync path; `mode: "reconcile"` stays manual. **A new record created by `POST /sf/customer`** still writes no cache row and appears with the next sync run (as before). **Commit lag:** a Salesforce transaction that commits after the sync read past its `SystemModstamp` can be skipped by the `>` cursor — true before this decision too, but no longer papered over by a 10-minute re-read; a periodic full resync is the remedy if it is ever seen. **Formula columns the script calls uncoverable** would go stale under the healthy rule; there are none today, and the script must be re-run when a formula column joins a cache table. The Sales page still downloads all ~39k rows; server-side paging/virtualisation (TASKS.md) is the next step if it is still slow.

**Consequences.** New `lambdas/sundial-sf-query/freshness.js`, `lib/formula-parents.js`, `sql/sundial_cache_sync_runs.sql`, `scripts/wire-cache-sync-schedule.ps1`, `scripts/check-cache-formula-coverage.mjs` (+ `freshness.test.js`, `list-projection.test.js`, `sync-runs.test.js`, `lib/formula-parents.test.js`). Changed `sundial-sf-query` (freshness rule, `?fields=list`, the log line) and `sundial-cache-sync` (run rows, `objects` / `intervalMinutes`, parent-modstamp OR, `OBJECT_ALLOWLIST` exported for the script). Deploy order: SQL → `sundial-cache-sync` → `sundial-sf-query` → the wiring script → API Gateway compression; the harmon-crm branch that sends `?fields=list` merges only **after** `sundial-sf-query` is deployed (before then the backend ignores the parameter, so the order is about getting the benefit, not about breakage). New env vars, all optional: `CACHE_TTL_MS`, `CACHE_SYNC_HEALTHY_MS` on `sundial-sf-query`.

## D-080: The Sales page asks the server for counts and pages instead of downloading the customer object (2026-10-05)

**Context.** After D-079 a 5,000-row customer page is 0.9–2.3 s warm and 186 KB on the wire, but the Sales page still downloads the whole object (~39k rows, eight pages, ~8 s) because every feature on it is derived in the browser from the full set: the status tabs' count badges, the Stage / Rep / Source options for the active status, "hide empty" and the stage columns of the board, the 500-row newest-first table, the exclusion of Service-only customers (2026-09-28). Target after this and the portal change (Prompt 3): first paint under 2 s.

**Decision.**

1. **`GET /sf/customer/pipeline`** answers the header in one call from `public.sundial_customer_pipeline(p_client_sf_id, p_filters, p_narrow)`: `by_status`, `by_stage` per status, `reps` and `sources` per status as **tuples** (`[id, name, n]`, `[source, n]` — the object form measured 33.7 KB on Harmon's data, tuples 18.3 KB, ≈4 KB gzipped). ~47 ms over the whole tenant. Customer only.
2. **The function is the service role's alone.** `SECURITY DEFINER` reads the cache with its owner's rights, past the browser-role revokes on the cache tables; Postgres grants EXECUTE on a new function to PUBLIC, which anon and authenticated inherit. So EXECUTE is revoked from **PUBLIC**, anon and authenticated and granted to service_role — otherwise any signed-in browser could call `/rest/v1/rpc/sundial_customer_pipeline` with any tenant's id. Static SQL; unknown filter keys raise.
3. **Two filters, kept apart.** `p_filters` is the ACCESS row filter, built by the Lambda from `lib/access.js` (`enforce.cache` minus the tenant — equalities on `sales_rep_sf_id` / `dealer_sf_id` only); anything the function cannot apply (an OR group, another column) is a 403 in the Lambda and an exception in the function — never a wider count. `p_narrow` is the CALLER's `f[stage|sales_rep_name|lead_source]` (any-of, blank), so the board's column counts follow the Rep / Source pickers; the portal calls once without it (tabs, options) and once with it (board counts). Same identity and enforce path as the list: a scope the list 403s is 403 here.
4. **⚠️ The Service exclusion is `customer_type IS DISTINCT FROM 'Service'`, never `<>` / `neq`.** 29,749 of Harmon's 39,216 customers have a NULL `customer_type`; `NULL <> 'Service'` is NULL and a WHERE drops it. Measured 2026-10-05 through PostgREST: `neq` returned **21** rows where the answer is **29,770**. The list's `not[]` is null-safe for the same reason (`or(col.is.null,col.neq."v")`). Both places carry this in their code comments; do not "simplify" either.
5. **The list endpoint generalises its filter.** `f[<cacheColumn>]=<value>`, repeatable: different columns AND, the same column repeated is **any of**, an **empty value is blank** (so the board's *Other* column — blank stage or a stage not valid for the status — is one request). `not[<cacheColumn>]=<value>` is the only negative form, exact and null-safe. `sort=<column>:<dir>` from a per-object allowlist (customer: `created_date`, `name`, `last_name`, `status`, `stage`, `sales_rep_name`, `lead_source`, `call_attempts`; others `created_date`), NULLS LAST, `sf_id` tie-breaker. Unknown column → `400 INVALID_FILTER_FIELD` naming it; the tenant / access columns are ignored, never honoured. `total` stays exact (same builder as the page); `?fields=list` applies; `?q=` takes the same narrowing so a search inside a status stays server-side; the live cold-cache path gets typed SOQL. `?field/value` is unchanged.
6. **⚠️ Repeated keys are read from `multiValueQueryStringParameters`.** API Gateway's REST proxy event keeps only the LAST value of a repeated key in `queryStringParameters`; reading that alone turns `f[stage]=A&f[stage]=B` into `B` — a silently narrower answer, not an error. `readMulti()` in `caller-filters.js` reads the multi-value map first. Do not "simplify" it to `qs`.
7. **An empty filtered page is not a cold cache.** The list read used to treat "zero rows" as "nothing cached yet" and go live to Salesforce. With `f[]` an empty answer is ordinary (an empty board column), so under caller filters the cache counts as cold only when the tenant has no rows for the object at all (one head-only probe, on an empty filtered page only).
8. **Two OR groups are ANDed.** Checked against the live cache before relying on it: two separate `.or()` groups returned 7,667, the same as the SQL truth and as one wrapped `and(...)`. Quoted values were checked live too (`Clean Energy Experts "B"`, `R.E. Leads`, commas, parentheses, a backslash).
9. **Indexes** `(client_sf_id, status, stage)` and `(client_sf_id, status, created_date desc nulls last, sf_id)` on the customer cache (`sql/2026-10-05_sales_pipeline_indexes.sql`).

**What this does NOT solve.** The pipeline counts what the cache holds (D-079 keeps it current; a row flagged `is_stale` is counted with its cached values until the next read or sync). Only `customer` has a pipeline. The account's Lambda concurrency quota is **1000** (raised 2026-08-18; re-verified live 2026-10-05 — 7-day peak 25, 0 throttles — after the first draft of this ADR wrongly said 10, copied from a stale note in `docs/api-endpoints.md`): throttling is not a constraint, but the portal should still load as pipeline + one page for speed and fetch board columns with a modest parallel cap. Nothing changes in the portal until Prompt 3.

**Consequences.** New `lambdas/sundial-sf-query/caller-filters.js`, `sql/sundial_customer_pipeline.sql` (+ `sql/sundial_customer_pipeline.test.js`, run against real Postgres via PGlite — new devDependency `@electric-sql/pglite`), `sql/2026-10-05_sales_pipeline_indexes.sql`, `scripts/wire-sales-pipeline-route.ps1`; changed `sundial-sf-query` (route, `handlePipelineRead`, the list / search / cold paths). Tests: SQL 12, caller-filters 18, handler 15; suite 1347. Deploy: the two SQL files → `.\deploy.ps1 sundial-sf-query` → the wiring script; the portal follows in Prompt 3. No env var, no Salesforce change.

**Amendment 1 (2026-10-06): solar is the second pipeline, and the Dashboard's stats ride on it.** Same decision, second object — the Solar Projects page and the Dashboard each downloaded all ~4,500 solar records to count and sum them.

1. **A registry, not a second copy.** `PIPELINE_OBJECTS` became `PIPELINE` in `sundial-sf-query`: per object the SQL function, its narrowing columns, any extra arguments and the response shape. The access filter, the 403s and the log line are shared. `PIPELINE_UNSUPPORTED` now means "not in the registry". Customer's response is unchanged.
2. **`sundial_solar_pipeline(p_client_sf_id, p_filters, p_narrow, p_terminal_terms, p_not_terminal)`** returns `by_stage {stage: n}` (no status level — the Solar page has no Status tabs), `pms` / `reps` as `[value, n]` tuples, and **`stats`**: `total_projects`, `in_progress`, `contract_total` (Σ `contract_amount`), `system_size_kw_total` (Σ `system_size`, the column the Dashboard summed — `system_size_kw` is empty on every Harmon row), `recent` (6 newest by `last_synced_at`). The same security as point 2 above; narrowing `f[stage|project_manager|sales_rep_name]`. **Counts and stats cover the same rows** — access filter AND narrowing — so a rep's Dashboard is the rep's book.
3. **⚠️ The Dashboard's "Active Projects" rule changes, on purpose.** The old `isTerminalStage()` (harmon-crm `DashboardPage.tsx`) was a case-insensitive substring match on `complete`, `cancel`, `pto`, `closed`. **Archive** — 2,913 of Harmon's 4,523 projects — matched none of them and counted as in progress; **Billing Complete - Pending Closeout** (34, still open work) matched "complete" and counted as done. Tim, 2026-10-06: add `archive`, and keep Billing Complete active. The rule's one home is `TERMINAL_STAGE_TERMS` + `NOT_TERMINAL_STAGES` (exact-stage exceptions) in `sundial-sf-query`, passed to the SQL as parameters; the portal never re-derives it. **On deploy (with Prompt B), Harmon's Dashboard "Active Projects" drops from 3,300 to 421.** Parity, measured live 2026-10-06 19:05 UTC: the function's rule with the OLD list gives 3,300 — the browser rule's own count — and the new list 421 (second tenant 44 → 43: "Request to Archive" now finished, "Billing Complete" now active). The planning estimate ("~2,420 → ~500") was an arithmetic error, corrected before the build.
4. **Solar sort allowlist** — one key per `ProjectsTable` header, mapped from the columns each header reads: `project_name`, `customer_name`, `address`, `harmon_job_number`, `contract_type`, `stage`, `system_size` (numeric), `authority_having_jurisdiction`, `utility_company`, `project_manager`, `sales_rep_name` (+ `created_date`). `parseSort` gains **composite keys** (`SORT_COMPOSITE`): `customer_name` = `first_name`, `last_name`, each NULLS LAST, then `sf_id`; on the cold SOQL path a composite is all-or-nothing. **Known approximation:** the table shows "first last, else snapshot"; the 267 projects with only a last name sort at the end, not among the names. An exact sort needs a stored generated column in the cache — deferred until someone notices.
5. **One index** `(client_sf_id, stage, created_date desc nulls last, sf_id)` (`sql/2026-10-06_solar_pipeline_indexes.sql`) for a board column in default order; none for the GROUP BY (a 4.5k-row sequential scan is the right plan) and none per sort column (a sort covers one stage's rows at most). Measured in the file.
6. **No route change.** `/sf/{object}/pipeline` is one API Gateway resource; solar was blocked only by the Lambda's set.

**Consequences.** New `sql/sundial_solar_pipeline.sql` (+ PGlite test, 15), `sql/2026-10-06_solar_pipeline_indexes.sql`; changed `sundial-sf-query` (`PIPELINE`, `TERMINAL_STAGE_TERMS`, `NOT_TERMINAL_STAGES`, composite sort on the cache and cold paths) and `caller-filters.js` (`SORT_ALLOWLIST.solar`, `SORT_COMPOSITE`, `SOLAR_PIPELINE_NARROW_COLUMNS`; `parseSort` returns `columns`). Tests: handler 24, caller-filters 23; suite 1392. Deploy: the two SQL files → `.\deploy.ps1 sundial-sf-query`; no wiring; the portal follows in Prompt B.

## D-081: The payer is a Customer record (2026-10-07)

**Context.** A service job names its payer twice over: `Bill_To_Type__c` (Customer / Internal Warranty / Manufacturer / Leasing Partner / Other) and `Bill_To_Name__c`, free text. The text was typed by the office or, for the HCP import, read off the job's title (`lib/hcp-bill-to.js`): on 2026-10-07, 414 of Harmon's partner-billed jobs named 13 payers this way ("sunrun" ×212, "SMA" ×66, "Tesla" ×34, "APS" ×31, …) and none of them was a record. So an invoice to SunRun could print the name and nothing else: no address, no contact, nothing the future Acumatica invoice push could key on, and a typo ("Sunrun Inc" ×4) was a different payer. Harmon also asked for its invoice to look like the Housecall Pro invoice it sends today: the company name under the logo (missing: the name printed only when there was no logo), the payer top-left without a label, a meta box with PAYMENT TERMS and AMOUNT DUE, the homeowner under SERVICE ADDRESS when someone else pays, CONTACT US, a services table and a totals box. Tim created six Setup fields for it (describe-confirmed 2026-10-07): `Sundial_Customer__c.Is_Company__c` (checkbox), `Company_Name__c` (text 255), `Warranty_Notes__c` (long text); `Sundial_Service_Job__c.Bill_To_Customer__c` and `Sundial_Service_Invoice__c.Bill_To_Customer__c` (lookups to `Sundial_Customer__c`); `Sundial_Service_Invoice__c.Bill_To_Address__c` (text 255).

**Decision.**

1. **The type stays; the WHO moves to a lookup.** `Bill_To_Type__c` keeps meaning what KIND of payer and keeps driving card-on-file, the hosted-page rule and the report marker. `Bill_To_Customer__c` on the job is the paying customer record (usually a company, but any customer in the tenant may pay, e.g. a landlord): null when the type is `Customer` (the job's own `Sundial_Customer__c` pays), **required for any other type** (`400 BILL_TO_CUSTOMER_REQUIRED`, `field: "Bill_To_Customer__c"`). It must be a customer in the caller's tenant, and an id from another tenant gets the same `400 BILL_TO_CUSTOMER_NOT_FOUND` as one that does not exist. One rule, `lib/bill-to.js` `resolveBillTo`, called by both job write paths: the estimate Lambda's New Job / Create Job (checked BEFORE the customer or estimate is created, so a 400 leaves nothing behind) and `sundial-sf-update` `PATCH /sf/job/{id}` (the job page, judged against the job as it is, in the same write: the dealer-follows-the-rep shape).
2. **`Bill_To_Name__c` is derived.** The server writes it from the paying customer's display name on every write that touches the type or the payer, so every reader that already prints it keeps working. A caller's `Bill_To_Name__c` / `billToName` is dropped and logged once (the estimate Lambda also lists it in `rejectedFields`).
3. **One display-name rule.** `lib/customer-name.js` `customerDisplayName`: `Company_Name__c` when `Is_Company__c` and the name is set, else First + Last, else `Name`. A company's First / Last are its contact (`customerContactName`, the invoice's "Attn:"). Every `Customer_Name_at_Creation__c` the estimate / job / Service Club paths write uses it. The portal mirrors it in TypeScript; both are pinned by `lib/customer-name.fixtures.json`, and the cache's generated `display_name_sort` column is pinned to the same table (PGlite test).
4. **The invoice snapshots the payer at issue.** `Bill_To_Customer__c` (the job's payer, or the job's own customer when the type is Customer), `Bill_To_Name__c` (its display name) and `Bill_To_Address__c` (its site address as one line, else its mailing address). The `-2` reissue re-snapshots; a void never rewrites. A pre-D-081 partner job with only a name still issues, under that name, with a warning.
5. **The invoice document follows Harmon's HCP layout, and the estimate and job report share its frame** (`lib/document-html.js`, `lib/document-pdf.js`, used by both painters of all three): the logo with `brand.companyName` in bold under it; the payer block top-left with no label (name, `Attn:` when a company has a contact, address, `Ref <Billing_Reference__c>`); a bordered meta box top-right (INVOICE, SERVICE DATE, PAYMENT TERMS, DUE DATE, ISSUED, STATUS, then AMOUNT DUE = the balance); SERVICE ADDRESS (the job's snapshot) and CONTACT US (the brand's address / phone / email) under it. **When the homeowner pays, they are the left block and SERVICE ADDRESS is left out, so the same person is never printed twice.** Then an INVOICE heading over the job's Summary of work, a services table under an accent band, and a narrow totals box: Subtotal, discount, Total tax with the jurisdiction (and rate) beneath, Total, Paid to date, Balance due (largest). The footer has the notes, the tagline, "See our Terms & Conditions (url)", the Club link, then on every page `Company | license`, the website and `n of N`. SERVICE DATE is the latest Complete call's `Actual_End__c` on the job (else the job's `First_Scheduled_Start__c`), as a Phoenix-time calendar day. Two new brand keys: `websiteUrl` (https) and `paymentTerms` (a tenant default; "Upon receipt" when blank), not Salesforce fields.
6. **Acumatica readiness, nothing built.** The invoice's `Bill_To_Customer__c` points at the record whose `Acumatica_Customer_ID__c` the future invoice push will use.
7. **Cache** (`sql/2026-10-07_company_customers.sql`): `is_company`, `company_name`, `warranty_notes` on the customer cache, `bill_to_customer_sf_id` on the job and invoice caches, `bill_to_address` on the invoice cache, an index `(client_sf_id, is_company)`. The columns fill themselves (the mapper is column-driven). `company_name` joins customer search (the Bill To picker finds "SunRun") and the customer list projection, and the new columns join the job and invoice projections. **The Customer header sorts by `display_name_sort`**, a `GENERATED ALWAYS … STORED` column computing `customerDisplayName` in SQL: PostgREST orders by a column, not an expression, and no Salesforce field maps to it, so no writer ever names it.

**What this does NOT solve.** **A payer's rename does not flow back** (accepted, Tim, 2026-10-07): a job's derived name refreshes the next time that job's Bill To is saved; an issued invoice keeps the name it was issued with, by design. **The "Attn:" line is read live** from the payer at render time (name and address are frozen; the contact is not), and printed only when that read succeeds. **The cold-cache SOQL path cannot sort by `display_name_sort`** (not a Salesforce field) and falls back to the default order, as it does for an unsortable type. **Collation:** Supabase sorts by en_US, so a mixed-case name ("APS" / "Ann") orders the way the browser would; the PGlite test uses C collation and avoids such pairs. **The backfill matches exact names only**: "sunrun" and "Sunrun Inc" are two names; the office decides which company each is. The job report's SERVICE DATE is supported by the model but not yet passed by `report.js` / the public page.

**Consequences.** New `lib/customer-name.js` (+ fixtures), `lib/bill-to.js`, `lib/bill-to-backfill.js`, `lib/document-html.js`, `lib/document-pdf.js`, `sql/2026-10-07_company_customers.sql`, `scripts/backfill-bill-to-customers.mjs`, with tests (`customer-name`, `bill-to`, `bill-to-backfill`, `invoice-document`, the SQL on PGlite, sf-update and estimate-Lambda route tests). Changed `lib/estimate-document.js`, `lib/estimate-pdf.js`, `lib/job-report-document.js`, `lib/job-report-pdf.js`, `lib/brand.js`, `sundial-service-estimate` (`index.js`, `invoice.js`, `customer.js`, `club.js`), `sundial-sf-update`, `sundial-sf-query`. Deploy: the SQL → `.\deploy.ps1` `sundial-sf-query`, `sundial-sf-update`, `sundial-service-estimate`, `sundial-service-public` (it bundles the document code) → full syncs of customer, job and serviceinvoice → the backfill (dry run, create the companies, `--apply`). `sundial-cache-sync` is unchanged. The portal (harmon-crm Prompt 2) adds the Bill To picker and the TypeScript `customerDisplayName`. `sundial/brand` → `harmon.companyName` must read "Harmon Electric" (it read "Harmon Service" on 2026-10-07).

**Amendment 1 (2026-10-07, later) — companies are created, and converted, from the portal.** The Service popups' customer block takes `isCompany` + `companyName` (required for a company; first / last become its optional contact; `Name` = the company name, because the tech app and Salesforce read `Name`), the Sales New Customer popup sends the same three fields through `POST /sf/customer`, and an existing record is converted in place by ticking `Is_Company__c` on the customer page (both the Service page's first tab and, once the sheet rows are added, the Sales page). `Warranty_Notes__c` is an intake question (`warrantyNotes`, free text, after the inverter) and a highlight in the Service customer header. The portal's `src/lib/customer-name.ts` replaces both of its old name helpers and runs a copy of `lib/customer-name.fixtures.json`; the tech app's customer list uses `customerDisplayName` too. **Not solved:** a record converted in place keeps its old `Name` (only the display name changes) — every Sundial surface reads the display name, Salesforce list views still show `Name`. The "New company…" link under the Bill To picker creates a PLAIN company through `POST /sf/customer` with `Customer_Type__c: null` (no Service tag → no Service stage, no unassigned alert; the explicit null also skips that route's Solar default) — a payer is not a service lead (Tim, 2026-10-07; pinned in `sundial-sf-update/access.test.js`).

## D-082: Welcome Call writes are serialised per record; a result's status follows precedence; the log is in call-time order (2026-10-07)

**Context.** Production, 2026-10-07: Dora Tolle (`a1P7y00000BOqojEAD`) had two rep-form calls the night of 10-06 — a voicemail (`call_ed9f93cf2772525f274dd174d17`) and a connected, verified call (`call_85dddbbe46a420febc8c31ccaaf`). The 08:15 Phoenix sweep sent orphan-match for both within seconds. CloudWatch: two containers, `e1909751…` 15:15:17.230 → 22.396 UTC (connected → logged Verified) and `ccd211a7…` 15:15:17.605 → 22.300 (voicemail → No Answer) — overlapping almost end to end. Each read the record at its start, merged its own call into `Welcome_Call_Log__c` (written whole) and `Welcome_Call_Status__c`, and wrote back; the voicemail's PATCH landed last and erased the Verified write. The record held only the voicemail entry and No Answer. Zapier loop iterations carry no ordering or non-overlap guarantee, and Retell can deliver two results for one customer seconds apart, so the fix lives in the Lambda. Two further defects the incident exposed: the backfill's "terminal → never change" rule made the outcome depend on processing order (the voicemail could never have been upgraded had it arrived second — but a terminal `Refused` could never be lifted by a later `Verified` either), and the log was ordered by PROCESSING time, so a backfilled call sat above a later one.

**Decision.**

1. **One writer per record.** Every read → merge → write of the status / log — the webhook's result, the rep-form backfill, the match note, the recording correction, and the dialer's "Call placed" and skip notes — goes through `lockedWelcomeCallUpdate` (`lambdas/sundial-welcome-call/writeback.js`): acquire the record's lock (`lib/record-lock.js`, key `welcome-call:<15-char id>`), **re-read the record after acquiring**, merge, write, release. Slow work (the Zapier forward, recording download / copy, the Retell re-read) stays outside the lock.
2. **The primitive is a lock row in Supabase** (`sql/2026-10-07_record_locks.sql`): `public.sundial_record_locks` + `sundial_record_lock_acquire(key, holder, ttl)` (one atomic `INSERT … ON CONFLICT DO UPDATE … WHERE expires_at < now()`) and `sundial_record_lock_release(key, holder)` (removes only the caller's row); RLS on, EXECUTE / table rights revoked from PUBLIC, anon, authenticated, granted to service_role. Not an advisory lock — PostgREST's pooled connections would leak a session lock and end a transaction lock before the Salesforce write. No DynamoDB in this stack. TTL 90 s > the Lambda's 60 s timeout, so an expired lock means a dead holder.
3. **Bounded wait, then refuse.** Up to 30 s with backoff (`WELCOME_CALL_LOCK_WAIT_MS` overrides), then `RecordLockTimeout`: orphan-match **409 `RECORD_LOCKED`** before anything is written and before the holding recording is deleted (the Zap retries the row); the webhook **503 `RECORD_LOCKED`** (a 5xx, because Retell retries 5xx — the existing 500 contract); the dialer throws (the relay retries). Fails closed: if the lock cannot be asked for, nothing is written.
4. **Status precedence replaces terminal-protection.** `Verified` > `Verified - Exceptions` > `Refused` > `Failed - Max Attempts` > `No Answer` > `Calling` > `Queued` > `Not Started` (blank / unknown below all; `format.js` `STATUS_PRECEDENCE`, `resolveStatusPrecedence`). A result sets the status only when it ranks higher; it never downgrades. Applied identically on the webhook and the backfill (the webhook previously wrote its status unconditionally). The attempts ceiling still maps a fifth `No Answer` to `Failed - Max Attempts` first. The entry always states the call's own result, marked `(status kept: <current>)` when the record kept a higher one. Placing a call is not a result: `No Answer` → `Calling` on a retry is unchanged, and `TERMINAL_OR_IN_FLIGHT_STATUSES` still gates the dialer.
5. **The log is in CALL-time order.** A result header now ends `· call_at=<ISO start_timestamp>` and its stamp is the call's time; `insertLogEntryByTime` places the entry above the first item at or before it (items: marker blocks and stamped single lines; legacy lines ordered by their Phoenix stamp). Every call keeps its entry; idempotency stays keyed on `call_id` (now matched as a whole id, so `call_abc` no longer matches `call_abcd`). Capacity trimming still drops whole oldest items, never the new one.

**What this does NOT solve.** A sweep row that keeps losing the lock for 30 s is retried on the next sweep, not sooner. Two writers on one record now take seconds longer instead of racing. Placement / skip / match / correction lines still go on top (they describe now). Entries written before D-082 carry no `call_at` and are placed by their minute stamp, which was the processing time — an old backfilled entry may sit a little out of place until it scrolls off.

**Consequences.** New `lib/record-lock.js`, `sql/2026-10-07_record_locks.sql` (+ PGlite test); changed `sundial-welcome-call` (`writeback.js`, `webhook.js`, `orphanMatch.js`, `placeCall.js`, `format.js`). Tests: the parallel orphan-match and parallel webhook races (both fail with the lock switched off — verified), voicemail-after-success, success-after-voicemail, a later voicemail, lock timeout → 409 / 503 with no write, out-of-order log insertion, the precedence table, the lock library (6) and the SQL (4). Deploy: the SQL, then `.\deploy.ps1 sundial-welcome-call`. Dora repaired by one orphan-match run for the connected call.

## D-082 amendment 1: two answered-but-unsettled statuses, retried like No Answer (2026-10-14)

**Context.** Customer `a1P7y00000BWpPFEA1`, 2026-10-13: `call_c4c6d67630a941afdaf67ae11e1` was answered, the customer said it was a bad time and asked for a callback; `call_f0d27ed3b7b17f5701bcaad22dc` was answered for 17 s and hung up before giving a name — nothing confirmed, nothing mismatched. Both were logged `Verified - Exceptions`, which told the sales team a verification had happened, and (being terminal) ended the retries. Tim added `Callback Requested` and `Call Answered - Incomplete` to the restricted `Welcome_Call_Status__c` picklist (confirmed by describe 2026-10-14) and `incomplete` to the Retell analysis selector.

**Decision.**
1. `callback_requested` → `Callback Requested`; `incomplete` → `Call Answered - Incomplete`.
2. **Safety net:** a CONNECTED call (the existing connection check) whose result is `partial` / `failed`, with every confirmation flag false and `mismatched_items` empty, maps to `Call Answered - Incomplete` — the analysis LLM may keep calling these partial. Any confirmation or any mismatch stays `Verified - Exceptions`.
3. Both are **non-terminal and retryable** (`RETRYABLE_STATUSES` in `format.js`, with `No Answer`): the eligibility guard dials from either, and at attempts ≥ 5 either becomes `Failed - Max Attempts`.
4. Precedence: Verified > Verified - Exceptions > Refused > Failed - Max Attempts > **Callback Requested > Call Answered - Incomplete** > No Answer > Calling > Queued > Not Started. A later voicemail does not erase that someone answered; nothing lowers a Verified.
5. **Describe-guarded** (`fields.js` `hasPicklistValue`): an org without one of the values records `Verified - Exceptions` (the old mapping, still terminal) with a WARN, rather than a PATCH a restricted picklist would reject.
6. Log headers: `Result: Callback Requested — customer asked for <time/day from follow_up_notes>` when the notes name one; `Result: Call Answered - Incomplete (connected m:ss, verification not completed)`.

**Consequences.** `sundial-welcome-call` `format.js`, `fields.js`, `webhook.js`, `orphanMatch.js`; 12 new tests (welcome-call 153). The Salesforce **retry Flow** must select the two new statuses as well as `No Answer`, or those customers are never redialed (the Lambda accepts the call either way). Records already at `Verified` (e.g. `a1P7y00000BWpPFEA1`) need no repair: their earlier `Result: Verified - Exceptions` lines predate the statuses and precedence held the record at Verified.


## D-083 amendment 1 (2026-10-16): existing lines keep their pre-D-083 tax; an invoiced estimate reads its snapshot

**Why.** The RETAIL-always default (Tim, 2026-10-15) re-taxed every material Harmon had left untaxed, on every open estimate and on the read of every invoiced one.

**Decided.**
1. **The old choice is made explicit, once.** `scripts/backfill-line-tax-categories.mjs` makes each blank Material / Product line or price-book item whose `Taxable__c` was off **SOLAR**. A taxed one stays blank (RETAIL). Labor / Fee are never written. ZZ records and archived jobs are never touched. The default rule for NEW lines is unchanged.
2. **An Invoiced estimate's money is its stored totals** (`withStoredTotals`), on the office read, the costing and the hosted / pay page. Only the issue computes live. The invoice's own documents already printed its frozen amounts.
3. **(Same day, later) Sent / Viewed / Approved too.** A shown estimate's money is what the customer was shown, until the office EDITS it: a line, the estimate, the zone, or labor billing. The edit recomputes and re-stores (`recomputeAndStore` `live: true`). Send, approve, Create Job and Recalculate never re-price it. Draft / Declined / Expired compute live.
4. **Ticked materials (`--taxed-lines`).** Before D-083 a ticked line was taxed only with a typed rate. On a non-invoiced estimate that stored no tax, a ticked blank material → SOLAR. One that stored tax stays RETAIL and is listed for the office.

## D-083: Service sales tax comes from Acumatica's own zones, rates and categories — copied exactly, refreshed daily, never guessed (2026-10-15)

**Context.** Until now the estimate's `Tax_Rate__c` / `Tax_Jurisdiction__c` came from a tenant-wide default (`Sundial_Tenant__c.Default_Tax_Rate__c`, 2026-10-05) or was typed by hand, and every line was simply taxable or not. Arizona tax is per city, per county, per category, and it changes on dates — ten rates change on 2026-11-01. Harmon remits through Acumatica, so any rate Sundial charges that Acumatica does not hold is a wrong remittance. The CFO's (Julie's) exports never arrived, so on 2026-10-15 the tables were pulled from Acumatica itself (live tenant "Harmon Electric", GET only): 143 zones (78 retail), 151 taxes, 10 categories.

**Decision.**
1. **Acumatica is copied exactly.** `sundial_tax_zones` / `sundial_tax_rates` (each tax's FULL schedule) / `sundial_tax_categories` in Supabase, service role only (`sql/sundial_tax_zones.sql`). No correction is ever made in Sundial (Tim, 2026-10-15). Seven Acumatica zones are known to under-tax: Sierra Vista, Tombstone, Coolidge, Dewey-Humboldt, GRIC and SRIC carry a city tax no category includes, and Apache Junction carries Pinal County *Contracting*. **The fix is in Acumatica.** The daily refresh is the path, and its drift report keeps the problem visible.
2. **The rule is Acumatica's, not a RETAIL special case:** tax(line) = Σ rates of the taxes in BOTH the zone's ApplicableTaxes AND the line's category's Details, each as of the invoice date (the issue date; an estimate uses today; an invoiced estimate is read at its invoice's issue date). Discount / markup are still shared proportionally before tax.
3. **The zone is never guessed.** The resolver normalizes the city, tries `sundial_tax_zone_aliases` (the CFO's four: Sun City / Sun City West → Maricopa County, Anthem / Laveen → Phoenix), then a retail zone's `city_key` (from `lib/acumatica-tax-zones.js`, now with Yuma and Willcox added). Anything else is `{ matched: false }`.
4. **The job owns the zone.** `Sundial_Service_Job__c.Tax_Zone_Code__c` / `Tax_Zone_Label__c` are stamped at creation from the customer's city. Unresolved leaves both blank, and the job shows "Tax zone needed". **Invoice issue refuses with `400 TAX_ZONE_REQUIRED`** until the office picks a zone (`POST /service/jobs/{id}/tax-zone`, the one write path; the generic job PATCH refuses with `TAX_ZONE_READ_ONLY`). The estimate's rate and jurisdiction are outputs of the job's zone, or of the customer's city before a job exists. The tenant default is no longer read, and `taxRate` / `taxJurisdiction` are no longer accepted on PATCH.
5. **Line categories** (`Sundial_Service_Line__c.Tax_Category__c` and a default on `Sundial_Price_Book_Item__c`): LABSERV, RETAIL, SOLAR, WARRANTY, RESALE — Acumatica's ids.
   - **A stored value is an explicit choice:** the office's, or the item's snapshotted default.
   - **Blank is the default by kind:** Labor / Fee → LABSERV; **Material / Product → RETAIL, always** (Tim, 2026-10-15). SOLAR comes only from a price-book item or an explicit choice.
   - **Warranty:** a job billed to Internal Warranty / Manufacturer makes every line WARRANTY except a Material line explicitly set RETAIL, applied at computation.
   - **RESALE** is never a default.
   - **`Taxable__c` is read-only and derived** (RETAIL = ticked); a `taxable` input is rejected, and exempting a material is a category choice.
   - **Issue freezes** each line's EFFECTIVE category onto the line, and the invoiced estimate ignores the job's Bill To, so a later Bill To change never re-taxes an issued invoice. A void restores what the lines held (from the `invoice_issued` activity row).
6. **Refreshed once a day** by `sundial-cache-sync` `{ task: "taxzones" }` on its own EventBridge rule (5 AM Arizona), logging a `cache_sync_runs` row (`object = 'taxzones'`). Prunes only when the pull is at least half the stored size.
7. **The documents print `<Jurisdiction> (<rate>%)` under Total tax even at $0**, when the zone is known.
8. Single-credential (D-078): the tables are the primary tenant's. Another tenant has none, so it gets no tax and issue is refused, never Harmon's rates.

**Rejected.** (a) Correcting the seven zones in Sundial: Sundial and Acumatica would disagree, and the remittance follows Acumatica. (b) Storing only today's combined rate per zone: wrong for 17 days or wrong after Nov 1. (c) Falling back to the tenant default or the county when a city does not match: a guess is a wrong remittance. (d) A RETAIL-only rule: Acumatica's categories are data, and a category that gains a tax there must start charging here without code.

**Consequences.** New: `lib/tax-zones.js` (+17 tests), `sql/sundial_tax_zones.sql`, `scripts/acumatica-pull-tax.mjs`, `scripts/seed-tax-zones.mjs`, `scripts/wire-tax-zone-refresh.ps1`, `docs/integrations/acumatica-tax.md`. Changed: `totals.js` (per-category tax), `pricebook.js` (categories), the estimate Lambda (stamp, re-tax, two routes, issue refusal), `invoice.js`, `club.js`, `labor.js`, `sundial-service-public`, `sundial-sf-update` (refusal), `sundial-cache-sync` (task), `lib/estimate-document.js` (the $0 tax line), `lib/acumatica-tax-zones.js` (Yuma, Willcox; this also changes the Acumatica customer push). **Setup fields first**: the estimate Lambda SELECTs the new fields. Open jobs created before this have no zone, and each one is picked by hand before it is invoiced.


## D-081 amendment 2 (2026-10-16): the estimate has its own Bill To — copied at creation, then independent; the invoice still snapshots the JOB's

**Context.** Harmon quotes partner work (SunRun, APS, a manufacturer) before there is a job, and the estimate went to the homeowner because only the job knew who pays. Tim added `Bill_To_Type__c` / `Bill_To_Customer__c` / `Bill_To_Name__c` to `Sundial_Estimate__c` (same picklist values as the job's, checked by describe 2026-10-16).

**Decision.**

1. **The job's rule, on the estimate.** `Bill_To_Type__c` = what kind of payer; any type but `Customer` REQUIRES `Bill_To_Customer__c` (`400 BILL_TO_CUSTOMER_REQUIRED | _NOT_FOUND | _INVALID`, the same `lib/bill-to.js` `resolveBillTo`, tenant-scoped); `Bill_To_Name__c` is derived from the payer's display name on every save that touches either field; `billToName` from a caller is rejected. Estimate create (`estimate: { billToType, billToCustomerId }`, checked before the customer exists) and estimate PATCH.
2. **Inheritance, both directions, at creation only.** Create Job from an estimate copies the estimate's Bill To onto the job (unless the request names one). Quick-create (New Job) gives the estimate the job's Bill To. **After that the two are independent — the JOB's Bill To is what the invoice snapshots, unchanged.** (There is no "create an estimate on an existing job" route: every job is born with its one estimate.)
3. **The document shows who pays.** The estimate PDF and hosted page print the invoice's two blocks — the payer top-left (name, "Attn:" contact, address), the homeowner under SERVICE ADDRESS — collapsing to one when the homeowner pays. One builder for both documents: `billToBlocks()` in `lib/estimate-document.js`. The estimate has no address snapshot of its payer, so its block reads the payer record live; the invoice keeps printing its frozen `Bill_To_Address__c`.
4. **Read + cache.** `GET /service/estimates/{id}` returns `billTo: { type, customerId, name }`. `sql/2026-10-16_estimate_bill_to.sql` adds `bill_to_type`, `bill_to_customer_sf_id`, `bill_to_name` to `sundial_estimate_cache` (the describe-driven mapper fills them; no cache-sync change); the estimate list projection carries them; estimate search matches the payer's name.

**What this does NOT do.** The estimate's Bill To does not change tax: the warranty rule (D-083) still follows the job. A payer's rename does not flow back (as D-081).

## D-072 amendment 12 (2026-10-16): one send box for estimates and invoices — email and text, always editable; estimate SMS is real

**Decision.**

1. **Who it goes to** (`lib/send-to.js`, per address): what the office typed (`to` / `toPhone`) → the PAYER (the estimate's own Bill To; for an invoice, the payer frozen at issue) → the document's customer → its snapshot. A `via` (`Email | SMS | Both`) that needs an address the order cannot supply is `400 RECIPIENT_REQUIRED` with `missing: ["email"|"phone"]`; a typed address that is not one is `400 RECIPIENT_INVALID`. Both are decided BEFORE anything is recorded (no version bump, no PDF).
2. **Texts go through `lib/sms-send.js`**, exactly as the job report does: the job's conversation, `sentBy` set. The estimate's pre-Twilio stub ("SMS is not live yet") is gone. An estimate with no job yet texts against its customer (no thread until a job exists). `Both` = email AND text; one failing is reported in `deliveryDetail` and never undoes the other. Responses carry `recipients: { email, phone }` (what was used); the activity row records `via` and the recipients.
3. **Invoice send is the same shape.** The partner-only `to` behaviour is the general one; "enter the partner's email" is gone (the portal always shows the box). A partner's text has no pay link (no customer page) and says the PDF comes by email.
4. **Reads prefill the box.** `GET /service/estimates/{id}`, `GET /service/invoices/{id}` and `GET /service/jobs/{id}/invoice` return `sendDefaults: { email, phone, source: "billTo"|"customer", name }`.

## D-072 amendment 14 (2026-10-19): issuing an invoice never charges a card — money moves only when a payment is created

**Context.** Since amendment 11, `POST /service/jobs/{id}/invoice` took `chargeCard: true` and charged the stored card's balance in the same request, and the portal's Issue invoice row ticked "Charge the card on file now" by default whenever a card was on file. Harmon found invoices charging customers' cards the office had not meant to charge (2026-10-19).

**Decision.** Issuing is a document action, never a money action. The server ignores `chargeCard` on issue (the invoice is issued, `charge: { ok: false, code: "NOT_AT_ISSUE" }`, a warning), the portal's tick is removed, and the only ways money moves on a job are the office's explicit **Charge card** (`POST /service/jobs/{id}/charge` / `POST /service/invoices/{id}/charge`, level-gated), a recorded manual payment, and the customer paying on the hosted page. **Never add an implicit charge to any other action.**

**Consequences.** One less step for the office that wanted the charge (Issue, then Charge card); no surprise charges. The invoice email still carries the pay link.

## D-072 amendment 13 (2026-10-16): a Manager runs billing; what work COSTS stays Admin / Executive

**Decision.**

1. **`service.card.charge` admits Manager** (`ACTION_LEVELS`: Admin / Executive / Manager). Payroll and costing stay Admin / Executive. (There is no "Office" access level: the tenant-wide levels are Executive, Admin and Manager.)
2. **Cost is hidden from anyone without `service.costing.read`** (`lib/cost-gate.js`): the price-book item's `Labor_Cost__c` / `Material_Cost__c` and the line's `Unit_Labor_Cost__c` / `Unit_Material_Cost__c` are REMOVED (not nulled) from every read — `sundial-sf-query` (cache list / search / single, `?full=true`; always on, whatever `ACCESS_MODEL_MODE` says, and a failing access check hides) and the estimate read. Selling prices stay. Lines still snapshot the item's cost on add, whoever adds them.
3. **The write rule, from anyone without `service.costing.write`:** a cost key that arrives BLANK (null, undefined, "") is "not sent" — dropped, the stored cost untouched; a non-blank value is `403 COSTING_FORBIDDEN` naming the field. Never silently ignored. Applies to the estimate Lambda's price-book create / PATCH / new-version and to `sundial-sf-update`'s generic PATCH / POST on `pricebookitem` and `serviceline`. **Why blank is allowed (Tim, 2026-10-16):** today's portal sends both cost fields on every price-book save, blank when the user never saw them — refusing them would block every Manager save until the portal changes; writing them would wipe the cost.
4. **(Same day, later) The estimate's markup is hidden like cost.** `Markup_Type__c` / `Markup_Value__c` / `Markup_Amount__c` / `totals.markupAmount` are removed from every response `sundial-service-estimate` sends a user without `service.costing.read` (one filter in the handler, `stripMarkup`); `markupType` / `markupValue` follow the cost write rule (blank ignored, a value 403) on estimate PATCH and create. The markup is still applied — totals and prices are unchanged. The generic cache read / write of the estimate (`sundial-sf-query` / `sundial-sf-update`) is not gated yet.

## D-081 amendment 3 (2026-10-22): the job's three report dates; any one set makes the job Ready to Bill

**Context.** Harmon tracks three after-the-work steps on a service job — the report uploaded to the partner's portal, the report sent to the customer, the notes reported — and wants a job whose paperwork is done to be in the billing queue without someone remembering to move it. Tim added three Date fields to `Sundial_Service_Job__c` in Setup: `Report_Uploaded_to_Partner_Portal__c`, `Report_Sent_to_Customer__c`, `Notes_Reported__c` (describe-confirmed 2026-10-21).

**Decision.**
1. The office types the dates (the job PATCH, `sundial-sf-update`, accepts each as a date or null). **Sending the job report does NOT stamp `Report_Sent_to_Customer__c`** (Tim, 2026-10-22) — a one-line future switch in TASKS.md.
2. **When one of the three goes from blank to a date and the job's `Status__c` is before `Ready to Bill`** in the org's picklist order (`New … Awaiting Office Review`, `lib/job-status.js` `JOB_STATUS_ORDER`), the same Salesforce update sets `Status__c = Ready to Bill` and `Status_Changed_At__c`; a `job_updated` activity row says `via: "report_date"` (with which dates did it); the cache row is staled with the edit. **Never backwards** — Ready to Bill / Invoiced / Paid / Closed stay. Clearing a date does nothing. A PATCH that sets `Status__c` itself is the office's choice and the rule stands aside. The rule is `readyToBillFromReportDates()` — one function.
3. Cache: `report_uploaded_to_partner_portal`, `report_sent_to_customer`, `notes_reported` (date) on `sundial_service_job_cache` (`sql/2026-10-22_job_report_dates.sql`; mapped by name, not in the list projection).

## D-072 amendment 15 (2026-10-22): the job's status follows its calls on the day too; a call's window is the board's alone; download the estimate PDF before sending; reorder lines; thumbnails for the job's photos

1. **One rule table.** The job-status decisions moved from `settleJobStatus` into `lib/job-status.js` `nextJobStatus(current, trigger, callsAfter, opts)`. The board's `settleJobStatus` and the notify sweep's day-of move are its only callers; they do the write, the activity row and the stale mark. Still exactly one place that DECIDES. The full table is `docs/service-workflows.md` §2a. New today:
   - **day_of** (D-074 amendment 2): Scheduled → In Progress on the call's local day, from the sweep.
   - **cancelled / unscheduled** now also from **In Progress** → Ready to Schedule when no open call remains — or **Awaiting Office Review** when a call on the job is Complete (the work that was done still needs review).
   - **moved**: a job In Progress whose call moved and now has no open call on today → back to **Scheduled**, ONLY if no call on the job has an `Actual_Start__c` (nobody clocked in). A job a tech clocked in on is never undone by a date move — whether the day-of sweep or the clock-in put it In Progress.
2. **A call's window and status are the dispatch board's.** `PATCH /service/calls/{id}` keeps refusing empty dates (`WINDOW_INVALID`; unschedule is its own route, as CLAUDE.md says), and the generic `PATCH /sf/servicecall/{id}` now refuses `Scheduled_Start__c`, `Scheduled_End__c` and `Status__c` (`400 CALL_SCHEDULE_READ_ONLY`, naming the board routes) — it skipped `settleJobStatus` entirely. The portal never used it for those fields.
3. **`GET /service/estimates/{id}/pdf`** renders the estimate as it stands through the send path's own `buildEstimateModel` → PDF painter, watermark `DRAFT` (Draft / template) else `PREVIEW`. Stores nothing, bumps no version, changes no status. Action `service.estimate.write`. **Returned as JSON `{ fileName, contentType, base64 }`** — the REST API has no binary media types (a streamed PDF would arrive mangled, and adding `binaryMediaTypes` is an API-wide change), and a signed URL needs a stored file. An estimate PDF is tens of KB, far under the 6 MB response limit.
4. **`POST /service/estimates/{id}/lines/reorder` `{ lineIds }`** — every line once, else `400 REORDER_INVALID`; writes `Sort_Order__c` 1..n (only lines whose number moves), recomputes nothing (money is order-independent), moves the estimate's SystemModstamp with a same-value write, activity `estimate_updated` with `details.reordered: true`; `409 ESTIMATE_INVOICED` when locked. Every line reader already sorted `Sort_Order__c NULLS LAST, CreatedDate` (the office read, the hosted page, both PDFs, `Version_Log__c[].lines`, the invoice at issue and its PDF / hosted page, the job report receipt) — verified, and pinned by a test that every line query carries that order.
5. **The job page's photos come with thumbnails.** Measured 2026-10-21: `GET /service/jobs/{id}/photos` never presigned anything and lists S3 in well under 3 s even for the 475-photo job; the page was held hostage by the browser downloading the ORIGINALS (1.45 GB for that job). Each photo now carries `thumbUrl` — a JPEG of at most 400 px on the long edge, quality 80 (a 4.7 MB 4032×3024 photo → 34 KB, 1.5 s), at `SUNDIAL/_cache/photo-thumbs/{jobId}/{sha1(key)}-400.jpg` (outside every record's folder: XFiles Pro and Dropbox never see it), `null` until it exists. **Made at upload** (the tech app's and the office's photos/confirm — only when the Lambda has ≥ 1,024 MB, else skipped safely) and by the **backfill**: `POST /service/jobs/{id}/photos/thumbs` in ~20 s rounds (`files.job.upload`), or `scripts/backfill-photo-thumbs.mjs` for every job (HCP photos included). A page load never waits on a thumbnail; originals are never touched. `GET /sf/job/{id}` touches neither S3 nor file metadata (checked — no bug there).

## D-074 amendment 2 (2026-10-22): the sweep also moves a job to In Progress on its day — a status move, not a notification

The 5-minute sweep in `sundial-notify` gains one step that rings nobody: every **Scheduled** job with a **Scheduled** call whose start falls on today's LOCAL date (the tenant's time zone, from `DAY_OF_HOUR`, env var, default 0 = midnight) goes **In Progress** — `nextJobStatus("day_of")`, the board's own rule table — with a `job_updated` activity row (`via: "day_of"`, actor "Sundial") and the job's cache row staled. One move per job however many of its calls are today; idempotent because it only acts on Scheduled jobs. The tech's clock-in still moves the job earlier if it comes first. Like the reminders, one cross-tenant query, every write stamped with the call's own `Client__c`.

## D-084: The server writes a line in the customer's feed when the intake answers or the assignee change (2026-10-22)

**Context.** Harmon wants the customer's comment feed to say who changed the intake answers and who assigned the customer to whom — whatever screen did it (the customer page's edit engine, the Service popups, the public club form). Comments are written by the browser under RLS today; a portal-side line would be lost to any write path that is not that page.

**Decision.**
1. **The Lambda that made the Salesforce write writes the line, after the write, best-effort** (`lib/intake-comment.js` `commentOnCustomerWrite`): `sundial-sf-update` (customer PATCH and POST — Sales and Service pages alike) and `sundial-service-estimate` (`resolveCustomer` for every popup — new AND existing customers — and `POST /service/customers`' own assignee / description). Never a reason to fail the save.
2. **Two lines, one row each, `record_object = 'customer'`:** `Intake updated by <actor> on <Mon D, YYYY h:mm AM> (Arizona): <label> — <value>; …` naming only the intake fields this write set or changed (a cleared one says "— (cleared)", free text cut to 200 characters in the line only), and `Assigned to <name> by <actor> on …` / `Unassigned by <actor> on …`. Labels are the portal's (`service-customer-config.ts` `INTAKE_FIELDS`), mirrored in `lib/intake-comment.js` and pinned by a test. Author = the acting user's Supabase profile; a write with no signed-in person (the public club form) is authored "Sundial". The assignment line sits beside the assignment notification; it does not replace it.
3. **System lines are not conversation:** `comments.kind = 'system'` (`sql/2026-10-22_job_report_dates.sql`; until it runs the insert retries without the column), no @-mentions, so no `comment_mentions` row and nothing for `sundial-comment-notify` — whose trigger is on `comment_mentions`, never on `comments` (no change there). A pre-read that fails means the line is skipped rather than guessed.
4. **A new follow-up date ticks Follow-up needed** in the same write (`lib/follow-up.js`, both Lambdas): `Next_Follow_Up_Date__c` set to a new non-blank value → `Follow_Up_Needed__c = true`, overriding a `false` sent with it; clearing the date never touches the flag. If a Salesforce Flow also sets it (the portal calls the date "the reminder Flow's anchor"; the integration user cannot read `FlowDefinitionView` to check, and the repo holds no such Flow), the write is the same value — harmless.

## D-085: Dealer terms live on Sundial_Dealer__c: redline, internal flag, Acumatica vendor (2026-10-22)

**Context.** The commission redline (D19, D36) was chosen by string: `Sales_Company__c` on Customer and `Sales_Company_Harmon_Solar_or_Third__c` on Solar, with the rates hardcoded in the formula. Since D-064 a deal's dealer is a record — `Dealer__c`, derived from the sales rep (A1) — but its commercial terms were still nowhere on it. The live Customer formula shows the cost: a branch giving Invictus Energy 1.75 was added against `Sales_Company__c`, a two-value picklist ("Harmon Solar" / "Third-Party Dealer") that can never hold "Invictus Energy", so the branch has never fired. The vendor a dealer's commission POs go to lives only in `docs/integrations/dealer-vendor-map.csv`, keyed by picklist spelling.

**Decision.**
1. **`Sundial_Dealer__c` carries the dealer's terms:** `Redline_PPW__c` (every financing partner but LightReach), `Redline_LightReach_PPW__c`, `Acumatica_Vendor_ID__c` (set by Constructive Ops once Harmon finance creates the vendor), `Acumatica_Vendor_Name__c` (informational). `Is_Internal__c` (D-064) stays the internal flag. Package `salesforce/v9-dealer-terms/`, seeded by `scripts/backfill-dealer-terms.mjs` (Harmon Solar 2.20 / 2.10, Invictus Energy 1.75 / 1.65, everyone else 1.85 / 1.65; vendors from the CSV through `dealer-aliases.csv` and exact Name match; only blank fields; the internal row and an inactive vendor left blank).
2. **The cutover is the Customer's `CreatedDate`, 2026-09-04 (GMT date), on both objects** — the same anchor D36 used. A Customer created on/after it takes `Dealer__r.Redline_LightReach_PPW__c` when `Financing_Partner__c = "Lightreach"`, else `Dealer__r.Redline_PPW__c`. A linked Solar record whose Customer is on/after it takes `Sundial_Customer__r.Commission_Redline_PPW__c` — one deal, one redline, the Customer's dealer and finance.
3. **The legacy picklists are read only for records created before the cutover, and never consulted for later records** — not as a fallback either. Before it, both formulas compute exactly what they computed (the v8 rules with their post-cutover sub-branches, including the dead Invictus branch, removed); `verify.mjs` checks this against the live formula text.
4. **No dealer, or a blank dealer rate, is NULL** — the D19 rule ("a wrong redline is worse than none") carried over from a blank sales company to a missing dealer.
5. **`Sales_Rep_Name__c` coalesces** the lookup's name (join unchanged) with the legacy text fields, and `Dealer_Display_Name__c` ("Dealer (based on Sales Rep)") shows `Dealer__r.Name` on both objects. Both are display only; nothing keys access on them (D-064 invariant 7 unchanged).

**Consequences.**
- On deploy, a post-cutover deal with a sales company but no dealer loses its redline and its `Commission_Total__c`. The probe (`scripts/probe-dealer-terms-cutover.mjs`, 2026-10-22) counted 91 Customers (none with a rep) and 18 Solar. Until the backfill runs, every post-cutover deal is blank — it runs straight after the deploy.
- Invictus Energy deals created on/after the cutover move from 1.85 to 1.75 (and 1.65 for LightReach), which is what the dead branch meant.
- **Not yet followed by the Lambdas:** `sundial-budget` (internal vs external line), `sundial-acumatica-commission-po` (vendor) and `lib/acumatica-attributes.js` (`SALESPERSO`) still read the Solar picklist for every record. For post-cutover deals they must read `Dealer__r.Is_Internal__c` / `Dealer__r.Acumatica_Vendor_ID__c` — TASKS.md. Until then a post-cutover deal's redline follows its dealer while its budget line and PO vendor follow the picklist.
- The Solar `Commission_Total*` formulas, which inline the redline, are estimated at ~4,150 of 5,000 compiled bytes (tight). A further term on the redline should be measured first; splitting a formula field does not reduce its compiled size.
- `sales_rep_name` is a cache column; a formula change moves no modstamp, so the deploy is followed by a full resync of `customer` and `solar`.

### D-085 amendment 1 — the backend reads the dealer, one rule everywhere (2026-10-22)

**Context.** v9 is deployed; the three Lambdas named above still routed by picklist.

**Decision.**
1. **One rule, `lib/dealer-terms.js` `resolveDealerTerms`:** `Dealer__c` set → the dealer's `Is_Internal__c`, `Acumatica_Vendor_ID__c` and `Name`; else the cutover date (the Customer's `CreatedDate` when the record has one, else its own, GMT date) before 2026-09-04 → the legacy picklist, unchanged; else **refusal `DEALER_MISSING`**. A post-cutover record never reads a picklist. Unreadable dealer or date → `DEALER_TERMS_UNAVAILABLE`, never "legacy".
2. **Its users:** the budget calc's internal/external line (`DEALER_MISSING` 422; `SALES_COMPANY_MISSING` legacy-only); the commission-PO vendor (`vendor_missing`, `dealer_missing`, `vendor_internal`; the CSV map only on the legacy source); SALESPERSO (the dealer's Name — free text in Acumatica, so no value list).
3. **A vendor must exist before a PO is created:** a GET of the Acumatica Vendor before every create; missing or Inactive → `vendor_not_in_acumatica`.
4. **Invariant 6 across Create Project:** a rep-less Solar create naming its Customer takes the Customer's dealer (`sundial-sf-update`).
5. **Aurora dealer originations get a `Dealer__c`** — exact Name, then the reviewed alias CSV, never a guess — and `Lead_Source__c` names the dealer. The alias CSV now has one runtime reader, through a generated `lib/dealer-aliases.js`.

**Consequences.**
- A pre-cutover record WITH a dealer takes the dealer's flag and vendor while its redline still reads the picklist (rule step 1 is date-blind, as specified). 6 uncalculated Solar records disagreed on 2026-10-22 (TASKS.md).
- Post-cutover deals with no dealer stop at the budget and the PO; so do dealers with no vendor id (Invictus Energy, Sunlink Energy today).
- `access-model.md` §2.3 invariant 8 states the rule.

## D-086: Per-comment privacy; a dealer or rep reads the public comments of their Customer and its Solar project (2026-10-23)

**Amends D-064 A11 (solar comments closed to sales roles) and D-084 (system lines). Dealer module step 1 of 9.** Note: the request named this D-085, which was already Dealer terms (2026-10-22); recorded as the next free number.

**Context.** Harmon wants dealers and reps to follow a deal in one feed — the Customer's comments and the linked Solar project's — and to post and @mention Harmon staff from it, while staff keep a way to write what dealers must not read. A11 answered the second need per OBJECT (no solar comments for sales roles at all), which also blocked the first.

**Decision.**
1. **Privacy is per comment:** `comments.is_private boolean not null default false`. A private comment is readable only by tenant- and tech-scope users. Only they may insert one; a dealer / rep posts public or nothing.
2. **Solar is visible through its customer.** `record_visible_for()` v4: at `own` / `dealer` scope a solar record is visible when its customer (`sundial_solar_cache.sundial_customer_sf_id`) passes that scope's customer rule. One deal, one owner — the customer's rep and dealer, not the solar row's own copies. Tenant, tech and customer branches unchanged.
3. **One read rule, `comment_readable_for(profile, object, id, is_private)`** = `record_visible_for` AND (public OR tenant / tech). The comments SELECT policy, the mentions INSERT policy and `mentionable_users()` (new 4-argument overload with `p_is_private`; the 3-argument one = public) all call it — so nobody can be @-mentioned on a comment they could not read, which keeps the mention email inside its scope.
4. **One write path, `set_comment_private(comment, private)`** (definer, `authenticated` only): caller tenant / tech; comment in the caller's tenant on a record they can see; author tenant / tech — a dealer's or rep's own words can never be hidden from them (an author-less row is not toggleable). Still no UPDATE policy on `comments`.
5. **`sundial-comment-notify`** skips a private comment for a dealer / rep / none recipient (no email, no bell, no push, not stamped); a recipient with no profile scope is asked through `comment_readable_for`, failing CLOSED. A dealer- or rep-scope recipient is linked to `/dealer/customers/{customerId}` whatever the comment's context (`context` may now be `dealer`).
6. **D-084's system lines are written private** (`lib/intake-comment.js`): office bookkeeping, not conversation.
7. **`comments` replica identity full**, so a Realtime UPDATE carries the new `is_private`.

**Consequences.**
- Existing solar comments were written under A11's promise and all default to public: on apply, a rep / dealer can read the existing staff comments on their own solar projects. `sql/sundial_access_p11_comment_privacy.sql` V5 counts them; its optional Part B makes every existing solar comment (and existing system line) private. **Tim / Harmon decide before running Part A.**
- The two comments policies are `to authenticated` (not `{public}`), so anon keeps "200, 0 rows" without being granted the argument-taking `comment_readable_for` (A8).
- A comment flipped to private is not delivered to a rep's open tab (RLS refuses the new row); it disappears on reload. They had already read it.
- `scripts/verify-comment-rls.mjs` also stopped treating zz-tech as `none` scope — stale since p10.
- The portal half (Private toggle + badge, picker privacy, UPDATE events, the dealer feed) is later dealer-module steps.


## D-074 amendment 3 (2026-10-26): a third audience — dealers and reps hear every stage change of their deal, from a trigger on the cache

**Dealer module step 6 of 9.**

**Context.** A dealer or rep follows a deal from the `/dealer` shell and wants to be told when it moves. Nothing in Sundial decides a stage change: `Stage__c` on `Sundial_Customer__c` and `Sundial_Solar__c` is moved by portal edits, Tim's Flows, Aurora, Zapier and admins in Salesforce. An emitter in `sundial-sf-update` would hear only the portal's edits.

**Decision.**
1. **The hook is the cache**, the one place every path lands (write-through, read-time refresh, the 5-minute sync). `sql/sundial_stage_notify.sql`: `notify_stage_change()` (SECURITY DEFINER, pinned search_path) behind `trg_customer_cache_stage_notify` / `trg_solar_cache_stage_notify` (AFTER UPDATE OF stage, WHEN `old.stage IS DISTINCT FROM new.stage`) and `trg_solar_cache_created_notify` (AFTER INSERT on the solar cache), posting `{ object, sf_id, client_sf_id, old_stage, new_stage, modstamp, op }` through `pg_net` with `X-Sundial-Stage-Secret` — the `comment_mentions` pattern, config in `private.app_config` (`stage_notify_url`, `stage_notify_secret`), every failure swallowed so the cache write always wins.
2. **`POST /webhooks/stage-change` in `sundial-notify`** (`stage.js`): the secret in constant time (Secrets Manager `sundial/stage-notify`, env second), fail closed; the cache row decides the tenant and the recipients, the post only the stage values; every skip a 200.
3. **Recipients are dealers and reps only — never staff:** the profile whose `sundial_user_id` is the row's `sales_rep_sf_id` **if its scope is own or dealer**, plus every `access_scope = 'dealer'` profile with the row's `dealer_sf_id`; a solar with neither falls back to its customer's (D-086's "solar through its customer"). Category **`stage`**, kinds `customer` / `solar` / `solar_created`, link `/dealer/customers/{customerId}` (`RECORD_PATHS.dealercustomer`), dedupe `stage:{object}:{sf_id}:{new_stage}:{modstamp}`. A stage off `lib/dealer-journey.js` still notifies. Nothing is rate limited.
4. **`DEALER_CATEGORIES` = stage, mention** (the dealer Settings list). Push payloads carry **`app`** when the emitter names one (`dealer` here and on a dealer / rep mention from `sundial-comment-notify`) so the one service worker opens the right shell; it is not stored on the bell row. `sundial_push_subscriptions.app` accepts `dealer`.
5. **The modstamp is Salesforce `LastModifiedDate`**, cached as `lastmodifieddate` on both tables (added by the same file; the sync fills a column by its existence), `last_synced_at` until filled. It is in the key so a redelivery is silent and the same stage reached again later is news.

**Consequences.**
- A bulk stage change fans out one push per recipient per row; so does a TRUNCATE + full resync of the solar cache (every row re-inserted = "new project"). The off switch is deleting the `stage_notify_url` row; the runbook says to use it. A routine full resync is safe (upserts, no stage moves).
- A post can name a stage the row no longer has (two moves inside one sync); each transition is still its own notification, which is what happened.
- The customer stage keeps notifying after a solar exists, though the journey then ignores it — "every stage change" was the ask.

## D-072 amendment 16 (2026-10-27): a check / ACH deposit lands on the job before any invoice exists

**Context.** Harmon (Heather): the office takes check and ACH deposits before the work. The only manual-money route was `POST /service/invoices/{id}/payments`, so the office issued an invoice just to have somewhere to put the money, then voided it later. Card deposits never had that problem — they land as unattached `Deposit` rows on the job (stripe.js) that the invoice adopts at issue.

**Decision.**
1. **`POST /service/jobs/{id}/payments`** (`recordJobDeposit` in `invoice.js`, action `service.invoice.write`) writes a `Deposit` row on the JOB with no `Invoice__c`, `Succeeded`, `Recorded_By__c` = caller — the row a card deposit is. The invoice route's validation (`paymentFieldsFromBody`, through `depositFieldsFromBody`), held to Type `Deposit` and a non-card method (Check / ACH / Partner Remittance / Other): a card is taken through Stripe, never typed in as money received.
2. **One payer of record at a time:** while the job has a live invoice the route refuses (`409 INVOICE_EXISTS`) — the money goes on the invoice, where `settleMoney` moves the bill.
3. **No new money logic.** The job's `Payment_Status__c` comes from `settleJobWithoutInvoice` → `jobPaymentStatusFor`; issue's orphan back-fill adopts the rows; void unhooks them and they stay on the job; the card page's `owed` subtracts them because it reads the same rows.
4. **The customer's page must not ask twice.** The card path stamps `Deposit_Paid_At__c` on the estimate, which is what turns off the page's deposit step. A manual deposit stamps it when the job's unattached money reaches the estimate's `Deposit_Amount__c`; short of it, the response warns that the page still offers the deposit.
5. `GET /service/jobs/{id}/invoice` always returns `depositsTotal` (the unattached money, net of refunds), and a Void current invoice's view lists the unattached rows rather than nothing.

**Consequences.** No issue-then-void just to hold a check. A partial check below the required deposit leaves the customer's page offering the full deposit amount (the page does not subtract) — the warning is the office's cue to tell the customer. Acumatica: a job-level Deposit maps to an AR Prepayment when the push is built (`docs/integrations/acumatica.md`).

## D-064 amendment 2 (2026-10-28): which shell a sales login lands in is a per-user choice, not a role

**Context.** The dealer app (`/dealer`, dealer module steps 0–8) was built to be where every Sales Dealer / Sales Rep lands. On 2026-10-27 harmon-crm's `ShellRouter` was hotfixed to send every sales login to the office portal instead: existing sales users already work in the office portal and must not be moved without a choice.

**Decision.**
1. `Sundial_User__c.Portal_Experience__c` — restricted picklist `Dealer App` | `Office Portal`, **no default** (created by Tim in Setup).
2. `lib/access.js` `shellFor` → `access.shell` on `/auth/me`: for scope `dealer` / `own`, `"dealer"` **only** on an exact `Dealer App`, else `"office"` (blank and `Office Portal` alike — every existing user keeps the portal they know); `null` for tenant / tech / none.
3. **Not a role.** It never reaches `resolveScope`, the row filter, the module gate, actions, the field manifests or RLS. A rep in the office portal sees exactly what they would in the dealer app.
4. `sundial-user-admin` is the one write path: accepted for the two sales levels only (`400 PORTAL_EXPERIENCE_NOT_APPLICABLE` otherwise, judged on the resulting level); **a new sales user is stamped `Dealer App`** when the admin sends none; PATCH changes it only when the body names it.
5. `lib/identity.js` reads the field under a guard (INVALID_FIELD → the identity query re-runs without it, remembered five minutes): a missing field or missing field access can never break sign-in, it only means `office` for everyone.

**Consequences.** The dealer app is opt-in for existing users and the default for new ones. harmon-crm's `ShellRouter` reads `user.access.shell` instead of the scope. The integration user needs Read + Edit on the field.

## D-087 (2026-10-30): reports run on the Supabase cache; Salesforce is never the report engine

**Context.** Harmon needs recurring reports, a fixed dashboard per department / access level, and custom reports the office builds and downloads as CSV, under the existing access rules (tenant isolation, the cost / payroll gates, module gating). CLAUDE.md "Key UI Components" item 11 had said "Salesforce reports surfaced in portal UI". Harmon holds no Salesforce licenses, the org's API budget is shared, and Salesforce reports know nothing of Sundial's per-user scoping. Design: `docs/reporting-module.md`, agreed with Tim 2026-10-30.

**Decision.**
1. **Every report is a query against the Supabase cache tables.** Salesforce is the source of truth and the sync keeps the cache current (D-079: every 5 min for the hot objects); it is never queried by a report run. Native Salesforce reports, the Analytics REST API and SF dashboards are out of scope permanently (API budget, no per-user scoping, and Harmon holds no SF licenses).
2. **v1 is the office portal, tenant-scope roles only** (Admin / Executive / Manager and the other `TENANT_ACCESS_LEVELS`). Sales Rep / Sales Dealer are excluded from v1 — they have the dealer app and the manifests; the reporting routes answer them `404 RECORD_NOT_FOUND` / module denial like any other module they lack. Nothing in the engine assumes this forever: the row filter and the field manifest plug in at the same point the list reads use them.
3. **The cache becomes reporting-grade (R0):** every field a detail layout shows is a cache column. Width does not change what the portal reads (`docs/reporting-module.md` §5).
4. **The engine has no per-field code.** What a report may select, filter or group on comes only from the generated field catalog and the report-type definitions. A column name hard-coded in the engine or the UI is a review rejection.
5. **The AI front door generates definitions, never data or SQL.** The same validated definition is what the engine runs; a saved report never consults the model again.

**R0 as built (2026-10-30, `feature/report-cache`).**
- `scripts/generate-report-columns.mjs` (decisions in `lib/report-columns.js`) writes `sql/2026-10-30_report_columns.sql` and `docs/reporting-cache-coverage.md`. Column names come only from `lib/cache-row.js` `sfFieldToColumn`; types from the §4.2 map. Refused and reported, never guessed: a name over 63 characters, a column collision (including a control column), a field the integration user cannot read (a "TIM: grant Read FLS" line), an existing column of another type, an unmapped type. **Two refusals added during the build:** a new formula column the incremental sync cannot keep fresh (TODAY() / NOW(), $ globals — `lib/formula-parents.js`), and **sensitive fields** — credentials (any API name ending in Password / Secret / Token: `Utility_Password__c`, `Public_Token__c`, `Report_Public_Token__c`) and `Sundial_User__c.Hourly_Cost_Rate__c` (a pay rate; `lib/cost-gate.js` gates only price-book / line costs, so `GET /sf/user` would hand a cached copy to anyone who can read users). Those stay live-only.
- `sundial-cache-sync` streams: each Salesforce page (≤ 2,000 records) is upserted before the next is fetched (`lib/salesforce.js` `sfQueryPages`), in full and incremental mode; the watermark moves once, after every page wrote cleanly.
- The generator also reports each table's incremental-sync URI length once its columns exist: `sfQuery` sends SOQL as a GET and Salesforce refuses a URI over 16,384 bytes. Solar is 14,278 after R0 — the widest table, with ~2 KB to spare.

**Consequences.** CLAUDE.md item 11 now says reports run on the cache. ~960 new nullable columns across 14 cache tables (catalog-only `alter table`s; filled by one full resync). The pipeline functions are measured before and after (`docs/reporting-module.md` §4.4 item 3); a regression over ~50 ms moves the wide columns into a sibling `sundial_<object>_report` table keyed on `sf_id`. A new field on a workbook needs a generator re-run + its SQL + a resync of that object before reports can use it. A future solar field pushes the sync URI closer to the limit; past it, the sync must split its SELECT before the column is added.

## D-088 (2026-11-03): the report engine — plpgsql over a generated catalog; solar is the first report type (Reporting R1a)

**Context.** D-087 put every report on the Supabase cache, and R0 (2026-11-02) made the cache reporting-grade. `docs/reporting-module.md` §6.4 left one choice open until a spike: (a) a plpgsql function that builds SQL from a validated definition, or (b) `pg` from the Lambda. R1a was that spike, on the `solar` report type, plus the shape every report type will use. Decided with Tim 2026-11-03.

**Decision.**
1. **Execution is plpgsql**, option (a). `public.sundial_report_run(p_client_sf_id text, p_def jsonb) returns jsonb`, SECURITY DEFINER, `search_path` pinned, EXECUTE revoked from public / anon / authenticated like the pipeline functions (`sql/sundial_report_run.sql`). **The Lambda validates and normalizes** the definition in JS (`lib/report-def.js`): it checks the catalog, strips gated columns, resolves relative dates in America/Phoenix and caps the limit. **The function then builds SQL mechanically.** Identifiers go through `format('%I')`, values through `%L`. It re-checks every identifier (tables, columns, join aliases and keys, operators, aggregate functions) against `public.sundial_report_catalog`, a table it owns. Anything not in the catalog RAISES. The tenant clause is the first predicate on the base table and is inside every join's ON.
2. **Screen results are capped at 5,000 rows.** The function fetches `limit + 1` and returns `truncated: true` past the cap. Rows are arrays, not objects, so 5,000 of them fit the Lambda's 6 MB response. **The grand totals (`aggregates`) cover every matching row**, not just the rows returned. CSV is R1b.
3. **Dashboards key on `Default_Department__c`** (R2).
4. **Sharing is private or tenant** (R1b; §6.6's "department" is dropped).
5. **Permissions.** A new action, `reports.read` = tenant scope = every `TENANT_ACCESS_LEVELS` level (Executive / Admin / Manager). It is always on (`alwaysEnforcedAccess`), whatever `ACCESS_MODEL_MODE` says. **No `ACTION_LEVELS` row:** tenant scope already is that level set, so a row would be a second copy of it (and could not name `TENANT_ACCESS_LEVELS`, which is defined later in `lib/access.js`). Sales Rep / Sales Dealer / Technician / none get **403 `MODULE_FORBIDDEN`** on every route, the answer a closed module's list gets. No R1a route names a record, so there is nothing a 404 would hide; the 404 rule starts with `/reports/{id}` in R1b. **Gated columns** (`lib/cost-gate.js`: the price-book / line costs and the estimate's markup, gate `service.costing.read`) are removed from columns, filters, groupBy, aggregates and sort before the definition reaches Postgres, and named in `stripped`. The catalog marks each with its gate, so the UI never offers it, and the function RAISES if one arrives without its gate in `allowedGates`. **There is no payroll gate in the catalog:** `Hourly_Cost_Rate__c` was never cached (R0 refused it as sensitive), so §6.1's `service.payroll.read` has no column to protect.
6. **Report types share one shape:** `{ key, label, base: { object, alias }, joins: [{ object, alias, kind: "left", on: { left: "<alias>.<column>", right: "<column>" } }], defaultColumns }` (`lib/report-types.js`). `on` is data, never SQL text. R1a implements **`solar` = solar ⟕ customer (on `sundial_customer_sf_id`) ⟕ user as rep (on `sales_rep_sf_id`)**.
   - **No dealer join:** there is no `sundial_dealer_cache`. The dealer is `solar.dealer_sf_id` / `solar.dealer_display_name`. A dealer cache table is the first R1b item.
   - **No PM join:** in the live org `Sundial_Solar__c.Project_Manager__c` is a **multipicklist** (the integration user's describe, 2026-11-03). The cache's `project_manager_sf_id` and `project_manager_name` columns are empty on all 4,595 rows and have no field behind them, so they are not in the catalog. The PM is reported as `solar.project_manager`. `docs/salesforce-schema.md` still describes a lookup, left as written at Tim's request; reconciling the two is a Tim item.

**What R1a also settled.**
- **The catalog is generated, never typed** (`scripts/generate-report-catalog.mjs`, decisions in `lib/report-catalog-build.js`). Each object's catalog is lib/report-columns.js `planTable()`'s live columns: `existing`, plus `type_mismatch` with the live type. Two control columns are added: `sf_id` as a join key only, and `created_date`. It writes `lib/report-catalog/<object>.json` (14 objects, carried by the Lambda) and `sql/2026-11-03_report_catalog.sql` (the database's copy) from the same entries. A test pins that the committed SQL equals the committed JSON. `OBJECTS` / the workbook reader / the live-column reader moved to `scripts/lib/report-sources.mjs`, shared with R0's generator.
- **Operators.** §6.3 is implemented exactly, plus the types it did not name: **boolean** `eq, is_blank`; **reference** = the text set minus `contains` / `starts_with`; **multipicklist** = the text set (its stored `A;B;C`, so `contains` finds one value). `neq` / `not_in` **include blank rows** (IS DISTINCT FROM), the D-080 rule. `contains` / `starts_with` are case-insensitive, with the value's own `% _ \` escaped. Relative tokens work on `eq` / `between` and mean whole Arizona days (`last_n_days:N` = N days ending today). A datetime range is `[start-of-day, start-of-next-day)` at `-07:00`.
- **Shape rules.** One group level. When grouped, the columns are the group, followed by the aggregates. Sort only on what the report shows, with aggregates only when grouped. At most 50 columns, 50 filters, 10 aggregates and 5 sorts. **Long-text fields can be filtered on but not shown, grouped or sorted in R1a.** They become selectable again in R1b, for CSV only.
- **`asOf`** is the oldest of each joined object's newest successful sync (`cache_sync_runs`): a report is only as fresh as its stalest object. It is null when an object has no ok run.
- **A RAISE from the function** means the Lambda's catalog and the database's disagree (the SQL seed was not re-run after a regeneration): **500 `REPORT_CATALOG_MISMATCH`**.

**Consequences.** A new cache column becomes reportable only after `node scripts/generate-report-catalog.mjs`, re-running its SQL and redeploying `sundial-reports`. Option (b) (`pg`, a direct Postgres connection) is not needed. There is no statement timeout inside the function: Lambda's 30 s and API Gateway's 29 s bound a run, and the tenant clause plus the 5,000 cap bound the result.

## D-089 (2026-11-04): Reporting R1b: the dealer cache, three join kinds, ten report types, an asynchronous CSV export, saved reports

**Context.** R1a (D-088) built the engine on one report type. R1b adds the rest of R1: a dealer table to join, the other report types, a CSV export and saved reports with sharing. Tim reviewed the plan on 2026-11-04 and answered every open question.

**Decision.**
1. **`sundial_dealer_cache` is a reports-only cache** (`sql/sundial_dealer_cache.sql`, every readable `Sundial_Dealer__c` field, 23 columns). It syncs on the 30-minute cold schedule (`sundial-cache-sync` `OBJECT_ALLOWLIST.dealer`). **It is deliberately not in `sundial-sf-query`'s allowlist**: the roster is an admin lookup (`sundial-user-admin`), not something every portal user reads. **There is no new gate on dealer redlines or Acumatica vendor ids** (Tim): for tenant scope they are ordinary reportable columns.
2. **There are three join kinds, and each yields at most one row per base row**, so a report always has its base object's rows:
   - **`lookup`**: R1a's `left`, still accepted.
   - **`latest`**: the newest child, by `created_date desc nulls last, sf_id`, with an optional `where`.
   - **`rollup`**: one row of declared measures per parent: count / sum (with `negateWhen`) / max, each with an optional `where`, and the join's `where` over all of them. A rollup's count or sum over no children reads 0.
   - **How they are built:** `latest` and `rollup` are one pass over the child table (`DISTINCT ON` / `GROUP BY`) followed by hash joins, never a subquery per base row. Measured live: the per-row LATERAL took 14 s for customers × solar, the single pass 0.7 s.
3. **Ten report types:** customers, customers_solar, solar (+ dealer), roofing (+ a `pm` user: roofing's PM is a real lookup), service_jobs, service_calls, estimates, estimate_lines, invoices_payments and **payments** (new: payment ⟕ invoice ⟕ job ⟕ customer through the job).
   - **service_jobs shows the newest non-Void invoice.** 76 HCP jobs have 2–3 non-Void invoices.
   - **Payments are a rollup by job** on service_jobs, so a deposit before the invoice counts. On **invoices_payments**, they are one row per invoice with a rollup by invoice.
   - **Only Succeeded payments count**, and a Refund (stored positive) subtracts from `amount_paid`.
4. **The CSV export is asynchronous.** Tim's rule was to build the async version if a full 50,000-row customer export could not finish inside a 25-second stop. The measurement said it cannot:
   - one 5,000-row page takes 0.4–0.8 s;
   - but offset paging re-sorts everything before each page: offset 34,000 took 2.1 s in Postgres with 50 columns, and 19 s with every column;
   - a long-text export is 25 pages of 2,000.

   So:
   - **`POST /reports/csv`** answers **202 `{ exportId }`** and invokes the Lambda itself (`{ task: "csv", exportId }`).
   - **The worker** claims the row in `public.sundial_report_exports` (queued → running, so it runs once), pages `sundial_report_run` with the new `offset` / `totals: false`, and streams 8 MB multipart parts to S3.
   - **`GET /reports/csv/{exportId}`** returns `{ status, url, rowCount, truncated, … }`. The url is a presigned GET valid 15 minutes from that read.
   - **The Lambda** is 1,024 MB / 300 s with async retries 0, and the worker stops itself 20 s before the timeout (`CSV_TOO_SLOW`).
   - **Up to 50,000 rows**, and long text is selectable in a CSV only.
5. **The CSV lives at `sfsolproj` `REPORTS/<client_sf_id>/<yyyy-mm-dd>/<uuid>.csv`, never under `SUNDIAL/`** (Tim). `SUNDIAL/` is the Salesforce-record tree that XFiles Pro and the Dropbox copy-back read, and these files hold contact details.
   - **The files expire after 7 days**, by a lifecycle rule scoped to `REPORTS/`.
   - **The rule is added by `scripts/add-reports-lifecycle.ps1`**, which fetches the bucket's configuration, adds the rule only if its id is absent, writes the merged configuration back and prints the rules before and after. It never uses a bare put, which would replace the bucket's existing `archive-old-files` rule (SUNDIAL/ → Glacier at 365 days).
6. **Saved reports:** `public.sundial_reports` (service-role only, no FK on the owner).
   - **Visible** = same tenant AND (owner OR `sharing = 'tenant'`). Anything else is **404 `RECORD_NOT_FOUND`**, exports included: an export is visible to its owner only.
   - **`reports.write`** (every tenant level): create a report, and edit / delete your own.
   - **`reports.share`** (every tenant level, Managers included; no `ACTION_LEVELS` row): the owner sets their report's sharing to `tenant`. *Amended 2026-11-04 (Tim): it was first Admin / Executive only, which left a Manager's report unshareable by anyone.*
   - **Only the owner edits or deletes a report.** A report someone else shared is read-only (403 `REPORT_READ_ONLY`), for Admins too.
   - **The owner can always set their own report back to private.**
   - **The stored definition is the saver's visible one**, with gated references removed. It is re-validated with the runner's gates on every run.
   - **`reports.admin` (R2, Admin / Executive) is how Admins will see and manage every report in the tenant**: anyone's, shared or private (edit, delete, share / unshare). The `schedule` column comes in R3 (Tim).

**Consequences.**
- **Every office user can publish a report to the whole tenant**, and until `reports.admin` nobody but the owner can take a shared report down. `scripts/verify-report-run.mjs` proves the sharing rule entirely through the API: zz-manager shares, and zz-admin sees the report read-only.
- **The engine has two more helper functions.** `sundial_report_join_where` and `sundial_report_ref` are service-role only, like `sundial_report_run` and `sundial_report_column`.
- **A deleted saved report keeps its exports.** An export row stays until it is deleted, and its file is gone after 7 days.

### D-089 amendment 1 (2026-11-09): record links on report rows; distinct values for filters

**Context.** A report row named records the user could not open, and a filter on a text field made the user type a value blind. Both needed the engine, not the portal: the portal must not keep its own map of object → page, and must not read the cache.

**Decision.**
1. **Record links come from the rows already joined.** An UNGROUPED wire carries `records: [{ alias, column }]` — every record alias of the type (base, lookup, latest; never a rollup), each with its object's catalog name field. `sundial_report_run` re-checks them (a table alias; a reportable, ungated catalog column) and returns `records` parallel to `rows`: `{ "<alias>": { sfId, name } | null }`. They are not columns: not selectable, not filterable, not counted against the 50, never stripped. The tenant clause already inside every join covers them. A grouped run has none; a grouped wire with `records` RAISES.
2. **The name field is the describe's `nameField`**, carried by the generated catalog as `nameField: true`. `Sundial_Solar__c.Name` is not cached, so `NAME_FIELD_FALLBACK` (`lib/report-catalog-build.js`) names `Project_Name__c`. One per object, pinned by test.
3. **The record-page map lives once, in `lib/report-types.js`**: `RECORD_PATHS` (customer, solar, roofing, job, estimate) and `LINK_VIA` (invoice / payment / service call → the `job` alias, line → the `estimate` alias). `GET /reports/types` returns `recordPath` / `linkVia` per alias; the portal keeps no map.
4. **CSV link columns use the tenant's existing portal address** — `lib/tenant-settings.js` `portalUrlFor` (D-078), the invite / mention emails' source: `PORTAL_BASE_URL` (default `https://sundial.harmonelectric.net`) for the primary tenant with no secret read, `sundial/brand` `portalUrl` for any other (conops-demo already has one). **No new tenant config.** Resolved once at queue time and stored in the export job; a tenant with no address exports without link columns, never with another tenant's. Ungrouped exports only; titled "<alias label> link"; a linkVia alias keeps its own label and opens the parent.
5. **Distinct values are their own function**, `public.sundial_report_values(p_client_sf_id, p_table, p_column, p_search)` (`sql/sundial_report_values.sql`), with `sundial_report_run`'s rules: SECURITY DEFINER, service role only, table + column re-checked against the catalog. ≤ 200 values by frequency then value, plus `total_distinct`. It refuses non-reportable, gated (always), id (`*_sf_id`), long-text and non-text columns. To know long text the catalog seed gained a `long_text` column.
6. **One rule decides which fields offer values**: `lib/report-def.js` `valuesLookupAllowed` — the catalog's `valuesLookup: true` and `GET /reports/values` both call it, and a test runs the route over every flagged field.

**Consequences.**
- **SQL order matters:** the catalog seed (adds `long_text`) before `sundial_report_values.sql` (reads it); `sundial_report_run.sql` before the Lambda deploy (the new Lambda sends `records`, which the old function ignores — harmless — but the portal would get none).
- **A response is larger** by about 50–80 bytes per record alias per row (≤ 7 aliases): ~1–2 MB more at 5,000 rows, inside the 6 MB response limit with the 50-column cap.
- **A multipicklist's values are its stored combinations** ("A;B"), which is what `eq` / `in` match; its single values are still in the catalog's `picklistValues`.

### D-089 amendment 2 (2026-11-13): picklist values are read live, the generated catalog is the fallback

**Context.** `lib/report-catalog/*.json` carries each picklist field's active values as of generation. A value Tim adds in Salesforce Setup did not reach the report filter pickers or the assistant until the catalog was regenerated and `sundial-reports` redeployed — a code release for a data change.

**Decision.**
1. **At request time, `GET /reports/catalog` and the assistant's per-type prompt block overlay each picklist / multipicklist field's `picklistValues` from the live describe** (`lib/report-live-picklists.js`; `lambdas/sundial-reports/live-catalog.js` picks the type's objects). The describe is `lib/sf-describe.js` `getRawDescribe` — the platform's one describe cache, 5-minute TTL (D-045). The filter is `activePicklistValues`, now exported by `lib/report-catalog-build.js` and used by the generator too, so the two can never disagree. Fields are matched by the entry's `sfField` on its object.
2. **The JSON is the fallback**, per field: the describe fails or takes over 3 s, lacks the field, or no longer calls it a picklist. Never a reason to fail a request; the failure logs the object name only.
3. **Only the values change.** Types, gates, `nameField`, `valuesLookup`, labels and the field set stay the generated catalog's. A new field or a new report type still needs the generator, its SQL and a redeploy.
4. **The assistant's prompt cache follows the values.** The values are in the cached catalog block's text and the API caches on exact bytes, so a changed list is a new cache entry; the strict-schema memo is unaffected (the tool schema lists fields, never values).

**Consequences.** `sundial-reports` now reads Salesforce metadata (never a record) — the first describe call in this Lambda, on the shared execution role that already reads the Salesforce secret. A cold describe adds up to ~1 s per object to the first catalog / assist request in five minutes. The run path is unchanged: the engine never validated picklist values (any text matches).

## D-090 (2026-11-04): Sundial_Solar__c is at the 500-field cap; 24 unused fields deleted, references first

**Context.** Harmon needs two new fields on `Sundial_Solar__c`, and the object holds 500 custom fields, which is Salesforce's Enterprise Edition cap. `scripts/audit-solar-fields.mjs` (read-only) audited all 500. For each field it recorded the data (records with a value, last touched) and every reference in both repos and the three design sheets. Its output is `docs/audits/solar-fields-2026-11.{csv,md}`. The result was A 2, B 30, C 468. Most of the object is in use, and the room to free is small.

**Decision.**
1. **Delete 24 fields**, the audit's A + B buckets minus eight that Tim kept: `Attribute_Sync_Error__c` (the Acumatica attribute sync writes it), the six NS Adder 4/5 Description / Labor Hours / Material Cost fields, and `Sales_Rep_Email__c` (amendment 1 below). The list lives once, in `salesforce/solar-field-cleanup-2026-11/fields.json`. 15 of the fields are empty. The 9 that hold data (the Permit 3/4 set and Web Inspection Key Code 3) have their 38 values saved in `docs/audits/solar-fields-2026-11-backup.csv` first.
2. **The references come out and are deployed BEFORE the Salesforce delete**, so nothing selects a field that no longer exists:
   - the rows leave the Fields-by-Section and Dealer sheets (`scripts/remove-sheet-fields.mjs`, which matches the exact API name only and verifies by re-reading the file);
   - the field manifest and the portal's page configs are regenerated from those sheets, never hand-edited;
   - the customer → solar copy stops copying `NSA__c` (the Customer's own `NSA__c` stays).
3. **The cache columns go after the delete** (`sql/2026-11-04_drop_solar_columns.sql`, the 21 of the 24 fields that had a column). The same transaction deletes their `sundial_report_catalog` rows. The report catalog cannot drop them earlier, because it keeps any field whose cache column exists. It is regenerated after the drop. No saved report used any of the columns, and no view depends on them.
4. **`sundial-cache-sync`'s describe cache gets the D-045 five-minute TTL.** It was the only describe cache without one. The Lambda runs every 5 minutes, so it stays warm, and a describe taken before the delete would have kept the deleted fields in every Solar SELECT (INVALID_FIELD on every sync) until the container recycled.

**Consequences.**
- **What the audit could not see.** The integration user has no Tooling API. Salesforce-side references (Flows, formulas, validation rules, layouts, reports, email templates) were checked by Tim in Setup ("Where is this used?") and by the Check Only deploy, not by the audit.
- **The fields stay restorable for 15 days**, and they still count against the 500 until erased. To create the two new fields at once, erase them from Deleted Fields (the backup CSV is then the only copy of the 38 values).
- **The next squeeze starts from the audit's C bucket** (56 fields with ≤ 50 records). Every one of those holds real data, so the next round needs a migration or Harmon's agreement to lose it.
- **Two historical mentions stay on purpose:** `harmon-crm/scripts/build-gap-analysis.mjs` (a one-off script) and `harmon-crm/docs/HARMON_PHASE1_PUNCHLIST.md`. So does `sql/2026-10-30_report_columns.sql`, which has already been run and is never rewritten.

**Amendment 1 (2026-11-04, same day, before the delete ran): `Sales_Rep_Email__c` stays.** Tim hit too many problems in Salesforce trying to remove it and chose to keep it. It is off `fields.json`, `destructiveChanges.xml` and the zip, so the package now deletes 24 fields. Nothing else changes: the field was never in a sheet, the portal or the cache, so no config, manifest, catalog or SQL statement named it. It holds no data and keeps one of the 500 slots.

## D-072 amendment 17 (2026-11-05): the photo report — Housecall Pro's cover + sections of many photos, beside the job report; every photo is always in the PDF

**Context.** Since day one Harmon has said the job report (amendment 10: one photo + one caption per section) is not what they had in Housecall Pro: a cover page, then sections that each hold many photos picked from big tiles with checkboxes, an optional description per section and per photo. Tim's brief (2026-11-05): build it as a NEW report alongside the old one (both for a grace period, then the old one goes), stored in Supabase, never Salesforce. Tim's amendment the same day: the PDF always contains every photo — no placeholder, no "see the hosted page" — sending only once the PDF exists; attach up to 20 MB; HTML links with words, never a bare URL; the header is the customer's name + service address, or the service address alone when anyone else pays; the bill-to party is the default recipient.

**Decision.**
1. **One report per job, in Supabase.** `sundial_job_photo_reports` (`job_sf_id` unique, `client_sf_id` = the job's `Client__c`, `cover` / `sections` jsonb, `receipt` default **false**, `public_token`, `token_expires_at`, `pdf_key`, `sent_at`, `sent_count`, `sent_by_name`, **`sent_report`** — the report AS SENT, which the customer's link shows, so an edit or "start over" never changes a page the customer already has). Service role only, RLS on, no browser policies. Not Salesforce: the content is portal content (up to 300 photo keys + words) nothing in Salesforce reports on.
2. **The shape is validated in one place**, `lib/photo-report-document.js` `normalizePhotoReport` (version 2): cover `{ title ≤200, scope ≤4000, coverPhotoKey }`, sections `{ id, name ≤200, description ≤4000, layout list|grid, photos [{ key, description ≤500 }] }`, ≤60 sections, ≤300 photos, keys under `SUNDIAL/{jobId}/photos/`, unknown keys dropped, an empty section dropped. **Only JPEG and PNG may be picked** (`PHOTO_NOT_EMBEDDABLE`): the PDF must carry every photo and pdf-lib embeds only those two. The Scope of Work starts as the job's `Customer_Summary__c` on first save, then is the report's own.
3. **The header is not the invoice's payer block** (Tim): the customer's name + the service address when `Bill_To_Type__c` is Customer or blank; for any other type the service address only — no payer name, and no homeowner name either. Title line "Photo report for {service address}" — cover, PDF metadata, file name. The rest of the D-081 frame is unchanged. The receipt rule is the old report's: ticked + a live invoice + the customer pays, `buildInvoiceModel`'s rows.
4. **Every photo is in the PDF; the PDF embeds only cached copies; it is made only when the cache is complete.** The cache is the job report's own (`SUNDIAL/_cache/report-images/{jobId}/{sha1}-1600.jpg`, one key function, pinned by a test): a JPEG shrunk to 1,600 px, a small JPEG or a PNG copied as is — originals never touched. The bytes decide what a file is (a ".jpg" that is not one is refused, naming it). `lib/photo-report-pdf.js` throws `PhotoNotReadyError` for any missing photo; there is no placeholder path.
5. **Send / download fit the request or go to a background render.** Both prepare what is missing inside the request (≤ 12 s). Every photo cached and ≤ 60 photos → made in the request. Otherwise a `sundial_job_photo_report_renders` row is queued and the Lambda invokes itself (`{ task: "photo-report-render", renderId }` — the sundial-reports CSV pattern); the worker prepares the rest, hands itself on when < 60 s remain (≤ 12 hops), renders, and for a send delivers. The portal polls `GET …/renders/{renderId}`. A second send while one renders is `409 PHOTO_REPORT_SENDING`. **Nothing is emailed or texted until the PDF exists in S3.** The Lambda's timeout goes 29 → 300 s (memory stays 1,769 MB: a 300-photo render measured < 1 s and 450 MB; shrinking at ~2 s a photo is the slow part); async invokes are not retried; an inline policy lets it invoke itself.
6. **Recipients are the bill-to party by default** (`lib/send-to.js`: the box → the payer record → the job's customer), as the invoice. The email is HTML with "Click here for the report" and "Download the PDF" (link text, never a bare URL; the plain-text alternative has to carry the addresses), the PDF attached at ≤ 20 MB — `lib/email.js` already sends through SES v2, whose limit is 40 MB a message (base64 adds a third) — and linked always; the text is one short line with the hosted link through `lib/sms-send.js`. The download over 4 MB (the Lambda response cap with base64) is stored under `REPORTS/` (7-day lifecycle) and linked, never under `SUNDIAL/`. Sending never stamps `Report_Sent_to_Customer__c`.
7. **Shared, not copied:** the photo grouping moved from the board Lambda into `lib/job-photos.js` (re-exported from `tech.js`, behaviour unchanged), so the picker shows exactly the job page's groups; the image cache key, the send rules and the brand are the existing ones. Nothing in the old report's code, routes, fields or page changed.

**Consequences.** Two reports for a while; the portal's job page shows both cards. The old report's PDF can still carry a placeholder for an unshrinkable photo; the new one cannot. Only JPEG / PNG can be picked — measured 2026-11-05 in `sundial_file_metadata`: of the photo-folder files, 32,590 JPEG + 124 PNG, 116 MP4 (videos, never listed), 2 AVIF and no HEIC. The portal must poll a 202. Follow-ups: remove the old report after the grace period; a CDN-sized image for the hosted page's list photos is the 1,600 px copy (no new size).

## D-072 amendment 18 (2026-11-19): a card on file on ANY Bill To — the card belongs to whoever pays; and the job's intake notes can be written on the estimate first

**Context.** Harmon (Tim, 2026-11-19): "the ability to take a Credit Card deposit/payment on jobs with the Bill To set to Partner or Other." Since amendment 11 every card route refused a job whose `Bill_To_Type__c` was anything but Customer (`NOT_CUSTOMER_PAY`) and the customer page never offered a partner-billed job a step — on the theory that a partner gets an invoice and pays by remittance. Warranty companies, property managers and "Other" payers do pay by card over the phone. Separately, the office writes the job's intake notes (issue, remote diagnosis, office notes) before a job exists, and the estimate had nowhere to put them.

**Decision.**
1. **The card belongs to WHOEVER PAYS, and nothing else changes.** One rule, `lib/bill-to.js` `payerCustomerIdOf(src)`: Bill To = Customer (or blank) → the job's own customer; anything else → `Bill_To_Customer__c`, the paying company / person (D-081's payer record). The Stripe customer is kept on THAT record's `Stripe_Customer_Id__c`; the card page, the card link (to the payer's phone / email), the status, the off-session charge (receipt to the payer) and the customer page's checkout (`sundial-service-public` `paymentSummary`, the Stripe customer created on the payer) all key on it. The homeowner's record is never touched on a job somebody else pays.
2. **No payer record, no card.** A Partner / Other job that names its payer by NAME only (pre-D-081 rows) answers `409 PAYER_RECORD_REQUIRED` on every card route and `payerRecordMissing: true` on the status; the customer page offers nothing. **The homeowner's card is never the fallback** — that would charge the person who is not paying. The office picks the payer in Bill To and the card routes open.
3. **Job notes on the estimate.** `Sundial_Estimate__c` gains `Issue_Description__c`, `Initial_Remote_Diagnosis__c`, `Office_Notes__c` (the job's names, types and lengths; package `salesforce/estimate-job-notes-2026-11-19/`). `createJobFromEstimate` copies them onto the new job (a value the request names wins; blanks are left alone; describe-guarded, so an org without the fields still gets its job); the estimate keeps its copy. The portal's estimate page shows them under **Job Notes** only while the estimate has no job — after that the job page is where they live. `ESTIMATE_SELECT` (shared with the public Lambda) does NOT name them: one guarded query at Create Job.

**Consequences.** `NOT_CUSTOMER_PAY` is gone (`PAYER_RECORD_REQUIRED` in its place, same 409). `GET /service/jobs/{id}/card` carries `payer: { id, name } | null` and `payerRecordMissing`; `customerPays` now means "the homeowner is the payer" (`payerIsHomeowner`). The invoice document's partner rule (amendment 10 / D-081: no receipt on a partner's page) is unchanged — the payer still gets the invoice; they may now also pay it by card. Deploy order: the field package → `sundial-service-estimate` + `sundial-service-public` → the portal.

## D-091 (2026-11-10): Reporting R3 — scheduled delivery of saved reports; the owner is the sender; group by period

**Context.** R1 (D-088 / D-089) built the engine, CSV exports and saved reports. R3 sends a saved report by email on a schedule. Tim's brief and his answers to the plan (2026-11-10) settled every choice below. Dashboards (R2) are deferred. (The brief called this D-090; D-090 was already the Solar field cleanup, so it is D-091.)

**Decision.**
1. **One EventBridge rule, no per-schedule AWS objects.** `sundial-reports-tick`, `cron(0/15 * * * ? *)`, invokes `sundial-reports` with `{ task: "tick" }` on the quarter hour (`scripts/wire-reports-schedule.ps1`). The schedule lives on the report row: `sundial_reports.schedule` jsonb `{ cadence: daily | weekly | monthly, time "HH:MM" on the quarter hour, days (weekly), dayOfMonth 1–31 (monthly; past a shorter month's end, its last day), recipients ≤ 25, format "csv", enabled }`, plus `next_run_at`, `last_run_at`, `last_run_status` (running / ok / partial / failed / disabled), `last_run_error`, `consecutive_failures`, `last_export_id` (`sql/2026-11-10_report_schedules.sql`).
2. **Arizona time, no daylight saving.** Every slot is America/Phoenix wall time, which is UTC−07:00 all year: 07:00 is always 14:00 UTC and no slot is skipped or doubled. `next_run_at` = the first slot strictly after the later of now and the slot just run (`lib/report-schedule.js` `nextRunAt`), so a missed tick sends once, never a burst. A tenant in a zone with daylight saving would need the zone database there.
3. **Claim before run.** The tick reads at most 5 due rows (`schedule->>enabled = 'true' and next_run_at <= now`, partial index) and claims each with ONE conditional update — `next_run_at` to the next slot, status `running` — WHERE `next_run_at` is still what it read. A second tick racing for the same slot updates nothing. Each claim is queued down the existing CSV export path (`csv.js` `queueExport`: an export row + the Lambda invoking itself), so **one background worker per delivery**, each with its own 300 s. The export id is stamped on the report before the worker starts; an outcome for any other export never overwrites it. A run still `running` 15 minutes on is recorded (from its export's delivery if it got that far, else `DELIVERY_LOST`).
4. **The owner is the sender.** A delivery runs the report as its OWNER as they are at send time: the owner's identity is re-read with `lib/identity.js` `resolveIdentityForProfile` — the same code a login runs (`identityForAuthUser`, shared) — their gates decide the file's columns, and their `reports.schedule.external` decides whether outside addresses still get it. **A Manager on an Admin's cost report receives the costs**: the Admin chose to send them. An owner who is gone, inactive, in another tenant or no longer tenant-level turns the schedule off at once (`OWNER_NOT_ALLOWED`, no email).
5. **Recipients** (Tim): the picker (`GET /reports/recipients`, from `sundial_user_cache`) lists the tenant's **active Executive / Admin / Manager** users with an email, stored by `Sundial_User__c` id so an email change follows them. **Anyone else is an outside address** — a sales rep, a tech, anyone outside — and needs the new action **`reports.schedule.external`** (Admin / Executive, an `ACTION_LEVELS` row): `403 EXTERNAL_RECIPIENT_FORBIDDEN` otherwise. An email typed that IS an eligible user's is stored as that user. Every send re-checks: a user no longer eligible, or an outside address the owner may no longer send to, is skipped.
6. **The email** (`lib/report-email.js`, through `lib/email.js` from the existing `EMAIL_FROM`, Reply-To the owner): subject `<report name> — <Mon D, YYYY>` (the Arizona date); one email per recipient. **Under 8 MB the CSV is attached** (BASE64 by `buildAttachments`); **at 8 MB or more each recipient gets their own link** `GET /public/reports/download/{token}`, valid 7 days (Tim): a presigned URL from the Lambda cannot last 7 days (it dies with the role's short-lived credentials), so the link is a random 256-bit token whose SHA-256 alone is stored (`sundial_report_downloads`); following it signs a fresh 15-minute S3 link and redirects. The public route is the only unauthenticated one in the Lambda; it is **limited to 20 follows per link (429)**, answers 410 when expired, and **logs the hash's first 12 characters only — never the token or an address** (Tim's condition). **A grouped report also draws its first 100 rows in the email body.** What a delivery did (per-recipient SES message id) is on the export row's `delivery`.
7. **Three failures in a row turn the schedule off** and email the owner once — on the enabled → disabled change, which happens once. Setting the schedule again starts a clean count.
8. **Routes:** `GET/PUT/DELETE /reports/{id}/schedule` (owner; `reports.write`; recipients shown to the owner only — `GET /reports` carries every report's schedule summary and last run), `POST /reports/{id}/send-now` (owner; to the saved recipients, recorded in `last_run_*`; `{ toMe: true }` to the caller only, recorded nowhere), `GET /reports/recipients`.
9. **Group by period.** A `groupBy` entry may be `{ field, dateTrunc: day | week | month | quarter | year }` on a date or datetime field; the group's value is the first day of the period (`YYYY-MM-DD`). A datetime is bucketed by its ARIZONA date (`at time zone 'America/Phoenix'`); weeks start Monday (Tim). Validated in `lib/report-def.js`, re-checked and built in `sundial_report_run` (`trunc` on the wire column, RAISE on anything else). A plain string `groupBy` is unchanged.

**Consequences.**
- **No per-tenant setup:** the rule, the Lambda and the public route are shared; a tenant's download link is on the shared API host, its report link on its own portal (`portalUrlFor`, none if it has no address).
- **`lib/identity.js` gained `resolveIdentityForProfile`.** `resolveIdentity`'s behaviour is unchanged: the body after the token check moved into `identityForAuthUser`, which both call; `lib/identity.test.js` pins that the two return byte-identical identities and the same SOQL for the same row.
- **Format is CSV only** — there is no report PDF; `format` exists so one can be added.
- **A shared report's viewers see that it is scheduled and when, never to whom.**
- **The 7-day link and the 7-day file expire together**: the bucket's `REPORTS/` lifecycle rule deletes the file at 7 days.

## D-092 (2026-11-10): Reporting R4 — the report assistant; and the solar "active" rule becomes an explicit list

**Context.** D-087 promised an AI front door that generates report definitions, never data or SQL. Tim's brief (2026-11-10) set the model, the budget, the modes and the logging; his answers to the plan the same day settled the rest. Writing the glossary exposed a bug in the Dashboard's "active" rule, which Tim corrected in the same change.

**Decision.**
1. **`POST /reports/assist`** (`lambdas/sundial-reports/assist.js`, `lib/report-assist.js`). Three modes: **build** (plain English → a definition or ONE question), **refine** (the definition open in the editor + a request), **explain** (a definition → one paragraph). **The model never sees rows and never writes SQL.** Everything it proposes goes through `normalizeDefinition` with the CALLER's gates, and the answer is `stripDefinition(def, n.stripped)` — the object the editor would have built, relative tokens kept.
2. **Action `reports.ai`** = every tenant-scope level (Executive / Admin / Manager), no `ACTION_LEVELS` row (like `reports.write`).
3. **The tool is the definition rules.** `propose_report`'s input schema is generated per report type and per caller (`lib/report-assist-schema.js`):
   - field enums (defined once in `$defs`) exclude non-reportable and gated fields;
   - one filter branch per field family × operator group, so a wrong operator or value shape cannot be written;
   - `DATE_TRUNCS` periods, and aggregates by type.

   `tool_choice: auto` + `strict: true` (Sonnet 5.5 refuses forced tool use). If the API refuses the strict schema, the call is repeated non-strict and that is remembered per type and gate set. **Two attempts:** a refused proposal goes back once as an error tool result; the second failure becomes a question.
4. **The model:** `REPORT_ASSIST_MODEL`, default `claude-sonnet-5-5`; adaptive thinking at effort `low`; the server-side refusal fallback on (`fallbacks: "default"`).
5. **The key** lives in Secrets Manager `sundial/anthropic` (`api_key`, `apiKey` accepted) and is never logged. It is **one shared Constructive Ops key, a platform service like SES — not a D-078 single-credential integration**: every tenant may use it, within its own budget.
6. **Context:** one cached prefix per report type and gate set — the rules + `docs/reporting-glossary.md` + that type's catalog (≈ 25k–53k tokens; 1-hour cache). When no type is given, a small router call picks one first. Rejected: everything at once (≈ 100k+, with the schema repeating every field per type, and very likely too large for strict mode). Today's date is in the last user message, after the cache.
7. **The budget** lives in `private.app_config`: `report_assist_tenant_month_limit` (500) and `report_assist_user_day_limit` (40), Arizona periods.
   - It is read only inside `sundial_report_assist_claim`, which counts both counters atomically BEFORE the model is called. The Lambda cannot read `private`.
   - **A turn counts once it reaches the model.** An upstream 5xx, timeout or API error releases it; a refusal or a question still counts.
   - Over a limit → `429 ASSIST_BUDGET_EXHAUSTED { scope, limit, resetsAt }`, and the editor stays usable.
8. **Every turn is logged for 90 days** (`sundial_report_assist_log`): the text, the definition, the outcome and validation codes, the tokens — never rows. The existing 15-minute tick deletes older rows.
9. **New relative periods:** `today`, `this_week`, `last_week` (weeks start Monday), `last_quarter`, `this_year`, `last_year`, alongside the existing ones, in `lib/report-def.js` `RELATIVE_TOKENS`. The tool schema and the glossary list them.
10. **The glossary** `docs/reporting-glossary.md` (a draft for Tim's review) is read on every turn. Its definitions:
    - "sold" = `solar.contract_date` set, and "sold in <period>" = `contract_date` in that period;
    - "active" = stage not in the explicit terminal list;
    - "open job" = `job.status` not in [Paid, Closed] AND not archived;
    - "unpaid" = `invoice.balance > 0` and status not in [Void, Draft];
    - "paid" = status Paid;
    - **"revenue" is ambiguous by default** — the assistant asks.

    The Lambda carries a generated copy (`lib/report-glossary.js`), so **editing it needs a regenerate + redeploy**; a test fails while they differ.
11. **"Active" solar stages: an explicit list (correcting D-080 amendment 1).**
    - The Dashboard's terminal rule was a substring match on `complete` / `cancel` / `pto` / `closed` / `archive`. That made **"Inspection Completed"** and **"Go Back Items Complete"** finished; Tim: both are ACTIVE.
    - The rule is now **`SOLAR_TERMINAL_STAGES`** in `lib/stage-rules.js`: PTO Approval Granted, Request to Archive, Archive, Cancelled - Awaiting Sales to Resell, Cancelled — the substring result over the picklist minus those two (and minus Billing Complete - Pending Closeout, as before). `sundial-sf-query` re-exports it.
    - `sundial_solar_pipeline` gains `p_terminal_stages` (exact match). The old 5-argument signature is dropped; the legacy arguments still work while `p_terminal_stages` is null.
    - The glossary's "active" is the same list. A test fails if a new picklist stage contains one of the old terms, so it gets decided on purpose.
    - **Live effect (2026-11-10): 0 Harmon projects change category; 3 conops-demo projects (2 Inspection Completed, 1 Go Back Items Complete) move from finished to active.**

**Consequences.**
- A request for two group levels ("calls per tech per week") cannot be built. The assistant asks or builds one level; a second group level is a later engine item.
- Cost is bounded by the budget: about $0.01–0.03 a warm turn and $0.10–0.21 a cold one (measured counts in PROGRESS).
- The portal's chat box / chips are harmon-crm's, not yet built; its feature-inventory row lands with it.
- `sundial-auth-proxy` must be redeployed for `/auth/me` to advertise `reports.ai`; `sundial-sf-query` must be redeployed for the Dashboard to use the explicit list (the SQL accepts both meanwhile).

## D-093 (2026-11-11): Reporting — summary reports (`showDetails`): a grouped report that also shows its detail rows

**Context.** A grouped report (D-088) shows one row per group: the group value and its aggregates. Harmon's office reads Salesforce-style *summary* reports, where each record is listed under its group with the group's subtotals and a grand total at the end ("each project under its rep"). Tim's brief and his answers to the plan (2026-11-11) settled every choice below.

**Decision.**
1. **The definition gains `showDetails` (boolean), valid only with a `groupBy`** (`400 DETAILS_NEED_GROUP`, field `showDetails`). With it set:
   - the columns are the user's own (default: the type's default columns), and the group field may or may not be one of them;
   - aggregates, `dateTrunc`, `limit` (≤ 5,000 detail rows on screen, ≤ 50,000 in a CSV) and `chart` keep their meaning (`chart` is passed through untouched — the server never had a meaning for it);
   - long text is a CSV-only column, as in any ungrouped report; the group itself is never long text;
   - **sort is on shown columns only** and orders the rows inside each group. The groups are always in ascending order of the group value, blanks last. A sort on an aggregate or on the group field is `400 BAD_SORT` with a message saying so. "Order the groups by their totals" is a later item (TASKS).
   - **A group field a gate removes leaves a plain detail report** (removed, not refused — the engine's rule). `stripDefinition` drops `showDetails` when `groupBy` ends up empty, so a saved definition stays valid.
2. **The wire is an ungrouped run plus the group:** `grouped: false`, `group: { alias, column, trunc? }`, `details: true`, records kept. `sundial_report_run` re-checks the group against the catalog (and its trunc), RAISES on `grouped` + `group` together, on a group without `details` and on `details` without a group.
3. **One database call returns everything.** The rows are sorted by the group value (its trunc expression when there is one), then the user's sort, then the record id — so CSV offset pages still partition the result exactly. In the same call, one `GROUP BY` pass narrowed to the page's group values gives each group's count and aggregates over ALL its rows, and (when totals are asked for) one more pass gives `groupCount` / `totalRows`, alongside the existing grand totals. Measured on the live cache (Harmon, 39,470 customers joined to their rep): the detail page 231 ms, a group pass 31 ms (187 ms when Postgres must sort and spill) — about 0.3–0.45 s in the database. Two calls would do the same work plus another round trip, and could straddle a cache sync so a group's count would not match its rows; a STABLE function reads one snapshot.
4. **Only the page's groups are returned** — `groups: [{ key, label, count, aggregates, first, shown }]`, one per group with a row on the page, in page order — plus `groupCount` (all groups) and `totalRows`. `first` / `shown` are the group's rows on the page (one unbroken run). Grouping customers by name is ~37,000 groups, which would break the 6 MB response. **The grand totals stay `aggregates`**, the key every run already returns. `label` is `lib/report-groups.js` `groupLabel` ("November 2026", "Q4 2026", "Week of Nov 2, 2026", "(blank)").
5. **The CSV:** the group value first, then the columns, then **one trailing column per aggregate** (blank on detail rows), then the link columns; a `Subtotal: <label> (n records)` line after each group's last row with the group's aggregates over all its rows, and a `Grand total (n records)` line at the end. The worker asks for the grand totals on the first page only and remembers the open group across pages, so a group split by a page break gets one subtotal. A group cut by the 50,000-row cap still gets its subtotal with its full count.
6. **Saved and scheduled reports carry the flag unchanged.** A scheduled summary report's email draws its first 100 detail rows under their group headings (with each group's full count), each group's subtotal and the grand total; the CSV is attached or linked as before.
7. **The assistant learns it:** `propose_report` has a required boolean `showDetails` (strict-mode shape); the prompt rules and the glossary say when ("with the details", "show each project under its rep", "list the jobs grouped by status").

**Consequences.**
- **Deploy order:** `sql/sundial_report_run.sql` before `sundial-reports`. An older function ignores `group` and returns no `groups`; the Lambda answers a summary run with `500 REPORT_ENGINE_OUTDATED` (and a summary export fails with that code) rather than show a summary without its groups.
- **Two group levels are still a later item**; a summary is one level with its records under it.
- **The portal's summary view is harmon-crm's** (not built); its feature-inventory row lands with it.

## D-072 amendment 19 (2026-12-08): "Online" means the customer or partner; Product becomes Equipment, a plain material item

**Context.** Harmon's Service team asked to tell estimates the customer or partner approved apart from the office's, and to rename the line kind Product to Equipment (Phase 1 of three asks; Phase 2 is an Equipment Rental kind). On 2026-12-08 all 58 `Online` approvals in the activity log came from the public page, and Product was used on 0 price-book items and 2 lines (SL-06569 on the Invoiced EST-03070, SL-06615 on the Sent EST-03185), neither with a labor / material split.

**Decision.**
1. **`Approval_Method__c = Online` means the public estimate page, and only that** — the "Customer/Partner" group (they cannot be told apart: `Bill_To_Type__c` is blank on these). The office route (`POST /service/estimates/{id}/approve`) accepts only **Verbal / Signed / Deposit Paid**; anything else is recorded as Verbal. A **Service Club truck-roll booking** writes a new value, **`Online Booking`**: it is approved as sold before the customer has paid, not an answer to an estimate the office sent, and counting it would inflate "customers accepted our quote". One home for the values: `lib/approval-methods.js`.
2. **The estimates list carries `approval_method` and `approved_at`** (`sundial-sf-query` `LIST_PROJECTION`); the portal filters with `f[approval_method]=Online`. The cache column already existed and was populated — no SQL.
3. **Kind `Product` is renamed `Equipment`** (Salesforce Setup rename of the picklist value on `Sundial_Service_Line__c` and `Sundial_Price_Book_Item__c`, so the two lines moved with it). **Equipment is a plain item counted exactly like Material**: the material subtotal, a Material-scoped discount, `RETAIL` by default (the price book can still set SOLAR or another category), and on a warranty-billed job an Equipment line explicitly `RETAIL` stays `RETAIL` (Tim, 2026-12-08). **The old Product meaning is dropped**: no labor / material split moves money and the "unsplit" bucket is gone; `Unit_Labor/Material_Price__c` remain snapshots for reporting. Fee is unchanged.
4. **One home for kinds: `lib/service-kinds.js`** — `KINDS`, `MATERIAL_KINDS`, `DEFAULT_TAX_CATEGORY_BY_KIND`, read by totals.js, pricebook.js, tax-zones.js, hcp-import.js and line-tax-backfill.js (whose "material" list is the kinds whose default is RETAIL). `Product` is accepted on the way in and written as `Equipment`, so an older portal build keeps working.
5. **Acumatica.** Service does not push to Acumatica; the line's tax category keys the GL from the Invoices CSV (`invoiceReport`), which reads `effectiveTaxCategory` — Equipment flows through it exactly as Material does.

**Consequences.** EST-03185 (Sent) shows its stored totals until its next edit; then Material carries the $1,490 (Labor / Material were both 0 because Product sat in the unsplit bucket) and subtotal, tax ($119.20) and total ($1,609.20) are unchanged. EST-03070 is Invoiced and frozen. A Material-scoped discount now reaches Equipment lines. **Phase 2 (Equipment Rental)** is one entry in `KINDS` + `MATERIAL_KINDS` + `DEFAULT_TAX_CATEGORY_BY_KIND`, plus its tax-exempt Acumatica category in `TAX_CATEGORIES` and on the two Salesforce picklists (Kind, Tax_Category__c) — the backfill's RETAIL-default list already excludes a material kind with an exempt default. Both picklists are restricted: a new value goes on in Setup BEFORE the code that writes it.

## D-074 amendment 4 (2026-12-08): "Customer approvals & declines" is its own office switch

**Decision.** A new office category `customer_approval` (in `OFFICE_CATEGORIES`, on by default like the others). The public page's accept (`estimate_approved`) and decline (`estimate_declined`) move to it from `money`, so the office can mute them apart from money; deposits, payments, failures and the club stay in `money`. The dedupe keys keep their `money:` prefix so a replay across the deploy never rings twice. The portal labels the switch "Customer approvals & declines" (harmon-crm `lib/notify-api.ts`).

**Consequence.** A missing key is ON, so someone who had muted `money` now hears approvals and declines until they switch the new one off.

## D-072 amendment 20 (2026-12-08): Equipment Rental is a material kind taxed NONTAXABLE; categories honour "Exclude Listed Taxes"

**Context.** Phase 2 of Harmon's three asks: an Equipment Rental line kind that is never taxed. Acumatica already has the exempt category, `NONTAXABLE` ("Non-Taxable - Other (Contracting)"), one tax `OTHER NT` at 0% since 2021-01-01, copied daily into `sundial_tax_categories`. Checked read-only against the live tables: 0% in all 143 Harmon zones (the 63 contracting zones list `OTHER NT` at 0%; the 78 retail zones, the only ones a service job matches, do not carry it). Salesforce Setup (Tim, before the deploy): `Equipment Rental` on both Kind picklists between Equipment and Fee, `NONTAXABLE` on both Tax Category picklists; confirmed by describe.

**Decision.**
1. **Kind `Equipment Rental`** in `lib/service-kinds.js`: in `KINDS` (Labor, Material, Equipment, Equipment Rental, Fee) and `MATERIAL_KINDS`, so it counts in the material subtotal and under a Material-scoped discount. Its default category is **`NONTAXABLE`**, never LABSERV; every kind now has an explicit default and a test fails if one is missing.
2. **`NONTAXABLE` joins `TAX_CATEGORIES`.** The line / item validation, the Invoices report (`taxCategories`, each invoice's split, the period totals) and the CSV built from it pick it up from that list; the rental's value is its own category and adds $0 to the invoice's tax.
3. **Warranty-billed jobs keep the one rule** (Tim, 2026-12-08): a rental is WARRANTY unless explicitly RETAIL, like Material and Equipment.
4. **"Exclude Listed Taxes" is implemented** (Tim, 2026-12-08). `categoryRate` ignored `exclude_listed`; now a category with it on means every tax the zone carries except the listed ones. No Harmon category uses it today, so no rate changes.

**Consequences.** No cache SQL (new values, text columns). harmon-crm needs Equipment Rental in the Kind selects and a `NONTAXABLE` label in `components/service/tax.ts` (else the CSV row reads "Default"), plus its Phase 1 Equipment default fix in the same file.

## D-072 amendment 21 (2026-12-11): Equipment is a labor + material bundle again

**Context.** Harmon: amendment 19 (2026-12-08, commit 1872533) renamed Product to Equipment AND dropped Product's meaning, making Equipment a plain material item. They rely on that meaning: one price-book item carries a Labor price and a Material price, the line price is their sum, and each half counts in its own subtotal. Checked read-only on 2026-12-11: 0 Equipment price-book items, 3 Equipment lines, none with a labor or material price — so no stored total changes.

**Decision.** Replaces amendment 19 §3 on the meaning of Equipment only; the name, Equipment Rental (am. 20), the approvals work and everything else stand.
1. **Equipment is a bundle** (`lib/service-kinds.js` `BUNDLE_KINDS` / `isBundleKind` / `bundleParts`, read by `totals.js` and `hcp-import.js` `lineTotals`). On a line: **labor = cents(qty × `Unit_Labor_Price__c`)**, **material = line total − labor**. A Labor-scoped discount reaches the labor half, a Material-scoped one the material half, Both the line.
2. **No "unsplit" bucket.** An Equipment line with no labor price is wholly material (Product's old unsplit bucket, reachable only by a Both discount, does not come back).
3. **The labor half is capped at the line total** (Tim, 2026-12-11). An overridden-down price (an item of $500 labor + $1,000 material priced at $300) gives labor $300 / material $0, never material −$200. Overridden up, the labor half stays at the item's labor price and material takes the rest. A negative labor price counts as 0; a credit (negative) line splits mirrored.
4. **The halves are on the read.** Every `totals.lineTotals[]` row carries `laborPart` / `materialPart` (Labor → line / 0; Material and Equipment Rental → 0 / line; Equipment → the split; Fee → 0 / 0). The portal draws the halves from these and never re-derives the rule.
5. **Price book and lines.** Equipment items keep both prices and both costs; nothing in `pricebook.js` ever dropped a half (only comments said so). The line edit route still does not take `unitLaborPrice` / `unitMaterialPrice` (Tim, 2026-12-11) — a line's halves come from its item (or the ad-hoc body).
6. **Tax unchanged.** The whole line is taxed: `RETAIL` by default, and the warranty-job rule (an Equipment line explicitly `RETAIL` stays `RETAIL`, else `WARRANTY`). Equipment stays in `MATERIAL_KINDS`, which tax and the HCP cost mapping read; the buckets read `BUNDLE_KINDS`.
7. **HCP import.** `lineFields` snapshots an Equipment item's Labor / Material price onto the line (the script now selects them); HCP's single cost stays a material cost.

**Consequences.** No cache SQL, no Salesforce Setup (the description text in `gen-service-objects.py` and the committed XML changed in the repo only). Stored totals change only when an estimate with a split Equipment line is next edited; there are none today. Redeploy `sundial-service-estimate`, `sundial-service-public` (bundles `totals.js`) and `sundial-reports` (glossary + catalog text). **harmon-crm** must let an Equipment item carry both prices again — the price-book popup shows one Material price for Equipment, and saving a line to the book puts its price in Material only.

## D-072 amendment 22 (2026-12-15): the card link is texted to whoever pays, from an editable box; a placeholder number is no number

**Context.** Paige King (Harmon, 2026-12-11): text the card-on-file link to the Bill To party, with a dropdown of the numbers on file and a number the office can type. Checked read-only on SVC-02845: Bill To = Other with the payer = the job's own customer record, its only phone `000-000-0000`. The card link was texted to `+10000000000`, and Twilio refused it (21211). `toE164` accepts any ten digits. The real contact was only in the issue notes. Harmon's customer cache has 36 such impossible numbers (29 one digit ten times). The backend already took a typed `to` on the card link, but the card read offered no defaults and no list, a typed number was never checked, and the estimate / invoice / photo-report send boxes would prefill and text the same placeholder.

**Decision.**
1. **One check, `lib/twilio.js` `isTextablePhone` / `textableE164`:**
   - The number is 10 digits (or 11 starting with 1).
   - The area code and the exchange both start 2–9.
   - It is not one digit ten times.

   It is used wherever Sundial picks or accepts a number to TEXT:
   - `lib/send-to.js` `sendDefaults` / `resolveRecipients`: the estimate, invoice and photo-report boxes. A placeholder on file is skipped for the next number; a typed one is `400 RECIPIENT_INVALID`.
   - `lib/sms-send.js`:
     - `customerPhoneFor`: a placeholder on file is no phone, so `NO_PHONE` and Twilio is never called.
     - `sendText`: a typed `to` that fails is the new code `RECIPIENT_INVALID`, where it used to be a misleading `NO_PHONE`.
   - The card link.

   `toE164` itself is unchanged: inbound matching and the tenant's own number rely on it.
2. **`GET /service/jobs/{id}/card` returns `sendDefaults` and `phoneOptions`.**
   - `sendDefaults` is the send-to shape. When the payer is someone other than the homeowner, it is the payer's number and email, never the homeowner's (am. 18). When the homeowner pays, it is the homeowner's, then the job's snapshot.
   - `phoneOptions` (`lib/send-to.js` `phoneOptions`) lists, in this order: the payer's phone ("Bill To: {name}"), the homeowner's primary and secondary, the co-owner's, the alternate contact's, then the job's snapshot. Each is E.164 and textable, and a repeated number is listed once (first label wins).
   - `customerPhone` stays for older portals, without placeholders.
3. **`POST …/card-link` takes `toPhone`** (`to` still accepted for SMS).
   - A typed number wins; an invalid one is `400 RECIPIENT_INVALID`.
   - With nothing typed, it uses the payer's phone, else (homeowner pays) the snapshot. No textable number is `409 NO_PHONE`, and nothing is sent.
   - A typed email that is not one is `400 RECIPIENT_INVALID`.
   - The text still goes through `sendText` from the tenant's own number, on the job's thread, and the activity row records `to`.

**Consequences.**
- No new route, no SQL, no Setup. The card read selects the customer's phone fields: Secondary, Co-owner name / phone, Alternate contact name / phone.
- Redeploy every Lambda that bundles `twilio.js`, `send-to.js` or `sms-send.js`.
- harmon-crm needs the card's Text-link box: a dropdown from `phoneOptions` plus an editable number sent as `toPhone`.

## D-074 amendment 5 (2026-12-15): "New Service intakes" is its own switchable bell; "nobody assigned" becomes switchable; both for an opt-in audience

**Context.**
- **The ask.** Paige King (2026-12-11) wants a separate bell, with a switch, for new Service intakes. Today's always-on "New Service customer — nobody assigned" rings for everything.
- **The numbers** (30 days to 2026-12-11, read-only):
  - 579 bells for 196 customers, to 3 people.
  - All 91 leasing-partner (APS) bulk work orders rang. They come in through the New Job popup with no intake answers (1 had any, 0 had "Tell us more"), and their stored `Description__c`, when present, is old Acumatica import text.
  - Of the 131 other customers, 22 had intake answers and 12 had "Tell us more".
- **Who hears it today.** The audience was Admin / Manager / Executive with Default Department = Service: 3 people. The two busiest Service office users have a blank department and heard nothing.

**Decision.**
1. **Three bells.**
   - `service_new_intake`, "New Service intakes": a new category with a switch.
   - `service_new_customer`, "New Service customers": the old "nobody assigned" / "back in Service" bell, moved off `service_intake`, now with a switch.
   - `service_intake`: keeps only "Assigned to you", always on, no switch.
2. **What is an intake (rule A).** A New Customer / New Estimate / New Job popup or Add to Service request that **wrote at least one intake answer** on the customer, new or existing customer. The request's own "Tell us more" counts. Every website call-me and online booking counts too; both move from `customer_message` to `service_new_intake`.
   - Answers already on the record, a stored description, and customer-page edits (`sundial-sf-update`) never count.
   - The bell links to what the popup made: the job, the estimate, or (Add to Service) the customer's Service view.
   - **Cost:** a real phone request with no answers stays silent. That is a training point for Harmon.
3. **Never two bells for one request.** When the intake bell rings, the same request does not also ring "nobody assigned". An assignee just rung by "Assigned to you" is left out of the intake bell.
4. **The audience** (`lib/service-intake-alerts.js`, both switchable categories):
   - Active Admin / Manager / Executive whose Default Department is Service hear them unless they switch them off.
   - Every other office (tenant-scope) user hears them only after switching them ON.
   - The actor is left out.
   - Delivered by `notifier.toAudience` (opt-in recipients read only an explicit `true`). No access is widened: the links open pages these users already open, and techs, dealers and reps are never in it.
5. **The server tells the portal where the switches start.** `GET /notify/config` returns `defaults: { service_new_intake, service_new_customer }` for the caller (`notifyDefaultsFor`). The portal shows `notify_prefs[key] ?? defaults[key]` and never copies the rule.
6. **Dedupe keys are kept**, so a replay across the deploy never rings twice:
   - `service_intake:unassigned:…` and `service_intake:assigned:…`
   - `request:{jobId}` and `club:booking:{jobId}`
   - New: `service_new_intake:{customerId}:{jobId|estimateId}`, and for Add to Service `…:customer:{minute}`.

**Consequences.**
- No SQL (`notify_prefs` is JSON), no route, no Setup.
- **Departments are not changed to fix the audience.** Default Department = Service also puts a user on the tech rate sheet (`labor.js` `listRates`) and the dispatch board's fallback columns, and sets their landing page. So office users with a blank department (Yvonne B., Ellen L.) and those in other departments (Paige K.) switch the bells on themselves; this is in `docs/integrations/push-notifications.md`.
- The ~24 office users who heard the website call-me / booking under `customer_message` now hear them only if they are in the default audience or opt in.
- Redeploy every Lambda that bundles `lib/notify.js` or `lib/service-intake-alerts.js`.
- harmon-crm needs two Settings switches in `lib/notify-api.ts` that read `defaults` from `/notify/config`.

## D-094 (2026-12-16): Reporting R2 — office dashboards by user / department / access level, every figure from the report engine

**Context.** Harmon's dashboard list (Tim's brief, 2026-12-16): a permanent dashboard per department and access level with a per-user override, every number from the existing report engine over the Supabase cache (D-087 — never Salesforce), office roles only, field permissions exactly as reports apply them, and "not available" with a reason rather than a zero. Tim answered the plan's eleven questions the same day; each answer is below.

**Decision.**
1. **Three tables + resolution** (`sql/2026-12-16_dashboards.sql`, RLS on, service role only like `sundial_reports`): `sundial_dashboards` (unique tenant + name), `sundial_dashboard_assignments` (`kind` user | department | access_level, `value` = the `Sundial_User__c` id or the picklist value, unique per tenant + kind + value, so one dashboard can serve many targets), `sundial_dashboard_widgets` (12-column grid, type tile | trend | bar | table | list, a `metric_key` or a saved `report_id`, default period, comparison, options). Child rows carry a composite FK `(dashboard_id, client_sf_id)` so a widget or assignment can never sit in another tenant. **Resolution: the user's own assignment → `Default_Department__c` → `Access_Level__c` → the empty state** (`lib/dashboards.js` `pickAssignment`); an inactive dashboard is skipped.
2. **Who (Tim, decision 1).** Executive, Admin and Manager all fall back to the **Executive overview**; department Service → Service; Residential Solar → Residential; **Sales has no assignment** (Tim names its users later); Dan King and Paige King are user overrides (they are Residential Solar, which would otherwise win). conops-demo gets the same dashboards and fallbacks, no overrides. **The layout lives in `scripts/seed-dashboards.mjs`** until admin routes exist (decision 10).
3. **One endpoint, `GET /dashboards/me?period=`** (`sundial-reports`, action **`dashboards.read`** = tenant scope; a rep, dealer or tech is 403 `MODULE_FORBIDDEN`). Periods are Arizona dates: **mtd** (default), last_month, qtd, ytd, custom (≤ 3 years). **Comparisons (decision 3):** MTD vs the same days of last month; last month vs the month before; QTD vs the same calendar day three months back; YTD vs the same days last year; custom vs the equal span before. A widget's own period applies only when the page sends none.
4. **Every figure is ordinary report definitions** run through `normalizeDefinition` with the VIEWER's gates and `sundial_report_run` (`lib/dashboard-metrics.js`, a registry of 20 metrics). JS adds only what the engine lacks: medians, clock hours with the 12-hour rule, margin, weighted GP, the D-085 split, prorated spend, coverage. Row fetches page up to 4 × 5,000; past that the widget is not available, never partial. Runs are memoized per request.
5. **Not available, never a zero (decisions 4–5).** Real zeros for a count or sum over a synced source. Not available — with a code and a sentence — for a stripped gate (`GATED`), a source with no ok sync (`NO_SYNC`), coverage under 20% (`LOW_COVERAGE`; coverage is always shown), a zero denominator, a truncated fetch, a timed-out or failed widget, a placeholder. A comparison that is not available leaves the period's value standing.
6. **Definitions Tim fixed:** revenue = non-Void invoice `Total__c` by `Invoice_Date__c`; average ticket = revenue ÷ distinct jobs invoiced; **gross margin** (decisions 6–7) = lines of jobs whose newest non-Void invoice is dated in the period, price `line_total` ("before discounts"), cost = qty × (unit labor + unit material), "cost missing" = blank or 0 on both (Time / Labor lines included), worked on the costed lines, not available past 20% of line revenue without cost; labor hours = Complete calls start → end, over 12 h left out and counted; **untouched** = open (not Invoiced / Paid / Closed, not archived) and nothing — job, estimate, call, any invoice, comment — changed in 14 days; **lead → appointment** is a flow rate; **appointment → sale** = appointments in the period marked Ran OR status Completed, sold = the Customer's `Sold_Date__c` (Sales $ stays on Solar `Contract_Date__c`) — both in the glossary; GP % = budget GP weighted by contract amount, both percents, internal / dealer by **D-085's `resolveDealerTerms`** (decision 2; a legacy record with a blank sales company, or a post-cutover deal with no dealer, is "unattributed" in the coverage — never "dealer").
7. **Marketing spend (decision 9):** `sundial_marketing_spend` (month × lead source), written only by `sundial_marketing_spend_put` through `GET / PUT /dashboards/marketing-spend` (actions **`dashboards.spend.read` / `.write`**, Admin / Executive — `ACTION_LEVELS`); a lead source must be a live picklist value or one the year already holds. It is a **local catalog object** (`lib/report-catalog-build.js` `LOCAL_OBJECTS`) whose `amount` is gated `dashboards.spend.read`, so a Manager's CPL / CPA are `GATED` the same way cost is. A month is **prorated by day** across a partial period.
8. **The engine grew, nothing was hand-written:** `LastModifiedDate` on the job, call, estimate and invoice caches (decision 11; `sql/2026-12-16_dashboard_cache_columns.sql`); the view `sundial_job_comment_activity` (job id + time, never the text) as local catalog object `jobcomment`; report types `memberships` and `marketing_spend`; `service_jobs` gains rollups `calls`, `invoices_all`, `comments`; `service_calls` gains the job's `invoice` and the call's `solar`; `estimate_lines` gains `job` and its `invoice`. Saved-report widgets run with the viewer's visibility and gates (not shared = not available, never a 404).
9. **Time.** Widgets run six at a time, 8 s each, 25 s for the response. **Date indexes** (`sql/2026-12-16_dashboard_indexes.sql`, `(client_sf_id, <date>)` on the customer / solar / invoice period columns) because without them the overview's customer reads each scanned 39,742 rows and, six at a time, took 3.6–5.9 s apiece in the database (measured 2026-12-16). A test fails when a metric filters a period on an unindexed column of those tables. No result cache in v1.

**Consequences.**
- **The catalog generator now differs from the committed JSON** for descriptions hand-edited on 2026-12-08 / 12-11 that the source workbooks do not carry; the D-094 regeneration kept the committed JSON and added only the new fields. Update the workbooks before the next plain regeneration (TASKS).
- Labor hours vs budget is not available until crews clock in on calls linked to a solar project (0 such calls on 2026-12-16). GP a month after install and Commercial are placeholders.
- Appointment → sale is not available in most periods until reps tick Appointment Ran or set the status (coverage under 20%).
- `/auth/me` advertises the three new actions (redeploy `sundial-auth-proxy`). The portal page is harmon-crm's; its inventory row lands with it.

## D-095 (2026-12-17): Homeowner Wi-Fi for battery installs — fields, a rule before Audit, a tokenized form on sundialcrm.com, an emailed link

**Context.** A battery has to join the homeowner's Wi-Fi at install, and crews were arriving without it. Agreed with Harmon's residential ops (2026-12-16) and Tim (2026-12-17): collect it after the Solar project is created, before Audit, by a form at sundialcrm.com sent in an automatic email; Wi-Fi fields on both Customer and Solar, copied Customer → Solar at create.

**Decision.**
1. **Fields** (`salesforce/wifi-fields-2026-12-17`): `WiFi_Network_Name__c` Text(64) and `WiFi_Password__c` Text(128) on Customer and Solar; Customer also holds the form's bookkeeping — `WiFi_Form_Token__c` (unique External ID; the **SHA-256** of the link's token, never the token), `WiFi_Form_Expires_At__c`, `WiFi_Form_Sent_At__c`, `WiFi_Submitted_At__c`. Solar gets only the two staff fields (the 500-field cap). The password's name matches `CREDENTIAL_NAME`, so it is never cached or reportable; detail pages read it live. harmon-crm copies both at create (`CUSTOMER_TO_SOLAR_MAP`).
2. **Rule** `WiFi_Required_Before_Audit`: a battery project (Customer `Project_Type__c` Battery Only / Battery and Solar, or Solar `Battery_Only_Sale__c`) cannot leave Sold - Pending Review for anything but Hold / Cancelled / Archive-type stages while either Wi-Fi field on the **project** is blank. Not at creation (Tim).
3. **Form.** `https://sundialcrm.com/wifi#<token>` — the token sits in the **fragment**, so it reaches no server log; the page sends it in the API path. `GET /public/wifi/{token}` returns only the greeting (first name, company brand, expired or submitted) and **never the saved values**; `POST` validates (name ≤ 64 trimmed, password ≤ 128 kept exactly, no control characters) and writes the Customer and every one of its projects not closed. **Expiring, not single-use:** 30 days, reusable so the homeowner can correct it. No secret is logged — ids only.
4. **Email** by a 15-minute EventBridge sweep in `sundial-service-public` (`{ task: "wifi-sweep" }`), not a create hook, because projects are also created in Salesforce directly. It takes battery projects created in the last 14 days still in Sold - Pending Review whose Customer has no `WiFi_Form_Sent_At__c`; once per Customer; a Customer that already has both values is stamped and skipped; the token and Sent_At are stamped **before** the send, so a failed send never repeats (staff clear Sent_At to resend). At most 25 a tick; tenant-gated by `integrationEnabled("wifi_form")`.
5. **Send switch** `WIFI_FORM_SEND_MODE`: `off`, `test` (default — only Customers whose name starts "ZZ"), `live`. It stays `test` until Tim and Harmon approve the wording.
6. **Customer fields are not locked once a project exists** (an idea from the meeting). The form writes both records, and the project copy is the one staff edit, so locking would only block a correction on the Customer.

**Consequences.** New route pair and a rule to wire (`scripts/wire-wifi-form.ps1`); `sundial-service-public` now sends email (SES settings + `ses:SendEmail` on its role). The page lives in conops-web (`src/pages/sundial/wifi.astro`).

**Amendment 1 (2026-12-18): the tenant's wording, who signs it, where replies go.** Harmon sent its own wording for the email (subject "Action Required – Wi-Fi Information Needed for Your Battery Installation", a "Submit My Wi-Fi Information" button, a line that the project waits on it); `buildWifiEmail` now carries it as written. Three optional brand keys in `sundial/brand` (lib/brand.js): `solarCompanyName`, the name the email and the form page sign with, `companyName` when blank (Harmon's solar side is "Harmon Solar", its documents stay "Harmon Electric"); and `wifiReplyTo`, a comma-separated list of addresses for the email's Reply-To (sanitised to well-formed addresses, at most 10), the tenant's `email` when blank; and `solarLogoUrl` (https), the logo on the form page, `logoUrl` when blank (Harmon's documents carry the Harmon Service logo; the form shows Harmon Solar's). Harmon wanted replies with its solar team, not the service inbox. `lib/email.js` takes `replyTo` as one address or a list.


## D-074 amendment 6 (2026-12-17): partner and Internal work orders never ring the Service intake bells; Ellen and Yvonne opt in

**Context.**
- **Paige's definition (2026-12-15).** "New Service intakes" covers new requests from the intake questions or the website, for new and existing customers. Beth, Ellen and Yvonne should get it and manage it in their own settings. Internally created work orders and partner work orders (the APS batch) must never ring it.
- **What tells a partner job apart** (30 days to 2026-12-17, read-only): every New Job popup job says Intake Channel "Phone" (the popup's default; "Leasing Company" has never been used), so the channel cannot tell them apart. The Bill To TYPE can: 145 Leasing Partner, 15 Other, 8 Internal Warranty, 1 Manufacturer, 26 Customer. APS is filed under both Leasing Partner and Other, so a payer's name cannot be the rule either.
- **Rule A was already silent for them in practice** (0 of 169 partner / warranty jobs had an intake answer; under 7fcc4a5 no partner job rang) — by habit, not by rule. One Leasing Partner job in 30 days created an unassigned customer and would have rung "New Service customers".

**Decision.**
1. **"New Service intakes" rings only when** the request saved at least one intake answer **and** the Bill To type is Customer or there is no Bill To (Add to Service, the website, an estimate with no payer picked). Any other type — Leasing Partner, Other, Manufacturer, Internal Warranty, or a future one — is a partner work order: `SKIP("partner_work_order")`. Manufacturer is silent too (Tim, 2026-12-17).
2. **"New Service customers" skips partner work orders too** (same rule): a partner job that creates a customer is silent.
3. **"Came in by" = Internal** (`Intake_Channel__c = "Internal"`, added in Setup by Tim 2026-12-17) is the office's own follow-up: "New Service intakes" skips it (`SKIP("internal_work_order")`). "New Service customers" still considers it (an Internal job almost never creates a customer).
4. **One home:** `lib/service-intake-alerts.js` (`isPartnerWorkOrder`, `PARTNER_BILL_TO_TYPES`, `INTERNAL_INTAKE_CHANNEL`, `NOT_AN_INTAKE`). The estimate Lambda passes the job's / estimate's own `Bill_To_Type__c` and the job's `Intake_Channel__c`. Create Job from an estimate never rings (unchanged); sundial-sf-update's customer-page bells have no Bill To.
5. **Ellen Lindner and Yvonne Bucklew** get both switches turned ON by a one-time `notify_prefs` update (`sql/2026-12-15_intake_bells_ellen_yvonne.sql`, run by Tim after the deploy) — the same write their own Settings click makes. Their departments are not changed. Beth Butts is already in the default audience. Defaults are unchanged.

**Consequences.** 30-day replay: 64 bells under the final rule, the same 64 as rule A (61 Add to Service / New Customer, 2 estimates, 1 job), 0 partner. Redeploy every Lambda that bundles `lib/service-intake-alerts.js` (sundial-service-estimate, sundial-sf-update, sundial-notify). harmon-crm adds "Internal" to the popup's "Came in by" list.

## D-072 amendment 23 (2026-12-17): estimate follow-ups are two dates, never a status; the send box takes a message

**Context.**
- Paige wants "First Follow-Up" and "Second Follow-Up" columns on the Service Estimates board after Sent, and a message she can type on a send or resend.
- The board's columns are `Status__c` values. A new status would break three things: the hosted page only accepts Sent / Viewed / Draft (`canAccept`), stored totals cover only Sent / Viewed / Approved / Invoiced (an estimate in a new status would re-price live), and opening the page flips Sent → Viewed.
- `Reminder_1_Sent_At__c` / `Reminder_2_Sent_At__c` were deployed for the planned +3 / +5 day reminders (discovery 2026-09-01) and never written by anything (0 of 982 estimates). Tim relabeled them "First Follow-Up Sent At" / "Second Follow-Up Sent At" (2026-12-17).

**Decision.**
1. **The columns come from the two dates; the status never changes for a follow-up.** A Sent or Viewed estimate with the second date is in Second Follow-Up; with only the first, First Follow-Up; otherwise its status column. Board order: Draft, Sent, First Follow-Up, Second Follow-Up, Viewed, Approved, …
2. **The send box records a follow-up:** `POST /service/estimates/{id}/send` takes `followUp: 1 | 2` (the portal's tickbox, unticked by default, shown only on Sent / Viewed). The date is stamped in the same Salesforce write as the send. `via: Manual` records a phone follow-up without sending (it still bumps the version, like every send).
   - Not Sent / Viewed → `409 FOLLOW_UP_NOT_SENT`. Out of order or already done → `409 FOLLOW_UP_ORDER`. Anything but 1 / 2 → `400 FOLLOW_UP_INVALID`. All refused before anything is recorded.
   - A resend with a message and no tick does not move the estimate.
3. **The message:** optional `message`, at most 500 characters (`400 MESSAGE_TOO_LONG`, never cut). In the email it is its own paragraphs between "Hello {name}," and "Your estimate … is ready" (unlike the job / photo report, where it replaces the lead — here the lead carries the number, amount and button). In the text it is the message, a blank line, then the whole link line. Blank or spaces = today's email and text byte for byte.
4. **Recorded** on the Version_Log entry (`followUp`, `message` — only when used) and on the `estimate_sent` activity row.
5. **Hand to Sales is not built.** The Second Follow-Up column is the hand-off queue for now; who receives a hand-off (Harmon's reps or Nonstop's drip) is Paige's call (TASKS).

**Consequences.** No Setup, no package, no new route. `fields.js` (shared with the public Lambda) reads both dates; the Estimates list projection carries them plus `last_viewed_at`. The report catalog and glossary are regenerated (labels from the field workbook). Deploy sundial-service-estimate, sundial-service-public (shares `fields.js`), sundial-sf-query, sundial-reports.

## D-096 (2026-12-18): a tenant's word for a service job — Harmon's "Work Order" — is display text, per tenant, from `sundial/brand`

**Context.** Harmon calls a service job a "Work Order". Sundial's backend serves every tenant (D-078), so a hard-coded rename would reach conops-demo too. The Salesforce labels are org-wide by nature (Tim accepted that for Salesforce only).

**Decision.**
1. **Salesforce:** the object, its Name field, the four lookups and the related lists read "Work Order"; every API name stays (package `work-order-labels-2026-12-18`).
2. **Backend:** `jobNoun` in a tenant's `sundial/brand` block, "Job" when blank. **`lib/job-noun.js` is its one home** — `jobWords()` (noun / sentence / lower / with article), `relabelServiceJob()` for the generated report labels, `relabelServiceWidget()` for `service.*` dashboard widgets. A tenant on the default gets its text back unchanged.
3. **Display text only.** Never an API name, route, JSON key, file name, activity event, Files category or Acumatica mapping. Solar "job" text (Harmon Job #, Total Job Cost, GP per job) never goes through it.
4. **Left as they are (Tim):** the sf-update tax-zone refusal message and the "Job Report" Files category. The report assistant's prompt renames nothing; one line says the two words mean the same record.

**Consequences.** A new service-job sentence a person reads goes through `jobWords`. The report catalog keeps saying "Service Job"; the reports Lambda relabels at the edge.

## D-078 amendment 1 (2026-12-18): the primary tenant reads `sundial/brand` for its word for a service job

**Context.** D-078 rule 10: the primary tenant pays nothing — no new Secrets Manager read on its paths. D-096 stores the word in `sundial/brand`, and Harmon (the primary tenant) is the tenant whose word differs.

**Decision (Tim, 2026-12-18).** Harmon reads `sundial/brand` **only on the paths that print the word**, through the brand loader's five-minute cache (`lib/tenant-settings.js` `jobWordsFor`). Its company NAME still comes from `SERVICE_BRAND_NAME`, never the secret. An unreadable secret is "Job", never a failure. Every other part of rule 10 stands.

## D-097 (2026-12-21): a portal save writes the saved values into the cache row, not only the stale flag

**Context.** `sundial-sf-update` flagged a saved row `is_stale` and left the columns to the next sync. sf-query reads honour the flag; `sundial_report_run` (dashboards, reports, CSVs, scheduled emails) reads the columns as they are — so SVC-00006, closed in the portal, stayed on "Work Orders untouched for two weeks" until the sync (Paige, 2026-12-18).

**Decision.**
1. After a successful PATCH, sf-update writes the saved values into the cache row through `lib/cache-write-through.js`, for job, estimate, servicecall and customer. The column map is the generated report catalog (sfField → column); blank → null; 15-character ids and unknown fields are left to the sync.
2. `is_stale` stays true — the sync still re-reads the whole row (formulas, roll-ups, the real LastModifiedDate). job / estimate / servicecall also get `lastmodifieddate` = the save time, because "untouched" reads it.
3. **The customer's sales `Stage__c` is never written through, and solar is not covered**: a change of that column fires the dealer / rep push trigger (D-074 am. 3), and a sync in flight could flip it back and ring twice.
4. Best-effort: refused values fall back to the stale flag alone; nothing fails the save.
5. A job PATCH that really changes `Status__c` stamps `Status_Changed_At__c` (against the pre-read; none when it fails).

**Consequences.** Saves through sf-update reach dashboards and reports at once. Writers that only flag stale (the board, the tech app, the estimate Lambda, the day-of sweep) still wait for the sync — the helper is the way to move them later. A new object added here must check for cache triggers first.

## D-074 amendment 7 (2026-12-21): a real new Service intake puts the customer back in New

**Context.** A customer whose request was Resolved or Closed called in again; the bell rang but the customer stayed off the open views (Paige, 2026-12-18).

**Decision.**
1. **One rule decides "is this an intake"**: `intakeSkipReason` in `lib/service-intake-alerts.js`, used by the bell and the stage alike (partner Bill To, Came in by = Internal, nothing answered are not; the website call-me and booking are).
2. On every path that rings the intake bell — Add to Service, New Estimate, New Job, the website call-me, online booking (at checkout start) — the estimate Lambda re-reads `Service_Stage__c` and sets New when it is blank, Resolved or Closed (`serviceStageForIntake`). **An open working stage is never moved** (Contact Attempt Made, In Progress, Waiting on…, Estimate Created, On Hold, New).
3. A reopen (Resolved / Closed → New) clears `Service_Resolution__c` and `Service_Resolved_Date__c` in the same write (Tim, 2026-12-21); the old values are kept on the activity row.
4. Describe-guarded and best-effort; never a reason to fail the request. A customer-page edit is not an intake and moves nothing. No backfill (Tim).

## D-094 amendment 1 (2026-12-21): an Executive gets the Executive overview before their department; a fuller Residential dashboard

**Context.** Nearly every Harmon office user carries `Default_Department__c = Residential Solar`, so under D-094's user → department → access level order most Executives (8 of the 12 without an override) landed on the Residential dashboard. And the Residential dashboard had four tiles, two of them not available.

**Decision.**
1. **Resolution is user → (an Executive's) access level → department → access level** (`lib/dashboards.js` `LEVELS_BEFORE_DEPARTMENT = ["Executive"]`, `pickAssignment`). Admins and Managers still go by department. `resolvedBy` stays `access_level`. No data change: "Executive → Executive overview" was already seeded.
2. **Beth Butts** (Executive, Service department) keeps the Service dashboard by user override (Tim). Dan, Paige and Julie King's overview overrides are now redundant and kept.
3. **The Residential dashboard** (`scripts/seed-dashboards.mjs`, both tenants): Cycle time · Budget GP % · **Projects sold** · **Installs completed** on the top row; **Open projects by stage** (bar) and **Installs per month, last 12 months** (trend); **Open projects with no change in 14 days** (list); Labor hours vs budget and GP a month after install at half width at the bottom. Five new metrics in `lib/dashboard-metrics.js`, each with a drill:
   - `residential.projects_sold` — projects with `contract_date` in the period and Σ `contract_amount`, compared; the definition Sales $ uses (cancelled contracts included), so the two agree. Not `sold_date` (46% filled).
   - `residential.installs_completed` — `install_complete` in the period, compared; a count (none = a real 0).
   - `residential.open_by_stage` — open = `stage` `not_in` `SOLAR_TERMINAL_STAGES` (blank stages included, shown "No stage"), in the Stage picklist's own order; drill = a summary report grouped by stage.
   - `residential.installs_trend` — installs by month of `install_complete`, 12 months; its drill covers the 12 months (`TREND_KEYS`).
   - `residential.untouched_projects` — open, **not Billing / Billing Complete - Pending Closeout** (Tim: they wait on payment, not work; said in the widget's note), `lastmodifieddate` before today − 14 (Arizona), oldest first, linked to `/projects/solar/{id}`. The list and its drill share one filter, so the drill's count is the figure.
4. No new index: the untouched cutoff is not a period filter (the index test names it as the one exception).

**Consequences.**
- "No change" is the record's Last Modified Date: any Salesforce edit counts, automated ones too (budget recalcs, backfills); solar comments do not. The 2026-08-24 bulk fix touched every project, so no project reads older than 2026-08-25 today.
- The glossary's "open (solar)" needs a stage; the Residential dashboard's open projects include the blank-stage ones — both are written down in `docs/reporting-glossary.md`.
- conops-demo has no budget GP (Budget GP % not available there) and static data (every open project is "untouched").

## D-098 (2026-12-21): "Request a change" — in-app change requests, the Harmon pilot (intake only)

**Context.** Tim wants every Sundial instance to let a user photograph the page, mark it up, say what they want and send it to Constructive Operations (`docs/sundial-template/CHANGE-REQUESTS.md`). The body, routes, statuses and columns in its section 4 are a contract shared with the Salesforce-free template. This is stage 1: no agent, no automation.

**Decision.**
1. **Supabase only** (`sql/2026-12-21_change_requests.sql`): `sundial_change_requests`, `sundial_change_request_messages`; service role only. Contract names map to `requester_profile_id`, `author_profile_id`, `created_at`.
2. **Hosted in `sundial-notify`** (`requests.js`): it serves every signed-in scope, has the notifier, and its role already has S3 and SES. The routes do not use the `notify.self` action.
3. **One access rule, `changeRequestRights()` in `lib/change-requests.js`**, used by the routes and by `/auth/me`:
   - create = `superAdmin === true`, whatever the access level;
   - read = a Super Admin their own tenant's, a reviewer every tenant's (another tenant's request is a 404); whoever reads may add a message;
   - status = reviewers only.
   - A reviewer is a login whose **verified token email** (`identity.authEmail`, new and additive) is in `CHANGE_REQUEST_REVIEWERS`. Never `Email__c`: that is a field somebody types. Unset = nobody.
4. **Pictures are KMS-encrypted and handed out as 15-minute links. This is a Harmon-only measure.** The `sfsolproj` bucket policy lets anyone holding a file's link read it, with no sign-in and no expiry (`PublicReadObjectByLink`; until 2026-12-21 anyone could also list the bucket), and a photographed page can show customers, margins or payroll. S3 refuses an anonymous read of an `aws:kms` object whatever the bucket policy says, so `SUNDIAL/_requests/` is protected without touching the bucket XFiles Pro and every public file link depend on. **The template uses a private bucket and does not need this**; it keeps the signed links.
5. **Who is told, by bell and email:** a new request → every reviewer; a reviewer's message or a status change → the requester; **a Super Admin's message → the reviewers** (Tim, 2026-12-21 — otherwise the answer to a "question" would arrive silently). Never the author of a message. The office switch `requests` (on by default) governs the bell and push, never the email. No email carries the picture. Links use the requester's tenant's portal address (D-078).
6. **Two limits beyond the contract:** a path starting `//` or `/\` is refused (a browser reads it as another site, and it becomes a link), and the marks together may be 256 KB.

**Consequences.**
- Lambda refuses a request over 6 MB, so the two pictures together must stay under about 4.4 MB although each may be 4 MB: the portal shrinks each to about 1.5 MB.
- `CHANGE_REQUEST_REVIEWERS` lives on two Lambdas (`sundial-notify` enforces, `sundial-auth-proxy` reports).
- On 2026-12-21 the `sfsolproj` lifecycle rule `archive-old-files` (prefix `SUNDIAL/`, 365 days) was changed from `GLACIER` to `GLACIER_IR` (Glacier Instant Retrieval), so files older than a year stay openable by link.
- The bucket policy was narrowed the same day from public `s3:List*` + `s3:Get*` to public `s3:GetObject` on objects only: anonymous listing is refused, a file still opens by its link, which Tim wants. The KMS encryption of request pictures stays: without it, their plain links would open too.

## D-099 (2026-12-28): service purchase orders — the data model, what a PO costs, and how it will reach Acumatica

**Context.** Harmon's service office buys material per work order and types each PO into Acumatica by hand. The office will write the PO on the work order; Sundial will create it in Acumatica so AP can bill against it, and its cost will show on the work order. Agreed with Harmon: service only; the Acumatica PO is tied to no customer or project; it carries the work order number as text; it must post to the right GL account and exist before the bill arrives. Tim approved the plan on 2026-12-28, to be built in phases. **Phase 1 (this entry's date) is the foundation only: no route, no push, no Acumatica call.**

**Correction.** D-065 and `docs/service-workflows.md` §7.5 said a general Acumatica PO push shipped in Phase 1. It did not: the only PO writer is the commission engine (D-057). `Sundial_PO__c` had also never held a row, and its `Client__c` pointed at `Sundial_User__c`, so it could not be isolated by tenant.

**Decision — the data** (`salesforce/service-po-2026-12/`, `sql/2026-12-28_service_po.sql`).
1. `Sundial_PO__c.Client__c` was deleted and recreated as a required lookup to `Sundial_Tenant__c`; `Linked_Service_Ticket__c` (the retired `Sundial_Service__c`) was deleted and `Service_Job__c` replaces it. Done with zero PO and zero credit rows.
2. The vendor is `Vendor_ID__c` / `Vendor_Name__c`, Acumatica's own. **The old `Vendor__c` (Account) lookup stays in the org, unused**: nothing reads or writes it.
3. Lines are `Sundial_PO_Line__c` (master-detail), not JSON. `Sundial_Service_Line__c.Covered_By_PO__c` says which PO buys a line's material.
4. `Acumatica_PO_Id__c` (the order number) is unique.

**Decision — two statuses, and only one drives cost.**

| | `Status__c` | `Push_Status__c` |
|---|---|---|
| Says | where the PO is in its life | how the last exchange with Acumatica went |
| Values | Draft (being written) · Pending Sync (submitted and locked, no order number confirmed yet) · Synced (exists in Acumatica) · Received / Closed (Acumatica's own progress) · Cancelled. `Paid` is not used for service POs | Not Sent · Sending · Sent · Failed (clearly refused: `Status__c` returns to Draft, may be sent again) · Needs Check (no clear answer: it may exist) · Changed in Acumatica (the live PO differs from what we sent) |
| Drives cost | **Yes, alone** | **Never** |

5. **A PO counts as cost when `Status__c` is Synced, Received, Paid or Closed.** Draft, Pending Sync and Cancelled cost zero. A Needs Check PO is therefore not in the cost until a person settles it; the screen must say so.
6. **What it costs is `Net_Amount__c`** = `Total_Amount__c` less the credits. A refresh writes Acumatica's live total into `Total_Amount__c`, so a change made there is the cost here; `Pushed_Amount__c` keeps what we sent.
7. **A PO canceled in Acumatica costs zero**: the refresh sets `Status__c` = Cancelled, and its credits stop counting with it.

**Decision — the material rule.** *Material cost of a work order = the net amount of its POs that count + the material cost of the lines no counting PO covers.*
8. **A PO that covers no line still counts** (an extra purchase nobody quoted).
9. A line covered by a PO that does not count (a draft, a canceled one) keeps its own material cost. Otherwise ticking a line on a draft, or canceling the PO, would make the material free.
10. Worked example (invented numbers): $1,500 revenue; a $400 material line; $200 labor; a $450 PO covering that line; a $60 PO covering nothing → material $510, cost $710, margin 52.7%. Adding the POs on top of the lines would give $1,110 and 26.0%.
11. **The job costing card (`labor.js` `jobCosting`) and the D-094 gross margin will share this material rule and nothing else. Their labor rules stay as they are.** Built in Phase 2 as one function both call.

**Decision — who.**
12. `service.po.write` = tenant scope AND Admin / Executive. D-072 amendment 13 keeps cost from Managers, and a PO is all cost; changing that is Harmon's call.
13. Every amount on a PO, a line and a credit is in `lib/cost-gate.js`: removed from generic reads and gated in reports without `service.costing.read`. Such a caller may not filter or sort by one either (`403 COSTING_FORBIDDEN`; this now covers the price book and service lines too): a hidden column that can be filtered on still gives its value away.
14. **The generic routes never write a PO, a line or a credit** (`400 PO_READ_ONLY`, every level), nor `Covered_By_PO__c`. Credits are not cached or listed: `Sundial_PO_Credit__c` has no `Client__c`.

**Decision — the push (Phases 2 and 3, not built).**
15. Its own Lambda, `sundial-service-po`: the estimate Lambda serves public pages and Stripe webhooks and gets no Acumatica write access. It invokes itself in the background with AWS retries off. No SQS: it may deliver twice, which is the one thing a PO must not do.
16. **Never two orders for one PO.** Under a record lock: stop if an order number is stored; check the vendor live; save Sending and a ledger row (`sundial_service_po_attempts`) before the PUT; one PUT with a timeout; save the order number at once; re-read and verify account, subaccount, tax category and total. The subaccount is sent explicitly, because an item's default may be another department's. A unique index refuses a second attempt while one is unsettled.
17. **A lost response is Needs Check, never a retry.** Our PO number goes in VendorRef and is looked up by exact match (never by description). One match is adopted; several stop for a person; none needs a 10-minute wait and a person's confirmation before it may be sent again. Only a clear refusal allows an ordinary retry.
18. **After sending, the PO is read-only in Sundial for v1.** It is changed or canceled in Acumatica and refreshed.
19. `SERVICE_PO_GATE = { enabled: false }`, a constant pinned by a test, opened only by a reviewed change after a hand-proof Tim approves. Whether that proof starts in a sandbox is settled before Phase 3.
20. Acumatica is a single-credential integration (D-078): `integrationEnabled("acumatica", slug)` before any call. conops-demo can never reach it.

**Consequences.** `Sundial_PO__c` is now a tenant object, so the demo isolation check reads POs and their lines as tenant rows. The demo seed may not write any of the three PO objects.

### D-099 amendment 1 (2026-12-28): the material rule is built, and what Phase 2 settles

1. **The rule is `lib/service-material.js` `materialRule(pos)`.** It says which POs count, their net cost, and a line's effective unit material cost. It does not total lines: the costing card reads a blank quantity as 0 and the margin as 1, and with no POs each must equal its old figure exactly. A test holds frozen copies of both old formulas.
2. **A line's material is zero while a counting PO covers it, whatever its quantity or cost later becomes; its labor cost still counts.** If the line is removed, the PO still counts in full: the material was bought.
3. **The costing card reads POs live by work order**, so one with no estimate still shows them. A failed PO read is an error, never a cost that is too low.
4. **In the margin** a PO joins the period as a line does (its work order's newest non-Void invoice). A covered line counts as costed. A PO covering no line lowers the margin and never hides a missing cost; `detail.uncoveredPos` and `uncoveredPoCost` count them, because a forgotten tick is the usual cause. A PO whose only covered line was removed is one of them.
5. **The push code waits for Phase 3** (Tim). Items 15 to 19 are unchanged, but the ledger table is first written then, not in Phase 2. `lib/acumatica.js` has no timeout and repeats a PUT after a 401, so Phase 3 needs its own single-send call.
6. **If Harmon lets Managers write POs, they see the amounts on the PO screen** (whoever holds `service.po.write`). `coverableLines.materialCost` still needs `service.costing.read` (D-072 am. 13), and so do the costing card, the margin and generic reads.
7. **POs may be added to an invoiced, paid or closed work order** (Tim): supplier bills arrive late.
8. New report type `service_pos`; `estimate_lines` gained the `covered_by` PO. `po` is now a source of the margin tile, so it needs an ok `po` sync run on record.

### D-099 amendment 2 (2026-12-28): finance's answers, and the margin reads POs only when one counts

**Finance answered.**
1. **`VendorRef` may hold our PO number.** Item 17's exact-match recovery stands. Which field carries the work order number is still open.
2. **Tax is never on a PO**, and most vendors are exempt. A PO, its lines and the push carry no tax amount.
3. **Finance receives the PO when entering the bill.** Nobody receives it earlier, so `Received` follows the bill, not the delivery.

**Load.**
4. **The margin first asks once per request whether any PO of the tenant counts** (one small read of the PO cache, not an engine run). If none does, its reads are exactly the ones before D-099: 27 engine reads for the Executive overview, pinned by a test. If one does, each period's POs are read after its lines, never beside them (29).
5. **A check that fails, or gives no clear answer, makes the margin "not available" (`PO_CHECK_FAILED`).** It never means "no POs".
6. **No repeated test loads against the live database during the client's working day**: at most two dashboard loads per check, a minute apart.

### D-099 amendment 3 (2026-12-28): the vendor and item lists

1. **Vendors are copied from Acumatica once a day** (`sundial-cache-sync` `{ "task": "vendors" }`, 5:20 AM Arizona), one sign-in and one read, primary tenant only. Every Active vendor is offered (Tim).
2. **The list is never wiped.** Nothing is deleted; a failed, empty or all-inactive read writes nothing; a missing vendor is only marked inactive, and not when the read holds under 90% of the active vendors we have.
3. **A 406 is never retried.** The scheduled run skips the day if the morning's tax refresh was refused; a manual run within an hour of a refusal needs `force`. If the run log cannot be read, Acumatica is not called.
4. **Items and their subaccounts live in `sundial_service_po_items`**, filled in the Supabase Table Editor: no deploy, and nothing in this public repo. The file creates it empty.
5. `getAcumaticaEntity` takes an optional `timeoutMs` over the whole call. Without it, nothing changes for the other callers.
6. The first refresh, and so the schedule, waits for Tim's yes. The wiring script never calls Acumatica. **Done 2026-12-30 on Tim's go:** one manual run, `ok` in 6 seconds, 950 vendors read, 548 active, none marked inactive. The daily rule `sundial-cache-sync-vendors` is on.

### D-099 amendment 4 (2026-12-28): the draft routes

1. **`sundial-service-po` holds the routes; the contract is `docs/integrations/service-po-api.md`.** Every route, reads included, needs `service.po.write`, always enforced. `coverableLines.materialCost` also needs `service.costing.read`.
2. **A PO, its lines and the estimate lines it covers are saved in one all-or-nothing request** (`lib/salesforce.js` `sfSaveAll`, Salesforce's composite graph), under a lock per work order. One estimate line is on one PO: the second is refused by name.
3. **`Request_Id__c` (unique) makes a second PO from one form impossible**, even after a lost answer. It is stored with the tenant's id in front, because Salesforce keeps it unique across tenants. It is not cached.
4. **Every save writes the PO itself, even when only a line changed**, so its modstamp moves and a second editor gets `409 PO_CHANGED` with the current PO.
5. **Only a draft can be changed or canceled.** Canceling frees its lines. The reason goes in the PO's notes: it is free text, and **the activity log never holds an amount**.
6. **`push`, `refresh`, `resolve` and `credits` refuse before the PO is read**: tenant first (`INTEGRATION_NOT_ENABLED`), then the gate (`gate.js`, pinned closed). A test bundles the Lambda and fails if any Acumatica file is in it.
7. The Lambda gets the shared role and two time limits, none of the estimate Lambda's settings (Tim).
8. **Open before credits:** the permission set does not cover `Sundial_PO_Credit__c`, and whether a Pending credit already lowers the PO's net is not checked.

### D-099 amendment 5 (2026-12-30): finance's answers for the push, and how Phase 3 sends

Tim approved the Phase 3 plan on 2026-12-30. **This repo is public: no account, subaccount, item code, vendor, price or person's name is written here, in the code, in a test or in a script.** Those live in `sundial_service_po_items`, in Acumatica, or are typed on the command line.

**Finance answered.**
1. **The work order number goes in the PO's Description**, as "SVC-01234 - Customer last name" (a company customer: its company name). There is no other field for it.
2. **Our PO number goes in `VendorRef`, and finance overwrites it when entering the bill.** See item 9.
3. **The subaccount is sent on every line, from our item table**, never left to the item's default. Roofing jobs run by the roofing team have their own; those are not service work orders.
4. No tax on a PO. **Finance receives the PO when entering the bill, so Received means billed.**
5. The item list is filled. An item is ready to send only with an account, a subaccount, a tax category and a unit.
6. **Service POs are Open, never on hold.** The push sends `Hold = false`; a PO that comes back in any other status is reported, never sent again.

**How it sends** (amends items 16 and 17).
7. **`put_started_at` on the attempt is the line between "never left" and "may exist".** It is stamped by a conditional update immediately before the one PUT, so only one run can stamp it, even if AWS delivers the background event twice. A failure before the stamp always returns the PO to Draft; after it, only a clear refusal (400, 401, 403, 404, 405, 406, 422, 429) does. Anything else is Needs Check.
8. **One PO, one order, by the database.** The unique index covers `sent` and `adopted` as well as `sending` and `unknown` (`sql/2026-12-30_service_po_attempts.sql`). While an attempt is unsettled, editing, canceling and changing the covered lines are refused, by the attempts table and not only by the PO's status.
9. **A billed PO cannot be found by `VendorRef`.** A PO whose order number we hold does not care: refresh uses that number. For a lost answer, a second search looks for the same vendor's orders changed since the send whose Description starts with the work order number. **It is only shown to a person, never adopted by itself**, and sending again is refused until each one is picked or ruled out.
10. **Nothing we send may make Acumatica email a vendor.** The vendor's own email setting is read before each send; if it is on, or cannot be read, the PO is not sent.
11. BizRun is the proof tenant, reached only by `scripts/service-po-bizrun-proof.mjs` through its own secret. No Lambda ever reads that secret. `GET /Company` does not exist on our endpoint, so the second tenant check is a vendor that exists only in BizRun.
12. **The PO follows its attempt.** A run that dies leaves the two disagreeing; reading the PO or its work order puts the PO right (`sender.js` `catchUp`), and never sends.
13. Managers cannot send for now (Tim). Who types service POs today is being found out; it matters only on the opening day.
