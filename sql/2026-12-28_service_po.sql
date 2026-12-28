-- 2026-12-28_service_po.sql — service purchase orders, the foundation (D-099, Phase 1).
--
-- Run AFTER the Salesforce package salesforce/service-po-2026-12 is deployed, and BEFORE
-- deploying any Lambda. One file, one run, safe to run twice.
--
--   1. sundial_po_cache                  the new Sundial_PO__c fields; the retired ticket link dropped
--   2. sundial_po_line_cache             new: one row per Sundial_PO_Line__c
--   3. sundial_service_line_cache        + which PO covers the line
--   4. sundial_acumatica_vendors         new: the vendor picker's daily copy (filled in Phase 2)
--   5. sundial_service_po_attempts       new: the push ledger (written in Phase 2)
--   6. sundial_report_catalog            the rows for those columns, amounts behind service.costing.read
--
-- WHO MAY READ THEM: the service role only (RLS on, no policies, browser roles revoked).

begin;

-- 1. sundial_po_cache --------------------------------------------------------------------------
alter table public.sundial_po_cache add column if not exists service_job_sf_id     text;        -- Service_Job__c (the work order)
alter table public.sundial_po_cache add column if not exists vendor_id             text;        -- Vendor_ID__c (Acumatica VendorID)
alter table public.sundial_po_cache add column if not exists vendor_name           text;        -- Vendor_Name__c
alter table public.sundial_po_cache add column if not exists push_status           text;        -- Push_Status__c
alter table public.sundial_po_cache add column if not exists push_error            text;        -- Push_Error__c
alter table public.sundial_po_cache add column if not exists push_attempted_at     timestamptz; -- Push_Attempted_At__c
alter table public.sundial_po_cache add column if not exists pushed_amount         numeric;     -- Pushed_Amount__c
alter table public.sundial_po_cache add column if not exists acumatica_po_guid     text;        -- Acumatica_PO_Guid__c
alter table public.sundial_po_cache add column if not exists acumatica_status      text;        -- Acumatica_Status__c
alter table public.sundial_po_cache add column if not exists acumatica_total       numeric;     -- Acumatica_Total__c
alter table public.sundial_po_cache add column if not exists acumatica_synced_at   timestamptz; -- Acumatica_Synced_At__c
-- Linked_Service_Ticket__c was deleted in Salesforce. No PO has ever existed, so this is empty.
alter table public.sundial_po_cache drop column if exists linked_service_ticket_sf_id;
create index if not exists idx_sundial_po_cache_job
  on public.sundial_po_cache (client_sf_id, service_job_sf_id);

-- 2. sundial_po_line_cache ---------------------------------------------------------------------
-- Column names are lib/cache-row.js sfFieldToColumn()'s, so the sync fills them with no mapping.
create table if not exists public.sundial_po_line_cache (
  sf_id                text primary key,                    -- Salesforce record Id
  client_sf_id         text not null,                       -- Client__c (tenant isolation key)
  tenant_id            text,                                -- Client__r.Name slug (label only)
  name                 text,                                -- Name (POL-00001)
  sundial_po_sf_id     text,                                -- Sundial_PO__c (the PO)
  item_code            text,                                -- Item_Code__c (Acumatica InventoryID)
  description          text,                                -- Description__c
  quantity             numeric,                             -- Quantity__c
  unit_cost            numeric,                             -- Unit_Cost__c (cost)
  line_total           numeric,                             -- Line_Total__c (cost, formula)
  sort_order           numeric,                             -- Sort_Order__c
  acumatica_line_guid  text,                                -- Acumatica_Line_Guid__c
  created_date         timestamptz,                         -- CreatedDate
  last_synced_at       timestamptz not null default now(),
  cache_version        integer not null default 1,
  is_stale             boolean not null default false
);
create index if not exists idx_sundial_po_line_cache_po
  on public.sundial_po_line_cache (client_sf_id, sundial_po_sf_id, sort_order);
create index if not exists idx_sundial_po_line_cache_stale
  on public.sundial_po_line_cache (client_sf_id, is_stale) where is_stale = true;
alter table public.sundial_po_line_cache enable row level security;
revoke all privileges on table public.sundial_po_line_cache from public, anon, authenticated;
grant all privileges on table public.sundial_po_line_cache to service_role;

-- 3. sundial_service_line_cache ----------------------------------------------------------------
alter table public.sundial_service_line_cache add column if not exists covered_by_po_sf_id text; -- Covered_By_PO__c
create index if not exists idx_sundial_service_line_cache_covered_by_po
  on public.sundial_service_line_cache (client_sf_id, covered_by_po_sf_id) where covered_by_po_sf_id is not null;

