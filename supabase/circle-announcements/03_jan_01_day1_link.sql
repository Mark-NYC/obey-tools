-- NOT APPLIED. Needs the steward's approval: changes a scheduled announcement.
-- Points the January 1 reminder at the shared Day 1 reading (John 1:1-18).
-- Run before 2027-01-01 07:00 America/New_York.
update public.follow_circle_announcements
set button_url='https://obey.tools/daily-sos.html?day=1&fast21=ready'
where circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid and slug='jan-01';
