# Supabase security audit (Phase 1, read-only), December 9, 2026

> **Update (closeout):** the owner ran the audit in production. Confirmed:
> profile INSERT could set a role; invite SELECT/UPDATE too permissive; the
> email lookup callable anonymously; deletion blocked by Circle ownership and
> by network and MAWL records. Corrections: `supabase/proposed/05_security_and_account_deletion.sql`.
> The "Unverified" labels below are the original, pre-audit status.

Project: `mjiswwujcsmayuytoaul`.

**What was and was not possible.** This environment cannot reach the
Supabase API: the network proxy refuses the host. So the **deployed**
database could not be queried. This audit:

1. compares what the website and app call (every `.from()` and `.rpc()`) with
   what the repository's SQL defines;
2. tests the repo's own schema on local Postgres 16, using the same Supabase
   auth stubs CI uses;
3. provides **`docs/audit/supabase-readonly-audit.sql`**: catalog-only SELECTs
   in a `read only` transaction, checked locally, for the owner to run in the
   SQL editor. It answers every "unverified" item below;
4. proposed corrections, now `supabase/proposed/05_security_and_account_deletion.sql`
   (production-informed; 02 is withdrawn),
   **not applied**, each tested locally with a rollback.

Labels: **Verified** (shown by code or a local test), **Unverified**
(depends on deployed state; the audit query that answers it is named).

## Coverage gap: tables used by the app with no schema in the repo

The client uses these 16 tables and functions, but the repo has no
definition or policies for them, so their RLS cannot be reviewed from code:

`profiles`, `leader_invites`, `get_leader_id_by_email()`,
`redeem_leader_invite()`, `networks`, `network_members`, `mawl_checklists`,
`mawl_progress`, `network_checklist_sections`, `network_checklist_items`,
`checklist_collaborators`, `checklist_item_progress`, `command_progress`,
`conversation_people`, `submitted_events`, `submitted_green_lights`.

Recommendation: export their current DDL and policies (queries 2, 5 and 6)
into `supabase/migrations/` as a baseline, so future reviews and CI can test
them like the Circles tables.

## Findings

| ID | Severity | Status | Finding | Proposed correction |
|---|---|---|---|---|
| SEC-1 | High | Unverified (q2, q6, q8) | **Profile role escalation.** The browser writes `profiles` itself (`auth.js:75` inserts `role: 'user'`; `conversation-box.html` upserts). Nothing in the repo stops a user inserting or updating their own row with `role = 'leader'`. | 02 §A: trigger rejecting role changes from `anon` and `authenticated`. Server functions are unaffected. Tested. |
| SEC-2 | High | Unverified (q2) | **Leader invitations.** `leader-tools.html:46` checks "leaders only" in the browser only. If the insert policy only checks `invited_by = auth.uid()`, any user can create an invite and redeem it, becoming a leader. Invite tokens would also be readable to anyone allowed SELECT. | 02 §B: restrictive policies limiting inserts to leaders inviting as themselves, and token reads to the inviter. Tested. Precondition: RLS on. |
| SEC-3 | Medium | Unverified (q4, q5) | **Email → account lookup.** `get_leader_id_by_email` (`mawl-checklist.html:913`) returns an account ID for an email address. If anon or any user can call it on any email, it confirms who has an account. | 02 §C revokes anon. Reviewed body (only leaders, only leader targets), to apply after confirming the return type: see below. |
| SEC-4 | Medium | Unverified (q5) | `redeem_leader_invite` body not in the repo. It must check: pending status, expiry, single use, and the email match when the invite named one. | Review the body from q5 against those four checks. |
| SEC-5 | Medium | Unverified (q1, q2, q3) | **Cross-account access** on the 16 schema-less tables: RLS must be on, and rows limited to the owner or to network members by role. | Run q1–q3; any table with `rls_enabled = false` or a `using (true)` policy needs a fix before release. |
| DEL-1 | High (App Store 5.1.1(v)) | **Verified** against the repo schema (local test) | **Deleting a Circle owner's account fails.** `follow_circles.owner_id … on delete restrict`: deleting that user fails with `follow_circles_owner_id_fkey`. The app reports the failure and deletes nothing, but the user cannot delete their account. | 02 §D: before the auth user is deleted, each owned Circle passes to a steward or the longest-standing member; a Circle with no one else is removed. Tested. If the deployed `delete_my_account` already handles this (q5), skip §D. |
| DEL-2 | Low | Verified (code) | `account_deletion_impact` counts networks and checklists but not Circles or churches, so the deletion dialog does not mention Circle handover. | After §D, add one line to the dialog: "Circles you started pass to another member." Copy change only. |
| DEL-3 | Medium | Unverified (q5, q7) | `delete_my_account` body not in the repo (`01_delete_my_account.sql` is a superseded draft). Which of the 16 schema-less tables it clears is unknown. Any FK with `NO ACTION` or `RESTRICT` (q7) can block deletion. | Run q5 and q7; add missing tables to the function, or use `on delete cascade`. |
| LIVE-1 | Low | Verified (repo) | Live facilitation: anon can create sessions and read `live_sessions`, by design for join codes. Host tokens are kept hashed in a separate table. | None. Confirm deployed policies match the repo (q2). |
| MAP-1 | Low | Unverified (q2, q3) | `conversation_events` (map) inserts come from signed-in users. The geo-places migrations make reads signed-in only. Insert policies are not in the repo. | Confirm inserts require `user_id = auth.uid()`. |
| STO-1 | Info | Verified (code) | The client uses no Supabase Storage. | q10 should show no public buckets holding user data. |
| BAND-1 | High (out of scope) | Verified (repo) | See `docs/audit/band-security-note.md`. | Separate review. |

### Reviewed body for SEC-3 (do not apply before checking q4/q5)
```sql
create or replace function public.get_leader_id_by_email(lookup_email text)
returns uuid language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u join public.profiles p on p.id = u.id
   where lower(u.email) = lower(btrim(lookup_email)) and p.role = 'leader'
     and exists (select 1 from public.profiles me where me.id = auth.uid() and me.role = 'leader')
   limit 1
$$;
revoke execute on function public.get_leader_id_by_email(text) from public, anon;
grant execute on function public.get_leader_id_by_email(text) to authenticated;
```

## Verified good (repo migrations)
- Circles:
  - RLS on every table;
  - SECURITY DEFINER functions use `set search_path = ''`;
  - anon execute revoked (`20261122170000_follow_circle_revoke_anon_rpc.sql`);
  - privacy contract tested in CI (`follow-circles.yml`): no names leave Conversation Box, prayer requests use initials only, church admins see counts only.
- Account deletion RPCs: anon has no EXECUTE, as recorded in `docs/ios/account-deletion-live-status.md`.
- Daily SOS email tables: service-role only (`sos_email_pending`) or owner-scoped.

## Order of operations (owner)
1. Run `supabase-readonly-audit.sql`; attach the output.
2. Mark each Unverified row above as confirmed or not.
3. Apply `supabase/proposed/05_security_and_account_deletion.sql` after review
   (audit query 14 first). 02 is withdrawn.
4. Conversation Box sync integrity is `supabase/proposed/04_conversation_box_transactional_sync.sql`.
   Apply it before merging the website; order and rollback are in `supabase/proposed/README.md`.
   (The earlier 01 and 03 are withdrawn.)
5. Re-run q1–q4 and the app's sign-in and sync smoke test.
