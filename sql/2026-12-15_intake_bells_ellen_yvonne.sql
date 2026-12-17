-- sql/2026-12-15_intake_bells_ellen_yvonne.sql — D-074 amendment 6 (Paige, 2026-12-15).
--
-- Turns ON "New Service intakes" (service_new_intake) and "New Service customers"
-- (service_new_customer) for Ellen Lindner and Yvonne Bucklew. It is the same write their own
-- switch click in Settings makes (the portal writes user_preferences directly under RLS; there is
-- no Lambda route): it ADDS two keys to notify_prefs and leaves every other choice as it is.
-- Their department is NOT changed (Default Department = Service would also put them on the rate
-- sheet and the dispatch board's fallback).
--
-- Run by Tim in the Supabase SQL editor AFTER the deploy. Safe to run twice.
-- Pinned by id AND name AND tenant, so a reused id or the wrong tenant updates nothing.

-- 1. Before: expect 2 rows; neither has the two keys yet.
select p.full_name, up.notify_prefs
from public.user_preferences up
join public.profiles p on p.id = up.user_id
where p.tenant_id = 'a1W7y000007AszBEAS'
  and (p.id::text, p.full_name) in (('30fc94e1-2692-4c52-9531-fbc2cf3eb636', 'Ellen Lindner'),
                                    ('fb17d5e0-4b01-415a-a1bf-2b7f45fbab50', 'Yvonne Bucklew'));

-- 2. The change: expect "UPDATE 2" and both rows returned with the two keys true.
update public.user_preferences up
set notify_prefs = coalesce(up.notify_prefs, '{}'::jsonb) || '{"service_new_intake": true, "service_new_customer": true}'::jsonb,
    updated_at = now()
from public.profiles p
where p.id = up.user_id
  and p.tenant_id = 'a1W7y000007AszBEAS'
  and (p.id::text, p.full_name) in (('30fc94e1-2692-4c52-9531-fbc2cf3eb636', 'Ellen Lindner'),
                                    ('fb17d5e0-4b01-415a-a1bf-2b7f45fbab50', 'Yvonne Bucklew'))
returning p.full_name, up.notify_prefs;
