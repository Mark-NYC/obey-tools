// The ••• menu on every Circle message and reply: edit and delete your own,
// report or hide someone else's. Stewards can delete anything in their Circle.
import {supabase} from './supabase.js';
import {attachMentions} from './circle-mentions.js';
const el=(t,x,c)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;if(c)e.className=c;return e};
const CSS=`.cm-more{position:relative;display:inline-block;font-size:14px}
.cm-more>summary{list-style:none;cursor:pointer;min-width:44px;min-height:40px;display:grid;place-items:center;border-radius:999px;color:var(--muted,#6b6b72);font-size:12px;letter-spacing:.1em}
.cm-more>summary::-webkit-details-marker{display:none}
.cm-menu{position:absolute;z-index:20;left:0;top:42px;min-width:180px;padding:6px;background:var(--card,#fff);color:var(--ink,#1c1c1e);border:1px solid var(--line,#e7e7ea);border-radius:14px;box-shadow:0 12px 32px rgba(0,0,0,.18)}
.cm-more.cm-end .cm-menu{left:auto;right:0}
.cm-menu button{display:block;width:100%;min-height:44px;padding:10px 12px;border:0;border-radius:10px;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}
.cm-menu button:hover,.cm-menu button:focus-visible{background:var(--soft,#f4f4f5)}
.cm-menu .cm-danger{color:#c0392b}html[data-theme]:not([data-theme=light]) .cm-menu .cm-danger{color:#ff9b8f}
.cm-edit{display:block;margin:6px 0}
.cm-edit textarea{display:block;width:100%;box-sizing:border-box;min-height:88px;padding:12px;border:1px solid var(--line,#d1d1d6);border-radius:12px;background:var(--card,#fff);color:var(--ink,#1c1c1e);font:inherit;font-size:16px}
.cm-edit button{min-height:44px;margin:8px 8px 0 0;padding:8px 16px;border:1px solid var(--line,#d1d1d6);border-radius:999px;background:none;color:inherit;font:inherit;font-weight:700;cursor:pointer}
.cm-edit button[type=submit]{background:var(--ink,#1c1c1e);color:var(--on-ink,#fff);border-color:transparent}
.cm-edited{color:var(--muted,#6b6b72);font-size:12px;margin-inline-start:6px}`;
document.head.append(el('style',CSS));
document.addEventListener('click',e=>document.querySelectorAll('.cm-more[open]').forEach(d=>{if(!d.contains(e.target))d.open=false}));
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelectorAll('.cm-more[open]').forEach(d=>{d.open=false;d.querySelector('summary').focus()})});

export const editedTag=post=>post.updated_at&&Date.parse(post.updated_at)-Date.parse(post.created_at)>1000?el('span','Edited','cm-edited'):'';

// post: {id,circle_id,author_id,body}. text: the element showing the message.
// more: extra choices as [label, action], shown first.
// done(change): 'edit' | 'delete' | 'hide'. say(message,isError).
export function messageMenu({post,me,steward=false,more=[],text,done,say}){
 const box=el('details',undefined,'cm-more'),sum=el('summary','•••');sum.setAttribute('aria-label','More actions');
 const menu=el('div',undefined,'cm-menu');box.append(sum,menu);
 const add=(label,fn,danger)=>{const b=el('button',label,danger?'cm-danger':'');b.type='button';b.addEventListener('click',()=>{box.open=false;fn()});menu.append(b)};
 const mine=post.author_id===me;
 for(const [label,fn] of more)add(label,fn);
 if(mine)add('Edit',edit);
 if(mine||steward)add('Delete',remove,true);
 if(!mine){add('Report',report);add('Hide this person',hide)}
 box.addEventListener('toggle',()=>{if(box.open)box.classList.toggle('cm-end',box.getBoundingClientRect().left+190>document.documentElement.clientWidth)});
 function edit(){
  if(text.hidden)return;
  const form=el('form',undefined,'cm-edit'),input=el('textarea');input.maxLength=post.kind==='prayer'?280:3000;input.required=true;input.value=post.body;input.setAttribute('aria-label','Edit your message');
  const save=el('button','Save'),cancel=el('button','Cancel');save.type='submit';cancel.type='button';form.append(input,save,cancel);
  const tags=attachMentions(input,{circles:()=>[post.circle_id],me:()=>me,everyone:!post.parent_id&&post.kind!=='prayer'});(post.mentioned_user_ids||[]).forEach(tags.keep);
  text.hidden=true;text.after(form);input.focus();input.setSelectionRange(input.value.length,input.value.length);
  const close=()=>{tags.reset();form.remove();text.hidden=false};cancel.addEventListener('click',close);
  form.addEventListener('submit',async e=>{
   e.preventDefault();const body=input.value.trim();if(!body)return;if(body===post.body)return close();save.disabled=true;
   const ids=await tags.ids(post.circle_id,true);
   const r=ids?await supabase.from('follow_circle_posts').update({body,mentioned_user_ids:ids}).eq('id',post.id).eq('author_id',me):{error:{message:'Couldn’t save. Check your connection and try again.'}};
   save.disabled=false;if(r.error)return say(r.error.message,true); // keeps what they wrote
   close();done('edit');
  });
 }
 async function remove(){
  if(!confirm(post.parent_id?'Delete this reply?':'Delete this message and its replies?'))return;
  const r=await supabase.from('follow_circle_posts').delete().eq('id',post.id).eq('circle_id',post.circle_id);
  if(r.error)say(r.error.message,true);else{say('Deleted.');done('delete')}
 }
 async function report(){
  const reason=(prompt('What’s wrong with this message? The Circle’s steward will see this and the message. Your name isn’t shown.')||'').trim();
  if(!reason)return;if(reason.length<4||reason.length>500)return say('Please use 4 to 500 characters.',true);
  const r=await supabase.from('follow_circle_reports').insert({circle_id:post.circle_id,post_id:post.id,reporter_id:me,reason});
  say(r.error?r.error.message:'Reported. The Circle’s steward has been told.',!!r.error);
 }
 async function hide(){
  if(!confirm('Hide this person? You won’t see their messages in any Circle, and they won’t be told.'))return;
  const r=await supabase.from('follow_circle_blocks').insert({user_id:me,blocked_user_id:post.author_id});
  if(r.error&&r.error.code!=='23505')return say(r.error.message,true);
  say('Hidden.');done('hide');
 }
 return box;
}
