-- 2026-12-28_service_po_items.sql — the items a service purchase order may use (D-099 am. 3).
--
-- Run it any time after sql/2026-12-28_service_po.sql. Safe to run twice. It creates the table
-- EMPTY: fill it in the Supabase Table Editor, no deploy needed. An empty table still lets a
-- draft PO save; sending (Phase 3) refuses a line with no item code, or an item with no
-- subaccount.
--
-- NEVER put Harmon's rows in this file or anywhere in the repo: it is public on GitHub.
--
-- WHO MAY READ IT: the service role only (RLS on, no policies, browser roles revoked).

begin;

create table if not exists public.sundial_service_po_items (
  tenant        text     not null check (tenant = lower(btrim(tenant)) and tenant <> ''),   -- the tenant slug ('harmon')
  item_code     text     not null check (item_code = btrim(item_code) and item_code <> ''), -- Acumatica InventoryID, exactly
  label         text     not null check (btrim(label) <> ''),                               -- what the office sees
  account       text,                                                                       -- GL account; text keeps leading zeros
  subaccount    text,                                                                       -- blank = not ready to send
  tax_category  text,                                                                       -- Acumatica TaxCategory; a PO never carries a tax amount
  uom           text,                                                                       -- Acumatica's unit (EACH, FOOT)
  is_active     boolean  not null default true,                                             -- false = never offered
  sort_order    integer  not null default 0,
  primary key (tenant, item_code)
);
alter table public.sundial_service_po_items enable row level security;
revoke all privileges on table public.sundial_service_po_items from public, anon, authenticated;
grant all privileges on table public.sundial_service_po_items to service_role;

commit;

notify pgrst, 'reload schema';

-- CHECK: one row. rls true, policies 0, browser_can_read false, server_can_write true. item_rows is 0 the first time.
select
  c.relrowsecurity as rls,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
  has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select') as browser_can_read,
  has_table_privilege('service_role', c.oid, 'insert') as server_can_write,
  (select count(*) from public.sundial_service_po_items) as item_rows
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'sundial_service_po_items';