-- 4. sundial_acumatica_vendors -----------------------------------------------------------------
-- For the picker only: the chosen vendor is read live in Acumatica before every push. A wrong
-- vendor is fixed in Acumatica, never here.
create table if not exists public.sundial_acumatica_vendors (
  tenant        text        not null,                       -- the tenant slug, like sundial_tax_zones
  vendor_id     text        not null,                       -- Acumatica VendorID
  vendor_name   text,
  vendor_class  text,
  status        text,                                       -- Acumatica's word (Active, Inactive, On Hold …)
  is_active     boolean     not null default false,         -- false = never offered
  synced_at     timestamptz not null default now(),
  primary key (tenant, vendor_id)
);
create index if not exists idx_sundial_acumatica_vendors_name
  on public.sundial_acumatica_vendors (tenant, vendor_name) where is_active;
alter table public.sundial_acumatica_vendors enable row level security;
revoke all privileges on table public.sundial_acumatica_vendors from public, anon, authenticated;
grant all privileges on table public.sundial_acumatica_vendors to service_role;

-- 5. sundial_service_po_attempts ---------------------------------------------------------------
-- One row per try at Acumatica, written BEFORE the request leaves. The unique index is the
-- last guard against a second order: while one attempt is unsettled (sending, or no clear
-- answer), the database refuses to start another for the same PO.
create table if not exists public.sundial_service_po_attempts (
  id                uuid        primary key default gen_random_uuid(),
  client_sf_id      text        not null,
  tenant_id         text,
  po_sf_id          text        not null,
  job_sf_id         text,
  vendor_ref        text        not null,                   -- the Sundial PO number sent as VendorRef: the exact-match recovery key
  outcome           text        not null default 'sending'
                    check (outcome in ('sending', 'sent', 'rejected', 'unknown', 'adopted', 'not_found')),
  amount            numeric,                                -- cost: never returned without service.costing.read
  http_status       integer,
  order_nbr         text,
  order_guid        text,
  error             text,
  actor_user_sf_id  text,
  actor_name        text,
  settled_by        text,                                   -- who confirmed a 'not_found' or adopted a match
  started_at        timestamptz not null default now(),
  finished_at       timestamptz
);
create unique index if not exists uq_sundial_service_po_attempts_unsettled
  on public.sundial_service_po_attempts (po_sf_id) where outcome in ('sending', 'unknown');
create index if not exists idx_sundial_service_po_attempts_po
  on public.sundial_service_po_attempts (client_sf_id, po_sf_id, started_at desc);
alter table public.sundial_service_po_attempts enable row level security;
revoke all privileges on table public.sundial_service_po_attempts from public, anon, authenticated;
grant all privileges on table public.sundial_service_po_attempts to service_role;

-- 6. sundial_report_catalog --------------------------------------------------------------------
-- The rows for the three tables above, exactly as sql/2026-11-03_report_catalog.sql has them
-- (a test compares the two), so that file need not be run again.
delete from public.sundial_report_catalog
  where table_name in ('sundial_service_line_cache', 'sundial_po_cache', 'sundial_po_line_cache');

-- sundial_service_line_cache (Sundial_Service_Line__c) — 25 column(s)
insert into public.sundial_report_catalog (object_key, table_name, column_name, data_type, gate, reportable, long_text) values
  ('serviceline', 'sundial_service_line_cache', 'name', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'estimate_sf_id', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'price_book_item_sf_id', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'kind', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'description', 'text', null, true, true),
  ('serviceline', 'sundial_service_line_cache', 'quantity', 'numeric', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'unit_of_measure', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'unit_price', 'numeric', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'unit_labor_price', 'numeric', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'unit_material_price', 'numeric', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'unit_labor_cost', 'numeric', 'service.costing.read', true, false),
  ('serviceline', 'sundial_service_line_cache', 'unit_material_cost', 'numeric', 'service.costing.read', true, false),
  ('serviceline', 'sundial_service_line_cache', 'price_overridden', 'boolean', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'line_total', 'numeric', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'taxable', 'boolean', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'stage', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'sort_order', 'numeric', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'show_unit_price', 'boolean', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'source', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'added_by_service_call_sf_id', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'hcp_id', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'tax_category', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'covered_by_po_sf_id', 'text', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'created_date', 'timestamp with time zone', null, true, false),
  ('serviceline', 'sundial_service_line_cache', 'sf_id', 'text', null, false, false);

