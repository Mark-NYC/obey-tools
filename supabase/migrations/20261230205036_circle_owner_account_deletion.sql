-- APPLIED to production on 2026-12-30 with the owner's approval.
-- Release blocker for the iOS app (App Store guideline 5.1.1(v)): anyone who
-- started a Circle cannot delete their account, because follow_circles.owner_id
-- is ON DELETE RESTRICT. Confirmed in production on 2026-12-30.
--
-- This is section D of 02_security_hardening.sql on its own, unchanged. It adds
-- one function and one trigger. It changes no table and no existing row; it runs
-- only while an account is being deleted. The wider 05 proposal (PR 328) can
-- still replace it later: drop this trigger when 05 is applied.
--
-- Test:     scripts/circle-owner-deletion-test.sql
-- Rollback: supabase/proposed/07_circle_owner_account_deletion_rollback.sql
begin;

-- Hand each owned Circle to another member (a steward first, then the
-- longest-standing member). A Circle with no other member is removed.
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
