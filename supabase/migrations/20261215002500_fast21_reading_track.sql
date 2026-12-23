-- Calendar-synced Rise & Shine reading emails. No existing SOS subscription,
-- announcement or cron job is changed.

-- Stop before changing anything if production isn't what this track relies on.
-- The shared readings ride on the Daily SOS scheduler, so that job must call the
-- function on every tick, not only when a personal reading is due.
do $preflight$
declare j record; n integer; cmd text;
begin
 if to_regclass('public.follow_circle_guests') is null
  or to_regclass('public.sos_email_runtime') is null
  or to_regprocedure('public.sos_claim_due(integer)') is null then
  raise exception 'Daily SOS or Circle guest schema is missing; no changes made';
 end if;
 select count(*) into n from cron.job where command like '%/functions/v1/daily-sos-delivery%';
 if n<>1 then raise exception 'Expected one daily-sos-delivery cron job, found %; no changes made',n; end if;
 select * into strict j from cron.job where command like '%/functions/v1/daily-sos-delivery%';
 cmd:=lower(regexp_replace(j.command,'[[:space:]]+','','g'));
 if j.active is distinct from true or j.schedule<>'*/10 * * * *' then
  raise exception 'daily-sos-delivery cron job is off or not every 10 minutes (%); no changes made',j.schedule;
 end if;
 if cmd ~ '(exists\(|sos_email_subscriptions|sos_email_deliveries|sos_claim_due)' then
  raise exception 'daily-sos-delivery cron job only runs when personal readings are due; no changes made';
 end if;
end
$preflight$;

create table public.fast21_reading_subscriptions (
  guest_id uuid primary key references public.follow_circle_guests(id) on delete cascade,
  token uuid not null default gen_random_uuid() unique,
  enrolled_at timestamptz not null default now(),
  continued_at timestamptz,
  stopped_at timestamptz
);
create table public.fast21_reading_deliveries (
  guest_id uuid not null references public.fast21_reading_subscriptions(guest_id) on delete cascade,
  day_no integer not null check (day_no between 1 and 365),
  attempts smallint not null default 1 check (attempts between 0 and 5),
  retry_at timestamptz not null,
  sent_at timestamptz,
  provider_id text,
  primary key (guest_id, day_no)
);
alter table public.fast21_reading_subscriptions enable row level security;
alter table public.fast21_reading_deliveries enable row level security;
revoke all on table public.fast21_reading_subscriptions,public.fast21_reading_deliveries from public, anon, authenticated;
grant select,insert,update on table public.fast21_reading_subscriptions,public.fast21_reading_deliveries to service_role;

-- All recipients get the same calendar day. Never claim yesterday's reading.
create function public.fast21_reading_day(p_now timestamptz)
returns integer language sql stable set search_path='' as $$
 select case when extract(hour from p_now at time zone 'America/New_York')>=7
  and ((p_now at time zone 'America/New_York')::date - date '2027-01-01') between 0 and 364
  then (p_now at time zone 'America/New_York')::date - date '2027-01-01' + 1 end
$$;
create function public.fast21_reading_claim(p_now timestamptz default now(),p_limit integer default 12)
returns table(guest_id uuid, recipient text, day_no integer, token uuid)
language sql security definer set search_path='' as $$
 with day as (select public.fast21_reading_day(p_now) n),
 eligible as (
  select s.guest_id,g.email,s.token,day.n
  from day cross join public.fast21_reading_subscriptions s
  join public.follow_circle_guests g on g.id=s.guest_id
  left join public.fast21_reading_deliveries d on d.guest_id=s.guest_id and d.day_no=day.n
  where day.n is not null and s.stopped_at is null and g.status='confirmed'
   and g.circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid
   and (day.n<=21 or s.continued_at is not null)
   and (d.guest_id is null or (d.sent_at is null and d.attempts<5 and d.retry_at<=p_now))
  order by d.retry_at nulls first,s.enrolled_at,s.guest_id
  limit greatest(1,least(p_limit,40))
  for update of s skip locked
 ), locked as (
  insert into public.fast21_reading_deliveries as d(guest_id,day_no,retry_at)
  select e.guest_id,e.n,p_now+interval '15 minutes' from eligible e
  on conflict on constraint fast21_reading_deliveries_pkey do update
  set attempts=d.attempts+1,retry_at=p_now+(d.attempts+1)*interval '15 minutes'
  where d.sent_at is null and d.attempts<5 and d.retry_at<=p_now
  returning d.guest_id,d.day_no
 )
 select e.guest_id,e.email::text,l.day_no,e.token from locked l join eligible e on e.guest_id=l.guest_id
$$;
-- Resend refused for rate or quota: nothing was sent, so give the attempt back
-- and let the next run try again.
create function public.fast21_reading_release(p_guests uuid[],p_day integer,p_now timestamptz default now())
returns void language sql security definer set search_path='' as $$
 update public.fast21_reading_deliveries
 set attempts=greatest(attempts-1,0),retry_at=p_now+interval '5 minutes'
 where guest_id=any(p_guests) and day_no=p_day and sent_at is null
$$;

-- "Stop these emails" ends the readings too. Signing up for reminders again later
-- must not quietly restart them: that takes a new opt-in.
create function public.fast21_reading_guest_stopped()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.fast21_reading_subscriptions set stopped_at=now(),continued_at=null
 where guest_id=new.id and stopped_at is null;
 return null;
end
$$;
create trigger fast21_reading_guest_stopped after update of status on public.follow_circle_guests
 for each row when (new.status='stopped' and old.status is distinct from new.status)
 execute function public.fast21_reading_guest_stopped();

revoke execute on function public.fast21_reading_day(timestamptz),public.fast21_reading_claim(timestamptz,integer),
 public.fast21_reading_release(uuid[],integer,timestamptz),public.fast21_reading_guest_stopped() from public, anon, authenticated;
grant execute on function public.fast21_reading_day(timestamptz),public.fast21_reading_claim(timestamptz,integer),
 public.fast21_reading_release(uuid[],integer,timestamptz) to service_role;
