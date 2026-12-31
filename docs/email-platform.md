# Email platform

Shared email goes out as Resend Broadcasts. Everything personal goes one-to-one through a single ledger with a shared allowance.

| Email | Route |
| --- | --- |
| Rise & Shine announcements, Days 1–21 shared readings | Broadcast |
| Sign-up/confirmation (`follow-circle-announcements/signup`) | One-to-one, essential |
| Missed-day and leader reminders | One-to-one, normal |
| Invitations | One-to-one, bulk |
| Circle replies, mentions, encouragement, weekly digest | No email. On screen and phone notifications only (`20261231120000_circle_social.sql`) |
| Personal Daily SOS, readings after Day 21 | One-to-one, own sender, budget enforced in `sos_claim_due` / `fast21_reading_claim` |
| Passwords and sign-in links | Supabase Auth. Counted in the budget, not controlled by it |

**Allowance.** `email_runtime` holds the caps (100/day, 3,000/month) and the essential reserve (25/day, 300/month). Days reset at 00:00 UTC. Bulk stops first, then normal; essential can use everything. A quota error pauses all sending until the reset; a rate limit is waited out. Nothing is dropped: messages end as `sent`, `failed` or `expired`, with the reason, on `/email.html`.

**Consent.** `email_audience_people()` decides who may receive a broadcast, and contacts are synced immediately before every send. A contact in the segment who isn't opted in stops the send. Unsubscribing at Resend stops everything here too. The code never sets `unsubscribed: false`. Someone who unsubscribed at Resend and later signs up and confirms again is reached one-to-one.

**Never twice, never missed.** While a broadcast owns an email the original sender waits. If the broadcast can't be sent within 30 minutes (45 if the worker is dead) the original sender takes over. If Resend's answer to "send" was lost, the worker asks Resend before doing anything else. If Resend can't confirm either way, the email is held rather than risk a duplicate, and `/email.html` shows it.

**Add another list.** Insert a row in `email_audiences` with `source='circle_announcements'` and the Circle's id. Its future announcements become broadcasts. The free plan may allow only 3 segments; two are lists and one is Resend's default "General", which test sends borrow.

## Rollout

Do steps 1–4 after 00:00 UTC on a day with allowance left, or new sign-up emails wait for the reset.

1. Apply `supabase/migrations/20261230160000_email_platform.sql`. Broadcasts stay off.
2. Deploy `email-ops`, `follow-circle-announcements`, `follow-circle-notifications`, `participation-emails` with their `../_shared` files. All use `verify_jwt=false`; confirm that against each live function first. Don't redeploy `daily-sos-delivery`.
3. Call `email-ops/probe` with the `x-sos-cron-secret` header. All five entries must be ok. `restricted_api_key` means the key can only send: create a full-access key in Resend and store it as `SOS_RESEND_API_KEY`.
4. `select email_plan_broadcasts();`, then `email-ops/test` with `{"to":"<your address>","key":"<key from email_broadcasts>"}` for one announcement and one reading. Check the inbox and `email-ops/inspect`: name, links, both stop links, no leftover merge tags (triple curly braces).
5. `email-ops/sync`, then compare each segment's count with `select count(*) from email_audience_people('<key>')`.
6. `update email_runtime set broadcasts_enabled=true;` then run `supabase/email-platform/01_schedule.sql`.
7. Add admins: `insert into email_ops_admins select id from auth.users where email='<address>';`
8. After each of the first sends, compare `email_broadcasts.recipients` with Resend.

**Undo:** `update email_runtime set broadcasts_enabled=false;`. The original senders take over at once.

Tests: `tests/email-platform.test.mjs`. After changing the reading email design, run `node scripts/build-fast21-email.mjs`.
