# Backup and retention (production)

Project: Supabase `mjiswwujcsmayuytoaul`, Free plan.
This file holds procedures and counts only. **Never commit** personal names,
notes, database exports, connection strings, passwords or keys to this
repository, including as Actions artifacts, logs or secrets.

## 1. Completed: migration 04 and its backup (December 9, 2026)

Reported by the owner after applying migration 04, not re-measured from this
repository:

| Item | Result |
|---|---|
| Conversation Box people | 368 preserved; each has a unique, stable `record_id` |
| Spiritual and discovery events | 416 preserved |
| Green lights | 27 preserved |
| Backup tables | `circles_private.backup_cb_sync_conversation_people`, `…_submitted_events`, `…_submitted_green_lights`: 811 rows, verified equal to the originals |
| Client access to backups | Revoked from `public`, `anon` and `authenticated` |
| Direct client writes to the three tables | Refused (checked again from this repo: anonymous insert, delete, RPC and archive reads all refused, `42501`) |
| `cb_sync` | Installed; `authenticated` only |

Older backup tables from the Circles release are also in `circles_private`
(`release_20261122_*`). Do not delete any backup yet.

## 2. What the Free plan does and does not give you

- No point-in-time recovery. No downloadable daily backups: treat the
  platform as having **no backup you can restore yourself**.
- A project inactive for 7 days can be paused. Paused projects can be
  restored from the dashboard for a limited time. Keep the site in use, or
  check the dashboard weekly.
- The in-database `circles_private` copies protect against a bad migration.
  They do **not** protect against losing the project. An off-site copy is
  needed.

## 3. Recommended off-site backup (Free-plan compatible, outside GitHub)

Run from one trusted computer the owner controls (a Mac with FileVault on),
not from GitHub Actions: a workflow would need the database password in
GitHub.

1. **Credentials.** Store the database connection string (Dashboard →
   Connect → Session pooler) in the macOS Keychain, never in a file:
   ```bash
   security add-generic-password -a obey-tools -s obey-db-url -w
   ```
2. **Encryption key.** Install `age` and create a key pair. Keep the private
   key offline, for example printed or on a USB key in a safe place. Only the
   public key lives on the computer:
   ```bash
   age-keygen -o obey-backup-key.txt
   ```
3. **Nightly encrypted dump** (`~/bin/obey-backup.sh`, scheduled by `launchd`
   or `cron`). Nothing is written unencrypted to disk:
   ```bash
   DB_URL=$(security find-generic-password -a obey-tools -s obey-db-url -w)
   pg_dump "$DB_URL" --format=custom --no-owner --no-privileges \
     --schema=public --schema=auth --schema=circles_private \
     | age -r "age1…public-key…" > "$HOME/ObeyBackups/obey-$(date +%F).dump.age"
   ```
4. **Off-site copy.** Sync `~/ObeyBackups` to an object store with
   versioning, such as Backblaze B2 or AWS S3 with a lifecycle rule. Keep 30
   daily copies plus 12 monthly copies. The files are already encrypted.
5. **Restore drill, monthly.** Decrypt one dump into a throwaway local
   Postgres and compare the counts from audit query 12. Record only the date
   and counts.
6. **Before every production migration,** take one manual dump the same way,
   in addition to the in-database copy.

`auth` contains password hashes, which is why the files are encrypted end to
end. A person's deletion is honoured in dumps by expiry. A restore must
re-apply deletions made since the dump; keep a dated list of deletion dates,
without names.

## 4. Retention policy (proposed: `supabase/proposed/06_retention.sql`)

| Data | Today | Proposed |
|---|---|---|
| Removed Conversation Box people (`conversation_people_removed`) | Kept until the account is deleted | Kept **30 days** so a mistaken removal can be restored, then purged daily (pg_cron) |
| `circles_private` maintenance copies (`backup_*`, `release_*`) | Kept until dropped by hand; a deleted account's rows stay in them | A deleted account's rows are removed from every copy at deletion. The tables are dropped by hand after sign-off, **no earlier than January 8, 2027** (30 days after migration 04) |
| `circles_private.sec05_saved` (after 05: function bodies and grants, no personal data) | n/a | Drop after 05's sign-off period |
| Off-site encrypted dumps | none | 30 daily + 12 monthly |

**Dropping a maintenance copy (after sign-off):**
1. Take a fresh off-site dump.
2. Re-run audit query 12 and confirm live counts.
3. Drop the copy in the SQL editor:
   ```sql
   drop table circles_private.backup_cb_sync_conversation_people;
   ```
   Repeat for each table, one at a time.

## 5. Privacy policy wording

- **Live now** (`privacy.html`): removed people are archived in the account
  and deleted with it; maintenance copies are restricted and kept for a
  limited period.
- **When 06 is applied:** add the 30-day period for removed people, and that
  maintenance copies drop a deleted account's data at deletion. The text is
  ready in `docs/audit/phase-1-report.md` §9.
