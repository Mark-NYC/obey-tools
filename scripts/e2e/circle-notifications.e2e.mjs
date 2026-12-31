// @mentions and on-screen notifications: real pages, real migrations and RLS.
//   Needs: psql, an EMPTY throwaway database in PG* env vars, Playwright.
//   node scripts/e2e/circle-notifications.e2e.mjs [screenshot-dir]
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {psql,serve,CLIENT} from './pg-bridge.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),SHOTS=process.argv[2]||null,PORT=8133,BASE='http://127.0.0.1:'+PORT;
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
const log=[],server=await serve(ROOT,PORT,log),browser=await chromium.launch(),errors=[];
async function page(who,width=390){
 const ctx=await browser.newContext({viewport:{width,height:844},deviceScaleFactor:SHOTS?2:1});
 await ctx.route('**/*',r=>{const u=r.request().url();return /\/supabase-js[-@]/.test(u)?r.fulfill({contentType:'text/javascript',body:CLIENT}):u.startsWith(BASE)?r.continue():r.abort()});
 await ctx.addInitScript(u=>{if(u)localStorage.setItem('__e2e_session',JSON.stringify({user:u,access_token:'e2e'}));localStorage.setItem('obeytools:sos-countdown-seen:v1',new Date().toDateString());localStorage.setItem('onboarding-seen','1');localStorage.setItem('onboarding-safety-seen','1')},who?U[who]:null);
 const p=await ctx.newPage();p.on('pageerror',e=>errors.push(who+': '+e.message));p.on('dialog',d=>d.accept());return p;
}
const shot=async(p,n)=>{if(SHOTS)await p.screenshot({path:path.join(SHOTS,n+'.png')})};
const go=async(p,u,sel)=>{await p.goto(BASE+u,{waitUntil:'domcontentloaded'});if(sel)await p.waitForSelector(sel,{timeout:10000})};
const fits=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
const circle='/follow-circles.html?circle='+C;
const kinds=who=>sql(`select coalesce(string_agg(n.kind||':'||left(p.body,12),'|' order by n.created_at),'') from follow_circle_notifications n join follow_circle_posts p on p.id=n.post_id where n.user_id='${U[who].id}'`);
try{
 // ── Suggestions while typing ──────────────────────────────────────────────
 const alice=await page('alice');await go(alice,'/daily-sos.html','#following-share-toggle:not([hidden])');await alice.waitForLoadState('networkidle');
 await alice.click('#following-share-toggle');await alice.click('#following-body');
 await alice.keyboard.type('Morning @bo');await alice.waitForSelector('.mention-list li');
 check((await alice.$$eval('.mention-list li',l=>l.map(x=>x.lastChild.textContent))).join()==='Bob,Bobby Tan','Typing @bo suggests the two people it could be');
 await shot(alice,'1-suggestions');
 await alice.keyboard.press('ArrowDown');await alice.keyboard.press('Enter');
 check(await alice.inputValue('#following-body')==='Morning @Bobby Tan ','Arrow and Enter insert the name',await alice.inputValue('#following-body'));
 await alice.keyboard.type('and @bob, email me at a@bob');await alice.keyboard.press('Escape');
 await alice.click('#following-submit');await alice.waitForSelector('.following-post .circle-mention');
 check((await alice.$$eval('.following-post .circle-mention',l=>l.map(x=>x.textContent))).join()==='@Bobby Tan,@bob','Tagged names are highlighted; an email address is not');
 check(await kinds('bob')==='mention:Morning @Bob'&&await kinds('dana')==='mention:Morning @Bob','Both people were notified once',[await kinds('bob'),await kinds('dana')]);
 check(await kinds('alice')==='','The writer is not notified');
 // Keyboard-free: tapping a suggestion.
 await alice.click('.following-post .following-act >> text=Reply');await alice.fill('.following-reply-form textarea','');await alice.type('.following-reply-form textarea','@');await alice.waitForSelector('.mention-list li');
 check(!(await alice.$$eval('.mention-list li',l=>l.map(x=>x.lastChild.textContent))).includes('Alice Lee'),'You are not suggested to yourself');
 await alice.click('.mention-list li >> text=Bobby Tan');check(await alice.inputValue('.following-reply-form textarea')==='@Bobby Tan ','Tapping a suggestion works too');
 await alice.fill('.following-reply-form textarea','');

 // ── Home page ─────────────────────────────────────────────────────────────
 const bob=await page('bob');await go(bob,'/index.html','.cn-toast');
 check(/Alice Lee mentioned you/.test(await bob.textContent('.cn-toast')),'Home page pops up who mentioned you');
 check(await bob.textContent('.cn-count')==='1'&&/1 unread/.test(await bob.getAttribute('#circle-bell','aria-label')),'Home page bell shows 1 unread');
 await bob.waitForTimeout(1200);await shot(bob,'2-home');
 const gap=await bob.evaluate(()=>{const b=document.querySelector('#circle-bell').getBoundingClientRect(),a=document.querySelector('.acct-icon-btn')?.getBoundingClientRect();return a?{overlap:b.right>a.left&&b.left<a.right&&b.bottom>a.top&&b.top<a.bottom,level:Math.abs(b.top-a.top)<2}:null});
 check(gap&&!gap.overlap&&gap.level,'Bell sits beside the account button',gap);check(await fits(bob),'Home page has no sideways scroll');
 await bob.evaluate(()=>scrollTo(0,400));await bob.waitForTimeout(100);await shot(bob,'2b-scrolled');
 check(await bob.evaluate(()=>scrollY>100&&['#circle-bell','.acct-icon-btn'].every(s=>document.querySelector(s).getBoundingClientRect().bottom<0)),'Bell and account button scroll away with the page');
 await go(bob,'/index.html','#circle-bell:not([hidden])');await bob.waitForTimeout(800);
 check(!(await bob.$('.cn-toast'))&&await bob.textContent('.cn-count')==='1','Reloading does not pop it up again, but it stays unread');
 const guest=await page(null);await go(guest,'/index.html','.acct-icon-btn');await guest.waitForTimeout(600);await shot(guest,'2c-signed-out');
 check(await guest.evaluate(()=>getComputedStyle(document.querySelector('.acct-icon-btn')).backgroundColor==='rgba(0, 0, 0, 0)')&&!(await guest.isVisible('#circle-bell').catch(()=>false)),'Signed out: a plain person icon and no bell');
 await guest.click('.acct-icon-btn');check(await guest.isVisible('#auth-section.open'),'It still opens sign-in');await guest.context().close();
 // Tap through to the conversation.
 await bob.click('#circle-bell');await bob.waitForSelector('.cn-panel .cn-item');await shot(bob,'3-panel');
 const spot=(p,sel)=>p.waitForFunction(s=>{const e=document.querySelector(s);if(!e)return false;const r=e.getBoundingClientRect();return r.top>=0&&r.top<innerHeight-40},sel,{timeout:10000});
 await bob.click('.cn-panel .cn-item');await spot(bob,'.following-post.is-focus');
 check(bob.url().startsWith(BASE+'/daily-sos.html')&&await bob.isVisible('.following-post.is-focus .following-reply-form'),'A tag opens that conversation on Daily SOS, ready to reply',bob.url());
 await bob.waitForTimeout(1200);await shot(bob,'9-tag-opens-sos');
 check(await bob.isHidden('.cn-count'),'Opened means read');
 // The Circles page is for people and settings; conversations are read there, not written.
 await go(bob,circle,'.member');await bob.waitForTimeout(300);await shot(bob,'11-circle-members');
 check(await bob.isVisible('#circle-bell')&&await fits(bob),'Circles page opens on members with the bell, no sideways scroll');
 await bob.click('[data-tab=feed]');await bob.waitForSelector('.post');
 check(await bob.locator('#tab-feed textarea,#tab-feed form').count()===0&&/Morning @Bobby Tan/.test(await bob.textContent('#feed-items')),'Past messages can be read but not written there');
 await shot(bob,'7-conversation');check(await fits(bob),'Past messages has no sideways scroll');
 await bob.click('.post >> text=Reply on Daily SOS');await spot(bob,'.following-post.is-focus');
 check(/daily-sos/.test(bob.url()),'Reply on Daily SOS opens that conversation');
 await bob.goto(BASE+circle+'&post='+await sql("select id from follow_circle_posts where parent_id is null limit 1"));await spot(bob,'.following-post.is-focus');
 check(/daily-sos/.test(bob.url()),'Phone alerts already received go to Daily SOS too');

 // ── A reply, live, on the daily reading page ──────────────────────────────
 // Let the page's own "replied to you" line load first: if it loads after the reply, it
 // announces the reply itself and the pop-up rightly stays away.
 await go(alice,'/daily-sos.html','#circle-bell:not([hidden])');await alice.waitForLoadState('networkidle');
 await bob.fill('.is-focus .following-reply-form textarea','Praying for you');await bob.click('.is-focus .following-send');await bob.waitForSelector('.following-reply');
 check(await kinds('alice')==='reply:Praying for','The author is notified of a reply');
 await alice.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await alice.waitForSelector('.cn-toast');
 check(/Bob replied to you/.test(await alice.textContent('.cn-toast')),'It pops up on an already open page');
 await shot(alice,'4-daily');check(await fits(alice),'Daily page has no sideways scroll');
 await alice.keyboard.press('Tab');
 // Alice answers in the thread: Bob's reply was answered, so Bob hears about it.
 await alice.click('.cn-toast .cn-item');await spot(alice,'.following-reply.is-focus');
 check(/Praying for you/.test(await alice.textContent('.following-reply.is-focus')),'It lands on the exact reply');
 await alice.fill('.following-post.is-focus .following-reply-form textarea, .following-post:has(.is-focus) .following-reply-form textarea','Thank you all');await alice.click('.following-post:has(.is-focus) .following-send');await alice.waitForFunction(()=>document.querySelectorAll('.following-reply').length===2);
 check((await kinds('bob')).endsWith('thread:Thank you al'),'People in the conversation hear when it continues');
 check((await kinds('dana')).split('|').length===1,'People who were only mentioned are not notified of every reply');

 // The reading page's own "replied to you" line and the bell act as one.
 await as('bob',`insert into follow_circle_posts(circle_id,author_id,parent_id,body) select circle_id,'${U.bob.id}',id,'Second reply' from follow_circle_posts where parent_id is null and author_id='${U.alice.id}' limit 1`);
 await go(alice,'/daily-sos.html','#activity-line:not([hidden])');await alice.waitForTimeout(2600);
 check(/Bob replied/.test(await alice.textContent('#activity-line'))&&!(await alice.$('.cn-toast'))&&await alice.textContent('.cn-count')==='1','The reading page says it once: its line, no pop-up on top');
 await shot(alice,'8-daily-line');await alice.click('.activity-close');await alice.waitForTimeout(300);
 check(await alice.isHidden('.cn-count')&&(await sql(`select count(*) from follow_circle_notifications where user_id='${U.alice.id}' and read_at is null`))==='0','Dismissing the line clears the bell too');

 // A tag inside a reading's conversation goes to that day, not today's.
 await as('alice',`insert into follow_circle_posts(circle_id,author_id,body,reading_day,mentioned_user_ids) values('${C}','${U.alice.id}','Day nine @Bob',9,array['${U.bob.id}']::uuid[])`);
 for(let n=0;n<4;n++)await as('alice',`insert into follow_circle_posts(circle_id,author_id,body,reading_day) values('${C}','${U.alice.id}','later ${n}',9)`);
 const nine=await sql("select id from follow_circle_posts where body like 'Day nine%'");
 await go(bob,'/daily-sos.html?chat='+nine);await spot(bob,'.following-post.is-focus');await bob.waitForTimeout(1200);
 check(/Day nine/.test(await bob.textContent('.following-post.is-focus'))&&/[?&]day=9/.test(bob.url())&&await bob.evaluate(()=>window.sosCircleBridge.day())===9&&await bob.locator('.following-post.is-focus').count()===1,'A tag from Day 9 opens Day 9, even below newer messages',bob.url());
 await shot(bob,'10-day-nine');check(await fits(bob),'and has no sideways scroll');
 await sql(`update follow_circle_notifications set read_at=now(),seen_at=now() where user_id='${U.bob.id}' and post_id='${nine}'`);
 await go(bob,'/daily-sos.html?chat=99999999-9999-4999-8999-999999999999');await bob.waitForFunction(()=>/no longer available/.test(document.querySelector('#following-notice').textContent));
 check(true,'A deleted message says so');

 // ── Opening the reading page asks for each thing once ─────────────────────
 {const asked=[],log=r=>{if(r.url().endsWith('/__db'))asked.push(JSON.parse(r.postData()))};const eve=await page('alice');
  // A slow server: every answer takes 400 ms, so waiting in line shows.
  await eve.route('**/__db',async r=>{await new Promise(x=>setTimeout(x,400));await r.continue()});eve.on('request',log);
  const t=Date.now();await go(eve,'/daily-sos.html','.following-post');const shown=Date.now()-t;
  await eve.waitForLoadState('networkidle');await eve.waitForTimeout(1200);
  const n=k=>asked.filter(b=>(b.rpc||b.table)===k).length;console.log('LOAD requests',asked.length,'messages after',shown,'ms');
  console.log('LOAD list',asked.map(b=>b.rpc||b.table).join());check(n('follow_circles_home')===1&&!n('follow_circle_schedule')&&!n('follow_circle_notifications_list')&&!n('follow_circle_posts'),'One request brings Circles, messages and notifications',asked.map(b=>b.rpc||b.table));
  // Next visit, on a server that takes 3 seconds per answer: the last messages
  // and the bell are there at once, then what changed since comes in.
  const last=k=>eve.evaluate(k=>localStorage.getItem(k),k),DAY='obeytools:following:last:v1',BELL='obeytools:notifications:last:v1';
  await eve.waitForFunction(k=>JSON.parse(localStorage.getItem(k)||'{}').feed?.posts.length,DAY);
  const old=await eve.locator('.following-post').first().getAttribute('data-post-id');
  await sql(`update follow_circle_posts set body='Changed since' where id='${old}'`);
  await eve.unroute('**/__db');await eve.route('**/__db',async r=>{await new Promise(x=>setTimeout(x,3000));await r.continue()});
  const t2=Date.now();await eve.goto(eve.url().split('?')[0]);await eve.waitForSelector('.following-post');const again=Date.now()-t2;await eve.waitForSelector('#circle-bell:not([hidden])');const bell=Date.now()-t2;
  console.log('LOAD return visit: messages after',again,'ms, bell after',bell,'ms');
  check(again<2500&&bell<2500,'A return visit shows messages and the bell before the server answers',[again,bell]);
  await eve.waitForSelector('.following-post >> text=Changed since',{timeout:20000});check(await eve.locator('[data-post-id="'+old+'"]').count()===1,'then what changed replaces it, once');
  // Someone else on this device, or nobody signed in, never sees that copy.
  await eve.evaluate(([a,b])=>{for(const k of [a,b]){const v=JSON.parse(localStorage.getItem(k));v.user='someone-else';localStorage.setItem(k,JSON.stringify(v))}},[DAY,BELL]);
  await eve.reload();await eve.waitForTimeout(1500);check(await eve.locator('.following-post').count()===0&&await eve.isHidden('#circle-bell'),'Another account’s copy is never shown');
  await eve.context().close();
  const out=await page(null);await go(out,'/daily-sos.html');await out.evaluate(([a,b])=>{localStorage.setItem(a,'{"user":"x"}');localStorage.setItem(b,'{"user":"x"}')},[DAY,BELL]);await out.reload();await out.waitForTimeout(1200);
  check(await out.evaluate(([a,b])=>localStorage.getItem(a)===null&&localStorage.getItem(b)===null,[DAY,BELL]),'Signed out, the copy is removed');await out.context().close();}

 // ── "@all": a leader writes to everyone ───────────────────────────────────
 {await sql(`update follow_circle_notifications set read_at=now(),seen_at=now();update follow_circle_members set notify_muted=true where user_id='${U.dana.id}'`);
 const all=who=>sql(`select count(*) from follow_circle_notifications where kind='all' and user_id='${U[who].id}'`);
 const top=()=>sql('select count(*) from follow_circle_posts where to_all_at is not null');
 // Members can type it, but it does nothing, even with a hand-made request.
 await as('bob',`insert into follow_circle_posts(circle_id,author_id,body,to_all_at) values('${C}','${U.bob.id}','Hey @all',now())`);
 check(await top()==='0'&&await all('alice')==='0','A member writing @all reaches nobody extra');
 await go(bob,'/daily-sos.html?day=4','#following-share-toggle:not([hidden])');await bob.waitForLoadState('networkidle');
 await bob.click('#following-share-toggle');await bob.click('#following-body');await bob.keyboard.type('@al');await bob.waitForSelector('.mention-list li');
 check(!/everyone/.test(await bob.textContent('.mention-list')),'Members are not offered @all');await bob.keyboard.press('Escape');
 await go(alice,'/daily-sos.html?day=9','#following-share-toggle:not([hidden])');await alice.waitForLoadState('networkidle');
 await alice.click('#following-share-toggle');await alice.click('#following-body');await alice.keyboard.type('@al');await alice.waitForSelector('.mention-list li');
 check(/all · everyone in this Circle/.test(await alice.textContent('.mention-list')),'The leader is');await shot(alice,'15-all-suggest');
 await alice.click('.mention-list li >> text=everyone');await alice.keyboard.type('we meet at 7 tonight');await alice.click('#following-submit');
 await alice.waitForSelector('#following-all .following-post');await alice.waitForFunction(()=>/top of the chat for 24 hours/.test(document.querySelector('#following-notice').textContent));
 check(await alice.locator('.following-post',{hasText:'we meet at 7'}).count()===1,'It shows once on its own day');
 check(await all('bob')==='1'&&await all('dana')==='0'&&await all('alice')==='0','Everyone is notified, except the writer and people who muted the Circle',[await all('bob'),await all('dana'),await all('alice')]);
 await go(bob,'/index.html','.cn-toast');check(/Alice Lee wrote to everyone/.test(await bob.textContent('.cn-toast')),'The pop-up says who wrote to everyone',await bob.textContent('.cn-toast'));
 await bob.click('.cn-toast .cn-item');await spot(bob,'#following-all .following-post.is-focus');
 check(await bob.evaluate(()=>window.sosCircleBridge.day())!==9,'Opening it keeps you on your own reading');
 await go(bob,'/daily-sos.html?day=4','#following-all .following-post');await bob.waitForLoadState('networkidle');
 check(/To everyone/.test(await bob.textContent('#following-all'))&&/@all/.test(await bob.textContent('#following-all .circle-mention')),'A member on another day sees it at the top');
 await bob.locator('#following-together').scrollIntoViewIfNeeded();await bob.evaluate(()=>document.getElementById('following-together').scrollIntoView());await shot(bob,'16-all-top');check(await fits(bob),'with no sideways scroll');
 check(!/Take down/.test(await bob.textContent('#following-all')),'Members cannot take it down');
 const pid=await sql('select id from follow_circle_posts where to_all_at is not null');
 check(!!(await as('bob',`select follow_circle_take_down('${pid}')`)).error&&!!(await as('bob',`update follow_circle_posts set to_all_at=null where id='${pid}'`)).error&&await top()==='1','not even by asking the database directly');
 // Each gets its own 24 hours, newest first; editing doesn't notify again; taking down; 24 hours.
 await as('alice',`insert into follow_circle_posts(circle_id,author_id,body,reading_day) values('${C}','${U.alice.id}','Moved to 8 @all',9)`);
 check(await top()==='2','A second @all does not cut the first one short');
 await as('alice',`update follow_circle_posts set body='Moved to 9 @all',mentioned_user_ids='{}' where body='Moved to 8 @all'`);
 check(await top()==='2'&&await all('bob')==='2','Fixing a typo keeps it up and does not notify again',await all('bob'));
 await go(alice,'/daily-sos.html?day=3','#following-all .following-post');await alice.waitForLoadState('networkidle');
 check(/Moved to 9/.test(await alice.locator('#following-all .following-post').first().textContent()),'Newest first');await alice.click('#following-all .cm-more>summary');await shot(alice,'17-all-menu');await alice.click('#following-all .cm-menu >> text=Take down from top');await alice.waitForFunction(()=>document.querySelectorAll('#following-all .following-post').length===1);
 check(await top()==='1'&&await sql(`select count(*) from follow_circle_posts where body='Moved to 9 @all' and to_all_at is null`)==='1','The leader can take it down; the message stays under its day');
 await as('alice',`insert into follow_circle_posts(circle_id,author_id,body,reading_day) values('${C}','${U.alice.id}','Old news @all',9)`);
 await sql(`update follow_circle_posts set to_all_at=now()-interval '25 hours' where to_all_at is not null`);
 await go(bob,'/daily-sos.html?day=4','#following-share-toggle:not([hidden])');await bob.waitForLoadState('networkidle');await bob.waitForTimeout(500);
 check(await bob.locator('#following-all .following-post').count()===0,'After 24 hours it is gone from the top');
 await as('alice',`insert into follow_circle_posts(circle_id,author_id,body) values('${C}','${U.alice.id}','Hi @Allison and me@all.example')`);
 check(await sql(`select to_all_at is null from follow_circle_posts where body like 'Hi @Allison%'`)==='t','@Allison and email addresses are not @all');
 // Leave things as they were: one unread for Bob, and Alice clear of the messages-per-minute limit.
 await sql(`update follow_circle_members set notify_muted=false;update follow_circle_notifications set read_at=now(),seen_at=now();update follow_circle_notifications set read_at=null where id=(select id from follow_circle_notifications where user_id='${U.bob.id}' order by created_at desc limit 1);update follow_circle_posts set created_at=created_at-interval '2 minutes'`);}

 // ── Dark mode lives in the three-dot menu ─────────────────────────────────
 await go(alice,'/daily-sos.html','#circle-bell:not([hidden])');await alice.waitForLoadState('networkidle');
 check((await alice.$$eval('.top-r button',l=>l.filter(b=>b.checkVisibility()).map(b=>b.id))).join()==='circle-bell,menu','Only the bell sits beside the menu');
 const light=()=>alice.evaluate(()=>document.documentElement.dataset.theme||'dark');const was=await light();
 await alice.click('#menu');await shot(alice,'14-menu');await alice.click('#theme-btn');check(await light()!==was&&await alice.isHidden('#plan-menu'),'It switches the theme and closes the menu');
 await alice.reload();await alice.waitForLoadState('networkidle');check(await light()!==was,'The choice is remembered');
 await alice.click('#menu');check((await alice.textContent('#theme-btn')).trim()===(was==='dark'?'Dark mode':'Light mode'),'The label offers the other one');await alice.click('#theme-btn');

 // ── Clear ─────────────────────────────────────────────────────────────────
 await go(alice,'/index.html','#circle-bell:not([hidden])');await alice.waitForTimeout(800);await alice.click('#circle-bell');await alice.waitForSelector('.cn-item');await shot(alice,'12-clear');
 await as('bob',`insert into follow_circle_posts(circle_id,author_id,body,mentioned_user_ids) values('${C}','${U.bob.id}','Just arrived @Alice Lee',array['${U.alice.id}']::uuid[])`);
 const danaHad=JSON.parse((await as('dana','select follow_circle_notifications_list()')).out).items.length;
 await alice.click('.cn-clear');await alice.waitForFunction(()=>/all caught up/.test(document.querySelector('.cn-panel').textContent));await alice.waitForTimeout(200);await shot(alice,'13-cleared');
 check(await alice.locator('.cn-panel .cn-item').count()===0&&!(await alice.$('.cn-clear')),'Clear empties the list');
 const left=JSON.parse((await as('alice','select follow_circle_notifications_list()')).out);
 check(left.items.length===1&&/Just arrived/.test(left.items[0].snippet)&&left.unread===1,'Something that arrived meanwhile is kept',left.items.length);
 check(danaHad>0&&JSON.parse((await as('dana','select follow_circle_notifications_list()')).out).items.length===danaHad,'Nobody else’s list is touched');
 check(!!(await psql('set role anon;select follow_circle_notifications_clear(now())')).error,'Signed-out visitors cannot call it');
 await as('alice','select follow_circle_notifications_clear(now())');await go(alice,'/index.html','#circle-bell:not([hidden])');await alice.waitForTimeout(800);await alice.click('#circle-bell');await alice.waitForSelector('.cn-panel');
 check(await alice.locator('.cn-panel .cn-item').count()===0&&!(await alice.$('.cn-clear')),'Cleared stays cleared after a reload, and an empty list has no button');await alice.keyboard.press('Escape');

 // ── Cost: an unchanged check is tiny ──────────────────────────────────────
 const full=(await as('bob',"select octet_length(follow_circle_notifications_list()::text)")).out,stamp=JSON.parse((await as('bob','select follow_circle_notifications_list()')).out).stamp;
 const idle=(await as('bob',`select follow_circle_notifications_list(30,'${stamp}')`)).out;
 check(idle==='{"same": true}','An unchanged check returns '+idle.length+' bytes instead of '+full,idle);

 // ── Privacy ───────────────────────────────────────────────────────────────
 const list=async who=>JSON.parse((await as(who,'select follow_circle_notifications_list()')).out);
 check(!!(await as('bob','select * from follow_circle_notifications')).error&&!!(await as('bob',`insert into follow_circle_notifications(user_id,circle_id,post_id,actor_id,kind) select '${U.alice.id}',circle_id,id,author_id,'reply' from follow_circle_posts limit 1`)).error,'Nobody can read or forge notifications directly');
 check(!!(await psql('set role anon;select follow_circle_notifications_list()')).error,'Signed-out visitors get nothing');
 await as('dana','select follow_circle_notifications_mark()');check((await list('bob')).unread===1,'Marking yours read does not touch anyone else’s',(await list('bob')).unread);
 await as('bob',`insert into follow_circle_blocks(user_id,blocked_user_id) values('${U.bob.id}','${U.alice.id}')`);
 check((await list('bob')).items.length===0,'Hiding someone hides their notifications');
 await as('alice',`insert into follow_circle_posts(circle_id,author_id,body,mentioned_user_ids) values('${C}','${U.alice.id}','hidden @Bob',array['${U.bob.id}']::uuid[])`);
 check(!(await kinds('bob')).includes('hidden'),'and stops new ones');
 await sql(`delete from follow_circle_members where circle_id='${C}' and user_id='${U.dana.id}'`);check((await list('dana')).items.length===0,'Leaving a Circle removes access to its notifications');
 check(!!(await as('alice',`insert into follow_circle_posts(circle_id,author_id,body,mentioned_user_ids) values('${C}','${U.alice.id}','x',array['${U.evan.id}']::uuid[])`)).error,'You cannot tag someone outside the Circle');
 // The one request follows the same rules: blocked people, other Circles, signed-out visitors.
 {const home=async who=>JSON.parse((await as(who,"select follow_circles_home(9,now()-interval '14 days')")).out);
 await sql(`insert into follow_circle_blocks(user_id,blocked_user_id) values('${U.bob.id}','${U.alice.id}') on conflict do nothing`);
 const b=await home('bob'),e=await home('evan'),a=await home('alice'),nine=h=>h.feeds.find(f=>f.day===9);
 check(nine(a).posts.length===3&&nine(a).count>3&&a.members.length===2,'One request: this day, its count and who is in the Circle',[nine(a),a.members.length]);
 check(!JSON.stringify([b.feeds,b.top,b.activity.replies,b.activity.hearts]).includes(U.alice.id),'It leaves out people you hid');
 check(!e.circles.length&&!e.members.length&&!nine(e).posts.length&&!e.top.length&&!e.notifications.items.length,'and shows nothing to someone outside the Circle',e);
 check(!!(await psql("set role anon;select follow_circles_home(9,now())")).error,'Signed-out visitors cannot call it');
 // Before the database has it, the page still loads the old way.
 await sql('alter function follow_circles_home(integer,timestamptz) rename to home_gone');
 const old=await page('alice');await go(old,'/daily-sos.html?day=9','.following-post');check(await old.isVisible('#circle-bell'),'Without it the page asks the old way');await old.context().close();
 await sql('alter function home_gone(integer,timestamptz) rename to follow_circles_home');}
 // Failure in notifications never blocks a message; before the migration the bell stays hidden.
 await sql('alter table follow_circle_notifications rename to gone');
 check(!(await as('alice',`insert into follow_circle_posts(circle_id,author_id,body) values('${C}','${U.alice.id}','still posts')`)).error&&!(await as('alice',`insert into follow_circle_posts(circle_id,author_id,parent_id,body) select circle_id,'${U.alice.id}',id,'r' from follow_circle_posts where parent_id is null limit 1`)).error,'Messages still post if notifications break');
 await go(alice,'/index.html');await alice.waitForTimeout(900);check(await alice.isHidden('#circle-bell'),'and the bell hides itself');
 await sql('alter table gone rename to follow_circle_notifications');
 const out=await page(null);await go(out,'/index.html');await out.waitForTimeout(900);check(await out.isHidden('#circle-bell'),'Signed-out home page shows no bell');
 // Desktop
 const wide=await page('alice',1280);await go(wide,'/index.html','#circle-bell:not([hidden])');await wide.click('#circle-bell');await wide.waitForSelector('.cn-panel');await wide.waitForTimeout(600);await shot(wide,'5-home-desktop');
 await wide.keyboard.press('Escape');check(!(await wide.$('.cn-panel')),'Escape closes the list');
 await go(wide,'/daily-sos.html','#circle-bell:not([hidden])');await wide.waitForTimeout(500);await shot(wide,'6-daily-desktop');
 // ── Name matching ─────────────────────────────────────────────────────────
 const names=await wide.evaluate(async()=>{const m=await import('/circle-mentions.js');const p=[{id:'1',name:'Sarah'},{id:'2',name:'Sarah Jane'},{id:'3',name:'Ana'},{id:'4',name:'Ana'}];return [m.mentionIds('hi @Sarah Jane!',p),m.mentionIds('hi @sarah.',p),m.mentionIds('@Ana',p),m.mentionIds('@Ana',p,new Set(['4'])),m.mentionIds('@Anabel x@Sarah',p)]});
 check(JSON.stringify(names)==='[["2"],["1"],[],["4"],[]]','Longest name wins; two people with one name are never guessed',names);
}catch(e){check(false,'Run completed',e.message)}
check(!errors.length,'No page errors',errors);
await browser.close();server.close();console.log(failures?failures+' failed':'All passed');process.exit(failures?1:0);
