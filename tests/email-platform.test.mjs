// Real migrations on a throwaway Postgres, real delivery code, simulated Resend.
// Needs PGHOST/PGUSER etc. for a server where databases can be created:
//   node --test tests/email-platform.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {build} from '../scripts/build-fast21-email.mjs'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),R=f=>path.join(root,f)
const shared=f=>import(pathToFileURL(R('supabase/functions/_shared/'+f)).href)
const {resend}=await shared('resend.ts'),{deliver,drain}=await shared('deliver.ts'),B=await shared('broadcast.ts')
const DB='email_platform_'+process.pid,CIRCLE='853d179d-f43b-4e7b-b803-1d71f7b61211'
const psql=(sql,db=DB)=>execFileSync('psql',['-qAtX','-v','ON_ERROR_STOP=1','-d',db,'-f','-'],{input:sql,encoding:'utf8',maxBuffer:1e8,stdio:['pipe','pipe','pipe']}).trim()
const file=f=>psql(fs.readFileSync(R(f),'utf8'))
const lit=v=>v===null||v===undefined?'null':typeof v==='number'||typeof v==='boolean'?String(v):Array.isArray(v)&&v.every(x=>typeof x==='string')?`array[${v.map(lit)}]::text[]`:"'"+String(typeof v==='object'?JSON.stringify(v):v).replaceAll("'","''")+"'"
const rows=sql=>JSON.parse(psql(`with q as (${sql}) select coalesce(json_agg(q),'[]') from q`))
const one=sql=>psql(sql)
// The small part of supabase-js the shared code uses.
const db={
 rpc:async(fn,args={})=>{try{const a=Object.entries(args).map(([k,v])=>k+'=>'+lit(v)).join(',');
  const set=psql(`select proretset or prorettype='record'::regtype from pg_proc where proname='${fn}'`)==='t'
  const d=JSON.parse(psql(set?`select coalesce(json_agg(q),'[]') from public.${fn}(${a}) q`:`select coalesce(to_json(public.${fn}(${a})::text),'null')`)||'null')
  return {data:set?d:d==='true'?true:d==='false'?false:/^\d+$/.test(d)?+d:d,error:null}}catch(e){return {data:null,error:{code:String(e.stderr||e).slice(0,300)}}}},
 from:t=>{let op='select',val,cond=[],conflict='',mode='',ret=false
  const q={select:()=>{ret=true;return q},eq:(k,v)=>{cond.push(`${k}=${lit(v)}`);return q},limit:()=>q,single:()=>{mode='single';return q},maybeSingle:()=>{mode='maybe';return q},
   update:v=>{op='update';val=v;return q},insert:v=>{op='insert';val=[v].flat();return q},delete:()=>{op='delete';return q},upsert:(v,o)=>{op='insert';val=[v].flat();conflict=o.onConflict;return q},
   then:(ok,no)=>{let out;try{const w=cond.length?' where '+cond.join(' and '):''
    if(op==='select')out=rows(`select * from public.${t}${w}`)
    else{const ks=op==='insert'?Object.keys(val[0]):[]
     const s=op==='update'?`update public.${t} set ${Object.entries(val).map(([k,v])=>k+'='+lit(v))}${w}`:op==='delete'?`delete from public.${t}${w}`:`insert into public.${t}(${ks}) values ${val.map(r=>'('+ks.map(k=>lit(r[k]))+')')}${conflict?` on conflict(${conflict}) do update set ${ks.map(k=>k+'=excluded.'+k)}`:''}`
     out=rows(s+' returning *')}
    out={data:mode?out[0]??null:out,error:null}}catch(e){out={data:null,error:{code:String(e.stderr||e).slice(0,300)}}}return Promise.resolve(out).then(ok,no)}}
  return q}}

