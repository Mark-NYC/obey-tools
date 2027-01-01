-- "Add your light" on the Daily SOS finish screen. A signed-in person in the
-- fast gives a ZIP; only its first three digits are kept (a region, never a
-- town). Saying yes here covers two things: their light on the Rise & Shine
-- map, and being counted among people reading in that region. Nobody can read
-- the table; the site only ever gets totals. Deleted with the account.
create table if not exists public.sos_map_regions(
 user_id uuid primary key references auth.users(id) on delete cascade,
 zip3 text not null check(zip3 ~ '^[0-9]{3}$'),
 created_at timestamptz not null default now()
);
alter table public.sos_map_regions enable row level security;
revoke all on public.sos_map_regions from public,anon,authenticated;
grant all on public.sos_map_regions to service_role;

-- ask: null (not in the fast, or already answered yes), 'zip' (needs a ZIP) or
-- 'known' (gave one at signup, so one tap is enough).
create or replace function public.my_map_light() returns text
language sql stable security definer set search_path=''
as $$
 with me as (select u.id,lower(u.email) email from auth.users u where u.id=(select auth.uid())),
 fast as (select '853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid id),
 g as (select g.zip3 from public.follow_circle_guests g,me,fast where g.circle_id=fast.id and g.email=me.email and g.status='confirmed')
 select case
  when exists(select 1 from public.sos_map_regions r,me where r.user_id=me.id) then null
  when exists(select 1 from g where zip3 is not null) then 'known'
  when exists(select 1 from g) or exists(select 1 from public.follow_circle_members m,me,fast where m.circle_id=fast.id and m.user_id=me.id) then 'zip'
 end
$$;

-- p_zip null uses the region given at signup. Returns whether it was saved.
create or replace function public.add_map_light(p_zip text) returns boolean
language plpgsql volatile security definer set search_path=''
as $$
declare v_zip3 text; v_ask text:=public.my_map_light();
begin
 if v_ask is null then return false; end if;
 if p_zip is null then
  select g.zip3 into v_zip3 from public.follow_circle_guests g join auth.users u on lower(u.email)=g.email
  where u.id=(select auth.uid()) and g.circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211' and g.status='confirmed';
 elsif btrim(p_zip) ~ '^[0-9]{5}(-?[0-9]{4})?$' then v_zip3:=left(btrim(p_zip),3);
 end if;
 if v_zip3 is null then return false; end if;
 insert into public.sos_map_regions(user_id,zip3) values((select auth.uid()),v_zip3) on conflict(user_id) do nothing;
 return true;
end $$;

create or replace function public.remove_map_light() returns void
language sql volatile security definer set search_path=''
as $$ delete from public.sos_map_regions where user_id=(select auth.uid()) $$;

revoke all on function public.my_map_light(),public.add_map_light(text),public.remove_map_light() from public,anon;
grant execute on function public.my_map_light(),public.add_map_light(text),public.remove_map_light() to authenticated;

-- Same total as before. Regions now also count Circle members who added a
-- light here; someone who is both a signup and a member is counted once.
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
 select jsonb_build_object(
  'count',(select count(*) from lit),
  'regions',coalesce((select jsonb_object_agg(zip3,n) from (select zip3,count(*) n from lit where zip3 is not null group by zip3) x),'{}'::jsonb))
$$;
revoke all on function public.follow_circle_campaign_lights(uuid) from public,anon,authenticated;
grant execute on function public.follow_circle_campaign_lights(uuid) to service_role;
