// End-to-end check of the Rise & Shine shared readings. See README.md.
import {spawn,execFileSync} from 'node:child_process';
import {createHmac,randomUUID as uuid} from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const root=path.resolve(import.meta.dirname,'../..'),T=fs.mkdtempSync(path.join(os.tmpdir(),'fast21-'));
const {PGRST,DENO='deno',PGBIN='/usr/lib/postgresql/16/bin'}=process.env,SHARD=Number(process.env.SHARD||0),PG=55432+SHARD,REST=9002+SHARD*10,DAILY=9001+SHARD*10,ANN=9003+SHARD*10,HUB=9100+SHARD;
const FT='/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1',clock=path.join(T,'clock');
const setClock=iso=>fs.writeFileSync(clock,'@'+new Date(iso).toISOString().slice(0,19).replace('T',' ')+'\n');
const fake={LD_PRELOAD:FT,FAKETIME_TIMESTAMP_FILE:clock,FAKETIME_NO_CACHE:'1',FAKETIME_DONT_FAKE_MONOTONIC:'1',TZ:'UTC'};
setClock('2026-12-24T15:00:00Z');
const kids=[],start=(c,a,env,uid)=>{const k=spawn(c,a,{env:{...process.env,...env},uid,stdio:['ignore',fs.openSync(path.join(T,path.basename(c)+kids.length+'.log'),'w'),'inherit'].map((v,i)=>i===2?fs.openSync(path.join(T,'err'+kids.length+'.log'),'w'):v)});kids.push(k);return k};
const stop=()=>{for(const k of kids)k.kill('SIGINT')};process.on('exit',stop);
const uid=process.getuid()===0?Number(execFileSync('id',['-u','postgres'])):undefined;
if(uid){fs.chmodSync(T,0o755);fs.chownSync(T,uid,uid)}
execFileSync(PGBIN+'/initdb',['-D',T+'/pg','-U','postgres','-A','trust'],{uid,stdio:'ignore'});
start(PGBIN+'/postgres',['-D',T+'/pg','-p',PG,'-k',T,'-c','listen_addresses=127.0.0.1','-c','shared_preload_libraries=pg_cron','-c','cron.launch_active_jobs=off','-c','cron.database_name=postgres'],fake,uid);
const psql=(q,db='postgres')=>execFileSync('psql',['-h','127.0.0.1','-p',PG,'-U','postgres','-d',db,'-v','ON_ERROR_STOP=1','-qAt','-F','|'],{input:q,stdio:['pipe','pipe','pipe']}).toString().trim();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
for(let i=0;;i++){try{psql('select 1');break}catch(e){if(i>50)throw e;await sleep(200)}}
const file=f=>fs.readFileSync(path.join(root,f),'utf8');
// Just enough of Supabase for the repository's own schema to load.
psql(`create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;create role authenticator login;
grant anon,authenticated,service_role to authenticator;create schema extensions;create schema auth;create schema net;create schema vault;
create extension pgcrypto with schema extensions;create extension pg_cron;
create table auth.users(id uuid primary key default gen_random_uuid(),email text,raw_user_meta_data jsonb,created_at timestamptz default now());
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select nullif(auth.jwt()->>'sub','')::uuid$$;
create function auth.role() returns text language sql stable as $$select auth.jwt()->>'role'$$;
create table vault.decrypted_secrets(name text,decrypted_secret text);
create table net.calls(id serial,url text,headers jsonb,body jsonb);
create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds int default 5000) returns bigint language sql as $$insert into net.calls(url,headers,body) values($1,$4,$2) returning id::bigint$$;
grant usage on schema public,auth,extensions to anon,authenticated,service_role;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
alter database postgres set search_path=public,extensions;`);
const sql=f=>psql(file(f).replace(/create extension if not exists pg_(net|cron)[^;]*;/g,''));
// The committed sos_claim_due fails with 42702 (day_no is ambiguous in ON CONFLICT).
// Patched here only. Compare with the live definition before touching it.
const schema1=file('supabase/daily-sos-email/01_schema.sql').replace(/(function public\.sos_claim_due[\s\S]*?as \$\$\n)declare/,'$1#variable_conflict use_column\ndeclare');
psql(schema1);
for(const f of ['03_email_only_confirmation','04_account_progress_sync','05_obedience_check_sync','02_schedule'])sql(`supabase/daily-sos-email/${f}.sql`);
const NEW='20261215002500_fast21_reading_track.sql';
for(const f of fs.readdirSync(root+'/supabase/migrations').sort())if(f<'20261213130000'&&!f.includes('prebackup'))sql('supabase/migrations/'+f);
const C='853d179d-f43b-4e7b-b803-1d71f7b61211';
psql(`insert into auth.users(id,email) values('00000000-0000-4000-8000-000000000001','steward@example.test');`);
psql(`insert into public.follow_circles(id,name,owner_id) values('${C}','Follow & Fish 2027','00000000-0000-4000-8000-000000000001')`);
sql('supabase/circle-announcements/02_fast_21_launch.sql');
const results=[];
// Shard 0 runs everything; 1-3 each run an independent part, so they can run together.
let part=0;const check=async(name,fn)=>{if(part&&SHARD&&part!==SHARD)return;try{await fn();results.push([name,true]);console.log('ok   '+name)}catch(e){results.push([name,false]);console.log('FAIL '+name+'\n     '+String(e.message).slice(0,700))}};

