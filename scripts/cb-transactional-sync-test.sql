-- Local test for supabase/proposed/04_conversation_box_transactional_sync.sql.
-- NEVER production. On an empty scratch database, from the repo root:
--   psql -d scratch -f scripts/circles-test-bootstrap.sql
--   psql -d scratch -f scripts/cb-transactional-sync-test.sql
\set ON_ERROR_STOP 1
create table public.submitted_events(user_id uuid not null references auth.users(id), person_name text not null, event_type text not null);
create table public.submitted_green_lights(user_id uuid not null references auth.users(id), person_name text not null);
alter table public.submitted_events enable row level security;
alter table public.submitted_green_lights enable row level security;
create policy ev_own on public.submitted_events for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy gl_own on public.submitted_green_lights for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.submitted_events, public.submitted_green_lights to authenticated;

-- Existing production-shaped data: a single-person account and a two-person account.
insert into auth.users(id, email) values
 ('c0000000-0000-4000-8000-000000000001', 'solo@example.test'),
 ('c0000000-0000-4000-8000-000000000002', 'pair@example.test'),
 ('c0000000-0000-4000-8000-000000000003', 'other@example.test');
insert into public.conversation_people(user_id, person_name, box_name, person_note) values
 ('c0000000-0000-4000-8000-000000000001', 'Solo', 'casual', 'only person'),
 ('c0000000-0000-4000-8000-000000000002', 'Ada', 'casual', 'v1'),
 ('c0000000-0000-4000-8000-000000000002', 'Ada', 'casual', 'v1'),   -- legacy exact duplicate: kept as its own record
 ('c0000000-0000-4000-8000-000000000002', 'Bo', 'meaningful', null);
insert into public.submitted_green_lights values ('c0000000-0000-4000-8000-000000000001', 'Solo');
create temp table before_rows as select user_id, person_name, box_name, color, next_step, person_note, follow_up_date from public.conversation_people;
grant select on before_rows to authenticated;

\i supabase/proposed/04_conversation_box_transactional_sync.sql

-- Migration: every existing row kept unchanged, each with its own id; backups made.
do $$ begin
  if (select count(*) from public.conversation_people) is distinct from 4
     or exists (select user_id, person_name, box_name, color, next_step, person_note, follow_up_date from public.conversation_people
                except all select * from before_rows)
     or (select count(distinct record_id) from public.conversation_people) is distinct from 4
     or (select count(*) from circles_private.backup_cb_sync_conversation_people) is distinct from 4
  then raise exception 'FAIL: migration changed existing rows'; end if;
end $$;

-- Helper: run cb_sync as a user and return the result.
create function pg_temp.sync_as(u uuid, people jsonb, marks jsonb default '{}') returns jsonb language plpgsql as $$
declare r jsonb; begin
  perform set_config('request.jwt.claim.sub', u::text, true);
  execute 'set local role authenticated';
  r := public.cb_sync(people, marks);
  execute 'reset role';
  return r;
end $$;
create function pg_temp.status(r jsonb, i int default 0) returns text language sql as $$ select r->'people'->i->>'status' $$;

-- 1. Older clients: delete-everything / insert / update refused, single-person account included.
set role authenticated; set request.jwt.claim.sub = 'c0000000-0000-4000-8000-000000000001';
do $$ begin
  begin delete from public.conversation_people where user_id = auth.uid(); raise exception 'FAIL: old-client delete (single person)';
  exception when insufficient_privilege then null; end;
  begin delete from public.submitted_green_lights where user_id = auth.uid(); raise exception 'FAIL: old-client mark delete';
  exception when insufficient_privilege then null; end;
  begin insert into public.conversation_people(user_id, person_name, box_name) values (auth.uid(), 'X', 'casual'); raise exception 'FAIL: direct insert';
  exception when insufficient_privilege then null; end;
  begin update public.conversation_people set person_note = 'x'; raise exception 'FAIL: direct update';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.conversation_people) is distinct from 1 then raise exception 'FAIL: old client could not read'; end if;
end $$;
reset role;
do $$ begin if (select count(*) from public.conversation_people where user_id = 'c0000000-0000-4000-8000-000000000001') <> 1
  or (select count(*) from public.submitted_green_lights) is distinct from 1 then raise exception 'FAIL: single-person data lost'; end if; end $$;

