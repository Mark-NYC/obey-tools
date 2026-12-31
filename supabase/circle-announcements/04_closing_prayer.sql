-- Closing prayer: named on Day 1, and Jan 20/21 link to the prayer page
-- (the Meet link was never posted in the Circle, and email-only guests can't open it).
-- Applied to production on 2026-12-31.
update public.follow_circle_announcements set
 body=case slug
  when 'jan-01' then body||E'\n\nSave the date: Thursday, January 21, 7–8pm Eastern. We’ll close the fast together in prayer on Google Meet. Add it to your calendar: https://obey.tools/rise-and-shine-prayer'
  when 'jan-20' then replace(body,'The Meet link is posted in the Circle.','Tap below for the Meet link.')
  when 'jan-21' then replace(body,'The Meet link is in the Circle.','Tap below for the Meet link.') end,
 button_label=case slug when 'jan-20' then 'Get the Meet link' else button_label end,
 button_url=case when slug in('jan-20','jan-21') then 'https://obey.tools/rise-and-shine-prayer' else button_url end
where circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211' and slug in('jan-01','jan-20','jan-21')
 and send_at>now() and body not like '%rise-and-shine-prayer%';