function fakeResend(){
 const s={segments:[],props:[],contacts:new Map(),broadcasts:[],emails:[],idem:new Map(),fail:[],log:[],delivered:[]}
 const page=d=>[200,{data:d,has_more:false}]
 const handle=(m,p,b,h)=>{
  const f=s.fail.find(f=>f.n>0&&f.m===m&&p.match(f.p));if(f){f.n--;if(f.after)handle(m,p,b,h);return f.reply||[f.status,{name:f.name,message:f.name||'boom'},f.headers]}
  let x
  if(m==='POST'&&p==='/emails'){const k=h['Idempotency-Key'];if(s.idem.has(k))return [200,{id:s.idem.get(k)}];const id='e'+s.emails.length;s.idem.set(k,id);s.emails.push(b);return [200,{id}]}
  if(p==='/segments')return m==='GET'?page(s.segments):(x={id:'seg'+s.segments.length,name:b.name},s.segments.push(x),[201,x])
  if(p==='/contact-properties')return m==='GET'?page(s.props):(s.props.push(b),[201,{id:b.key}])
  if(p==='/contacts'&&m==='GET')return page([...s.contacts.values()].map(c=>({id:c.id,email:c.email,unsubscribed:c.unsubscribed})))
  if(p==='/contacts'){assert.notEqual(b.unsubscribed,false);s.contacts.set(b.email,{id:'c'+s.contacts.size,email:b.email,unsubscribed:false,first_name:b.first_name,properties:b.properties,segs:new Set(b.segments.map(x=>x.id))});return [201,{id:'c'}]}
  if(x=p.match(/^\/segments\/(\w+)\/contacts$/))return page([...s.contacts.values()].filter(c=>c.segs.has(x[1])))
  if(x=p.match(/^\/contacts\/([^/]+)\/segments\/(\w+)$/)){const c=s.contacts.get(decodeURIComponent(x[1]));if(!c)return [404,{}];m==='DELETE'?c.segs.delete(x[2]):c.segs.add(x[2]);return [200,{}]}
  if(x=p.match(/^\/contacts\/([^/]+)$/)){assert.ok(!('unsubscribed' in b),'never touches unsubscribed');Object.assign(s.contacts.get(decodeURIComponent(x[1])),b);return [200,{}]}
  if(p==='/broadcasts')return m==='GET'?page(s.broadcasts):(x={id:'b'+s.broadcasts.length,status:'draft',...b},s.broadcasts.push(x),[201,{id:x.id}])
  if(x=p.match(/^\/broadcasts\/(\w+)(\/send)?$/)){const i=s.broadcasts.findIndex(y=>y.id===x[1]);if(i<0)return [404,{}];const br=s.broadcasts[i]
   if(m==='GET')return [200,br];if(m==='DELETE'){if(br.status!=='draft')return [400,{}];s.broadcasts.splice(i,1);return [200,{}]}
   if(m==='PATCH'){Object.assign(br,b);return [200,{}]}
   if(br.status!=='draft')return [400,{name:'validation_error'}];br.status='sent'
   for(const c of s.contacts.values())if(c.segs.has(br.segment_id)&&!c.unsubscribed)s.delivered.push({key:br.name,to:c.email,html:fill(br.html,c),text:fill(br.text,c)})
   return [200,{}]}
  return [404,{name:'not_found'}]}
 const fill=(t,c)=>t.replace(/\{\{\{contact\.(\w+)(\|\w+)?\}\}\}/g,(_,k,f)=>k==='first_name'?c.first_name:c.properties[k]).replaceAll('{{{RESEND_UNSUBSCRIBE_URL}}}','https://unsubscribe.resend.com/x')
 s.call=resend({key:'test',sleep:async()=>{},fetch:async(u,o)=>{const p=u.replace('https://api.resend.com','').replace(/\?.*/,'');s.log.push(o.method+' '+p);const r=handle(o.method,p,o.body?JSON.parse(o.body):{},o.headers);if(r[0]===0)throw Error('socket closed');return new Response(JSON.stringify(r[1]),{status:r[0],headers:r[2]})}})
 return s}

