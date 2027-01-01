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
 // Only readings still ahead are planned, so what is planned depends on today's date: set up day 1 alone.
 psql(`delete from public.email_broadcasts where day_no is not null;
 insert into public.email_broadcasts(key,audience,day_no,subject,send_at) select 'fast21-reading-1',key,1,'Day 1 reading',now()-interval '1 minute' from public.email_audiences where source='fast21_readings'`)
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
test('reading template is generated from the live sender and is current',()=>{
 assert.equal(fs.readFileSync(R('supabase/functions/_shared/fast21-email.ts'),'utf8'),build());for(let d=1;d<=21;d++)assert.ok(B.readingTemplate(d).html.length>3000)
})
test('no function calls Resend except the shared layer and the unchanged reading sender',()=>{
 for(const f of fs.readdirSync(R('supabase/functions')))if(!['_shared','daily-sos-delivery'].includes(f))assert.doesNotMatch(fs.readFileSync(R('supabase/functions/'+f+'/index.ts'),'utf8'),/api\.resend\.com/)
})
