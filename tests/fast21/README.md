# Shared readings: end-to-end test

Runs the repository's schema, the real scheduler command and both Edge Functions on a throwaway Postgres with a fake clock. Resend is mocked and Deno can only reach `127.0.0.1`, so no email can leave.

Needs Postgres 16 with `pg_cron`, `faketime`, Deno and a PostgREST 12 binary.

```bash
deno cache --no-check supabase/functions/*/index.ts
for i in 1 2 3; do SHARD=$i PGRST=/path/to/postgrest node tests/fast21/run.mjs & done; wait
```

Without `SHARD` it runs everything in one go. `sos_claim_due` is patched in the test because the committed copy fails with "day_no is ambiguous".
