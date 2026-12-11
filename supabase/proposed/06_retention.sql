-- PROPOSED: NOT APPLIED. 30-day period approved by the owner (December 10,
-- 2026). Needs an independent review. Retention for data kept after it leaves a person's view.
--
-- 1. Removed Conversation Box people (public.conversation_people_removed,
--    added by migration 04) are kept for 30 days so a mistaken removal can
--    be restored, then purged daily. Before 06 they are kept until the
--    account is deleted (the table cascades with auth.users).
-- 2. Maintenance backups in circles_private (backup_* and release_* tables)
--    hold copies of personal rows. When someone deletes their account, their
--    rows are removed from those copies in the same transaction, so a
--    deletion is never undone by a backup. The tables themselves are NOT
--    dropped here: drop them by hand after sign-off (see
--    docs/operations/backup-and-retention.md).
--
-- pg_cron is already used by this project (supabase/daily-sos-email). If it
-- is not installed, the purge function is still created and a notice says
-- so; it can be run by hand.
--
-- Local test: scripts/retention-test.sql. Rollback: 06_retention_rollback.sql.
begin;

do $$ begin
  if to_regclass('public.conversation_people_removed') is null then
    raise exception '06 preflight: conversation_people_removed missing (migration 04 not applied?)';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'conversation_people_removed' and column_name = 'removed_at') then
    raise exception '06 preflight: conversation_people_removed.removed_at missing';
  end if;
end $$;

create index if not exists conversation_people_removed_removed_at_idx on public.conversation_people_removed(removed_at);

create or replace function circles_private.purge_expired_removed_people()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.conversation_people_removed where removed_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function circles_private.purge_expired_removed_people() from public, anon, authenticated;

-- Remove a deleted person's rows from maintenance copies.
create or replace function circles_private.forget_in_backups()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  for t in
    select c.table_name, c.column_name from information_schema.columns c
     where c.table_schema = 'circles_private'
       and (c.table_name like 'backup\_%' or c.table_name like 'release\_%')
       and c.column_name in ('user_id', 'owner_id', 'author_id', 'created_by', 'invited_by')
       and c.data_type = 'uuid'
  loop
    execute format('delete from circles_private.%I where %I = $1', t.table_name, t.column_name) using old.id;
  end loop;
  return old;
end $$;
revoke all on function circles_private.forget_in_backups() from public, anon, authenticated;
drop trigger if exists forget_in_backups on auth.users;
create trigger forget_in_backups after delete on auth.users
  for each row execute function circles_private.forget_in_backups();

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-removed-conversation-people';
    perform cron.schedule('purge-removed-conversation-people', '17 3 * * *',
                          'select circles_private.purge_expired_removed_people()');
  else
    raise notice '06: pg_cron not installed; run select circles_private.purge_expired_removed_people() daily by hand';
  end if;
end $$;

commit;
