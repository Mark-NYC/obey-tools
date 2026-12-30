-- OBEY.TOOLS: read-only Supabase security audit (Phase 1).
-- SAFE: every statement is a SELECT on catalog views. Nothing is written.
-- Run in the Supabase SQL editor (project mjiswwujcsmayuytoaul) and save the
-- results next to docs/audit/supabase-security-audit.md. Wrapped in a
-- read-only transaction, so any accidental write fails.
begin transaction read only;

-- 1. Every public table: RLS enabled? forced? Table with RLS off = exposed.
select c.relname as table, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p')
 order by c.relrowsecurity, c.relname;

-- 2. All policies (compare with supabase/migrations/*). Pay attention to:
--    profiles (role), leader_invites, networks/network_members, mawl_*,
--    checklist_*, church_assessments (leader read), conversation_people,
--    conversation_events, map_*, live_sessions, band_data.
select tablename, policyname, permissive, roles, cmd, qual, with_check
  from pg_policies where schemaname = 'public' order by tablename, cmd, policyname;

-- 3. Table privileges for anon / authenticated (RLS still applies, but
--    anon INSERT/UPDATE/DELETE on any table deserves a reason).
select table_name, grantee, string_agg(privilege_type, ', ' order by privilege_type) as privileges
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon', 'authenticated', 'public')
 group by table_name, grantee order by table_name, grantee;

-- 4. Functions: SECURITY DEFINER, search_path, who may EXECUTE.
--    Flag: definer without search_path; anything executable by anon that
--    writes or reveals user data (band_apply, get_leader_id_by_email, ...).
select p.proname, pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer, p.proconfig as config,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as auth_exec,
       pg_get_function_result(p.oid) as returns
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'circles_private')
 order by anon_exec desc, p.prosecdef desc, p.proname;

-- 5. Bodies of the functions the audit could not see in the repo.
select p.proname, pg_get_functiondef(p.oid)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('delete_my_account', 'redeem_leader_invite', 'get_leader_id_by_email',
                     'handle_new_user', 'band_apply');

-- 6. Column list of tables without a schema in the repo.
select table_name, column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public'
   and table_name in ('profiles', 'leader_invites', 'networks', 'network_members', 'mawl_checklists',
                      'mawl_progress', 'checklist_collaborators', 'checklist_item_progress',
                      'network_checklist_items', 'network_checklist_sections', 'command_progress',
                      'conversation_people', 'submitted_events', 'submitted_green_lights')
 order by table_name, ordinal_position;

-- 7. Foreign keys to auth.users and their delete rule. RESTRICT / NO ACTION
--    blocks account deletion unless delete_my_account clears the rows first
--    (follow_circles.owner_id is RESTRICT in the repo: finding DEL-1).
select con.conrelid::regclass as table, a.attname as column,
       case con.confdeltype when 'a' then 'NO ACTION' when 'r' then 'RESTRICT' when 'c' then 'CASCADE'
            when 'n' then 'SET NULL' when 'd' then 'SET DEFAULT' end as on_delete
  from pg_constraint con
  join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
 where con.contype = 'f' and con.confrelid = 'auth.users'::regclass
 order by on_delete, 1;

-- 8. Triggers on auth.users and public tables (role guards, new-user hooks).
select event_object_schema, event_object_table, trigger_name, action_timing, event_manipulation, action_statement
  from information_schema.triggers
 where event_object_schema in ('auth', 'public') order by 1, 2, 3;

-- 9. Views: security_invoker off means the view runs with its owner's rights
--    and bypasses RLS of the tables it reads.
select c.relname as view, coalesce(c.reloptions::text, '') as options,
       has_table_privilege('anon', c.oid, 'select') as anon_select
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('v', 'm') order by 1;

-- 10. Storage buckets and storage policies.
select id, name, public, file_size_limit, allowed_mime_types from storage.buckets order by name;
select policyname, roles, cmd, qual, with_check from pg_policies where schemaname = 'storage' order by policyname;

-- 11. Who holds elevated roles (counts only, no personal data).
select role, count(*) from public.profiles group by role order by role;

-- 12. Conversation Box data before the proposed migration 04 (counts only).
--     Same-name rows are legacy duplicates: 04 keeps every row; the app later
--     keeps one per name and moves the others to conversation_people_removed.
select 'conversation_people rows' as check, count(*) as n from public.conversation_people
union all
select 'accounts with Conversation Box rows', count(distinct user_id) from public.conversation_people
union all
select 'conversation_people same-name rows beyond the first', count(*) - count(distinct (user_id, person_name)) from public.conversation_people
union all
select 'conversation_people exact duplicates',
       count(*) - count(distinct (user_id, box_name, person_name, color, next_step, person_note, follow_up_date)) as n
  from public.conversation_people
union all
select 'submitted_events duplicates', count(*) - count(distinct (user_id, person_name, event_type)) from public.submitted_events
union all
select 'submitted_green_lights duplicates', count(*) - count(distinct (user_id, person_name)) from public.submitted_green_lights
union all
select 'circle owners (accounts whose deletion DEL-1 blocks)', count(distinct owner_id) from public.follow_circles;

-- 13. Before migration 04: anything else that writes the Conversation Box
--     tables. 04 revokes direct writes from client roles; a production-only
--     trigger, function or view that writes them must be reviewed first.
--     Also confirms the column types 04's preflight expects.
select 'function' as kind, n.nspname || '.' || p.proname as name
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname not in ('pg_catalog', 'information_schema')
   and p.prosrc ~* '(conversation_people|submitted_events|submitted_green_lights)'
union all
select 'trigger', tgrelid::regclass || '.' || tgname from pg_trigger
 where not tgisinternal and tgrelid in ('public.conversation_people'::regclass, 'public.submitted_events'::regclass, 'public.submitted_green_lights'::regclass)
union all
select 'column', table_name || '.' || column_name || ' ' || data_type from information_schema.columns
 where table_schema = 'public' and table_name in ('conversation_people', 'submitted_events', 'submitted_green_lights')
union all
select 'grant', table_name || ': ' || grantee || ' ' || string_agg(privilege_type, ',' order by privilege_type)
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name in ('conversation_people', 'submitted_events', 'submitted_green_lights')
 group by table_name, grantee;


-- 14. Before migration 05 (security and account deletion). No personal data.
--     a) Every foreign key to auth.users or profiles that can block an
--        account deletion (RESTRICT / NO ACTION). 05 hands over ownership
--        columns and sets attribution columns to SET NULL; anything else
--        listed here still blocks and needs review.
select 'blocking fk' as item, c.conrelid::regclass || '.' || a.attname as name,
       case c.confdeltype when 'r' then 'restrict' else 'no action' end as detail
  from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
 where c.contype = 'f' and c.confdeltype in ('r', 'a')
   and c.confrelid in ('auth.users'::regclass, to_regclass('public.profiles'))
union all
--     b) What 05's preflight and hand-over read.
select 'column', table_name || '.' || column_name, data_type || coalesce(' default ' || column_default, '')
  from information_schema.columns
 where table_schema = 'public'
   and table_name in ('profiles', 'leader_invites', 'networks', 'network_members', 'mawl_checklists',
                      'mawl_progress', 'checklist_collaborators', 'network_checklist_sections',
                      'network_checklist_items', 'checklist_item_progress')
union all
select 'policy', tablename || '.' || policyname, permissive || ' ' || cmd || ' to ' || array_to_string(roles, ',')
  from pg_policies where schemaname = 'public' and tablename in ('leader_invites', 'profiles')
union all
select 'trigger', tgrelid::regclass || '.' || tgname, pg_get_triggerdef(oid)
  from pg_trigger where not tgisinternal and tgrelid in (to_regclass('public.profiles'), 'auth.users'::regclass)
union all
select 'rls', relname, 'enabled=' || relrowsecurity || ' forced=' || relforcerowsecurity
  from pg_class where oid = to_regclass('public.leader_invites')
union all
select 'function', p.oid::regprocedure::text, 'security_definer=' || p.prosecdef || ' anon_execute=' || has_function_privilege('anon', p.oid, 'execute')
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('delete_my_account', 'delete_my_account_with_owned_content', 'account_deletion_impact',
                     'redeem_leader_invite', 'get_leader_id_by_email');
--     c) The body of delete_my_account: 05 assumes it deletes the auth user
--        and does not itself delete networks, checklists or others' progress.
select pg_get_functiondef('public.delete_my_account()'::regprocedure);

rollback;
