-- Lights on the Rise & Shine map: one per confirmed signup who shared a ZIP.
-- Only the first three digits of a ZIP are kept (a region of tens of
-- thousands of people or more); the full ZIP is never stored. The public
-- summary gives counts per region and a total, never names or emails.

alter table public.follow_circle_guests
 add column if not exists zip3 text check (zip3 ~ '^[0-9]{3}$');

create or replace function public.follow_circle_campaign_lights(p_circle uuid)
returns jsonb language sql stable security definer set search_path=''
as $$
 select jsonb_build_object(
  -- People who said yes: confirmed email signups, plus Circle members who
  -- did not also sign up by email.
  'count',(select count(*) from public.follow_circle_guests g where g.circle_id=p_circle and g.status='confirmed')
   +(select count(*) from public.follow_circle_members m join auth.users u on u.id=m.user_id
     where m.circle_id=p_circle and not exists(select 1 from public.follow_circle_guests g
       where g.circle_id=p_circle and g.status='confirmed' and g.email=lower(u.email))),
  'regions',coalesce((select jsonb_object_agg(zip3,n) from (
    select zip3,count(*) n from public.follow_circle_guests
    where circle_id=p_circle and status='confirmed' and zip3 is not null group by zip3) r),'{}'::jsonb))
$$;
revoke all on function public.follow_circle_campaign_lights(uuid) from public,anon,authenticated;
grant execute on function public.follow_circle_campaign_lights(uuid) to service_role;
