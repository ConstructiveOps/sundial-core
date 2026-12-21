-- 2026-12-21_change_requests.sql — "Request a change" (D-098; contract:
-- docs/sundial-template/CHANGE-REQUESTS.md §4). Served by lambdas/sundial-notify requests.js.
--
-- public.sundial_change_requests          one request a Super Admin sent from the portal
-- public.sundial_change_request_messages  the conversation on it
--
-- Column names follow the contract, with this repo's words for three of them:
--   requester_id → requester_profile_id, author_id → author_profile_id (profiles.id =
--   auth.users.id, from the verified JWT; no foreign key, a deleted login keeps its requests),
--   created_date → created_at.
--   path        the portal path, never with an origin
--   marks       coordinates are fractions of the picture (0–1)
--   image_key / clean_image_key   S3 keys under SUNDIAL/_requests/{client_sf_id}/{id}/, stored
--               with KMS encryption because the bucket is publicly readable (D-098). The browser
--               only ever gets a 15-minute link.
--
-- WHO MAY READ THEM: the service role only (RLS on, no policies, browser roles revoked) — who
-- sees what is lib/change-requests.js changeRequestRights(). Re-runnable.

create table if not exists public.sundial_change_requests (
  id                   uuid primary key default gen_random_uuid(),
  client_sf_id         text not null,
  requester_profile_id uuid not null,
  requester_name       text,
  requester_level      text,
  text                 text not null check (char_length(text) between 1 and 4000),
  status               text not null default 'new' check (status in ('new', 'in_progress', 'question', 'done', 'declined')),
  path                 text not null check (path like '/%'),
  route                text,
  record_type          text,
  record_id            text,
  marks                jsonb not null default '[]'::jsonb check (jsonb_typeof(marks) = 'array'),
  context              jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object'),
  image_key            text check (image_key like 'SUNDIAL/\_requests/%'),
  clean_image_key      text check (clean_image_key like 'SUNDIAL/\_requests/%'),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists idx_sundial_change_requests_client
  on public.sundial_change_requests (client_sf_id, created_at desc);
create index if not exists idx_sundial_change_requests_requester
  on public.sundial_change_requests (requester_profile_id);

alter table public.sundial_change_requests enable row level security;
revoke all privileges on table public.sundial_change_requests from public, anon, authenticated;
grant all privileges on table public.sundial_change_requests to service_role;

create table if not exists public.sundial_change_request_messages (
  id                uuid primary key default gen_random_uuid(),
  request_id        uuid not null references public.sundial_change_requests (id) on delete cascade,
  author_profile_id uuid not null,
  author_name       text,
  body              text not null check (char_length(body) between 1 and 4000),
  image_key         text check (image_key like 'SUNDIAL/\_requests/%'),
  created_at        timestamptz not null default now()
);

create index if not exists idx_sundial_change_request_messages_request
  on public.sundial_change_request_messages (request_id, created_at);

alter table public.sundial_change_request_messages enable row level security;
revoke all privileges on table public.sundial_change_request_messages from public, anon, authenticated;
grant all privileges on table public.sundial_change_request_messages to service_role;

-- Check (in the SQL editor) — two rows; rls true, policies 0 and both privilege columns false on each:
select c.relname as table_name,
       c.relrowsecurity as rls,
       (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
       has_table_privilege('anon', c.oid, 'select') as anon_can_read,
       has_table_privilege('authenticated', c.oid, 'select') as authenticated_can_read
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname in ('sundial_change_requests', 'sundial_change_request_messages')
 order by 1;
