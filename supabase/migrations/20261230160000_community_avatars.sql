-- Optional photos are separate from account roles, email addresses and reading data.
-- Existing users have no avatar row until they explicitly save one.
create table if not exists public.community_avatars (
  user_id uuid primary key references auth.users(id) on delete cascade,
  image_data text not null check (
    length(image_data) between 40 and 88000 and
    image_data ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]+={0,2}$'
  ),
  share_in_circles boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.community_avatars enable row level security;
revoke all on public.community_avatars from public, anon;
grant select, insert, update, delete on public.community_avatars to authenticated;

-- Cross-member lookup must see both sides of a block, even though block RLS
-- intentionally lets users read only their own rows. Keep it in the existing
-- private schema. The caller cannot supply the viewer identity.
create or replace function circles_private.can_view_community_avatar(p_owner uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and (auth.uid() = p_owner or (
      exists (
        select 1 from public.follow_circle_members mine
        join public.follow_circle_members peer on peer.circle_id = mine.circle_id
        join public.follow_circles c on c.id = mine.circle_id and c.closed_at is null
        where mine.user_id = auth.uid() and peer.user_id = p_owner
      )
      and not exists (
        select 1 from public.follow_circle_blocks b
        where (b.user_id = auth.uid() and b.blocked_user_id = p_owner)
           or (b.user_id = p_owner and b.blocked_user_id = auth.uid())
      )
    ));
$$;
revoke all on function circles_private.can_view_community_avatar(uuid) from public, anon;
grant execute on function circles_private.can_view_community_avatar(uuid) to authenticated;

create policy community_avatars_read on public.community_avatars
for select to authenticated using (
  user_id = (select auth.uid()) or
  (share_in_circles and circles_private.can_view_community_avatar(user_id))
);
create policy community_avatars_insert on public.community_avatars
for insert to authenticated with check (user_id = (select auth.uid()));
create policy community_avatars_update on public.community_avatars
for update to authenticated using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
create policy community_avatars_delete on public.community_avatars
for delete to authenticated using (user_id = (select auth.uid()));
