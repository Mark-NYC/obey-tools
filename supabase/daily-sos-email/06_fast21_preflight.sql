-- Rise & Shine shared readings: READ-ONLY production check. Changes nothing and
-- returns no emails, tokens or secrets. Every "ok" must be true before go-live.
with jobs as (
 select active,schedule,lower(regexp_replace(command,'[[:space:]]+','','g')) cmd from cron.job
 where command like '%/functions/v1/daily-sos-delivery%'
), rt as (select * from public.sos_email_runtime where singleton)
select 'one active 10-minute Daily SOS job' as item,
 (select count(*)=1 and bool_and(active and schedule='*/10 * * * *') from jobs) as ok,
 (select string_agg(schedule,', ') from jobs) as detail
union all select 'job is not limited to personal readings being due',
 (select count(*)=1 and bool_and(cmd !~ '(exists\(|sos_email_subscriptions|sos_email_deliveries|sos_claim_due)') from jobs),null
union all select 'sending switch is on',(select enabled from rt),(select 'personal limit '||daily_limit||'/day, '||max_per_run||'/run' from rt)
union all select 'fast21 tables not there yet',to_regclass('public.fast21_reading_subscriptions') is null,null
union all select 'launch Circle is open',exists(select 1 from public.follow_circles where id='853d179d-f43b-4e7b-b803-1d71f7b61211' and closed_at is null),null
-- The copy in 01_schema.sql fails with "day_no is ambiguous". Live must differ.
union all select 'live sos_claim_due has the ambiguity fix',
 pg_get_functiondef('public.sos_claim_due(integer)'::regprocedure) ~* '(variable_conflict|on conflict on constraint)',null
union all select 'personal readings were sent in the last 24 hours, or none were due',
 exists(select 1 from public.sos_email_deliveries where status='sent' and sent_at>now()-interval '24 hours')
 or not exists(select 1 from public.sos_email_subscriptions where status='active' and next_send_at<now()-interval '30 minutes'),
 (select count(*)::text||' sent in 24h' from public.sos_email_deliveries where status='sent' and sent_at>now()-interval '24 hours')
union all select 'no personal reader is stuck after 5 failed tries',
 not exists(select 1 from public.sos_email_deliveries d join public.sos_email_subscriptions s on s.id=d.subscription_id and s.next_day=d.day_no where d.attempts>=5 and d.status<>'sent' and s.status='active'),null
union all select 'dec-26 reminder is on for 9:00 a.m. Eastern Dec 26',
 exists(select 1 from public.follow_circle_announcements where slug='dec-26' and active and send_at='2026-12-26 09:00 America/New_York'
  and circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211'),null
union all select 'Resend must allow this many emails on Jan 1 (compare with the plan)',null,
 ((select count(*) from public.follow_circle_guests where status='confirmed' and circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211')*2
 +(select count(*) from public.follow_circle_members where email_announcements and circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211')
 +(select count(*) from public.sos_email_subscriptions where status='active'))::text||' at most';
