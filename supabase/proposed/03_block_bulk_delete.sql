-- PROPOSED — NOT APPLIED. Protects Conversation Box records from older clients.
--
-- Older app builds (TestFlight 1.0.0 build 3 and earlier, and any website tab
-- opened before the new code was deployed) save by deleting ALL of a user's
-- rows and re-inserting their own copy. That can remove people added on
-- another device. The new client (Phase 1) never does this: each delete
-- removes one person's old version.
--
-- This guard refuses, for signed-in users, any single DELETE that touches
-- rows of more than one person. Effect:
--   * new website and app: unaffected (tested in CI against the same rule);
--   * old builds: their save fails at the delete step, BEFORE inserting.
--     Nothing in the account is removed, nothing on their device changes,
--     they keep retrying, and they still RECEIVE changes. Their own edits
--     upload once they update;
--   * account deletion, service role and SECURITY DEFINER functions: not
--     affected (they do not run as anon/authenticated).
--
-- ORDER: apply only AFTER the new website is live. Before that, every
-- website user still runs the old save, and their sync would pause.
-- Rollback: 03_block_bulk_delete_rollback.sql.
begin;

create or replace function circles_private.block_bulk_person_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated')
     and (select count(distinct (o.user_id, o.person_name)) from old_rows o) > 1 then
    raise exception 'Deleting several people at once is not allowed. Please update OBEY.TOOLS.'
      using errcode = '42501';
  end if;
  return null;
end $$;
revoke all on function circles_private.block_bulk_person_delete() from public, anon, authenticated;

drop trigger if exists block_bulk_person_delete on public.conversation_people;
create trigger block_bulk_person_delete after delete on public.conversation_people
  referencing old table as old_rows for each statement
  execute function circles_private.block_bulk_person_delete();
drop trigger if exists block_bulk_person_delete on public.submitted_events;
create trigger block_bulk_person_delete after delete on public.submitted_events
  referencing old table as old_rows for each statement
  execute function circles_private.block_bulk_person_delete();
drop trigger if exists block_bulk_person_delete on public.submitted_green_lights;
create trigger block_bulk_person_delete after delete on public.submitted_green_lights
  referencing old table as old_rows for each statement
  execute function circles_private.block_bulk_person_delete();

commit;
