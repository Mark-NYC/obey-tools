-- PROPOSED: NOT APPLIED. Needs independent review before it touches production.
-- Replaces the withdrawn 02_security_hardening.sql, using the production audit
-- findings (December 2026):
--   A. profiles: role protection covered UPDATE only; INSERT could set a role.
--   B. leader_invites: SELECT and UPDATE policies too permissive.
--   C. get_leader_id_by_email: callable anonymously.
--   D. Account deletion blocked for Circle owners (follow_circles.owner_id RESTRICT).
--   E. Account deletion blocked or destructive for network and MAWL records:
--      owners could only delete by destroying shared networks and checklists,
--      and other leaders' checklist progress was deleted with them.
--
-- Principles: keep every legitimate workflow (sign-up, leader invites and
-- redemption, collaborator lookup, Circle and network collaboration); prefer
-- handing shared things to an eligible existing member over destroying them;
-- change no existing row except ownership hand-over at account deletion.
--
-- Safety: one transaction. The preflight checks every assumption about the
-- production-only schema (the repo has no DDL for profiles, leader_invites,
-- networks or MAWL tables) and aborts, changing nothing, on any mismatch.
-- Previous function bodies, grants and constraints are saved in
-- circles_private.sec05_saved so the rollback restores them exactly.
--
-- Run first: docs/audit/supabase-readonly-audit.sql (queries 5, 7, 14).
-- Local test: scripts/security-account-deletion-test.sql
-- Rollback:   05_security_and_account_deletion_rollback.sql

begin;