const U=n=>`${String(n).repeat(8)}-1111-4111-8111-111111111111`
let ann
test.before(()=>{
 psql(`create database ${DB}`,'postgres')
 file('scripts/circles-test-bootstrap.sql')
 for(const f of ['20261122120000_follow_multiplying_circles','20261122190000_follow_circle_shared_schedules','20261123090000_follow_circle_conversations','20261124090000_follow_circle_activities','20261211120000_follow_circle_announcements','20261211180000_follow_circle_guests'])file('supabase/migrations/'+f+'.sql')
 file('scripts/email-platform-test-bootstrap.sql')
 const strip=f=>fs.readFileSync(R(f),'utf8').replace(/create extension if not exists (pg_net|pg_cron)[^;]*;/g,'')
 for(const f of ['01_schema','03_email_only_confirmation','04_account_progress_sync'])psql(strip('supabase/daily-sos-email/'+f+'.sql'))
 psql(strip('supabase/migrations/20261213130000_participation_emails.sql').split('-- Hourly.')[0])
 psql(`insert into public.follow_circles(id,name,owner_id) values('${CIRCLE}','Follow & Fish 2027','11111111-1111-4111-8111-111111111111')`)
 file('supabase/migrations/20261226130954_fast21_reading_track.sql')
 file('supabase/migrations/20261231000858_email_platform.sql')
 file('supabase/migrations/20261231000858_email_platform.sql') // safe to run twice
 file('supabase/migrations/20270101160000_follow_daily_together.sql');file('supabase/migrations/20270101160000_follow_daily_together.sql')
 psql(`update public.sos_email_runtime set enabled=true;
 delete from public.follow_circle_members where circle_id='${CIRCLE}';
 insert into public.follow_circle_members(circle_id,user_id,display_name,role,joined_at) values('${CIRCLE}','11111111-1111-4111-8111-111111111111','Alice <b>{{{x}}}','steward',now()-interval '9 days'),('${CIRCLE}','22222222-2222-4222-8222-222222222222','Bob','member',now()-interval '9 days');
 update public.follow_circle_members set email_announcements=false where user_id='22222222-2222-4222-8222-222222222222';
 insert into public.follow_circle_guests(circle_id,email,first_name,status,confirmed_at) values
  ('${CIRCLE}','alice@example.test','Alice G','confirmed',now()-interval '9 days'),('${CIRCLE}','gail@example.test','Gail','confirmed',now()-interval '9 days'),
  ('${CIRCLE}','hank@example.test','Hank','confirmed',now()-interval '9 days'),('${CIRCLE}','pending@example.test','Pen','pending',null),('${CIRCLE}','stopped@example.test','Stu','stopped',now()-interval '9 days');
 insert into public.fast21_reading_subscriptions(guest_id) select id from public.follow_circle_guests where email in('gail@example.test','stopped@example.test');`)
 ann=(slug)=>{const id=one(`insert into public.follow_circle_announcements(circle_id,slug,send_at,subject,body,button_label,button_url) values('${CIRCLE}','${slug}',now()+interval '1 hour','Rise & Shine, Day 1: we begin','Hello {name}.\n\nToday we begin.','Open','https://obey.tools/daily-sos.html') returning id`);one('select public.email_plan_broadcasts()');return id}
})
test.after(()=>psql(`drop database if exists ${DB} with (force)`,'postgres'))
const due=id=>psql(`update public.follow_circle_announcements set send_at=now()-interval '1 minute' where id='${id}';update public.email_broadcasts set send_at=now()-interval '1 minute' where announcement_id='${id}'`)
const legacy=()=>rows('select * from public.follow_circle_claim_announcements(200)')
const status=id=>one(`select status from public.email_broadcasts where announcement_id='${id}'`)
const on=v=>psql(`update public.email_runtime set broadcasts_enabled=${v}`)
const S=fakeResend()

