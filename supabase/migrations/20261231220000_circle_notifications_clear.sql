-- "Clear" in the notifications list. Rows stay (hidden), so clearing never makes
-- an old encouragement or mention notify again.
alter table public.follow_circle_notifications add column cleared_at timestamptz;

create or replace function public.follow_circle_notifications_list(p_limit integer default 30,p_known text default null)
returns jsonb language sql stable security definer set search_path='' as $$
 with mine as (
  select n.*,c.name circle_name,a.display_name actor_name,p.body,p.parent_id
  from public.follow_circle_notifications n
  join public.follow_circle_members me on me.circle_id=n.circle_id and me.user_id=n.user_id
  join public.follow_circles c on c.id=n.circle_id and c.closed_at is null
  join public.follow_circle_posts p on p.id=n.post_id
  left join public.follow_circle_members a on a.circle_id=n.circle_id and a.user_id=n.actor_id
  where n.user_id=auth.uid() and n.created_at>now()-interval '60 days' and n.cleared_at is null
   and (n.kind='report' and me.role='steward' or n.kind<>'report' and not exists(select 1 from public.follow_circle_blocks b where b.user_id=n.user_id and b.blocked_user_id=n.actor_id))
 ), now_at as (
  select md5(coalesce(string_agg(id::text||(read_at is null)||(seen_at is null),',' order by created_at,id),'')||exists(select 1 from public.follow_circle_members where user_id=auth.uid())) stamp from mine
 )
 select case when stamp=p_known then jsonb_build_object('same',true) else jsonb_build_object('stamp',stamp,
  'member',exists(select 1 from public.follow_circle_members where user_id=auth.uid()),
  'unread',(select count(distinct case when kind in('encourage','pray') then post_id else id end) from mine where read_at is null),
  'items',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'circle_id',x.circle_id,'circle',x.circle_name,
    'actor_id',case when x.kind<>'report' then x.actor_id end,'actor',case when x.kind='report' then 'A message' else coalesce(x.actor_name,'Someone') end,
    'snippet',left(x.body,140),'root',coalesce(x.parent_id,x.post_id),'post',x.post_id,
    'at',x.created_at,'seen',x.seen_at is not null,'read',x.read_at is not null) order by x.created_at desc),'[]')
   from (select * from mine order by created_at desc limit least(greatest(p_limit,1),50)) x)) end from now_at
$$;

-- Clears your own, up to the newest one you were looking at.
create function public.follow_circle_notifications_clear(p_before timestamptz) returns void
language sql security definer set search_path='' as $$
 update public.follow_circle_notifications set cleared_at=now(),read_at=coalesce(read_at,now()),seen_at=coalesce(seen_at,now()),push_due_at=null
 where user_id=auth.uid() and cleared_at is null and created_at<=p_before
$$;
revoke all on function public.follow_circle_notifications_clear(timestamptz) from public,anon,authenticated;
grant execute on function public.follow_circle_notifications_clear(timestamptz) to authenticated;
