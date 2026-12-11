-- Scheduled Circle announcements: reminder emails a Circle's steward plans in
-- advance (for example the countdown to the 21-day fast), plus an optional
-- welcome sent once to each member after they join.
--
-- Recipients are Circle members only (signed-in accounts), never a public list.
-- Each member can turn these off in Circle settings or with the one-click link
-- in every email. Delivery is done by the follow-circle-announcements Edge
-- Function, which shares the Daily SOS scheduler secret and kill switch
-- (public.sos_email_runtime). Tables are service-role only.

alter table public.follow_circle_members
 add column if not exists email_announcements boolean not null default true;
grant update(email_announcements) on public.follow_circle_members to authenticated;

create table if not exists public.follow_circle_announcements(
 id uuid primary key default gen_random_uuid(),
 circle_id uuid not null references public.follow_circles(id) on delete cascade,
 slug text not null check (slug ~ '^[a-z0-9-]{1,60}$'),
 -- NULL send_at: a welcome, sent once to each member, until welcome_until.
 send_at timestamptz,
 welcome_until timestamptz,
 subject text not null check (char_length(subject) between 1 and 160),
 body text not null check (char_length(body) between 1 and 4000),
 button_label text not null default 'Open the Circle' check (char_length(button_label) between 1 and 40),
 button_url text not null check (button_url ~ '^https://obey\.tools/'),
 active boolean not null default true,
 created_at timestamptz not null default now(),
 unique(circle_id,slug)
);

create table if not exists public.follow_circle_announcement_deliveries(
 announcement_id uuid not null references public.follow_circle_announcements(id) on delete cascade,
 user_id uuid not null,
 status text not null default 'sending' check (status in ('sending','sent','failed')),
 attempts integer not null default 0,
 token uuid not null default gen_random_uuid() unique,
 retry_at timestamptz not null default now(),
 sent_at timestamptz,
 last_error text,
 primary key(announcement_id,user_id)
);

alter table public.follow_circle_announcements enable row level security;
alter table public.follow_circle_announcement_deliveries enable row level security;
revoke all on public.follow_circle_announcements from public,anon,authenticated;
revoke all on public.follow_circle_announcement_deliveries from public,anon,authenticated;

-- Claims up to p_limit due (announcement, member) pairs and returns what the
-- worker needs to send them. A claimed row is leased for 10 minutes; a worker
-- that dies mid-send is retried after that, and Resend idempotency keys stop
-- duplicates. Five attempts at most.
create or replace function public.follow_circle_claim_announcements(p_limit integer)
returns table(announcement_id uuid,user_id uuid,email text,display_name text,circle_id uuid,
 circle_name text,subject text,body text,button_label text,button_url text,token uuid)
language plpgsql security definer set search_path=''
as $$
#variable_conflict use_column
begin
 return query
 with due as (
  select a.id as aid,m.user_id as uid,coalesce(a.send_at,m.joined_at) as due_at
  from public.follow_circle_announcements a
  join public.follow_circles c on c.id=a.circle_id and c.closed_at is null
  join public.follow_circle_members m on m.circle_id=a.circle_id and m.email_announcements
  where a.active
   and (
    -- Welcome: anyone who joined while the welcome is running.
    (a.send_at is null and (a.welcome_until is null or now()<a.welcome_until)
      and m.joined_at>=a.created_at-interval '1 day')
    -- Scheduled: members who were in the Circle at send time. Stale reminders
    -- (scheduler down for over a day) are not sent late.
    or (a.send_at<=now() and a.send_at>now()-interval '24 hours' and m.joined_at<=a.send_at)
   )
   and not exists(
    select 1 from public.follow_circle_announcement_deliveries d
    where d.announcement_id=a.id and d.user_id=m.user_id
     and (d.status='sent' or d.retry_at>now() or d.attempts>=5))
  order by 3
  limit greatest(1,least(p_limit,200))
 ), claimed as (
  insert into public.follow_circle_announcement_deliveries as d(announcement_id,user_id,status,attempts,retry_at)
  select aid,uid,'sending',1,now()+interval '10 minutes' from due
  on conflict on constraint follow_circle_announcement_deliveries_pkey do update
   set status='sending',attempts=d.attempts+1,retry_at=now()+interval '10 minutes'
   where d.status<>'sent' and d.retry_at<=now() and d.attempts<5
  returning d.announcement_id,d.user_id,d.token
 )
 select k.announcement_id,k.user_id,u.email::text,m.display_name,c.id,c.name,
  a.subject,a.body,a.button_label,a.button_url,k.token
 from claimed k
 join public.follow_circle_announcements a on a.id=k.announcement_id
 join public.follow_circles c on c.id=a.circle_id
 join public.follow_circle_members m on m.circle_id=a.circle_id and m.user_id=k.user_id
 join auth.users u on u.id=k.user_id;
end;$$;

create or replace function public.follow_circle_finish_announcement(
 p_announcement uuid,p_user uuid,p_sent boolean,p_error text default null)
returns void language sql security definer set search_path=''
as $$
 update public.follow_circle_announcement_deliveries
 set status=case when p_sent then 'sent' else 'failed' end,
  sent_at=case when p_sent then now() else null end,
  retry_at=case when p_sent then retry_at else now()+make_interval(mins=>least(120,attempts*15)) end,
  last_error=case when p_sent then null else left(p_error,300) end
 where announcement_id=p_announcement and user_id=p_user;
$$;

-- One-click opt-out from the link in an email. Returns the Circle's name, or
-- NULL for an unknown token. Only turns these reminders off for that Circle.
create or replace function public.follow_circle_announcements_opt_out(p_token uuid)
returns text language plpgsql security definer set search_path=''
as $$
declare v_circle uuid;v_user uuid;v_name text;
begin
 select a.circle_id,d.user_id into v_circle,v_user
 from public.follow_circle_announcement_deliveries d
 join public.follow_circle_announcements a on a.id=d.announcement_id
 where d.token=p_token;
 if not found then return null;end if;
 update public.follow_circle_members set email_announcements=false
 where circle_id=v_circle and user_id=v_user;
 select name into v_name from public.follow_circles where id=v_circle;
 return v_name;
end;$$;

revoke all on function public.follow_circle_claim_announcements(integer) from public,anon,authenticated;
revoke all on function public.follow_circle_finish_announcement(uuid,uuid,boolean,text) from public,anon,authenticated;
revoke all on function public.follow_circle_announcements_opt_out(uuid) from public,anon,authenticated;
grant execute on function public.follow_circle_claim_announcements(integer) to service_role;
grant execute on function public.follow_circle_finish_announcement(uuid,uuid,boolean,text) to service_role;
grant execute on function public.follow_circle_announcements_opt_out(uuid) to service_role;
grant select,insert,update,delete on public.follow_circle_announcements to service_role;
grant select,insert,update,delete on public.follow_circle_announcement_deliveries to service_role;
