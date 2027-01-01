-- Run after email-ops is deployed. Every 5 minutes, but only wakes the function
-- when something is due or the hourly contact sync is.
select cron.schedule('email-ops-every-5-minutes','2-59/5 * * * *',$job$
 select net.http_post(
  url := 'https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/email-ops',
  body := '{}'::jsonb,
  headers := jsonb_build_object('Content-Type','application/json','x-sos-cron-secret',(select cron_secret from public.sos_email_runtime where singleton)),
  timeout_milliseconds := 120000)
 where exists(select 1 from public.sos_email_runtime where singleton and enabled) and (
  exists(select 1 from public.email_messages where status in('queued','sending') and next_at<=now())
  or exists(select 1 from public.email_broadcasts where send_at<=now() and (status='dispatching' or (status in('planned','sending') and (select broadcasts_enabled from public.email_runtime where singleton))) and (lease_until is null or lease_until<=now()))
  or exists(select 1 from public.email_runtime where singleton and (last_run_at is null or last_run_at<now()-interval '55 minutes')));
$job$);
