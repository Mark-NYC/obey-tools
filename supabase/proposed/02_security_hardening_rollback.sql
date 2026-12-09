-- Rollback for 02_security_hardening.sql: removes only what it added.
begin;
drop trigger if exists profiles_role_guard on public.profiles;
drop function if exists circles_private.guard_profile_role();
drop policy if exists leader_invites_insert_leaders_only on public.leader_invites;
drop policy if exists leader_invites_select_own on public.leader_invites;
-- Section C: re-grant only if the audit showed anon had EXECUTE before:
-- grant execute on function public.get_leader_id_by_email(text) to anon;
drop trigger if exists release_owned_circles on auth.users;
drop function if exists circles_private.release_owned_circles();
commit;
