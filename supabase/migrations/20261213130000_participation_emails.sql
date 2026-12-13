-- Rise & Shine participation emails (supabase/functions/participation-emails).
-- Nothing sends until a kind is listed in participation_email_runtime.enabled_kinds:
--   update public.participation_email_runtime set enabled_kinds = '{invite,missed,leader}';
-- All three tables are service-role only.
create extension if not exists pgcrypto;
create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.participation_email_runtime (
  singleton boolean primary key default true check (singleton),
  enabled_kinds text[] not null default '{}' check (enabled_kinds <@ array['invite','missed','leader']),
  cron_secret text not null default encode(gen_random_bytes(32), 'hex')
);
insert into public.participation_email_runtime (singleton) values (true) on conflict do nothing;

create table if not exists public.participation_email_sends (
  kind text not null check (kind in ('invite','missed','leader')),
  user_id uuid not null references auth.users(id) on delete cascade,
  period text not null,
  status text not null check (status in ('sent','failed')),
  sent_at timestamptz,
  error text,
  primary key (kind, user_id, period)
);
create index if not exists participation_email_sends_recent_idx
  on public.participation_email_sends (kind, user_id, sent_at desc);

-- One row per person who has been emailed; the token is their unsubscribe link.
create table if not exists public.participation_email_optouts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  opted_out_at timestamptz
);

alter table public.participation_email_runtime enable row level security;
alter table public.participation_email_sends enable row level security;
alter table public.participation_email_optouts enable row level security;
revoke all on public.participation_email_runtime, public.participation_email_sends,
  public.participation_email_optouts from public, anon, authenticated;
grant all on public.participation_email_runtime, public.participation_email_sends,
  public.participation_email_optouts to service_role;

-- Hourly. The function itself waits until 9:00 New York time and only sends
-- the kinds that are switched on.
select cron.unschedule('participation-emails-hourly')
  where exists (select 1 from cron.job where jobname = 'participation-emails-hourly');
select cron.schedule(
  'participation-emails-hourly',
  '7 * * * *',
  $job$
    select net.http_post(
      url := 'https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/participation-emails',
      body := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-participation-cron-secret', (select cron_secret from public.participation_email_runtime where singleton)
      ),
      timeout_milliseconds := 30000
    );
  $job$
);