-- ── Preflight ──────────────────────────────────────────────────────────────
do $$
declare missing text[] := '{}'; c text; f text;
begin
  foreach c in array array[
    'profiles.id', 'profiles.role', 'leader_invites.token', 'leader_invites.invited_by', 'leader_invites.status',
    'networks.id', 'networks.created_by', 'network_members.network_id', 'network_members.user_id',
    'mawl_checklists.id', 'mawl_checklists.created_by', 'mawl_checklists.network_id',
    'checklist_collaborators.checklist_id', 'checklist_collaborators.user_id',
    'follow_circles.owner_id', 'follow_circle_members.role', 'follow_circle_members.joined_at'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public'
                    and table_name = split_part(c, '.', 1) and column_name = split_part(c, '.', 2)) then
      missing := missing || c;
    end if;
  end loop;
  if array_length(missing, 1) > 0 then raise exception '05 preflight: missing columns %', missing; end if;

  if (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'role') is distinct from 'text' then
    raise exception '05 preflight: profiles.role is not text';
  end if;
  if coalesce((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'role'), '''user''::text')
     not in ('''user''::text', 'NULL', 'NULL::text') then
    raise exception '05 preflight: unexpected profiles.role default; review §A';
  end if;
  if not (select relrowsecurity and not relforcerowsecurity from pg_class where oid = 'public.leader_invites'::regclass) then
    raise exception '05 preflight: leader_invites must have RLS enabled and not forced';
  end if;

  foreach f in array array['public.get_leader_id_by_email(text)', 'public.delete_my_account()',
    'public.account_deletion_impact()', 'public.delete_my_account_with_owned_content(text)'] loop
    if to_regprocedure(f) is null then raise exception '05 preflight: function % not found', f; end if;
  end loop;
  -- A network with no eligible leader is deleted only on the confirmed path;
  -- checklists other leaders created in it are detached and kept, which
  -- needs mawl_checklists.network_id to be nullable.
  if (select is_nullable from information_schema.columns where table_schema = 'public'
        and table_name = 'mawl_checklists' and column_name = 'network_id') is distinct from 'YES' then
    raise exception '05 preflight: mawl_checklists.network_id is NOT NULL; other leaders'' checklists could not be kept';
  end if;
  if not exists (select 1 from pg_proc where proname = 'redeem_leader_invite' and pronamespace = 'public'::regnamespace and prosecdef) then
    raise exception '05 preflight: redeem_leader_invite must exist and be SECURITY DEFINER (invite redemption bypasses the new invite policies)';
  end if;
  -- The deployed owner-deletion function must be the reviewed one
  -- (supabase/account-deletion/02_self_service_owner_deletion.sql).
  if position('delete from public.networks where created_by = uid' in
       (select prosrc from pg_proc where oid = 'public.delete_my_account_with_owned_content(text)'::regprocedure)) = 0 then
    raise exception '05 preflight: delete_my_account_with_owned_content differs from the reviewed version';
  end if;
end $$;

-- ── Saved state for the rollback ───────────────────────────────────────────
create schema if not exists circles_private;
create table if not exists circles_private.sec05_saved(
  kind text not null, name text not null, definition text, extra text, saved_at timestamptz not null default now(),
  primary key (kind, name));
revoke all on circles_private.sec05_saved from public, anon, authenticated;
insert into circles_private.sec05_saved(kind, name, definition)
select 'function', p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.oid in ('public.account_deletion_impact()'::regprocedure, 'public.delete_my_account_with_owned_content(text)'::regprocedure)
on conflict do nothing;
insert into circles_private.sec05_saved(kind, name, extra)
select 'invite_update_grant', grantee, privilege_type from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'leader_invites' and privilege_type = 'UPDATE'
   and grantee in ('anon', 'authenticated')
on conflict do nothing;
insert into circles_private.sec05_saved(kind, name, extra)
values ('email_lookup_anon', 'anon', has_function_privilege('anon', 'public.get_leader_id_by_email(text)', 'execute')::text)
on conflict do nothing;

-- ── A. profiles.role cannot be chosen on insert (SEC-1) ────────────────────
-- Updates are already protected in production. Sign-up inserts role 'user'
-- (auth.js). Roles are granted by server functions (redeem_leader_invite),
-- which run as their owner and are unaffected.
create or replace function circles_private.guard_profile_role_insert()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') and new.role is not null and new.role <> 'user' then
    raise exception 'Roles are assigned by the server' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists profiles_role_insert_guard on public.profiles;
create trigger profiles_role_insert_guard before insert on public.profiles
  for each row execute function circles_private.guard_profile_role_insert();

-- ── B. Leader invitations: own rows only; revoke is the only client update ─
-- leader-tools.html lists the leader's own invites and revokes a pending one.
-- Redemption goes through redeem_leader_invite (SECURITY DEFINER). Restrictive
-- policies narrow whatever permissive policies exist without replacing them.
drop policy if exists leader_invites_select_own on public.leader_invites;
create policy leader_invites_select_own on public.leader_invites
  as restrictive for select to anon, authenticated
  using (invited_by = (select auth.uid()));
drop policy if exists leader_invites_update_revoke_own on public.leader_invites;
create policy leader_invites_update_revoke_own on public.leader_invites
  as restrictive for update to anon, authenticated
  using (invited_by = (select auth.uid()) and status = 'pending')
  with check (invited_by = (select auth.uid()) and status = 'revoked');
revoke update on public.leader_invites from anon, authenticated;
grant update (status) on public.leader_invites to authenticated;

-- ── C. No anonymous email → account lookup (SEC-3) ─────────────────────────
-- Used only by signed-in leaders adding a checklist collaborator.
revoke execute on function public.get_leader_id_by_email(text) from public, anon;
grant execute on function public.get_leader_id_by_email(text) to authenticated;

-- ── D/E. Hand shared things to an eligible member at account deletion ──────
-- Circle: another steward first, then the longest-standing member
--   (the model of follow_circle_transfer). No one else: the Circle is removed.
-- Network: only another member of that network who is a leader (networks are
--   a leader tool), same member role first, then longest-standing. Never a
--   non-leader. No eligible leader: it is not handed on; the preview counts
--   it as owned content; ordinary deletion is refused with nothing changed;
--   only the confirmed "DELETE SHARED DATA" path deletes it, after detaching
--   checklists other leaders created in it (they keep them).
-- Checklist: a collaborator first, then the network's owner (or its heir).
--   No one: it stays "owned content".
create or replace function circles_private.circle_heir(p_circle uuid, p_user uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select m.user_id from public.follow_circle_members m
   where m.circle_id = p_circle and m.user_id <> p_user
   order by (m.role = 'steward') desc, m.joined_at, m.user_id limit 1
$$;
create or replace function circles_private.network_heir(p_network uuid, p_user uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select m.user_id from public.network_members m
    join public.profiles p on p.id = m.user_id and p.role = 'leader'
   where m.network_id = p_network and m.user_id <> p_user
   order by ((to_jsonb(m) ->> 'role') is not distinct from
             (select to_jsonb(o) ->> 'role' from public.network_members o where o.network_id = p_network and o.user_id = p_user limit 1)) desc,
            coalesce(to_jsonb(m) ->> 'joined_at', to_jsonb(m) ->> 'created_at') nulls last, m.user_id
   limit 1
$$;
create or replace function circles_private.checklist_heir(p_checklist uuid, p_user uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select c.user_id from public.checklist_collaborators c
      where c.checklist_id = p_checklist and c.user_id <> p_user
      order by coalesce(to_jsonb(c) ->> 'created_at', to_jsonb(c) ->> 'added_at') nulls last, c.user_id limit 1),
    (select case when n.created_by <> p_user then n.created_by else circles_private.network_heir(n.id, p_user) end
       from public.mawl_checklists k join public.networks n on n.id = k.network_id
      where k.id = p_checklist))
$$;

create or replace function circles_private.hand_over_owned(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; heir uuid; old_role text;
begin
  -- Circles
  for r in select id from public.follow_circles where owner_id = p_user loop
    heir := circles_private.circle_heir(r.id, p_user);
    if heir is null then
      delete from public.follow_circles where id = r.id;
    else
      update public.follow_circle_members set role = 'steward' where circle_id = r.id and user_id = heir;
      update public.follow_circles set owner_id = heir where id = r.id;
    end if;
  end loop;
  -- Networks (handed on only to an eligible leader; otherwise left as is)
  for r in select id from public.networks where created_by = p_user loop
    heir := circles_private.network_heir(r.id, p_user);
    if heir is not null then
      select to_jsonb(m) ->> 'role' into old_role from public.network_members m where m.network_id = r.id and m.user_id = p_user limit 1;
      if old_role is not null then
        update public.network_members set role = old_role where network_id = r.id and user_id = heir;
      end if;
      update public.networks set created_by = heir where id = r.id;
    end if;
  end loop;
  -- Checklists (after networks, so a checklist can follow its network's heir)
  for r in select id from public.mawl_checklists where created_by = p_user loop
    heir := circles_private.checklist_heir(r.id, p_user);
    if heir is not null then
      update public.mawl_checklists set created_by = heir where id = r.id;
    end if;
  end loop;
end $$;
revoke all on function circles_private.hand_over_owned(uuid), circles_private.circle_heir(uuid, uuid),
  circles_private.network_heir(uuid, uuid), circles_private.checklist_heir(uuid, uuid) from public, anon, authenticated;

-- Runs for every account deletion path (delete_my_account, dashboard, admin).
create or replace function circles_private.hand_over_on_account_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform circles_private.hand_over_owned(old.id);
  return old;
end $$;
revoke all on function circles_private.hand_over_on_account_delete() from public, anon, authenticated;
drop trigger if exists hand_over_on_account_delete on auth.users;
create trigger hand_over_on_account_delete before delete on auth.users
  for each row execute function circles_private.hand_over_on_account_delete();

-- ── E. Attribution columns keep the record, not the departed person ────────
-- "Last updated by" / "created by" on shared checklist content must not block
-- deletion, and must not cause other leaders' content to be deleted. Only
-- these columns, and only a single-column foreign key to auth.users or
-- public.profiles that is RESTRICT or NO ACTION today, are changed to
-- ON DELETE SET NULL (the column becomes nullable). Ownership columns are
-- not touched: they are handed over above.
do $$
declare a text; con record;
begin
  foreach a in array array['mawl_progress.updated_by', 'network_checklist_sections.created_by',
                           'network_checklist_items.created_by', 'checklist_item_progress.updated_by'] loop
    for con in
      select c.oid, c.conname, c.conrelid::regclass as tbl, att.attname, c.confrelid::regclass as ref,
             ratt.attname as refcol, att.attnotnull, pg_get_constraintdef(c.oid) as def
        from pg_constraint c
        join pg_attribute att on att.attrelid = c.conrelid and att.attnum = c.conkey[1]
        join pg_attribute ratt on ratt.attrelid = c.confrelid and ratt.attnum = c.confkey[1]
       where c.contype = 'f' and array_length(c.conkey, 1) = 1
         and c.conrelid = to_regclass('public.' || split_part(a, '.', 1))
         and att.attname = split_part(a, '.', 2)
         and c.confrelid in ('auth.users'::regclass, coalesce(to_regclass('public.profiles'), 'auth.users'::regclass))
         and c.confdeltype in ('r', 'a')
    loop
      insert into circles_private.sec05_saved(kind, name, definition, extra)
      values ('fk', 'public.' || split_part(a, '.', 1) || '.' || con.conname, con.def, con.attnotnull::text) on conflict do nothing;
      execute format('alter table %s drop constraint %I', con.tbl, con.conname);
      execute format('alter table %s alter column %I drop not null', con.tbl, con.attname);
      execute format('alter table %s add constraint %I foreign key (%I) references %s(%I) on delete set null',
                     con.tbl, con.conname, con.attname, con.ref, con.refcol);
    end loop;
  end loop;
end $$;

-- ── Deletion preview and owner path, updated to match ──────────────────────
-- Same return keys the app reads. Counts only what would still be destroyed.
-- other_progress is 0: progress in others' checklists is now kept.
create or replace function public.account_deletion_impact()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); nets uuid[]; owned_networks int; owned_checklists int;
begin
  if uid is null or auth.role() <> 'authenticated' then
    raise exception 'Sign in to inspect your account' using errcode = '28000';
  end if;
  select coalesce(array_agg(id), '{}') into nets from public.networks
   where created_by = uid and circles_private.network_heir(id, uid) is null;
  owned_networks := cardinality(nets);
  select count(*) into owned_checklists from public.mawl_checklists k
   where k.created_by = uid and (k.network_id is null or k.network_id <> all(nets))
     and circles_private.checklist_heir(k.id, uid) is null;
  return pg_catalog.jsonb_build_object(
    'owned_networks', owned_networks,
    'owned_checklists', owned_checklists,
    'other_progress', 0,
    'circles_handed_on', (select count(*) from public.follow_circles c where c.owner_id = uid and circles_private.circle_heir(c.id, uid) is not null),
    'networks_handed_on', (select count(*) from public.networks n where n.created_by = uid) - owned_networks);
end $$;
revoke all on function public.account_deletion_impact() from public, anon;
grant execute on function public.account_deletion_impact() to authenticated;

create or replace function public.delete_my_account_with_owned_content(p_confirmation text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or auth.role() <> 'authenticated' then
    raise exception 'Sign in to delete your account' using errcode = '28000';
  end if;
  if p_confirmation is distinct from 'DELETE SHARED DATA' then
    raise exception 'Explicit confirmation of shared-data deletion is required' using errcode = '22023';
  end if;
  -- Hand on everything an eligible member can take; only the rest is deleted.
  perform circles_private.hand_over_owned(uid);
  -- A network with no other leader cannot be handed on, so it is deleted
  -- (this confirmed path only). Checklists other leaders created in it are
  -- detached first and stay theirs; its members lose access to it.
  update public.mawl_checklists set network_id = null
   where created_by <> uid and network_id in (select id from public.networks where created_by = uid);
  delete from public.networks where created_by = uid;
  delete from public.mawl_checklists where created_by = uid;
  -- Progress in others' checklists is kept (updated_by becomes null).
  perform public.delete_my_account();
end $$;
revoke all on function public.delete_my_account_with_owned_content(text) from public, anon;
grant execute on function public.delete_my_account_with_owned_content(text) to authenticated;

commit;
