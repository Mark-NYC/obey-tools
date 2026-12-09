-- Rollback for 05_security_and_account_deletion.sql. PROPOSED: NOT APPLIED.
-- Restores the saved function bodies, grants and foreign keys from
-- circles_private.sec05_saved. Ownership already handed over at an account
-- deletion is not reversed (that person's account no longer exists).
-- A NOT NULL attribution column is made NOT NULL again only if no row has
-- lost its attribution since; otherwise it stays nullable and a notice says so.
begin;

do $$ begin
  if to_regclass('circles_private.sec05_saved') is null then raise exception '05 rollback: nothing saved; was 05 applied?'; end if;
end $$;

-- A
drop trigger if exists profiles_role_insert_guard on public.profiles;
drop function if exists circles_private.guard_profile_role_insert();

-- B
drop policy if exists leader_invites_select_own on public.leader_invites;
drop policy if exists leader_invites_update_revoke_own on public.leader_invites;
revoke update (status) on public.leader_invites from authenticated;
do $$ declare g record; begin
  for g in select name from circles_private.sec05_saved where kind = 'invite_update_grant' loop
    execute format('grant update on public.leader_invites to %I', g.name);
  end loop;
end $$;

-- C
do $$ begin
  if (select extra from circles_private.sec05_saved where kind = 'email_lookup_anon') = 'true' then
    grant execute on function public.get_leader_id_by_email(text) to anon;
  end if;
end $$;

-- D/E hand-over
drop trigger if exists hand_over_on_account_delete on auth.users;
drop function if exists circles_private.hand_over_on_account_delete();

-- Previous deletion preview and owner path, exactly as saved
do $$ declare f record; begin
  for f in select definition from circles_private.sec05_saved where kind = 'function' loop
    execute f.definition;
  end loop;
end $$;
revoke all on function public.account_deletion_impact(), public.delete_my_account_with_owned_content(text) from public, anon;
grant execute on function public.account_deletion_impact(), public.delete_my_account_with_owned_content(text) to authenticated;

drop function if exists circles_private.hand_over_owned(uuid);
drop function if exists circles_private.checklist_heir(uuid, uuid);
drop function if exists circles_private.network_heir(uuid, uuid);
drop function if exists circles_private.circle_heir(uuid, uuid);

-- E attribution foreign keys
do $$ declare k record; tbl text; con text; col text; nulls boolean; begin
  for k in select name, definition, extra from circles_private.sec05_saved where kind = 'fk' loop
    tbl := split_part(k.name, '.', 1) || '.' || split_part(k.name, '.', 2);
    con := split_part(k.name, '.', 3);
    col := substring(k.definition from 'FOREIGN KEY \(([^)]+)\)');
    execute format('alter table %s drop constraint if exists %I', tbl, con);
    execute format('alter table %s add constraint %I %s', tbl, con, k.definition);
    if k.extra = 'true' then
      execute format('select exists (select 1 from %s where %I is null)', tbl, col) into nulls;
      if nulls then
        raise notice '05 rollback: %.% stays nullable: some rows lost their attribution at an account deletion', tbl, col;
      else
        execute format('alter table %s alter column %I set not null', tbl, col);
      end if;
    end if;
  end loop;
end $$;

-- Keep circles_private.sec05_saved for the record; drop it after sign-off.
commit;
