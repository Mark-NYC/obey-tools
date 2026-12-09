# Band: security note (documented only; outside Phase 1 scope)

Band was excluded from the audit and from Phase 1 implementation at the
owner's request. This note records the concern so it can be decided separately.
Nothing in Band was changed.

## BAND-1: anyone with the link can change or delete Band data (High)

- `supabase/band-rpc/01_band_apply.sql:147` grants EXECUTE on the
  SECURITY DEFINER function `public.band_apply` to **anon**.
- Its operations include:
  - `delete_city` and `remove_leader`;
  - adding cities and leaders;
  - changing the baptism and church counters.
- Any visitor, or any script holding the public anon key that ships in every
  page, can therefore delete or rewrite the shared Band data with no sign-in.
- The file says anonymous access was approved on 2026-10-25. The risk is that
  this approval covers destructive operations, not just taps on posts.

## BAND-2: the settings "password" is in the page source (Medium)

- `band.html:811–818`: the Settings dialog compares the typed password with a
  string written in the page's JavaScript. Anyone can read it with View
  Source.
- It also protects nothing on the server: the operations behind Settings
  (add or delete city) are callable directly through `band_apply`.
- The password is not repeated here. It should be treated as public, and not
  reused anywhere else.

## Also note
- `band.html` ships in the iOS app bundle (`app/www/band.html`). If Band is
  not meant for app users, add it to `EXCLUDE` in `app/scripts/build-web.mjs`
  in the same way the ministry report was excluded.

## Options for the separate decision
1. Keep tap-level operations (`set_post`, `step_stream`, counters) open to
   anon. Move `add_city`, `delete_city`, `add_leader` and `remove_leader`
   into a second function granted only to signed-in Band leaders, using
   the existing `band_is_leader()` from `band-migration/90_security_upgrade.sql`.
2. Replace the client-side password with that server check.
3. Take a backup of `band_data` before any change. The `band-migration/01_backup.sql`
   pattern already exists.
