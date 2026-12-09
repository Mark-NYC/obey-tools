-- Local test for supabase/proposed/03_block_bulk_delete.sql. NEVER production.
--   psql -d scratch -f scripts/circles-test-bootstrap.sql
--   psql -d scratch -f supabase/migrations/20261122120000_follow_multiplying_circles.sql
--   psql -d scratch -f scripts/block-bulk-delete-test.sql
\set ON_ERROR_STOP 1
create table if not exists public.submitted_events(user_id uuid, person_name text, event_type text);
create table if not exists public.submitted_green_lights(user_id uuid, person_name text);
alter table public.submitted_events enable row level security;
alter table public.submitted_green_lights enable row level security;
create policy ev_own on public.submitted_events for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy gl_own on public.submitted_green_lights for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, delete on public.submitted_events, public.submitted_green_lights to authenticated;
insert into auth.users(id, email) values ('b0000000-0000-4000-8000-000000000001', 'cb@example.test');
insert into public.conversation_people(user_id, person_name, box_name, person_note) values
 ('b0000000-0000-4000-8000-000000000001', 'Ada', 'casual', 'v1'),
 ('b0000000-0000-4000-8000-000000000001', 'Ada', 'casual', 'v2'),
 ('b0000000-0000-4000-8000-000000000001', 'Bo', 'meaningful', null);
insert into public.submitted_events values ('b0000000-0000-4000-8000-000000000001', 'Ada', 'spiritual'), ('b0000000-0000-4000-8000-000000000001', 'Bo', 'discovery');
insert into public.submitted_green_lights values ('b0000000-0000-4000-8000-000000000001', 'Ada'), ('b0000000-0000-4000-8000-000000000001', 'Bo');

\i supabase/proposed/03_block_bulk_delete.sql

set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000001';
-- Old client: delete everything for the user -> refused on all three tables, nothing removed.
do $$ begin
  begin delete from public.conversation_people where user_id = auth.uid(); raise exception 'FAIL: bulk people delete allowed';
  exception when insufficient_privilege then null; end;
  begin delete from public.submitted_events where user_id = auth.uid(); raise exception 'FAIL: bulk events delete allowed';
  exception when insufficient_privilege then null; end;
  begin delete from public.submitted_green_lights where user_id = auth.uid(); raise exception 'FAIL: bulk lights delete allowed';
  exception when insufficient_privilege then null; end;
end $$;
do $$ begin if (select count(*) from public.conversation_people) <> 3 then raise exception 'FAIL: rows lost'; end if; end $$;
-- New client: one exact old version; and both versions of ONE person (long-note fallback).
delete from public.conversation_people where user_id = auth.uid() and person_name = 'Ada' and person_note = 'v1';
insert into public.conversation_people(user_id, person_name, box_name, person_note) values (auth.uid(), 'Ada', 'casual', 'v3');
delete from public.conversation_people where user_id = auth.uid() and person_name = 'Ada' and box_name = 'casual' and person_note like 'v%';
delete from public.submitted_events where user_id = auth.uid() and person_name = 'Ada' and event_type = 'spiritual';
delete from public.submitted_green_lights where user_id = auth.uid() and person_name = 'Bo';
do $$ begin if (select count(*) from public.conversation_people) <> 1 or (select count(*) from public.submitted_events) <> 1 or (select count(*) from public.submitted_green_lights) <> 1 then raise exception 'FAIL: per-person deletes'; end if; end $$;
-- Server-side (account deletion runs as the function owner): bulk allowed.
reset role;
delete from public.submitted_events where user_id = 'b0000000-0000-4000-8000-000000000001';
insert into public.conversation_people(user_id, person_name, box_name) values ('b0000000-0000-4000-8000-000000000001', 'Cy', 'casual');
delete from public.conversation_people where user_id = 'b0000000-0000-4000-8000-000000000001';
\i supabase/proposed/03_block_bulk_delete_rollback.sql
select 'BLOCK BULK DELETE TESTS: ALL PASS';
