-- The faces beside "You and 11 others read Day 4 today": up to four people the
-- reader shares an open Circle with who finished this reading today (Eastern).
-- Only what Circle progress already shows them: members who leave progress
-- visible, with no block either way. Never strangers, never for guests.
create or replace function public.sos_together_faces(p_day integer)
returns table(user_id uuid,display_name text)
language sql stable security definer set search_path=''
as $$
 with friends as (
  select distinct on(m.user_id) m.user_id,m.display_name
  from public.follow_circle_members me
  join public.follow_circles c on c.id=me.circle_id and c.closed_at is null
  join public.follow_circle_members m on m.circle_id=me.circle_id and m.user_id<>me.user_id and m.progress_visible
  where me.user_id=(select auth.uid()) and p_day between 1 and 365
   and not exists(select 1 from public.follow_circle_blocks b
    where (b.user_id=me.user_id and b.blocked_user_id=m.user_id) or (b.user_id=m.user_id and b.blocked_user_id=me.user_id))
  order by m.user_id,m.joined_at)
 select f.user_id,f.display_name from friends f
 join public.sos_daily_progress s on s.user_id=f.user_id and s.day_no=p_day
 group by f.user_id,f.display_name
 having bool_or(s.field_name='read' and s.value='true')
  and bool_or(s.field_name='insight' and s.value='true')
  and bool_or(s.field_name='say' and length(trim(s.value))>0)
  and bool_or(s.field_name='obey' and length(trim(s.value))>0)
  and to_timestamp(max(s.revision_ms) filter(where s.field_name in('read','insight','say','obey'))/1000.0)
   between date_trunc('day',now(),'America/New_York') and now()+interval '1 hour'
 order by max(s.revision_ms) desc limit 4
$$;
revoke all on function public.sos_together_faces(integer) from public,anon;
grant execute on function public.sos_together_faces(integer) to authenticated,service_role;
