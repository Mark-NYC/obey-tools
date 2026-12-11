-- Audit fix: members could update every column of their own membership row,
-- including role (self-promotion to steward) and circle_id (moving into any
-- Circle without an invite). Posts could likewise be rewritten (circle, parent,
-- kind, dates). Limit what signed-in users can change to what the app edits;
-- everything else goes through the security-definer functions.
revoke update on public.follow_circle_members from authenticated;
grant update (display_name, progress_visible, share_conversations,
  email_replies, email_mentions, email_digest, email_announcements)
  on public.follow_circle_members to authenticated;

revoke update on public.follow_circle_posts from authenticated;
grant update (body, prayer_stage, updated_at) on public.follow_circle_posts to authenticated;

-- No policy allows these writes today; remove the unused grants as well.
revoke insert, delete on public.follow_circle_members from authenticated;
revoke insert, update, delete on public.follow_circles from authenticated;
revoke insert, update, delete on public.follow_circle_primary from authenticated;
revoke update on public.follow_circle_reactions, public.follow_circle_reports, public.follow_circle_blocks from authenticated;

-- Audit fix: a report checked the post through the reporter's own view of posts,
-- which hides people they blocked. Blocking someone then made reporting them
-- impossible. Check the post exists in the Circle directly instead.
create or replace function circles_private.post_in_circle(p_post uuid, p_circle uuid)
returns boolean language sql stable security definer set search_path='' as
$$select exists(select 1 from public.follow_circle_posts where id=p_post and circle_id=p_circle)$$;
revoke all on function circles_private.post_in_circle(uuid,uuid) from public;
grant execute on function circles_private.post_in_circle(uuid,uuid) to authenticated;
drop policy if exists reports_add on public.follow_circle_reports;
create policy reports_add on public.follow_circle_reports for insert to authenticated
 with check (reporter_id=(select auth.uid()) and circles_private.is_member(circle_id,(select auth.uid()))
  and (post_id is null or circles_private.post_in_circle(post_id,circle_id)));
