# Optional community profile photos
Web-first, no changes to public fast signup, email reminders, or private SOS data.

## Behavior
- No automatic email or phone lookups, no bulk import, no new account requirement for guests.
- A signed-in user can upload a photo, ask to import their own Google account photo, or explicitly look up their own verified email's Gravatar. Provider lookup prepares a local preview; Save is the only persistence step.
- JPEG pixels (192×192, maximum encoded length 88,000 characters) are stored in a separate RLS-protected table. Neither remote photo URLs nor provider identifiers are stored. No paid service is required.
- The photo is private until the separate Circle visibility checkbox is saved. Access requires current shared Circle membership, an open Circle, and no block in either direction. No photos on public maps or guest signup.
- Existing users need no bulk migration: all receive deterministic initials until they choose a photo. Google identities must be authorized, and verified same-email account linking should preserve the existing user ID. Never auto-merge accounts with different emails or guest rows.
- SOS friend stacks reflect real shared posts, not online presence. No added activity visibility.

## Pre-launch verification
1. Run `node --test tests/community-avatars.test.mjs` and the existing site regressions.
2. Install Playwright/Chromium in a development environment, run `CHROMIUM_PATH=/path/to/chromium node tests/community-profile-browser.mjs`. Verify profile mobile/desktop and existing email sign-in.
3. With a **development** database, apply the migration. Test authenticated owner insert/update/delete; same-circle peer with sharing off/on; unrelated, removed, closed-circle, blocked in either direction and anonymous queries; account deletion. Confirm no leak via PostgREST. Run Supabase advisors after migration. Do not test by reading private production photos.
4. Deploy `community-avatar-import` with explicit handler authentication. If legacy JWT gateway validation rejects the project's session tokens, deploy with gateway verification disabled only after confirming the handler verifies each request using Auth getUser; test invalid/missing tokens and origins. No service-role secret is needed.
5. Test real Google and Gravatar imports with consenting test accounts (no image lookup without clicking). Confirm missing photos, denied CORS, failures, timeouts and redirect rejection preserve upload/initials. Verify no provider URL or email hash is exposed to peers.
6. Before enabling Google OAuth: create/reuse an authorized Google Cloud OAuth web client for OBEY.TOOLS, configure the callback `https://mjiswwujcsmayuytoaul.supabase.co/auth/v1/callback`, configure Google provider in Supabase Auth using the Client ID and secret in its dashboard, allow-list `https://obey.tools/my-profile.html` (and canonical production host if different), and enable manual identity linking only if approved and tested. Request only OpenID/email/profile. Keep the client secret out of Git. The buttons stay hidden until the public Auth provider settings report Google enabled.
7. Verify an existing confirmed email-account signing in with Google on the same verified address keeps its exact user UUID, Circles, reading progress and email preferences. Verify new signup, account linking/cancel, and return to profile. Keep email sign-in independent. Google OAuth is web-only until native Apple sign-in policy, callback and app navigation are reviewed.
8. Deploy the migration and function before releasing the web code. Roll back the web code first if needed; existing tools tolerate a missing avatar table. The new migration is additive; never drop existing profile/account data.

No production changes or Google credentials are included. Do not merge this before the parallel Rise & Shine email work has been reviewed for conflicts.
