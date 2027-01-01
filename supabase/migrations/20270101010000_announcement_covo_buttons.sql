-- Email buttons may open obey.tools or Covo Multipliers (the owner's lab
-- sign-ups), and nothing else. The trailing slash keeps lookalike hosts out.
alter table public.follow_circle_announcements
 drop constraint if exists follow_circle_announcements_button_url_check,
 add constraint follow_circle_announcements_button_url_check
  check (button_url ~ '^https://(obey\.tools|www\.covomultipliers\.com)/');
