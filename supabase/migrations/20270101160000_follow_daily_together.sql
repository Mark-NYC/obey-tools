-- Follow Daily "together": everyone on the same calendar day, 7:00 AM Eastern,
-- matching the Follow & Fish 2027 Circle (January 1 is Day 1). From Day 22 it
-- goes out as one broadcast. "own" keeps each person's own day and hour.
-- Everyone already subscribed stays on "own". See docs/email-platform.md.
alter table public.sos_email_subscriptions
 add column if not exists track text not null default 'own' check(track in('own','together')),
 -- Where an "own pace" reader left off, kept while they read together.
 add column if not exists own_next_day integer check(own_next_day between 1 and 366),
 add column if not exists confirmed_at timestamptz;
alter table public.sos_email_pending add column if not exists track text not null default 'own' check(track in('own','together'));
alter table public.email_broadcasts drop constraint if exists email_broadcasts_day_no_check;
alter table public.email_broadcasts add constraint email_broadcasts_day_no_check check(day_no between 1 and 365);

-- One clock for everything below (tests replace it to move through the year).
create or replace function public.follow_daily_now() returns timestamptz
language sql stable set search_path='' as $$ select now() $$;
create or replace function public.follow_daily_date() returns date
language sql stable set search_path='' as $$ select (public.follow_daily_now() at time zone 'America/New_York')::date $$;
-- The next 7:00 AM Eastern, and the day number it carries (null outside 2027).
create or replace function public.follow_daily_next_send() returns timestamptz
language sql stable set search_path='' as $$
 select (public.follow_daily_date()+case when extract(hour from public.follow_daily_now() at time zone 'America/New_York')>=7 then 1 else 0 end+time '07:00') at time zone 'America/New_York'
$$;
create or replace function public.follow_daily_next_day() returns integer
language sql stable set search_path='' as $$
 select case when n between 1 and 365 then n end from (select (public.follow_daily_next_send() at time zone 'America/New_York')::date-date '2027-01-01'+1 n) x
$$;

create or replace function public.sos_email_validate_write()
returns trigger language plpgsql set search_path=public,pg_temp as $$
declare switched boolean;
begin
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'Invalid IANA time zone';
  end if;
  if tg_op = 'INSERT' then
    new.email := lower(trim(new.email));
    if auth.uid() is not null and
      (new.user_id is distinct from auth.uid() or new.email is distinct from lower(coalesce(auth.jwt()->>'email',''))) then
      raise exception 'Subscription identity must match the authenticated email';
    end if;
    new.next_send_at := (((now() at time zone new.timezone)::date + 1) + make_time(new.send_hour, 0, 0)) at time zone new.timezone;
    new.next_day := 1;
    if new.track='together' then
      new.next_day := public.follow_daily_next_day(); new.next_send_at := public.follow_daily_next_send();
    end if;
  else
    new.updated_at := now();
    switched := new.track is distinct from old.track;
    if switched then
      if new.track='together' then
        new.own_next_day := old.next_day; new.next_day := public.follow_daily_next_day();
      else
        new.next_day := coalesce(old.own_next_day,1); new.own_next_day := null;
      end if;
      -- Days already read on the other track must not block the same day on this one.
      delete from public.sos_email_deliveries where subscription_id=new.id and day_no>=new.next_day;
    end if;
    if new.status = 'active' and (switched or old.status is distinct from new.status or old.timezone is distinct from new.timezone or old.send_hour is distinct from new.send_hour) then
      if new.track='together' then
        new.next_day := public.follow_daily_next_day(); new.next_send_at := public.follow_daily_next_send();
      else
        new.next_send_at := (((now() at time zone new.timezone)::date + 1) + make_time(new.send_hour, 0, 0)) at time zone new.timezone;
      end if;
    end if;
  end if;
  return new;
end $$;

