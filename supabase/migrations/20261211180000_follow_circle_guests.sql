-- Email-only participants ("guests") for a Circle's announcements, so people
-- can join a campaign such as the 21-day fast with just a name and email.
-- A guest gets scheduled reminders only after confirming their address (one
-- tap in the first email). Members and guests with the same email get one copy.
-- Deliveries now key on a recipient: 'u:<user id>' or 'g:<guest id>'.

create table if not exists public.follow_circle_guests(
 id uuid primary key default gen_random_uuid(),
 circle_id uuid not null references public.follow_circles(id) on delete cascade,
 email text not null check (email=lower(btrim(email)) and char_length(email) between 3 and 254),
 first_name text not null default '' check (char_length(first_name)<=60),
 way smallint not null default 1 check (way between 1 and 3),
 status text not null default 'pending' check (status in ('pending','confirmed','stopped')),
 confirm_token uuid not null default gen_random_uuid() unique,
 token uuid not null default gen_random_uuid() unique,
 created_at timestamptz not null default now(),
 requested_at timestamptz not null default now(),
 confirmed_at timestamptz,
 unique(circle_id,email)
);
alter table public.follow_circle_guests enable row level security;
revoke all on public.follow_circle_guests from public,anon,authenticated;
grant select,insert,update,delete on public.follow_circle_guests to service_role;

-- Deliveries: recipient key instead of user id.
alter table public.follow_circle_announcement_deliveries add column if not exists recipient text;
update public.follow_circle_announcement_deliveries set recipient='u:'||user_id where recipient is null;
alter table public.follow_circle_announcement_deliveries alter column recipient set not null;
alter table public.follow_circle_announcement_deliveries drop constraint if exists follow_circle_announcement_deliveries_pkey;
alter table public.follow_circle_announcement_deliveries alter column user_id drop not null;
alter table public.follow_circle_announcement_deliveries add primary key(announcement_id,recipient);

drop function if exists public.follow_circle_claim_announcements(integer);
drop function if exists public.follow_circle_finish_announcement(uuid,uuid,boolean,text);

create function public.follow_circle_claim_announcements(p_limit integer)
returns table(announcement_id uuid,recipient text,email text,display_name text,circle_id uuid,
 circle_name text,subject text,body text,button_label text,button_url text,token uuid)
language plpgsql security definer set search_path=''
as $$
#variable_conflict use_column
begin
 return query
 with people as (
  -- Members who want announcements.
  select a.id as aid,'u:'||m.user_id as rkey,m.joined_at as joined,a.send_at,a.created_at as a_created,
   a.welcome_until,lower(u.email) as addr
  from public.follow_circle_announcements a
  join public.follow_circles c on c.id=a.circle_id and c.closed_at is null
  join public.follow_circle_members m on m.circle_id=a.circle_id and m.email_announcements
  join auth.users u on u.id=m.user_id
  where a.active
   -- A member who first signed up by email already got the guide: no second welcome.
   and not (a.send_at is null and exists(select 1 from public.follow_circle_guests g
     where g.circle_id=a.circle_id and g.email=lower(u.email) and g.status<>'pending'))
  union all
  -- Confirmed guests: scheduled reminders only (their first email was the welcome),
  -- and never when the same address is already a member.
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

create function public.follow_circle_finish_announcement(
 p_announcement uuid,p_recipient text,p_sent boolean,p_error text default null)
returns void language sql security definer set search_path=''
as $$
 update public.follow_circle_announcement_deliveries
 set status=case when p_sent then 'sent' else 'failed' end,
  sent_at=case when p_sent then now() else null end,
  retry_at=case when p_sent then retry_at else now()+make_interval(mins=>least(120,attempts*15)) end,
  last_error=case when p_sent then null else left(p_error,300) end
 where announcement_id=p_announcement and recipient=p_recipient;
$$;

-- Opt-out from any announcement email (delivery token) or a guest's own token.
create or replace function public.follow_circle_announcements_opt_out(p_token uuid)
returns text language plpgsql security definer set search_path=''
as $$
declare v_circle uuid;v_recipient text;v_name text;
begin
 select a.circle_id,d.recipient into v_circle,v_recipient
 from public.follow_circle_announcement_deliveries d
 join public.follow_circle_announcements a on a.id=d.announcement_id
 where d.token=p_token;
 if not found then
  select g.circle_id,'g:'||g.id into v_circle,v_recipient from public.follow_circle_guests g where g.token=p_token;
  if not found then return null;end if;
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

revoke all on function public.follow_circle_claim_announcements(integer) from public,anon,authenticated;
revoke all on function public.follow_circle_finish_announcement(uuid,text,boolean,text) from public,anon,authenticated;
revoke all on function public.follow_circle_announcements_opt_out(uuid) from public,anon,authenticated;
grant execute on function public.follow_circle_claim_announcements(integer) to service_role;
grant execute on function public.follow_circle_finish_announcement(uuid,text,boolean,text) to service_role;
grant execute on function public.follow_circle_announcements_opt_out(uuid) to service_role;
