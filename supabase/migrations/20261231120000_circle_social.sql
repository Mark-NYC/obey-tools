-- Editing, reports with evidence, encouragement notifications, muting and phone
-- notifications for Circles. Nothing here sends email, and Circle reply, mention
-- and weekly digest emails stop: one-to-one email is limited per day (owner
-- decision 2026-12-30). Saved preferences are left alone.
drop trigger if exists follow_circle_queue_email on public.follow_circle_posts;
do $$ begin
 if to_regclass('cron.job') is not null then
  perform cron.unschedule(jobname) from cron.job where jobname in('circle-notify-immediate','circle-notify-weekly');
 end if;
end $$;

-- ── Notifications: more reasons, and several people can encourage one message ──
alter table public.follow_circle_notifications drop constraint follow_circle_notifications_kind_check;
alter table public.follow_circle_notifications add constraint follow_circle_notifications_kind_check
 check(kind in('mention','reply','thread','encourage','pray','report'));
alter table public.follow_circle_notifications drop constraint follow_circle_notifications_user_id_post_id_key;
alter table public.follow_circle_notifications add constraint follow_circle_notifications_once unique(user_id,post_id,actor_id,kind);
-- null: no phone to send to, or already sent.
alter table public.follow_circle_notifications add column push_due_at timestamptz;
create index follow_circle_notifications_push_idx on public.follow_circle_notifications(push_due_at) where push_due_at is not null;

-- Muted: only direct mentions (and, for stewards, reports) still notify.
alter table public.follow_circle_members add column notify_muted boolean not null default false;
grant update(notify_muted) on public.follow_circle_members to authenticated;

