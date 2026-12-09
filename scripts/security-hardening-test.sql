-- Local test for supabase/proposed/02_security_hardening.sql. NEVER production.
-- Run on a scratch database from the repo root:
--   psql -d scratch -f scripts/circles-test-bootstrap.sql
--   psql -d scratch -f supabase/migrations/20261122120000_follow_multiplying_circles.sql
--   psql -d scratch -f scripts/security-hardening-test.sql
\set ON_ERROR_STOP 1
-- Stand-ins for the tables whose production schema is not in the repo:
-- deliberately permissive, the way a gap would look.
create table public.profiles(id uuid primary key references auth.users(id) on delete cascade, role text default 'user');
alter table public.profiles enable row level security;
create policy profiles_own on public.profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());
grant select, insert, update on public.profiles to authenticated;
create table public.leader_invites(token text primary key, invited_by uuid references auth.users(id) on delete cascade, email text, status text, expires_at timestamptz);
alter table public.leader_invites enable row level security;
create policy invites_any on public.leader_invites for all to authenticated using (true) with check (true);
grant select, insert on public.leader_invites to authenticated;
create function public.get_leader_id_by_email(lookup_email text) returns uuid language sql security definer set search_path = '' as
$$ select id from auth.users where email = lookup_email $$;
grant execute on function public.get_leader_id_by_email(text) to anon, authenticated;
insert into auth.users(id, email) values
 ('a0000000-0000-4000-8000-000000000001', 'leader@example.test'),
 ('a0000000-0000-4000-8000-000000000002', 'user@example.test'),
 ('a0000000-0000-4000-8000-000000000003', 'owner@example.test'),
 ('a0000000-0000-4000-8000-000000000004', 'member@example.test'),
 ('a0000000-0000-4000-8000-000000000005', 'solo@example.test');
insert into public.profiles values ('a0000000-0000-4000-8000-000000000001', 'leader');

\i supabase/proposed/02_security_hardening.sql

-- A. role escalation blocked; ordinary profile writes still work.
set role authenticated; set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000002';
insert into public.profiles(id) values ('a0000000-0000-4000-8000-000000000002');
do $$ begin
  begin update public.profiles set role = 'leader' where id = auth.uid(); raise exception 'FAIL: role escalation by update';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
delete from public.profiles where id = 'a0000000-0000-4000-8000-000000000002';
set role authenticated;
do $$ begin
  begin insert into public.profiles(id, role) values (auth.uid(), 'leader'); raise exception 'FAIL: role escalation by insert';
  exception when insufficient_privilege then null; end;
end $$;
insert into public.profiles(id, role) values ('a0000000-0000-4000-8000-000000000002', 'user');

-- B. non-leader cannot create an invite; leader can, only as themselves; tokens private.
do $$ begin
  begin insert into public.leader_invites values ('t-user', auth.uid(), null, 'pending', now()); raise exception 'FAIL: non-leader invite';
  exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
insert into public.leader_invites values ('t-leader', auth.uid(), null, 'pending', now());
do $$ begin
  begin insert into public.leader_invites values ('t-spoof', 'a0000000-0000-4000-8000-000000000002', null, 'pending', now()); raise exception 'FAIL: invite as someone else';
  exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000002';
do $$ begin if exists (select 1 from public.leader_invites) then raise exception 'FAIL: user can read leader tokens'; end if; end $$;

-- C. anon cannot look up accounts by email.
reset role; set role anon;
do $$ begin
  begin perform public.get_leader_id_by_email('user@example.test'); raise exception 'FAIL: anon email lookup';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- D. deleting a Circle owner hands the Circle on; a solo Circle is removed.
insert into public.follow_circles(id, name, owner_id) values
 ('c0000000-0000-4000-8000-000000000001', 'Shared circle', 'a0000000-0000-4000-8000-000000000003'),
 ('c0000000-0000-4000-8000-000000000002', 'Solo circle', 'a0000000-0000-4000-8000-000000000005');
insert into public.follow_circle_members(circle_id, user_id, display_name, role) values
 ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'Owner', 'steward'),
 ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000004', 'Member', 'member'),
 ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000005', 'Solo', 'steward');
delete from auth.users where id = 'a0000000-0000-4000-8000-000000000003';
delete from auth.users where id = 'a0000000-0000-4000-8000-000000000005';
do $$ begin
  if (select owner_id from public.follow_circles where id = 'c0000000-0000-4000-8000-000000000001') <> 'a0000000-0000-4000-8000-000000000004'
     or (select role from public.follow_circle_members where user_id = 'a0000000-0000-4000-8000-000000000004') <> 'steward'
  then raise exception 'FAIL: circle not handed on'; end if;
  if exists (select 1 from public.follow_circles where id = 'c0000000-0000-4000-8000-000000000002') then raise exception 'FAIL: solo circle left behind'; end if;
end $$;

-- Rollback removes the additions.
\i supabase/proposed/02_security_hardening_rollback.sql
do $$ begin if exists (select 1 from pg_trigger where tgname in ('profiles_role_guard', 'release_owned_circles')) then raise exception 'FAIL: rollback'; end if; end $$;
select 'SECURITY HARDENING TESTS: ALL PASS';