-- 2. Create, then retry after a lost reply: one record, idempotent.
do $$
declare u uuid := 'c0000000-0000-4000-8000-000000000002'; id uuid := 'd0000000-0000-4000-8000-000000000001'; r jsonb;
begin
  r := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', id, 'base_rev', null, 'box_name', 'casual', 'person_name', 'Cy')));
  if pg_temp.status(r) is distinct from 'ok' or (r->'people'->0->>'rev')::int is distinct from 1 then raise exception 'FAIL: create %', r; end if;
  r := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', id, 'base_rev', null, 'box_name', 'casual', 'person_name', 'Cy')));
  if pg_temp.status(r) is distinct from 'ok' or (select count(*) from public.conversation_people where record_id = id) is distinct from 1 then raise exception 'FAIL: retried create'; end if;
end $$;

-- 3. Concurrent devices: both edit Bo from rev 1. First wins, second gets a conflict, nothing overwritten.
do $$
declare u uuid := 'c0000000-0000-4000-8000-000000000002'; bo uuid; r1 jsonb; r2 jsonb;
begin
  select record_id into bo from public.conversation_people where person_name = 'Bo';
  r1 := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', bo, 'base_rev', 1, 'box_name', 'meaningful', 'person_name', 'Bo', 'person_note', 'phone')));
  r2 := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', bo, 'base_rev', 1, 'box_name', 'meaningful', 'person_name', 'Bo', 'person_note', 'laptop')));
  if pg_temp.status(r1) is distinct from 'ok' or pg_temp.status(r2) is distinct from 'conflict' or r2->'people'->0->'server'->>'person_note' is distinct from 'phone'
     or (select person_note from public.conversation_people where record_id = bo) is distinct from 'phone' then raise exception 'FAIL: concurrency % %', r1, r2; end if;
  -- the laptop resolves (keeps its version) using the server revision
  r2 := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', bo, 'base_rev', 2, 'box_name', 'meaningful', 'person_name', 'Bo', 'person_note', 'laptop')));
  if pg_temp.status(r2) is distinct from 'ok' or (r2->'people'->0->>'rev')::int is distinct from 3 then raise exception 'FAIL: resolve %', r2; end if;
  -- a stale delete (based on rev 1) never removes the newer edit
  r1 := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', bo, 'base_rev', 1, 'delete', true)));
  if pg_temp.status(r1) is distinct from 'conflict' or not exists (select 1 from public.conversation_people where record_id = bo) then raise exception 'FAIL: stale delete'; end if;
end $$;

-- 4. Long multilingual notes round-trip exactly; an oversize note is refused alone.
do $$
declare u uuid := 'c0000000-0000-4000-8000-000000000002'; ada uuid; r jsonb;
        note text := repeat('دعا اور شکر · الحمد لله · 祈祷 · प्रार्थना · 🙏🏽 · Müller ', 600);
begin
  select record_id into ada from public.conversation_people where person_name = 'Ada' order by record_id limit 1;
  r := pg_temp.sync_as(u, jsonb_build_array(
        jsonb_build_object('id', ada, 'base_rev', 1, 'box_name', 'casual', 'person_name', 'Ada', 'person_note', note),
        jsonb_build_object('id', 'd0000000-0000-4000-8000-000000000002', 'base_rev', null, 'box_name', 'casual', 'person_name', 'Big', 'person_note', repeat('x', 50001)),
        jsonb_build_object('id', 'not-a-uuid', 'base_rev', null, 'box_name', 'casual', 'person_name', 'Bad')));
  if pg_temp.status(r, 0) is distinct from 'ok' or pg_temp.status(r, 1) is distinct from 'invalid' or pg_temp.status(r, 2) is distinct from 'invalid'
     or (select person_note from public.conversation_people where record_id = ada) is distinct from note
     or exists (select 1 from public.conversation_people where person_name in ('Big', 'Bad')) then raise exception 'FAIL: long notes %', r; end if;
end $$;

-- 5. Interrupted transaction (connection lost before commit): nothing applied; the retry applies once.
begin;
select pg_temp.sync_as('c0000000-0000-4000-8000-000000000002',
  '[{"id":"d0000000-0000-4000-8000-000000000003","base_rev":null,"box_name":"casual","person_name":"Dee"}]',
  '{"events_add":[{"person_name":"Dee","event_type":"spiritual"}]}');
rollback;
do $$ begin
  if exists (select 1 from public.conversation_people where person_name = 'Dee') or exists (select 1 from public.submitted_events where person_name = 'Dee')
  then raise exception 'FAIL: rolled-back sync left data'; end if;
