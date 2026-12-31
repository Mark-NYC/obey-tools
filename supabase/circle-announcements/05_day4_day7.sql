-- Day 4 and Day 7 community emails, noon Eastern. Applied to production on 2026-12-31.
-- The invite link opens the Circle for members and offers to join for everyone else.
-- To stop one before it sends: update public.follow_circle_announcements set active=false where slug='jan-04';
with c as (select '853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid id,'https://obey.tools/follow-circles.html?invite=8c58288b3b8543a9b4fe158d88c24d2edae8f0741cfe429fb7042aa4b23aa1e9'::text u)
insert into public.follow_circle_announcements(circle_id,slug,send_at,subject,body,button_label,button_url)
select id,'jan-04','2027-01-04 12:00 America/New_York'::timestamptz,'Rise & Shine, Day 4: don’t do this alone',
E'Hi {name},\n\nDay 4 is when a fast gets HARD. The newness wears off, and it’s easy to feel like you’re the only one still going.\n\nYou’re not. We’re in this together.\n\nTake two minutes today. Open the Circle, read what someone shared, and write back one sentence: “I’m praying for you,” or “God is showing me that too.” It may be just what they needed today.\n\nThen share one sentence of your own.','Reply to someone',u from c
union all select id,'jan-07','2027-01-07 12:00 America/New_York'::timestamptz,'Rise & Shine, Day 7: one week in',
E'Hi {name},\n\nOne week. Thank God for every day of it, even the hard ones.\n\n“Let us not grow weary of doing good, for in due season we will reap, if we do not give up.” Galatians 6:9\n\nWhat has God shown you this week? Share one sentence in the Circle. Someone else may need to hear it. If you’ve missed days, just start again today.\n\nAnd save the date: we’ll close the fast together in prayer on Google Meet, Thursday, January 21, 7–8pm Eastern. Details: https://obey.tools/rise-and-shine-prayer','Share one sentence',u from c
on conflict(circle_id,slug) do nothing;
