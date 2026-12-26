-- Keep all existing email delivery intervals and authorization checks. Only
-- skip an HTTP invocation when the same claim eligibility check says no work.
do $obey_io$
declare
  j record;
  updated_command text;
  due_query text := $due$with people as (
select a.id aid,'u:'||m.user_id rkey,m.joined_at joined,a.send_at,a.created_at a_created,a.welcome_until
from public.follow_circle_announcements a join public.follow_circles c on c.id=a.circle_id and c.closed_at is null join public.follow_circle_members m on m.circle_id=a.circle_id and m.email_announcements join auth.users u on u.id=m.user_id
where a.active and not (a.send_at is null and exists(select 1 from public.follow_circle_guests g where g.circle_id=a.circle_id and g.email=lower(u.email) and g.status<>'pending'))
union all
select a.id,'g:'||g.id,g.confirmed_at,a.send_at,a.created_at,a.welcome_until
from public.follow_circle_announcements a join public.follow_circles c on c.id=a.circle_id and c.closed_at is null join public.follow_circle_guests g on g.circle_id=a.circle_id and g.status='confirmed'
where a.active and a.send_at is not null and not exists(select 1 from public.follow_circle_members m join auth.users u on u.id=m.user_id where m.circle_id=a.circle_id and lower(u.email)=g.email)
) select 1 from people p where ((p.send_at is null and (p.welcome_until is null or now()<p.welcome_until) and p.joined>=p.a_created-interval '1 day') or (p.send_at<=now() and p.send_at>now()-interval '24 hours' and p.joined<=p.send_at)) and not exists(select 1 from public.follow_circle_announcement_deliveries d where d.announcement_id=p.aid and d.recipient=p.rkey and (d.status='sent' or d.retry_at>now() or d.attempts>=5))$due$;
begin
  select jobid,command,schedule,active into strict j from cron.job where jobname='follow-circle-announcements-every-10-minutes';
  if not j.active or j.schedule <> '5-59/10 * * * *' or position('net.http_post' in j.command)=0 then raise exception 'Unexpected announcement cron configuration'; end if;
  if position('obey_io_announcement_gate_v1' in j.command)=0 then
    if md5(j.command)<>'f66c8eafa465ff5c4ce9f83371c804e6' then raise exception 'Announcement command changed since review'; end if;
    updated_command := regexp_replace(j.command, ';[[:space:]]*$','') || E'\n/* obey_io_announcement_gate_v1 */\n AND EXISTS (' || due_query || ');';
    execute 'PREPARE obey_io_announcement_check AS ' || updated_command;
    execute 'DEALLOCATE obey_io_announcement_check';
    perform cron.alter_job(j.jobid,command=>updated_command);
  end if;
  select jobid,command,schedule,active into strict j from cron.job where jobname='participation-emails-hourly';
  if not j.active or j.schedule <> '7 * * * *' or position('net.http_post' in j.command)=0 then raise exception 'Unexpected participation cron configuration'; end if;
  if position('obey_io_participation_gate_v1' in j.command)=0 then
    if md5(j.command)<>'a6b4f9536e0cca206bb3d980fb16262e' then raise exception 'Participation command changed since review'; end if;
    updated_command := regexp_replace(j.command, ';[[:space:]]*$','') || E'\n/* obey_io_participation_gate_v1 */\n WHERE extract(hour from now() at time zone ''America/New_York'') >= 9;';
    execute 'PREPARE obey_io_participation_check AS ' || updated_command;
    execute 'DEALLOCATE obey_io_participation_check';
    perform cron.alter_job(j.jobid,command=>updated_command);
  end if;
  -- Bound only successful cron run logs, not email deliveries or failed runs.
  -- No immediate deletion: a daily capped trim runs after this migration.
  if not exists(select 1 from cron.job where jobname='obey-cron-success-retention') then
    perform cron.schedule('obey-cron-success-retention','40 4 * * *',$retention$
      delete from cron.job_run_details
      where runid in (
        select runid from cron.job_run_details
        where status='succeeded' and end_time < now()-interval '14 days'
        order by end_time,runid limit 1000
      ) and status='succeeded' and end_time < now()-interval '14 days';
    $retention$);
  end if;
end;
$obey_io$;
