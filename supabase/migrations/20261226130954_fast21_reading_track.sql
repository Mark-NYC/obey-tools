-- Calendar-synced Rise & Shine reading emails. No existing SOS subscription is changed.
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
  attempts smallint not null default 1 check (attempts between 1 and 3),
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
   and (d.guest_id is null or (d.sent_at is null and d.attempts<3 and d.retry_at<=p_now))
  order by d.retry_at nulls first,s.enrolled_at,s.guest_id
  limit greatest(1,least(p_limit,40))
  for update of s skip locked
 ), locked as (
  insert into public.fast21_reading_deliveries as d(guest_id,day_no,retry_at)
  select e.guest_id,e.n,p_now+interval '15 minutes' from eligible e
  on conflict on constraint fast21_reading_deliveries_pkey do update
  set attempts=d.attempts+1,retry_at=excluded.retry_at
  where d.sent_at is null and d.attempts<3 and d.retry_at<=p_now
  returning d.guest_id,d.day_no
 )
 select e.guest_id,e.email::text,l.day_no,e.token from locked l join eligible e on e.guest_id=l.guest_id
$$;
revoke execute on function public.fast21_reading_day(timestamptz),public.fast21_reading_claim(timestamptz,integer) from public, anon, authenticated;
grant execute on function public.fast21_reading_day(timestamptz),public.fast21_reading_claim(timestamptz,integer) to service_role;

-- Keep the existing launch reminder, but open the actual shared Day 1 reading.
update public.follow_circle_announcements
set button_url='https://obey.tools/daily-sos.html?day=1&fast21=ready'
where circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid and slug='jan-01';
