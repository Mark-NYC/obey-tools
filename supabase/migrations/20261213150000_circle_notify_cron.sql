-- Circle reply/mention emails and the weekly digest, scheduled in the database
-- (GitHub's */5 schedule only ran a few times a day). Secret is service-role only.
create extension if not exists pgcrypto;
create extension if not exists pg_net;
create extension if not exists pg_cron;
create table if not exists public.circle_notify_runtime (
  singleton boolean primary key default true check (singleton),
  cron_secret text not null default encode(gen_random_bytes(32), 'hex')
);
insert into public.circle_notify_runtime (singleton) values (true) on conflict do nothing;
alter table public.circle_notify_runtime enable row level security;
revoke all on public.circle_notify_runtime from public, anon, authenticated;
grant all on public.circle_notify_runtime to service_role;

select cron.unschedule(jobname) from cron.job where jobname in ('circle-notify-immediate','circle-notify-weekly');
select cron.schedule('circle-notify-immediate','*/5 * * * *',$job$
  select net.http_post(
    url := 'https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/follow-circle-notifications?mode=immediate',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-circle-cron-secret',(select cron_secret from public.circle_notify_runtime where singleton)),
    timeout_milliseconds := 30000);
$job$);
-- Mondays 12:00 UTC = 7:00 AM New York in winter (8:00 AM in summer).
select cron.schedule('circle-notify-weekly','0 12 * * 1',$job$
  select net.http_post(
    url := 'https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/follow-circle-notifications?mode=weekly',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-circle-cron-secret',(select cron_secret from public.circle_notify_runtime where singleton)),
    timeout_milliseconds := 60000);
$job$);