end $$;
do $$ declare r jsonb; begin
  r := pg_temp.sync_as('c0000000-0000-4000-8000-000000000002',
    '[{"id":"d0000000-0000-4000-8000-000000000003","base_rev":null,"box_name":"casual","person_name":"Dee"}]',
    '{"events_add":[{"person_name":"Dee","event_type":"spiritual"}]}');
  r := pg_temp.sync_as('c0000000-0000-4000-8000-000000000002',
    '[{"id":"d0000000-0000-4000-8000-000000000003","base_rev":null,"box_name":"casual","person_name":"Dee"}]',
    '{"events_add":[{"person_name":"Dee","event_type":"spiritual"}]}');
  if (select count(*) from public.conversation_people where person_name = 'Dee') is distinct from 1
     or (select count(*) from public.submitted_events where person_name = 'Dee') is distinct from 1 then raise exception 'FAIL: retry after interruption'; end if;
end $$;

-- 6. Removal keeps the record (owner-readable), and editing a removed record is reported.
do $$
declare u uuid := 'c0000000-0000-4000-8000-000000000002'; dee uuid := 'd0000000-0000-4000-8000-000000000003'; r jsonb;
begin
  r := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', dee, 'base_rev', 1, 'delete', true)),
                       '{"events_remove":[{"person_name":"Dee","event_type":"spiritual"}]}');
  if pg_temp.status(r) is distinct from 'ok' or exists (select 1 from public.conversation_people where record_id = dee)
     or (select person->>'person_name' from public.conversation_people_removed where record_id = dee) is distinct from 'Dee'
     or exists (select 1 from public.submitted_events where person_name = 'Dee') then raise exception 'FAIL: removal %', r; end if;
  r := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', dee, 'base_rev', 1, 'box_name', 'casual', 'person_name', 'Dee', 'person_note', 'edited offline')));
  if pg_temp.status(r) is distinct from 'removed' then raise exception 'FAIL: edit of removed %', r; end if;
  r := pg_temp.sync_as(u, jsonb_build_array(jsonb_build_object('id', dee, 'base_rev', 1, 'delete', true)));
  if pg_temp.status(r) is distinct from 'ok' then raise exception 'FAIL: repeated removal not idempotent'; end if;
end $$;

-- 7. Isolation: another account cannot change, remove or read these records; anon cannot call.
do $$
declare bo uuid; r jsonb;
begin
  select record_id into bo from public.conversation_people where person_name = 'Bo';
  r := pg_temp.sync_as('c0000000-0000-4000-8000-000000000003', jsonb_build_array(
        jsonb_build_object('id', bo, 'base_rev', 3, 'box_name', 'casual', 'person_name', 'Hacked'),
        jsonb_build_object('id', bo, 'base_rev', 3, 'delete', true)));
  if pg_temp.status(r, 0) is distinct from 'invalid' or pg_temp.status(r, 1) is distinct from 'invalid' or r::text like '%laptop%'
     or (select person_note from public.conversation_people where record_id = bo) is distinct from 'laptop' then raise exception 'FAIL: isolation %', r; end if;
end $$;
set role authenticated; set request.jwt.claim.sub = 'c0000000-0000-4000-8000-000000000003';
do $$ begin if exists (select 1 from public.conversation_people_removed) then raise exception 'FAIL: removed rows visible to others'; end if; end $$;
reset role; set role anon;
do $$ begin
  begin perform public.cb_sync('[]', '{}'); raise exception 'FAIL: anon can call cb_sync';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 8. Account deletion (runs as owner) still removes everything, removed copies included.
delete from public.conversation_people where user_id = 'c0000000-0000-4000-8000-000000000002';
delete from public.submitted_events where user_id = 'c0000000-0000-4000-8000-000000000002';
delete from auth.users where id = 'c0000000-0000-4000-8000-000000000002';
do $$ begin if exists (select 1 from public.conversation_people_removed) then raise exception 'FAIL: removed copies outlive the account'; end if; end $$;

-- 9. Rollback restores direct writes and removes the function; data stays.
\i supabase/proposed/04_conversation_box_transactional_sync_rollback.sql
do $$ begin
  if to_regprocedure('public.cb_sync(jsonb,jsonb)') is not null then raise exception 'FAIL: rollback left cb_sync'; end if;
  if not has_table_privilege('authenticated', 'public.conversation_people', 'delete') then raise exception 'FAIL: rollback grants'; end if;
  if (select count(*) from public.conversation_people) is distinct from 1 then raise exception 'FAIL: rollback touched data'; end if;
end $$;
select 'CB TRANSACTIONAL SYNC TESTS: ALL PASS';
