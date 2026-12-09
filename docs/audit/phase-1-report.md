# OBEY.TOOLS Phase 1: post-launch stabilization report

Date: December 9, 2026. Branch: `claude/hopeful-meitner-n01g32`.
No production database change was made and nothing was deployed. Band was
not changed (see `band-security-note.md`). Finding IDs refer to
`docs/audit/README.md`.

## 1. Resolved findings

| Finding | What changed | Regression coverage |
|---|---|---|
| **P0-0 CI red** | The Follow Daily hub tests asserted two choices; the hub has four. The tests now assert the four practices (order, links, titles, descriptions, one link each, tappable size at 375/768/1440). No test was loosened: the old two-card checks became stricter four-card checks. | `tests/growing-faith.test.mjs`, `app/tests/growing-faith-visual.mjs` |
| **S-3 / P0-3 Sign-out leak** | Every website sign-out, from any page, goes through one wrapper (`supabase.js`). It removes every account-tied key: notes, Conversation Box extras, sync copies, recovery data, Daily SOS and Navigators account buckets. It clears before and after sign-out, so a page re-saving on SIGNED_OUT can't leave data behind. Anonymous data and preferences are kept. You are warned before signing out with unsynced edits. The app still keeps device data. | `tests/device-privacy.test.mjs` scans every storage key in the site, and an unclassified key fails. `offline-first` D2 covers seeded keys, direct `signOut()`, the race and the unsynced prompt. Mutation-checked. |
| **D-1 / P0-4 Delete-before-insert** | The Conversation Box push never bulk-deletes. It reads the account copy first, inserts new and changed rows, then deletes only the exact old versions this device last synced, one person per request. Rows changed on another device are never deleted. Long notes are matched by a verified prefix and suffix, so request URLs stay small. On read, duplicate versions resolve and the losers are kept in recovery. The last-synced state advances only after full success. Marks and green lights work the same way (`cbMarks-synced`). | `offline-first` B11 covers: no delete-all request, edit, interrupted save, failed save, retry, duplicates, two devices, removal, marks, long notes (appended, middle, very long Urdu fallback), offline then reconnect, and an older build's delete-all refused. The CI mock enforces the one-person-per-delete rule on every sync test. |
| **App Store bundle** | The ministry report (personal PayPal, Venmo, Cash App and Big Life links) and its images are excluded from the app. The website keeps them. | `app/tests/bundle-content.mjs` (in `npm test`) checks for: report, giving or payment links, test pages, repo files. |
| **S-5 / P0-5 Privacy policy** | `privacy.html` now matches the code: Circles, initials-only prayer requests, church-admin visibility, Resend emails and how to stop them, website sign-out, the deletion flow as deployed, and providers. | `tests/privacy-policy.test.mjs` checks that every third-party service the code calls is named, along with the features covered and the deletion wording. |
| **SOS-1 i18n init** | Eight pages never loaded `i18n.js`. They now initialise it and keep the reader's language. Their content is still English, so they declare `data-content-lang="en"` and stay left-to-right, because English laid out RTL garbles punctuation (screenshots checked). | `tests/i18n/run.cjs` pins the English-only list, so any other opt-out fails. Every other page must be Urdu RTL. Mutation-checked. |
| **Translation tests in CI** | iOS workflow web job runs `tests/i18n/run.cjs` and every root `node --test` file. | CI |
| **Account deletion (app)** | Verified the flow in `app-settings.html`: impact preview, explicit confirmation for owners, error never reported as success, device data kept. `cbMarks-synced` is now also cleared. | `offline-first` B10 (mock) |

## 2. Remaining risks

| Risk | Severity | Next step |
|---|---|---|
| **DEL-1** Account deletion fails for anyone who started a Circle (`follow_circles.owner_id ON DELETE RESTRICT`). Verified on the repo schema locally. | High: App Store 5.1.1(v) | Confirm with audit q5 and q7, then apply proposed §D |
| **SEC-1/2** Possible self-promotion to leader (`profiles.role`, `leader_invites`) | High if confirmed | Run `supabase-readonly-audit.sql`, then proposed §A/§B |
| **SEC-3/4/5** Email lookup, invite redemption, RLS on 16 tables with no schema in the repo | Medium | Audit queries; baseline the schema into `supabase/migrations/` (P0-1) |
| **BAND-1/2** Anon can delete Band data; password in page source | High (out of scope) | Separate decision (`band-security-note.md`) |
| Website: a second open tab can re-save account data after sign-out until it reloads | Low | Documented in `docs/privacy-storage.md` |
| Proverbs notes and study progress are not per-account (kept on sign-out) | Low | Documented; per-account buckets would be a feature change |
| First save after upgrading has no marks base, so a spiritual or discovery mark removed in that very first save stays in the account | Low | Remove it again after one sync |
| **Older clients (TestFlight build 3, website tabs opened before deploy) still save by delete-everything until 03 is applied** | High until 03 | See §7; apply 03 right after the website deploys |
| Translations: Daily SOS, Navigators and others are English-only; app Settings is mostly English; `auth.unsynced_signout_confirm` (Urdu) needs native review | Medium (Urdu users) | `docs/translation-gaps.md` |
| Not tested on a physical iPhone; deletion not run against production with disposable accounts | Medium | `docs/ios/account-deletion-live-status.md` checklist |
| CB-1/CB-2 (startup guards), T-5 (website CDN) from the audit | Medium | P1, not in Phase 1 scope |