test('switched off: the original sender works exactly as before',async()=>{
 on(false);const id=ann('off');due(id)
 assert.equal(await B.sendDue(db,S.call),null)
 assert.deepEqual(legacy().map(r=>r.email).sort(),['alice@example.test','gail@example.test','hank@example.test'])
 on(true);assert.equal(await B.sendDue(db,S.call),null,'turning broadcasts on later never resends it')
 assert.equal(S.broadcasts.length,0)
})
test('sync enrolls only opted-in people, one contact per address, right lists',async()=>{
 const r=await B.sync(db,S.call)
 assert.deepEqual([...S.contacts.keys()].sort(),['alice@example.test','gail@example.test','hank@example.test'])
 assert.equal(r.eligible,3);assert.equal(S.contacts.get('gail@example.test').segs.size,2);assert.equal(S.contacts.get('hank@example.test').segs.size,1)
 assert.equal((await B.sync(db,S.call)).changed,0,'nothing to change the second time')
})
test('broadcast goes out once, personalized, and blocks the original sender',async()=>{
 const id=ann('main');due(id)
 assert.equal(legacy().length,0,'owned by the broadcast before it is sent')
 const r=await B.sendDue(db,S.call);assert.equal(r.sent,3,JSON.stringify(r))
 const got=S.delivered.filter(d=>d.key==='announce-'+id);assert.equal(got.length,3)
 const a=got.find(d=>d.to==='alice@example.test'),g=got.find(d=>d.to==='gail@example.test')
 assert.match(g.html,/Hello Gail\./);assert.match(g.html,/you signed up for Rise/);assert.match(a.html,/you joined Follow/)
 assert.match(a.html,/Hello Alice b/);for(const d of got){assert.doesNotMatch(d.html+d.text,/\{\{\{/);assert.match(d.html,/circle-email\.html\?stop=[0-9a-f-]{36}/);assert.match(d.html,/Today we begin\./)}
 assert.equal(legacy().length,0);assert.equal(await B.sendDue(db,S.call),null)
})
test('someone who joined too late for the list still gets one copy; nobody gets two',async()=>{
 const id=ann('late');due(id);await B.sendDue(db,S.call)
 psql(`insert into public.follow_circle_guests(circle_id,email,first_name,status,confirmed_at) values('${CIRCLE}','late@example.test','Lee','confirmed',now()-interval '2 minutes')`)
 assert.deepEqual(legacy().filter(r=>r.announcement_id===id).map(r=>r.email),['late@example.test'])
 // Gail was sent as a guest, then joined the Circle with an account.
 psql(`insert into auth.users(id,email) values('${U(7)}','gail@example.test');insert into public.follow_circle_members(circle_id,user_id,display_name,joined_at) values('${CIRCLE}','${U(7)}','Gail',now()-interval '1 hour')`)
 assert.equal(legacy().length,0);psql(`delete from public.follow_circle_members where user_id='${U(7)}';delete from auth.users where id='${U(7)}'`)
})
test('lost answer after pressing send: checks with Resend, never sends twice',async()=>{
 const id=ann('lost');due(id)
 S.fail.push({m:'POST',p:/\/send$/,n:1,status:0,after:true},{m:'GET',p:/^\/broadcasts\/\w+$/,n:4,status:500})
 const r=await B.sendDue(db,S.call);assert.ok(r.error);assert.equal(status(id),'dispatching');assert.equal(legacy().length,0)
 assert.equal((await B.sendDue(db,S.call)).sent,4)
 assert.equal(S.delivered.filter(d=>d.key==='announce-'+id).length,4)
})
test('Resend refuses broadcasts: after 30 minutes the original sender takes over',async()=>{
 const id=ann('refuse');due(id);S.fail.push({m:'POST',p:/^\/broadcasts$/,n:9,status:403,name:'restricted_api_key'})
 assert.ok((await B.sendDue(db,S.call)).error);assert.equal(legacy().length,0)
 psql(`update public.email_broadcasts set send_at=now()-interval '31 minutes' where announcement_id='${id}'`)
 assert.equal((await B.sendDue(db,S.call)).fallback,true);S.fail.length=0
 assert.equal(legacy().length,4)
})
test('worker completely dead: the database releases the email after 45 minutes',()=>{
 const id=ann('dead');psql(`update public.follow_circle_announcements set send_at=now()-interval '46 minutes' where id='${id}';update public.email_broadcasts set send_at=now()-interval '46 minutes' where announcement_id='${id}'`)
 assert.equal(legacy().filter(r=>r.announcement_id===id).length,3) // Lee joined after its send time
})
test('a contact in the list who is not opted in stops the broadcast',async()=>{
 const id=ann('stranger');due(id);const seg=one("select segment_id from public.email_audiences where key='rise-shine-2027'")
 S.contacts.set('stranger@example.test',{id:'x',email:'stranger@example.test',unsubscribed:false,segs:new Set([seg])})
 assert.match((await B.sendDue(db,S.call)).error,/not opted in/);S.contacts.delete('stranger@example.test')
 assert.equal((await B.sendDue(db,S.call)).sent,4)
})
test('unsubscribe at Resend stops everything here and is never undone for them',async()=>{
 S.contacts.get('gail@example.test').unsubscribed=true
 const r=await B.sync(db,S.call);assert.equal(r.optedOut,1)
 assert.equal(one("select status from public.follow_circle_guests where email='gail@example.test'"),'stopped')
 assert.equal(one("select count(*) from public.fast21_reading_subscriptions s join public.follow_circle_guests g on g.id=s.guest_id where email='gail@example.test' and stopped_at is null"),'0')
 await B.sync(db,S.call);assert.equal(S.contacts.get('gail@example.test').unsubscribed,true);assert.equal(S.contacts.get('gail@example.test').segs.size,0)
 const id=ann('after');due(id);await B.sendDue(db,S.call);assert.ok(!S.delivered.some(d=>d.key==='announce-'+id&&d.to==='gail@example.test'))
 // She signs up and confirms again herself: the one-to-one sender reaches her.
 psql("update public.follow_circle_guests set status='confirmed',confirmed_at=now()+interval '1 second' where email='gail@example.test'")
 await B.sync(db,S.call);assert.equal(one("select status from public.follow_circle_guests where email='gail@example.test'"),'confirmed')
 psql("update public.follow_circle_guests set status='stopped' where email='gail@example.test'")
})
test('the stop link in a broadcast stops reminders and removes the contact from the list',async()=>{
 const t=one("select stop_token from public.email_contacts where email='hank@example.test'")
 assert.ok((await db.rpc('follow_circle_announcements_opt_out',{p_token:t})).data)
 assert.equal(one("select status from public.follow_circle_guests where email='hank@example.test'"),'stopped')
 await B.sync(db,S.call);assert.equal(S.contacts.get('hank@example.test').segs.size,0)
})
test('shared readings go out as one broadcast and are recorded per reader',async()=>{
 psql(`insert into public.fast21_reading_subscriptions(guest_id) select id from public.follow_circle_guests where email='late@example.test'`)
 // Day 1 is only planned ahead of time, so after January 1 the test adds it itself.
 psql("insert into public.email_broadcasts(key,audience,day_no,subject,send_at) select 'fast21-reading-1',key,1,'Day 1 reading',now()-interval '1 minute' from public.email_audiences where source='fast21_readings' on conflict(key) do update set send_at=excluded.send_at")
 assert.equal(rows("select * from public.fast21_reading_claim('2027-01-01 12:05Z',12)").length,0)
 assert.equal((await B.sendDue(db,S.call)).sent,1)
 const d=S.delivered.find(d=>d.key==='fast21-reading-1');assert.match(d.html,/fast-reading\.html\?stop=[0-9a-f-]{36}/);assert.match(d.html,/In the beginning/);assert.doesNotMatch(d.html,/\{\{\{|READTOKEN/)
 assert.equal(rows("select * from public.fast21_reading_claim('2027-01-01 12:05Z',12)").length,0)
 assert.equal(one('select provider_id from public.fast21_reading_deliveries where day_no=1'),'broadcast')
})
const mail=(key,priority='normal',flow='test')=>({key,flow,priority,to:'x@example.test',subject:'s',html:'h',text:'t',ttlHours:24})
test('one-to-one: same key sends once; rate limits are waited out',async()=>{
 const n=S.emails.length;S.fail.push({m:'POST',p:/^\/emails$/,n:2,status:429,name:'rate_limit_exceeded',headers:{'retry-after':'1'}})
 assert.equal(await deliver(db,S.call,mail('k1')),'sent');assert.equal(await deliver(db,S.call,mail('k1')),'sent');assert.equal(S.emails.length,n+1)
})
test('allowance: bulk stops first, then normal, essential keeps the reserve; queued mail is sent later',async()=>{
 const used=+one('select day_used from public.email_budget()'),cap=v=>psql(`update public.email_runtime set daily_cap=${v}`)
 cap(used+30);assert.equal(await deliver(db,S.call,mail('b1','bulk')),'queued');assert.equal(await deliver(db,S.call,mail('n1')),'sent')
 cap(used+20);assert.equal(await deliver(db,S.call,mail('n2')),'queued');assert.equal(await deliver(db,S.call,mail('e1','essential')),'sent')
 cap(0);assert.equal(await deliver(db,S.call,mail('e2','essential')),'queued')
 cap(1000);psql("update public.email_messages set next_at=now() where status='queued'")
 assert.equal((await drain(db,S.call)).sent,3);assert.equal(one("select count(*) from public.email_messages where status='queued'"),'0');cap(100)
})
test('daily quota error: nothing is dropped, everything pauses until midnight UTC',async()=>{
 S.fail.push({m:'POST',p:/^\/emails$/,n:1,status:429,name:'daily_quota_exceeded'})
 assert.equal(await deliver(db,S.call,mail('q1','essential')),'queued')
 const r=rows("select error_kind,attempts,next_at>now() later from public.email_messages where idem_key='q1'")[0];assert.deepEqual(r,{error_kind:'daily_quota',attempts:0,later:true})
 assert.equal(await deliver(db,S.call,mail('q2','essential')),'queued')
 assert.equal(one("select blocked_until=(date_trunc('day',now() at time zone 'UTC')+interval '1 day 1 minute') at time zone 'UTC' from public.email_runtime"),'t')
 assert.equal(rows('select * from public.sos_claim_due(12)').length,0)
 psql("update public.email_runtime set blocked_until=null;update public.email_messages set next_at=now() where status='queued'")
 assert.equal((await drain(db,S.call)).sent,2)
})
test('a rejected email is kept and shown; someone who opts out while queued is not mailed',async()=>{
 S.fail.push({m:'POST',p:/^\/emails$/,n:1,status:422,name:'validation_error'})
 assert.equal(await deliver(db,S.call,mail('r1')),'failed');assert.equal(one("select status from public.email_messages where idem_key='r1'"),'failed')
 assert.equal(await deliver(db,S.call,{...mail('o1','normal','announcement'),to:'stopped@example.test'}),'expired')
})
test('Resend’s own usage number wins when it is higher',()=>{
 psql(`update public.email_runtime set provider_checked_at=now(),provider_usage='{"emails":{"daily":{"used":97},"monthly":{"used":2000}}}'`)
 assert.ok(+one('select day_used from public.email_budget()')>=97);assert.equal(one("select public.email_allows('normal')"),'f');assert.equal(one("select public.email_allows('essential')"),'t')
 psql("update public.email_runtime set provider_checked_at=null")
})
test('only listed admins can open the dashboard, and tables are closed to the browser',()=>{
 const as=(id,sql)=>psql(`set role authenticated;set request.jwt.claim.sub='${id}';${sql}`)
 const alice='11111111-1111-4111-8111-111111111111'
 assert.throws(()=>as(alice,'select public.email_dashboard()'));psql(`insert into public.email_ops_admins values('${alice}')`)
 const d=JSON.parse(as(alice,'select public.email_dashboard()'));assert.ok(d.budget&&d.broadcasts.length);assert.doesNotMatch(JSON.stringify(d),/stopped@example/)
 for(const t of ['email_messages','email_contacts','email_runtime'])assert.throws(()=>as(alice,'select * from public.'+t))
 for(const f of ["email_apply_unsubscribe('a@b.c')","email_audience_people('rise-shine-2027')",'email_plan_broadcasts()'])assert.throws(()=>as(alice,'select public.'+f))
})
// Follow Daily "together". The database clock is replaced to move through the year.
const clock=t=>psql(`create or replace function public.follow_daily_now() returns timestamptz language sql stable set search_path='' as $$ select timestamptz '${t}' $$`)
const signUp=(email,track,hour=7)=>{const k=one(`insert into public.sos_email_pending(email,timezone,send_hour,track) values('${email}','America/Chicago',${hour},'${track}') on conflict(email) do update set track=excluded.track,send_hour=excluded.send_hour returning confirmation_token`);return JSON.parse(one(`select public.follow_daily_confirm('${k}')`))}
const sub=e=>rows(`select * from public.sos_email_subscriptions where email='${e}'`)[0]
const claim=()=>rows('select * from public.sos_claim_due(50)').filter(r=>/^tg-/.test(r.recipient)).map(r=>[r.recipient,r.day_no,r.delivery_id])
const clean=x=>x.map(r=>r.slice(0,2)).sort()
const local=f=>async u=>new Response(fs.readFileSync(R(u.split('/').at(-1)),'utf8'))
test('together: same day for everyone at 7 AM Eastern; own pace starts at Day 1; each keeps its place',()=>{
 psql("update public.email_runtime set daily_cap=1000,blocked_until=null;update public.sos_email_runtime set daily_limit=1000,max_per_run=100")
 clock('2027-01-05 15:00Z')
 const a=signUp('tg-a@example.test','together'),o=signUp('tg-own@example.test','own',9)
 assert.equal(a.track,'together');assert.equal(a.day,6);assert.equal(new Date(a.next_send_at).toISOString(),'2027-01-06T12:00:00.000Z')
 assert.equal(o.day,1);assert.equal(sub('tg-own@example.test').send_hour,9)
 assert.equal(one("select coalesce(public.follow_daily_confirm(gen_random_uuid())::text,'none')"),'none')
 assert.deepEqual(claim(),[],'nothing today');clock('2027-01-06 11:59Z');assert.deepEqual(claim(),[],'not before 7 AM')
 clock('2027-01-06 12:01Z');const c=claim();assert.deepEqual(clean(c),[['tg-a@example.test',6]])
 psql(`select public.sos_mark_sent('${c[0][2]}','x')`);assert.deepEqual(claim(),[],'once a day')
 clock('2027-01-09 13:00Z');assert.deepEqual(clean(claim()),[['tg-a@example.test',9]],'missed days are skipped, not piled up')
 // Before 7 AM Eastern, today's reading is still ahead.
 clock('2027-01-10 07:00Z');assert.equal(signUp('tg-night@example.test','together').day,10)
})
test('switching tracks keeps your own place and never blocks a day',()=>{
 clock('2027-01-10 15:00Z')
 psql("update public.sos_email_subscriptions set next_day=12 where email='tg-own@example.test';insert into public.sos_email_deliveries(subscription_id,day_no,status,sent_at) select id,11,'sent',now() from public.sos_email_subscriptions where email='tg-own@example.test'")
 const k=sub('tg-own@example.test').unsubscribe_token,m=x=>JSON.parse(one(`select public.follow_daily_manage('${k}',${x})`))
 let r=m("p_track=>'together'");assert.deepEqual([r.track,r.nextDay,r.ownDay],['together',11,12])
 clock('2027-01-11 12:01Z');const c=claim().find(x=>x[0]==='tg-own@example.test');assert.equal(c[1],11,'even a day already read alone');psql(`select public.sos_mark_sent('${c[2]}','x')`)
 r=m("p_track=>'own'");assert.deepEqual([r.track,r.nextDay],['own',12]);assert.equal(sub('tg-own@example.test').send_hour,9)
 r=m("p_status=>'paused'");assert.equal(r.status,'paused');clock('2027-01-15 12:01Z');assert.ok(!claim().some(x=>x[0]==='tg-own@example.test'))
 assert.equal(m("p_status=>'active'").nextDay,12)
})
test('Rise & Shine readers get one copy, and "keep going" moves them to the shared list',()=>{
 psql(`insert into public.follow_circle_guests(circle_id,email,first_name,status,confirmed_at) values('${CIRCLE}','tg-fast@example.test','Fay','confirmed',now()),('${CIRCLE}','tg-done@example.test','Don','confirmed',now());
 insert into public.fast21_reading_subscriptions(guest_id) select id from public.follow_circle_guests where email in('tg-fast@example.test','tg-done@example.test')`)
 clock('2027-01-19 15:00Z');signUp('tg-fast@example.test','together');clock('2027-01-20 12:01Z')
 assert.ok(!claim().some(x=>x[0]==='tg-fast@example.test'),'the fast email already has this reading')
 psql("delete from public.sos_email_subscriptions where email='tg-fast@example.test'")
 clock('2027-01-21 15:00Z');psql("update public.fast21_reading_subscriptions s set continued_at=now() from public.follow_circle_guests g where g.id=s.guest_id and g.email='tg-fast@example.test'")
 assert.deepEqual([sub('tg-fast@example.test').track,sub('tg-fast@example.test').next_day],['together',22])
 assert.equal(rows("select * from public.fast21_reading_claim('2027-01-22 12:05Z',40)").length,0)
 assert.equal(sub('tg-done@example.test'),undefined,'no reply means no more emails')
})
test('from Day 22 everyone reading together gets one broadcast, outside the daily allowance',async()=>{
 const A="'rise-shine-2027-readings'",people=()=>rows(`select * from public.email_audience_people(${A})`).map(p=>p.email).sort()
 clock('2027-01-21 15:00Z');assert.ok(people().includes('tg-done@example.test'));assert.ok(!people().includes('tg-a@example.test'))
 one('select public.email_plan_broadcasts()');assert.equal(one("select string_agg(key,',' order by day_no) from public.email_broadcasts where day_no>21"),[22,23,24,25,26,27,28].map(d=>'follow-daily-'+d).join())
 clock('2027-01-22 12:01Z');assert.deepEqual(people(),['tg-a@example.test','tg-fast@example.test','tg-night@example.test'])
 const arrive=(d,ago='1 minute')=>psql(`update public.email_broadcasts set send_at=now()-interval '${ago}' where key='follow-daily-${d}'`)
 arrive(22);assert.deepEqual(claim().filter(x=>x[0]!=='tg-own@example.test'),[],'the broadcast owns it')
 const used=one("select public.email_used_since(now()-interval '1 day')"),load=()=>B.loadText(local())
 const r=await B.sendDue(db,S.call,()=>Date.now(),load);assert.equal(r.sent,3,JSON.stringify(r))
 assert.equal(one("select public.email_used_since(now()-interval '1 day')"),used)
 const got=S.delivered.filter(d=>d.key==='follow-daily-22');assert.equal(got.length,3)
 for(const d of got){assert.match(d.html,/FOLLOW DAILY &nbsp;·&nbsp; DAY 22 OF 365/);assert.match(d.html,new RegExp('follow-daily-manage\\.html\\?token='+sub(d.to).unsubscribe_token));assert.match(d.html,/Follow &amp; Fish 2027/);assert.doesNotMatch(d.html+d.text,/\{\{\{|READTOKEN/)}
 assert.equal(sub('tg-a@example.test').next_day,23);assert.deepEqual(claim().filter(x=>x[0]!=='tg-own@example.test'),[])
 // Signed up after the list was sent: tomorrow, not twice today.
 clock('2027-01-22 12:20Z');assert.equal(signUp('tg-late@example.test','together').day,23)
 // Website text unavailable: waits, then the one-to-one sender takes over.
 clock('2027-01-23 12:01Z');arrive(23);const broken=async()=>{throw Error('Reading text unavailable')}
 assert.match((await B.sendDue(db,S.call,()=>Date.now(),broken)).error,/unavailable/);assert.deepEqual(claim().filter(x=>x[0]!=='tg-own@example.test'),[])
 psql("update public.email_broadcasts set lease_until=null where key='follow-daily-23'");arrive(23,'31 minutes')
 assert.equal((await B.sendDue(db,S.call,()=>Date.now(),broken)).fallback,true)
 assert.deepEqual(clean(claim()).filter(x=>x[0]!=='tg-own@example.test'),['a','fast','late','night'].map(n=>['tg-'+n+'@example.test',23]))
})
test('unsubscribing from the broadcast stops the shared emails; stopping the fast does too',async()=>{
 S.contacts.get('tg-night@example.test').unsubscribed=true;await B.sync(db,S.call);assert.equal(sub('tg-night@example.test').status,'stopped')
 psql("update public.fast21_reading_subscriptions s set stopped_at=now(),continued_at=null from public.follow_circle_guests g where g.id=s.guest_id and g.email='tg-fast@example.test'")
 assert.equal(sub('tg-fast@example.test').status,'stopped');assert.equal(sub('tg-own@example.test').status,'active')
})
test('the year ends cleanly and every day has a reading',async()=>{
 clock('2027-12-31 12:01Z');const c=claim().find(x=>x[0]==='tg-a@example.test');assert.equal(c[1],365);psql(`select public.sos_mark_sent('${c[2]}','x')`);assert.equal(sub('tg-a@example.test').status,'completed')
 assert.equal(signUp('tg-2028@example.test','together').track,'own','no shared plan after December 31')
 await B.loadText(local());for(let d=22;d<=365;d++)assert.ok(B.readingTemplate(d).html.length>3000,'day '+d)
})
test('browsers cannot call the new functions',()=>{
 for(const f of ['follow_daily_confirm(gen_random_uuid())','follow_daily_manage(gen_random_uuid())'])for(const r of ['anon','authenticated'])assert.throws(()=>psql(`set role ${r};select public.${f}`))
})
test('reading template is generated from the live sender and is current',()=>{
 assert.equal(fs.readFileSync(R('supabase/functions/_shared/fast21-email.ts'),'utf8'),build());for(let d=1;d<=21;d++)assert.ok(B.readingTemplate(d).html.length>3000)
})
test('no function calls Resend except the shared layer and the unchanged reading sender',()=>{
 for(const f of fs.readdirSync(R('supabase/functions')))if(!['_shared','daily-sos-delivery'].includes(f))assert.doesNotMatch(fs.readFileSync(R('supabase/functions/'+f+'/index.ts'),'utf8'),/api\.resend\.com/)
})
