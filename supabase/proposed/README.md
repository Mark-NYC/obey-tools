# Proposed production database changes: NOT APPLIED

Every file here needs review and owner approval before it touches the live
Supabase project. None has been run against production. Each was tested on a
local Postgres 16 database, with its rollback.

| File | Why | Changes data? | Rollback | Local test |
|---|---|---|---|---|
| `03_block_bulk_delete.sql` | **Protects Conversation Box records from older clients.** It refuses any signed-in delete that spans several people. Old builds' delete-everything save fails before it inserts anything; new clients are unaffected. | No (schema only) | `03_block_bulk_delete_rollback.sql` | `scripts/block-bulk-delete-test.sql`; the same rule runs in the CI mock (`app/tests/offline-first.mjs`) |
| `02_security_hardening.sql` | Security audit corrections (`docs/audit/supabase-security-audit.md`):<br>- §A blocks users setting their own role;<br>- §B limits invitations to leaders;<br>- §C stops anonymous email lookup;<br>- §D lets a Circle owner delete their account. | §D runs only during an account deletion (hands Circles on); otherwise schema only | `02_security_hardening_rollback.sql` | `scripts/security-hardening-test.sql` |
| `01_conversation_box_sync_integrity.sql` | Removes exact duplicate rows and blocks new ones. Optional: the app fix doesn't need it. | **Yes:** deletes exact copies only; distinct rows are verified unchanged; in-database backup tables | `01_conversation_box_sync_integrity_rollback.sql` (restores the backup) | `scripts/cb-sync-integrity-migration-test.sql` |

## Required order

1. **Read-only audit.** Run `docs/audit/supabase-readonly-audit.sql`. Save the output. It changes nothing.
2. **Backup.** Confirm a fresh backup or PITR point in the Supabase dashboard (Database → Backups), and note its time.
3. **Merge the Phase 1 PR**, so the website deploys from `main`. The new website works on today's schema; no migration is needed first.
4. **Apply 03 promptly after the website is live.** Not before: the current live website still saves the old way, and its sync would pause until the new site loads.
5. **Ship a new TestFlight build** from `main`. Until testers update, build 3 receives changes but cannot upload its own edits; it never loses them.
6. **Apply 02**, only the sections the audit confirms, and only where their preconditions hold (§B: RLS already on `leader_invites`).
7. **Apply 01 last (optional).** It must come after 03, because the unique index could make an old build's insert fail right after its delete-all.
8. After each step: re-run audit queries 1–4, sign in on the website and the app, and add, edit and remove a person.

## Backup and rollback (production)

- **Before any step:** take or confirm a platform backup (step 2).
  - Run audit query 12 for counts.
  - Export the Conversation Box tables: in the SQL editor, `copy (select * from public.conversation_people) to stdout with csv header`. Alternatively use Table editor → Export, for `conversation_people`, `submitted_events` and `submitted_green_lights`.
- **01** keeps its own backup in `circles_private.backup_20261209_*`, revoked from all client roles. Its transaction aborts if any distinct row would change. Rollback restores the exact pre-migration rows. Drop the backup tables only after a sign-off period, e.g. 30 days.
- **02 and 03** change schema only, apart from 02 §D during a deletion. Rollback scripts drop exactly what was added. 02 §C's rollback re-grants anon only if the audit showed it had that before.
- **Website rollback:** revert the merge commit on `main`. GitHub Pages redeploys.
  - If 03 is applied, roll back 03 first, or the old website's saves will be refused. Nothing is lost either way, because refused saves keep the device copy.
- **App:** TestFlight builds can be expired in App Store Connect. Data on devices is never touched by any of these changes.
