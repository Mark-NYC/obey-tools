// @mentions for any Circle message box: suggestions while typing, the ids to
// save with the message, and highlighted names when a message is shown.
import {supabase} from './supabase.js';
import {communityAvatar,loadAvatarMap} from './community-avatars.js';
export const MAX_MENTIONS=10;

// Same-length, case-insensitive comparison so positions in the text stay true.
const same=(a,b)=>a.localeCompare(b,undefined,{sensitivity:'accent'})===0;
const wordChar=c=>!!c&&/[\p{L}\p{N}_]/u.test(c);
// Every "@Name" in the text that matches one of these people. Longest name first,
// so "@Sarah Jane" is never read as "@Sarah".
export function findMentions(text,people){
 const list=[...people].filter(p=>p.name).sort((a,b)=>b.name.length-a.name.length),out=[];
 for(let i=text.indexOf('@');i>=0;i=text.indexOf('@',i+1)){
  if(wordChar(text[i-1]))continue; // an email address, not a mention
  const hit=list.find(p=>same(text.slice(i+1,i+1+p.name.length),p.name)&&!wordChar(text[i+1+p.name.length]));
  if(!hit)continue;
  out.push({start:i,end:i+1+hit.name.length,people:list.filter(p=>same(p.name,hit.name))});
 }
 return out;
}
// Two people can share a name: use the one picked from the list. If neither was
// picked, tag nobody rather than the wrong person.
export function mentionIds(text,people,picked=new Set()){
 const ids=new Set();
 for(const m of findMentions(text,people)){
  const chosen=m.people.filter(p=>picked.has(p.id));
  for(const p of chosen.length?chosen:m.people.length===1?m.people:[])ids.add(p.id);
 }
 return [...ids];
}
// The word being typed after "@", or null when the cursor isn't in one.
export function activeQuery(text,caret){
 const before=text.slice(0,caret),at=before.lastIndexOf('@');
 if(at<0||wordChar(before[at-1]))return null;
 const term=before.slice(at+1);
 return /\n|^\s|\s\s/.test(term)||term.length>40?null:{at,term};
}
export function suggest(people,term,limit=6){
 const q=term.trim().toLocaleLowerCase();
 const rank=p=>{const n=p.name.toLocaleLowerCase();return !q||n.startsWith(q)?0:n.split(/\s+/).some(w=>w.startsWith(q))?1:-1};
 return people.map(p=>[rank(p),p]).filter(([r])=>r>=0).sort((a,b)=>a[0]-b[0]||a[1].name.localeCompare(b[1].name)).slice(0,limit).map(([,p])=>p);
}
// Message text with tagged names highlighted. Text nodes only: never HTML.
export function mentionNodes(text,people){
 const out=[];let at=0;
 for(const m of findMentions(text,people)){
  out.push(document.createTextNode(text.slice(at,m.start)));
  const s=document.createElement('span');s.className='circle-mention';s.textContent=text.slice(m.start,m.end);out.push(s);at=m.end;
 }
 out.push(document.createTextNode(text.slice(at)));return out;
}

// "@all" writes to the whole Circle. Only leaders can: the database decides, this
// is just the suggestion and the highlight.
export const EVERYONE={id:'all',name:'all',everyone:true};

const cache=new Map();
export async function circlePeople(circleId){
 const hit=cache.get(circleId);if(hit&&Date.now()-hit.at<120000)return hit.people;
 const {data,error}=await supabase.from('follow_circle_members').select('user_id,display_name,role').eq('circle_id',circleId).order('display_name').limit(1000);
 if(error)throw error;
 const people=(data||[]).map(m=>({id:m.user_id,name:m.display_name.trim(),leader:m.role==='steward'}));
 cache.set(circleId,{at:Date.now(),people});return people;
}

const CSS=`.circle-mention{font-weight:700;color:var(--green-ink,#0a7f55)}
html[data-theme]:not([data-theme=light]) .circle-mention{color:#5fd3a2}
.mention-list{position:absolute;z-index:3000;margin:0;padding:6px;list-style:none;background:#fff;color:#1c1c1e;border:1px solid #d9d9de;border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.2);max-height:264px;overflow-y:auto;font:15px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-align:start}
.mention-list li{display:flex;align-items:center;gap:10px;min-height:44px;padding:4px 10px;border-radius:10px;cursor:pointer;font-weight:600}
.mention-list li[aria-selected=true]{background:#ececef}
.mention-list .mention-avatar{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;flex:none;background:#ececef}
.mention-live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}`;
let serial=0;
function styles(){if(document.getElementById('mention-css'))return;const s=document.createElement('style');s.id='mention-css';s.textContent=CSS;document.head.append(s)}
if(typeof document!=='undefined')styles();

