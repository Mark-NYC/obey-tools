-- Rollback for 07_circle_owner_account_deletion.sql: removes only what it added.
begin;
drop trigger if exists release_owned_circles on auth.users;
drop function if exists circles_private.release_owned_circles();
commit;
