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
| **D-1 / P0-4 Delete-before-insert** | Conversation Box sync now uses stable record ids and one authenticated RPC, `cb_sync` (proposed migration 04). Each save is one transaction, compare-and-swap per record on its revision. A stale edit gets the stored version back, which the device keeps in Recovered from sync before saving on top. Retries are idempotent. Removals are kept server-side. The client makes no direct INSERT or DELETE. Last-synced state advances only after success. This replaces the earlier delta push with prefix/suffix matching and migration 03, both withdrawn after independent review. | `offline-first` B11–B13 (mock mirroring 04); `scripts/cb-transactional-sync-test.sql`; real concurrent transactions; real-browser e2e on Postgres (`conversation-box-sync.e2e.mjs`). Mutation-checked. |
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
| **Older clients (TestFlight build 3, website tabs opened before deploy)** can delete-all until 04 is applied; afterwards they are read-only for the Conversation Box until updated | High until 04 | See §7; apply 04, then merge |
| Translations: Daily SOS, Navigators and others are English-only; app Settings is mostly English; `auth.unsynced_signout_confirm` (Urdu) needs native review | Medium (Urdu users) | `docs/translation-gaps.md` |
| Not tested on a physical iPhone; deletion not run against production with disposable accounts | Medium | `docs/ios/account-deletion-live-status.md` checklist |
| CB-1/CB-2 (startup guards), T-5 (website CDN) from the audit | Medium | P1, not in Phase 1 scope |

## 3. Test results (local, this branch)

| Suite | Result |
|---|---|
| `node --test tests/*.test.mjs` (Growing Faith, Daily SOS ×4, device privacy, privacy policy) | 54 pass, 0 fail |
| `app` `npm test` (bundle content, then offline smoke, 63 pages) | ALL PASS |
| `app/tests/growing-faith-visual.mjs` (375/768/1440) | PASS |
| `app/tests/offline-first.mjs`: A airplane mode; B sync, incl. B11 (two devices, interrupted and lost-reply saves), B12 (single-person account and older build, long multilingual note, marks, offline), B13 (legacy duplicates); C backup; D/D2 website | ALL PASS; mutation-checked |
| `app/tests/navigation-audit.mjs` (59 screens × 3 sizes) | ALL PASS |
| `tests/i18n/run.cjs` (dictionary, 61 pages in Urdu, 4-1-1, Church Circle, studies, Arabic) | ALL PASS |
| `scripts/security-hardening-test.sql` (Postgres 16) | ALL PASS |
| `scripts/cb-transactional-sync-test.sql` (Postgres 16): migration keeps rows, old-client writes refused on a single-person account, CAS, idempotent retry, long multilingual notes, rolled-back transaction, removal kept, isolation, rollback | ALL PASS |
| `scripts/cb-transactional-sync-concurrency.sh`: two real concurrent transactions on one record | PASS (A ok, B conflict, 1 row) |
| `scripts/e2e/conversation-box-sync.e2e.mjs`: real browser, real Postgres + RLS + 04 (20 checks) | PASSED; mutation-checked |
| `scripts/e2e/circle-conversations.e2e.mjs`, `circles-unified.e2e.mjs` with 04 loaded | PASSED |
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
| Conversation Box transactional sync (stable ids, `cb_sync` RPC, old clients read-only) | `supabase/proposed/04_conversation_box_transactional_sync.sql` (+ `_rollback.sql`) |
| Security hardening §A–§D | `supabase/proposed/02_security_hardening.sql` (+ `_rollback.sql`) |
| Required order, backup and rollback | `supabase/proposed/README.md` |
| Local and CI tests | `scripts/cb-transactional-sync-test.sql`, `scripts/cb-transactional-sync-concurrency.sh`, `scripts/e2e/conversation-box-sync.e2e.mjs`, `scripts/security-hardening-test.sql` |
| Withdrawn (superseded by 04) | `01_conversation_box_sync_integrity.sql`, `03_block_bulk_delete.sql`: removed from the branch |

**Required order:**
1. Run the read-only audit and save the output.
2. Confirm a backup or PITR point, and export the three Conversation Box tables.
3. Apply **04** (after independent review).
4. Merge right after (the website deploys).
5. Ship a new TestFlight build.
6. Apply **02**, only the sections the audit confirms.
7. Smoke-test after each step.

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

