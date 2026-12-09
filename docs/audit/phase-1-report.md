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
| **D-1 / P0-4 Delete-before-insert** | The Conversation Box push never bulk-deletes. It reads the account copy first, inserts new and changed rows, then deletes only the exact old versions this device last synced. Rows changed on another device are never deleted. On read, duplicate versions resolve, and the losers are kept in recovery. The last-synced state advances only after full success. Marks and green lights work the same way (`cbMarks-synced`). | `offline-first` B11 (11 checks) covers: no delete-all request, edit, interrupted save, failed save, retry, duplicates, two devices, removal, marks, and offline then reconnect. Existing B1–B10 still pass. |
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
| First push after upgrading has no marks base, so a mark removed in that first save stays in the account until the next one | Low | Self-heals on the next save |
| Translations: Daily SOS, Navigators and others are English-only; app Settings is mostly English; `auth.unsynced_signout_confirm` (Urdu) needs native review | Medium (Urdu users) | `docs/translation-gaps.md` |
| Not tested on a physical iPhone; deletion not run against production with disposable accounts | Medium | `docs/ios/account-deletion-live-status.md` checklist |
| CB-1/CB-2 (startup guards), T-5 (website CDN) from the audit | Medium | P1, not in Phase 1 scope |

## 3. Test results (local, this branch)

| Suite | Result |
|---|---|
| `node --test tests/*.test.mjs` (Growing Faith, Daily SOS ×4, device privacy, privacy policy) | 54 pass, 0 fail |
| `app` `npm test` (bundle content, then offline smoke, 63 pages) | ALL PASS |
| `app/tests/growing-faith-visual.mjs` (375/768/1440) | PASS |
| `app/tests/offline-first.mjs` (A airplane mode, B sync incl. B11, C backup, D/D2 website) | ALL PASS |
| `app/tests/navigation-audit.mjs` | see §3a |
| `tests/i18n/run.cjs` (dictionary, 61 pages in Urdu, 4-1-1, Church Circle, studies, Arabic) | ALL PASS |
| `scripts/cb-sync-integrity-migration-test.sql` (Postgres 16) | ALL OK |
| `scripts/security-hardening-test.sql` (Postgres 16) | ALL PASS |
| `docs/audit/supabase-readonly-audit.sql` (Postgres 16, read-only transaction) | runs clean |

### 3a. CI
See section 6. The Simulator job (`needs: web`) runs once the web job passes.
It was cancelled on earlier commits only because a newer push superseded the
run.

## 4. Database changes requiring approval (none applied)

1. `supabase/proposed/01_conversation_box_sync_integrity.sql` (+ rollback):
   - dedupes exact duplicate rows, with a backup;
   - adds unique indexes.
   The app fix does not need it.
2. `supabase/proposed/02_security_hardening.sql` (+ rollback). Apply per
   section, only once the read-only audit confirms the gap:
   - §A profile role guard;
   - §B leader-only invitations (needs RLS on);
   - §C no anon email lookup;
   - §D Circle handover on account deletion.
3. Reviewed replacement for `get_leader_id_by_email`, in
   `supabase-security-audit.md` (needs the return type confirmed first).

Order: read-only audit → mark findings → 02 (confirmed sections) → 01 → smoke test.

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
| Physical-device test, signed build with these changes | ❌ not done (needs an Apple device and signing) |

**Verdict.** The code side is ready for a new TestFlight build. Before
submitting, resolve DEL-1 (apply §D after the audit) and run the deletion
checklist with disposable accounts on a device.

## 6. CI status
Filled in at the end of the session; see the final summary message.