-- Confirm a sign-up. Returns null for an unknown or expired link.
create or replace function public.follow_daily_confirm(p_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p public.sos_email_pending%rowtype;s public.sos_email_subscriptions%rowtype;t text;
begin
 delete from public.sos_email_pending where confirmation_token=p_token and expires_at>now() returning * into p;
 if not found then return null; end if;
 t:=case when p.track='together' and public.follow_daily_next_day() is not null then 'together' else 'own' end;
 insert into public.sos_email_subscriptions as x(email,timezone,send_hour,status,track,confirmed_at)
  values(p.email,p.timezone,p.send_hour,'active',t,now())
 on conflict(email) do update set track=t,confirmed_at=now(),
  -- Choosing "together" never changes the hour saved for a person's own pace.
  timezone=case when t='together' then x.timezone else excluded.timezone end,
  send_hour=case when t='together' then x.send_hour else excluded.send_hour end,
  status=case when t='own' and (case when x.track='own' then x.next_day else coalesce(x.own_next_day,1) end)>365 then 'completed' else 'active' end
 returning * into s;
 return jsonb_build_object('track',s.track,'day',s.next_day,'next_send_at',s.next_send_at,'completed',s.status='completed','token',s.unsubscribe_token);
end $$;

-- The same rule for a person switching on the manage page.
create or replace function public.follow_daily_manage(p_token uuid,p_status text default null,p_track text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.sos_email_subscriptions%rowtype;
begin
 select * into s from public.sos_email_subscriptions where unsubscribe_token=p_token for update;
 if not found then return null; end if;
 if p_track is not null and p_track<>s.track then
  if p_track='together' and public.follow_daily_next_day() is null then return jsonb_build_object('error','Reading together isn’t available right now.'); end if;
  update public.sos_email_subscriptions set track=p_track,confirmed_at=now(),
   status=case when p_track='own' and coalesce(own_next_day,1)>365 then 'completed' else 'active' end where id=s.id returning * into s;
 elsif p_status is not null then
  if s.status='completed' and p_status='active' then return jsonb_build_object('error','This journey is already completed.'); end if;
  update public.sos_email_subscriptions set status=p_status,confirmed_at=case when p_status='active' then now() else confirmed_at end where id=s.id returning * into s;
 end if;
 return jsonb_build_object('status',s.status,'track',s.track,'nextDay',case when s.track='together' then coalesce(public.follow_daily_next_day(),365) else s.next_day end,
  'ownDay',case when s.track='own' then s.next_day else coalesce(s.own_next_day,1) end,'togetherDay',public.follow_daily_next_day(),'nextSendAt',s.next_send_at);
end $$;

-- ── One-to-one sender: also the safety net for the broadcast ───────────────
create or replace function public.sos_claim_due(p_limit integer default 12)
returns table(delivery_id uuid,sub_id uuid,recipient text,day_no integer,tz text,unsubscribe_id uuid)
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  sub public.sos_email_subscriptions%rowtype;
  claimed_id uuid;
  allowed integer;
  sent_today integer;
  today integer:=public.fast21_reading_day(public.follow_daily_now());
begin
  select least(max_per_run, greatest(0, p_limit)), daily_limit
    into allowed, sent_today from public.sos_email_runtime where singleton = true and enabled = true;
  if allowed is null or allowed = 0 then return; end if;
  -- Together readers always get today's reading, never a missed one.
  update public.sos_email_subscriptions s set next_day=today
    where s.track='together' and s.status='active' and today is not null and s.next_day is distinct from today and s.next_send_at<=public.follow_daily_now();
  if not public.email_allows('normal') then return; end if;
  select least(allowed,b.day_left-r.daily_reserve,b.month_left-r.monthly_reserve) into allowed from public.email_budget() b,public.email_runtime r;
  select count(*) into sent_today from public.sos_email_deliveries
    where status = 'sent' and provider_id is distinct from 'broadcast' and sent_at >= date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
  allowed := least(allowed, greatest(0,(select daily_limit from public.sos_email_runtime where singleton) - sent_today));
  if allowed <= 0 then return; end if;
  for sub in
    select s.* from public.sos_email_subscriptions s
    where s.status='active' and s.next_day <=365
      and ((s.track='own' and s.next_send_at <= now())
        or (s.track='together' and s.next_day=today and s.next_send_at<=public.follow_daily_now()
          and not (today>21 and public.email_broadcast_owns(null,today))
          -- Days 1-21 already reach Rise & Shine readers: one copy each.
          and not (today<=21 and exists(select 1 from public.fast21_reading_subscriptions f join public.follow_circle_guests g on g.id=f.guest_id
            where g.email=s.email and g.status='confirmed' and f.stopped_at is null))))
      and not exists (
        select 1 from public.sos_email_deliveries d
        where d.subscription_id=s.id and d.day_no=s.next_day
          and (d.status='sent' or d.attempts>=5 or d.lease_until > now())
      )
    order by s.next_send_at, s.id
    limit allowed
    for update skip locked
  loop
    claimed_id := null;
    insert into public.sos_email_deliveries as d (subscription_id,day_no,status,attempts,lease_until,error,updated_at)
      values (sub.id,sub.next_day,'processing',1,now()+interval '5 minutes',null,now())
    on conflict on constraint sos_email_deliveries_subscription_id_day_no_key do update
      set status='processing', attempts=d.attempts+1, lease_until=now()+interval '5 minutes',
          error=null,updated_at=now()
      where d.status <> 'sent' and d.attempts < 5 and d.lease_until <= now()
    returning d.id into claimed_id;
    if claimed_id is not null then
      delivery_id := claimed_id; sub_id := sub.id; recipient := sub.email; day_no := sub.next_day;
      tz := sub.timezone; unsubscribe_id := sub.unsubscribe_token;
      return next;
    end if;
  end loop;
end $$;

create or replace function public.sos_mark_sent(p_id uuid,p_provider_id text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare
  d public.sos_email_deliveries%rowtype;
  s public.sos_email_subscriptions%rowtype;
begin
  select * into d from public.sos_email_deliveries where id=p_id for update;
  if not found or d.status = 'sent' then return; end if;
  select * into s from public.sos_email_subscriptions where id=d.subscription_id for update;
  if not found or s.next_day <> d.day_no then return; end if;
  update public.sos_email_deliveries set status='sent',provider_id=p_provider_id,sent_at=now(),updated_at=now()
    where id=p_id;
  update public.sos_email_subscriptions set
    next_day = least(366,next_day+1),
    next_send_at = case when s.track='together' then public.follow_daily_next_send()
      else (((now() at time zone s.timezone)::date+1) + make_time(s.send_hour,0,0)) at time zone s.timezone end,
    last_sent_at=now(),
    status=case when next_day>=365 then 'completed' else status end,
    updated_at=now()
    where id=s.id;
end $$;

-- A broadcast doesn't use the one-to-one allowance.
create or replace function public.email_used_since(p_from timestamptz) returns integer
language sql stable security definer set search_path='' as $$
 select ((select count(*) from public.email_messages where status='sent' and sent_at>=p_from)
  +(select count(*) from public.email_messages where status='sending' and next_at>now())
  +(select count(*) from public.sos_email_deliveries where status='sent' and sent_at>=p_from and provider_id is distinct from 'broadcast')
  +(select count(*) from public.fast21_reading_deliveries where sent_at>=p_from and provider_id is distinct from 'broadcast')
  +(select count(*) from auth.users where confirmation_sent_at>=p_from)
  +(select count(*) from auth.users where recovery_sent_at>=p_from))::integer
$$;

-- ── Rise & Shine "keep going" joins the shared list ────────────────────────
create or replace function public.fast21_continue_together() returns trigger
language plpgsql security definer set search_path='' as $$
declare e text;
begin
 select lower(g.email) into e from public.follow_circle_guests g where g.id=new.guest_id;
 if new.continued_at is not null and old.continued_at is null and public.follow_daily_next_day() is not null then
  insert into public.sos_email_subscriptions as s(email,status,track,confirmed_at) values(e,'active','together',now())
   on conflict(email) do update set status='active',track='together',confirmed_at=now();
 elsif new.continued_at is null and old.continued_at is not null then
  update public.sos_email_subscriptions set status='stopped' where email=e and track='together' and status in('active','paused');
 end if;
 return new;
end $$;
drop trigger if exists fast21_continue_together on public.fast21_reading_subscriptions;
create trigger fast21_continue_together after update of continued_at on public.fast21_reading_subscriptions
 for each row execute function public.fast21_continue_together();

-- Days 1-21 only. Later days belong to sos_email_subscriptions.
create or replace function public.fast21_reading_claim(p_now timestamptz default now(),p_limit integer default 12)
returns table(guest_id uuid,recipient text,day_no integer,token uuid)
language sql security definer set search_path='' as $$
 with day as (select public.fast21_reading_day(p_now) n),
 eligible as (
  select s.guest_id,g.email,s.token,day.n
  from day cross join public.fast21_reading_subscriptions s
  join public.follow_circle_guests g on g.id=s.guest_id
  left join public.fast21_reading_deliveries d on d.guest_id=s.guest_id and d.day_no=day.n
  where day.n<=21 and s.stopped_at is null and g.status='confirmed'
   and g.circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid
   and not public.email_broadcast_owns(null,day.n) and public.email_allows('normal')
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

-- ── Broadcast: the readings list changes hands on January 22 ───────────────
-- Resend's free plan allows three lists, so the shared readings keep one.
create or replace function public.email_audience_people(p_audience text)
returns table(email text,recipient text,first_name text,why text,read_token uuid)
language sql stable security definer set search_path='' as $$
 with a as (select * from public.email_audiences where key=p_audience)
 select lower(u.email::text),'u:'||m.user_id,m.display_name,'you joined '||c.name,null::uuid
 from a join public.follow_circles c on c.id=a.circle_id and c.closed_at is null
 join public.follow_circle_members m on m.circle_id=c.id and m.email_announcements
 join auth.users u on u.id=m.user_id
 where a.source='circle_announcements' and u.email is not null and not public.email_suppressed(u.email::text)
  and not exists(select 1 from public.follow_circle_guests g where g.circle_id=c.id and g.email=lower(u.email) and g.status='stopped')
 union all
 select g.email,'g:'||g.id,g.first_name,null,null
 from a join public.follow_circles c on c.id=a.circle_id and c.closed_at is null
 join public.follow_circle_guests g on g.circle_id=c.id and g.status='confirmed'
 where a.source='circle_announcements' and not public.email_suppressed(g.email,g.confirmed_at)
  and not exists(select 1 from public.follow_circle_members m join auth.users u on u.id=m.user_id where m.circle_id=c.id and lower(u.email)=g.email)
 union all
 select g.email,'g:'||g.id,g.first_name,null,s.token
 from a join public.follow_circle_guests g on g.circle_id=a.circle_id and g.status='confirmed'
 join public.fast21_reading_subscriptions s on s.guest_id=g.id and s.stopped_at is null
 where a.source='fast21_readings' and public.follow_daily_date()<=date '2027-01-21' and not public.email_suppressed(g.email,g.confirmed_at)
 union all
 select s.email,'s:'||s.id,coalesce((select g.first_name from public.follow_circle_guests g where g.email=s.email and g.circle_id=a.circle_id),''),null,s.unsubscribe_token
 from a join public.sos_email_subscriptions s on s.track='together' and s.status='active'
 where a.source='fast21_readings' and public.follow_daily_date()>date '2027-01-21' and not public.email_suppressed(s.email,s.confirmed_at)
$$;

create or replace function public.email_apply_unsubscribe(p_email text) returns boolean
language plpgsql security definer set search_path='' as $$
declare e text:=lower(btrim(p_email));
begin
 insert into public.email_suppressions(email) values(e) on conflict do nothing;
 if not found then return false; end if;
 update public.follow_circle_members m set email_announcements=false from auth.users u
  where u.id=m.user_id and lower(u.email)=e and m.circle_id in(select circle_id from public.email_audiences);
 update public.fast21_reading_subscriptions s set stopped_at=now(),continued_at=null from public.follow_circle_guests g
  where g.id=s.guest_id and g.email=e and s.stopped_at is null;
 update public.follow_circle_guests set status='stopped' where email=e and circle_id in(select circle_id from public.email_audiences);
 update public.sos_email_subscriptions set status='stopped' where email=e and track='together' and status in('active','paused');
 insert into public.participation_email_optouts(user_id,opted_out_at) select u.id,now() from auth.users u where lower(u.email)=e
  on conflict(user_id) do update set opted_out_at=coalesce(public.participation_email_optouts.opted_out_at,now());
 return true;
end $$;

create or replace function public.email_plan_broadcasts() returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;k integer;j integer;
begin
 update public.email_broadcasts set status='fallback',lease_until=null,last_error=coalesce(last_error,'Not sent as a broadcast in time')
  where status in('planned','sending') and send_at<=now()-interval '45 minutes';
 insert into public.email_broadcasts as b(key,audience,announcement_id,subject,send_at)
  select 'announce-'||a.id,e.key,a.id,a.subject,a.send_at from public.follow_circle_announcements a
  join public.email_audiences e on e.circle_id=a.circle_id and e.source='circle_announcements'
  where a.active and a.send_at>now()
  on conflict(key) do update set subject=excluded.subject,send_at=excluded.send_at,status='planned' where b.status in('planned','cancelled');
 get diagnostics n=row_count;
 update public.email_broadcasts b set status='cancelled' from public.follow_circle_announcements a
  where a.id=b.announcement_id and not a.active and b.status='planned';
 insert into public.email_broadcasts(key,audience,day_no,subject,send_at)
  select 'fast21-reading-'||d,e.key,d,'Day '||d||' reading',((date '2027-01-01'+d-1)+time '07:00') at time zone 'America/New_York'
  from generate_series(1,21) d cross join public.email_audiences e
  where e.source='fast21_readings' and ((date '2027-01-01'+d-1)+time '07:00') at time zone 'America/New_York'>now()
  on conflict do nothing;
 get diagnostics k=row_count;
 -- After the fast: the next seven shared days, a week at a time.
 insert into public.email_broadcasts(key,audience,day_no,subject,send_at)
  select 'follow-daily-'||d,e.key,d,'Day '||d||' reading',((date '2027-01-01'+d-1)+time '07:00') at time zone 'America/New_York'
  from generate_series(22,365) d cross join public.email_audiences e
  where e.source='fast21_readings' and date '2027-01-01'+d-1<=public.follow_daily_date()+7
   and ((date '2027-01-01'+d-1)+time '07:00') at time zone 'America/New_York'>public.follow_daily_now()
  on conflict do nothing;
 get diagnostics j=row_count;
 return n+k+j;
end $$;

-- Has the one-to-one sender already started this shared day?
create or replace function public.follow_daily_started(p_day integer,p_from timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
 select p_day>21 and exists(select 1 from public.sos_email_deliveries d join public.sos_email_subscriptions s on s.id=d.subscription_id
  where d.day_no=p_day and s.track='together' and d.created_at>=p_from and d.provider_id is distinct from 'broadcast')
$$;
create or replace function public.email_broadcast_owns(p_announcement uuid,p_day integer) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select broadcasts_enabled from public.email_runtime where singleton),false)
  and exists(select 1 from public.email_broadcasts b where b.status in('planned','sending') and b.send_at>now()-interval '45 minutes'
   and (b.announcement_id=p_announcement or b.day_no=p_day)
   -- If the original sender already started this one, let it finish its own retries.
   and not exists(select 1 from public.follow_circle_announcement_deliveries d where d.announcement_id=b.announcement_id)
   and not exists(select 1 from public.fast21_reading_deliveries d where d.day_no=b.day_no)
   and not coalesce(public.follow_daily_started(b.day_no,b.send_at),false))
  or exists(select 1 from public.email_broadcasts b where b.status='dispatching' and (b.announcement_id=p_announcement or b.day_no=p_day))
$$;
create or replace function public.email_claim_broadcast() returns setof public.email_broadcasts
language sql security definer set search_path='' as $$
 update public.email_broadcasts b set lease_until=now()+interval '4 minutes',status=case when b.status='planned' then 'sending' else b.status end
 where b.key=(select x.key from public.email_broadcasts x where x.send_at<=now()
   and (x.status='dispatching' or (x.status in('planned','sending') and (select broadcasts_enabled from public.email_runtime where singleton)
     and x.send_at>now()-interval '35 minutes'
     and not exists(select 1 from public.follow_circle_announcement_deliveries d where d.announcement_id=x.announcement_id)
     and not exists(select 1 from public.fast21_reading_deliveries d where d.day_no=x.day_no)
     and not coalesce(public.follow_daily_started(x.day_no,x.send_at),false)))
   and (x.lease_until is null or x.lease_until<=now()) order by x.send_at,x.key limit 1 for update skip locked)
 returning b.*
$$;

create or replace function public.email_broadcast_done(p_key text) returns integer
language plpgsql security definer set search_path='' as $$
declare b public.email_broadcasts%rowtype;n integer;
begin
 select * into b from public.email_broadcasts where key=p_key for update;
 if not found or b.status='sent' then return 0; end if;
 if b.announcement_id is not null then
  insert into public.follow_circle_announcement_deliveries as d(announcement_id,recipient,user_id,status,attempts,sent_at)
   select b.announcement_id,r.recipient,case when r.recipient like 'u:%' then substr(r.recipient,3)::uuid end,'sent',1,now()
   from public.email_broadcast_recipients r where r.broadcast_key=p_key
   on conflict(announcement_id,recipient) do update set status='sent',sent_at=coalesce(d.sent_at,now());
 elsif b.day_no>21 then
  insert into public.sos_email_deliveries as d(subscription_id,day_no,status,provider_id,sent_at)
   select s.id,b.day_no,'sent','broadcast',now() from public.email_broadcast_recipients r join public.sos_email_subscriptions s on 's:'||s.id=r.recipient
   where r.broadcast_key=p_key
   on conflict(subscription_id,day_no) do update set status='sent',sent_at=coalesce(d.sent_at,now());
  update public.sos_email_subscriptions s set next_day=b.day_no+1,next_send_at=public.follow_daily_next_send(),last_sent_at=now(),
    status=case when b.day_no>=365 and s.status='active' then 'completed' else s.status end
   from public.email_broadcast_recipients r where r.broadcast_key=p_key and 's:'||s.id=r.recipient and s.track='together';
 else
  insert into public.fast21_reading_deliveries as d(guest_id,day_no,retry_at,sent_at,provider_id)
   select g.id,b.day_no,now(),now(),'broadcast' from public.email_broadcast_recipients r
   join public.follow_circle_guests g on 'g:'||g.id=r.recipient join public.fast21_reading_subscriptions s on s.guest_id=g.id
   where r.broadcast_key=p_key
   on conflict(guest_id,day_no) do update set sent_at=coalesce(d.sent_at,now());
 end if;
 select count(*) into n from public.email_broadcast_recipients where broadcast_key=p_key;
 update public.email_broadcasts set status='sent',sent_at=now(),recipients=n,lease_until=null,last_error=null where key=p_key;
 return n;
end $$;

do $$ declare f text; begin
 foreach f in array array['follow_daily_confirm(uuid)','follow_daily_manage(uuid,text,text)','fast21_continue_together()','follow_daily_started(integer,timestamptz)'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f);
 end loop;
end $$;
