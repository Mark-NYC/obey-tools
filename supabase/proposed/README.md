# Proposed production database changes: NOT APPLIED

Every file here needs review and owner approval before it touches the live
Supabase project. None of these have been run against production. Each one was
tested on a local Postgres 16 database, with its rollback.

| File | Why | Risk | Rollback |
|---|---|---|---|
| `01_conversation_box_sync_integrity.sql` | Conversation Box: removes exact duplicate rows and blocks new ones (CB-1). The app fix doesn't depend on it. | Deletes rows that are exact copies of another row; distinct data is never touched; a backup is kept and verified inside the transaction. | `01_conversation_box_sync_integrity_rollback.sql` |
| `02_security_hardening.sql` | Security audit corrections (`docs/audit/supabase-security-audit.md`). §A blocks users setting their own role. §B limits invitations to leaders. §C stops anonymous email lookup. §D lets a Circle owner delete their account. | Each section depends on the deployed state. Apply only the sections the read-only audit confirms. §B needs RLS already on. | `02_security_hardening_rollback.sql` |

## How to review and apply (owner)
1. Run `docs/audit/supabase-readonly-audit.sql` in the SQL editor (read-only) and compare it with the audit document.
2. Read each file's header. Run it first on a branch or staging project if one is available.
3. Apply in the SQL editor in a quiet period, then run the app's sign-in and sync smoke test.

## Local test of 01
`scripts/cb-sync-integrity-migration-test.sql` (run from this folder: `psql -d <scratch db> -f ../../scripts/cb-sync-integrity-migration-test.sql`).
bootstrap tables, insert duplicates, run the migration, then check:
- exact copies are gone, distinct rows are kept;
- a duplicate insert fails;
- an old and a new version of one person can still both exist;
- the rollback restores the original rows.

## Local test of 02
Run from the repo root on a scratch database:
```bash
psql -d scratch -f scripts/circles-test-bootstrap.sql
psql -d scratch -f supabase/migrations/20261122120000_follow_multiplying_circles.sql
psql -d scratch -f scripts/security-hardening-test.sql
```
