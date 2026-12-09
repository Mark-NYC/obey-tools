-- Rollback for 01_conversation_box_sync_integrity.sql: drop the indexes and
-- restore the exact pre-migration rows from the backup.
begin;
drop index if exists public.conversation_people_exact_uniq;
drop index if exists public.submitted_events_uniq;
drop index if exists public.submitted_green_lights_uniq;
delete from public.conversation_people;
insert into public.conversation_people select * from circles_private.backup_20261209_conversation_people;
delete from public.submitted_events;
insert into public.submitted_events select * from circles_private.backup_20261209_submitted_events;
delete from public.submitted_green_lights;
insert into public.submitted_green_lights select * from circles_private.backup_20261209_submitted_green_lights;
commit;
