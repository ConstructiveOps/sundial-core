-- sql/2026-12-03_search_speed.sql — trigram indexes for the cache search (2026-12-03).
--
-- WHY. The Customers page search (GET /sf/customer?q=) and the header's global search
-- (GET /sf/search) filter with `column ILIKE '%word%'` over every searchable column
-- (lib/cache-read.js searchOrExpr / SEARCH_FIELDS). No ordinary index can answer that, so
-- every search read the whole tenant: on 2026-12-03 "smith main" over the customer cache
-- rejected 39,586 rows in 3,305 ms, and with count: "exact" PostgREST does it twice. A few
-- of those at once filled the database's CPU; the sundial-sf-query-upstream-timeouts alarm
-- fired 4 times on 12-02 / 12-03 and other users' list reads timed out with them.
--
-- WHAT. One GIN trigram index (pg_trgm) per searchable column of the five global-search
-- cache tables. Postgres answers "every word in some column, or the phone digits" by
-- combining them (BitmapOr per word, BitmapAnd across words), so NOTHING in the Lambda
-- changes and a search finds exactly what it found before.
--   - The column list below mirrors SEARCH_FIELDS[*].cache for customer / solar / roofing /
--     job / estimate; sql/2026-12-03_search_speed.test.js fails if the two drift. A new
--     search column = a new line here + a re-run.
--   - A column the table lacks (a new client's project) or that is not text is skipped;
--     the check query at the end shows it.
--   - Words of one or two letters cannot use a trigram index. A multi-word search uses the
--     index for its longer words and checks the short one on those rows only; a search that
--     is a single two-letter word ("jo") still reads the table, as before.
--
-- RUN. Paste the whole file into the Supabase SQL Editor and Run, outside working hours:
-- building each index briefly blocks WRITES to its table (cache sync upserts wait; reads
-- carry on). The paste is one transaction, so if anything fails nothing is half-built, and
-- running it again is safe (create index if not exists). A new client's project needs it
-- too (docs/multi-client-deployment.md).
--
-- The postgres role has no statement_timeout of its own, so the server's 2 min applies to
-- each statement — and the DO block that builds every index is ONE statement. 10 min here
-- removes that risk; the build is expected to take seconds. lock_timeout 60 s: an index
-- waits at most a minute for a running sync write, then the paste fails cleanly (re-run).

set statement_timeout = '10min';
set lock_timeout = '60s';

create extension if not exists pg_trgm with schema extensions;

do $$
declare
  r record;
  idx text;
begin
  for r in
    select t.tbl, t.col
    from (values
      -- customer (SEARCH_FIELDS.customer.cache)
      ('sundial_customer_cache', 'first_name'),
      ('sundial_customer_cache', 'last_name'),
      ('sundial_customer_cache', 'name'),
      ('sundial_customer_cache', 'company_name'),
      ('sundial_customer_cache', 'primary_email'),
      ('sundial_customer_cache', 'primary_phone'),
      ('sundial_customer_cache', 'alternate_contact_phone'),
      ('sundial_customer_cache', 'alternate_contact_email'),
      ('sundial_customer_cache', 'street'),
      ('sundial_customer_cache', 'city'),
      ('sundial_customer_cache', 'postal_code'),
      -- solar (SEARCH_FIELDS.solar.cache)
      ('sundial_solar_cache', 'project_name'),
      ('sundial_solar_cache', 'customer_name_at_creation'),
      ('sundial_solar_cache', 'first_name'),
      ('sundial_solar_cache', 'last_name'),
      ('sundial_solar_cache', 'address_at_creation'),
      ('sundial_solar_cache', 'address'),
      ('sundial_solar_cache', 'primary_phone_at_creation'),
      ('sundial_solar_cache', 'primary_email_at_creation'),
      -- roofing (SEARCH_FIELDS.roofing.cache)
      ('sundial_roofing_cache', 'project_name'),
      ('sundial_roofing_cache', 'customer_name_at_creation'),
      ('sundial_roofing_cache', 'first_name'),
      ('sundial_roofing_cache', 'last_name'),
      ('sundial_roofing_cache', 'address_at_creation'),
      ('sundial_roofing_cache', 'primary_phone_at_creation'),
      ('sundial_roofing_cache', 'primary_email_at_creation'),
      -- job (SEARCH_FIELDS.job.cache)
      ('sundial_service_job_cache', 'name'),
      ('sundial_service_job_cache', 'customer_name_at_creation'),
      ('sundial_service_job_cache', 'billing_reference'),
      ('sundial_service_job_cache', 'address_at_creation'),
      ('sundial_service_job_cache', 'primary_phone_at_creation'),
      ('sundial_service_job_cache', 'primary_email_at_creation'),
      -- estimate (SEARCH_FIELDS.estimate.cache)
      ('sundial_estimate_cache', 'name'),
      ('sundial_estimate_cache', 'customer_name_at_creation'),
      ('sundial_estimate_cache', 'template_name'),
      ('sundial_estimate_cache', 'address_at_creation'),
      ('sundial_estimate_cache', 'primary_phone_at_creation'),
      ('sundial_estimate_cache', 'primary_email_at_creation'),
      ('sundial_estimate_cache', 'bill_to_name')
    ) as t(tbl, col)
    join pg_catalog.pg_attribute a
      on a.attrelid = pg_catalog.to_regclass('public.' || t.tbl)
     and a.attname = t.col
     and a.attnum > 0
     and not a.attisdropped
    where a.atttypid in ('text'::regtype, 'varchar'::regtype)
  loop
    -- trgm_customer_cache_first_name etc. (the "sundial_" prefix dropped to stay under 63).
    idx := 'trgm_' || substr(r.tbl, 9) || '_' || r.col;
    execute format(
      'create index if not exists %I on public.%I using gin (%I extensions.gin_trgm_ops)',
      idx, r.tbl, r.col
    );
  end loop;
end
$$;

-- Fresh statistics so the planner knows the new indexes' worth at once.
do $$
declare
  t text;
begin
  foreach t in array array['sundial_customer_cache', 'sundial_solar_cache', 'sundial_roofing_cache',
                           'sundial_service_job_cache', 'sundial_estimate_cache'] loop
    if pg_catalog.to_regclass('public.' || t) is not null then
      execute format('analyze public.%I', t);
    end if;
  end loop;
end
$$;

-- Start Query Performance's numbers from tonight, so tomorrow's search times are not mixed
-- with six months of slow ones. Its own block with a handler: if the reset is missing or
-- not permitted, the indexes above are kept and the paste still succeeds.
do $$
begin
  perform extensions.pg_stat_statements_reset();
exception when others then
  raise notice 'pg_stat_statements_reset skipped: %', sqlerrm;
end
$$;

-- Check: one row per table. expected = search columns that exist on the table as text;
-- present_valid = those with a valid trigram index; ok = true when they match; missing
-- lists any column still without one; skipped lists search columns the table lacks.
with wanted(tbl, col) as (
  values
    ('sundial_customer_cache', 'first_name'), ('sundial_customer_cache', 'last_name'),
    ('sundial_customer_cache', 'name'), ('sundial_customer_cache', 'company_name'),
    ('sundial_customer_cache', 'primary_email'), ('sundial_customer_cache', 'primary_phone'),
    ('sundial_customer_cache', 'alternate_contact_phone'), ('sundial_customer_cache', 'alternate_contact_email'),
    ('sundial_customer_cache', 'street'), ('sundial_customer_cache', 'city'),
    ('sundial_customer_cache', 'postal_code'),
    ('sundial_solar_cache', 'project_name'), ('sundial_solar_cache', 'customer_name_at_creation'),
    ('sundial_solar_cache', 'first_name'), ('sundial_solar_cache', 'last_name'),
    ('sundial_solar_cache', 'address_at_creation'), ('sundial_solar_cache', 'address'),
    ('sundial_solar_cache', 'primary_phone_at_creation'), ('sundial_solar_cache', 'primary_email_at_creation'),
    ('sundial_roofing_cache', 'project_name'), ('sundial_roofing_cache', 'customer_name_at_creation'),
    ('sundial_roofing_cache', 'first_name'), ('sundial_roofing_cache', 'last_name'),
    ('sundial_roofing_cache', 'address_at_creation'), ('sundial_roofing_cache', 'primary_phone_at_creation'),
    ('sundial_roofing_cache', 'primary_email_at_creation'),
    ('sundial_service_job_cache', 'name'), ('sundial_service_job_cache', 'customer_name_at_creation'),
    ('sundial_service_job_cache', 'billing_reference'), ('sundial_service_job_cache', 'address_at_creation'),
    ('sundial_service_job_cache', 'primary_phone_at_creation'), ('sundial_service_job_cache', 'primary_email_at_creation'),
    ('sundial_estimate_cache', 'name'), ('sundial_estimate_cache', 'customer_name_at_creation'),
    ('sundial_estimate_cache', 'template_name'), ('sundial_estimate_cache', 'address_at_creation'),
    ('sundial_estimate_cache', 'primary_phone_at_creation'), ('sundial_estimate_cache', 'primary_email_at_creation'),
    ('sundial_estimate_cache', 'bill_to_name')
),
judged as (
  select w.tbl, w.col,
         a.attname is not null and a.atttypid in ('text'::regtype, 'varchar'::regtype) as expected,
         coalesce(i.indisvalid and i.indisready, false) as present_valid
  from wanted w
  left join pg_catalog.pg_attribute a
    on a.attrelid = pg_catalog.to_regclass('public.' || w.tbl) and a.attname = w.col
   and a.attnum > 0 and not a.attisdropped
  left join pg_catalog.pg_class ic
    on ic.relname = 'trgm_' || substr(w.tbl, 9) || '_' || w.col
   and ic.relnamespace = 'public'::regnamespace
  left join pg_catalog.pg_index i on i.indexrelid = ic.oid
)
select tbl as cache_table,
       count(*) filter (where expected) as expected,
       count(*) filter (where expected and present_valid) as present_valid,
       count(*) filter (where expected) = count(*) filter (where expected and present_valid) as ok,
       coalesce(string_agg(col, ', ') filter (where expected and not present_valid), '') as missing,
       coalesce(string_agg(col, ', ') filter (where not expected), '') as skipped,
       (select extversion from pg_catalog.pg_extension where extname = 'pg_trgm') as pg_trgm
from judged
group by tbl
order by tbl;
