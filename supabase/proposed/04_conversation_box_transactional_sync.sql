-- PROPOSED — NOT APPLIED. Needs independent review before production.
-- Conversation Box: stable record identifiers + transactional server-side sync.
--
-- Replaces the withdrawn proposals 01 (duplicate cleanup) and 03 (bulk-delete
-- guard) and the client's row-matching deletes. After this migration:
--
--   * every Conversation Box person row has a stable id (record_id) and a
--     revision (rev). Existing rows get an id; NO existing row is changed,
--     merged or removed;
--   * clients can no longer INSERT, UPDATE or DELETE conversation_people,
--     submitted_events or submitted_green_lights directly. Older app builds
--     (TestFlight build 3, stale website tabs) save by deleting everything
--     first: that delete is now refused, for every account size, before they
--     insert anything. They can still read;
--   * the only write path is public.cb_sync(), for signed-in users, which
--     applies one save in ONE transaction:
--       - each change names a record id and the revision it was based on;
--         if the record changed meanwhile (another device), nothing is
--         overwritten: the current version is returned as a conflict;
--       - removing a person moves the row to conversation_people_removed
--         (kept, owner-readable), never destroys it;
--       - retrying after a lost reply is a no-op (same content = success),
--         so interrupted connections cannot duplicate or lose records;
--       - a user can only ever touch their own rows;
--   * account deletion is unaffected (runs as the function owner; the removed
--     table cascades with auth.users).
--
-- Order: apply BEFORE merging the website change that calls cb_sync (until
-- then older clients just cannot upload; nothing is lost). See README.md.
-- Rollback: 04_conversation_box_transactional_sync_rollback.sql.
-- Local test: scripts/cb-transactional-sync-test.sql (and the browser e2e
-- scripts/e2e/conversation-box-sync.e2e.mjs against real Postgres).

begin;

-- 0. Preflight: refuse to run against an unexpected shape.
do $$
declare t text;
begin
  foreach t in array array['conversation_people', 'submitted_events', 'submitted_green_lights'] loop
    if to_regclass('public.' || t) is null then raise exception 'missing table public.%', t; end if;
  end loop;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'conversation_people'
                and column_name = 'record_id' and data_type <> 'uuid') then
    raise exception 'conversation_people.record_id exists with an unexpected type';
  end if;
  -- The function compares and stores follow_up_date as a date (audit query 6).
  if (select data_type from information_schema.columns where table_schema = 'public'
        and table_name = 'conversation_people' and column_name = 'follow_up_date') is distinct from 'date' then
    raise exception 'conversation_people.follow_up_date is not a date column: review before applying';
  end if;
end $$;

-- 1. Backup copies (kept until sign-off; not readable by clients).
create schema if not exists circles_private;
create table if not exists circles_private.backup_cb_sync_conversation_people as table public.conversation_people;
create table if not exists circles_private.backup_cb_sync_submitted_events as table public.submitted_events;
create table if not exists circles_private.backup_cb_sync_submitted_green_lights as table public.submitted_green_lights;
revoke all on circles_private.backup_cb_sync_conversation_people,
              circles_private.backup_cb_sync_submitted_events,
              circles_private.backup_cb_sync_submitted_green_lights from public, anon, authenticated;

-- 2. Stable ids and revisions (additive; every existing row gets its own id).
alter table public.conversation_people add column if not exists record_id uuid default gen_random_uuid();
update public.conversation_people set record_id = gen_random_uuid() where record_id is null;
alter table public.conversation_people alter column record_id set not null;
alter table public.conversation_people add column if not exists rev bigint not null default 1;
alter table public.conversation_people add column if not exists updated_at timestamptz not null default now();
create unique index if not exists conversation_people_record_id_key on public.conversation_people (record_id);
create index if not exists conversation_people_user_id_idx on public.conversation_people (user_id);