// ---- Migration ----
const annHash=()=>psql(`select md5(string_agg(a::text,'~' order by slug)) from public.follow_circle_announcements a`),ann0=annHash();
const job0=psql('select command from cron.job');
await check('read-only preflight runs, passes here, and spots a limited cron job',()=>{
 const q=file('supabase/daily-sos-email/06_fast21_preflight.sql'),bad=()=>psql('begin read only;'+q+'commit;').split('\n').filter(l=>l.split('|')[1]==='f').map(l=>l.split('|')[0]);
 assert.deepEqual(bad(),['sending switch is on']); // Off in a new database.
 psql(`select cron.alter_job(jobid,command:=regexp_replace(command,';\\s*$','')||' where exists (select 1 from public.sos_email_subscriptions)') from cron.job`);
 assert.ok(bad().includes('job is not limited to personal readings being due'));psql(`select cron.alter_job(jobid,command:=$q$${job0}$q$) from cron.job`)});
await check('migration refuses a cron job that only runs when personal readings are due',()=>{
 psql(`select cron.alter_job(jobid,command:=regexp_replace(command,';\\s*$','')||' where exists (select 1 from public.sos_email_subscriptions where next_send_at<=now())') from cron.job`);
 assert.throws(()=>psql('begin;'+file('supabase/migrations/'+NEW)+'commit;'),/only runs when personal/);
 assert.equal(psql(`select to_regclass('public.fast21_reading_subscriptions') is null`),'t');
 psql(`select cron.alter_job(jobid,command:=$q$${job0}$q$) from cron.job`)});
await check('migration refuses a switched-off cron job',()=>{
 psql('select cron.alter_job(jobid,active:=false) from cron.job');
 assert.throws(()=>psql('begin;'+file('supabase/migrations/'+NEW)+'commit;'),/is off/);
 psql('select cron.alter_job(jobid,active:=true) from cron.job')});
await check('migration applies cleanly and leaves announcements and cron unchanged',()=>{
 psql('begin;'+file('supabase/migrations/'+NEW)+'commit;');
 assert.equal(annHash(),ann0);assert.equal(psql('select command from cron.job'),job0)});

// ---- Runtime ----
const b=s=>Buffer.from(s).toString('base64url'),secret='x'.repeat(40);
const jwt=role=>{const h=b('{"alg":"HS256","typ":"JWT"}')+'.'+b(JSON.stringify({role}));return h+'.'+createHmac('sha256',secret).update(h).digest('base64url')};
start(PGRST,[],{PGRST_DB_URI:`postgres://authenticator@127.0.0.1:${PG}/postgres`,PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_JWT_SECRET:secret,PGRST_SERVER_PORT:''+REST,PGRST_SERVER_HOST:'127.0.0.1'});
let outbox=[],mode=()=>200,breakMark=false,idem=new Map();
http.createServer((q,s)=>{const c=[];q.on('data',d=>c.push(d));q.on('end',async()=>{const body=Buffer.concat(c);
 if(q.url==='/resend'){const st=mode(outbox.length);const key=q.headers['x-idem'];
  if(st!==200){s.writeHead(st);return s.end('{}')}
  if(!idem.has(key)){idem.set(key,body.toString());outbox.push({key,...JSON.parse(body)})}
  else if(idem.get(key)!==body.toString()){s.writeHead(409);return s.end('{}')}
  return s.end(JSON.stringify({id:'mock-'+key}))}
 if(breakMark&&q.method==='PATCH'&&q.url.includes('fast21_reading_deliveries')){s.writeHead(500);return s.end('{"code":"XX","message":"down"}')}
 const port=q.url.startsWith('/rest/v1')?REST:q.url.includes('/daily-sos-delivery')?DAILY:ANN;
 const u=port===REST?q.url.slice(8):q.url;
 const p=http.request({port,host:'127.0.0.1',path:u,method:q.method,headers:q.headers},r=>{s.writeHead(r.statusCode,r.headers);r.pipe(s)});p.on('error',()=>{s.writeHead(502);s.end()});p.end(body)})}).listen(HUB,'127.0.0.1');
