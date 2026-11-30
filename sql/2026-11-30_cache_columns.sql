-- public.sundial_cache_columns() — the columns of every table, view and materialized view
-- in the public schema, as jsonb { "name": ["column", ...] } in column order (2026-11-30).
--
-- Why: every cold sundial-sf-query container read PostgREST's whole OpenAPI document before
-- its first list query. On 2026-11-30, 25 of those at once held every Supabase call for
-- 10 to 17 s. This reads pg_catalog and nothing else. Called by lib/cache-read.js
-- getCacheColumns (sundial-sf-query, sundial-dealer), service role only.
--
-- Idempotent; paste it whole and Run, before or after the Lambda deploy (until it is run,
-- the code falls back to the OpenAPI document and logs one warning per container). A column
-- added later needs nothing here, but a warm container keeps the list it read.

create or replace function public.sundial_cache_columns()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_object_agg(r.name, r.cols), '{}'::pg_catalog.jsonb)
  from (
    select c.relname::text as name,
           coalesce(
             pg_catalog.jsonb_agg(a.attname::text order by a.attnum) filter (where a.attname is not null),
             '[]'::pg_catalog.jsonb
           ) as cols
    from pg_catalog.pg_class c
    left join pg_catalog.pg_attribute a
      on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = 'public'::pg_catalog.regnamespace
      and c.relkind in ('r', 'p', 'v', 'm') -- table, partitioned table, view, materialized view
    group by c.oid, c.relname
  ) r
$$;

-- PUBLIC first, or anon / authenticated keep EXECUTE through it.
revoke all on function public.sundial_cache_columns() from public, anon, authenticated;
grant execute on function public.sundial_cache_columns() to service_role;

notify pgrst, 'reload schema';

-- Check: anon_can and authenticated_can false, service_role_can true, relations > 40 and
-- customer_columns the customer cache's column count.
select has_function_privilege('anon', 'public.sundial_cache_columns()', 'execute') as anon_can,
       has_function_privilege('authenticated', 'public.sundial_cache_columns()', 'execute') as authenticated_can,
       has_function_privilege('service_role', 'public.sundial_cache_columns()', 'execute') as service_role_can,
       (select count(*) from jsonb_object_keys(public.sundial_cache_columns())) as relations,
       jsonb_array_length(public.sundial_cache_columns() -> 'sundial_customer_cache') as customer_columns;
