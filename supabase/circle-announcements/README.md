# Circle announcements (scheduled reminder emails)

A steward can schedule reminder emails to everyone in a Circle, plus a welcome
sent once to each person who joins. First use: the 21 Days fast launch
(`/21-day-fast.html`).

## Pieces

- `supabase/migrations/20261211120000_follow_circle_announcements.sql`: tables,
  the `email_announcements` member preference (on by default), and three
  service-role-only functions (claim, finish, opt-out).
- `supabase/functions/follow-circle-announcements`: the sender. Uses the Daily
  SOS cron secret and the Resend key Daily SOS already uses. No new secrets.
- `01_schedule.sql`: runs the sender every 10 minutes.
- `02_fast_21_launch.sql`: sets the launch Circle ("Follow & Fish 2027") Day 1 to January 1, 2027
- `20261211180000_follow_circle_guests.sql`: email-only signups ("guests") from
  the 21 Days page. A guest gets the guide email at once and later reminders
  only after one tap to confirm. One copy per address, member or guest.
- `circle-email.html`: where confirm and stop links land (Supabase shows no
  HTML pages, so email links open obey.tools and it calls the function).
  and loads its reminder emails. Run after the Circle exists. Re-runnable.

## Rules

- Only members of the Circle get these emails. Nobody is emailed who did not
  join.
- Scheduled reminders go to people who were members when the reminder was due.
  A late joiner gets the welcome, not earlier reminders.
- Reminders more than 24 hours overdue are not sent.
- Every email has a one-click opt-out (List-Unsubscribe) and a link that asks
  for confirmation first, so link scanners change nothing. Members can also
  switch reminders off in Circle settings.
- `update public.sos_email_runtime set enabled=false where singleton;` pauses
  these and Daily SOS emails together.

## Checks

```sql
select a.slug, d.status, count(*)
from public.follow_circle_announcement_deliveries d
join public.follow_circle_announcements a on a.id = d.announcement_id
group by 1, 2 order by 1, 2;
```

Turn off one reminder before it goes out:

```sql
update public.follow_circle_announcements set active=false where slug='dec-26';
```