## 3. Test results (local, this branch)

| Suite | Result |
|---|---|
| `node --test tests/*.test.mjs` (Growing Faith, Daily SOS ×4, device privacy, privacy policy) | 54 pass, 0 fail |
| `app` `npm test` (bundle content, then offline smoke, 63 pages) | ALL PASS |
| `app/tests/growing-faith-visual.mjs` (375/768/1440) | PASS |
| `app/tests/offline-first.mjs`: A airplane mode; B sync, incl. B11 (delta sync, long notes, older-build guard); C backup; D/D2 website | ALL PASS |
| `app/tests/navigation-audit.mjs` (59 screens × 3 sizes) | ALL PASS |
| `tests/i18n/run.cjs` (dictionary, 61 pages in Urdu, 4-1-1, Church Circle, studies, Arabic) | ALL PASS |
| `scripts/cb-sync-integrity-migration-test.sql` (Postgres 16) | ALL OK |
| `scripts/security-hardening-test.sql` (Postgres 16) | ALL PASS |
| `scripts/block-bulk-delete-test.sql` (Postgres 16) | ALL PASS |
| `docs/audit/supabase-readonly-audit.sql` (Postgres 16, read-only transaction) | runs clean |

### 3a. CI
See section 6. The Simulator job (`needs: web`) runs once the web job passes.
It was cancelled on earlier commits only because a newer push superseded the
run.

## 4. Database changes requiring approval (none applied)

Paths (all on this branch):

| Purpose | Path |
|---|---|
| Read-only security audit (catalog SELECTs in a `read only` transaction) | `docs/audit/supabase-readonly-audit.sql` |
| Audit findings and reviewed fixes | `docs/audit/supabase-security-audit.md` |
| Guard against older clients deleting records | `supabase/proposed/03_block_bulk_delete.sql` (+ `_rollback.sql`) |
| Security hardening §A–§D | `supabase/proposed/02_security_hardening.sql` (+ `_rollback.sql`) |
| Duplicate cleanup + unique indexes (optional) | `supabase/proposed/01_conversation_box_sync_integrity.sql` (+ `_rollback.sql`) |
| Required order, backup and rollback | `supabase/proposed/README.md` |
| Local tests (Postgres 16) | `scripts/block-bulk-delete-test.sql`, `scripts/security-hardening-test.sql`, `scripts/cb-sync-integrity-migration-test.sql` |

**Required order:**
1. Run the read-only audit and save the output.
2. Confirm a backup or PITR point, and export the three Conversation Box tables.
3. Merge (the website deploys).
4. Apply **03** promptly.
5. Ship a new TestFlight build.
6. Apply **02**, only the sections the audit confirms.
7. Optionally apply **01**.
8. Smoke-test after each step.

Rationale and rollback for each step are in `supabase/proposed/README.md`.

## 5. App Store readiness

| Item | Status |
|---|---|
| In-app account deletion present and honest | ✅ in code; ⚠️ **blocked for Circle owners (DEL-1)** until §D or an equivalent fix is applied |
| Privacy policy matches behaviour | ✅ (owner sign-off on wording still advised) |
| No personal giving or payment links in the app | ✅ enforced by test |
| No analytics or tracking SDK in the app | ✅ (GA stripped at build) |
| Only intended content bundled | ✅ report and test pages excluded. Band is still bundled (decide separately) |
| Offline-first with no account | ✅ suite A |
| User-generated content (Circles) has report and block | ✅ in schema and UI |
| Physical-device test, signed build with these changes | ❌ not done (needs an Apple device and signing). Installed today: TestFlight 1.0.0 (3), internal only |

**Verdict.** The code side is ready for a new TestFlight build. Before
submitting, resolve DEL-1 (apply §D after the audit) and run the deletion
checklist with disposable accounts on a device.

## 6. CI status
Final runs are listed in the summary message and the pull request.
Earlier iOS runs on this branch show "cancelled" only because a newer push
superseded them (workflow concurrency).

## 7. Backward compatibility: older installations and Conversation Box records

**Who runs old code.**
- The app has never been on the public App Store. The only installed build
  is **TestFlight 1.0.0 (3)**, internal testers only.
