\set ON_ERROR_STOP 1
create role anon; create role authenticated;
create table public.conversation_people(user_id uuid not null, person_name text not null, box_name text not null, color text, next_step text, person_note text, follow_up_date date);
create table public.submitted_events(user_id uuid, person_name text, event_type text);
create table public.submitted_green_lights(user_id uuid, person_name text);
insert into public.conversation_people values
 ('11111111-1111-1111-1111-111111111111','Ada','casual',null,null,'v1',null),
 ('11111111-1111-1111-1111-111111111111','Ada','casual',null,null,'v1',null),
 ('11111111-1111-1111-1111-111111111111','Ada','casual',null,null,'v2',null),
 ('11111111-1111-1111-1111-111111111111','Bo','meaningful',null,null,null,null),
 ('11111111-1111-1111-1111-111111111111','Bo','meaningful',null,null,null,null),
 ('22222222-2222-2222-2222-222222222222','Ada','casual',null,null,'v1',null);
insert into public.submitted_events values ('11111111-1111-1111-1111-111111111111','Ada','spiritual'),('11111111-1111-1111-1111-111111111111','Ada','spiritual');
insert into public.submitted_green_lights values ('11111111-1111-1111-1111-111111111111','Ada'),('11111111-1111-1111-1111-111111111111','Ada'),('11111111-1111-1111-1111-111111111111','Bo');
\i 01_conversation_box_sync_integrity.sql
select 'people', count(*) from public.conversation_people; -- expect 4
select 'events', count(*) from public.submitted_events;    -- expect 1
select 'lights', count(*) from public.submitted_green_lights; -- expect 2
do $$ begin
  if (select count(*) from public.conversation_people) <> 4 then raise exception 'people'; end if;
  begin insert into public.conversation_people values ('11111111-1111-1111-1111-111111111111','Bo','meaningful',null,null,null,null); raise exception 'dupe allowed';
  exception when unique_violation then null; end;
  -- old + new version of one person is still allowed (the app needs it mid-save)
  insert into public.conversation_people values ('11111111-1111-1111-1111-111111111111','Bo','meaningful',null,null,'new',null);
end $$;
\i 01_conversation_box_sync_integrity_rollback.sql
do $$ begin if (select count(*) from public.conversation_people) <> 6 or (select count(*) from public.submitted_green_lights) <> 3 then raise exception 'rollback'; end if; end $$;
select 'ALL OK';
