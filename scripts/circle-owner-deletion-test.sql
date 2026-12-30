-- Local test for supabase/migrations/20261230205036_circle_owner_account_deletion.sql. NEVER production.
-- Run after circles-test-bootstrap.sql and the follow_circle migrations.
\set ON_ERROR_STOP 1
insert into auth.users(id, email) values
 ('a0000000-0000-4000-8000-000000000003', 'owner@example.test'),
 ('a0000000-0000-4000-8000-000000000004', 'member@example.test'),
 ('a0000000-0000-4000-8000-000000000005', 'solo@example.test');
insert into public.follow_circles(id, name, owner_id) values
 ('c0000000-0000-4000-8000-000000000001', 'Shared circle', 'a0000000-0000-4000-8000-000000000003'),
 ('c0000000-0000-4000-8000-000000000002', 'Solo circle', 'a0000000-0000-4000-8000-000000000005');
insert into public.follow_circle_members(circle_id, user_id, display_name, role) values
 ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'Owner', 'steward'),
 ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000004', 'Member', 'member'),
 ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000005', 'Solo', 'steward');
-- Without the migration, deletion is refused.
do $$ begin
  begin delete from auth.users where id = 'a0000000-0000-4000-8000-000000000003'; raise exception 'FAIL: expected RESTRICT';
  exception when foreign_key_violation or restrict_violation then null; end;
end $$;
\i supabase/migrations/20261230205036_circle_owner_account_deletion.sql
delete from auth.users where id = 'a0000000-0000-4000-8000-000000000003';
delete from auth.users where id = 'a0000000-0000-4000-8000-000000000005';
do $$ begin
  if (select owner_id from public.follow_circles where id = 'c0000000-0000-4000-8000-000000000001') <> 'a0000000-0000-4000-8000-000000000004'
     or (select role from public.follow_circle_members where user_id = 'a0000000-0000-4000-8000-000000000004') <> 'steward'
  then raise exception 'FAIL: circle not handed on'; end if;
  if exists (select 1 from public.follow_circles where id = 'c0000000-0000-4000-8000-000000000002') then raise exception 'FAIL: solo circle left behind'; end if;
end $$;

\i supabase/proposed/07_circle_owner_account_deletion_rollback.sql
do $$ begin if exists (select 1 from pg_trigger where tgname = 'release_owned_circles') then raise exception 'FAIL: rollback'; end if; end $$;
select 'CIRCLE OWNER DELETION TESTS: ALL PASS';
