-- Rollback for 04_conversation_box_transactional_sync.sql.
-- Restores direct client writes (the pre-04 behaviour) and removes cb_sync.
-- Keeps record_id/rev/updated_at (harmless to every client) and keeps
-- conversation_people_removed (it holds people users removed; deleting it
-- would destroy data). Roll the website back first: the Phase 1 client
-- syncs only through cb_sync.
-- Re-grant only what audit query 3 showed before 04 (normally all three).
begin;
drop function if exists public.cb_sync(jsonb, jsonb);
grant insert, update, delete on public.conversation_people,
  public.submitted_events, public.submitted_green_lights to authenticated;
commit;
