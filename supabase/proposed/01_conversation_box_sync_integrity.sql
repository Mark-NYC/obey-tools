-- PROPOSED — NOT APPLIED. Review before running on production.
-- Conversation Box sync integrity (Phase 1, finding CB-1).
--
-- The app no longer deletes all of a user's rows before re-inserting them
-- (conversation-box.html pushToCloud: insert first, then delete only exact
-- old versions). That fix works on today's schema. This migration hardens the
-- tables so the same row can never be stored twice:
--   1. backs up the three tables;
--   2. removes rows that are EXACT copies of another row of the same user
--      (all columns equal) — no distinct data is removed;
--   3. adds unique indexes (NULLS NOT DISTINCT, Postgres 15+) so exact copies
--      cannot come back.
-- A person may still briefly have two DIFFERENT rows (old + new version)
-- during a save; the app relies on that, so (user_id, box_name, person_name)
-- is deliberately NOT made unique.
--
-- Risks: step 2 deletes rows; only exact duplicates, and the backup is kept.
-- If production has extra columns (id, created_at), "exact" is judged on the
-- columns the app uses; review the preflight output first.
-- Rollback: 01_conversation_box_sync_integrity_rollback.sql.

begin;

-- Preflight: what will be removed (review the counts).
create temp view _cb_dupes as
select 'conversation_people' t, count(*) - count(distinct (user_id, box_name, person_name, color, next_step, person_note, follow_up_date)) extra
  from public.conversation_people
union all
select 'submitted_events', count(*) - count(distinct (user_id, person_name, event_type)) from public.submitted_events
union all
select 'submitted_green_lights', count(*) - count(distinct (user_id, person_name)) from public.submitted_green_lights;
select * from _cb_dupes;

create schema if not exists circles_private;
create table circles_private.backup_20261209_conversation_people as select * from public.conversation_people;
create table circles_private.backup_20261209_submitted_events as select * from public.submitted_events;
create table circles_private.backup_20261209_submitted_green_lights as select * from public.submitted_green_lights;
revoke all on circles_private.backup_20261209_conversation_people,
              circles_private.backup_20261209_submitted_events,
              circles_private.backup_20261209_submitted_green_lights from public, anon, authenticated;

-- Keep the first physical copy of each exact duplicate.
delete from public.conversation_people a using public.conversation_people b
 where a.ctid > b.ctid and a.user_id = b.user_id
   and a.box_name = b.box_name and a.person_name = b.person_name
   and a.color is not distinct from b.color and a.next_step is not distinct from b.next_step
   and a.person_note is not distinct from b.person_note and a.follow_up_date is not distinct from b.follow_up_date;
delete from public.submitted_events a using public.submitted_events b
 where a.ctid > b.ctid and a.user_id = b.user_id and a.person_name = b.person_name and a.event_type = b.event_type;
delete from public.submitted_green_lights a using public.submitted_green_lights b
 where a.ctid > b.ctid and a.user_id = b.user_id and a.person_name = b.person_name;

create unique index if not exists conversation_people_exact_uniq on public.conversation_people
  (user_id, box_name, person_name, color, next_step, person_note, follow_up_date) nulls not distinct;
create unique index if not exists submitted_events_uniq on public.submitted_events (user_id, person_name, event_type);
create unique index if not exists submitted_green_lights_uniq on public.submitted_green_lights (user_id, person_name);

-- Every distinct row survived.
do $$ begin
  if (select count(distinct (user_id, box_name, person_name, color, next_step, person_note, follow_up_date)) from public.conversation_people)
     <> (select count(distinct (user_id, box_name, person_name, color, next_step, person_note, follow_up_date)) from circles_private.backup_20261209_conversation_people)
  then raise exception 'conversation_people: distinct rows changed'; end if;
  if (select count(distinct (user_id, person_name, event_type)) from public.submitted_events)
     <> (select count(distinct (user_id, person_name, event_type)) from circles_private.backup_20261209_submitted_events)
  then raise exception 'submitted_events: distinct rows changed'; end if;
  if (select count(distinct (user_id, person_name)) from public.submitted_green_lights)
     <> (select count(distinct (user_id, person_name)) from circles_private.backup_20261209_submitted_green_lights)
  then raise exception 'submitted_green_lights: distinct rows changed'; end if;
end $$;

commit;
