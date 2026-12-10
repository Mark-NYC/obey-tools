# Production database changes

| File | Status | Why | Rollback | Test (CI job `cb-sync-integrity`) |
|---|---|---|---|---|
| `04_conversation_box_transactional_sync.sql` | **APPLIED** December 9, 2026. Do not reapply. | Stable record ids and the transactional `cb_sync` RPC; direct client writes revoked; removed people archived in `conversation_people_removed`. | `04_…_rollback.sql` | `scripts/cb-transactional-sync-test.sql`, concurrency script, browser e2e |
| `05_security_and_account_deletion.sql` | **PROPOSED, not applied.** Needs independent review. | From the production audit findings:<br>- §A: profile INSERT cannot choose a role (UPDATE was already protected).<br>- §B: leader invites readable, and revocable from pending, by the inviter only.<br>- §C: no anonymous email lookup.<br>- §D/E: at account deletion, Circles, networks and checklists pass to an eligible existing member. Attribution columns (`mawl_progress.updated_by`, section and item `created_by`) become ON DELETE SET NULL, so they no longer block deletion or delete other leaders' progress. Only shared things with no eligible member still need the explicit "DELETE SHARED DATA" path. | `05_…_rollback.sql`: restores the saved function bodies, grants and keys | `scripts/security-account-deletion-test.sql` |
| `06_retention.sql` | **PROPOSED, not applied.** 30 days approved by the owner (December 10). Needs independent review. | Removed Conversation Box people are purged after 30 days. A deleted account's rows are removed from the `circles_private` maintenance copies at deletion. | `06_…_rollback.sql` | `scripts/retention-test.sql` |

**Withdrawn, never apply:** `01_conversation_box_sync_integrity.sql`,
`02_security_hardening.sql` and `03_block_bulk_delete.sql`. 04 and 05
replace them; they are removed from the branch.

## Order for 05 and 06

1. **Read-only audit.** Run `docs/audit/supabase-readonly-audit.sql` and keep the output out of GitHub.
   - Query 14 shows every foreign key that can block an account deletion, the columns and policies 05 reads, and the body of `delete_my_account`.
   - **Stop and review** if any of these hold:
     - query 14a lists a blocking key that 05 does not handle (05 handles `follow_circles.owner_id`, `networks.created_by`, `mawl_checklists.created_by`, `mawl_progress.updated_by`, `network_checklist_sections.created_by`, `network_checklist_items.created_by`, `checklist_item_progress.updated_by`);
     - `delete_my_account` itself deletes networks, checklists or others' progress;
     - `redeem_leader_invite` is not SECURITY DEFINER.
2. **Backup.** Take an encrypted off-site dump (`docs/operations/backup-and-retention.md` §3).
3. **Apply 05.** Its preflight aborts with nothing changed if the schema differs from what it was written for.
4. **Verify 05** with disposable accounts only:
   - leader-tools: create, list and revoke an invite;
   - invite.html: redeem one;
   - MAWL: add a collaborator by email;
   - deletion preview and deletion for a test Circle owner and a test network owner.
5. **Update the privacy policy** for hand-over (text in `docs/audit/phase-1-report.md` §9), then merge.
6. **Apply 06** (30 days approved December 10), and add the 30-day sentence to the privacy policy the same day.

## Backup and rollback

- Procedures, the off-site strategy and the retention policy:
  `docs/operations/backup-and-retention.md`.
- **04:** do not roll back casually. The rollback re-grants direct writes,
  which lets older builds delete everything again. It keeps the new columns
  and the archive.
- **05:** the rollback restores the previous deletion functions, invite
  grants, email-lookup grant and foreign keys exactly as saved. Ownership
  already handed over at a deletion stays with the new owner.
- **06:** the rollback removes the schedule and trigger. Purged rows are not
  restored.
- **Website:** revert the merge commit on `main`; GitHub Pages redeploys.
