-- sql/2026-12-16_dashboards.sql — Reporting R2: dashboards, their widgets and assignments,
-- the marketing spend table, and the job-comment activity view (D-094).
--
-- Every table here is SERVICE ROLE ONLY, like sundial_reports and the caches: RLS on, no
-- browser policies, EXECUTE / SELECT revoked from anon and authenticated. The browser talks
-- to the sundial-reports Lambda (GET /dashboards/me, /dashboards/marketing-spend), which
-- takes the tenant from the verified JWT, never from the request.
--
-- RUN ORDER (one session, top to bottom):
--   1. sql/2026-12-16_dashboard_cache_columns.sql   (lastmodifieddate on four caches)
--   2. THIS FILE
--   3. sql/2026-11-03_report_catalog.sql             (regenerated: the new columns + the two
--                                                      local objects below)
-- Then the four full resyncs (job, servicecall, estimate, serviceinvoice).
--
-- Idempotent: `if not exists` / `create or replace` throughout; safe to run twice.

begin;

-- ---------------------------------------------------------------------------------------
-- 1. Dashboards
-- ---------------------------------------------------------------------------------------
create table if not exists public.sundial_dashboards (
  id            uuid primary key default gen_random_uuid(),
  client_sf_id  text not null,                                   -- the tenant (Client__c)
  name          text not null check (char_length(name) between 1 and 120),
  description   text check (description is null or char_length(description) <= 2000),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    text,                                            -- who / which script
  updated_by    text,
  unique (client_sf_id, name),
  -- The composite key the two child tables point at, so a child can never sit in another
  -- tenant than its dashboard.
  unique (id, client_sf_id)
);

-- Who gets which dashboard. Resolution (lib/dashboards.js): the user's own row, then their
-- Default_Department__c, then their Access_Level__c, then nothing. One dashboard per target;
-- one dashboard may have many targets (the Executive overview → Dan King AND Paige King).
create table if not exists public.sundial_dashboard_assignments (
  id            uuid primary key default gen_random_uuid(),
  client_sf_id  text not null,
  dashboard_id  uuid not null,
  kind          text not null check (kind in ('user', 'department', 'access_level')),
  -- user: the Sundial_User__c id (survives a re-invite, which a login id would not);
  -- department / access_level: the picklist value.
  value         text not null check (char_length(value) between 1 and 80),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    text,
  updated_by    text,
  unique (client_sf_id, kind, value),
  foreign key (dashboard_id, client_sf_id)
    references public.sundial_dashboards (id, client_sf_id) on delete cascade
);
create index if not exists idx_sundial_dashboard_assignments_dashboard
  on public.sundial_dashboard_assignments (dashboard_id);

-- A widget runs ONE thing: a metric from lib/dashboard-metrics.js (source 'metric'), or a
-- saved report (source 'report'), run as the VIEWER with the viewer's gates. A deleted
-- report leaves report_id null and the widget reads "not available: the report was deleted".
create table if not exists public.sundial_dashboard_widgets (
  id              uuid primary key default gen_random_uuid(),
  client_sf_id    text not null,
  dashboard_id    uuid not null,
  -- Position on a 12-column grid.
  x               integer not null check (x between 0 and 11),
  y               integer not null check (y between 0 and 200),
  w               integer not null check (w between 1 and 12),
  h               integer not null check (h between 1 and 12),
  type            text not null check (type in ('tile', 'trend', 'bar', 'table', 'list')),
  title           text not null check (char_length(title) between 1 and 120),
  source          text not null check (source in ('metric', 'report')),
  metric_key      text check (metric_key is null or metric_key ~ '^[a-z][a-z0-9_.]{1,79}$'),
  report_id       uuid references public.sundial_reports (id) on delete set null,
  -- null = follow the page's period.
  default_period  text check (default_period is null or default_period in ('mtd', 'last_month', 'qtd', 'ytd')),
  comparison      text not null default 'previous_period'
                  check (comparison in ('previous_period', 'last_month', 'same_period_last_year', 'none')),
  options         jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      text,
  updated_by      text,
  check (x + w <= 12),
  check (
    (source = 'metric' and metric_key is not null and report_id is null)
    or (source = 'report' and metric_key is null)
  ),
  foreign key (dashboard_id, client_sf_id)
    references public.sundial_dashboards (id, client_sf_id) on delete cascade
);
create index if not exists idx_sundial_dashboard_widgets_dashboard
  on public.sundial_dashboard_widgets (dashboard_id, y, x);

-- ---------------------------------------------------------------------------------------
-- 2. Marketing spend — Admin / Executive enter it; cost per lead / per acquisition read it.
-- ---------------------------------------------------------------------------------------
-- One amount per tenant × month × lead source. `sf_id` is the engine's record key (every
-- table the report engine reads has one); here it is just the row id as text.
create table if not exists public.sundial_marketing_spend (
  id            uuid primary key default gen_random_uuid(),
  sf_id         text generated always as (id::text) stored,
  client_sf_id  text not null,
  month         date not null check (extract(day from month) = 1),
  lead_source   text not null check (char_length(lead_source) between 1 and 255),
  amount        numeric(12, 2) not null check (amount >= 0),
  notes         text check (notes is null or char_length(notes) <= 500),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    text,
  updated_by    text,
  unique (client_sf_id, month, lead_source)
);
create unique index if not exists idx_sundial_marketing_spend_sf_id on public.sundial_marketing_spend (sf_id);

