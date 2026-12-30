# Proposed production database changes: NOT APPLIED

Every file here needs independent review and owner approval before it touches
the live Supabase project. None has been run against production. Each was
tested on local PostgreSQL (16 here, 17 in CI) together with its rollback.

| File | Why | Changes data? | Rollback | Local test |
|---|---|---|---|---|
| `04_conversation_box_transactional_sync.sql` | **Conversation Box sync integrity.**<br>- Gives every person a stable `record_id` and a revision number (`rev`).<br>- Adds one authenticated RPC, `public.cb_sync`. It saves each change in a single transaction, compare-and-swap on the revision. A stale edit gets the current version back instead of overwriting it. A retry of a change already saved is a no-op.<br>- A removed person is moved to `conversation_people_removed`, not erased.<br>- Revokes direct INSERT/UPDATE/DELETE/TRUNCATE on `conversation_people`, `submitted_events` and `submitted_green_lights` from client roles. **Older app builds can no longer delete or overwrite anything, on any account size, including single-person accounts.** They can still read. | Adds columns with defaults; existing rows keep every value. In-database backup tables first (`circles_private.backup_cb_sync_*`). | `04_conversation_box_transactional_sync_rollback.sql` | `scripts/cb-transactional-sync-test.sql`, `scripts/cb-transactional-sync-concurrency.sh`, `scripts/e2e/conversation-box-sync.e2e.mjs` (CI jobs `cb-sync-integrity` and `browser-e2e`) |
| `02_security_hardening.sql` | Security audit corrections (`docs/audit/supabase-security-audit.md`):<br>- §A blocks users setting their own role;<br>- §B limits invitations to leaders;<br>- §C stops anonymous email lookup;<br>- §D lets a Circle owner delete their account. | §D runs only during an account deletion (hands Circles on); otherwise schema only | `02_security_hardening_rollback.sql` | `scripts/security-hardening-test.sql` |

| ~~07~~ `../migrations/20261230205036_circle_owner_account_deletion.sql` | **Applied 2026-12-30.** Section D of 02 on its own: a Circle owner can delete their account. Skip 02 §D. | Only while an account is deleted (hands Circles on) | `07_circle_owner_account_deletion_rollback.sql` | `scripts/circle-owner-deletion-test.sql` |

**Withdrawn:** the earlier `01_conversation_box_sync_integrity.sql` (duplicate
cleanup and unique indexes) and `03_block_bulk_delete.sql` (refused deletes
spanning several people). 03 still let an older build empty a single-person
account. 01's unique index would reject two legitimately identical people.
04 replaces both.

## Required order

1. **Read-only audit.** Run `docs/audit/supabase-readonly-audit.sql` and save the output. It changes nothing.
   - Query 12 gives row and duplicate counts for afterwards.
   - **Stop if query 13 lists any function, trigger or grant that writes these three tables and is not in this repository.** Only `conversation-box.html` writes them in this repository; `follow_circle_cb_summary` and `follow_church_overview` only read.
2. **Backup.**
   - Confirm a fresh backup or PITR point (Database → Backups) and note its time.
   - Export `conversation_people`, `submitted_events` and `submitted_green_lights` to CSV.
3. **Apply 04** in a quiet period.
   - From this moment the current live website and TestFlight build 3 cannot write; their saves are refused. Their devices keep every edit and they still show account data.
   - Nothing on the account is deleted or overwritten.
4. **Merge the Phase 1 PR right after 04,** so the website saves through `cb_sync`. Devices that edited in the gap upload on their next open.
   - The reverse order is also safe, but slower to protect records: before 04 the new website cannot read the new columns, so it keeps its device copy and waits. Meanwhile the old website and build 3 could still delete-all.
5. **Ship a new TestFlight build** from `main`. Build 3 stays read-only until testers update.
6. **Apply 02**: only the sections the audit confirms, and only where their preconditions hold (§B: RLS already on `leader_invites`).
7. **After each step**, verify:
   - re-run audit query 12: row counts are unchanged, apart from your own test edits;
   - sign in on the website and the app; add, edit, move and remove a person; then open on a second device.

## Backup and rollback (production)

- **Before any step:** step 2 above. 04 also copies the three tables into `circles_private.backup_cb_sync_*`, revoked from every client role. Drop them only after a sign-off period, e.g. 30 days.
- **04 rollback** drops `cb_sync` and re-grants direct writes, which is what lets older builds delete-all again. It keeps the new columns and `conversation_people_removed`, so nothing written since is lost.
  - Roll back the website first (revert the merge), or the new site's saves will pause.
  - To restore a person a user removed, insert from `conversation_people_removed.person`, or from the backup tables.
- **02** changes schema only, apart from §D during a deletion. Its rollback drops exactly what was added. §C's rollback re-grants anon only if the audit showed it had that before.
- **Website rollback:** revert the merge commit on `main`; GitHub Pages redeploys.
- **App:** TestFlight builds can be expired in App Store Connect. None of these changes touches data stored on devices.
