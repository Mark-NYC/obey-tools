# What OBEY.TOOLS stores in the browser, and what sign-out removes

The website is often used on shared or borrowed computers. Signing out on the website removes everything on the device that belongs to the account or names other people. The account keeps its copy, and signing back in restores it.

The iOS app is the person's own phone, so it **keeps** device data on sign-out and on account deletion (`window.ObeyApp.keepDeviceData`). That behaviour is tested in `app/tests/offline-first.mjs` B.

## How sign-out works

| Piece | What it does |
|---|---|
| `device-privacy.js` | `clearAccountDeviceData()` holds the list of private keys, key prefixes and per-account reading buckets. `hasUnsyncedChanges(userId)` reports Conversation Box or Church Circle edits that haven't reached the account yet. |
| `supabase.js` | Wraps `supabase.auth.signOut()`, so **every** sign-out clears the data. That includes Log Out, the account overlay, and the Daily SOS and Navigators pages that call `signOut()` themselves. The wipe runs before the session ends and again afterwards, because Daily SOS and Navigators re-save the signed-in copy while they handle `SIGNED_OUT`. |
| `auth.js` `authLogOut()` | Before signing out on the website, asks the person to confirm if they have unsynced edits ("Some changes on this browser haven't reached your account yet…"). Cancel keeps both the edits and the session. |

## Every key

**Removed on website sign-out:**

| Key | Tool | Holds |
|---|---|---|
| `conversations` | Conversation Box | People's names, notes, next steps |
| `submittedEvents`, `submittedGreenLights` | Conversation Box | Names keyed to map milestones |
| `firstOnMapChecked` | Conversation Box | Places |
| `cb-prayers`, `cb-huddle-picks` | Conversation Box × Circles | Names |
| `cb-steps`, `cb-share-pref` | Conversation Box × Circles | Stage moves, Circle IDs |
| `obey-pending-map-events` | Conversation Box | Unsent milestones: user ID and approximate place |
| `churchAssessmentState`, `isChurch`, `churchGeneration`, `baptismCount` | Church Circle | Church record |
| `conversations-synced`, `cbMarks-synced`, `churchAssessment-synced`, `obey-local-owner` | Sync bookkeeping | Copies of the above, account ID |
| `obey-sync-recovery` | Sync bookkeeping | **Full people records and notes** from sync conflicts |
| `obeytools:following:seen:v1` | Follow Daily Circles | Post IDs seen |
| `obeytools:following:last:v1` | Follow Daily Circles | **Account ID, your Circles and the last messages shown**, so they appear at once on the next visit. Ignored after 7 days or for another account. |
| `obeytools:notifications:last:v1` | Follow Daily Circles | **Account ID and the last notifications shown**, for the same reason |
| `obeytools:following:activity-seen:v1` | Follow Daily Circles | Account ID and when replies were last seen |
| `obey-follow-fish-2027-pending` | Follow & Fish 2027 invitation | Name and email, until the emailed link is used (24 hours) |
| `mawl_last_network`, `mawl_last_checklist` | MAWL | Network and checklist IDs |
| `live-host-*` | Live sessions | Host tokens |
| `obeytools:daily-sos:v2`, `…:revisions:v1`, `…:sync-owner:v1`, `…:bucket:v1:<user id>` | Daily SOS | Private Say / Obey / Share reflections. Account buckets are removed, and the working copy goes back to the guest's own bucket. |
| `obey-navigators-reading-v1`, `obey-navigators-owner-v1`, `obey-navigators-bucket:<user id>` | Navigators plan | Reading progress and notes. Handled the same way as Daily SOS. |
| `obey-tools-auth` | Supabase | Session (removed by Supabase itself) |

**Kept (anonymous offline use, or nothing personal):**

| Key | Why |
|---|---|
| `user-name` | The person's own display name, set without an account |
| `obeytools_lang`, `onboarding-*`, `*-hint-seen`, `loc-permission-seen`, install-banner flag, `obeyapp_reminder`, `vp_*` | Preferences |
| `command-*-progress(-steps)`, `hope-*-progress(-steps)`, `john-*-progress` | Study progress, no names |
| `obeytools:story-progress:synced:v1` | Which lesson steps were last synced, plus a one-way fingerprint of the account. No names, no account id |
| `obeytools:daily-sos:bucket:v1:guest`, `obeytools:daily-sos:milestones:v1`, `…:preferences:v1`, `…:v1` | Guest readings, counts, preferences |
| `obey-proverbs-v1:*` | Proverbs notes. These are **device only and never sent to an account**, so removing them would destroy them. See "Known limits". |

The website uses no IndexedDB, no sessionStorage data and no cookies for data.

## Tests

- `tests/device-privacy.test.mjs` scans the website for every storage key and fails if one isn't classified as removed or kept. It also fails if a page creates its own Supabase client (which would skip the wipe), or if IndexedDB or sessionStorage appear.
- `app/tests/offline-first.mjs` D2 runs in a real browser. It seeds every kind of key, signs out through `authLogOut()` and through a page's own `signOut()`, and checks:
  - that nothing personal is left;
  - that the kept keys stay;
  - that Daily SOS returns to the guest's readings;
  - that unsynced edits trigger the question.

## Known limits

- **Study progress is kept on sign-out.** `story-progress.js` knows whose progress was last synced, so a second person who signs in on the same browser sees their own. No names are involved. Versions of the iPhone app built before this change still merge Commands of Christ progress the old way.
- **Proverbs notes are not separated per account and are kept on sign-out.** Moving them into account-owned storage needs a design decision. It is listed in the Phase 1 report.
- **A second open tab can re-save data after sign-out.** If another tab of Conversation Box stays open and the person edits there after signing out elsewhere, that tab can write its in-memory copy back.
