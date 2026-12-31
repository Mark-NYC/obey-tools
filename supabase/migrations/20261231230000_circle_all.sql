-- "@all": a Circle's leader writes to everyone. The message sits at the top of the
-- Daily SOS chat on every reading day for 24 hours, or until a leader takes it down
-- (owner decision 2026-12-31). Everyone is notified on screen and on their phone,
-- never by email. People who muted the Circle see the message but are not notified.
alter table public.follow_circle_posts add column to_all_at timestamptz;
create index follow_circle_posts_to_all_idx on public.follow_circle_posts(circle_id,to_all_at) where to_all_at is not null;

alter table public.follow_circle_notifications drop constraint follow_circle_notifications_kind_check;
alter table public.follow_circle_notifications add constraint follow_circle_notifications_kind_check
 check(kind in('mention','reply','thread','encourage','pray','report','all'));

create function circles_private.says_all(p_body text) returns boolean language sql immutable set search_path='' as
$$select p_body ~* '(^|[^[:alnum:]_])@all($|[^[:alnum:]_])'$$;

-- Decided here whatever the browser sends. From anyone else "@all" is just text.
create function circles_private.mark_all() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.body is not distinct from old.body then return new;end if; -- taking it down
 if new.parent_id is not null or new.kind<>'post' or not circles_private.says_all(new.body) then new.to_all_at:=null;return new;end if;
 if tg_op='UPDATE' and circles_private.says_all(old.body) then new.to_all_at:=old.to_all_at;return new;end if;
 new.to_all_at:=case when circles_private.is_steward(new.circle_id,new.author_id) then now() end;
 return new;
end;$$;
create trigger follow_circle_mark_all before insert or update of body,to_all_at on public.follow_circle_posts
 for each row execute function circles_private.mark_all();

create function public.follow_circle_take_down(p_post uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.follow_circle_posts set to_all_at=null where id=p_post and circles_private.is_steward(circle_id,auth.uid());
 if not found then raise exception 'Only a Circle’s leader can do that';end if;
end;$$;

create or replace function circles_private.queue_post_notifications() returns trigger language plpgsql
security definer set search_path='' as $$
declare r record;
begin
 for r in select distinct on(x.uid) x.uid,x.kind from (
   select unnest(new.mentioned_user_ids) uid,'mention' kind,1 rank
   union all select p.author_id,'reply',2 from public.follow_circle_posts p where tg_op='INSERT' and p.id=new.parent_id and p.circle_id=new.circle_id
   union all select p.author_id,'thread',3 from public.follow_circle_posts p where tg_op='INSERT' and new.parent_id is not null and p.parent_id=new.parent_id and p.circle_id=new.circle_id
   union all select m.user_id,'all',4 from public.follow_circle_members m where new.to_all_at is not null and m.circle_id=new.circle_id
    and (tg_op='INSERT' or old.to_all_at is null)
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

revoke all on function circles_private.says_all(text) from public,anon,authenticated;
revoke all on function circles_private.mark_all() from public,anon,authenticated;
revoke all on function public.follow_circle_take_down(uuid) from public,anon,authenticated;
grant execute on function public.follow_circle_take_down(uuid) to authenticated;