- The website has no offline cache: `service-worker.js` has no fetch handler.
  Every visitor gets the new code on their next page load. Only tabs left open
  from before the deploy keep running old code until they reload.

**What old code does.**
- It saves by deleting all of the user's `conversation_people`,
  `submitted_events` and `submitted_green_lights` rows, then inserting its own
  copy.
- It merges with the account only once, when the page opens.

**Can an old installation overwrite or delete records after the new sync is
deployed? Yes, until migration 03 is applied.** It cannot after.

| Scenario (no 03) | Result |
|---|---|
| A new device adds a person. An old device that opened earlier then saves. | The old device's delete-everything removes that person from the account. The new device's next open sees it as "removed in your account": the person leaves its list, and a copy is kept in Settings → Recovered from sync. **Recoverable, not lost**, but confusing. This is the same behaviour as before Phase 1, between any two old clients. |
| A new device's save was interrupted, leaving two versions, then an old device opens. | The old device may pick the older version and write it back. The new device keeps its own version, because it changed it locally, and re-uploads it. No loss. |
| An old device's save drops mid-way (the original D-1 window). | The account copy can be empty until that device saves again. Every device keeps its local copy, and new clients' mass-deletion guard refuses to treat an empty account as "delete everything". |

| Scenario (with 03) | Result |
|---|---|
| An old device saves | The delete-everything request is refused **before** anything is inserted. The account is unchanged, and the old device keeps its data. It still receives others' changes on open. Its own edits upload once it updates. Tested: database script plus the browser suite (`older app build: delete-everything save refused, every record kept`). |
| A new device saves | Unaffected: it deletes one person's version per request. The CI mock enforces this for every sync test. |
| Account deletion, server jobs | Unaffected: they don't run as `anon` or `authenticated`. |

**Other compatibility notes.**
- Existing records need no migration. The new client reads and writes
  today's schema and columns.
- Existing local data, URLs and accounts are unchanged.
- Migration 01 (unique indexes) must come after 03. Without 03, an old
  client's insert after its delete-all could hit a unique violation, which
  reopens the D-1 window.
- Recommendation: ship a new TestFlight build soon after merging, and ask
  testers to update. Expire build 3 in App Store Connect once they have.

## 8. Remaining security findings

Details: `docs/audit/supabase-security-audit.md`; Band:
`docs/audit/band-security-note.md`.

| ID | Severity | Status | Proposed fix |
|---|---|---|---|
| DEL-1 Circle owners cannot delete their account (FK `RESTRICT`) | High, App Store 5.1.1(v) | Verified on the repo schema | 02 §D |
| SEC-1 Users may be able to set `profiles.role = 'leader'` | High | Unverified (audit q2, q6, q8) | 02 §A |
| SEC-2 Non-leaders may be able to create and redeem leader invites | High | Unverified (q2) | 02 §B |
| SEC-3 Email → account ID lookup callable too widely | Medium | Unverified (q4, q5) | 02 §C + reviewed body |
| SEC-4 `redeem_leader_invite` checks unknown | Medium | Unverified (q5) | Review the body |
| SEC-5 16 tables with no schema in the repo; cross-account RLS unknown | Medium | Unverified (q1–q3) | Baseline the schema into migrations |
| DEL-3 `delete_my_account` coverage unknown | Medium | Unverified (q5, q7) | Extend if needed |
| MAP-1 `conversation_events` insert policy not in the repo | Low | Unverified | Confirm `user_id = auth.uid()` |
| **BAND-1** Anyone with the link can delete or rewrite Band data (`band_apply` executable by anon, including `delete_city` and `remove_leader`) | **High** | Verified (repo) | Separate decision: leader-only function for destructive operations |
| **BAND-2** Band settings password is in the page source (`band.html:811–818`) | Medium | Verified | Replace with a server-side leader check |
| Band ships in the iOS bundle | Low | Verified | Exclude if not intended for the app |

## 9. Decisions requiring your approval

1. **Merge the Phase 1 PR** (this deploys the website from `main`).
2. **Run the read-only audit SQL** in production and share the output.
3. **Apply 03** right after the website deploy. Trade-off: TestFlight build 3
   stops uploading edits until it is updated. It can no longer delete
   records.
4. **Ship a new TestFlight build** and retire build 3.
5. **02, section by section**, after the audit:
   - §A role guard;
   - §B leader-only invites;
   - §C revoke anon email lookup (plus the reviewed body);
   - §D Circle handover on account deletion. Product choice: give the Circle
     to the longest-standing member, or remove the Circle?
6. **01 (optional)**: dedupe exact copies and add unique indexes.
7. **Band**: whether to lock destructive operations to leaders, and whether
   Band belongs in the app.
8. **Wording**: the privacy policy changes, and the Urdu sign-out warning
   (needs native review).
9. **English-only pages**: accept the eight pages declared English-only for
   now, or schedule their translation.
