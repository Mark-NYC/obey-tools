-- PROPOSED — NOT APPLIED. Review with docs/audit/supabase-security-audit.md.
-- Corrections for findings from the Phase 1 security review. The repo has no
-- schema for profiles, leader_invites or get_leader_id_by_email, so their
-- deployed policies are UNVERIFIED. Run docs/audit/supabase-readonly-audit.sql
-- first. Apply a section only if the audit shows its gap is real, and only
-- once its preconditions hold. Every section is idempotent.
--
-- Tested locally (Postgres 16, Supabase auth stubs):
--   scripts/security-hardening-test.sql
--
-- Rollback: 02_security_hardening_rollback.sql (drops only what this adds).

begin;

-- ── A. profiles.role cannot be set or changed by users (SEC-1) ─────────────
-- The client inserts profiles itself (auth.js, conversation-box.html). If the
-- deployed policies let a user insert or update their own row, nothing stops
-- role = 'leader'. Server-side functions (SECURITY DEFINER, e.g.
-- redeem_leader_invite) run as their owner and are unaffected.
-- Precondition: public.profiles has a text column "role".
create or replace function circles_private.guard_profile_role()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' and coalesce(new.role, 'user') <> 'user' then
      raise exception 'Roles are assigned by the server' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and new.role is distinct from old.role then
      raise exception 'Roles are assigned by the server' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists profiles_role_guard on public.profiles;
create trigger profiles_role_guard before insert or update on public.profiles
  for each row execute function circles_private.guard_profile_role();

-- ── B. Only leaders create leader invitations, only for themselves (SEC-2) ─
-- leader-tools.html checks the role in the browser only. A RESTRICTIVE policy
-- adds to whatever permissive policies exist, so no existing policy needs
-- to be known or dropped.
-- Precondition: RLS is ENABLED on public.leader_invites (audit query 1).
-- Enabling it here could lock the table if it has no permissive policies.
drop policy if exists leader_invites_insert_leaders_only on public.leader_invites;
create policy leader_invites_insert_leaders_only on public.leader_invites
  as restrictive for insert to anon, authenticated
  with check (
    invited_by = auth.uid()
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'leader')
  );
-- Invitation tokens are readable only by the leader who created them
-- (redeeming goes through the redeem_leader_invite function).
drop policy if exists leader_invites_select_own on public.leader_invites;
create policy leader_invites_select_own on public.leader_invites
  as restrictive for select to anon, authenticated
  using (invited_by = auth.uid());

-- ── C. No anonymous email-to-account lookup (SEC-3) ───────────────────────
-- get_leader_id_by_email maps an email address to an account ID. It must
-- not be callable signed out. Reviewed replacement body: see the audit doc.
-- Apply that only after confirming the deployed return type.
revoke execute on function public.get_leader_id_by_email(text) from public, anon;

-- ── D. Deleting a Circle owner's account must not fail (DEL-1) ─────────────
-- follow_circles.owner_id is ON DELETE RESTRICT, so deleting the auth user of
-- anyone who started a Circle fails. The app shows the error and nothing is
-- deleted, but deletion is blocked (App Store 5.1.1(v)). Before the user row
-- goes, hand each owned Circle to another member (a steward first, then the
-- longest-standing member). A Circle with no other member is closed and
-- removed; only the owner's own content goes with it.
create or replace function circles_private.release_owned_circles()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c record; heir uuid;
begin
  for c in select id from public.follow_circles where owner_id = old.id loop
    select m.user_id into heir from public.follow_circle_members m
     where m.circle_id = c.id and m.user_id <> old.id
     order by (m.role = 'steward') desc, m.joined_at asc limit 1;
    if heir is null then
      delete from public.follow_circles where id = c.id;
    else
      update public.follow_circle_members set role = 'steward' where circle_id = c.id and user_id = heir;
      update public.follow_circles set owner_id = heir where id = c.id;
    end if;
  end loop;
  return old;
end $$;
revoke all on function circles_private.release_owned_circles() from public, anon, authenticated;
drop trigger if exists release_owned_circles on auth.users;
create trigger release_owned_circles before delete on auth.users
  for each row execute function circles_private.release_owned_circles();

commit;
