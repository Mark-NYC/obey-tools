# Rise & Shine shared readings: go-live

Status on December 23, 2026: tested in isolation, **not deployed**. Project `mjiswwujcsmayuytoaul`.

Stop at the first step that doesn't check out. The order matters.

1. **Backup.** Supabase dashboard, Database, Backups: confirm a completed backup from the last 24 hours. If the plan has none, take a `pg_dump` first.
2. **Preflight.** Run `06_fast21_preflight.sql` (read-only). Every `ok` must be true. Compare the last row with the Resend plan's daily limit.
3. **Compare live code.** Download `daily-sos-delivery` v12 and `follow-circle-announcements` v7, keep copies for rollback, and compare them with commit `86d51f3` (just before #348). Bring any live-only change into this branch first. Do the same for `sos_claim_due`. Never re-run `01_schema.sql` on production: its `sos_claim_due` is broken.
4. **Migration.** Apply `supabase/migrations/20261215002500_fast21_reading_track.sql` as one transaction. It stops itself if the cron job is missing, off, or only runs when personal readings are due.
5. **`daily-sos-delivery`**: `index.ts`, `readings.ts`, `scripture.ts`, with `verify_jwt` **off** as it is now. Expected v13.
6. **`follow-circle-announcements`**: `index.ts`, `zip3.ts`, with `verify_jwt` **off**. Expected v8. This also stops a revisit from resetting a guest's confirmed date, which, if v7 matches `86d51f3`, can make them miss a reminder due before the revisit.
7. **Website.** Merge the branch. GitHub Pages publishes from `main`.
8. **Check without sending.** `GET .../daily-sos-delivery/health` returns `ready:true`. `POST .../fast-enroll` with a random UUID returns 403. The next scheduled run returns `fastReadings: {sent:0, failed:0}`.

Needs separate approval: `supabase/circle-announcements/03_jan_01_day1_link.sql`, which points the January 1 reminder at the shared Day 1 reading.

## Roll back

Redeploy the saved v12 and v7 files. The tables can stay: nothing sends without v13. To pause every Follow Daily email:

```sql
update public.sos_email_runtime set enabled=false where singleton;
```

To stop only the shared readings:

```sql
revoke execute on function public.fast21_reading_claim(timestamptz,integer) from service_role;
```
