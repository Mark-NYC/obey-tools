-- Email platform: one delivery ledger, one quota budget, and Resend Broadcasts
-- for shared opt-in email. See docs/email-platform.md.
-- Additive and OFF by default. Nothing changes route until
--   update public.email_runtime set broadcasts_enabled=true;
-- With it off, every existing sender keeps working exactly as before.

create table if not exists public.email_runtime(
 singleton boolean primary key default true check(singleton),
 broadcasts_enabled boolean not null default false,
 daily_cap integer not null default 100 check(daily_cap>=0),
 monthly_cap integer not null default 3000 check(monthly_cap>=0),
 -- Held back for confirmations, password resets and sign-in links.
 daily_reserve integer not null default 25 check(daily_reserve>=0),
 monthly_reserve integer not null default 300 check(monthly_reserve>=0),
 blocked_until timestamptz,
 blocked_reason text,
 -- Last reading of Resend's own usage endpoint.
 provider_usage jsonb,
 provider_checked_at timestamptz,
 last_run_at timestamptz,
 last_run jsonb
);
insert into public.email_runtime(singleton) values(true) on conflict do nothing;

-- Every one-to-one email, written before it is sent. idem_key makes a send
-- happen once; the stored payload is what a retry resends, byte for byte.
create table if not exists public.email_messages(
 id uuid primary key default gen_random_uuid(),
 idem_key text not null unique check(char_length(idem_key) between 1 and 256),
 flow text not null,
 priority text not null check(priority in('essential','normal','bulk')),
 recipient text not null,
 payload jsonb,
 status text not null default 'queued' check(status in('queued','sending','sent','failed','expired')),
 attempts integer not null default 0,
 next_at timestamptz not null default now(),
 expires_at timestamptz not null,
 provider_id text,
 error_kind text,
 last_error text,
 created_at timestamptz not null default now(),
 sent_at timestamptz
);
create index if not exists email_messages_due_idx on public.email_messages(next_at) where status in('queued','sending');
create index if not exists email_messages_sent_idx on public.email_messages(sent_at) where status='sent';

-- A list Resend can broadcast to. source names the eligibility rule below.
create table if not exists public.email_audiences(
 key text primary key,
 name text not null,
 source text not null check(source in('circle_announcements','fast21_readings')),
 circle_id uuid references public.follow_circles(id) on delete cascade,
 segment_id text
);
insert into public.email_audiences(key,name,source,circle_id)
 select v.k,v.n,v.s,c.id from public.follow_circles c cross join (values
  ('rise-shine-2027','Rise & Shine 2027','circle_announcements'),
  ('rise-shine-2027-readings','Rise & Shine 2027 readings','fast21_readings')) v(k,n,s)
 where c.id='853d179d-f43b-4e7b-b803-1d71f7b61211' on conflict do nothing;

-- What Resend was last told about each address. stop_token is the durable
-- "stop these reminders" link used in broadcasts.
create table if not exists public.email_contacts(
 email text primary key check(email=lower(btrim(email))),
 contact_id text,
 synced_hash text,
 segments text[] not null default '{}',
 stop_token uuid not null unique default gen_random_uuid(),
 updated_at timestamptz not null default now()
);
-- Someone used Resend's own unsubscribe (link or mail-app button).
create table if not exists public.email_suppressions(
 email text primary key,
 created_at timestamptz not null default now()
);

create table if not exists public.email_broadcasts(
 key text primary key,
 audience text not null references public.email_audiences(key) on delete cascade,
 announcement_id uuid unique references public.follow_circle_announcements(id) on delete cascade,
 day_no integer check(day_no between 1 and 21),
 subject text not null default '',
 send_at timestamptz not null,
 -- planned -> sending -> dispatching -> sent. fallback hands it to the original sender.
 status text not null default 'planned' check(status in('planned','sending','dispatching','sent','fallback','cancelled')),
 lease_until timestamptz,
 resend_id text,
 recipients integer,
 last_error text,
 sent_at timestamptz
);
create table if not exists public.email_broadcast_recipients(
 broadcast_key text not null references public.email_broadcasts(key) on delete cascade,
 email text not null,
 recipient text not null,
 primary key(broadcast_key,email)
);
create table if not exists public.email_ops_admins(user_id uuid primary key references auth.users(id) on delete cascade);

