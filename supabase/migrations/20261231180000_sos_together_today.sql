-- "You and 11 others read Day 4 today." How many other people finished this
-- reading today (Eastern). A count only, never who. Null until at least five
-- people, the caller included, have finished it, so a small number never
-- reads as lonely and never points to anyone.
-- A finished day matches isComplete() in daily-sos-journey.js.
create or replace function public.sos_together_today(p_day integer)
returns integer
language sql stable security definer set search_path=''
as $$
 select case when count(*)>=4 then count(*)::integer end from (
  select 1 from public.sos_daily_progress s
  where s.day_no=p_day and p_day between 1 and 365
   and s.user_id is distinct from (select auth.uid())
  group by s.user_id
  having bool_or(s.field_name='read' and s.value='true')
   and bool_or(s.field_name='insight' and s.value='true')
   and bool_or(s.field_name='say' and length(trim(s.value))>0)
   and bool_or(s.field_name='obey' and length(trim(s.value))>0)
   and to_timestamp(max(s.revision_ms) filter(where s.field_name in('read','insight','say','obey'))/1000.0)
    between date_trunc('day',now(),'America/New_York') and now()+interval '1 hour') d
$$;
revoke all on function public.sos_together_today(integer) from public;
-- Guests see it too: it returns one number and nothing else.
grant execute on function public.sos_together_today(integer) to anon,authenticated,service_role;
