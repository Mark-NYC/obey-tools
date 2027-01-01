# iOS 1.2.0 release

Store text lives in `app/store/` and screenshots in `app/store/screenshots-6.9/` (1320 × 2868) and `screenshots-6.3/` (1206 × 2622).

Live today: 1.1.0, released December 31, 2026.

## Before submitting

1. Deploy `follow-circle-announcements`. Until then, joining Rise & Shine and the
   map lights are blocked inside the app (1.1.0 too): it answered only pages from
   https://obey.tools, and the app's pages come from capacitor://localhost.
   What's New mentions joining, so remove that line if this isn't deployed.
2. Merge to `main`.
3. Update from the App Store version to the TestFlight build on a real iPhone:
   still signed in, Conversation Box people and reading progress still there.
4. Replace all screenshots with the eight in `screenshots-6.3/`.
5. Confirm permission for the Bible texts in the app (ESV and the others).

## Release

GitHub → Actions → **App Store Release Build** → Run workflow, once per step:

| Action | What it does |
|---|---|
| `inspect` | Shows what is in App Store Connect. Changes nothing. |
| `upload` | Tests, signs and uploads the build. Its summary shows the build number. |
| `prepare` + build number | Waits for Apple to process the build (up to 25 minutes), then creates or renames the version page, sets the text, attaches the build. Doesn't submit. |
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
> An account is optional. It syncs data between devices and lets people join a Circle, a small invitation-only group. To see one, sign in with the demo account, open Follow Daily and scroll to Following Together, where the Circle talks under each day's reading. Tap "Circles" there to see its members and settings. Circles are not public or searchable.
>
> Posts: the ••• menu on another person's message or reply has "Report" and "Hide this person". Reports go to the Circle's leader, who can remove members and Circle posts. Our support contact is contact@multiplyingdisciples.us.
>
> Delete an account: Settings (gear icon) → Delete account.
>
> Location is used only if you choose to add your location in a tool. Photos and camera are used only when you choose a picture.

## Demo account

Set up for 1.1.0 and saved in App Store Connect. Its Circle needs a message from
someone else on the day's reading, so the reviewer can see Report and Hide.
Never write the login in this repository; it is public.

## Privacy answers (App Store Connect → App Privacy)

No tracking. No ads. The app build strips Google Analytics. All of these are
linked to the user and used for app functionality, only when they sign in or
choose to share:

- Email address, name, user ID
- Other user content: Circle posts, prayer requests, notes, saved conversations
- Coarse location: only if someone adds one, including the first 3 digits of a ZIP code for the map
- Sensitive information: Circle posts and prayer requests can reveal religious beliefs
- Photos: only once profile photos are switched on

## Known limits

- No phone alerts for Circles in the app yet: the bell shows them when the app is open. They need Apple push set up.
- obey.tools links open in Safari, not in the app.
- Emailed sign-in and password links finish on the website; then sign in in the app.
