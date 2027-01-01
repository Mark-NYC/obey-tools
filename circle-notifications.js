// The bell: who mentioned you or replied in your Circles, plus a short pop-up
// when something new arrives. Hidden when signed out, not in a Circle, or offline.
import {supabase} from './supabase.js';
import {communityAvatar,loadAvatarMap} from './community-avatars.js';
import {pushState,turnOn,turnOff} from './circle-push.js';
// Coming back to the page checks right away, and so does a phone alert.
const EVERY=120000,LAST_KEY='obeytools:notifications:last:v1';
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
// Conversations open on Daily SOS, the one place people talk. Only a steward's
// report goes to the Circles page, where members are managed.
export const linkFor=n=>n.kind==='report'?'/follow-circles.html?circle='+encodeURIComponent(n.circle_id)+'&tab=members'
 :'/daily-sos.html?chat='+encodeURIComponent(n.root)+(n.post&&n.post!==n.root?'&at='+encodeURIComponent(n.post):'');
const WORDS={mention:' mentioned you',reply:' replied to you',thread:' also replied',encourage:' encouraged you',pray:' prayed with you',report:' was reported',all:' wrote to everyone'};
export const sentence=n=>WORDS[n.kind]||' wrote to you';
// Several people encouraging one message is one line, not five.
export function group(list){
 const out=[],by=new Map();
 for(const n of list){
  const key=n.kind==='encourage'||n.kind==='pray'?n.kind+n.post:n.id,g=by.get(key);
  if(g){g.ids.push(n.id);if(!g.names.includes(n.actor))g.names.push(n.actor);g.read&&=n.read;g.seen&&=n.seen}
  else{const x={...n,ids:[n.id],names:[n.actor]};by.set(key,x);out.push(x)}
 }
 return out;
}
const people=names=>names.length<3?names.join(' and '):names[0]+' and '+(names.length-1)+' others';
export function ago(iso,now=Date.now()){
 const m=Math.max(0,Math.round((now-Date.parse(iso))/60000));
 return m<1?'Just now':m<60?m+'m':m<1440?Math.round(m/60)+'h':m<10080?Math.round(m/1440)+'d':new Date(iso).toLocaleDateString('en-US',{month:'short',day:'numeric'});
}
const CSS=`.cn-bell{position:relative;display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;border-radius:12px;background:transparent;color:inherit;cursor:pointer;flex:none}
.cn-bell[hidden]{display:none!important}.cn-bell svg{width:22px;height:22px}
.cn-bell:focus-visible,.cn-panel a:focus-visible,.cn-toast a:focus-visible,.cn-toast button:focus-visible{outline:3px solid #007aff;outline-offset:2px}
.cn-count{position:absolute;top:4px;right:3px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#c81e1e;color:#fff;font:700 11px/18px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-align:center}
.cn-count[hidden]{display:none}
/* Home page: just the bell. It scrolls away, so it never sits on a dark button. */
.cn-home{position:absolute;top:max(16px,env(safe-area-inset-top,0px));right:64px;z-index:1500}
.cn-panel,.cn-toast{font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#fff;color:#1c1c1e;border:1px solid #d9d9de;box-shadow:0 16px 40px rgba(0,0,0,.24);text-align:start}
.cn-panel{position:fixed;z-index:1600;width:min(380px,calc(100vw - 16px));max-height:min(70vh,560px);overflow-y:auto;border-radius:18px;padding:8px}
.cn-panel h2{font-family:inherit;font-size:17px;font-weight:700;line-height:1.3;margin:8px 10px;letter-spacing:0;color:inherit}
.cn-panel p{margin:4px 10px 14px;color:#6b6b72}
.cn-top{display:flex;align-items:center;justify-content:space-between}
.cn-clear{min-height:44px;padding:0 12px;border:0;border-radius:12px;background:none;color:#5c5c63;font:inherit;font-weight:600;cursor:pointer}.cn-clear:hover{background:#f4f4f5}
.cn-item{display:grid;grid-template-columns:36px minmax(0,1fr);gap:10px;padding:10px;border-radius:12px;color:inherit;text-decoration:none}
.cn-item:hover{background:#f4f4f5}.cn-item.cn-new{background:#e6f5ee}
.cn-push{padding:10px;margin-top:4px;border-top:1px solid #e7e7ea;font-size:14px;color:#5c5c63}
.cn-push button{min-height:44px;padding:8px 16px;border:1px solid #d1d1d6;border-radius:999px;background:#fff;color:#1c1c1e;font:inherit;font-weight:700;cursor:pointer}
.cn-face{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;font-size:13px;font-weight:700;background:#ececef}
.cn-item small,.cn-item span.cn-snip{display:block;color:#5c5c63;font-size:13px;overflow-wrap:anywhere}
.cn-toasts{position:fixed;z-index:1700;left:50%;transform:translateX(-50%);bottom:max(20px,env(safe-area-inset-bottom,0px));width:min(420px,calc(100vw - 24px))}
.cn-toast{display:flex;align-items:center;border-radius:18px;padding:4px}
.cn-toast .cn-item{flex:1;min-width:0}.cn-toast .cn-item:hover{background:none}
.cn-toast .cn-snip{display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.cn-toast button{width:44px;height:44px;border:0;background:none;color:#5c5c63;font-size:22px;cursor:pointer;flex:none}
@media (prefers-reduced-motion:no-preference){.cn-toast{animation:cn-in .2s ease-out}@keyframes cn-in{from{transform:translateY(16px);opacity:0}}}`;
const BELL='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/></svg>';

