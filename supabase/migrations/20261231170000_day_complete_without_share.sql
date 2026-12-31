-- A day is complete once it is read and has a Say and an Obey. Share is optional,
-- matching isComplete() in daily-sos-journey.js.
create or replace function public.follow_circle_progress(p_circle uuid,p_limit integer default 20,p_offset integer default 0)
returns table(user_id uuid,display_name text,current_day integer,completed_days integer,current_day_done boolean)
language plpgsql stable security definer set search_path=''
as $$
begin
 if not circles_private.is_member(p_circle,auth.uid()) then raise exception 'Not permitted';end if;
 return query
 select m.user_id,m.display_name,
  greatest(1,least(365,coalesce((select max(value::int) from public.sos_daily_progress s
   where s.user_id=m.user_id and s.field_name='cursor' and s.value ~ '^[0-9]{1,3}$'),1))) as current_day,
  (select count(*)::integer from
   (select day_no from public.sos_daily_progress s where s.user_id=m.user_id
    group by day_no having count(*) filter(where field_name='read' and value='true')>0
    and count(*) filter(where field_name='insight' and value='true')>0
    and count(*) filter(where field_name='say' and length(trim(value))>0)>0
    and count(*) filter(where field_name='obey' and length(trim(value))>0)>0) d) as completed_days
 ,
  exists(select 1 from (select
    count(*) filter(where field_name='read' and value='true')>0
    and count(*) filter(where field_name='insight' and value='true')>0
    and count(*) filter(where field_name='say' and length(trim(value))>0)>0
    and count(*) filter(where field_name='obey' and length(trim(value))>0)>0 as finished
    from public.sos_daily_progress s
    where s.user_id=m.user_id and s.day_no=greatest(1,least(365,coalesce(
    (select max(value::int) from public.sos_daily_progress cur where cur.user_id=m.user_id and cur.field_name='cursor' and cur.value ~ '^[0-9]{1,3}$'),1)))) x
  where x.finished) as current_day_done
 from (select * from public.follow_circle_members where circle_id=p_circle
 order by joined_at,user_id limit least(greatest(p_limit,1),100) offset greatest(p_offset,0)) m
 where m.progress_visible=true order by m.joined_at,m.user_id;
end;$$;
