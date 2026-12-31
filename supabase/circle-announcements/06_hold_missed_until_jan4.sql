-- "Today's passage is waiting" would have started on the morning of Day 1, to
-- people quiet since before the fast. Held until January 4, 8:30am Eastern.
-- Applied to production on 2026-12-31.
update public.participation_email_runtime set enabled_kinds=array_remove(enabled_kinds,'missed') where singleton;
select cron.schedule('participation-missed-on-jan-4','30 13 4 1 *',$j$update public.participation_email_runtime set enabled_kinds=array_append(enabled_kinds,'missed') where singleton and not 'missed'=any(enabled_kinds); select cron.unschedule('participation-missed-on-jan-4');$j$);