-- 3. Removed people are kept here, not destroyed.
create table if not exists public.conversation_people_removed (
  record_id  uuid primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  rev        bigint not null,
  removed_at timestamptz not null default now(),
  person     jsonb not null
);
alter table public.conversation_people_removed enable row level security;
drop policy if exists removed_own_read on public.conversation_people_removed;
create policy removed_own_read on public.conversation_people_removed for select to authenticated
  using (user_id = auth.uid());
revoke all on public.conversation_people_removed from public, anon, authenticated;
grant select on public.conversation_people_removed to authenticated;

-- 4. No direct client writes. Reads are unchanged.
revoke insert, update, delete, truncate on public.conversation_people,
  public.submitted_events, public.submitted_green_lights from public, anon, authenticated;

-- 5. Helpers.
create or replace function circles_private.cb_date(v text)
returns date language plpgsql immutable set search_path = '' as $$
begin
  if v is null or v = '' then return null; end if;
  if v !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad date'; end if;
  return v::date;
end $$;
revoke all on function circles_private.cb_date(text) from public, anon, authenticated;

create or replace function circles_private.cb_person(r public.conversation_people)
returns jsonb language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'record_id', r.record_id, 'rev', r.rev, 'box_name', r.box_name, 'person_name', r.person_name,
    'color', r.color, 'next_step', r.next_step, 'person_note', r.person_note,
    'follow_up_date', r.follow_up_date, 'updated_at', r.updated_at)
$$;
revoke all on function circles_private.cb_person(public.conversation_people) from public, anon, authenticated;

