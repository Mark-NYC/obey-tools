-- New Circle members get the weekly digest by default (they can switch it off
-- in Circle settings). Existing members keep whatever they chose.
alter table public.follow_circle_members alter column email_digest set default true;
