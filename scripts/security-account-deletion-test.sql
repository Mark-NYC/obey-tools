-- Local test for supabase/proposed/05_security_and_account_deletion.sql. NEVER production.
-- On an empty scratch database, from the repo root:
--   psql -d scratch -f scripts/circles-test-bootstrap.sql
--   psql -d scratch -f supabase/migrations/20261122120000_follow_multiplying_circles.sql
--   psql -d scratch -f scripts/security-account-deletion-test.sql
-- The tables below stand in for production tables the repo has no DDL for.
-- They reproduce the production audit findings: role guard on UPDATE only,
-- permissive invite SELECT/UPDATE, anonymous email lookup, and NO ACTION
-- foreign keys from network and MAWL records to auth.users.
\set ON_ERROR_STOP 1
create or replace function auth.role() returns text language sql stable as
$$ select case when auth.uid() is null then 'anon' else 'authenticated' end $$;
grant execute on function auth.role() to anon, authenticated;

create table public.profiles(id uuid primary key references auth.users(id) on delete cascade, role text default 'user');
alter table public.profiles enable row level security;
create policy profiles_own on public.profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());
grant select, insert, update on public.profiles to authenticated;
create function public.prod_guard_role_update() returns trigger language plpgsql as $$
begin if current_user in ('anon','authenticated') and new.role is distinct from old.role then raise exception 'role' using errcode = '42501'; end if; return new; end $$;
create trigger prod_profiles_role_update before update on public.profiles for each row execute function public.prod_guard_role_update();

create table public.leader_invites(token text primary key, invited_by uuid not null references auth.users(id) on delete cascade,
  email text, status text not null default 'pending', expires_at timestamptz, created_at timestamptz default now(), used_at timestamptz, redeemed_by_email text);
alter table public.leader_invites enable row level security;
create policy inv_select on public.leader_invites for select to authenticated using (true);
create policy inv_update on public.leader_invites for update to authenticated using (true) with check (true);
create policy inv_insert on public.leader_invites for insert to authenticated
  with check (invited_by = auth.uid() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'leader'));