**What old code does.** It saves by deleting all of the user's
`conversation_people`, `submitted_events` and `submitted_green_lights` rows,
then inserting its own copy. It merges with the account only once, when the
page opens.

**Can an old installation overwrite or delete records once migration 04 is
applied? No.** 04 revokes INSERT, UPDATE, DELETE and TRUNCATE on the three
tables from `anon` and `authenticated`. Every write an old build can make is
refused by the database, whatever the account size. This includes a
single-person account, the gap the review found in the withdrawn 03.
Old builds can still read, so they keep showing account data. Their own edits
stay on the device until they update.

| Scenario (with 04) | Result | Tested by |
|---|---|---|
| Old build, single-person account: delete-all, re-insert, overwrite | All refused; the record is unchanged (same id, revision 1) | SQL test §2; e2e §1; `offline-first` B12 |
| Old build deletes progress marks | Refused | SQL test; e2e §1 |
| Two current devices edit the same person at the same moment | One record. The first commit wins; the second gets `conflict` with the stored version, keeps it in Recovered from sync, then saves on top of it. Neither text is lost. | Real concurrent transactions (`cb-transactional-sync-concurrency.sh`); e2e §2; B11 |
| Connection drops before the server commits | Account unchanged; the device keeps its edits and does not mark them synced | SQL rollback test; e2e §4; B11 |
| Server commits, then the reply is lost | Saved exactly once. The retry returns `ok` with no new revision and no duplicate. | e2e §4; B11 |
| Long multilingual note (~34k characters: Arabic, Chinese, Cyrillic, Korean, Devanagari, emoji), edited in the middle | One record, exact text on both devices. The note travels in the RPC body, so URL length no longer matters. | e2e §3; B12; SQL test (50,000-character limit) |
| A person removed on one device | Moved to `conversation_people_removed`, which the owner can read, and recoverable | SQL test; e2e §5 |
| Legacy same-name rows already in the account | 04 keeps every row and gives each an id. The current client keeps the newest per name, identically on every device, and removes the others through `cb_sync` with a copy in recovery. | B13; SQL test |

**Order.** Without 04, the new website keeps its device copy and does not
write: its first read selects `record_id`, which fails. Old clients could still
delete-all in that window. So apply **04 first, then merge** (§4).
Either order is non-destructive.

**Why stable ids and an RPC replace the earlier workarounds.**
- The withdrawn 03 refused only deletes spanning several people, so an old
  build could still empty a single-person account.
- The withdrawn prefix/suffix matching needed delete-then-insert across
  several requests, so a dropped connection or a concurrent edit could fall
  between them.
- `cb_sync` runs each save as one transaction, under a per-user advisory lock.
  Each record is compare-and-swap on its revision, and an equal-content retry
  is idempotent.
- The client no longer issues any DELETE or INSERT to these tables.

**Residual points for the independent reviewer.**
- 04 adds `record_id`, `rev` and `updated_at`, backfilled with defaults.
  On a large table, adding a volatile default rewrites the table under a lock;
  confirm the row count (audit q12) first.
- Removed records are kept indefinitely; decide on a retention period.
- Run audit q13 first: any production-only writer of these tables loses
  direct access after 04.

**Other notes.** Existing local data, URLs and accounts are unchanged.
Ship a new TestFlight build soon after merging, and expire build 3 once
testers have updated.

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

1. **Independent review of migration 04** (`supabase/proposed/04_conversation_box_transactional_sync.sql`), then **apply 04**. Trade-off: until testers update, TestFlight build 3 and website tabs opened before the deploy are read-only for the Conversation Box. They keep their edits but cannot upload them.
2. **Merge the Phase 1 PR right after 04** (this deploys the website from `main`).
3. **Run the read-only audit SQL** in production first, and share the output. Stop if query 13 shows a writer outside this repository.
4. **Ship a new TestFlight build** and retire build 3.
5. **02, section by section**, after the audit:
   - §A role guard;
   - §B leader-only invites;
   - §C revoke anon email lookup (plus the reviewed body);
   - §D Circle handover on account deletion. Product choice: give the Circle
     to the longest-standing member, or remove the Circle?
6. **Retention** for `conversation_people_removed` (kept indefinitely today).
7. **Band**: whether to lock destructive operations to leaders, and whether
   Band belongs in the app.
8. **Wording**: the privacy policy changes, and the Urdu sign-out warning
   (needs native review).
9. **English-only pages**: accept the eight pages declared English-only for
   now, or schedule their translation.
