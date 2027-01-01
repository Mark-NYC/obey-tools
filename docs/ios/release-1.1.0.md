# iOS 1.1.0 release

> Released December 31, 2026. Use `release-1.2.0.md`.

Store text lives in `app/store/` and screenshots in `app/store/screenshots-6.9/` (1320 × 2868) and `screenshots-6.3/` (1206 × 2622).
This replaces the November draft in `app-store-release-packet.md`.

Live today: 1.0.0, released December 6, 2026, built from `d9d13b4`. People on
1.0.0 can't save Conversation Box changes to their account (their phone keeps
them); 1.1.0 fixes that. The description is the published one plus Follow Daily
and Circles, without the `**` marks that the App Store shows as plain text.

## Before submitting

1. Done 2026-12-30: Circle leaders can delete their account
   (`supabase/migrations/20261230205036_circle_owner_account_deletion.sql`).
2. Raise the sending limit on the email provider. New accounts and password
   resets failed on December 30, 2026 because the daily limit was reached.
3. Done 2026-12-30: merged to `main`.
4. Create a demo account (below).
5. Test the TestFlight build on a real iPhone: `development.md` has the checklist.
6. Confirm permission for the Bible texts in the app (ESV and the others).

## Release

GitHub → Actions → **App Store Release Build** → Run workflow, once per step:

| Action | What it does |
|---|---|
| `inspect` | Shows what is in App Store Connect. Changes nothing. |
| `upload` | Tests, signs and uploads the build. Its summary shows the build number. |
| `prepare` + build number | Creates or renames the version page, sets the text, attaches the build. Doesn't submit. |
| `submit` + build number | Sends that version to App Review. |

`prepare` keeps the release setting, screenshots, contact and demo details that
are already in App Store Connect. Apple allows What's New only on an update, so
it is skipped if no version has been released before.

By hand, between `prepare` and `submit`: add the screenshots, the review notes
and demo login, and check the privacy answers and age rating.

## App Review notes (paste into App Store Connect)

> OBEY.TOOLS helps people read the Bible, practice what Jesus taught and share it with others. The core tools are inside the app and work in airplane mode. No account is needed to use them.
>
> Native features: offline tools, local daily reminders, the iOS share sheet, and backups of your data to a file.
>
> An account is optional. It syncs data between devices and lets people join a Circle, a small invitation-only group. To see one, sign in with the demo account, open Follow Daily, scroll to Following Together, tap "Circles" and open the Circle listed there. Circles are not public or searchable.
>
> Posts: the ••• menu on another person's post has "Report" and "Hide this person". Reports go to the Circle's leader, who can remove members and Circle posts. Our support contact is contact@multiplyingdisciples.us.
>
> Delete an account: Settings (gear icon) → Delete account.
>
> Location is used only if you choose to add your location in a tool. Photos and camera are used only when you choose a picture.

## Demo account

Use an email address you control. Never write the login in this repository; it is public.

1. Sign up at obey.tools and confirm the email.
2. Create a Circle named "Demo Circle". Join it from a second account you own and post once from each, so the reviewer can see Report and Hide.
3. Use made-up names in Conversation Box.
4. Put the login in App Store Connect → App Review Information.

## Privacy answers (App Store Connect → App Privacy)

No tracking. No ads. The app build strips Google Analytics. All of these are
linked to the user and used for app functionality, only when they sign in or
choose to share:

- Email address, name, user ID
- Other user content: Circle posts, prayer requests, notes, saved conversations
- Coarse location: only if someone adds one
- Sensitive information: Circle posts and prayer requests can reveal religious beliefs
- Photos: only once profile photos are switched on

## Known limits

- obey.tools links open in Safari, not in the app.
- Emailed sign-in and password links finish on the website; then sign in in the app.