// box: the textarea. circles(): the Circle ids this message is going to.
// everyone: offer "@all" to a Circle's leader (new messages, not replies).
// me(): the writer's id. onPick(circleId): someone from that Circle was chosen.
export function attachMentions(box,{circles,me,onPick,everyone=false}){
 const picked=new Set(),id='mention-list-'+(++serial);
 let list=null,options=[],index=0,query=null,run=0;
 const live=document.createElement('span');live.className='mention-live';live.setAttribute('role','status');box.after(live);
 box.setAttribute('aria-autocomplete','list');
 const people=async()=>{
  const seen=new Map();
  for(const c of circles())for(const p of await circlePeople(c)){
   if(p.id!==me()){if(!seen.has(p.id))seen.set(p.id,{...p,circle:c})}
   else if(everyone&&p.leader&&!seen.has('all'))seen.set('all',{...EVERYONE,circle:c});
  }
  return [...seen.values()];
 };
 function close(){run++;list?.remove();list=null;query=null;live.textContent='';box.removeAttribute('aria-activedescendant');box.removeAttribute('aria-controls')}
 function place(){
  const r=box.getBoundingClientRect(),view=window.visualViewport,bottom=view?view.height+view.offsetTop:innerHeight,h=list.offsetHeight;
  const width=Math.min(320,Math.max(220,r.width)),left=Math.max(8,Math.min(r.left,document.documentElement.clientWidth-width-8));
  const top=r.bottom+h+8>bottom&&r.top-h-6>0?r.top-h-6:r.bottom+6;
  list.style.width=width+'px';list.style.left=left+scrollX+'px';list.style.top=top+scrollY+'px';
 }
 function mark(){[...list.children].forEach((li,i)=>{li.setAttribute('aria-selected',String(i===index));if(i===index){box.setAttribute('aria-activedescendant',li.id);li.scrollIntoView({block:'nearest'})}})}
 function pick(p){
  const {at}=query,rest=box.value.slice(box.selectionStart),insert='@'+p.name+(/^\s/.test(rest)?'':' ');
  const next=box.value.slice(0,at)+insert+rest;
  if(box.maxLength>0&&next.length>box.maxLength)return close();
  box.value=next;const caret=at+insert.length+(/^\s/.test(rest)?1:0);
  picked.add(p.id);close();box.focus();box.setSelectionRange(caret,caret);onPick?.(p.circle);
  box.dispatchEvent(new Event('input',{bubbles:true}));
 }
 async function update(){
  const q=activeQuery(box.value,box.selectionStart);if(!q||box.selectionStart!==box.selectionEnd)return close();
  const mine=++run;let found=[];try{found=suggest(await people(),q.term)}catch{return close()}
  if(mine!==run)return;
  // Nothing left to choose: the name is already complete.
  if(!found.length||(found.length===1&&same(found[0].name,q.term.trim())&&/\s$/.test(q.term)))return close();
  query=q;options=found;index=0;
  if(!list){list=document.createElement('ul');list.className='mention-list';list.id=id;list.setAttribute('role','listbox');list.setAttribute('aria-label','People you can mention');
   list.addEventListener('pointerdown',e=>e.preventDefault()); // keep the keyboard up
   document.body.append(list)}
  const faces=new Map();
  list.replaceChildren(...options.map((p,i)=>{const li=document.createElement('li');li.id=id+'-'+i;li.setAttribute('role','option');
   const face=communityAvatar(p.name,'mention-avatar');if(!p.everyone)faces.set(p.id,face);li.append(face,document.createTextNode(p.everyone?'all · everyone in this Circle':p.name));li.addEventListener('click',()=>pick(p));return li}));
  box.setAttribute('aria-controls',id);live.textContent=options.length+(options.length===1?' suggestion':' suggestions');place();mark();
  const shown=run;loadAvatarMap(supabase,[...faces.keys()]).then(m=>{if(shown===run)for(const [pid,photo] of m){const f=faces.get(pid);f?.replaceWith(communityAvatar(options.find(o=>o.id===pid)?.name,'mention-avatar',photo))}}).catch(()=>{});
 }
 box.addEventListener('input',update);
 box.addEventListener('click',update);
 box.addEventListener('blur',()=>setTimeout(()=>{if(document.activeElement!==box)close()},150));
 box.addEventListener('keydown',e=>{
  if(!list||e.isComposing)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();index=(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length;mark()}
  else if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();pick(options[index])}
  else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}
 });
 return {
  // Ids to save with the message in one Circle. A failed lookup never blocks posting.
  // strict: null when the lookup failed, so an edit never drops tags by accident.
  async ids(circle,strict=false){
   if(!box.value.includes('@'))return [];
   try{return mentionIds(box.value,(await circlePeople(circle)).filter(p=>p.id!==me()),picked).slice(0,MAX_MENTIONS)}catch{return strict?null:[]}
  },
  keep(id){picked.add(id)},
  reset(){picked.clear();close()}
 };
}
