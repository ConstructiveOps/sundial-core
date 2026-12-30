-- 2026-12-30_service_po_attempts.sql — the attempts table, ready for sending (D-099 am. 5).
--
-- Run it once in the Supabase SQL editor BEFORE the next deploy of sundial-service-po: that code
-- reads the new columns. Safe to run twice. The table itself came with
-- sql/2026-12-28_service_po.sql and is empty; what runs today does not use it.
--
--   1. put_started_at        stamped just before the one request leaves. Blank = it never left.
--      sent                  the order exactly as sent (holds costs: never returned, service role only)
--      last_lookup_at/_result  what the last search for a lost answer found
--   2. one PO, one order     a PO whose attempt was sent or found can never start another.
--                            Until now only an unsettled attempt blocked one.
--   3. one order, one PO     an Acumatica order number can settle one attempt only

begin;

alter table public.sundial_service_po_attempts add column if not exists put_started_at     timestamptz;
alter table public.sundial_service_po_attempts add column if not exists sent               jsonb;
alter table public.sundial_service_po_attempts add column if not exists last_lookup_at     timestamptz;
alter table public.sundial_service_po_attempts add column if not exists last_lookup_result text;

-- The new rule goes on before the old one comes off, so there is never a moment with neither.
create unique index if not exists uq_sundial_service_po_attempts_one_order
  on public.sundial_service_po_attempts (po_sf_id) where outcome in ('sending', 'unknown', 'sent', 'adopted');
drop index if exists public.uq_sundial_service_po_attempts_unsettled;

create unique index if not exists uq_sundial_service_po_attempts_order_nbr
  on public.sundial_service_po_attempts (client_sf_id, order_nbr) where order_nbr is not null;

commit;

notify pgrst, 'reload schema';

-- CHECK: one row: new_columns 4, one_order true, one_po true, old_rule_gone true, browser_can_read false, attempts 0.
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'sundial_service_po_attempts'
     and column_name in ('put_started_at', 'sent', 'last_lookup_at', 'last_lookup_result')) as new_columns,
  to_regclass('public.uq_sundial_service_po_attempts_one_order') is not null as one_order,
  to_regclass('public.uq_sundial_service_po_attempts_order_nbr') is not null as one_po,
  to_regclass('public.uq_sundial_service_po_attempts_unsettled') is null as old_rule_gone,
  has_table_privilege('anon', 'public.sundial_service_po_attempts', 'select')
    or has_table_privilege('authenticated', 'public.sundial_service_po_attempts', 'select') as browser_can_read,
  (select count(*) from public.sundial_service_po_attempts) as attempts;
