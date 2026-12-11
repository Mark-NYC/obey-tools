-- 21 Days launch: run once, after the steward has created the Circle named
-- '21 Days Launch Circle' on follow-circles.html. Safe to re-run: it updates
-- the schedule and replaces the reminder text.
--
-- 1. Day 1 of the Circle's shared reading is January 1, 2027 (Eastern time).
--    Members can join before then; until Jan 1 the Circle stays on Day 1.
-- 2. Reminder emails to members, all times America/New_York. Edit the text
--    here before running. {name} becomes the member's name in the Circle.
do $$
declare c uuid; n int;
begin
 select count(*),min(id::text)::uuid into n,c from public.follow_circles
  where name='21 Days Launch Circle' and closed_at is null;
 if n<>1 then raise exception 'Expected exactly one open "21 Days Launch Circle", found %',n; end if;

 update public.follow_circles
  set start_day=1,start_on=date '2027-01-01',time_zone='America/New_York'
  where id=c;

 insert into public.follow_circle_announcements
  (circle_id,slug,send_at,welcome_until,subject,body,button_label,button_url)
 values
 (c,'welcome',null,timestamptz '2027-01-21 23:59 America/New_York',
  'You’re in: 21 Days starts January 1',
  E'Hi {name},\n\nThank you for joining us. On January 1 we begin 21 days of fasting, reading God’s Word together, and praying for one another.\n\nBetween now and then, ask God what He is inviting you to set aside. A meal, a food, social media, or something else. Write it down and tell one person.\n\nWe’ll send a few reminders as we get close. On January 1 the Circle opens Day 1, and everyone reads the same passage the same day.',
  'See the 21 Days plan','https://obey.tools/21-day-fast.html'),

 (c,'dec-18',timestamptz '2026-12-18 07:00 America/New_York',null,
  'Two weeks out: what will you lay down?',
  E'Hi {name},\n\nTwo weeks from today we begin.\n\nTake ten minutes this week and ask God, “What are You inviting me to set aside for these 21 days?” Then ask, “What do You want me to fill that space with?”\n\n“Return to me with all your heart, with fasting, weeping, and mourning.” Joel 2:12',
  'Open the Circle','https://obey.tools/follow-circles.html?circle='||c),

 (c,'dec-26',timestamptz '2026-12-26 09:00 America/New_York',null,
  'Who will you bring with you?',
  E'Hi {name},\n\nWe begin in six days. Fasting is better together.\n\nThink of one or two people who would want to start the year with God. Send them the 21 Days page, or the Circle invitation link from your Circle settings.',
  'Share the 21 Days page','https://obey.tools/21-day-fast.html'),

 (c,'dec-30',timestamptz '2026-12-30 07:00 America/New_York',null,
  'Getting ready for Friday',
  E'Hi {name},\n\nTwo days to go. A few ways to be ready:\n\n1. Decide what you will fast, and write it down.\n2. Choose a time each day for the reading and SOS: Say, Obey, Share.\n3. If you are fasting from food and have a health condition or take medication, check with your doctor first.\n\nThe Circle opens Day 1 on January 1.',
  'Try Daily SOS now','https://obey.tools/daily-sos.html'),

 (c,'dec-31',timestamptz '2026-12-31 17:00 America/New_York',null,
  'Tonight at midnight, we begin',
  E'Hi {name},\n\nTomorrow is Day 1. Before the year turns, give God the first moments of it.\n\nWhen you wake up, read the Day 1 passage, write your SOS, and share what God shows you in the Circle. Then take a minute to encourage someone else who shared.',
  'Open the Circle','https://obey.tools/follow-circles.html?circle='||c),

 (c,'jan-01',timestamptz '2027-01-01 07:00 America/New_York',null,
  'Day 1: we begin together',
  E'Happy New Year, {name}.\n\nToday we begin. Read today’s passage, then Say, Obey, Share:\n\nSay: What is God saying to you?\nObey: What will you do in response?\nShare: Tell the Circle.',
  'Open Day 1','https://obey.tools/daily-sos.html?circle='||c),

 (c,'jan-11',timestamptz '2027-01-11 07:00 America/New_York',null,
  'Day 11: halfway',
  E'Hi {name},\n\nYou’re halfway. If you’ve missed days, start again today. This isn’t a test to pass. It’s time with your Father.\n\n“When you fast… your Father who sees in secret will reward you.” Matthew 6:17-18',
  'Open today’s reading','https://obey.tools/daily-sos.html?circle='||c),

 (c,'jan-20',timestamptz '2027-01-20 07:00 America/New_York',null,
  'Tomorrow we finish together',
  E'Hi {name},\n\nTomorrow is Day 21. We’ll close the fast together in prayer, Thursday, January 21, 7–8pm Eastern, on Google Meet. The Meet link is posted in the Circle.\n\nToday, look back over your SOS entries. What has God shown you these 20 days? Come ready to thank Him.',
  'Open the Circle','https://obey.tools/follow-circles.html?circle='||c),

 (c,'jan-21',timestamptz '2027-01-21 12:00 America/New_York',null,
  'Tonight, 7pm Eastern: we finish together',
  E'Hi {name},\n\nDay 21. Tonight we close the fast together in prayer, 7–8pm Eastern, on Google Meet. The Meet link is in the Circle.\n\nBring one thing God showed you during these 21 days. We’ll thank Him together and pray for what comes next.',
  'Get the Meet link','https://obey.tools/follow-circles.html?circle='||c)
 on conflict(circle_id,slug) do update set
  send_at=excluded.send_at,welcome_until=excluded.welcome_until,subject=excluded.subject,
  body=excluded.body,button_label=excluded.button_label,button_url=excluded.button_url,active=true;
end$$;