-- PUT /dashboards/marketing-spend: the year's whole grid, atomically. Rows of that year the
-- grid no longer names are deleted; the rest are inserted or updated. The Lambda has already
-- checked the action (dashboards.spend.write) and each lead source against the live
-- picklist; this re-checks the shape so nothing malformed lands whatever calls it.
create or replace function public.sundial_marketing_spend_put(
  p_client_sf_id text, p_year integer, p_rows jsonb, p_actor text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r jsonb;
  m date;
  src text;
  amt numeric;
  nts text;
  n_upserted integer := 0;
  n_deleted integer := 0;
begin
  if p_client_sf_id is null or p_client_sf_id !~ '^[A-Za-z0-9]{15,18}$' then
    raise exception 'sundial_marketing_spend_put: bad tenant';
  end if;
  if p_year is null or p_year < 2000 or p_year > 2100 then
    raise exception 'sundial_marketing_spend_put: bad year';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 2400 then
    raise exception 'sundial_marketing_spend_put: rows must be an array of at most 2400';
  end if;

  create temporary table __spend (month date, lead_source text, amount numeric(12, 2), notes text,
                                  primary key (month, lead_source)) on commit drop;
  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      m := (r ->> 'month')::date;
    exception when others then
      raise exception 'sundial_marketing_spend_put: bad month %', coalesce(r ->> 'month', '(null)');
    end;
    if m is null or extract(day from m) <> 1 or extract(year from m) <> p_year then
      raise exception 'sundial_marketing_spend_put: month % is not the first of a month in %', r ->> 'month', p_year;
    end if;
    src := btrim(coalesce(r ->> 'leadSource', ''));
    if char_length(src) < 1 or char_length(src) > 255 then
      raise exception 'sundial_marketing_spend_put: bad lead source';
    end if;
    begin
      amt := (r ->> 'amount')::numeric;
    exception when others then
      raise exception 'sundial_marketing_spend_put: bad amount';
    end;
    if amt is null or amt < 0 or amt >= 10000000000 then
      raise exception 'sundial_marketing_spend_put: bad amount';
    end if;
    nts := nullif(btrim(coalesce(r ->> 'notes', '')), '');
    if nts is not null and char_length(nts) > 500 then
      raise exception 'sundial_marketing_spend_put: notes over 500 characters';
    end if;
    begin
      insert into __spend values (m, src, round(amt, 2), nts);
    exception when unique_violation then
      raise exception 'sundial_marketing_spend_put: % / % is listed twice', m, src;
    end;
  end loop;

  delete from public.sundial_marketing_spend s
   where s.client_sf_id = p_client_sf_id
     and s.month >= make_date(p_year, 1, 1) and s.month < make_date(p_year + 1, 1, 1)
     and not exists (select 1 from __spend t where t.month = s.month and t.lead_source = s.lead_source);
  get diagnostics n_deleted = row_count;

  insert into public.sundial_marketing_spend (client_sf_id, month, lead_source, amount, notes, created_by, updated_by)
  select p_client_sf_id, t.month, t.lead_source, t.amount, t.notes, p_actor, p_actor from __spend t
  on conflict (client_sf_id, month, lead_source) do update
     set amount = excluded.amount, notes = excluded.notes, updated_at = now(), updated_by = excluded.updated_by
   where (sundial_marketing_spend.amount, sundial_marketing_spend.notes)
         is distinct from (excluded.amount, excluded.notes);
  get diagnostics n_upserted = row_count;

  return jsonb_build_object('upserted', n_upserted, 'deleted', n_deleted);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 3. Job comment activity — what "a note on the job" means for "jobs untouched for two
--    weeks". One row per comment on a job: its id, the job's tenant and the time. Never
--    the text, the author or the private flag. The tenant is the JOB's (comments.tenant_id
--    holds the Client__c id, and must match it).
-- ---------------------------------------------------------------------------------------
create or replace view public.sundial_job_comment_activity as
select c.id::text   as sf_id,
       j.client_sf_id,
       c.record_id  as job_sf_id,
       c.created_at as created_at
  from public.comments c
  join public.sundial_service_job_cache j
    on j.sf_id = c.record_id
   and j.client_sf_id = c.tenant_id
 where c.record_object = 'job';

-- ---------------------------------------------------------------------------------------
-- 4. Access — service role only. PUBLIC first, or anon / authenticated keep it through it.
-- ---------------------------------------------------------------------------------------
alter table public.sundial_dashboards enable row level security;
alter table public.sundial_dashboard_assignments enable row level security;
alter table public.sundial_dashboard_widgets enable row level security;
alter table public.sundial_marketing_spend enable row level security;

revoke all on public.sundial_dashboards from public, anon, authenticated;
revoke all on public.sundial_dashboard_assignments from public, anon, authenticated;
revoke all on public.sundial_dashboard_widgets from public, anon, authenticated;
revoke all on public.sundial_marketing_spend from public, anon, authenticated;
revoke all on public.sundial_job_comment_activity from public, anon, authenticated;
revoke all on function public.sundial_marketing_spend_put(text, integer, jsonb, text) from public, anon, authenticated;

grant select, insert, update, delete on public.sundial_dashboards to service_role;
grant select, insert, update, delete on public.sundial_dashboard_assignments to service_role;
grant select, insert, update, delete on public.sundial_dashboard_widgets to service_role;
grant select, insert, update, delete on public.sundial_marketing_spend to service_role;
grant select on public.sundial_job_comment_activity to service_role;
grant execute on function public.sundial_marketing_spend_put(text, integer, jsonb, text) to service_role;

commit;

notify pgrst, 'reload schema';

-- Check (expect 4 tables, 1 view, rls on for all four tables):
select c.relname, c.relkind, c.relrowsecurity
  from pg_class c
 where c.relnamespace = 'public'::regnamespace
   and c.relname in ('sundial_dashboards', 'sundial_dashboard_assignments', 'sundial_dashboard_widgets',
                     'sundial_marketing_spend', 'sundial_job_comment_activity')
 order by 1;
