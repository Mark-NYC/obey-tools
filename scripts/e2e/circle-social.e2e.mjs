// Editing, deleting and reporting any message, encouragement notifications, muting
// and phone notifications: real pages, real migrations and RLS.
//   Needs: psql, an EMPTY throwaway database in PG* env vars, Playwright.
//   node scripts/e2e/circle-social.e2e.mjs [screenshot-dir]
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {psql,serve,CLIENT} from './pg-bridge.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),SHOTS=process.argv[2]||null,PORT=8134,BASE='http://127.0.0.1:'+PORT;
if(SHOTS)fs.mkdirSync(SHOTS,{recursive:true});
const id=n=>`${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const U={alice:{id:id(1),email:'alice@example.test'},bob:{id:id(2),email:'bob@example.test'},dana:{id:id(4),email:'dana@example.test'},evan:{id:id(5),email:'evan@example.test'}};
const C='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
let failures=0;
const check=(ok,label,extra)=>{console.log((ok?'PASS ':'FAIL ')+label+(ok||extra===undefined?'':' '+JSON.stringify(extra)));if(!ok)failures++};
const sql=async s=>{const r=await psql(s);if(r.error)throw Error(r.error.message);return r.out};
const as=(who,s)=>psql(`set role authenticated;set request.jwt.claim.sub='${U[who].id}';${s}`);
for(const f of ['scripts/circles-test-bootstrap.sql',...['20261122120000_follow_multiplying_circles','20261122190000_follow_circle_shared_schedules','20261123090000_follow_circle_conversations','20261124090000_follow_circle_activities','20261211120000_follow_circle_announcements','20261211180000_follow_circle_guests','20261211200000_follow_circle_guest_lights','20261211220000_follow_circle_column_guards','20261231090000_circle_notifications','20261231120000_circle_social','20261231220000_circle_notifications_clear','20261231230000_circle_all','20261231240000_circles_home'].map(x=>'supabase/migrations/'+x+'.sql'),'scripts/e2e/fixtures.sql'])await sql(fs.readFileSync(path.join(ROOT,f),'utf8'));
await sql(`insert into follow_circles(id,name,owner_id) values('${C}','Morning Crew','${U.alice.id}');
 insert into follow_circle_members(circle_id,user_id,display_name,role) values('${C}','${U.alice.id}','Alice Lee','steward'),('${C}','${U.bob.id}','Bob','member'),('${C}','${U.dana.id}','Bobby Tan','member') on conflict do nothing;`);
const log=[],server=await serve(ROOT,PORT,log),browser=await chromium.launch({channel:'chromium'}),errors=[];
async function page(who,width=390){
 const ctx=await browser.newContext({permissions:['notifications'],viewport:{width,height:844},deviceScaleFactor:SHOTS?2:1});
 await ctx.route('**/*',r=>{const u=r.request().url();return /\/supabase-js[-@]/.test(u)?r.fulfill({contentType:'text/javascript',body:CLIENT}):u.startsWith(BASE)?r.continue():r.abort()});
 await ctx.addInitScript(u=>{if(u)localStorage.setItem('__e2e_session',JSON.stringify({user:u,access_token:'e2e'}));localStorage.setItem('obeytools:sos-countdown-seen:v1',new Date().toDateString());localStorage.setItem('onboarding-seen','1');localStorage.setItem('onboarding-safety-seen','1')},who?U[who]:null);
 await ctx.addInitScript(()=>{if(!window.PushManager)return;let sub=JSON.parse(localStorage.getItem('__sub')||'null');
  const wrap=s=>s&&{endpoint:s,toJSON:()=>({keys:{p256dh:'B'.repeat(87),auth:'a'.repeat(22)}}),unsubscribe:async()=>{localStorage.removeItem('__sub');sub=null;return true}};
  PushManager.prototype.getSubscription=async()=>wrap(sub);PushManager.prototype.subscribe=async o=>{if(!o.userVisibleOnly||o.applicationServerKey.length!==65)throw Error('bad subscribe');sub='https://web.push.apple.com/'+Math.random().toString(36).slice(2);localStorage.setItem('__sub',JSON.stringify(sub));return wrap(sub)}});
 ctx.setDefaultTimeout(8000);const p=await ctx.newPage();p.on('pageerror',e=>errors.push(who+': '+e.message));p.on('dialog',d=>d.accept(d.type()==='prompt'?'Unkind words':undefined));return p;
}
const shot=async(p,n)=>{if(SHOTS)await p.screenshot({path:path.join(SHOTS,n+'.png')})};
const go=async(p,u,sel)=>{await p.goto(BASE+u,{waitUntil:'domcontentloaded'});if(sel)await p.waitForSelector(sel,{timeout:10000})};
const fits=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
const circle='/follow-circles.html?circle='+C;
const kinds=who=>sql(`select coalesce(string_agg(n.kind||':'||left(p.body,12),'|' order by n.created_at),'') from follow_circle_notifications n join follow_circle_posts p on p.id=n.post_id where n.user_id='${U[who].id}'`);
await sql(`create schema net;create table net.calls(url text,secret text);create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$insert into net.calls values(url,headers->>'x-circle-push-secret');select 1::bigint$$`);
const post=async(who,body,x='')=>{const r=await as(who,`insert into follow_circle_posts(circle_id,author_id,body${x&&',parent_id'}) values('${C}','${U[who].id}','${body}'${x&&`,'${x}'`})`);if(r.error)throw Error(r.error.message);return sql(`select id from follow_circle_posts where body='${body}'`)};
const items=async who=>JSON.parse((await as(who,'select follow_circle_notifications_list()')).out);
const menu=async(p,row,what)=>{await row.locator('.cm-more>summary').first().click();await row.locator('.cm-menu button',{hasText:what}).first().click()};
try{
 const root=await post('bob','First post'),reply=await post('dana','Rude reply',root);
 // ── Every reply has a menu ────────────────────────────────────────────────
 const bob=await page('bob');await go(bob,circle+'&tab=messages','.post .reply');
 const labels=l=>l.locator('.cm-menu button').allTextContents();
 check((await labels(bob.locator('.reply').first())).join()==='Report,Hide this person','A reply from someone else can be reported or hidden',await labels(bob.locator('.reply').first()));
 await bob.locator('.reply .cm-more>summary').click();await shot(bob,'s1-reply-menu');check(await fits(bob),'The menu fits on a phone');await bob.keyboard.press('Escape');
 // The new-notification pop-up can cover the menu: dismiss it, as a person would.
 await bob.click('.cn-toast>button',{timeout:4000}).catch(()=>{});
 await menu(bob,bob.locator('.reply').first(),'Report');await bob.waitForFunction(()=>/Reported/.test(document.body.textContent));
 check(await sql('select post_body from follow_circle_reports')==='Rude reply','The report keeps what was said');
 check((await as('bob','select * from follow_circle_reports')).out==='','Members cannot read reports');
 const alice=await page('alice');await go(alice,'/index.html','.cn-toast');
 const seen=await alice.textContent('.cn-toast');check(/A message was reported/.test(seen)&&!seen.includes('Bob'),'The steward is told, without who reported',seen);
 check(!JSON.stringify(await items('alice')).includes(U.bob.id),'and the reporter’s id is not sent to the browser');
 // Editing or deleting can't erase the evidence.
 await as('dana',`update follow_circle_posts set body='Nice reply' where id='${reply}'`);
 await alice.click('.cn-toast .cn-item');await alice.waitForSelector('#reports-list .report');
 const rep=await alice.textContent('#reports-list');check(/Bobby Tan/.test(rep)&&/Rude reply/.test(rep)&&/Unkind words/.test(rep),'It opens the report: who wrote it, the original words, the reason',rep);
 await shot(alice,'s2-report');
 await go(alice,circle+'&tab=messages','.reply');check((await labels(alice.locator('.reply').first())).includes('Delete')&&!(await labels(alice.locator('.reply').first())).includes('Edit'),'A steward can delete a reply but never rewrite it');
 await menu(alice,alice.locator('.reply').first(),'Delete');await alice.waitForFunction(()=>!document.querySelector('.reply'));
 check(await sql(`select count(*) from follow_circle_posts where id='${reply}'`)==='0'&&await sql('select post_body from follow_circle_reports')==='Rude reply','Deleted; the evidence stays');
 check((await as('bob',`with d as(delete from follow_circle_posts where author_id<>'${U.bob.id}' returning 1) select count(*) from d`)).out==='0','A member cannot delete other people’s messages');

 // ── Editing ───────────────────────────────────────────────────────────────
 await go(bob,circle+'&tab=messages','.post');await menu(bob,bob.locator('.post').first(),'Edit');
 await bob.fill('.cm-edit textarea','First post, fixed @Al');await bob.press('.cm-edit textarea','End');await bob.type('.cm-edit textarea','i');await bob.waitForSelector('.mention-list li');await bob.click('.mention-list li');
 await shot(bob,'s3-edit');await bob.click('.cm-edit button[type=submit]');await bob.waitForSelector('.post .cm-edited');
 check(/First post, fixed @Alice Lee/.test(await bob.textContent('.post'))&&/Edited/.test(await bob.textContent('.post')),'Editing saves and shows "Edited"');
 check((await kinds('alice')).split('|').filter(x=>x.startsWith('mention')).length===1,'Someone newly tagged in an edit is notified',await kinds('alice'));
 await as('bob',`update follow_circle_posts set body='First post, fixed again @Alice Lee' where id='${root}'`);
 check((await kinds('alice')).split('|').filter(x=>x.startsWith('mention')).length===1,'Editing again does not notify them twice');
 check((await as('alice',`with u as(update follow_circle_posts set body='x' where id='${root}' returning 1) select count(*) from u`)).out==='0','Nobody can edit someone else’s message, stewards included');
 const old=await sql(`select updated_at from follow_circle_posts where id='${root}'`);await as('bob',`update follow_circle_posts set updated_at=created_at where id='${root}'`);
 check(await sql(`select updated_at from follow_circle_posts where id='${root}'`)===old,'"Edited" cannot be hidden');

 // ── Encouragement ─────────────────────────────────────────────────────────
 await go(alice,'/daily-sos.html?chat='+root,'.following-post.is-focus');await alice.waitForTimeout(800);await alice.click('.is-focus .following-encourage');await alice.waitForTimeout(500);
 await as('dana',`insert into follow_circle_reactions(post_id,circle_id,user_id) values('${root}','${C}','${U.dana.id}')`);
 check((await kinds('bob')).split('|').filter(x=>x.startsWith('encourage')).length===2&&(await items('bob')).unread===1,'Two people encouraging one message counts once',await kinds('bob'));
 await go(bob,'/index.html','.cn-toast');check(/and .* encouraged you/.test(await bob.textContent('.cn-toast')),'and shows as one line',await bob.textContent('.cn-toast'));await shot(bob,'s4-encouraged');
 await as('dana',`delete from follow_circle_reactions where user_id='${U.dana.id}'`);check((await kinds('bob')).split('|').filter(x=>x.startsWith('encourage')).length===1,'Undoing it takes the notification back');
 await sql(`insert into follow_circle_posts(circle_id,author_id,body,kind,prayer_initials,prayer_stage) select '${C}','${U.bob.id}','Pray for J','prayer','J','casual'`);
 await as('alice',`insert into follow_circle_reactions(post_id,circle_id,user_id) select id,circle_id,'${U.alice.id}' from follow_circle_posts where kind='prayer'`);
 check((await kinds('bob')).includes('pray:Pray for J'),'Praying tells the person who asked',await kinds('bob'));

 // ── Mute ──────────────────────────────────────────────────────────────────
 await go(bob,circle,'#circle-view:not([hidden])');await bob.click('[data-tab=about]');await bob.check('#notify-muted');await shot(bob,'s5-mute');
 check(await bob.locator('#email-replies,#email-mentions,#email-digest').count()===0,'No email options for mentions, replies or a digest');
 await bob.click('#member-settings button[type=submit]');await bob.waitForTimeout(500);check(await sql(`select notify_muted from follow_circle_members where user_id='${U.bob.id}'`)==='t','Mute is saved');
 const before=(await kinds('bob')).split('|').length;await post('alice','Muted reply',root);check((await kinds('bob')).split('|').length===before,'Muted: replies stay quiet');
 await as('alice',`insert into follow_circle_posts(circle_id,author_id,body,mentioned_user_ids) values('${C}','${U.alice.id}','Urgent @Bob',array['${U.bob.id}']::uuid[])`);
 check((await kinds('bob')).split('|').length===before+1,'Muted: a direct mention still gets through');
 await sql('update follow_circle_members set notify_muted=false');

 // ── Phone notifications ───────────────────────────────────────────────────
 const {createECDH}=await import('node:crypto');const k=createECDH('prime256v1');k.generateKeys();
 await go(bob,'/index.html','#circle-bell:not([hidden])');await bob.click('#circle-bell');await bob.waitForTimeout(400);
 check(!(await bob.$('.cn-push')),'Before the server is set up, phone notifications are not offered');await bob.keyboard.press('Escape');
 await sql(`update circle_push_runtime set public_key='${k.getPublicKey('base64url')}',private_key='p'`);
 const calls=()=>sql('select count(*) from net.calls');const c0=await calls();
 await post('alice','No phone yet',root);check(await calls()===c0,'Nobody with a phone: nothing is sent');
 await bob.click('#circle-bell');await bob.waitForSelector('.cn-push button');await shot(bob,'s6-push-offer');await bob.click('.cn-push button');await bob.waitForSelector('.cn-push:has-text("On for this device")');
 check(await sql('select count(*) from push_subscriptions')==='1','One tap turns it on');
 await post('alice','Ping',root);check(await sql("select count(*)||max(url)||bool_and(c.secret=r.secret) from net.calls c,circle_push_runtime r")==='1https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/circle-pushtrue','A reply wakes the sender once, right away',await sql('select count(*),max(url) from net.calls'));
 const claim=await psql("set role service_role;select actor,kind,circle from circle_push_claim()"),again=await psql('set role service_role;select count(*) from circle_push_claim()');
 check(claim.out==='Alice Lee|reply|Morning Crew'&&again.out==='0','Each one is sent once',[claim,again]);
 check(!!(await as('bob','select * from circle_push_claim()')).error&&!!(await as('bob','select * from push_subscriptions')).error&&!!(await as('bob','select * from circle_push_runtime')).error,'Phones, keys and the queue are private');
 check(!!(await as('bob',"select circle_push_save('https://evil.example/x','"+'B'.repeat(87)+"','"+'a'.repeat(22)+"')")).error,'Only real push services are accepted');
 // The real service worker receives a real push message.
 const cdp=await bob.context().newCDPSession(bob);let reg;cdp.on('ServiceWorker.workerRegistrationUpdated',e=>{reg=e.registrations[0]?.registrationId||reg});await cdp.send('ServiceWorker.enable');await bob.waitForTimeout(400);
 await cdp.send('ServiceWorker.deliverPushMessage',{origin:BASE,registrationId:reg,data:JSON.stringify({title:'Alice Lee replied to you',body:'Morning Crew',tag:'t',url:'/x'})});await bob.waitForTimeout(600);
 const shown=await bob.evaluate(async()=>(await (await navigator.serviceWorker.ready).getNotifications()).map(n=>[n.title,n.body,n.data.url]));
 check(JSON.stringify(shown)==='[["Alice Lee replied to you","Morning Crew","/x"]]','The phone shows it',shown);
 await bob.evaluate(async()=>{const {supabase}=await import('/supabase.js');await supabase.auth.signOut()}).catch(()=>{});
 check(await bob.evaluate(()=>localStorage.getItem('__sub'))===null,'Signing out stops it on that device');
 // Shared device: the next person never gets the last person's notifications.
 // ── Home reading page ─────────────────────────────────────────────────────
 await sql(`update follow_circle_posts set reading_day=1 where id='${root}'`);
 const dana=await page('dana');await go(dana,'/daily-sos.html');const has=await dana.waitForSelector('.cm-more',{timeout:8000}).catch(()=>null);
 check(!!has,'The daily reading has the same menu');if(has){await has.scrollIntoViewIfNeeded();await dana.click('.cm-more>summary');await dana.waitForTimeout(200);await shot(dana,'s7-daily-menu');check(await fits(dana),'and it fits')}
 // Notifications failing never blocks anything.
 await sql('alter table follow_circle_notifications rename to gone');
 check(!(await as('dana',`insert into follow_circle_reactions(post_id,circle_id,user_id) values('${root}','${C}','${U.dana.id}')`)).error&&!(await as('dana',`insert into follow_circle_reports(circle_id,post_id,reporter_id,reason) values('${C}','${root}','${U.dana.id}','still works')`)).error,'Encouraging and reporting still work if notifications break');
 check(await sql("select count(*) from follow_circle_email_outbox")==='0','No emails were queued by any of this');
}catch(e){check(false,'Run completed',e.message)}
check(!errors.length,'No page errors',errors);
await browser.close();server.close();console.log(failures?failures+' failed':'All passed');process.exit(failures?1:0);