// place(bell): puts the bell on the page. currentPost: a conversation already open.
// line: an on-page line that already says who replied or encouraged you. The two
// stay in step, so nobody is told the same thing twice.
const LINE=new Set(['reply','encourage','pray']);
export function mountNotifications(place,{currentPost=null,line=null,first=null}={}){
 const css=el('style',CSS);document.head.append(css);
 const bell=el('button',undefined,'cn-bell');bell.type='button';bell.id='circle-bell';bell.hidden=true;bell.innerHTML=BELL;bell.setAttribute('aria-expanded','false');
 const count=el('span','','cn-count');count.hidden=true;count.setAttribute('aria-hidden','true');bell.append(count);place(bell);
 const toasts=el('div',undefined,'cn-toasts');toasts.setAttribute('role','status');document.body.append(toasts);
 let panel=null,items=[],unread=0,busy=false,uid=null,stamp=null,faces=new Map(),hide=0;
 const mark=(ids,read)=>supabase.rpc('follow_circle_notifications_mark',{p_ids:ids,p_read:read}).then(r=>{if(r.error)console.warn('Notifications not marked',r.error.message)});
 function paint(){
  count.hidden=!unread;count.textContent=unread>99?'99+':String(unread);
  bell.setAttribute('aria-label',unread?'Notifications, '+unread+' unread':'Notifications');
  if(uid&&stamp)keep();
 }
 function row(n,fresh){
  const a=el('a',undefined,'cn-item'+(fresh?' cn-new':''));a.href=linkFor(n);
  const t=el('span'),line=el('span');line.append(el('strong',people(n.names)),sentence(n));
  t.append(line,el('span',n.snippet,'cn-snip'),el('small',n.circle+' · '+ago(n.at)));
  a.append(communityAvatar(n.actor,'cn-face',faces.get(n.actor_id)),t);
  a.addEventListener('click',()=>{mark(n.ids,true)});return a;
 }
 function close(focus){if(!panel)return;panel.remove();panel=null;bell.setAttribute('aria-expanded','false');if(focus)bell.focus()}
 function open(){
  toasts.replaceChildren();
  panel=el('section',undefined,'cn-panel');panel.setAttribute('aria-label','Notifications');const top=el('div',undefined,'cn-top');top.append(el('h2','Notifications'));panel.append(top);
  if(items.length){
   const wipe=el('button','Clear','cn-clear');wipe.type='button';wipe.setAttribute('aria-label','Clear all notifications');wipe.addEventListener('click',()=>clear(wipe));
   top.append(wipe);panel.append(...group(items).map(n=>row(n,!n.read)));
  }else panel.append(el('p','Nothing yet. When someone mentions you or replies to you in a Circle, it shows here.'));
  document.body.append(panel);phone(panel);
  const r=bell.getBoundingClientRect();panel.style.top=r.bottom+6+'px';panel.style.right=Math.max(8,document.documentElement.clientWidth-r.right)+'px';
  if(panel.getBoundingClientRect().left<8){panel.style.right='8px'}
  bell.setAttribute('aria-expanded','true');
  if(line&&!line.hidden)line.querySelector('.activity-close')?.click();
  if(unread){mark(null,true);items=items.map(n=>({...n,read:true,seen:true}));unread=0;paint()}
  (panel.querySelector('a')||bell).focus();
 }
 async function clear(b){
  const before=items.reduce((a,n)=>Date.parse(n.at)>Date.parse(a)?n.at:a,items[0].at);b.disabled=true;
  const {error}=await supabase.rpc('follow_circle_notifications_clear',{p_before:before});
  if(error){b.disabled=false;b.textContent='Try again';return}
  items=[];unread=0;stamp=null;paint();
  if(!panel)return;
  panel.querySelectorAll('.cn-item,.cn-clear').forEach(x=>x.remove());
  panel.querySelector('.cn-top').after(el('p','You’re all caught up.'));bell.focus();
 }
 async function phone(root){
  const box=el('div',undefined,'cn-push');let state;try{state=await pushState()}catch{return}
  const say={off:'Get these on this device, even when the site is closed.',on:'On for this device.',blocked:'Notifications are blocked for this site in your browser settings.',install:'On iPhone, first add OBEY.TOOLS to your Home Screen: tap Share, then Add to Home Screen. Open it from there and tap the bell.'};
  const draw=(s,note)=>{box.replaceChildren(el('div',note||say[s]));if(s==='off'||s==='on'){const b=el('button',s==='on'?'Turn off':'Turn on notifications');b.type='button';
   b.addEventListener('click',async()=>{b.disabled=true;try{draw(await (s==='on'?turnOff():turnOn()))}catch{draw(s,'That didn’t work. Please try again.')}});box.append(b)}};
  if(!say[state]||!root.isConnected)return;draw(state);root.append(box);
 }
 function toast(list){
  const fresh=group(list);
  const box=el('div',undefined,'cn-toast');
  if(fresh.length===1)box.append(row(fresh[0]));
  else{const a=el('a',undefined,'cn-item');a.href='#';const t=el('span');t.append(el('strong',fresh.length+' new notifications'),el('span','From '+[...new Set(fresh.flatMap(n=>n.names))].slice(0,3).join(', '),'cn-snip'));
   const face=el('span',undefined,'cn-face');face.innerHTML=BELL;face.firstChild.setAttribute('width','18');a.append(face,t);a.addEventListener('click',e=>{e.preventDefault();open()});box.append(a)}
  const x=el('button','×');x.type='button';x.setAttribute('aria-label','Dismiss');x.addEventListener('click',()=>box.remove());box.append(x);
  toasts.replaceChildren(box);clearTimeout(hide);
  const later=()=>{hide=setTimeout(()=>box.remove(),8000)};later();
  for(const e of ['pointerenter','focusin'])box.addEventListener(e,()=>clearTimeout(hide));for(const e of ['pointerleave','focusout'])box.addEventListener(e,later);
 }
 async function check(){
  if(busy||document.hidden||!uid)return;busy=true;const who=uid;
  try{
   // On Daily SOS the first list comes with the Circles; don't wait forever for it.
   const given=first&&await Promise.race([first,new Promise(r=>setTimeout(r,15000))]);first=null;
   if(who!==uid)return;
   const {data,error}=given?{data:given}:await supabase.rpc('follow_circle_notifications_list',{p_limit:30,p_known:stamp});
   if(who!==uid)return;
   if(error||!data){bell.hidden=true;return} // signed out, or the database isn't updated yet
   if(data.same)return;
   stamp=data.stamp;
   bell.hidden=!data.member;if(!data.member)return;
   items=data.items;unread=data.unread;
   // Already looking at that conversation: nothing to announce.
   const here=items.filter(n=>!n.read&&currentPost&&n.root===currentPost);
   if(here.length){mark(here.map(n=>n.id),true);unread=Math.max(0,unread-here.length);for(const n of here)n.read=n.seen=true}
   paint();
   let fresh=items.filter(n=>!n.seen&&!n.read);
   const need=[...new Set(items.map(n=>n.actor_id).filter(Boolean))].filter(i=>!faces.has(i));
   if(need.length){const found=await loadAvatarMap(supabase,need);for(const i of need)faces.set(i,found.get(i));if(who!==uid)return}
   if(fresh.length&&!panel){
    mark(fresh.map(n=>n.id),false);
    if(line&&fresh.some(n=>LINE.has(n.kind))){
     // It loads on its own; give it a moment before deciding.
     for(let i=0;i<10&&line.hidden;i++)await new Promise(r=>setTimeout(r,200));
     if(who!==uid)return;if(!line.hidden)fresh=fresh.filter(n=>!LINE.has(n.kind));
    }
    if(fresh.length&&!panel)toast(fresh);
   }
  }catch{/* offline: keep what is on screen */}finally{busy=false}
 }
 // The bell shows what it had last time at once, then checks. Removed on
 // sign-out (device-privacy.js).
 function keep(){try{localStorage.setItem(LAST_KEY,JSON.stringify({user:uid,at:Date.now(),items,unread}))}catch{}}
 function last(){try{const v=JSON.parse(localStorage.getItem(LAST_KEY));if(v?.user===uid&&Date.now()-v.at<7*86400000){items=v.items;unread=v.unread;bell.hidden=false}else if(v)localStorage.removeItem(LAST_KEY)}catch{}}
 function account(next){if(!next)try{localStorage.removeItem(LAST_KEY)}catch{}if(next===uid)return;uid=next;stamp=null;items=[];unread=0;last();faces=new Map();close();toasts.replaceChildren();paint();if(uid)check();else bell.hidden=true}
 bell.addEventListener('click',()=>panel?close():open());
 document.addEventListener('click',e=>{if(panel&&e.target.isConnected&&!panel.contains(e.target)&&!bell.contains(e.target)&&!toasts.contains(e.target))close()});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&panel)close(true)});
 line?.addEventListener('click',()=>{
  const ids=items.filter(n=>!n.read&&LINE.has(n.kind)).map(n=>n.id);if(!ids.length)return;
  mark(ids,true);items=items.map(n=>ids.includes(n.id)?{...n,read:true,seen:true}:n);unread=items.filter(n=>!n.read).length;paint();
 });
 document.addEventListener('visibilitychange',check);
 setInterval(check,EVERY);
 navigator.serviceWorker?.addEventListener('message',e=>{if(e.data==='circle-notification')check()});
 supabase.auth.onAuthStateChange((_e,s)=>queueMicrotask(()=>account(s?.user?.id||null)));
 supabase.auth.getSession().then(r=>account(r.data?.session?.user?.id||null)).catch(()=>{});
 return {check};
}
