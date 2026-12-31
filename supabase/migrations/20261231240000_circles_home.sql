-- Everything the Daily SOS page shows from your Circles, in one answer instead of
-- about 20 (the server is small, so every extra request is a wait).
-- Runs as the caller: the same row rules as asking for each part separately.
create function public.follow_circles_home(p_day integer,p_since timestamptz) returns jsonb
language sql stable security invoker set search_path='' as $$
 with sched as materialized (select * from public.follow_circle_schedule() with ordinality),
 ids as materialized (select circle_id from sched),
 people as materialized (select m.circle_id,m.user_id,m.display_name,m.role from public.follow_circle_members m where m.circle_id in(select circle_id from ids) limit 501),
 -- The day on screen, and the day your Circle is on (the page may move there).
 days as (select p_day d union select day_no from sched where is_primary),
 posts as materialized (
  select p.id,p.circle_id,p.author_id,p.body,p.created_at,p.updated_at,p.parent_id,p.reading_day,p.mentioned_user_ids,p.to_all_at
  from public.follow_circle_posts p where p.circle_id in(select circle_id from ids) and p.parent_id is null
   and (p.reading_day in(select d from days) or p.to_all_at>now()-interval '24 hours')
 ), feed as materialized (
  select d.d,x.* from days d cross join lateral (select * from posts where reading_day=d.d order by created_at desc,id desc limit 3) x
 ), top as materialized (select * from posts where to_all_at>now()-interval '24 hours' order by to_all_at desc limit 10),
 shown as materialized (select id from feed union select id from top),
 mine as materialized (
  select p.id,p.circle_id,p.author_id,p.body,p.created_at,p.reading_day from public.follow_circle_posts p
  where p.author_id=(select auth.uid()) and p.parent_id is null order by p.created_at desc limit 60)
 select jsonb_build_object(
  'circles',(select coalesce(jsonb_agg(to_jsonb(s)-'ordinality' order by s.ordinality),'[]') from sched s),
  -- A very large Circle asks for names the usual way.
  'members',(select case when count(*)<=500 then coalesce(jsonb_agg(to_jsonb(m)),'[]') end from people m),
  'feeds',(select jsonb_agg(jsonb_build_object('day',d.d,'count',(select count(*) from posts where reading_day=d.d),
    'posts',(select coalesce(jsonb_agg(to_jsonb(f)-'d'-'to_all_at' order by f.created_at desc,f.id desc),'[]') from feed f where f.d=d.d),
    'friends',(select coalesce(jsonb_agg(jsonb_build_object('author_id',x.author_id,'circle_id',x.circle_id) order by x.created_at desc),'[]')
      from (select * from posts where reading_day=d.d and author_id<>(select auth.uid()) order by created_at desc limit 100) x))) from days d),
  'top',(select coalesce(jsonb_agg(to_jsonb(t) order by t.to_all_at desc),'[]') from top t),
  'replies',(select coalesce(jsonb_agg(jsonb_build_array(r.parent_id,r.n)),'[]') from (select parent_id,count(*) n from public.follow_circle_posts where parent_id in(select id from shown) group by parent_id) r),
  'reactions',(select coalesce(jsonb_agg(jsonb_build_object('post_id',r.post_id,'user_id',r.user_id,'circle_id',r.circle_id) order by r.created_at,r.user_id),'[]') from public.follow_circle_reactions r where r.post_id in(select id from shown)),
  'activity',jsonb_build_object('mine',(select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at desc),'[]') from mine m),
   'replies',(select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]') from (select parent_id,circle_id,author_id,body,created_at from public.follow_circle_posts
     where parent_id in(select id from mine) and author_id<>(select auth.uid()) and created_at>p_since order by created_at desc limit 50) x),
   'hearts',(select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]') from (select post_id,circle_id,user_id,created_at from public.follow_circle_reactions r
     where post_id in(select id from mine) and user_id<>(select auth.uid()) and created_at>p_since
      and not exists(select 1 from public.follow_circle_blocks b where b.user_id=(select auth.uid()) and b.blocked_user_id=r.user_id) order by created_at desc limit 50) x)),
  'notifications',public.follow_circle_notifications_list(30,null))
$$;
revoke all on function public.follow_circles_home(integer,timestamptz) from public,anon,authenticated;
grant execute on function public.follow_circles_home(integer,timestamptz) to authenticated;
