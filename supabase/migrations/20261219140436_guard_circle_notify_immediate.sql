-- Keep the existing five-minute Circle notification schedule and job ID.
-- Don't wake the Edge Function unless queued work is due or a claim has expired.
-- Status and retry_at match follow-circle-notifications/index.ts and use the
-- existing follow_circle_email_pending_idx. Weekly digests are not changed.
do $migration$
declare
  current_job cron.job%rowtype;
  previous_command constant text := $previous$
    select net.http_post(
      url := 'https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/follow-circle-notifications?mode=immediate',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type','application/json','x-circle-cron-secret',(select cron_secret from public.circle_notify_runtime where singleton)),
      timeout_milliseconds := 30000);
  $previous$;
  condition_sql constant text := $guard$
    where exists (
      select 1 from public.follow_circle_email_outbox
      where status = 'pending' and retry_at <= now()
    ) or exists (
      select 1 from public.follow_circle_email_outbox
      where status = 'sending' and retry_at < now()
    );
  $guard$;
  next_command text;
begin
  select * into strict current_job from cron.job where jobname = 'circle-notify-immediate';
  if current_job.schedule <> '*/5 * * * *' or current_job.active is distinct from true then
    raise exception 'Unexpected schedule or disabled Circle notification job; no changes made';
  end if;
  next_command := regexp_replace(previous_command, ';[[:space:]]*$', '') || condition_sql;
  if regexp_replace(current_job.command, '[[:space:]]+', '', 'g')
     = regexp_replace(next_command, '[[:space:]]+', '', 'g') then
    return;
  end if;
  if regexp_replace(current_job.command, '[[:space:]]+', '', 'g')
     <> regexp_replace(previous_command, '[[:space:]]+', '', 'g') then
    raise exception 'Unexpected Circle notification job command; no changes made';
  end if;
  perform cron.alter_job(current_job.jobid, command := next_command);
end
$migration$;
