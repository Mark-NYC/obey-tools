-- Local test for supabase/proposed/06_retention.sql. NEVER production.
-- On an empty scratch database, from the repo root:
--   psql -d scratch -f scripts/circles-test-bootstrap.sql
--   psql -d scratch -f scripts/retention-test.sql
\set ON_ERROR_STOP 1
create table public.submitted_events(user_id uuid not null references auth.users(id), person_name text not null, event_type text not null);
create table public.submitted_green_lights(user_id uuid not null references auth.users(id), person_name text not null);
alter table public.conversation_people drop constraint if exists conversation_people_user_id_fkey;
alter table public.conversation_people add foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.submitted_events drop constraint submitted_events_user_id_fkey, add foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.submitted_green_lights drop constraint submitted_green_lights_user_id_fkey, add foreign key (user_id) references auth.users(id) on delete cascade;
insert into auth.users(id, email) values
 ('f0000000-0000-4000-8000-000000000001', 'stay@example.test'), ('f0000000-0000-4000-8000-000000000002', 'leave@example.test');
insert into public.conversation_people(user_id, person_name, box_name) values
 ('f0000000-0000-4000-8000-000000000001', 'Kept', 'casual'), ('f0000000-0000-4000-8000-000000000002', 'Gone', 'casual');
\i supabase/proposed/04_conversation_box_transactional_sync.sql
-- An older maintenance copy with a different owner column.
create table circles_private.release_20261122_follow_circles(id uuid, owner_id uuid);
insert into circles_private.release_20261122_follow_circles values (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000001'), (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000002');
-- Removed people either side of the 30-day line, for two accounts.
insert into public.conversation_people_removed(record_id, user_id, rev, removed_at, person) values
 (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000001', 1, now() - interval '31 days', '{"person_name":"Old"}'),
 (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000001', 1, now() - interval '30 days 1 hour', '{"person_name":"Just over"}'),
 (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000002', 1, now() - interval '45 days', '{"person_name":"Other account"}'),
 (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000001', 1, now() - interval '29 days 23 hours', '{"person_name":"Just under"}'),
 (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000001', 1, now() - interval '29 days', '{"person_name":"Recent"}');

\i supabase/proposed/06_retention.sql
\i supabase/proposed/06_retention.sql

do $$ begin
  if circles_private.purge_expired_removed_people() is distinct from 3 then raise exception 'FAIL: purge count'; end if;
  -- Kept: everything removed less than 30 days ago, still restorable by its owner.
  if (select array_agg(person->>'person_name' order by removed_at) from public.conversation_people_removed)
     is distinct from array['Just under', 'Recent'] then raise exception 'FAIL: wrong rows purged'; end if;
  -- Running it again purges nothing more.
  if circles_private.purge_expired_removed_people() is distinct from 0 then raise exception 'FAIL: second purge'; end if;
  if (select count(*) from circles_private.backup_cb_sync_conversation_people) is distinct from 2 then raise exception 'SETUP: backup'; end if;
end $$;
set role authenticated; set request.jwt.claim.sub = 'f0000000-0000-4000-8000-000000000001';
do $$ begin
  begin perform circles_private.purge_expired_removed_people(); raise exception 'FAIL: client can call purge';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

delete from auth.users where id = 'f0000000-0000-4000-8000-000000000002';
do $$ begin
  if exists (select 1 from circles_private.backup_cb_sync_conversation_people where user_id = 'f0000000-0000-4000-8000-000000000002')
     or exists (select 1 from circles_private.release_20261122_follow_circles where owner_id = 'f0000000-0000-4000-8000-000000000002') then
    raise exception 'FAIL: deleted account still in maintenance copies';
  end if;
  if (select count(*) from circles_private.backup_cb_sync_conversation_people) is distinct from 1
     or (select count(*) from circles_private.release_20261122_follow_circles) is distinct from 1 then
    raise exception 'FAIL: other people''s backup rows touched';
  end if;
end $$;

\i supabase/proposed/06_retention_rollback.sql
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'forget_in_backups') or to_regprocedure('circles_private.purge_expired_removed_people()') is not null then
    raise exception 'FAIL: rollback';
  end if;
end $$;
select 'RETENTION TESTS: ALL PASS';