-- 6. The sync function.
-- p_people: [{ id, base_rev, delete?, box_name, person_name, color, next_step,
--              person_note, follow_up_date }]
-- p_marks:  { events_add: [{person_name, event_type}], events_remove: [...],
--             lights_add: [{person_name}], lights_remove: [...] }
-- Returns:  { people: [{ id, status: ok|conflict|removed|invalid, rev?, server? }] }
create or replace function public.cb_sync(p_people jsonb default '[]'::jsonb, p_marks jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  op jsonb; cur public.conversation_people%rowtype;
  v_id uuid; v_base bigint; v_del boolean; v_box text; v_name text; v_color text; v_next text;
  v_note text; v_date date; v_ok boolean;
  results jsonb := '[]'::jsonb;
  m jsonb;
begin
  if uid is null then raise exception 'Sign in to sync' using errcode = '28000'; end if;
  if pg_catalog.jsonb_typeof(p_people) is distinct from 'array' or pg_catalog.jsonb_array_length(p_people) > 5000
     or pg_catalog.jsonb_typeof(p_marks) is distinct from 'object' then
    raise exception 'Invalid sync request' using errcode = '22023';
  end if;
  -- One sync at a time per account: two devices' saves are applied in order.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cb_sync:' || uid::text, 0));

  for op in select value from pg_catalog.jsonb_array_elements(p_people) loop
    -- Validate; an invalid change is reported, never applied, and never
    -- blocks the rest of the save.
    v_ok := true;
    begin
      v_id   := (op->>'id')::uuid;
      v_base := (op->>'base_rev')::bigint;
      v_del  := coalesce((op->>'delete')::boolean, false);
      if not v_del then
        v_box  := op->>'box_name';
        v_name := pg_catalog.btrim(op->>'person_name');
        v_color := nullif(op->>'color', '');
        v_next := nullif(op->>'next_step', '');
        v_note := nullif(op->>'person_note', '');
        v_date := circles_private.cb_date(op->>'follow_up_date');
        if v_box is null or v_box not in ('casual', 'meaningful', 'discovery', 'spiritual')
           or v_name is null or pg_catalog.char_length(v_name) not between 1 and 200
           or pg_catalog.char_length(coalesce(v_color, '')) > 40
           or pg_catalog.char_length(coalesce(v_next, '')) > 4000
           or pg_catalog.char_length(coalesce(v_note, '')) > 50000 then
          v_ok := false;
        end if;
      end if;
      if v_id is null then v_ok := false; end if;
    exception when others then v_ok := false;
    end;
    if not v_ok then
      results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', op->>'id', 'status', 'invalid'));
      continue;
    end if;

    select * into cur from public.conversation_people where record_id = v_id for update;

    if found and cur.user_id <> uid then
      -- Never reveal or touch another account's record.
      results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_id, 'status', 'invalid'));

    elsif v_del then
      if not found then
        results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_id, 'status', 'ok'));
      elsif v_base is distinct from cur.rev then
        results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'id', v_id, 'status', 'conflict', 'server', circles_private.cb_person(cur)));
      else
        insert into public.conversation_people_removed (record_id, user_id, rev, person)
          values (cur.record_id, uid, cur.rev, circles_private.cb_person(cur))
          on conflict (record_id) do update set rev = excluded.rev, removed_at = now(), person = excluded.person;
        delete from public.conversation_people where record_id = v_id;
        results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_id, 'status', 'ok'));
      end if;

    elsif not found then
      if v_base is not null
         or exists (select 1 from public.conversation_people_removed d where d.record_id = v_id) then
        -- Removed elsewhere (or never existed): the client keeps its copy.
        results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_id, 'status', 'removed'));
      else
        insert into public.conversation_people
          (record_id, user_id, box_name, person_name, color, next_step, person_note, follow_up_date, rev, updated_at)
          values (v_id, uid, v_box, v_name, v_color, v_next, v_note, v_date, 1, now());
        results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_id, 'status', 'ok', 'rev', 1));
      end if;

    elsif cur.box_name = v_box and cur.person_name = v_name and cur.color is not distinct from v_color
          and cur.next_step is not distinct from v_next and cur.person_note is not distinct from v_note
          and cur.follow_up_date is not distinct from v_date then
      -- Already stored (e.g. a retry after a lost reply): nothing to do.
      results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_id, 'status', 'ok', 'rev', cur.rev));

    elsif v_base is not distinct from cur.rev then
      update public.conversation_people
         set box_name = v_box, person_name = v_name, color = v_color, next_step = v_next,
             person_note = v_note, follow_up_date = v_date, rev = cur.rev + 1, updated_at = now()
       where record_id = v_id;
      results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', v_id, 'status', 'ok', 'rev', cur.rev + 1));

    else
      -- Changed on another device since this one last saw it.
      results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', v_id, 'status', 'conflict', 'server', circles_private.cb_person(cur)));
    end if;
  end loop;

  -- Milestone marks: set semantics, removals first, adds win.
  for m in select value from pg_catalog.jsonb_array_elements(coalesce(p_marks->'events_remove', '[]')) loop
    delete from public.submitted_events
     where user_id = uid and person_name = m->>'person_name' and event_type = m->>'event_type';
  end loop;
  for m in select value from pg_catalog.jsonb_array_elements(coalesce(p_marks->'lights_remove', '[]')) loop
    delete from public.submitted_green_lights where user_id = uid and person_name = m->>'person_name';
  end loop;
  for m in select value from pg_catalog.jsonb_array_elements(coalesce(p_marks->'events_add', '[]')) loop
    if m->>'event_type' in ('spiritual', 'discovery')
       and pg_catalog.char_length(coalesce(m->>'person_name', '')) between 1 and 200
       and not exists (select 1 from public.submitted_events
                        where user_id = uid and person_name = m->>'person_name' and event_type = m->>'event_type') then
      insert into public.submitted_events (user_id, person_name, event_type) values (uid, m->>'person_name', m->>'event_type');
    end if;
  end loop;
  for m in select value from pg_catalog.jsonb_array_elements(coalesce(p_marks->'lights_add', '[]')) loop
    if pg_catalog.char_length(coalesce(m->>'person_name', '')) between 1 and 200
       and not exists (select 1 from public.submitted_green_lights where user_id = uid and person_name = m->>'person_name') then
      insert into public.submitted_green_lights (user_id, person_name) values (uid, m->>'person_name');
    end if;
  end loop;

  return pg_catalog.jsonb_build_object('people', results);
end $$;
revoke all on function public.cb_sync(jsonb, jsonb) from public, anon;
grant execute on function public.cb_sync(jsonb, jsonb) to authenticated;

commit;
