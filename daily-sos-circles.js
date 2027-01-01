import {supabase} from './supabase.js';
import {communityAvatar,paintAvatar,loadAvatarMap,communityProfilesReady} from './community-avatars.js';
import {mountGoogleSignIn} from './google-profile-auth.js';
import {giveNotifications} from './circles-home.js';
import {attachMentions,mentionNodes,circlePeople,EVERYONE} from './circle-mentions.js';
import {messageMenu,editedTag} from './circle-actions.js';

// Community is optional: Daily SOS must remain fully usable if this module fails.
const root=document.getElementById('following-together');
const $=id=>document.getElementById(id);
const bridge=()=>window.sosCircleBridge;
const PAGE=20;
let user=null,circles=[],expanded=false,filter='',offset=0,requestId=0,loading=false;
let initialScheduleApplied=false,myPhoto=null;
// Which reading is on screen. null: your daily reading (primary Circle or own
// pace). A Circle id or 'own': viewing that instead, without changing the daily
// reading. Carried in the URL (?circle= or ?pace=own) so links and reloads keep it.
const startParams=new URLSearchParams(location.search);
let viewing=startParams.get('circle')||(startParams.get('pace')==='own'?'own':null);
const element=(tag,text,cls)=>{
 const el=document.createElement(tag);
 if(text!==undefined)el.textContent=text;
 if(cls)el.className=cls;
 return el;
};
const button=(label,handler,cls='following-small')=>{
 const b=element('button',label,cls);b.type='button';b.addEventListener('click',handler);return b;
};
const message=(text,error=false)=>{
 $('following-notice').textContent=text||'';
 $('following-notice').classList.toggle('following-error',error);
};
const day=()=>bridge()?.day?.()||1;
const ICON={
 heart:'<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
 reply:'<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
 send:'<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>'
};
const icon=name=>{const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');s.setAttribute('class','following-ico');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-width','2');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');s.innerHTML=ICON[name];return s};
const avatar=(name,cls='following-avatar',photo)=>communityAvatar(name,cls,photo);
function when(iso){
 const t=new Date(iso);if(Number.isNaN(t.getTime()))return '';
 const mins=Math.round((Date.now()-t.getTime())/60000);
 if(mins<1)return 'Just now';if(mins<60)return mins+'m';
 const hours=Math.round(mins/60);if(hours<24)return hours+'h';
 if(hours<48)return 'Yesterday';
 return t.toLocaleDateString('en-US',{month:'short',day:'numeric'});
}
const J=()=>window.OBEY_SOS_JOURNEY;
const names2=list=>J()?.listNames?J().listNames(list):list.join(', ');
// Reflections seen on this device, so a friend's new reflection is noticeable.
// Stored locally only; nothing is sent anywhere.
const SEEN_KEY='obeytools:following:seen:v1';
const seen=(()=>{try{return new Set(JSON.parse(localStorage.getItem(SEEN_KEY))||[])}catch{return new Set()}})();
function markSeen(ids){
 let changed=false;for(const id of ids)if(!seen.has(id)){seen.add(id);changed=true}
 if(!changed)return;
 try{localStorage.setItem(SEEN_KEY,JSON.stringify([...seen].slice(-600)))}catch{}
}
const firstVisit=!localStorage.getItem(SEEN_KEY);
// What this account saw last on this device, shown at once while the real answer
// is on its way. Removed on sign-out (device-privacy.js).
const LAST_KEY='obeytools:following:last:v1';
function lastSeen(){
 try{const v=JSON.parse(localStorage.getItem(LAST_KEY));return v&&v.user===user?.id&&Date.now()-v.at<7*86400000?v:null}catch{return null}
}
function keepLast(part){
 if(!user)return;
 try{localStorage.setItem(LAST_KEY,JSON.stringify({...lastSeen(),...part,user:user.id,at:Date.now()}))}catch{}
}
function forgetLast(){try{localStorage.removeItem(LAST_KEY)}catch{}}
// Messages with everything a card needs, as plain data and back.
const pack=(posts,{names,replyCounts,reactions})=>({posts,names:[...names],replies:[...replyCounts],reactions:[...reactions]});
const unpack=p=>({names:Object.assign(new Map(p.names),{avatars:new Map()}),replyCounts:new Map(p.replies),reactions:new Map(p.reactions)});
// Never redraw what someone is reading or typing into just to show the same thing.
let shownDay='',shownTop='';
const busyIn=box=>!!box.querySelector('details[open],.following-replies:not([hidden])')||[...box.querySelectorAll('textarea')].some(t=>t===document.activeElement||t.value.trim());
const myName=()=>primaryCircle()?.display_name||user?.user_metadata?.full_name||user?.email||'';
const circleLabel=id=>circles.find(c=>c.circle_id===id)?.circle_name||'Circle';
const allowedIds=()=>circles.map(c=>c.circle_id);
// Sharing is always available, but becomes the natural next step once the
// day's SOS is complete. Completion never depends on sharing.
function updateShareEmphasis(){
 const b=$('following-share-toggle'),done=!!bridge()?.completed?.();
 b.classList.toggle('following-featured',done);
 $('following-share-label').textContent=done?'Today is complete. Share what stood out with your Circle?':'Share a reflection or prayer request';
}
const primaryCircle=()=>circles.find(c=>c.is_primary)||null;
const viewingOwn=()=>viewing==='own'||(!viewing&&!primaryCircle());
const viewedCircle=()=>viewingOwn()?null:(viewing?circles.find(c=>c.circle_id===viewing):primaryCircle())||null;
const isDailyView=()=>!viewing||(viewing==='own'&&!primaryCircle())||viewing===primaryCircle()?.circle_id;
const hasDayParam=()=>new URLSearchParams(location.search).has('day');
const dayText=c=>c.finished?'Finished Day 365':'Day '+c.day_no;
// Show the chosen reading: that Circle's calendar decides "today", or your own pace.
function applyView(jump){
 const c=viewedCircle();
 bridge()?.setSchedule?.(c);
 if(!jump||hasDayParam())return;
 const target=c?Number(c.day_no):(viewing==='own'?bridge()?.soloDay?.():null);
 if(Number.isInteger(target)&&target>=1&&target<=365&&bridge()?.day?.()!==target)bridge()?.goToDay?.(target);
}
function setView(next,{jump=true}={}){
 viewing=next;
 if(isDailyView())viewing=null;
 const url=new URL(location.href);
 url.searchParams.delete('circle');url.searchParams.delete('pace');if(jump)url.searchParams.delete('day');
 if(viewing==='own')url.searchParams.set('pace','own');else if(viewing)url.searchParams.set('circle',viewing);
 history.replaceState(null,'',url.pathname+url.search+url.hash);
 applyView(jump);setContext();updateTargetOptions();
}
function closeSwitcher(focus){
 const menu=$('reading-switch-menu');if(!menu||menu.hidden)return;
 menu.hidden=true;$('reading-switch-btn').setAttribute('aria-expanded','false');
 if(focus)$('reading-switch-btn').focus();
}
function switchItem(name,meta,tag,checked,onPick){
 const b=element('button',undefined,'rs-item');b.type='button';b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(checked));
 const main=element('span',undefined,'rs-main');main.append(element('span',name,'rs-name'),element('span',meta,'rs-meta'));
 b.append(main);if(tag)b.append(element('span',tag,'rs-tag'));
 b.addEventListener('click',()=>{closeSwitcher(true);onPick()});
 return b;
}
function renderSwitcher(){
 const box=$('reading-switch');if(!box)return;
 box.hidden=!user||!circles.length;
 const ctx=$('reading-context');
 if(box.hidden){ctx.hidden=true;return}
 const c=viewedCircle(),primary=primaryCircle();
 $('reading-switch-label').textContent=c?'Reading with':'Reading at';
 $('reading-switch-name').textContent=c?c.circle_name:'your own pace';
 const menu=$('reading-switch-menu');menu.replaceChildren();
 for(const circle of circles)menu.append(switchItem(circle.circle_name,dayText(circle),circle.is_primary?'Your daily reading':'',c?.circle_id===circle.circle_id,()=>setView(circle.circle_id)));
 menu.append(element('div',undefined,'rs-sep'));
 menu.append(switchItem('My own pace','Day '+(bridge()?.soloDay?.()||1),primary?'':'Your daily reading',!c,()=>setView('own')));
 menu.append(element('span','Viewing another reading doesn’t change your daily reading.','rs-foot'));
 // Viewing something other than the daily reading: say so, offer the way back.
 ctx.hidden=isDailyView();
 if(!ctx.hidden){
  const daily=primary?primary.circle_name:'your own pace';
  $('reading-context-text').textContent=c
   ?'You’re viewing '+c.circle_name+(/s$/i.test(c.circle_name)?'’':'’s')+' reading. Your daily reading is '+daily+'.'
   :'You’re viewing your own pace. Your daily reading is '+daily+'.';
  $('reading-make-primary').textContent=c?'Make '+c.circle_name+' my daily reading':'Make my own pace my daily reading';
 }
}
function setContext(){
 const primary=viewedCircle();
 const names=circles.map(c=>c.circle_name);
 $('following-context').textContent=names.length
  ?'Reflections on this passage from '+(names.length<=2?names.join(' and '):names.slice(0,2).join(', ')+' and '+(names.length-2)+' more')
  :'';
 $('following-context').hidden=!names.length;
 // Top of the page answers "which reading is this, and with whom?"
 renderSwitcher();
 $('following-manage').hidden=!user;
 const me=root.querySelector('.following-avatar-me');if(me)paintAvatar(me,myName(),myPhoto);
 $('following-finished-actions').hidden=!primary?.finished;
 $('following-share-toggle').hidden=!user||!circles.length||!$('following-share-form').hidden;
 if(!user||!circles.length)$('following-share-form').hidden=true;
 updateShareEmphasis();
}
async function getNames(posts){
 const keys=new Map(),authorIds=[...new Set(posts.map(p=>p.author_id))];
 if(!authorIds.length)return keys;
 const ids=[...new Set(posts.map(p=>p.circle_id))];
 const [{data,error},avatars]=await Promise.all([supabase.from('follow_circle_members')
  .select('circle_id,user_id,display_name').in('circle_id',ids).in('user_id',authorIds).limit(200),loadAvatarMap(supabase,authorIds)]);
 if(error)throw error;
 for(const m of data||[])keys.set(m.circle_id+':'+m.user_id,m.display_name);
 keys.avatars=avatars;return keys;
}
const withTags=posts=>posts.flatMap(p=>[p,...(p.mentioned_user_ids||[]).map(id=>({circle_id:p.circle_id,author_id:id}))]);
const menuFor=(post,text,done,more)=>messageMenu({post,me:user.id,text,done,say:message,more});
function messageText(post,names){
 const p=element('p');
 p.append(...mentionNodes(post.body,[...(post.mentioned_user_ids||[]).map(id=>({id,name:names.get(post.circle_id+':'+id)})).filter(x=>x.name),...post.to_all_at?[EVERYONE]:[]]));
 return p;
}
function labelOf(names,post){return names.get(post.circle_id+':'+post.author_id)||'Member'}
async function loadReplies(post,container){
 container.replaceChildren(element('p','Loading replies…','following-muted following-loading'));
 const {data,error}=await supabase.from('follow_circle_posts')
  .select('id,author_id,circle_id,parent_id,body,created_at,updated_at,mentioned_user_ids')
  .eq('circle_id',post.circle_id).eq('parent_id',post.id)
  .order('created_at',{ascending:true}).limit(200);
 if(!container.isConnected)return;
 if(error){container.textContent='Could not load replies.';return}
 container.replaceChildren();
 const items=data||[],names=await getNames(withTags(items));
 if(!container.isConnected||!user)return;
 for(const reply of items){
  const item=element('div',undefined,'following-reply'),text=element('div');item.dataset.replyId=reply.id;
  const who=element('div',undefined,'following-reply-meta');
  who.append(element('strong',labelOf(names,reply)),element('span',when(reply.created_at),'following-time'),editedTag(reply));
  const words=messageText(reply,names);
  text.append(who,words,menuFor(reply,words,change=>change==='hide'?refreshPosts():loadReplies(post,container)));
  item.append(avatar(labelOf(names,reply),'following-avatar following-avatar-sm',names.avatars?.get(reply.author_id)),text);
  container.append(item);
 }
 if(items.length===200)container.append(element('p','More replies are in the Circle.','following-muted'));
 return items.length;
}
function postCard(post,names,replyCount=0,reactions={mine:false,names:[]},more){
 const card=element('article',undefined,'following-post');card.dataset.postId=post.id;
 const name=labelOf(names,post);
 const head=element('div',undefined,'following-post-meta');
 const who=element('div');
 who.append(element('strong',name));
 const sub=element('span',circleLabel(post.circle_id),'following-circle');
 const time=when(post.created_at);
 who.append(sub);if(time)who.append(element('span',time,'following-time'));
 who.append(editedTag(post));
 if(onTop(post))who.append(element('span','To everyone','following-new'));
 else if(!firstVisit&&!seen.has(post.id)&&post.author_id!==user?.id){const n=element('span','New','following-new');who.append(n)}
 head.append(avatar(name,'following-avatar',names.avatars?.get(post.author_id)),who);
 const body=element('div',undefined,'following-post-body');
 const words=messageText(post,names);body.append(words);
 const controls=element('div',undefined,'following-actions');
 const replies=element('div',undefined,'following-replies');replies.hidden=true;
 const form=element('form',undefined,'following-reply-form');form.hidden=true;
 const input=element('textarea');input.required=true;input.maxLength=3000;input.rows=1;input.placeholder='Reply to '+name+'…';
 input.setAttribute('aria-label','Reply to '+name);
 const submit=element('button',undefined,'following-send');submit.type='submit';submit.setAttribute('aria-label','Send reply');submit.append(icon('send'));
 form.append(input,submit);
 const tags=attachMentions(input,{circles:()=>[post.circle_id],me:()=>user?.id});
 input.addEventListener('input',()=>{input.style.height='auto';input.style.height=Math.min(input.scrollHeight+2,200)+'px'});
 let opened=false,count=replyCount;
 const replyLabel=()=>opened?'Hide replies':count?count+' repl'+(count===1?'y':'ies'):'Reply';
 const replyToggle=element('button',undefined,'following-act');replyToggle.type='button';
 const replyText=element('span',replyLabel());replyToggle.append(icon('reply'),replyText);
 replyToggle.setAttribute('aria-expanded','false');
 const toggleReplies=async(focus=true)=>{
  opened=!opened;replies.hidden=!opened;form.hidden=!opened;replyText.textContent=replyLabel();
  replyToggle.setAttribute('aria-expanded',String(opened));
  if(opened){if(focus)input.focus();const n=await loadReplies(post,replies);if(typeof n==='number'){count=n;replyText.textContent=replyLabel()}}
 };
 replyToggle.addEventListener('click',()=>toggleReplies());
 card.openReplies=()=>opened?undefined:toggleReplies(false);
 // Encouragement is personal, not a score: show who, never a tally to compete on.
 let mine=!!reactions.mine,busy=false;
 const others=(reactions.names||[]).filter(Boolean);
 const own=post.author_id===user?.id;
 const encourage=element('button',undefined,'following-act following-encourage');encourage.type='button';
 const encText=element('span');encourage.append(icon('heart'),encText);
 const encouraged=element('p','','following-encouraged');encouraged.setAttribute('aria-live','polite');
 const paint=(pulse=false)=>{
  encourage.setAttribute('aria-pressed',String(mine));
  encText.textContent=mine?'Encouraged':'Encourage';
  encourage.setAttribute('aria-label',mine?'Encouraged '+name+'. Select to undo':'Encourage '+name);
  const who=(mine&&!own?['you']:[]).concat(others);
  encouraged.textContent=own
   ?(others.length?names2(others)+' encouraged your reflection':'')
   :(others.length?'Encouraged by '+names2(who):'');
  encouraged.hidden=!encouraged.textContent;
  if(pulse){encourage.classList.remove('following-pulse');void encourage.offsetWidth;encourage.classList.add('following-pulse')}
 };
 paint();
 if(own)encourage.hidden=true;
 encourage.addEventListener('click',async()=>{
  if(!user||busy)return;busy=true;
  const was=mine;mine=!mine;paint(mine);
  try{
   const {error}=was
    ?await supabase.from('follow_circle_reactions').delete().eq('post_id',post.id).eq('user_id',user.id)
    :await supabase.from('follow_circle_reactions').insert({circle_id:post.circle_id,post_id:post.id,user_id:user.id});
   if(error&&error.code!=='23505')throw error;
  }catch(err){mine=was;paint();message(err.message,true)}
  finally{busy=false}
 });
 controls.append(replyToggle,encourage,menuFor(post,words,()=>refreshPosts(),more));
 const sent=element('p','','following-sent');sent.setAttribute('role','status');
 body.append(controls,encouraged,replies,form,sent);
 card.append(head,body);
 form.addEventListener('submit',async e=>{
  e.preventDefault();const text=input.value.trim();
  if(!text)return;submit.disabled=true;
  try{
   const {error}=await supabase.from('follow_circle_posts')
    .insert({circle_id:post.circle_id,author_id:user.id,parent_id:post.id,body:text,mentioned_user_ids:await tags.ids(post.circle_id)});
   if(error)throw error;
   input.value='';input.style.height='';tags.reset();
   const n=await loadReplies(post,replies);if(typeof n==='number'){count=n;replyText.textContent=replyLabel()}
   // Confirm right where the reply was written.
   const mineNow=replies.querySelectorAll('.following-reply');const last=mineNow[mineNow.length-1];
   if(last){last.classList.add('following-just-posted');setTimeout(()=>last.classList.remove('following-just-posted'),2600)}
   sent.textContent='Reply sent to '+name+' in '+circleLabel(post.circle_id)+'.';
   setTimeout(()=>{if(sent.isConnected)sent.textContent=''},6000);
  }catch(err){message(err.message,true)}finally{submit.disabled=false}
 });
 return card;
}
async function reactionsFor(posts){
 const map=new Map();
 if(!posts.length||!user)return map;
 const {data,error}=await supabase.from('follow_circle_reactions')
  .select('post_id,user_id,circle_id').in('post_id',posts.map(p=>p.id)).limit(2000);
 if(error)return map; // Encouragement is a nicety; never block reflections.
 const rows=data||[];
 let who=new Map();
 try{who=await getNames(rows.filter(r=>r.user_id!==user.id).map(r=>({circle_id:r.circle_id,author_id:r.user_id})))}catch{}
 return groupReactions(rows,who);
}
function groupReactions(rows,who){
 const map=new Map();
 for(const row of rows){
  const r=map.get(row.post_id)||{mine:false,names:[]};
  if(row.user_id===user.id)r.mine=true;
  else{const n=who.get(row.circle_id+':'+row.user_id);if(n)r.names.push(n)}
  map.set(row.post_id,r);
 }
 return map;
}
function emptyState(title,text,link){
 const box=element('div',undefined,'following-empty');
 box.append(element('p',title,'following-empty-title'));
 if(text)box.append(element('p',text,'following-muted'));
 if(link){const a=element('a',link[0],'following-link');a.href=link[1];box.append(a)}
 return box;
}
const cardFor=id=>[...root.querySelectorAll('[data-post-id]')].find(c=>c.dataset.postId===id)||null;
// A leader's "@all": above the day's messages on every reading, for 24 hours or
// until a leader takes it down. Newest first.
const ALL_FOR=24*3600000;
let forAll=[],allSerial=0;
const onTop=post=>!!post.to_all_at&&Date.now()-Date.parse(post.to_all_at)<ALL_FOR;
async function updateForAll(home){
 const serial=++allSerial,box=$('following-all');
 if(!user||!circles.length){forAll=[];shownTop='';box.replaceChildren();return}
 try{
  const {data,error}=home?{data:home.top}:await supabase.from('follow_circle_posts').select(COLUMNS+',to_all_at')
   .in('circle_id',allowedIds()).gt('to_all_at',new Date(Date.now()-ALL_FOR).toISOString())
   .order('to_all_at',{ascending:false}).limit(10);
  if(error)throw error;
  const posts=data||[],[about,...led]=await Promise.all([aboutPosts(posts,home),...posts.map(p=>home?home.members.some(m=>m.circle_id===p.circle_id&&m.user_id===user?.id&&m.role==='steward'):leads(p))]);
  if(serial!==allSerial)return;
  const top={...pack(posts,about),led},same=JSON.stringify(top);
  keepLast({top});
  const copy=shownTop;shownTop='';
  if(!copy||!busyIn(box)&&(about.names.avatars?.size||same!==copy))drawForAll(top,about);
 }catch{if(serial===allSerial){forAll=[];box.replaceChildren()}}
}
function drawForAll({posts,led},{names,replyCounts,reactions}){
  const box=$('following-all');
  forAll=posts;
  // It stays in its own day too, so it isn't shown twice there.
  for(const p of posts)$('following-posts').querySelector('[data-post-id="'+p.id+'"]')?.remove();
  box.replaceChildren(...posts.map((p,i)=>postCard(p,names,replyCounts.get(p.id)||0,reactions.get(p.id),led[i]?[['Take down from top',()=>takeDown(p)]]:[])));
  markSeen(posts.map(p=>p.id));
}
const leads=post=>circlePeople(post.circle_id).then(l=>l.some(p=>p.id===user?.id&&p.leader),()=>false);
async function takeDown(post){
 const {error}=await supabase.rpc('follow_circle_take_down',{p_post:post.id});
 if(error)return message(error.message,true);
 message('Taken down. It’s still under its reading.');await refreshPosts();
}
// After the reader did something, always draw the result.
const refreshPosts=async()=>{shownDay=shownTop='';await updateForAll();await fetchPosts(true)};
const COLUMNS='id,circle_id,author_id,body,created_at,updated_at,parent_id,reading_day,mentioned_user_ids';
// Names, reply counts and encouragement for these messages, asked for together.
async function aboutPosts(posts,home){
 if(home){
  const ids=new Set(posts.map(p=>p.id)),hearts=home.reactions.filter(r=>ids.has(r.post_id));
  const names=await homeNames(home,[...withTags(posts),...hearts.map(r=>({circle_id:r.circle_id,author_id:r.user_id}))]);
  return {names,replyCounts:new Map(home.replies.filter(([id])=>ids.has(id))),reactions:groupReactions(hearts,names)};
 }
 const replyCounts=new Map();
 const [names,replies,reactions]=await Promise.all([getNames(withTags(posts)),
  posts.length?supabase.from('follow_circle_posts').select('parent_id').in('parent_id',posts.map(p=>p.id)).limit(1000):{},
  reactionsFor(posts)]);
 if(replies.error)throw replies.error;
 for(const row of replies.data||[])replyCounts.set(row.parent_id,(replyCounts.get(row.parent_id)||0)+1);
 return {names,replyCounts,reactions};
}
// One request for the whole section (follow_circles_home). Null when the database
// doesn't have it yet; then each part asks for itself, as before.
async function askHome(){
 const {data,error}=await supabase.rpc('follow_circles_home',{p_day:day(),p_since:activitySince()});
 if(error){if(['PGRST202','42883'].includes(error.code)||/not found|does not exist/i.test(error.message||''))return null;throw error}
 return data?.members?data:null;
}
async function homeNames(home,people){
 const want=new Set(people.map(p=>p.circle_id+':'+p.author_id)),names=new Map();
 for(const m of home.members)if(want.has(m.circle_id+':'+m.user_id))names.set(m.circle_id+':'+m.user_id,m.display_name);
 names.avatars=await loadAvatarMap(supabase,people.map(p=>p.author_id));return names;
}
async function fetchPosts(reset=true,home){
 if(loading&&!reset)return;
 const requestedDay=day(),serial=++requestId;
 // The copy from last time stays up until the answer is here.
 const copy=reset&&shownDay&&feedDay===requestedDay?shownDay:'';shownDay='';
 if(reset){offset=0;if(!copy)$('following-posts').replaceChildren()}
 if(!user||!circles.length){
  $('following-posts').replaceChildren(user
   ?emptyState('Read with friends','Start a Circle and you’ll read the same passage each day and encourage one another here.',['Start a Circle','/follow-circles.html?day='+day()])
   :emptyState('Read with friends','Circles let a few friends read the same passage each day and encourage one another.',['Sign in or learn about Circles','/follow-circles.html']));
  $('following-expand').hidden=true;$('following-more').hidden=true;return;
 }
 loading=true;
 try{
  let query=supabase.from('follow_circle_posts')
   .select('id,circle_id,author_id,body,created_at,updated_at,parent_id,reading_day,mentioned_user_ids',{count:'exact'})
   .eq('reading_day',requestedDay).is('parent_id',null)
   .order('created_at',{ascending:false}).order('id',{ascending:false});
  if(filter)query=query.eq('circle_id',filter);
  else query=query.in('circle_id',allowedIds());
  const size=expanded?PAGE:3;
  const ready=reset&&!expanded&&!filter&&home?.feeds.find(f=>f.day===requestedDay);
  const {data,error,count}=ready?{data:ready.posts,count:ready.count}:await query.range(offset,offset+size-1);
  if(error)throw error;
  if(serial!==requestId||requestedDay!==day())return;
  const posts=data||[],about=await aboutPosts(posts,ready?home:null),{names,replyCounts,reactions}=about;
  if(serial!==requestId||requestedDay!==day())return;
  const packed=pack(posts,about);
  if(reset&&!expanded&&!filter)keepLast({day:requestedDay,feed:packed});
  const box=$('following-posts'),same=copy&&(busyIn(box)||!names.avatars?.size&&copy===JSON.stringify(packed)&&posts.every(p=>cardFor(p.id)));
  if(copy&&!same)box.replaceChildren();
  if(!same)for(const p of posts)if(!cardFor(p.id)&&!forAll.some(x=>x.id===p.id))$('following-posts').append(postCard(p,names,replyCounts.get(p.id)||0,reactions.get(p.id)));
  markSeen(posts.map(p=>p.id));
  feedDay=expanded||filter||offset?0:requestedDay;feedAt=Date.now();
  offset+=posts.length;
  $('following-expand').hidden=expanded||offset>=(count||0);
  $('following-more').hidden=!expanded||offset>=(count||0);
  if(reset&&!posts.length&&!same)$('following-posts').append(emptyState('No reflections on this passage yet',bridge()?.completed?.()?'You finished today. A sentence about what stood out could encourage someone.':'When someone in your Circles shares about this passage, it will appear here.'));
  await showChat(()=>serial===requestId&&requestedDay===day());
 }catch(e){
  if(serial===requestId)message('Conversations are unavailable right now. Your personal reading still works. '+e.message,true);
 }finally{loading=false}
}
// Straight away on a return visit: your Circles and this day's messages from last
// time. Everything is asked for again right after, and replaced if it changed.
function showLast(){
 const last=lastSeen();if(!last?.circles?.length||root.querySelector('[data-post-id]'))return;
 circles=last.circles;setContext();updateTargetOptions();
 if(last.top?.posts.some(onTop)){
  const keep=last.top.posts.map((p,i)=>[p,last.top.led[i]]).filter(([p])=>onTop(p));
  drawForAll({posts:keep.map(k=>k[0]),led:keep.map(k=>k[1])},unpack(last.top));shownTop=JSON.stringify(last.top);
 }
 if(last.day!==day()||!last.feed?.posts.length)return;
 const {names,replyCounts,reactions}=unpack(last.feed);
 $('following-posts').replaceChildren(...last.feed.posts.filter(p=>!forAll.some(x=>x.id===p.id)).map(p=>postCard(p,names,replyCounts.get(p.id)||0,reactions.get(p.id))));
 feedDay=last.day;shownDay=JSON.stringify(last.feed);
}
// "Friends are here": real reflections on this passage by other members of
// the reader's Circles. Membership-scoped by RLS; no presence is implied.
let friendsSerial=0;
async function updateFriends(home){
 const line=$('friends-line');if(!line)return;
 const serial=++friendsSerial,requestedDay=day();
 if(!user||!circles.length){line.hidden=true;return}
 try{
  const ready=home?.feeds.find(f=>f.day===requestedDay);
  const {data,error}=ready?{data:ready.friends}:await supabase.from('follow_circle_posts')
   .select('author_id,circle_id,created_at').eq('reading_day',requestedDay).is('parent_id',null)
   .in('circle_id',allowedIds()).neq('author_id',user.id)
   .order('created_at',{ascending:false}).limit(100);
  if(error)throw error;
  const rows=data||[],names=await(ready?homeNames(home,rows):getNames(rows));
  if(serial!==friendsSerial||requestedDay!==day())return;
  const byAuthor=new Map();
  for(const r of rows)if(!byAuthor.has(r.author_id))byAuthor.set(r.author_id,names.get(r.circle_id+':'+r.author_id)||'');
  const list=[...byAuthor.values()].filter(Boolean);
  const sentence=J()?.friendsSentence?.(list)||'';
  line.hidden=!sentence;if(!sentence)return;
  const stack=element('span',undefined,'stack');stack.setAttribute('aria-hidden','true');
  for(const [id,n] of [...byAuthor.entries()].filter(([,name])=>name).slice(0,3))stack.append(avatar(n,'',names.avatars?.get(id)));
  const chev=document.createElementNS('http://www.w3.org/2000/svg','svg');chev.setAttribute('viewBox','0 0 24 24');chev.setAttribute('class','ui-icon');chev.setAttribute('aria-hidden','true');chev.setAttribute('fill','none');chev.setAttribute('stroke','currentColor');chev.setAttribute('stroke-width','2');chev.innerHTML='<path d="m6 9 6 6 6-6"/>';
  line.replaceChildren(stack,element('span',sentence),chev);
 }catch{if(serial===friendsSerial)line.hidden=true}
}
// "Maya replied to you": what friends did with your reflections since you last
// looked. It stays above today's reading until it's opened or dismissed, and
// costs no email. The last-seen time is kept on this device, per account.
const ACTIVITY_KEY='obeytools:following:activity-seen:v1',ACTIVITY_DAYS=14;
let activitySerial=0,activityAt=0;
function activitySeen(){try{const v=JSON.parse(localStorage.getItem(ACTIVITY_KEY));return v&&v.user===user?.id?v.at:null}catch{return null}}
function hideActivity(at){
 activitySerial++;$('activity-line').hidden=true;
 try{localStorage.setItem(ACTIVITY_KEY,JSON.stringify({user:user.id,at}))}catch{}
}
const activitySince=()=>activitySeen()||new Date(Date.now()-ACTIVITY_DAYS*864e5).toISOString();
async function updateActivity(home){
 const box=$('activity-line');if(!box)return;
 const serial=++activitySerial;activityAt=Date.now();
 if(!user){box.hidden=true;return}
 const me=user.id,fresh=()=>serial===activitySerial&&user?.id===me;
 try{
  const since=activitySince();
  const {data:mine,error}=home?{data:home.activity.mine}:await supabase.from('follow_circle_posts').select('id,circle_id,author_id,body,created_at,reading_day')
   .eq('author_id',me).is('parent_id',null).order('created_at',{ascending:false}).limit(60);
  if(error)throw error;
  if(!mine?.length){if(fresh())box.hidden=true;return}
  const ids=mine.map(p=>p.id);
  const [r,h,b]=home?[{data:home.activity.replies},{data:home.activity.hearts},{data:[]}]:await Promise.all([
   supabase.from('follow_circle_posts').select('parent_id,circle_id,author_id,body,created_at').in('parent_id',ids).neq('author_id',me).gt('created_at',since).order('created_at',{ascending:false}).limit(50),
   supabase.from('follow_circle_reactions').select('post_id,circle_id,user_id,created_at').in('post_id',ids).neq('user_id',me).gt('created_at',since).order('created_at',{ascending:false}).limit(50),
   supabase.from('follow_circle_blocks').select('blocked_user_id').eq('user_id',me)]);
  if(r.error||h.error||b.error)throw r.error||h.error||b.error;
  const blocked=new Set((b.data||[]).map(x=>x.blocked_user_id));
  const replies=(r.data||[]).filter(x=>!blocked.has(x.author_id));
  const hearts=(h.data||[]).map(x=>({...x,author_id:x.user_id})).filter(x=>!blocked.has(x.author_id));
  const names=await(home?homeNames(home,[...replies,...hearts]):getNames([...replies,...hearts]));
  if(!fresh())return;
  const who=list=>list.map(x=>names.get(x.circle_id+':'+x.author_id)||'A friend');
  const text=J()?.activitySentence?.({replied:who(replies),encouraged:who(hearts)})||'';
  box.hidden=!text;if(!text)return;
  const latest=replies[0]||hearts[0],post=mine.find(p=>p.id===(latest.parent_id||latest.post_id));
  const at=[...replies,...hearts].map(x=>x.created_at).sort((a,c)=>new Date(c)-new Date(a))[0];
  const open=button('',()=>{hideActivity(at);openActivity(post)},'activity-open');
  const words=element('span',undefined,'activity-text');words.append(element('strong',text));
  if(replies[0])words.append(element('small',replies[0].body));
  open.append(avatar(who([latest])[0],'following-avatar following-avatar-sm',names.avatars?.get(latest.author_id)),words);
  const close=button('×',()=>hideActivity(at),'activity-close');close.setAttribute('aria-label','Dismiss');
  box.replaceChildren(open,close);
 }catch{if(serial===activitySerial)box.hidden=true}
}
// Open one conversation here: from "Maya replied to you", or from a notification
// (?chat=, with ?at= for the exact reply). It goes to that reading's day.
// Conversations started on the Circles page have no day and open on this one.
const uuid=v=>/^[0-9a-f-]{36}$/i.test(v||'')?v:null;
let linkedChat=uuid(startParams.get('chat')),linkedReply=uuid(startParams.get('at')),chat=null,chatMoved=false;
for(const e of ['wheel','touchmove','keydown','pointerdown'])addEventListener(e,()=>{chatMoved=true},{passive:true});
async function openActivity(post,reply=null){
 if(!post)return;
 // A message to everyone is on every day: open it on this one.
 if(forAll.some(p=>p.id===post.id))post={...post,reading_day:null};
 chat={...post,reply};chatMoved=false;
 if(Number.isInteger(post.reading_day)){
  // In the address too, so account sync doesn't move the page to another day.
  const url=new URL(location.href);url.searchParams.set('day',post.reading_day);history.replaceState(null,'',url);
  bridge()?.holdDay?.(post.reading_day);
  if(day()!==post.reading_day)bridge()?.goToDay?.(post.reading_day);
 }
 await fetchPosts(true);
}
async function openLinkedChat(){
 if(!linkedChat||!user)return false;
 const id=linkedChat,reply=linkedReply;linkedChat=linkedReply=null;
 const {data,error}=await supabase.from('follow_circle_posts')
  .select('id,circle_id,author_id,body,created_at,updated_at,parent_id,reading_day,mentioned_user_ids').eq('id',id).limit(1);
 if(error){linkedChat=id;linkedReply=reply;throw error}
 const url=new URL(location.href);url.searchParams.delete('chat');url.searchParams.delete('at');history.replaceState(null,'',url);
 if(!data?.length){message('That message is no longer available.');return false}
 await openActivity(data[0],reply);return true;
}
// Keeps that conversation open when the list is drawn again, and brings it into
// view until the reader starts moving around on their own.
async function showChat(current){
 const post=chat;
 if(!post)return;
 if(!Number.isInteger(post.reading_day)&&!chatMoved)post.day=day();
 if((post.reading_day??post.day)!==day())return;
 let card=cardFor(post.id);
 if(!card){
  const [names,reactions]=await Promise.all([getNames(withTags([post])),reactionsFor([post])]);
  if(!current())return;
  $('following-posts').querySelector('.following-empty')?.remove();
  card=postCard(post,names,0,reactions.get(post.id));$('following-posts').prepend(card);
 }
 await card.openReplies();
 if(!current()||chatMoved)return;
 const spot=(post.reply&&card.querySelector('[data-reply-id="'+post.reply+'"]'))||card;
 spot.classList.add('is-focus');
 spot.scrollIntoView({behavior:'auto',block:'center'});
}
function updateTargetOptions(){
 const root=$('following-targets');root.replaceChildren();
 for(const c of circles){
  const label=element('label',undefined,'following-target');
  const checkbox=element('input');checkbox.type='checkbox';checkbox.value=c.circle_id;
  checkbox.addEventListener('change',updateSubmitLabel);
  label.append(checkbox,element('span',c.circle_name));
  root.append(label);
 }
 selectDefaultTarget();
 const select=$('following-filter');select.replaceChildren();
 const all=element('option','All my Circles');all.value='';select.append(all);
 for(const c of circles){const opt=element('option',c.circle_name);opt.value=c.circle_id;select.append(opt)}
 filter='';select.value='';
}
// Sharing starts with the Circle you're reading with (or your daily Circle,
// or your only Circle), so one tap on Share is enough.
function defaultTarget(){
 return viewedCircle()?.circle_id||primaryCircle()?.circle_id||(circles.length===1?circles[0].circle_id:null);
}
function selectDefaultTarget(){
 const id=defaultTarget();
 $('following-targets').querySelectorAll('input').forEach(cb=>cb.checked=cb.value===id);
 updateSubmitLabel();
}
function updateSubmitLabel(){
 const picked=[...$('following-targets').querySelectorAll('input:checked')].map(x=>x.value);
 const verb=prefilled?'Share this':'Share';
 $('following-submit').textContent=picked.length===1?verb+' with '+circleLabel(picked[0]):verb;
}
// Offer today's Obey (or Say) as a ready-to-send reflection. Fills the box
// only when it is empty, so a reflection someone is writing is never lost.
const PRIVATE_NOTE='Only what you write here is shared. Your SOS answers stay private.';
let prefilled=false;
function setPrefilled(on){
 prefilled=on;$('following-else').hidden=!on;
 $('following-privacy').textContent=on?'This is your Obey from today. Edit it if you like. Nothing is shared until you tap Share.':PRIVATE_NOTE;
 updateSubmitLabel();
}
function prefillFromSos(){
 const a=bridge()?.answers?.()||{},text=a.obey||a.say,body=$('following-body');
 if(!text||body.value.trim())return;
 body.value=text;setPrefilled(true);
 if(!a.obey)$('following-privacy').textContent='This is your Say from today. Edit it if you like. Nothing is shared until you tap Share.';
}
function openShareForm(){
 $('following-share-form').hidden=false;$('following-share-toggle').hidden=true;
 if(bridge()?.completed?.())prefillFromSos();
 updateSubmitLabel();
}
function resetShareForm(){
 $('following-body').value='';setPrefilled(false);selectDefaultTarget();shareTags?.reset();
}
let shareTags=null;
// The day's Share step (daily-sos-flow.js). It offers your Circle first and
// shows the exact note; only that note is ever posted.
window.sosCircleShare={
 list:()=>user?circles.map(c=>({id:c.circle_id,name:c.circle_name})):[],
 defaultId:()=>user&&circles.length?(defaultTarget()||circles[0].circle_id):null,
 async hasShared(circleId,readingDay){
  const {data,error}=await supabase.from('follow_circle_posts').select('id')
   .eq('circle_id',circleId).eq('author_id',user.id).eq('reading_day',readingDay).is('parent_id',null).limit(1);
  if(error)throw error;
  return !!data?.length;
 },
 async post(circleId,readingDay,body){
  const {error}=await supabase.from('follow_circle_posts').insert([{circle_id:circleId,author_id:user.id,body,reading_day:readingDay}]);
  if(error)throw error;
  fetchPosts(true);
 }
};
let circlesLoaded=false,profileLink=null;
function applyPrimarySchedule(){
 // Sync can finish before your Circles load; wait for them so the jump isn't lost.
 if(!circlesLoaded)return;
 if(!viewing&&!primaryCircle()){bridge()?.setSchedule?.(null);return}
 applyView(true);
 initialScheduleApplied=true;
}
// The session on this device says who this is without waiting on the server; every
// read below is still checked by the database. Auth events repeat for the same
// person (on load, on coming back to the tab), so those don't load it all again.
const AGAIN=5*60000;
let accountId,accountAt=0,accountLoading=0,feedDay=0,feedAt=0;
function accountChanged(next){
 const id=next?.id||null;
 if(id===accountId&&Date.now()-accountAt<AGAIN)return;
 accountId=id;accountAt=Date.now();
 reloadAccount();
}
async function reloadAccount(){
 accountLoading++;let waiting=true,home=null;
 const ready=()=>{if(waiting){waiting=false;accountLoading--}};
 try{
  accountAt=Date.now();
  const {data:{session},error:authError}=await supabase.auth.getSession();
  if(authError&&authError.name!=='AuthSessionMissingError')throw authError;
  const next=session?.user;accountId=next?.id||null;
  user=next||null;circles=[];myPhoto=null;
  window.sosAccountEmail=user?.email||''; // prefills the daily-email prompt
  if(!user){bridge()?.setSchedule?.(null);forgetLast();shownDay=shownTop=''}
  else if(!linkedChat)showLast();
  if(user){
   communityProfilesReady(supabase).then(ok=>{if(profileLink){profileLink.hidden=!ok;profileLink.style.display=ok?'':'none'}});
   const id=user.id;loadAvatarMap(supabase,[id]).then(photos=>{
    if(user?.id===id){myPhoto=photos.get(id)||null;const me=root.querySelector('.following-avatar-me');if(me)paintAvatar(me,myName(),myPhoto)}
   });
   home=await askHome();giveNotifications(home?.notifications);
   const {data,error}=home?{data:home.circles}:await supabase.rpc('follow_circle_schedule');
   if(error)throw error;
   circles=data||[];circlesLoaded=true;keepLast({circles});
   if(viewing&&viewing!=='own'&&!circles.some(c=>c.circle_id===viewing))viewing=null; // not one of your reading Circles
   if(isDailyView())viewing=null;
   if(!initialScheduleApplied)applyPrimarySchedule();else applyView(false);
  }
  ready();setContext();updateTargetOptions();window.dispatchEvent(new Event('sos:circles-ready'));updateFriends(home);updateActivity(home);const top=updateForAll(home);if(linkedChat)await top;if(!await openLinkedChat())await fetchPosts(true,home);
 }catch(e){
  accountAt=0; // the next event tries again
  message('Circle activity could not load. Daily SOS is still available. '+e.message,true);
 }finally{ready();giveNotifications(null)}
}
if(root){
 shareTags=attachMentions($('following-body'),{everyone:true,me:()=>user?.id,circles:()=>[...$('following-targets').querySelectorAll('input:checked')].map(x=>x.value)});
 const login=$('sos-sync-login'),loggedIn=$('sos-sync-logged-in');
 if(login){const note=element('p','','following-muted');note.setAttribute('role','status');login.append(note);mountGoogleSignIn(login,error=>{note.textContent=error})}
 if(loggedIn){const profile=element('a','My profile','secondary');profile.href='/my-profile.html';profile.hidden=true;profile.style.display='none';loggedIn.append(profile);profileLink=profile}
 $('following-independent').addEventListener('click',async()=>{
  if(!user)return;
  const b=$('following-independent');b.disabled=true;
  try{
   const {error}=await supabase.rpc('follow_circle_set_independent');
   if(error)throw error;
   initialScheduleApplied=true;viewing=null;
   await reloadAccount();
   const target=bridge()?.soloDay?.();
   if(target)bridge()?.goToDay?.(target);
   message('Your daily reading now follows your own progress. You still belong to your Circles.');
  }catch(e){message(e.message,true)}finally{b.disabled=false}
 });
 $('following-expand').addEventListener('click',()=>{expanded=true;$('following-expanded-controls').hidden=false;fetchPosts(true)});
 $('following-collapse').addEventListener('click',()=>{expanded=false;$('following-expanded-controls').hidden=true;filter='';$('following-filter').value='';fetchPosts(true)});
 $('following-filter').addEventListener('change',()=>{filter=$('following-filter').value;fetchPosts(true)});
 $('following-more').addEventListener('click',()=>fetchPosts(false));
 $('following-share-toggle').addEventListener('click',()=>{
  openShareForm();$('following-body').focus();
 });
 $('following-else').addEventListener('click',()=>{$('following-body').value='';setPrefilled(false);$('following-body').focus()});
 $('following-cancel').addEventListener('click',()=>{
  $('following-share-form').hidden=true;$('following-share-toggle').hidden=!user||!circles.length;
  resetShareForm();$('following-share-toggle').focus();
 });
 $('following-share-form').addEventListener('submit',async e=>{
  e.preventDefault();if(!user)return;
  const targets=[...$('following-targets').querySelectorAll('input:checked')].map(x=>x.value);
  if(!targets.length)return message('Choose at least one Circle.',true);
  const body=$('following-body').value.trim();
  if(!body)return;
  const submit=$('following-submit');submit.disabled=true;
  try{
   const rows=await Promise.all(targets.map(async circle_id=>({circle_id,author_id:user.id,body,reading_day:day(),mentioned_user_ids:await shareTags.ids(circle_id)})));
   const {error}=await supabase.from('follow_circle_posts').insert(rows);
   if(error)throw error;
   resetShareForm();
   $('following-share-form').hidden=true;$('following-share-toggle').hidden=false;
   await refreshPosts();
   message('Shared with '+targets.map(circleLabel).join(', ')+(forAll.some(p=>p.author_id===user.id&&p.body===body)?'. Everyone will see it at the top of the chat for 24 hours.':'. Your friends will see it under this passage.'));
  }catch(err){message(err.message,true)}finally{submit.disabled=false}
 });
 window.addEventListener('sos:day-rendered',()=>{
  // The same day drawn again (sync does this) keeps what is already on screen, and
  // while the account loads, that load brings this day's messages itself.
  const same=!expanded&&!filter&&feedDay===day()&&Date.now()-feedAt<15000;
  expanded=false;filter='';message('');$('following-expanded-controls').hidden=true;
  $('following-filter').value='';updateShareEmphasis();
  if(same||accountLoading)return;
  fetchPosts(true);updateFriends();
 });
 window.addEventListener('sos:progress-saved',updateShareEmphasis);
 window.addEventListener('sos:day-completed',updateShareEmphasis);
 // During Rise & Shine, the finish screen shows who we're reading with: one
 // light per ZIP region a signup shared, never anyone's name or address. Only
 // real lights, and only once they have loaded. It says who joined, not who
 // read today.
 let mapScript=null;
 const loadMap=()=>mapScript||=new Promise((ok,no)=>{const s=document.createElement('script');s.src='/rise-map.js?v=20261231-finish';s.onload=ok;s.onerror=()=>{mapScript=null;no()};document.head.append(s)});
 // From the first day of the fast on, all year: next to everyone's lights.
 const LIGHTS='https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/follow-circle-announcements/lights?campaign=fast21';
 const lights=async fresh=>{const r=await fetch(LIGHTS,fresh?{cache:'reload'}:undefined);return r.ok?r.json():null};
 // That year's lights are saved as the fast ends, so new ones join next time.
 const fasting=()=>new Date()<new Date(2027,0,22);
 function drawLights(wrap,j){
  const canvas=element('canvas');canvas.setAttribute('aria-hidden','true');
  const during=fasting(),old=wrap.querySelector('canvas');
  if(old)old.replaceWith(canvas);else wrap.prepend(canvas,element('figcaption'));
  wrap.querySelector('figcaption').textContent=during?j.count+' of us, with lights on in '+j.lights.length+' places':j.count+' of us fasted together, from '+j.lights.length+' places';
  window.RiseMap(canvas,{actualOnly:true,spread:false,sky:false,loadLights:()=>Promise.resolve(j)});
 }
 // One question, only for people in the fast whose light isn't on this map yet.
 const LATER='obey.sos.map-light.no';
 async function askForLight(wrap){
  try{if(localStorage.getItem(LATER))return}catch{}
  const owner=user?.id,{data:ask,error}=await supabase.rpc('my_map_light');
  if(error||!ask||!wrap.isConnected||user?.id!==owner||wrap.querySelector('.add-light'))return;
  const form=element('form',undefined,'add-light'),known=ask==='known',msg=element('p');msg.setAttribute('role','status');
  const label=element('label',known?'Your light is on. Count you with the people reading in your region?':fasting()?'Add your light. What’s your ZIP code?':'Show your region on the progress map. What’s your ZIP code?');
  const row=element('div',undefined,'add-light-row'),input=element('input'),go=element('button',known?'Count me in':'Add'),no=element('button','No thanks','add-light-no');
  input.id='add-light-zip';input.inputMode='numeric';input.autocomplete='postal-code';input.maxLength=10;input.placeholder='ZIP code';
  if(!known)label.htmlFor=input.id;
  go.type='submit';no.type='button';
  row.append(...(known?[go]:[input,go]));
  form.noValidate=true;form.append(label,row,element('small','We keep only the first 3 digits. The map shows your region and that people there are reading, never your name.'),no,msg);
  no.onclick=()=>{try{localStorage.setItem(LATER,'1')}catch{}form.remove()};
  form.onsubmit=async e=>{
   e.preventDefault();const zip=input.value.trim();
   if(!known&&!/^[0-9]{5}(-?[0-9]{4})?$/.test(zip)){msg.textContent='Please enter a 5-digit ZIP code.';input.focus();return}
   go.disabled=true;msg.textContent='';
   const r=await supabase.rpc('add_map_light',{p_zip:known?null:zip});
   if(r.error||!r.data){go.disabled=false;msg.textContent='That didn’t save. Please try again.';return}
   const undo=element('button','Undo','add-light-no');undo.type='button';
   undo.onclick=async()=>{undo.disabled=true;const u=await supabase.rpc('remove_map_light');if(u.error){undo.disabled=false;return}form.remove();lights(true).then(j=>j&&wrap.isConnected&&drawLights(wrap,j)).catch(()=>{})};
   msg.textContent=known||!fasting()?'You’re counted. Thank you.':'Your light is on.';
   form.replaceChildren(msg,undo);
   if(!known)lights(true).then(j=>j&&wrap.isConnected&&drawLights(wrap,j)).catch(()=>{});
  };
  wrap.append(form);
 }
 window.addEventListener('sos:day-completed',async e=>{
  if(!e.detail?.fresh||new Date()<new Date(2027,0,1))return;
  const box=document.querySelector('#status .celebrate > div');
  if(!box)return;
  try{
   const [j]=await Promise.all([lights(),loadMap()]);
   if(!(j?.count>=5)||!j.lights?.length||!box.isConnected||box.querySelector('.finish-map'))return;
   const wrap=element('figure',undefined,'finish-map');
   box.querySelector('.celebrate-links').before(wrap);
   drawLights(wrap,j);
   if(user)await askForLight(wrap);
  }catch{}
 });
 // Just finished: who else read this passage today. Everyone sees a count,
 // once enough people have read. Members also see the faces of people in their
 // own Circles, so one friend is enough to feel it.
 window.addEventListener('sos:day-completed',async e=>{
  if(!e.detail?.fresh)return;
  const box=document.querySelector('#status .celebrate > div'),n=day();
  if(!box)return;
  try{
   const [total,friends]=await Promise.all([supabase.rpc('sos_together_today',{p_day:n}),
    user?supabase.rpc('sos_together_faces',{p_day:n}):{data:[]}]);
   const count=!total.error&&total.data>=4?total.data:0,faces=friends.error?[]:friends.data||[];
   if(!count&&!faces.length)return;
   const photos=faces.length?await loadAvatarMap(supabase,faces.map(f=>f.user_id)):new Map();
   if(!box.isConnected||box.querySelector('.together'))return;
   const wrap=element('div',undefined,'together');
   if(faces.length){
    const row=element('div',undefined,'together-faces');
    row.append(avatar(myName(),'following-avatar',myPhoto),...faces.map(f=>avatar(f.display_name,'following-avatar',photos.get(f.user_id))));
    const more=count-faces.length;
    if(more>0){const m=element('span','+'+more,'following-avatar together-more');m.setAttribute('aria-hidden','true');row.append(m)}
    wrap.append(row);
   }
   const first=f=>String(f.display_name||'').trim().split(/\s+/)[0]||'a friend';
   wrap.append(element('p',(count?'You and '+count+' others':J().listNames(['You',...faces.map(first)],3))+' read Day '+n+' today.'));
   box.querySelector('p').after(wrap);
  }catch{}
 });
 window.addEventListener('sos:sync-applied',()=>{
  // Sync may restore a personal cursor; the shared primary schedule wins only
  // when loading the daily view, never when someone manually explores history.
  if(!hasDayParam())applyPrimarySchedule();
  updateShareEmphasis();
 });
 $('reading-switch-btn').addEventListener('click',()=>{
  const menu=$('reading-switch-menu'),open=menu.hidden;
  if(!open)return closeSwitcher(false);
  renderSwitcher();menu.hidden=false;$('reading-switch-btn').setAttribute('aria-expanded','true');
  (menu.querySelector('[aria-checked=true]')||menu.querySelector('.rs-item'))?.focus();
 });
 $('reading-switch-menu').addEventListener('keydown',e=>{
  const items=[...$('reading-switch-menu').querySelectorAll('.rs-item')],i=items.indexOf(document.activeElement);
  if(e.key==='Escape'){e.preventDefault();closeSwitcher(true)}
  else if(e.key==='ArrowDown'){e.preventDefault();items[(i+1)%items.length]?.focus()}
  else if(e.key==='ArrowUp'){e.preventDefault();items[(i-1+items.length)%items.length]?.focus()}
 });
 document.addEventListener('click',e=>{if(!$('reading-switch').contains(e.target))closeSwitcher(false)});
 $('reading-back').addEventListener('click',()=>{setView(null);$('reading-switch-btn').focus()});
 $('reading-make-primary').addEventListener('click',async()=>{
  const b=$('reading-make-primary'),c=viewedCircle();b.disabled=true;
  try{
   const {error}=c?await supabase.rpc('follow_circle_set_primary',{p_circle:c.circle_id}):await supabase.rpc('follow_circle_set_independent');
   if(error)throw error;
   viewing=null;await reloadAccount();setView(null,{jump:false});
   message(c?c.circle_name+' is now your daily reading. Follow Daily opens on its day.':'Your daily reading now follows your own pace. You’re still in your Circles.');
  }catch(err){message(err.message,true)}finally{b.disabled=false}
 });
 // Coming back to the tab is when a new reply matters; at most once a minute.
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&user&&Date.now()-activityAt>60000)updateActivity()});
 supabase.auth.onAuthStateChange((_e,s)=>queueMicrotask(()=>accountChanged(s?.user)));
 supabase.auth.getSession().then(r=>accountChanged(r.data?.session?.user)).catch(()=>{});
}