-- sundial_po_cache (Sundial_PO__c) — 34 column(s)
insert into public.sundial_report_catalog (object_key, table_name, column_name, data_type, gate, reportable, long_text) values
  ('po', 'sundial_po_cache', 'ownerid_sf_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'isdeleted', 'boolean', null, false, false),
  ('po', 'sundial_po_cache', 'name', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'createddate', 'timestamp with time zone', null, true, false),
  ('po', 'sundial_po_cache', 'createdbyid_sf_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'lastmodifieddate', 'timestamp with time zone', null, true, false),
  ('po', 'sundial_po_cache', 'lastmodifiedbyid_sf_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'systemmodstamp', 'timestamp with time zone', null, true, false),
  ('po', 'sundial_po_cache', 'lastactivitydate', 'date', null, true, false),
  ('po', 'sundial_po_cache', 'lastvieweddate', 'timestamp with time zone', null, false, false),
  ('po', 'sundial_po_cache', 'lastreferenceddate', 'timestamp with time zone', null, false, false),
  ('po', 'sundial_po_cache', 'linked_solar_project_sf_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'linked_commercial_project_sf_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'acumatica_po_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'po_date', 'date', null, true, false),
  ('po', 'sundial_po_cache', 'total_amount', 'numeric', 'service.costing.read', true, false),
  ('po', 'sundial_po_cache', 'status', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'custom_acumatica_field', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'created_by_user_sf_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'notes', 'text', null, true, true),
  ('po', 'sundial_po_cache', 'total_credits_amount', 'numeric', 'service.costing.read', true, false),
  ('po', 'sundial_po_cache', 'net_amount', 'numeric', 'service.costing.read', true, false),
  ('po', 'sundial_po_cache', 'acumatica_po_guid', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'acumatica_status', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'acumatica_synced_at', 'timestamp with time zone', null, true, false),
  ('po', 'sundial_po_cache', 'acumatica_total', 'numeric', 'service.costing.read', true, false),
  ('po', 'sundial_po_cache', 'push_attempted_at', 'timestamp with time zone', null, true, false),
  ('po', 'sundial_po_cache', 'push_error', 'text', null, true, true),
  ('po', 'sundial_po_cache', 'push_status', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'pushed_amount', 'numeric', 'service.costing.read', true, false),
  ('po', 'sundial_po_cache', 'service_job_sf_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'vendor_id', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'vendor_name', 'text', null, true, false),
  ('po', 'sundial_po_cache', 'sf_id', 'text', null, false, false);

-- sundial_po_line_cache (Sundial_PO_Line__c) — 11 column(s)
insert into public.sundial_report_catalog (object_key, table_name, column_name, data_type, gate, reportable, long_text) values
  ('po_line', 'sundial_po_line_cache', 'name', 'text', null, true, false),
  ('po_line', 'sundial_po_line_cache', 'sundial_po_sf_id', 'text', null, true, false),
  ('po_line', 'sundial_po_line_cache', 'acumatica_line_guid', 'text', null, true, false),
  ('po_line', 'sundial_po_line_cache', 'description', 'text', null, true, false),
  ('po_line', 'sundial_po_line_cache', 'item_code', 'text', null, true, false),
  ('po_line', 'sundial_po_line_cache', 'quantity', 'numeric', null, true, false),
  ('po_line', 'sundial_po_line_cache', 'sort_order', 'numeric', null, true, false),
  ('po_line', 'sundial_po_line_cache', 'unit_cost', 'numeric', 'service.costing.read', true, false),
  ('po_line', 'sundial_po_line_cache', 'line_total', 'numeric', 'service.costing.read', true, false),
  ('po_line', 'sundial_po_line_cache', 'created_date', 'timestamp with time zone', null, true, false),
  ('po_line', 'sundial_po_line_cache', 'sf_id', 'text', null, false, false);

commit;

notify pgrst, 'reload schema';

-- CHECK: one row. new_po_columns 11, old_ticket_column 0, tables_closed 3, ungated_amounts 0.
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'sundial_po_cache'
     and column_name in ('service_job_sf_id','vendor_id','vendor_name','push_status','push_error','push_attempted_at','pushed_amount',
                         'acumatica_po_guid','acumatica_status','acumatica_total','acumatica_synced_at')) as new_po_columns,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'sundial_po_cache'
     and column_name = 'linked_service_ticket_sf_id') as old_ticket_column,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname in ('sundial_po_line_cache','sundial_acumatica_vendors','sundial_service_po_attempts')
       and c.relrowsecurity and not has_table_privilege('anon', c.oid, 'select')
       and not has_table_privilege('authenticated', c.oid, 'select')) as tables_closed,
  (select count(*) from public.sundial_report_catalog where gate is null and (
       (table_name = 'sundial_po_cache' and column_name in ('total_amount','total_credits_amount','net_amount','pushed_amount','acumatica_total'))
    or (table_name = 'sundial_po_line_cache' and column_name in ('unit_cost','line_total')))) as ungated_amounts;