grant select, insert, update on public.leader_invites to authenticated;
create function public.redeem_leader_invite(invite_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare inv public.leader_invites;
begin
  select * into inv from public.leader_invites where token = invite_token;
  if inv is null then return jsonb_build_object('success', false, 'error', 'invite_not_found'); end if;
  if inv.status <> 'pending' then return jsonb_build_object('success', false, 'error', 'invite_unavailable'); end if;
  update public.leader_invites set status = 'used', used_at = now() where token = invite_token;
  insert into public.profiles(id, role) values (auth.uid(), 'leader') on conflict (id) do update set role = 'leader';
  return jsonb_build_object('success', true);
end $$;
grant execute on function public.redeem_leader_invite(text) to authenticated;
create function public.get_leader_id_by_email(lookup_email text) returns uuid language sql security definer set search_path = '' as
$$ select u.id from auth.users u join public.profiles p on p.id = u.id where lower(u.email) = lower(lookup_email) and p.role = 'leader' $$;
grant execute on function public.get_leader_id_by_email(text) to anon, authenticated;

create table public.networks(id uuid primary key default gen_random_uuid(), name text, created_by uuid not null references auth.users(id));
create table public.network_members(network_id uuid references public.networks(id) on delete cascade, user_id uuid references auth.users(id) on delete cascade,
  role text, created_at timestamptz default now(), primary key (network_id, user_id));
create table public.mawl_checklists(id uuid primary key default gen_random_uuid(), created_by uuid not null references auth.users(id),
  network_id uuid references public.networks(id) on delete cascade, coached_name text);
create table public.mawl_progress(checklist_id uuid references public.mawl_checklists(id) on delete cascade, item_key text,
  updated_by uuid not null references auth.users(id), primary key (checklist_id, item_key));
create table public.checklist_collaborators(checklist_id uuid references public.mawl_checklists(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade, collaborator_email text, created_at timestamptz default now());
create table public.network_checklist_sections(id uuid primary key default gen_random_uuid(), network_id uuid references public.networks(id) on delete cascade,
  title text, created_by uuid not null references auth.users(id));
create table public.network_checklist_items(id uuid primary key default gen_random_uuid(), network_id uuid references public.networks(id) on delete cascade,
  section_id uuid, title text, created_by uuid not null references auth.users(id));
create function public.delete_my_account() returns void language plpgsql security definer set search_path = '' as $$
begin delete from public.profiles where id = auth.uid(); delete from auth.users where id = auth.uid(); end $$;
grant execute on function public.delete_my_account() to authenticated;
\i supabase/account-deletion/02_self_service_owner_deletion.sql

-- People
insert into auth.users(id, email) values
 ('b0000000-0000-4000-8000-000000000001', 'lead1@example.test'),   -- network + circle owner
 ('b0000000-0000-4000-8000-000000000002', 'lead2@example.test'),   -- leader, network member, collaborator
 ('b0000000-0000-4000-8000-000000000003', 'user3@example.test'),   -- ordinary user
 ('b0000000-0000-4000-8000-000000000004', 'lead4@example.test'),   -- solo leader (nothing shared)
 ('b0000000-0000-4000-8000-000000000005', 'member5@example.test'), -- network member, not a leader
 ('b0000000-0000-4000-8000-000000000006', 'lead6@example.test');   -- progress contributor in lead1's checklist
insert into auth.users(id, email) values ('b0000000-0000-4000-8000-000000000007', 'lead7@example.test');   -- leader with a checklist in lead1's no-leader network
insert into public.profiles values ('b0000000-0000-4000-8000-000000000007', 'leader');
insert into public.profiles values ('b0000000-0000-4000-8000-000000000001', 'leader'), ('b0000000-0000-4000-8000-000000000002', 'leader'),
 ('b0000000-0000-4000-8000-000000000004', 'leader'), ('b0000000-0000-4000-8000-000000000005', 'user'), ('b0000000-0000-4000-8000-000000000006', 'leader');
insert into public.leader_invites(token, invited_by, status) values ('tok-lead1', 'b0000000-0000-4000-8000-000000000001', 'pending'),
 ('tok-lead1-b', 'b0000000-0000-4000-8000-000000000001', 'pending');

-- Before 05: the permissive production behaviour this fixes.
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000003';
do $$ begin if (select count(*) from public.leader_invites) = 0 then raise exception 'SETUP: expected permissive invite read'; end if; end $$;
reset role;

\i supabase/proposed/05_security_and_account_deletion.sql
\echo 05 applied
-- Idempotent: applying again changes nothing and does not fail.
\i supabase/proposed/05_security_and_account_deletion.sql

-- ── A. profiles: insert cannot choose a role; sign-up still works ─────────
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000003';
do $$ begin
  begin insert into public.profiles(id, role) values (auth.uid(), 'leader'); raise exception 'FAIL A: insert as leader';
  exception when insufficient_privilege then null; end;
end $$;
insert into public.profiles(id, role) values ('b0000000-0000-4000-8000-000000000003', 'user');   -- auth.js sign-up
do $$ begin
  begin update public.profiles set role = 'leader' where id = auth.uid(); raise exception 'FAIL A: update to leader';
  exception when insufficient_privilege then null; end;
end $$;

-- ── B. invites: others cannot read or change; inviter can list and revoke ─
do $$ begin
  if exists (select 1 from public.leader_invites) then raise exception 'FAIL B: non-inviter reads tokens'; end if;
end $$;
update public.leader_invites set status = 'revoked' where token = 'tok-lead1';
set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000001';
do $$ begin
  if (select status from public.leader_invites where token = 'tok-lead1') is distinct from 'pending' then raise exception 'FAIL B: non-inviter changed an invite'; end if;
  if (select count(*) from public.leader_invites) is distinct from 2 then raise exception 'FAIL B: inviter cannot list own invites'; end if;
  begin update public.leader_invites set expires_at = now() + interval '1 year' where token = 'tok-lead1'; raise exception 'FAIL B: inviter changed expiry';
  exception when insufficient_privilege then null; end;
  begin update public.leader_invites set invited_by = 'b0000000-0000-4000-8000-000000000002' where token = 'tok-lead1'; raise exception 'FAIL B: inviter reassigned invite';
  exception when insufficient_privilege then null; end;
end $$;
update public.leader_invites set status = 'revoked' where token = 'tok-lead1' and status = 'pending';   -- leader-tools.html revoke
do $$ begin
  if (select status from public.leader_invites where token = 'tok-lead1') is distinct from 'revoked' then raise exception 'FAIL B: revoke'; end if;
  begin update public.leader_invites set status = 'pending' where token = 'tok-lead1';
    if (select status from public.leader_invites where token = 'tok-lead1') is distinct from 'revoked' then raise exception 'FAIL B: un-revoked'; end if;
  exception when insufficient_privilege then null; end;
end $$;
insert into public.leader_invites(token, invited_by, status) values ('tok-new', auth.uid(), 'pending');   -- leaders still create invites
-- Redemption still works for the invited person (SECURITY DEFINER).
set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000006';
do $$ begin
  if not (public.redeem_leader_invite('tok-lead1-b') ->> 'success')::boolean then raise exception 'FAIL B: redemption broken'; end if;
end $$;

-- ── C. email lookup: signed-in only ───────────────────────────────────────
do $$ begin
  if public.get_leader_id_by_email('lead2@example.test') is distinct from 'b0000000-0000-4000-8000-000000000002' then raise exception 'FAIL C: collaborator lookup broken'; end if;
end $$;
reset role; set role anon; set request.jwt.claim.sub = '';
do $$ begin
  begin perform public.get_leader_id_by_email('lead2@example.test'); raise exception 'FAIL C: anon lookup';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ── D/E. Shared resources ─────────────────────────────────────────────────
-- lead1 owns: a Circle with lead2 (member) and member5; a solo Circle; a
-- network with lead2 (leader) and member5; a network with only member5 (no
-- eligible leader); a checklist in the shared network; a personal checklist
-- with lead2 as collaborator; a personal checklist with no one.
-- lead6 recorded progress in lead1's personal checklist; lead2 wrote a section.
insert into public.follow_circles(id, name, owner_id) values
 ('c1000000-0000-4000-8000-000000000001', 'Shared Circle', 'b0000000-0000-4000-8000-000000000001'),
 ('c1000000-0000-4000-8000-000000000002', 'Solo Circle', 'b0000000-0000-4000-8000-000000000001');
insert into public.follow_circle_members(circle_id, user_id, display_name, role, joined_at) values
 ('c1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Lead One', 'steward', now() - interval '30 days'),
 ('c1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000005', 'Member Five', 'member', now() - interval '20 days'),
 ('c1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'Lead Two', 'member', now() - interval '10 days'),
 ('c1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Lead One', 'steward', now());
insert into public.networks(id, name, created_by) values
 ('a1000000-0000-4000-8000-000000000001', 'Shared network', 'b0000000-0000-4000-8000-000000000001'),
 ('a1000000-0000-4000-8000-000000000002', 'No-leader network', 'b0000000-0000-4000-8000-000000000001');
insert into public.network_members(network_id, user_id, role, created_at) values
 ('a1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'owner', now() - interval '9 days'),
 ('a1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000005', 'member', now() - interval '8 days'),
 ('a1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'member', now() - interval '7 days'),
 ('a1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'owner', now()),
 ('a1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000005', 'member', now());
insert into public.mawl_checklists(id, created_by, network_id, coached_name) values
 ('d1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'In shared network'),
 ('d1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', null, 'Personal, with collaborator'),
 ('d1000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', null, 'Personal, alone'),
 ('d1000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', null, 'lead2 own');
insert into public.checklist_collaborators(checklist_id, user_id) values ('d1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002');
insert into public.mawl_checklists(id, created_by, network_id, coached_name) values
 ('d1000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000002', 'lead7 in no-leader network');
insert into public.mawl_progress values
 ('d1000000-0000-4000-8000-000000000002', 'step-1', 'b0000000-0000-4000-8000-000000000006'),
 ('d1000000-0000-4000-8000-000000000004', 'step-1', 'b0000000-0000-4000-8000-000000000001');   -- lead1's progress in lead2's checklist
insert into public.network_checklist_sections(network_id, title, created_by) values
 ('a1000000-0000-4000-8000-000000000001', 'Section by lead2', 'b0000000-0000-4000-8000-000000000002'),
 ('a1000000-0000-4000-8000-000000000001', 'Section by lead1', 'b0000000-0000-4000-8000-000000000001');

-- Preview for lead1: only the no-leader network and the lone checklist would be destroyed.
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000001';
do $$ declare i jsonb := public.account_deletion_impact(); begin
  if (i->>'owned_networks')::int is distinct from 1 or (i->>'owned_checklists')::int is distinct from 1 or (i->>'other_progress')::int is distinct from 0
     or (i->>'circles_handed_on')::int is distinct from 1 or (i->>'networks_handed_on')::int is distinct from 1 then
    raise exception 'FAIL E: impact preview %', i;
  end if;
end $$;
-- Explicit owner path (what the app calls when the preview shows owned content).
select public.delete_my_account_with_owned_content('DELETE SHARED DATA');
reset role;
do $$ begin
  if exists (select 1 from auth.users where id = 'b0000000-0000-4000-8000-000000000001') then raise exception 'FAIL: account not deleted'; end if;
  -- Circles
  if (select owner_id from public.follow_circles where id = 'c1000000-0000-4000-8000-000000000001') is distinct from 'b0000000-0000-4000-8000-000000000005' then
    raise exception 'FAIL D: Circle should pass to the longest-standing member';
  end if;
  if (select role from public.follow_circle_members where circle_id = 'c1000000-0000-4000-8000-000000000001' and user_id = 'b0000000-0000-4000-8000-000000000005') is distinct from 'steward' then
    raise exception 'FAIL D: heir is not steward';
  end if;
  if (select count(*) from public.follow_circle_members where circle_id = 'c1000000-0000-4000-8000-000000000001') is distinct from 2 then raise exception 'FAIL D: members lost'; end if;
  if exists (select 1 from public.follow_circles where id = 'c1000000-0000-4000-8000-000000000002') then raise exception 'FAIL D: solo Circle kept'; end if;
  -- Networks: the shared one goes to the leader member, not the earlier non-leader.
  if (select created_by from public.networks where id = 'a1000000-0000-4000-8000-000000000001') is distinct from 'b0000000-0000-4000-8000-000000000002' then
    raise exception 'FAIL E: network should pass to the leader member';
  end if;
  if (select role from public.network_members where network_id = 'a1000000-0000-4000-8000-000000000001' and user_id = 'b0000000-0000-4000-8000-000000000002') is distinct from 'owner' then
    raise exception 'FAIL E: network heir did not take the owner role';
  end if;
  if (select count(*) from public.network_members where network_id = 'a1000000-0000-4000-8000-000000000001') is distinct from 2 then raise exception 'FAIL E: network members lost'; end if;
  if exists (select 1 from public.networks where id = 'a1000000-0000-4000-8000-000000000002') then raise exception 'FAIL E: no-leader network should be removed (confirmed)'; end if;
  -- No eligible leader: never handed to the non-leader member; deleted only
  -- because the owner confirmed; another leader's checklist in it is kept.
  if exists (select 1 from public.networks where created_by = 'b0000000-0000-4000-8000-000000000005') then raise exception 'FAIL E: network handed to a non-leader'; end if;
  -- lead7 is a leader but not a member of that network, so not eligible either.
  if exists (select 1 from public.networks where created_by = 'b0000000-0000-4000-8000-000000000007') then raise exception 'FAIL E: network handed to a leader who is not a member'; end if;
  if not exists (select 1 from public.mawl_checklists where id = 'd1000000-0000-4000-8000-000000000007'
                  and network_id is null and created_by = 'b0000000-0000-4000-8000-000000000007') then
    raise exception 'FAIL E: another leader''s checklist in the deleted network was not kept as theirs';
  end if;
  if exists (select 1 from public.network_members where network_id = 'a1000000-0000-4000-8000-000000000002') then raise exception 'FAIL E: memberships of the deleted network remain'; end if;
  -- Checklists
  if (select created_by from public.mawl_checklists where id = 'd1000000-0000-4000-8000-000000000001') is distinct from 'b0000000-0000-4000-8000-000000000002' then
    raise exception 'FAIL E: network checklist should follow the network heir';
  end if;
  if (select created_by from public.mawl_checklists where id = 'd1000000-0000-4000-8000-000000000002') is distinct from 'b0000000-0000-4000-8000-000000000002' then
    raise exception 'FAIL E: checklist should pass to its collaborator';
  end if;
  if exists (select 1 from public.mawl_checklists where id = 'd1000000-0000-4000-8000-000000000003') then raise exception 'FAIL E: lone checklist should be removed (confirmed)'; end if;
  -- Collaboration data kept
  if not exists (select 1 from public.mawl_progress where checklist_id = 'd1000000-0000-4000-8000-000000000002' and updated_by = 'b0000000-0000-4000-8000-000000000006') then
    raise exception 'FAIL E: another leader''s progress lost';
  end if;
  if not exists (select 1 from public.mawl_progress where checklist_id = 'd1000000-0000-4000-8000-000000000004' and updated_by is null) then
    raise exception 'FAIL E: progress in another leader''s checklist should be kept, unattributed';
  end if;
  if (select count(*) from public.network_checklist_sections) is distinct from 2
     or exists (select 1 from public.network_checklist_sections where title = 'Section by lead1' and created_by is not null) then
    raise exception 'FAIL E: sections lost or still attributed';
  end if;
end $$;

-- Ordinary path: a collaborator with progress and content elsewhere can delete
-- (before 05 the NO ACTION keys blocked this).
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000006';
do $$ declare i jsonb := public.account_deletion_impact(); begin
  if (i->>'owned_networks')::int + (i->>'owned_checklists')::int + (i->>'other_progress')::int is distinct from 0 then raise exception 'FAIL E: contributor preview %', i; end if;
end $$;
select public.delete_my_account();
reset role;
do $$ begin
  if not exists (select 1 from public.mawl_progress where checklist_id = 'd1000000-0000-4000-8000-000000000002' and item_key = 'step-1' and updated_by is null) then
    raise exception 'FAIL E: contributor deletion removed shared progress';
  end if;
end $$;
-- A solo leader with nothing shared: unchanged simple path.
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000004';
select public.delete_my_account();
reset role;
-- Dashboard / admin deletion (no RPC) also hands Circles on.
insert into public.follow_circles(id, name, owner_id) values ('c1000000-0000-4000-8000-000000000003', 'Admin-path Circle', 'b0000000-0000-4000-8000-000000000003');
insert into public.follow_circle_members(circle_id, user_id, display_name, role) values
 ('c1000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000003', 'User Three', 'steward'),
 ('c1000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000005', 'Member Five', 'member');
delete from auth.users where id = 'b0000000-0000-4000-8000-000000000003';
do $$ begin
  if (select owner_id from public.follow_circles where id = 'c1000000-0000-4000-8000-000000000003') is distinct from 'b0000000-0000-4000-8000-000000000005' then
    raise exception 'FAIL D: admin-path deletion did not hand the Circle on';
  end if;
end $$;
-- A network with no eligible leader still needs the explicit, confirmed path:
-- ordinary deletion is refused and nothing changes.
insert into public.networks(id, name, created_by) values ('a1000000-0000-4000-8000-000000000003', 'lead2 alone', 'b0000000-0000-4000-8000-000000000002');
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000002';
do $$ begin
  if (public.account_deletion_impact() ->> 'owned_networks')::int < 1 then raise exception 'FAIL E: preview hides an unhandable network'; end if;
  begin perform public.delete_my_account(); raise exception 'FAIL E: ordinary deletion destroyed a network';
  exception when foreign_key_violation then null; end;
end $$;
reset role;
do $$ begin
  if not exists (select 1 from auth.users where id = 'b0000000-0000-4000-8000-000000000002') then raise exception 'FAIL E: refused deletion still deleted'; end if;
  if not exists (select 1 from public.profiles where id = 'b0000000-0000-4000-8000-000000000002' and role = 'leader') then raise exception 'FAIL E: refused deletion removed the profile'; end if;
  if not exists (select 1 from public.networks where id = 'a1000000-0000-4000-8000-000000000003' and created_by = 'b0000000-0000-4000-8000-000000000002') then
    raise exception 'FAIL E: refused deletion changed the network';
  end if;
end $$;
-- No eligible leader, with a non-leader member: lead8's network has only
-- member5. Not handed to member5; the preview counts it; ordinary and
-- dashboard / admin deletion are both refused and nothing changes.
insert into auth.users(id, email) values ('b0000000-0000-4000-8000-000000000008', 'lead8@example.test');
insert into public.profiles values ('b0000000-0000-4000-8000-000000000008', 'leader');
insert into public.networks(id, name, created_by) values ('a1000000-0000-4000-8000-000000000004', 'lead8 with a non-leader', 'b0000000-0000-4000-8000-000000000008');
insert into public.network_members(network_id, user_id, role) values
 ('a1000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000008', 'owner'),
 ('a1000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000005', 'member');
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000008';
do $$ declare i jsonb := public.account_deletion_impact(); begin
  if (i->>'owned_networks')::int is distinct from 1 or (i->>'networks_handed_on')::int is distinct from 0 then raise exception 'FAIL E: no-leader preview %', i; end if;
  begin perform public.delete_my_account(); raise exception 'FAIL E: ordinary deletion destroyed or handed on a no-leader network';
  exception when foreign_key_violation then null; end;
end $$;
reset role;
do $$ begin
  begin delete from auth.users where id = 'b0000000-0000-4000-8000-000000000008'; raise exception 'FAIL E: admin deletion destroyed or handed on a no-leader network';
  exception when foreign_key_violation then null; end;
  if not exists (select 1 from auth.users where id = 'b0000000-0000-4000-8000-000000000008') then raise exception 'FAIL E: refused deletion still deleted'; end if;
  if not exists (select 1 from public.networks where id = 'a1000000-0000-4000-8000-000000000004' and created_by = 'b0000000-0000-4000-8000-000000000008') then
    raise exception 'FAIL E: refused deletion changed the network';
  end if;
  if (select count(*) from public.network_members where network_id = 'a1000000-0000-4000-8000-000000000004') is distinct from 2
     or (select role from public.network_members where network_id = 'a1000000-0000-4000-8000-000000000004' and user_id = 'b0000000-0000-4000-8000-000000000005') is distinct from 'member' then
    raise exception 'FAIL E: refused deletion changed memberships';
  end if;
end $$;
-- Once a leader (lead7) joins, the same network is eligible: the preview no
-- longer counts it and deletion hands it on.
insert into public.network_members(network_id, user_id, role) values ('a1000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000007', 'member');
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000008';
do $$ declare i jsonb := public.account_deletion_impact(); begin
  if (i->>'owned_networks')::int is distinct from 0 or (i->>'networks_handed_on')::int is distinct from 1 then raise exception 'FAIL E: preview after a leader joined %', i; end if;
end $$;
select public.delete_my_account();
reset role;
do $$ begin
  if not exists (select 1 from public.networks where id = 'a1000000-0000-4000-8000-000000000004' and created_by = 'b0000000-0000-4000-8000-000000000007') then
    raise exception 'FAIL E: network not handed to the leader who joined';
  end if;
  if (select role from public.network_members where network_id = 'a1000000-0000-4000-8000-000000000004' and user_id = 'b0000000-0000-4000-8000-000000000007') is distinct from 'owner' then
    raise exception 'FAIL E: new network owner did not take the owner role';
  end if;
end $$;

-- Wrong confirmation is still refused.
set role authenticated; set request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000005';
do $$ begin
  begin perform public.delete_my_account_with_owned_content('yes'); raise exception 'FAIL: confirmation not enforced';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- ── Rollback ──────────────────────────────────────────────────────────────
\i supabase/proposed/05_security_and_account_deletion_rollback.sql
do $$ begin
  if exists (select 1 from pg_trigger where tgname in ('profiles_role_insert_guard', 'hand_over_on_account_delete')) then raise exception 'FAIL rollback: triggers'; end if;
  if exists (select 1 from pg_policies where policyname in ('leader_invites_select_own', 'leader_invites_update_revoke_own')) then raise exception 'FAIL rollback: policies'; end if;
  if not has_table_privilege('authenticated', 'public.leader_invites', 'update') then raise exception 'FAIL rollback: invite update grant'; end if;
  if not has_function_privilege('anon', 'public.get_leader_id_by_email(text)', 'execute') then raise exception 'FAIL rollback: anon lookup grant'; end if;
  if position('delete from public.mawl_progress where updated_by = uid' in
       (select prosrc from pg_proc where oid = 'public.delete_my_account_with_owned_content(text)'::regprocedure)) = 0 then
    raise exception 'FAIL rollback: owner-deletion body not restored';
  end if;
  if (select confdeltype from pg_constraint where conrelid = 'public.network_checklist_items'::regclass and contype = 'f' and confrelid = 'auth.users'::regclass) is distinct from 'a' then
    raise exception 'FAIL rollback: FK rule not restored';
  end if;
  if not (select attnotnull from pg_attribute where attrelid = 'public.network_checklist_items'::regclass and attname = 'created_by') then
    raise exception 'FAIL rollback: NOT NULL not restored where possible';
  end if;
  if (select attnotnull from pg_attribute where attrelid = 'public.mawl_progress'::regclass and attname = 'updated_by') then
    raise exception 'FAIL rollback: should stay nullable (rows lost attribution)';
  end if;
end $$;
select 'SECURITY AND ACCOUNT DELETION TESTS: ALL PASS';
