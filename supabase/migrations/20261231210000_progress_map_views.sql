-- 1. Totals behind the Everyone / Following / Fishing views on the progress map.
-- Regions come only from people who said yes on the finish screen
-- (sos_map_regions), and only where at least 3 of them read in the period, so
-- a region can never point at one person.
create or replace function public.map_following(p_days integer) returns jsonb
language sql stable security definer set search_path=''
as $$
 with since as (select case when coalesce(p_days,0)>0 then now()-make_interval(days=>least(p_days,3650)) else '-infinity'::timestamptz end t),
 readers as (select distinct s.user_id from public.sos_daily_progress s,since where s.saved_at>=since.t),
 fishers as (select distinct e.user_id from public.conversation_events e,since
  where e.created_at>=since.t and e.user_id is not null and public.progress_visible(e.network_id))
 select case when (select auth.uid()) is null then null else jsonb_build_object(
  'people',(select count(*) from readers),
  'fishing',(select count(*) from fishers),
  'engaged',(select count(*) from (select user_id from readers union select user_id from fishers) x),
  'regions',coalesce((select jsonb_object_agg(zip3,n) from (
    select r.zip3,count(*) n from public.sos_map_regions r join readers using(user_id) group by r.zip3 having count(*)>=3) y),'{}'::jsonb)) end
$$;
revoke all on function public.map_following(integer) from public,anon;
grant execute on function public.map_following(integer) to authenticated;

-- 2. Keep each year's lights. Until a fast is saved the map is live; once it is
-- saved it never dims, whoever leaves later. Totals per region only.
create table if not exists public.fast_light_archives(
 circle_id uuid primary key,
 lights jsonb not null,
 saved_at timestamptz not null default now()
);
alter table public.fast_light_archives enable row level security;
revoke all on public.fast_light_archives from public,anon,authenticated;
grant all on public.fast_light_archives to service_role;

create or replace function public.follow_circle_campaign_lights(p_circle uuid)
returns jsonb language sql stable security definer set search_path=''
as $$
 with guests as (
  select g.email,g.zip3 from public.follow_circle_guests g where g.circle_id=p_circle and g.status='confirmed'),
 members as (
  select lower(u.email) email,r.zip3 from public.follow_circle_members m join auth.users u on u.id=m.user_id
  left join public.sos_map_regions r on r.user_id=m.user_id where m.circle_id=p_circle),
 readers as (
  select lower(u.email) email,r.zip3 from public.sos_map_regions r join auth.users u on u.id=r.user_id),
 lit as (
  select coalesce(r.zip3,g.zip3) zip3 from guests g left join readers r on r.email=g.email
  union all
  select m.zip3 from members m where not exists(select 1 from guests g where g.email=m.email))
 select coalesce((select a.lights from public.fast_light_archives a where a.circle_id=p_circle),jsonb_build_object(
  'count',(select count(*) from lit),
  'regions',coalesce((select jsonb_object_agg(zip3,n) from (select zip3,count(*) n from lit where zip3 is not null group by zip3) x),'{}'::jsonb)))
$$;
revoke all on function public.follow_circle_campaign_lights(uuid) from public,anon,authenticated;
grant execute on function public.follow_circle_campaign_lights(uuid) to service_role;

-- Midnight Eastern as January 21 ends. The job fires every January 22, but
-- "do nothing" means a saved fast is never overwritten.
do $$begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('save-rise-and-shine-2027-lights','0 5 22 1 *',
   $job$insert into public.fast_light_archives(circle_id,lights) select c,public.follow_circle_campaign_lights(c) from (values('853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid)) v(c) on conflict do nothing$job$);
 end if;
end$$;
