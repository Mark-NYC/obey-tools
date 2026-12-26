-- Extend the existing idle SOS cron guard to include the calendar-synced reading queue.
-- Do not change its ten-minute cadence, secret, or general enabled switch.
do $fast_cron$
declare j record; updated_command text; due_sql text := $due$with day as (select public.fast21_reading_day(now()) n)
select 1 from day cross join public.fast21_reading_subscriptions s join public.follow_circle_guests g on g.id=s.guest_id
left join public.fast21_reading_deliveries d on d.guest_id=s.guest_id and d.day_no=day.n
where day.n is not null and s.stopped_at is null and g.status='confirmed'
and g.circle_id='853d179d-f43b-4e7b-b803-1d71f7b61211'::uuid
and (day.n<=21 or s.continued_at is not null)
and (d.guest_id is null or (d.sent_at is null and d.attempts<3 and d.retry_at<=now()))$due$;
begin
 select jobid,command,active,schedule into strict j from cron.job where jobname='daily-sos-delivery-every-10-minutes';
 if not j.active or j.schedule <> '*/10 * * * *' or position('net.http_post' in j.command)=0 then raise exception 'Unexpected SOS cron configuration'; end if;
 if position('fast21_reading_due_gate_v1' in j.command)=0 then
  if md5(j.command)<>'a6788a189b7bbd354e1a5f51b82a7cc9' then raise exception 'SOS cron command changed since review'; end if;
  updated_command := regexp_replace(j.command, ';[[:space:]]*$','') || E'\n/* fast21_reading_due_gate_v1 */\n OR (EXISTS (SELECT 1 FROM public.sos_email_runtime WHERE singleton AND enabled) AND EXISTS (' || due_sql || '));';
  execute 'PREPARE fast21_cron_check AS ' || updated_command;
  execute 'DEALLOCATE fast21_cron_check';
  perform cron.alter_job(j.jobid,command=>updated_command);
 end if;
end;
$fast_cron$;