const fnEnv={...fake,SUPABASE_URL:'http://127.0.0.1:'+HUB,SUPABASE_SERVICE_ROLE_KEY:jwt('service_role'),RESEND_API_KEY:'fake',TEST_HUB:''+HUB};
const FN=process.env.FN_DIR||root+'/supabase/functions';
for(const [n,p] of [['daily-sos-delivery',DAILY],['follow-circle-announcements',ANN]])
 start(DENO,['run','--no-check','--cached-only','--allow-env','--allow-net=127.0.0.1','--preload',root+'/tests/fast21/preload.js',`${FN}/${n}/index.ts`],{...fnEnv,DENO_SERVE_ADDRESS:'tcp:127.0.0.1:'+p});
const call=async(p,o={})=>{const r=await fetch('http://127.0.0.1:'+HUB+'/functions/v1/'+p,{method:'POST',redirect:'manual',...o});return {status:r.status,loc:r.headers.get('location'),body:await r.json().catch(()=>null)}};
for(let i=0;;i++){const a=await call('daily-sos-delivery/health',{method:'GET'}).catch(()=>({})),c=await call('follow-circle-announcements/confirm?token=x').catch(()=>({}));if(a.status===200&&c.status===400)break;if(i>100)throw Error('functions did not start '+T);await sleep(300)}
psql('update public.sos_email_runtime set enabled=true');
// One scheduler tick: run the real cron command, then make the HTTP call it queued.
const tick=async()=>{psql('truncate net.calls');psql(psql('select command from cron.job'));const [url,h]=psql('select url,headers from net.calls').split('|');
 return call(url.split('/functions/v1/')[1],{headers:JSON.parse(h),body:'{}'})};
const guest=(status='confirmed',way=2)=>{const id=uuid(),confirm=uuid(),token=uuid();psql(`insert into public.follow_circle_guests(id,circle_id,email,first_name,way,status,confirm_token,token,confirmed_at) values('${id}','${C}','${id.slice(0,8)}@example.test','T',${way},'${status}','${confirm}','${token}',${status==='confirmed'?"now()-interval '5 days'":'null'})`);return {id,confirm,token,email:id.slice(0,8)+'@example.test'}};
const enroll=g=>call('daily-sos-delivery/fast-enroll?token='+g.confirm);
const subTok=g=>psql(`select token from public.fast21_reading_subscriptions where guest_id='${g.id}'`);
const to=g=>outbox.filter(m=>m.to[0]===g.email).map(m=>m.subject);
const reset=()=>{outbox=[];mode=()=>200;psql('delete from public.follow_circle_guests;delete from public.sos_email_subscriptions')};
let a,c2;
part=1;

await check('confirmed guest reopens the original link, then opts in; opening alone enrolls nobody',async()=>{
 a=guest();const r=await call('follow-circle-announcements/confirm?token='+a.confirm);assert.equal(r.status,200);assert.equal(r.body.way,2);
 assert.equal(psql('select count(*) from public.fast21_reading_subscriptions'),'0');
 assert.equal((await enroll(a)).status,200);assert.equal((await enroll(a)).status,200);
 assert.equal(psql('select count(*) from public.fast21_reading_subscriptions'),'1');assert.equal(outbox.length,0)});
await check('pending, stopped and unknown guests cannot opt in; GET never opts in',async()=>{
 assert.equal((await enroll(guest('pending'))).status,403);assert.equal((await enroll(guest('stopped'))).status,403);
 assert.equal((await enroll({confirm:uuid()})).status,403);const g=guest();
 assert.equal((await call('daily-sos-delivery/fast-enroll?token='+g.confirm,{method:'GET'})).status,405)});
await check('nothing is sent before Jan 1, 7:00 a.m. Eastern',async()=>{
 for(const t of ['2026-12-26T14:00:00Z','2027-01-01T05:00:00Z','2027-01-01T11:59:30Z']){setClock(t);const r=await tick();assert.equal(r.status,200);assert.equal(r.body.fastReadings.sent,0,t)}});
