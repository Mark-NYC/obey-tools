# Next TestFlight release (after Phase 1)

## What's verified (from this repository, December 9, 2026)

- **Bundle contents.** `npm run build` from `main` (`8dd11cb` plus this
  branch) produces the app bundle. It includes:
  - the transactional Conversation Box sync (`cb_sync`);
  - the deletion dialog's hand-over line;
  - the updated privacy policy;
  - supabase-js vendored, so there's no CDN at runtime;
  - and it excludes the ministry report and giving links.

  `npm test` (bundle content and 63-page offline smoke) and
  `offline-first.mjs` both pass.
- **Production API.** The bundle points at `mjiswwujcsmayuytoaul.supabase.co`
  with the public key. The API answers the app's origin
  (`capacitor://localhost`) for sync and sign-in (CORS preflight 200).
- **Migration 04 is live,** so the new build syncs on first open.
- **Build number.** It is the TestFlight workflow's run number, so the next
  run is 9 or higher, above the installed build 3. Version stays 1.0.0;
  the app has never been released, so there's no reason to bump it.
- **Release workflow.** The TestFlight workflow now runs only by hand, and
  only from `main`. The automatic upload from an old feature branch is gone.

Not verified here: the signed build itself, and anything on a physical iPhone.

## Steps that need Apple access (owner)

1. **Merge** the Phase 1 closeout PR into `main`. The workflow change takes
   effect from `main`.
2. GitHub → **Actions** → **TestFlight** → **Run workflow** → branch **main**
   → **Run workflow**.
   - It runs the offline and sync tests first, then signs and uploads (about
     20 minutes).
   - The run summary shows `OBEY.TOOLS 1.0.0 (N)`. Note N.
   - The secrets it needs are already set (`ASC_KEY_ID`, `ASC_ISSUER_ID`,
     `ASC_KEY_P8`, `APPLE_TEAM_ID`). If it says they're missing, see
     `docs/ios/testflight.md`.
3. Wait for Apple's processing email (5–30 minutes).
4. App Store Connect → **TestFlight** → the new build → paste the release
   notes below into **What to Test**. Export compliance is already answered
   in `Info.plist` (`ITSAppUsesNonExemptEncryption` = false).
5. On the iPhone: TestFlight → OBEY.TOOLS → **Update**. Run the checklist
   below.
6. **Retire build 3** only after every tester is on the new build: App Store
   Connect → TestFlight → build 3 → **Expire Build**. Build 3 can still read
   Conversation Box data but cannot save it, because migration 04 refuses
   its writes.

No Xcode is needed: signing happens on GitHub's macOS runner with a
temporary certificate that is revoked after upload.

## TestFlight release notes (What to Test)

> **What's new**
> - Conversation Box sync is safer. Each change is saved as one step, and edits on two devices never overwrite each other. If both change the same person, the other version is kept in Settings → Recovered from sync.
> - Removed people can be recovered from your account.
> - Long notes in any language sync reliably.
> - Privacy policy updated.
>
> **Please test**
> - Your existing people and notes are all there after updating.
> - Add, edit, move and remove a person, then check on a second device or the website.
> - Airplane mode: make changes, reconnect, and confirm they sync.
> - Sign out, and Settings → Delete account (use a test account only).

## Physical-device acceptance checklist

Use a test account for every step that changes account data. Tick each step
and note the build number.

| # | Check | Pass |
|---|---|---|
| 1 | **Update keeps data.** Before updating, note the counts in each Conversation Box column. After updating from build 3: same people, notes, next steps, colours and dates. | ☐ |
| 2 | **Sync.** Add a person on the iPhone, then open obey.tools/conversation-box.html signed in as the same account: the person is there. Edit the note on the website and reopen the app: the edit arrives. | ☐ |
| 3 | **Move, rename, remove.** Each one shows on the other device. A removed person does not come back. | ☐ |
| 4 | **Same person on two devices.** Edit one person's note on both devices within a few seconds. One version shows; the other is in Settings → Recovered from sync. | ☐ |
| 5 | **Airplane mode.** Turn it on, then add a person and edit a note: both work and stay after closing and reopening the app. | ☐ |
| 6 | **Reconnect.** Turn airplane mode off and open Conversation Box: the changes reach the website within a minute, each exactly once. | ☐ |
| 7 | **Long note.** Paste a long note with Urdu or Arabic text: it appears identically on the website. | ☐ |
| 8 | **Navigation.** Visit every tab and tool, and go back from each: no blank screens, no dead links, no web address bar. | ☐ |
| 9 | **Sign-out.** Settings → Sign out: the device keeps its data (app behaviour); signing in again restores sync without duplicates. | ☐ |
| 10 | **Account deletion** (test account only). Settings → Delete account: the summary is clear; cancel works; confirm deletes the account; the device data stays; signing in with that account fails. | ☐ |
| 11 | **Privacy and settings.** Settings → Privacy policy opens and matches obey.tools/privacy.html; data export works; the language switch works (try Urdu). | ☐ |
| 12 | **Stability.** Use the app for 10 minutes across tools: no crash, no freeze. If it crashes, send the TestFlight crash report from the prompt. | ☐ |

If anything fails, note the step number, the build number and a
screenshot. Don't expire build 3 until all steps pass.
