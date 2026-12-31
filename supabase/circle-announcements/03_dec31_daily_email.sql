-- Dec 31 announcement (5pm ET): lead with the daily reading email.
-- Applied to production on 2026-12-31. Same send, same time, new body and button.
-- A signup confirmed before midnight (reader's time zone) gets Day 1 on January 1.
update public.follow_circle_announcements set
 body=E'Hi {name},\n\n“Arise, shine; for your light has come.” Isaiah 60:1\n\nTomorrow is Day 1. Do one thing tonight: sign up to get each day’s passage in your inbox. Confirm before midnight and Day 1 comes to you tomorrow morning. If you already get the daily readings, you’re set.\n\nThen read it, write your SOS, and share one sentence in the Circle. Before you go, reply to one person who shared.\n\nWant something to read as you prepare? Here’s an article on why we fast:\nhttps://multiplyingdisciples.substack.com/p/youre-probably-fasting-for-the-wrong',
 button_label='Email me each day’s passage',
 button_url='https://obey.tools/daily-sos.html#email-reminders'
where circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid and slug='dec-31' and send_at>now();

-- To go back:
-- update public.follow_circle_announcements set
--  body=E'Hi {name},\n\n“Arise, shine; for your light has come.” Isaiah 60:1\n\nTomorrow is Day 1. Before the year turns, give God the first moments of it.\n\nWhen you wake up, read the Day 1 passage, write your SOS, and share what God shows you in the Circle. Then take a minute to encourage someone else who shared.',
--  button_label='Open the Circle',
--  button_url='https://obey.tools/follow-circles.html?circle=853d179d-f43b-4e7b-b803-1d71f7b61211'
-- where circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid and slug='dec-31';