do $$ declare t text; begin
 foreach t in array array['email_runtime','email_messages','email_audiences','email_contacts','email_suppressions','email_broadcasts','email_broadcast_recipients','email_ops_admins'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert,update,delete on public.%I to service_role',t);
 end loop;
end $$;

-- ── Quota ──────────────────────────────────────────────────────────────────
-- Counts everything that uses the one-to-one allowance: this ledger, the two
-- reading senders and Supabase Auth. Resend's own number wins when higher.
create or replace function public.email_used_since(p_from timestamptz) returns integer
language sql stable security definer set search_path='' as $$
 select ((select count(*) from public.email_messages where status='sent' and sent_at>=p_from)
  +(select count(*) from public.email_messages where status='sending' and next_at>now())
  +(select count(*) from public.sos_email_deliveries where status='sent' and sent_at>=p_from)
  +(select count(*) from public.fast21_reading_deliveries where sent_at>=p_from and provider_id is distinct from 'broadcast')
  +(select count(*) from auth.users where confirmation_sent_at>=p_from)
  +(select count(*) from auth.users where recovery_sent_at>=p_from))::integer
$$;
create or replace function public.email_budget() returns table(day_used integer,month_used integer,day_cap integer,month_cap integer,day_left integer,month_left integer)
language sql stable security definer set search_path='' as $$
 with b as (select r.*,date_trunc('day',now() at time zone 'UTC') at time zone 'UTC' d0,
   date_trunc('month',now() at time zone 'UTC') at time zone 'UTC' m0 from public.email_runtime r where singleton),
 u as (select b.*,
   greatest(public.email_used_since(d0),case when provider_checked_at>=d0 then coalesce((provider_usage#>>'{emails,daily,used}')::int,0)+public.email_used_since(provider_checked_at) else 0 end) du,
   greatest(public.email_used_since(m0),case when provider_checked_at>=m0 then coalesce((provider_usage#>>'{emails,monthly,used}')::int,0)+public.email_used_since(provider_checked_at) else 0 end) mu
  from b)
 select du,mu,daily_cap,monthly_cap,greatest(0,daily_cap-du),greatest(0,monthly_cap-mu) from u
$$;
create or replace function public.email_allows(p_priority text) returns boolean
language sql stable security definer set search_path='' as $$
 select (r.blocked_until is null or r.blocked_until<=now())
  and case when p_priority='essential' then b.day_left>0 and b.month_left>0
   when p_priority='normal' then b.day_left>r.daily_reserve and b.month_left>r.monthly_reserve
   else b.day_left>r.daily_reserve+10 and b.month_left>r.monthly_reserve+100 end
 from public.email_runtime r,public.email_budget() b where r.singleton
$$;

-- A message can wait in the queue for hours. Check consent again right before it goes.
create or replace function public.email_still_wanted(p_flow text,p_to text) returns boolean
language sql stable security definer set search_path='' as $$
 select case
  when p_flow='announcement' then exists(select 1 from public.follow_circle_members m join auth.users u on u.id=m.user_id where lower(u.email)=lower(p_to) and m.email_announcements)
    or exists(select 1 from public.follow_circle_guests where email=lower(p_to) and status='confirmed')
  when p_flow like 'participation-%' then not exists(select 1 from public.participation_email_optouts o join auth.users u on u.id=o.user_id where lower(u.email)=lower(p_to) and o.opted_out_at is not null)
  when p_flow='digest' then exists(select 1 from public.follow_circle_members m join auth.users u on u.id=m.user_id where lower(u.email)=lower(p_to) and m.email_digest)
  when p_flow='circle-activity' then exists(select 1 from public.follow_circle_members m join auth.users u on u.id=m.user_id where lower(u.email)=lower(p_to) and (m.email_replies or m.email_mentions))
  else true end
$$;

-- Record a message and, if the budget allows, reserve one send for the caller.
-- decision: send | queued | sent | failed | expired
create or replace function public.email_reserve(p_key text,p_flow text,p_priority text,p_to text,p_payload jsonb,p_expires timestamptz)
returns table(id uuid,decision text,payload jsonb) language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare m public.email_messages%rowtype;
begin
 perform pg_advisory_xact_lock(hashtext('email_budget'));
 insert into public.email_messages(idem_key,flow,priority,recipient,payload,expires_at)
  values(p_key,p_flow,p_priority,lower(btrim(p_to)),p_payload,p_expires) on conflict(idem_key) do nothing;
 select * into m from public.email_messages x where x.idem_key=p_key for update;
 if m.status in('sent','failed','expired') then return query select m.id,m.status,null::jsonb; return; end if;
 if m.next_at>now() then return query select m.id,'queued'::text,null::jsonb; return; end if;
 if m.expires_at<=now() then
  update public.email_messages x set status='expired',last_error=coalesce(last_error,'Not sent before it expired') where x.id=m.id;
  return query select m.id,'expired'::text,null::jsonb; return;
 end if;
 if not public.email_still_wanted(m.flow,m.recipient) then
  update public.email_messages x set status='expired',payload=null,error_kind='opted_out',last_error='Recipient turned these emails off before it was sent' where x.id=m.id;
  return query select m.id,'expired'::text,null::jsonb; return;
 end if;
 if not public.email_allows(m.priority) then
  update public.email_messages x set status='queued',error_kind='budget',last_error='Waiting for email allowance',next_at=now()+interval '10 minutes' where x.id=m.id;
  return query select m.id,'queued'::text,null::jsonb; return;
 end if;
 update public.email_messages x set status='sending',attempts=attempts+1,next_at=now()+interval '5 minutes' where x.id=m.id;
 return query select m.id,'send'::text,m.payload;
end $$;

-- Messages the worker should try now, most urgent first.
create or replace function public.email_due(p_limit integer) returns table(idem_key text,flow text,priority text,recipient text,payload jsonb,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
 select idem_key,flow,priority,recipient,payload,expires_at from public.email_messages
 where status in('queued','sending') and next_at<=now()
 order by case priority when 'essential' then 0 when 'normal' then 1 else 2 end,created_at limit least(greatest(p_limit,1),100)
$$;

create or replace function public.email_finish(p_id uuid,p_result text,p_provider_id text default null,p_error text default null,p_retry_at timestamptz default null)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_result='sent' then
  update public.email_messages set status='sent',sent_at=now(),provider_id=p_provider_id,payload=null,error_kind=null,last_error=null where id=p_id and status<>'sent';
  return;
 end if;
 -- Allowance and rate limits are not the message's fault: they don't use up its attempts.
 update public.email_messages set
  attempts=case when p_result in('daily_quota','monthly_quota','rate_limit') then greatest(0,attempts-1) else attempts end,
  status=case when p_result='rejected' or (p_result='temporary' and attempts>=8) then 'failed' else 'queued' end,
  next_at=coalesce(p_retry_at,now()+make_interval(secs=>least(21600,60*power(2,least(attempts,9))::int))),
  error_kind=p_result,last_error=left(p_error,300) where id=p_id and status<>'sent';
 if p_result in('daily_quota','monthly_quota') then
  update public.email_runtime set blocked_until=greatest(coalesce(blocked_until,now()),coalesce(p_retry_at,now()+interval '1 hour')),blocked_reason=p_result where singleton;
 end if;
end $$;

-- The 582 KB reading sender is not redeployed; its claims obey the shared budget here.
create or replace function public.sos_claim_due(p_limit integer default 12)
returns table(delivery_id uuid,sub_id uuid,recipient text,day_no integer,tz text,unsubscribe_id uuid)
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  sub public.sos_email_subscriptions%rowtype;
  claimed_id uuid;
  allowed integer;
  sent_today integer;
begin
  select least(max_per_run, greatest(0, p_limit)), daily_limit
    into allowed, sent_today from public.sos_email_runtime where singleton = true and enabled = true;
  if allowed is null or allowed = 0 then return; end if;
  if not public.email_allows('normal') then return; end if;
  select least(allowed,b.day_left-r.daily_reserve,b.month_left-r.monthly_reserve) into allowed from public.email_budget() b,public.email_runtime r;
  select count(*) into sent_today from public.sos_email_deliveries
    where status = 'sent' and sent_at >= date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
  allowed := least(allowed, greatest(0,(select daily_limit from public.sos_email_runtime where singleton) - sent_today));
  if allowed <= 0 then return; end if;
  for sub in
    select s.* from public.sos_email_subscriptions s
    where s.status='active' and s.next_day <=365 and s.next_send_at <= now()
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

-- A full allowance is not a bad address: a 429 never uses up a reading's attempts.
create or replace function public.sos_mark_failed(p_id uuid,p_error text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.sos_email_deliveries
    set status='failed', lease_until=now()+interval '10 minutes',
        attempts=case when p_error like '%HTTP 429%' then greatest(1,attempts-1) else attempts end,
        error=left(p_error,500), updated_at=now()
    where id=p_id and status <> 'sent';
  if p_error like '%HTTP 429%' and p_error ilike '%quota%' then
    update public.email_runtime set blocked_reason='daily_quota',
      blocked_until=greatest(coalesce(blocked_until,now()),(date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC') where singleton;
  end if;
end $$;

-- ── Who may receive each broadcast ─────────────────────────────────────────
-- Same rules as the original senders, plus: an address that stopped as a guest
-- or unsubscribed at Resend stays out. Only the person can undo that, by
-- signing up and confirming again.
create or replace function public.email_suppressed(p_email text,p_confirmed_at timestamptz default null) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.email_suppressions s where s.email=lower(p_email) and (p_confirmed_at is null or p_confirmed_at<=s.created_at))
$$;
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
 where a.source='fast21_readings' and not public.email_suppressed(g.email,g.confirmed_at)
$$;

-- Resend says this address unsubscribed: stop everything we broadcast to it.
-- A second report of the same unsubscribe never overrides a later re-signup.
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
 insert into public.participation_email_optouts(user_id,opted_out_at) select u.id,now() from auth.users u where lower(u.email)=e
  on conflict(user_id) do update set opted_out_at=coalesce(public.participation_email_optouts.opted_out_at,now());
 return true;
end $$;

-- The reminder stop link also accepts the durable broadcast token.
create or replace function public.follow_circle_announcements_opt_out(p_token uuid)
returns text language plpgsql security definer set search_path='' as $$
declare v_circle uuid;v_recipient text;v_name text;v_email text;
begin
 select a.circle_id,d.recipient into v_circle,v_recipient
 from public.follow_circle_announcement_deliveries d
 join public.follow_circle_announcements a on a.id=d.announcement_id
 where d.token=p_token;
 if not found then
  select g.circle_id,'g:'||g.id into v_circle,v_recipient from public.follow_circle_guests g where g.token=p_token;
  if not found then
   select c.email into v_email from public.email_contacts c where c.stop_token=p_token;
   if not found then return null;end if;
   update public.follow_circle_members m set email_announcements=false from auth.users u
    where u.id=m.user_id and lower(u.email)=v_email and m.circle_id in(select circle_id from public.email_audiences where source='circle_announcements');
   update public.follow_circle_guests set status='stopped' where email=v_email and circle_id in(select circle_id from public.email_audiences where source='circle_announcements');
   select c.name into v_name from public.email_audiences a join public.follow_circles c on c.id=a.circle_id where a.source='circle_announcements' limit 1;
   return v_name;
  end if;
 end if;
 if v_recipient like 'u:%' then
  update public.follow_circle_members set email_announcements=false
  where circle_id=v_circle and user_id=substr(v_recipient,3)::uuid;
 else
  update public.follow_circle_guests set status='stopped' where id=substr(v_recipient,3)::uuid;
 end if;
 select name into v_name from public.follow_circles where id=v_circle;
 return v_name;
end;$$;

-- ── Broadcast plan and hand-over ───────────────────────────────────────────
-- Future reminders and the 21 shared readings. Nothing already due is ever planned.
create or replace function public.email_plan_broadcasts() returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;k integer;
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
 return n+k;
end $$;

-- True while a broadcast owns this email, so the original sender must wait.
-- Ownership lapses 45 minutes after the send time, in the database, so even a dead
-- worker can't hold an email back. After it is sent the original sender only finds people the broadcast missed.
create or replace function public.email_broadcast_owns(p_announcement uuid,p_day integer) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select broadcasts_enabled from public.email_runtime where singleton),false)
  and exists(select 1 from public.email_broadcasts b where b.status in('planned','sending') and b.send_at>now()-interval '45 minutes'
   and (b.announcement_id=p_announcement or b.day_no=p_day)
   -- If the original sender already started this one, let it finish its own retries.
   and not exists(select 1 from public.follow_circle_announcement_deliveries d where d.announcement_id=b.announcement_id)
   and not exists(select 1 from public.fast21_reading_deliveries d where d.day_no=b.day_no))
  or exists(select 1 from public.email_broadcasts b where b.status='dispatching' and (b.announcement_id=p_announcement or b.day_no=p_day))
$$;

-- Never claims an old broadcast, or one the original sender has already started.
create or replace function public.email_claim_broadcast() returns setof public.email_broadcasts
language sql security definer set search_path='' as $$
 update public.email_broadcasts b set lease_until=now()+interval '4 minutes',status=case when b.status='planned' then 'sending' else b.status end
 where b.key=(select x.key from public.email_broadcasts x where x.send_at<=now()
   and (x.status='dispatching' or (x.status in('planned','sending') and (select broadcasts_enabled from public.email_runtime where singleton)
     and x.send_at>now()-interval '35 minutes'
     and not exists(select 1 from public.follow_circle_announcement_deliveries d where d.announcement_id=x.announcement_id)
     and not exists(select 1 from public.fast21_reading_deliveries d where d.day_no=x.day_no)))
   and (x.lease_until is null or x.lease_until<=now()) order by x.send_at,x.key limit 1 for update skip locked)
 returning b.*
$$;

-- Marks the broadcast sent and writes the same per-person records the original
-- senders write, so nobody can be sent a second copy.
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

create or replace function public.follow_circle_claim_announcements(p_limit integer)
returns table(announcement_id uuid,recipient text,email text,display_name text,circle_id uuid,
 circle_name text,subject text,body text,button_label text,button_url text,token uuid)
language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
begin
 return query
 with people as (
  select a.id as aid,'u:'||m.user_id as rkey,m.joined_at as joined,a.send_at,a.created_at as a_created,
   a.welcome_until,lower(u.email) as addr
  from public.follow_circle_announcements a
  join public.follow_circles c on c.id=a.circle_id and c.closed_at is null
  join public.follow_circle_members m on m.circle_id=a.circle_id and m.email_announcements
  join auth.users u on u.id=m.user_id
  where a.active
   and not (a.send_at is null and exists(select 1 from public.follow_circle_guests g
     where g.circle_id=a.circle_id and g.email=lower(u.email) and g.status<>'pending'))
   and not exists(select 1 from public.follow_circle_guests g
     where g.circle_id=a.circle_id and g.email=lower(u.email) and g.status='stopped')
  union all
  select a.id,'g:'||g.id,g.confirmed_at,a.send_at,a.created_at,a.welcome_until,g.email
  from public.follow_circle_announcements a
  join public.follow_circles c on c.id=a.circle_id and c.closed_at is null
  join public.follow_circle_guests g on g.circle_id=a.circle_id and g.status='confirmed'
  where a.active and a.send_at is not null
   and not exists(select 1 from public.follow_circle_members m join auth.users u on u.id=m.user_id
     where m.circle_id=a.circle_id and lower(u.email)=g.email)
 ), due as (
  select p.aid,p.rkey,coalesce(p.send_at,p.joined) as due_at from people p
  where (
    (p.send_at is null and (p.welcome_until is null or now()<p.welcome_until)
      and p.joined>=p.a_created-interval '1 day')
    or (p.send_at<=now() and p.send_at>now()-interval '24 hours' and p.joined<=p.send_at)
   )
   and (p.send_at is null or not public.email_broadcast_owns(p.aid,null))
   -- One address, one copy, even if it was a guest at broadcast time and is a member now.
   and not exists(select 1 from public.email_broadcasts b join public.email_broadcast_recipients r on r.broadcast_key=b.key
    where b.announcement_id=p.aid and b.status='sent' and r.email=p.addr)
   -- Same for someone already emailed as a guest who has since joined with an account.
   and not exists(select 1 from public.follow_circle_announcement_deliveries d join public.follow_circle_guests g on d.recipient='g:'||g.id
    where d.announcement_id=p.aid and p.rkey like 'u:%' and g.email=p.addr and (d.status='sent' or d.retry_at>now()))
   and not exists(
    select 1 from public.follow_circle_announcement_deliveries d
    where d.announcement_id=p.aid and d.recipient=p.rkey
     and (d.status='sent' or d.retry_at>now() or d.attempts>=5))
  order by 3
  limit greatest(1,least(p_limit,200))
 ), claimed as (
  insert into public.follow_circle_announcement_deliveries as d(announcement_id,recipient,user_id,status,attempts,retry_at)
  select aid,rkey,case when rkey like 'u:%' then substr(rkey,3)::uuid end,'sending',1,now()+interval '10 minutes' from due
  on conflict on constraint follow_circle_announcement_deliveries_pkey do update
   set status='sending',attempts=d.attempts+1,retry_at=now()+interval '10 minutes'
   where d.status<>'sent' and d.retry_at<=now() and d.attempts<5
  returning d.announcement_id,d.recipient,d.token
 )
 select k.announcement_id,k.recipient,
  coalesce(u.email::text,g.email),coalesce(m.display_name,nullif(g.first_name,''),'friend'),
  c.id,c.name,a.subject,a.body,a.button_label,a.button_url,k.token
 from claimed k
 join public.follow_circle_announcements a on a.id=k.announcement_id
 join public.follow_circles c on c.id=a.circle_id
 left join public.follow_circle_members m on k.recipient like 'u:%' and m.circle_id=a.circle_id and m.user_id=substr(k.recipient,3)::uuid
 left join auth.users u on u.id=m.user_id
 left join public.follow_circle_guests g on k.recipient like 'g:%' and g.id=substr(k.recipient,3)::uuid
 where coalesce(u.email::text,g.email) is not null;
end;$$;

create or replace function public.fast21_reading_claim(p_now timestamptz default now(),p_limit integer default 12)
returns table(guest_id uuid,recipient text,day_no integer,token uuid)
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

-- ── Dashboard ──────────────────────────────────────────────────────────────
-- Signed-in people listed in email_ops_admins only. Addresses are masked.
create or replace function public.email_dashboard() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.email_ops_admins where user_id=auth.uid()) then
  raise exception 'Not allowed' using errcode='42501';
 end if;
 select jsonb_build_object(
  'budget',(select to_jsonb(b) from public.email_budget() b),
  'runtime',(select to_jsonb(r)-'provider_usage'-'singleton' from public.email_runtime r),
  'provider',(select provider_usage from public.email_runtime),
  'by_flow',(select coalesce(jsonb_object_agg(flow,n),'{}') from (select flow,count(*) n from public.email_messages where status='sent' and sent_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC' group by 1) x),
  'audiences',(select coalesce(jsonb_agg(jsonb_build_object('name',a.name,'eligible',(select count(*) from public.email_audience_people(a.key)),
    'synced',(select count(*) from public.email_contacts c where a.key=any(c.segments)))),'[]') from public.email_audiences a),
  'suppressed',(select count(*) from public.email_suppressions),
  'broadcasts',(select coalesce(jsonb_agg(to_jsonb(b)-'lease_until'-'announcement_id' order by b.send_at),'[]') from public.email_broadcasts b),
  'waiting',(select count(*) from public.email_messages where status in('queued','sending')),
  'problems',(select coalesce(jsonb_agg(x),'[]') from (select flow,status,left(recipient,1)||'***@'||split_part(recipient,'@',2) recipient,error_kind,last_error,next_at,created_at
    from public.email_messages where status in('queued','failed','expired') and created_at>now()-interval '30 days' order by created_at desc limit 50) x),
  'week',(select jsonb_build_object('sent',count(*) filter(where status='sent'),'failed',count(*) filter(where status in('failed','expired'))) from public.email_messages where created_at>now()-interval '7 days')
 ) into result;
 return result;
end $$;

do $$ declare f text; begin
 foreach f in array array['email_used_since(timestamptz)','email_budget()','email_allows(text)','email_reserve(text,text,text,text,jsonb,timestamptz)','email_still_wanted(text,text)','email_due(integer)',
  'email_finish(uuid,text,text,text,timestamptz)','sos_claim_due(integer)','sos_mark_failed(uuid,text)','email_suppressed(text,timestamptz)','email_audience_people(text)','email_apply_unsubscribe(text)',
  'follow_circle_announcements_opt_out(uuid)','email_plan_broadcasts()','email_broadcast_owns(uuid,integer)','email_claim_broadcast()','email_broadcast_done(text)',
  'follow_circle_claim_announcements(integer)','fast21_reading_claim(timestamptz,integer)','email_dashboard()'] loop
  execute format('revoke all on function public.%s from public,anon,authenticated',f);
  execute format('grant execute on function public.%s to service_role',f);
 end loop;
 grant execute on function public.email_dashboard() to authenticated;
end $$;