await check('Jan 1, 7:00 a.m. Eastern: Day 1 is John 1:1-18, with no personal jobs due',async()=>{
 setClock('2027-01-01T12:00:05Z');const r=await tick();assert.equal(r.body.claimed,0);assert.equal(r.body.fastReadings.sent,1);
 const m=outbox[0];assert.match(m.subject,/^Day 1: .*Rise & Shine/);assert.match(m.text,/John 1:1[-–]18/);assert.match(m.text,/\n18 /);assert.doesNotMatch(m.text,/\n19 /);
 assert.match(m.headers['List-Unsubscribe'],/fast-stop/)});
await check('repeat and simultaneous jobs send no second copy',async()=>{
 await tick();setClock('2027-01-01T12:10:05Z');await tick();assert.equal(outbox.length,1);
 for(let i=0;i<8;i++)await enroll(guest());await Promise.all([tick(),tick(),tick()].map(p=>p));
 assert.equal(outbox.length,9);assert.equal(new Set(outbox.map(m=>m.to[0])).size,9)});
await check('sent but not recorded: the retry is absorbed by the idempotency key',async()=>{
 reset();const g=guest();await enroll(g);breakMark=true;let r=await tick();assert.equal(r.body.fastReadings.failed,1);breakMark=false;
 setClock('2027-01-01T12:40:00Z');r=await tick();assert.equal(r.body.fastReadings.sent,1);assert.equal(outbox.length,1)});
await check('joining on Jan 9 gets only Day 9; everyone gets the same day',async()=>{
 reset();const early=guest();await enroll(early);setClock('2027-01-09T14:00:00Z');const late=guest();await enroll(late);await tick();await tick();
 assert.equal(to(late).length,1);assert.match(to(late)[0],/^Day 9:/);assert.deepEqual(to(late),to(early))});
await check('a missed day is not made up later',async()=>{setClock('2027-01-11T12:00:05Z');await tick();assert.deepEqual(outbox.map(m=>m.subject.split(':')[0]).sort(),['Day 11','Day 11','Day 9','Day 9'])});
part=2;
await check('Resend 429 defers without using up attempts, then delivers',async()=>{
 reset();setClock('2027-01-12T12:00:05Z');const gs=[guest(),guest(),guest()];for(const g of gs)await enroll(g);mode=n=>n>=1?429:200;
 let m=0;for(;m<8;m++){const r=await tick();assert.equal(r.body.fastReadings.sent,m?0:1);setClock(new Date(Date.parse('2027-01-12T12:10:05Z')+m*6e5))}
 assert.equal(outbox.length,1);mode=()=>200;setClock('2027-01-12T14:30:00Z');await tick();assert.equal(outbox.length,3)});
await check('other Resend errors stop after 5 tries',async()=>{
 reset();setClock('2027-01-13T12:00:05Z');const g=guest();await enroll(g);let n=0;mode=()=>{n++;return 500};
 for(let i=0;i<40;i++){setClock(new Date(Date.parse('2027-01-13T12:00:05Z')+i*6e5));await tick()}assert.equal(n,5)});
await check('capacity: 60 guests are served in 3 runs, 24 at most per run',async()=>{
 reset();setClock('2027-01-14T12:00:05Z');for(let i=0;i<60;i++)await enroll(guest());const n=[];
 for(let i=0;i<4;i++){setClock(new Date(Date.parse('2027-01-14T12:00:05Z')+i*6e5));n.push((await tick()).body.fastReadings.sent)}assert.deepEqual(n,[24,24,12,0])});
part=3;
await check('stopping the readings works by link and one-click, and leaves reminders on',async()=>{
 reset();setClock('2027-01-15T12:00:05Z');const g=guest();await enroll(g);const t=subTok(g);
 const v=await call('daily-sos-delivery/fast-stop?token='+t,{method:'GET'});assert.equal(v.status,302);await tick();assert.equal(to(g).length,1);
 assert.equal((await call('daily-sos-delivery/fast-stop?token='+t,{body:'List-Unsubscribe=One-Click'})).status,200);
 setClock('2027-01-16T12:00:05Z');await tick();assert.equal(to(g).length,1);assert.equal(psql(`select status from public.follow_circle_guests where id='${g.id}'`),'confirmed')});
await check('stopping all reminders also ends readings, and signing up again does not restart them',async()=>{
 const g=guest();await enroll(g);assert.equal((await call('follow-circle-announcements/stop?token='+g.token)).status,200);
 psql(`update public.follow_circle_guests set status='confirmed',confirmed_at=now() where id='${g.id}'`);await tick();assert.equal(to(g).length,0);
 await enroll(g);await tick();assert.equal(to(g).length,1)});
