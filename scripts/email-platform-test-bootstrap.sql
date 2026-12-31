-- Extra Supabase pieces the email migrations expect. Throwaway databases only.
alter table auth.users add column if not exists email_confirmed_at timestamptz default now(),add column if not exists confirmation_sent_at timestamptz,add column if not exists recovery_sent_at timestamptz;
create schema if not exists extensions; create extension if not exists pgcrypto;
create schema if not exists vault; create table if not exists vault.decrypted_secrets(name text,decrypted_secret text);
create schema if not exists cron; create table if not exists cron.job(jobid serial,jobname text,schedule text,command text,active boolean default true);
create or replace function extensions.gen_random_bytes(n integer) returns bytea language sql as 'select public.gen_random_bytes(n)';
drop table public.sos_daily_progress;
create or replace function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('sub',current_setting('request.jwt.claim.sub',true),'email','')$$;
