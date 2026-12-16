-- sql/2026-12-16_dashboard_indexes.sql — date indexes for the dashboards' period filters (D-094).
--
-- WHY. Every dashboard figure is a report-engine run filtered to a period on one date column
-- ("leads with Lead Date in December"). None of those columns had an index, so each run read
-- the whole tenant: the customer cache is 39,742 rows / 85 MB. One read alone is quick; the
-- Executive overview starts ~27 of them six at a time, and on 2026-12-16 the customer ones took
-- 3.6–5.9 s EACH inside the database (sundial_report_run: mean 1.0 s, max 17.8 s over 803
-- calls, pg_stat_statements), so widgets passed their 8 s limit and the page took 7–22 s.
-- With these indexes a period filter reads only that period's rows.
--
-- WHAT. One btree on (client_sf_id, <date column>) per column a dashboard filters a period on,
-- on the tables big enough to matter. sundial_report_run's tenant clause and the period
-- filter are both literals, so the planner uses them as an index range. Nothing in the Lambda
-- changes; the numbers are the same, only the reads are smaller.
--   customer  lead_date              Leads, Lead to appointment, Cost per lead
--             appointment_set_date   Lead to appointment
--             appointment_datetime   Appointment to sale
--   solar     contract_date          Sales $, GP %, Cost per acquisition
--             install_complete       Cycle time
--   invoice   invoice_date           Revenue, Average ticket, the 12-month trend, hours, margin
--
-- RUN. Paste the whole file into the Supabase SQL Editor and Run. Building an index briefly
-- blocks WRITES to its table (a cache sync upsert waits; reads carry on) — seconds on these
-- sizes. One transaction: on any failure nothing is half-built, and a re-run is safe (if not
-- exists). A new client's project needs it too (docs/multi-client-deployment.md).

set statement_timeout = '10min';
set lock_timeout = '60s';

create index if not exists idx_customer_cache_lead_date
  on public.sundial_customer_cache (client_sf_id, lead_date);
create index if not exists idx_customer_cache_appointment_set_date
  on public.sundial_customer_cache (client_sf_id, appointment_set_date);
create index if not exists idx_customer_cache_appointment_datetime
  on public.sundial_customer_cache (client_sf_id, appointment_datetime);
create index if not exists idx_solar_cache_contract_date
  on public.sundial_solar_cache (client_sf_id, contract_date);
create index if not exists idx_solar_cache_install_complete
  on public.sundial_solar_cache (client_sf_id, install_complete);
create index if not exists idx_service_invoice_cache_invoice_date
  on public.sundial_service_invoice_cache (client_sf_id, invoice_date);

-- Fresh statistics so the planner sees the new indexes at once.
analyze public.sundial_customer_cache;
analyze public.sundial_solar_cache;
analyze public.sundial_service_invoice_cache;

-- Check: expect 6 rows.
select tablename, indexname
  from pg_indexes
 where schemaname = 'public'
   and indexname in ('idx_customer_cache_lead_date', 'idx_customer_cache_appointment_set_date',
                     'idx_customer_cache_appointment_datetime', 'idx_solar_cache_contract_date',
                     'idx_solar_cache_install_complete', 'idx_service_invoice_cache_invoice_date')
 order by 1, 2;