await check('Day 21 offers Day 22; no one continues without choosing it',async()=>{
 reset();setClock('2027-01-20T13:00:00Z');a=guest();c2=guest();await enroll(a);await enroll(c2);
 assert.equal((await call('daily-sos-delivery/fast-continue?token='+subTok(a))).status,410);
 setClock('2027-01-21T12:00:05Z');await tick();assert.equal(outbox.length,2);for(const m of outbox){assert.match(m.subject,/^Day 21:/);assert.match(m.text,/fast-reading\.html\?continue=/)}
 assert.equal((await call('daily-sos-delivery/fast-continue?token='+subTok(a),{method:'GET'})).status,302);
 assert.equal(psql('select count(*) from public.fast21_reading_subscriptions where continued_at is not null'),'0');
 assert.equal((await call('daily-sos-delivery/fast-continue?token='+subTok(a))).status,200);
 setClock('2027-01-22T12:00:05Z');await tick();assert.equal(to(a).length,2);assert.match(to(a)[1],/^Day 22:.*Follow Daily/);assert.equal(to(c2).length,1)});
await check('no opt-in after the fast ends',async()=>assert.equal((await enroll(guest())).status,410));

const personal=(email,day)=>psql(`insert into public.sos_email_subscriptions(email,send_hour) values('${email}',7);update public.sos_email_subscriptions set next_day=${day},next_send_at=now()-interval '1 minute' where email='${email}'`);
await check('personal 365-day readings are unchanged and separate for someone who has both',async()=>{
 reset();setClock('2027-01-05T12:00:05Z');const g=guest();await enroll(g);personal(g.email,142);const r=await tick();assert.equal(r.body.sent,1);assert.equal(r.body.fastReadings.sent,1);
 assert.deepEqual(to(g).map(s=>s.split(':')[0]),['Day 142','Day 5']);const p=outbox[0];assert.match(p.key,/^daily-sos-v1-/);assert.match(p.text,/^Follow Daily · Day 142 of 365/);assert.match(p.html,/Manage reminders/);
 assert.equal(psql(`select next_day||status from public.sos_email_subscriptions`),'143active');fs.writeFileSync(T+'/personal.json',JSON.stringify({subject:p.subject,html:p.html.replace(/[0-9a-f-]{36}/g,'ID'),text:p.text.replace(/[0-9a-f-]{36}/g,'ID')}))});
await check('fast readings still go out if the personal queue fails',async()=>{
 reset();const g=guest();await enroll(g);psql('alter function public.sos_claim_due(integer) rename to x_claim');const r=await tick();psql('alter function public.x_claim(integer) rename to sos_claim_due');
 assert.equal(to(g).length,1);assert.equal(r.status,503)});
await check('pause switch and wrong cron secret send nothing',async()=>{
 reset();await enroll(guest());psql('update public.sos_email_runtime set enabled=false');await tick();psql('update public.sos_email_runtime set enabled=true');
 assert.equal((await call('daily-sos-delivery',{headers:{'x-sos-cron-secret':'z'.repeat(64)}})).status,403);assert.equal(outbox.length,0)});
await check('RLS: public and signed-in users cannot read, write or run any of it',async()=>{
 for(const role of ['anon','authenticated'])for(const [m,p] of [['GET','fast21_reading_subscriptions'],['GET','fast21_reading_deliveries'],['POST','fast21_reading_subscriptions'],['POST','rpc/fast21_reading_claim'],['POST','rpc/fast21_reading_release'],['POST','rpc/fast21_reading_day']]){
  const r=await fetch('http://127.0.0.1:'+REST+'/'+p,{method:m,headers:{Authorization:'Bearer '+jwt(role),'Content-Type':'application/json'},...(m==='POST'?{body:p.endsWith('release')?'{"p_guests":[],"p_day":1}':p.endsWith('day')?'{"p_now":"2027-01-05"}':p.includes('rpc')?'{}':`{"guest_id":"${uuid()}"}`}:{})});
  assert.ok([401,403].includes(r.status),role+' '+m+' '+p+' '+r.status)}
 assert.equal(psql(`select count(*) from pg_class where relname like 'fast21_reading_%s' and relkind='r' and relrowsecurity`),'2')});
await check('announcements were never changed',()=>assert.equal(annHash(),ann0));
const bad=results.filter(r=>!r[1]).length;console.log(`\n${results.length-bad} passed, ${bad} failed. Real emails sent: 0. Logs: ${T}`);process.exit(bad?1:0);
