-- On-screen Circle notifications: mentions, replies to your post, and replies
-- in a conversation you took part in. Additive. Emails are unchanged.
create table public.follow_circle_notifications(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 circle_id uuid not null references public.follow_circles(id) on delete cascade,
 post_id uuid not null references public.follow_circle_posts(id) on delete cascade,
 actor_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in('mention','reply','thread')),
 created_at timestamptz not null default now(),
 seen_at timestamptz, -- popped up on screen once
 read_at timestamptz, -- opened, or the list was opened
 unique(user_id,post_id) -- one per message, however many reasons there are
);
create index follow_circle_notifications_recent_idx on public.follow_circle_notifications(user_id,created_at desc);
create index follow_circle_notifications_post_idx on public.follow_circle_notifications(post_id);
-- Browser access is only through the two functions below.
alter table public.follow_circle_notifications enable row level security;
revoke all on public.follow_circle_notifications from public,anon,authenticated;
grant select,insert,update,delete on public.follow_circle_notifications to service_role;

create function circles_private.queue_post_notifications() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 insert into public.follow_circle_notifications(user_id,circle_id,post_id,actor_id,kind)
 select distinct on(x.uid) x.uid,new.circle_id,new.id,new.author_id,x.kind
 from (
  select unnest(new.mentioned_user_ids) uid,'mention' kind,1 rank
  union all select p.author_id,'reply',2 from public.follow_circle_posts p where p.id=new.parent_id and p.circle_id=new.circle_id
  union all select p.author_id,'thread',3 from public.follow_circle_posts p where new.parent_id is not null and p.parent_id=new.parent_id and p.circle_id=new.circle_id
 ) x
 join public.follow_circle_members m on m.circle_id=new.circle_id and m.user_id=x.uid
 where x.uid<>new.author_id
  and not exists(select 1 from public.follow_circle_blocks b where b.user_id=x.uid and b.blocked_user_id=new.author_id)
 order by x.uid,x.rank
 on conflict do nothing;
 -- Keeps the table small: anything the same people got over 90 days ago goes.
 delete from public.follow_circle_notifications o using public.follow_circle_notifications n
  where n.post_id=new.id and o.user_id=n.user_id and o.created_at<now()-interval '90 days';
 return new;
exception when others then
 -- A notification must never stop someone's message from posting.
 raise warning 'Circle notification failed: %',sqlerrm;
 return new;
end;$$;
create trigger follow_circle_queue_notifications after insert on public.follow_circle_posts
 for each row execute function circles_private.queue_post_notifications();

-- p_known is the stamp from the last answer: if nothing changed, only {same:true}
-- comes back, so an open page costs almost nothing.
-- Yours only, and only from Circles you're still in and people you haven't hidden.
create function public.follow_circle_notifications_list(p_limit integer default 30,p_known text default null)
returns jsonb language sql stable security definer set search_path='' as $$
 with mine as (
  select n.*,c.name circle_name,a.display_name actor_name,p.body,p.parent_id,p.reading_day
  from public.follow_circle_notifications n
  join public.follow_circle_members me on me.circle_id=n.circle_id and me.user_id=n.user_id
  join public.follow_circles c on c.id=n.circle_id and c.closed_at is null
  join public.follow_circle_posts p on p.id=n.post_id
  left join public.follow_circle_members a on a.circle_id=n.circle_id and a.user_id=n.actor_id
  where n.user_id=auth.uid() and n.created_at>now()-interval '60 days'
   and not exists(select 1 from public.follow_circle_blocks b where b.user_id=n.user_id and b.blocked_user_id=n.actor_id)
 ), now_at as (
  select md5(coalesce(string_agg(id::text||(read_at is null)||(seen_at is null),',' order by created_at,id),'')||exists(select 1 from public.follow_circle_members where user_id=auth.uid())) stamp from mine
 )
 select case when stamp=p_known then jsonb_build_object('same',true) else jsonb_build_object('stamp',stamp,
  'member',exists(select 1 from public.follow_circle_members where user_id=auth.uid()),
  'unread',(select count(*) from mine where read_at is null),
  'items',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'circle_id',x.circle_id,'circle',x.circle_name,
    'actor_id',x.actor_id,'actor',coalesce(x.actor_name,'Someone'),'snippet',left(x.body,140),'root',coalesce(x.parent_id,x.post_id),
    'at',x.created_at,'seen',x.seen_at is not null,'read',x.read_at is not null) order by x.created_at desc),'[]')
   from (select * from mine order by created_at desc limit least(greatest(p_limit,1),50)) x)) end from now_at
$$;
-- p_ids null means all. p_read false records only that it popped up on screen.
create function public.follow_circle_notifications_mark(p_ids uuid[] default null,p_read boolean default true)
returns void language sql security definer set search_path='' as $$
 update public.follow_circle_notifications set seen_at=coalesce(seen_at,now()),read_at=case when p_read then coalesce(read_at,now()) else read_at end
 where user_id=auth.uid() and read_at is null and (p_ids is null or id=any(p_ids))
$$;
revoke all on function circles_private.queue_post_notifications() from public;
revoke all on function public.follow_circle_notifications_list(integer,text),public.follow_circle_notifications_mark(uuid[],boolean) from public,anon;
grant execute on function public.follow_circle_notifications_list(integer,text),public.follow_circle_notifications_mark(uuid[],boolean) to authenticated;
