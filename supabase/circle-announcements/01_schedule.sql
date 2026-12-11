-- Runs the follow-circle-announcements worker every 10 minutes, offset from
-- Daily SOS delivery. Uses the Daily SOS scheduler secret; the same
-- public.sos_email_runtime.enabled switch pauses both.
select cron.schedule(
  'follow-circle-announcements-every-10-minutes',
  '5-59/10 * * * *',
  $job$
    select net.http_post(
      url := 'https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/follow-circle-announcements',
      body := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-sos-cron-secret', (select cron_secret from public.sos_email_runtime where singleton=true)
      ),
      timeout_milliseconds := 30000
    );
  $job$
);
