# OBEY.TOOLS Phase 1: post-launch stabilization, closeout report

Updated December 10, 2026. Band is out of scope (`band-security-note.md`).
Finding IDs refer to `docs/audit/README.md`.

**How to read the labels.**
- **Verified here:** checked from this repository or this session, with
  the evidence named.
- **Owner-reported:** checked by the owner in production; not re-measured here.
- **Not yet verified:** assumed, with the step that would verify it.

## 0. Status at a glance

| Item | Status |
|---|---|
| Website on `main` (`8dd11cb`, PR #327) deployed to GitHub Pages | **Verified here.** The Pages build for `8dd11cb` succeeded, and the live `conversation-box.html` is byte-identical to `main` and calls `cb_sync`. |
| Migration 04 applied in production | **Owner-reported:** 368 people, 416 events and 27 green lights preserved; unique stable ids; matches the private backup; `cb_sync` installed. |
| Anonymous access refused in production | **Verified here** against the live API: `cb_sync`, inserts and deletes on the three sync tables, deletes of marks, and reads of the archive all return `42501`. Anonymous reads of people return nothing. |
| Live site runtime | **Verified here:** all 60 root pages load (200) with no JavaScript errors and no failed requests to obey.tools, Supabase or the CDN. Signed out, Conversation Box keeps a person across reloads and makes no account writes. |
| Signed-in production smoke test | **Not yet verified.** Signup needs email confirmation, so no test account could be created from here. The script is ready: `scripts/production-smoke/cb-sync-smoke.mjs` (§2a). |
| CI on `main` | Circles, Daily SOS, Pages and the iOS web job: **success**. The iOS Simulator job was **cancelled after 15 minutes waiting for a macOS runner** (no steps ran). It can't be re-run from here; the same code passed the Simulator job on this branch (§6). |
| Migrations 05 (security, deletion hand-over) and 06 (retention) | **Proposed, not applied.** Tested locally and in CI with rollbacks. The owner approved the rules they implement: networks pass only to another eligible leader, and removed people are kept 30 days (§4b, §4c). |
| Next TestFlight build | Prepared (`docs/ios/next-testflight-release.md`). It needs the owner to run the workflow and a physical iPhone. |

## 1. Resolved findings

| Finding | What changed | Regression coverage |
|---|---|---|
| **P0-0 CI red** | The Follow Daily hub tests assert the hub's four practices; none were loosened. | `tests/growing-faith.test.mjs`, `app/tests/growing-faith-visual.mjs` |
| **S-3 / P0-3 Sign-out leak** | Every website sign-out removes every account-tied browser key. Anonymous data is kept. There is a warning before discarding unsynced edits. The app still keeps device data. | `tests/device-privacy.test.mjs` (full key inventory); `offline-first` D2. Mutation-checked. |
| **D-1 / P0-4 Delete-before-insert** | Conversation Box syncs through the authenticated `cb_sync` RPC with stable record ids (migration 04, **applied**). Each save is one transaction, compare-and-swap per record; retries are idempotent. Removals are archived. Older clients cannot write. | `offline-first` B11–B13; `scripts/cb-transactional-sync-test.sql`; real concurrent transactions; real-browser e2e on Postgres. Mutation-checked. |
| **App Store bundle** | The ministry report and personal giving links are excluded from the app. | `app/tests/bundle-content.mjs` |
| **S-5 / P0-5 Privacy policy** | Matches the code. It now also covers the removed-people archive and the maintenance copies. | `tests/privacy-policy.test.mjs` |
| **SOS-1 i18n init**, translations in CI | i18n is on every page; eight English-only pages are declared. | `tests/i18n/run.cjs` |
| **Account deletion dialog** | It now names Circles and networks that will be handed on, once the server reports it (05). Before 05 nothing changes. | `offline-first` B10 (both states) |
| **TestFlight releases** | Manual, from `main` only. The automatic upload from an old feature branch is removed. | Workflow guard |

## 2. Production verification (this session)

Network access to `obey.tools`, the Supabase API and the supabase-js CDN was
granted to this session for these checks. No account or data was created or
changed in production.

| Check | Result |
|---|---|
| Pages build for `8dd11cb` | success |
| Live `conversation-box.html` vs `main` | identical (157,137 bytes); contains `cb_sync` |
| 60 live pages: status, JavaScript errors, failed requests | 60 × 200, 0 errors |
| Signed out: add a person, reload | kept; 0 account writes; 0 errors |
| Anonymous `cb_sync` | `42501 permission denied for function cb_sync` |
| Anonymous insert or delete on `conversation_people`; delete on `submitted_events` (filters matching nothing) | `42501` each |
| Anonymous read of `conversation_people_removed` | `42501` |
| Anonymous read of `conversation_people` | `[]` (RLS) |
| API from the app's origin (`capacitor://localhost`), preflight for `cb_sync` and sign-in | 200, `access-control-allow-origin: *` |

### 2a. Signed-in smoke test: ready, not run

`scripts/production-smoke/cb-sync-smoke.mjs` covers:
- add, edit, rename and move (same record id);
- a second device;
- concurrent edits (one device's save held until the other commits; both
  versions kept);
- a 34,000-character multilingual note, exact on both devices;
- spiritual and discovery marks;
- offline then reconnect (exactly once);
- older-build writes (delete-all, insert, overwrite, delete marks) refused;
- removal archived.

Safety:
- Every record is named `ZZ-SMOKE-<run>-…`.
- It refuses to start if the account holds any other Conversation Box data,
  and checks that before any page can sync.
- It removes everything it created, even after a failure.
- It prints the one owner-only SQL line that clears the account's ZZ-SMOKE
  archive rows.

Checked here only for its guards (missing settings exit, failed sign-in exit);
its full run needs a test account.

Run it from any computer with Node 22:
```bash
npm i --no-save playwright && npx playwright install chromium
```
```bash
OBEY_SMOKE_EMAIL=… OBEY_SMOKE_PASSWORD=… OBEY_SMOKE_CONFIRM=production node scripts/production-smoke/cb-sync-smoke.mjs
```

## 3. Test results

| Suite | Result |
|---|---|
| `node --test tests/*.test.mjs` | pass (privacy policy now 4 tests) |
| `app` `npm test` (bundle content, 63-page offline smoke) | ALL PASS |
| `app/tests/offline-first.mjs` (A, B incl. B10 deletion preview and B11–B13 sync, C, D/D2) | ALL PASS |
| `tests/i18n/run.cjs` | ALL PASS |
| `scripts/cb-transactional-sync-test.sql`, concurrency script, `conversation-box-sync.e2e.mjs` (20 checks), both Circles e2e | PASS (CI `cb-sync-integrity`, `browser-e2e`) |
| `scripts/security-account-deletion-test.sql` (05: A–E, no eligible leader, re-apply, rollback) | ALL PASS (Postgres 16, local). Mutation-checked, each of these fails it: network heirs not required to be leaders; another leader's checklist not detached before a no-leader network is deleted; a no-leader network deleted outside the confirmed path; checklists or Circles deleted instead of handed on. (An earlier run also failed it with the invite read restriction removed.) |
| `scripts/retention-test.sql` (06, rollback) | ALL PASS (Postgres 16, local). Mutation-checked: a 29-day or 31-day period, or a purge without the date condition, fails it. |
| `docs/audit/supabase-readonly-audit.sql` incl. new query 14 | runs clean in a read-only transaction |

**Test hardening (December 10).** One 05 check passed with the code it
protects removed. When a row had been cascaded away, the check compared
`(select …) <> value`, which is NULL for a missing row, and `if NULL` does
nothing, so the test stayed silent. That check now requires the row to
exist with the expected values (`if not exists (… and network_id is null
and created_by = …)`). It was re-run with the detach step removed: the old
check passed, the new one fails. Every other value assertion in the 04, 05
and 06 tests now uses `is distinct from`, which treats a missing row as a
mismatch. The 05 preflight checks use it too, so a missing column aborts.
All three suites still pass.

## 4. Database changes

| Migration | Status | Path |
|---|---|---|
| 04 Conversation Box transactional sync | **Applied** (owner). Do not reapply. | `supabase/proposed/04_conversation_box_transactional_sync.sql` |
| 05 Security and account deletion | Proposed | `supabase/proposed/05_security_and_account_deletion.sql` (+ rollback) |
| 06 Retention | Proposed | `supabase/proposed/06_retention.sql` (+ rollback) |
| 01, 02, 03 | **Withdrawn**, removed from the branch. Never apply. | n/a |

Order, preflight and verification: `supabase/proposed/README.md`.
Backup, off-site strategy and retention: `docs/operations/backup-and-retention.md`.

### 4a. What 05 does, by production finding

| Finding (production audit) | 05 | Workflows kept (tested) |
|---|---|---|
| Role protection covers UPDATE, not INSERT | INSERT by a client may set `role` only to `user` or null | Sign-up (`auth.js` inserts `role: 'user'`); invite redemption (SECURITY DEFINER) still grants `leader` |
| Invite SELECT/UPDATE too permissive | Restrictive policies: read own invites only. Update only own pending invites, and only to `revoked`. UPDATE privilege narrowed to the `status` column. | Leaders create, list and revoke invites; invitees redeem via RPC |
| Email lookup callable anonymously | EXECUTE revoked from `public` and `anon`; kept for `authenticated` | Signed-in collaborator lookup in MAWL |
| Circle ownership blocks deletion | At deletion, the Circle passes to another steward, else the longest-standing member, who becomes steward (the `follow_circle_transfer` model). A Circle with no one else is removed. | Covers every deletion path, including the dashboard (trigger on `auth.users`) |
| Networks and MAWL block deletion | A network passes only to another member who is a leader (§4b). A checklist passes to a collaborator, else the network owner or heir. Attribution columns become SET NULL, so other leaders' progress and sections are **kept** (before, the owner path deleted them). Only shared things with no eligible member still need the explicit "DELETE SHARED DATA" confirmation. | The preview counts only what would still be destroyed |

**Assumptions 05 checks before changing anything:**
- the columns it reads exist;
- the `profiles.role` type and default are as expected;
- RLS is on (not forced) for `leader_invites`;
- `redeem_leader_invite` is SECURITY DEFINER;
- the deployed owner-deletion function is the reviewed one.

If any fails, the whole migration aborts with nothing changed.

**Not checkable from here; the reviewer confirms with audit query 14:**
- the deployed body of `delete_my_account`;
- that no other blocking foreign keys exist.

**Ministry-model choice:** network heirs must be leaders. **Approved by the
owner on December 10.**

### 4b. Network with no eligible leader

An eligible leader is another member of that network whose profile role is
`leader`. A leader who isn't a member, or a member who isn't a leader, is
not eligible. When there is none (all verified here by
`scripts/security-account-deletion-test.sql`, locally):

| Path | Result |
|---|---|
| Deletion preview | Counts the network as owned content (`owned_networks`), not as handed on. The app explains that no other leader can take it over, and deletion waits for the "DELETE SHARED DATA" confirmation (`offline-first` B10). |
| Ordinary deletion (`delete_my_account`) | Refused. The account, profile, network and memberships are unchanged. |
| Dashboard / admin deletion (`delete from auth.users`) | Refused the same way, nothing changed. |
| Confirmed deletion | The network and its memberships are deleted. Checklists other leaders created in it are detached first and stay theirs. It is never handed to a non-leader. |
| A leader joins before deletion | The network is no longer counted as owned. Deletion hands it to that leader, who takes the owner role. |

05's preflight aborts if `mawl_checklists.network_id` is NOT NULL in
production, because those checklists could not then be kept.

### 4c. Retention of removed people (06)

The owner approved 30 days on December 10. Verified here by
`scripts/retention-test.sql`, locally:

- Removed more than 30 days ago (31 days, 30 days and 1 hour, and another
  account's 45-day-old row): purged.
- Removed less than 30 days ago (29 days and 23 hours, 29 days): kept and
  restorable.
- A second purge removes nothing more. Clients cannot call the purge.

**Not yet verified:** the daily schedule. pg_cron isn't installed locally,
so 06 printed its notice instead. After applying 06, confirm the job with
`select * from cron.job where jobname = 'purge-removed-conversation-people'`.

## 5. App Store readiness

| Item | Status |
|---|---|
| In-app account deletion | ✅ in code; ⚠️ **still blocked for Circle owners, and destructive for network owners, until 05** |
| Privacy policy matches behaviour | ✅ for today's production; hand-over and 30-day text are ready for when 05 and 06 apply (§9) |
| No giving or payment links in the app; no tracking SDK | ✅ enforced by test |
| Offline-first without an account | ✅ |
| Signed build with Phase 1 changes, physical iPhone | ❌ prepared, not done (`docs/ios/next-testflight-release.md`) |

## 6. CI status (final)

| Workflow | `main` (`8dd11cb`) | This branch (closeout) |
|---|---|---|
| Follow Daily Circles | success | see PR checks |
| iOS app: web job | success | see PR checks |
| iOS app: Simulator | cancelled: no macOS runner within 15 minutes, 0 steps ran | see PR checks |
| pages build and deployment | success | n/a |

## 7. Backward compatibility

With 04 applied, older installs (TestFlight build 3, website tabs opened
before the deploy) can read the Conversation Box but cannot write.
Delete-all, insert and overwrite are refused for any account size (verified
in tests; anonymous refusal verified in production). Their edits stay on the
device until they update. 05 and 06 don't change any client-facing API that
older builds use.

## 8. Remaining risks and security findings

| Risk | Severity | Next step |
|---|---|---|
| Circle owners cannot delete their account; network owners can only by destroying shared networks | High (App Store 5.1.1(v)) | Review and apply 05 |
| Profile INSERT can set a role; invites readable and updatable too widely; anonymous email lookup | High / Medium (confirmed in production) | Review and apply 05 |
| `redeem_leader_invite` checks (pending, expiry, single use, email match) | Medium | Review its body (audit q5) |
| Signed-in behaviour on production not yet smoke-tested | Medium | Run §2a with a test account |
| Removed people kept indefinitely; a deleted account's rows remain in maintenance copies | Medium (privacy) | Approve and apply 06 |
| Free plan: no restorable platform backups; no off-site backup yet | High (data loss) | Set up `docs/operations/backup-and-retention.md` §3 |
| Physical-iPhone acceptance not done | Medium | Checklist in `docs/ios/next-testflight-release.md` |
| App Store Connect API key is stored in GitHub secrets (existing design) | Low | Keep, or move signing off GitHub; revoke the key if unused |
| SEC-5: 16 tables with no schema in the repo | Medium | Baseline the production schema (no data) into `supabase/migrations/` |
| **BAND-1/2** | High (out of scope) | Separate decision |
| Translations: several English-only pages; Urdu sign-out warning needs native review | Medium | `docs/translation-gaps.md` |

## 9. Decisions requiring your approval

1. **Review and apply 05.** Confirm the ministry rules first:
   - Circle → another steward, else the longest-standing member.
   - Network → another member who is a leader.
   - Checklist → a collaborator, else the network owner.
   - Shared things with no eligible member are still deleted only with
     explicit confirmation.
   - When 05 is applied, replace the privacy sentence beginning "If you own a
     shared network or checklist" with:
     > "If you started a Circle, network or checklist that others use, it
     > passes to another member (for networks, another leader) when you
     > delete your account. Anything no one else can take over is deleted
     > only after you confirm."
2. **Apply 06** (30 days approved December 10). Then add to the privacy policy:
   > "Removed Conversation Box people are kept in your account's archive for
   > 30 days, then deleted. When you delete your account, your data is also
   > removed from our maintenance copies."
3. **Off-site backup** per the operations document. Drop the maintenance
   copies no earlier than January 8, 2027, after a fresh off-site dump.
4. **Run the signed-in smoke test** with a dedicated test account.
5. **Run the TestFlight workflow from `main`**, complete the device checklist,
   then expire build 3.
6. **Band**, separately.
