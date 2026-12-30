-- Rollback for 06_retention.sql. PROPOSED: NOT APPLIED. Purged rows are not
-- restored (they were past their retention period or belonged to deleted
-- accounts). Removes the schedule, trigger and functions only.
begin;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-removed-conversation-people';
  end if;
end $$;
drop trigger if exists forget_in_backups on auth.users;
drop function if exists circles_private.forget_in_backups();
drop function if exists circles_private.purge_expired_removed_people();
drop index if exists public.conversation_people_removed_removed_at_idx;
commit;