-- ── Phones ─────────────────────────────────────────────────────────────────
create table public.push_subscriptions(
 endpoint text primary key check(char_length(endpoint)<=1000 and endpoint ~ '^https://(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/'),
 user_id uuid not null references auth.users(id) on delete cascade,
 p256dh text not null check(p256dh ~ '^[A-Za-z0-9_-]{80,100}=*$'),
 auth text not null check(auth ~ '^[A-Za-z0-9_-]{20,30}=*$'),
 created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions(user_id);
-- The function creates the signing keys on its first run; nobody handles them.
create table public.circle_push_runtime(
 singleton boolean primary key default true check(singleton),
 secret text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
 public_key text,private_key text
);
insert into public.circle_push_runtime(singleton) values(true);
alter table public.push_subscriptions enable row level security;
alter table public.circle_push_runtime enable row level security;
revoke all on public.push_subscriptions,public.circle_push_runtime from public,anon,authenticated;
grant select,insert,update,delete on public.push_subscriptions,public.circle_push_runtime to service_role;

create function public.circle_push_key() returns text language sql stable security definer set search_path='' as
$$select public_key from public.circle_push_runtime where singleton and auth.uid() is not null$$;
create function public.circle_push_save(p_endpoint text,p_p256dh text,p_auth text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Sign in required';end if;
 insert into public.push_subscriptions(endpoint,user_id,p256dh,auth) values(p_endpoint,auth.uid(),p_p256dh,p_auth)
  on conflict(endpoint) do update set user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,created_at=now();
 delete from public.push_subscriptions where user_id=auth.uid() and endpoint not in(
  select endpoint from public.push_subscriptions where user_id=auth.uid() order by created_at desc limit 10);
end;$$;
create function public.circle_push_mine(p_endpoint text) returns boolean language sql stable security definer set search_path='' as
$$select exists(select 1 from public.push_subscriptions where endpoint=p_endpoint and user_id=auth.uid())$$;
create function public.circle_push_remove(p_endpoint text) returns void language sql security definer set search_path='' as
$$delete from public.push_subscriptions where endpoint=p_endpoint and user_id=auth.uid()$$;

-- One notification, with every rule in one place. Returns nothing; never blocks.
create function circles_private.notify(p_user uuid,p_circle uuid,p_post uuid,p_actor uuid,p_kind text) returns void
language plpgsql security definer set search_path='' as $$
begin
 insert into public.follow_circle_notifications(user_id,circle_id,post_id,actor_id,kind,push_due_at)
 select p_user,p_circle,p_post,p_actor,p_kind,case when exists(select 1 from public.push_subscriptions s where s.user_id=p_user) then now() end
 from public.follow_circle_members m where m.circle_id=p_circle and m.user_id=p_user and p_user<>p_actor
  and (not m.notify_muted or p_kind in('mention','report'))
  and (p_kind='report' or not exists(select 1 from public.follow_circle_blocks b where b.user_id=p_user and b.blocked_user_id=p_actor))
 on conflict do nothing;
end;$$;

create or replace function circles_private.queue_post_notifications() returns trigger language plpgsql
security definer set search_path='' as $$
declare r record;
begin
 for r in select distinct on(x.uid) x.uid,x.kind from (
   select unnest(new.mentioned_user_ids) uid,'mention' kind,1 rank
   union all select p.author_id,'reply',2 from public.follow_circle_posts p where tg_op='INSERT' and p.id=new.parent_id and p.circle_id=new.circle_id
   union all select p.author_id,'thread',3 from public.follow_circle_posts p where tg_op='INSERT' and new.parent_id is not null and p.parent_id=new.parent_id and p.circle_id=new.circle_id
  ) x order by x.uid,x.rank
 loop
  -- An edit notifies only people it newly tags.
  if tg_op='INSERT' or not r.uid=any(old.mentioned_user_ids) then
   perform circles_private.notify(r.uid,new.circle_id,new.id,new.author_id,r.kind);
  end if;
 end loop;
 -- Keeps the table small: anything the same people got over 90 days ago goes.
 delete from public.follow_circle_notifications o using public.follow_circle_notifications n
  where n.post_id=new.id and o.user_id=n.user_id and o.created_at<now()-interval '90 days';
 return new;
exception when others then
 raise warning 'Circle notification failed: %',sqlerrm;return new;
end;$$;
create trigger follow_circle_notify_edit after update of mentioned_user_ids on public.follow_circle_posts
 for each row execute function circles_private.queue_post_notifications();

-- "Encourage" and "Pray". Undoing it before it's read takes the notification back.
create function circles_private.queue_reaction_notification() returns trigger language plpgsql
security definer set search_path='' as $$
declare p public.follow_circle_posts%rowtype;
begin
 if tg_op='DELETE' then
  delete from public.follow_circle_notifications where post_id=old.post_id and actor_id=old.user_id and kind in('encourage','pray') and read_at is null;
  return old;
 end if;
 select * into p from public.follow_circle_posts where id=new.post_id;
 perform circles_private.notify(p.author_id,p.circle_id,p.id,new.user_id,case when p.kind='prayer' then 'pray' else 'encourage' end);
 return new;
exception when others then
 raise warning 'Circle notification failed: %',sqlerrm;return coalesce(new,old);
end;$$;
create trigger follow_circle_notify_reaction after insert or delete on public.follow_circle_reactions
 for each row execute function circles_private.queue_reaction_notification();

-- ── Editing ────────────────────────────────────────────────────────────────
grant update(mentioned_user_ids) on public.follow_circle_posts to authenticated;
-- updated_at later than created_at means "edited". Set here, never by the browser.
create function circles_private.stamp_edit() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at:=case when new.body is distinct from old.body then now() else old.updated_at end;return new;end;$$;
create trigger follow_circle_stamp_edit before update on public.follow_circle_posts
 for each row execute function circles_private.stamp_edit();

-- ── Reports keep what was said, even if it is edited or deleted afterwards ─────
alter table public.follow_circle_reports add column post_body text,add column post_author_id uuid references auth.users(id) on delete set null;
create function circles_private.report_evidence() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 new.post_body:=null;new.post_author_id:=null;
 select body,author_id into new.post_body,new.post_author_id from public.follow_circle_posts where id=new.post_id;
 return new;
end;$$;
create trigger follow_circle_report_evidence before insert on public.follow_circle_reports
 for each row execute function circles_private.report_evidence();
create function circles_private.queue_report_notification() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if new.post_id is not null then
  perform circles_private.notify(m.user_id,new.circle_id,new.post_id,new.reporter_id,'report')
   from public.follow_circle_members m where m.circle_id=new.circle_id and m.role='steward';
 end if;
 return new;
exception when others then
 raise warning 'Circle notification failed: %',sqlerrm;return new;
end;$$;
create trigger follow_circle_notify_report after insert on public.follow_circle_reports
 for each row execute function circles_private.queue_report_notification();

-- ── The list, now with grouping-aware counts. Who reported is never shown. ─────
create or replace function public.follow_circle_notifications_list(p_limit integer default 30,p_known text default null)
returns jsonb language sql stable security definer set search_path='' as $$
 with mine as (
  select n.*,c.name circle_name,a.display_name actor_name,p.body,p.parent_id
  from public.follow_circle_notifications n
  join public.follow_circle_members me on me.circle_id=n.circle_id and me.user_id=n.user_id
  join public.follow_circles c on c.id=n.circle_id and c.closed_at is null
  join public.follow_circle_posts p on p.id=n.post_id
  left join public.follow_circle_members a on a.circle_id=n.circle_id and a.user_id=n.actor_id
  where n.user_id=auth.uid() and n.created_at>now()-interval '60 days'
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

-- ── Sending to phones: called the moment something is due, no schedule needed ──
create function public.circle_push_claim() returns table(user_id uuid,kind text,actor text,circle text,circle_id uuid,root uuid,endpoint text,p256dh text,auth text)
language sql security definer set search_path='' as $$
 with due as (
  update public.follow_circle_notifications n set push_due_at=null
  where n.id in(select id from public.follow_circle_notifications where push_due_at is not null order by push_due_at limit 200 for update skip locked)
  returning n.*
 )
 select d.user_id,d.kind,coalesce(a.display_name,'Someone'),c.name,d.circle_id,coalesce(p.parent_id,p.id),s.endpoint,s.p256dh,s.auth
 from due d join public.follow_circles c on c.id=d.circle_id and c.closed_at is null
 join public.follow_circle_members me on me.circle_id=d.circle_id and me.user_id=d.user_id
 join public.follow_circle_posts p on p.id=d.post_id
 join public.push_subscriptions s on s.user_id=d.user_id
 left join public.follow_circle_members a on a.circle_id=d.circle_id and a.user_id=d.actor_id
 where d.read_at is null and d.created_at>now()-interval '1 hour'
$$;
create function circles_private.wake_push() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if exists(select 1 from fresh where push_due_at is not null) and to_regnamespace('net') is not null then
  execute $q$select net.http_post(url:='https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/circle-push',body:='{}'::jsonb,
   headers:=jsonb_build_object('Content-Type','application/json','x-circle-push-secret',(select secret from public.circle_push_runtime where singleton)),timeout_milliseconds:=20000)$q$;
 end if;
 return null;
exception when others then
 raise warning 'Phone notification failed: %',sqlerrm;return null;
end;$$;
create trigger follow_circle_wake_push after insert on public.follow_circle_notifications
 referencing new table as fresh for each statement execute function circles_private.wake_push();

do $$ declare f text; begin
 foreach f in array array['notify(uuid,uuid,uuid,uuid,text)','queue_reaction_notification()','stamp_edit()','report_evidence()','queue_report_notification()','wake_push()'] loop
  execute 'revoke all on function circles_private.'||f||' from public,anon,authenticated';end loop;
 foreach f in array array['circle_push_key()','circle_push_save(text,text,text)','circle_push_mine(text)','circle_push_remove(text)','circle_push_claim()'] loop
  execute 'revoke all on function public.'||f||' from public,anon,authenticated';
  execute 'grant execute on function public.'||f||' to '||case when f='circle_push_claim()' then 'service_role' else 'authenticated' end;end loop;
end $$;
