-- Rollback for 03_block_bulk_delete.sql (schema only; no data involved).
begin;
drop trigger if exists block_bulk_person_delete on public.conversation_people;
drop trigger if exists block_bulk_person_delete on public.submitted_events;
drop trigger if exists block_bulk_person_delete on public.submitted_green_lights;
drop function if exists circles_private.block_bulk_person_delete();
commit;
