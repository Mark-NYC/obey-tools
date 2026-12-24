// Follow Daily, one screen at a time: Read, Insight, Say, Obey, Share, Done.
// Runs after the page script and uses its state, save() and render(). Every
// answer is still saved in the same entry fields, on the same days.
(function(){
 'use strict';
 const STEPS=['read','insight','say','obey','share'];
 const NAMES={read:'Read',insight:'Insight',say:'Say',obey:'Obey',share:'Share'};
 const PANELS={read:'reading-panel',insight:'insight-panel',say:'sos-panel',obey:'sos-panel',share:'sos-panel',done:'done-panel'};
 const SIZE_KEY='obeytools:sos-text-size:v1',SIZES=[19,22,25,17];
 const circleShare=()=>window.sosCircleShare;
 const answer=k=>$(k).value.trim();
 let step=null,flowDay=-1,busy=false;
 // Verse tapped while reading, shown again above the Say answer.
 let picked=null;
 // Share step: a Circle id, or 'other' for a person typed by name.
 let target=null,targetChosen=false,noteEdited=false,sharedNow='';
 const shared=new Map(); // "<day>:<circle id>" → true once a reflection is there

 /* ── Home ── */
 function firstOpenStep(){
  const e=entry();
  if(isComplete(e))return 'read';
  return STEPS.find(k=>!(k==='read'||k==='insight'?e[k]:String(e[k]||'').trim()))||'read';
 }
 function renderHome(){
  const e=entry(),started=STEPS.some(k=>e[k]);
  $('flow-start').textContent=isComplete(e)?'Read it again':started?'Keep going':'Start';
 }
 function allReadings(){
  const list=node('div',null,'reading-list');
  readings.forEach((r,i)=>{
   const b=node('button',null,'reading-item'+(isComplete(entry(i))?' done':''));b.type='button';
   if(i===state.day)b.setAttribute('aria-current','true');
   const text=node('span');text.append(node('small','Day '+(i+1)+' · '+r[1]),document.createTextNode(r[0]));b.append(text);
   if(isComplete(entry(i))){const t=node('span',null,'reading-tick');t.innerHTML=svgIcon(CHECK);t.setAttribute('role','img');t.setAttribute('aria-label','Completed');b.append(t)}
   b.addEventListener('click',()=>{closeDialog();move(i)});
   list.append(b);
  });
  dialog('All readings',list);
  const card=document.querySelector('.dialog-card'),now=list.children[state.day];
  if(now)card.scrollTop=Math.max(0,now.offsetTop-card.clientHeight/3);
 }

 /* ── Moving between screens. Each one is a history entry, so the phone's
       own Back goes to the previous screen instead of leaving the page. ── */
 function show(next){
  step=next;busy=false;
  document.body.classList.toggle('sos-flow',!!next);
  if(next)document.body.dataset.step=next;else delete document.body.dataset.step;
  if(!next){renderHome();window.scrollTo({top:0,behavior:'instant'});$('flow-start').focus({preventScroll:true});return}
  flowDay=state.day;
  const at=STEPS.indexOf(next);
  [...$('flow-segments').children].forEach((s,i)=>s.classList.toggle('on',next==='done'||i<=at));
  $('flow-segments').setAttribute('aria-label',next==='done'?'Finished':'Step '+(at+1)+' of 5: '+NAMES[next]);
  $('flow-name').textContent=NAMES[next]||'';
  if(next==='say')renderPicked();
  if(next==='share')startShare();
  if(next==='done')renderDone();
  for(const k of ['say','obey'])if(next===k)autoGrow($(k));
  renderNext();
  window.scrollTo({top:0,behavior:'instant'});
  $(PANELS[next]).focus({preventScroll:true});
 }
 function go(next){
  const depth=(history.state?.sosDepth||0)+1;
  history.pushState({sosStep:next,sosDepth:depth},'');show(next);
 }
 function close(){
  if(!step)return;
  save(true);
  const depth=history.state?.sosDepth||0;
  if(depth)history.go(-depth);else show(null);
 }
 window.addEventListener('popstate',e=>{
  if(step)save(true);
  const next=e.state?.sosStep||null;
  // A finished day has nothing to go back into except its own steps.
  if(next||step)show(next);
 });
 function renderNext(){
  const b=$('flow-next');b.disabled=busy;
  if(step==='share')b.textContent=busy?'Sharing…':willPost()?'Share & finish':shareAnswer()?'Finish':'Skip';
  else if(step==='say'||step==='obey')b.textContent=answer(step)?'Next':'Skip';
  else b.textContent='Next';
  $('obey-when').hidden=!answer('obey');
  if(step==='obey')renderWhen();
 }
 async function next(){
  if(busy)return;
  const i=STEPS.indexOf(step);
  if(step==='read'||step==='insight'){if(!markPart(step))return}
  else save(true);
  if(step==='share')return finish();
  go(STEPS[i+1]);
 }

 /* ── Read ── */
 function decorateReading(){
  const r=readings[state.day];
  $('read-heading').textContent=r[0];$('read-reference').textContent=r[1];
  document.querySelectorAll('#scripture-copy .scripture-verse').forEach((v,i)=>{
   v.dataset.verse=i;v.tabIndex=0;v.setAttribute('role','button');
   const on=!!picked&&picked.day===state.day&&picked.index===i;
   v.classList.toggle('picked',on);v.setAttribute('aria-pressed',String(on));
  });
 }
 function pick(v){
  if(String(getSelection?.()||'').trim())return; // selecting text to copy, not tapping
  const index=Number(v.dataset.verse),same=picked&&picked.day===state.day&&picked.index===index;
  const copy=v.cloneNode(true),number=copy.querySelector('sup')?.textContent||'';copy.querySelector('sup')?.remove();
  picked=same?null:{day:state.day,index,number,text:copy.textContent.trim()};
  decorateReading();
  $('flow-name').textContent=picked?'Verse '+number+' saved for Say':NAMES.read;
 }
 $('scripture-copy').addEventListener('click',e=>{const v=e.target.closest('.scripture-verse');if(v)pick(v)});
 $('scripture-copy').addEventListener('keydown',e=>{
  if((e.key==='Enter'||e.key===' ')&&e.target.matches('.scripture-verse')){e.preventDefault();pick(e.target)}
 });
 function renderPicked(){
  const on=picked&&picked.day===state.day,box=$('picked-verse');box.hidden=!on;
  if(on)box.replaceChildren(document.createTextNode(picked.text+' '),node('small','Verse '+picked.number));
 }
 function setSize(px){document.documentElement.style.setProperty('--scripture-size',px+'px')}
 let size=19;try{const v=Number(localStorage.getItem(SIZE_KEY));if(SIZES.includes(v))size=v}catch{}
 setSize(size);
 $('flow-text').addEventListener('click',()=>{
  size=SIZES[(SIZES.indexOf(size)+1)%SIZES.length];setSize(size);
  try{localStorage.setItem(SIZE_KEY,String(size))}catch{}
 });

 /* ── Obey: one tap adds a time to the end of the step ── */
 const WHEN=/[\s,]*\b(this morning|at lunch|tonight)[.!]?$/i;
 const chosenWhen=()=>(answer('obey').match(WHEN)?.[1]||'').toLowerCase();
 function renderWhen(){
  const now=chosenWhen();
  document.querySelectorAll('[data-when]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.when===now)));
 }
 document.querySelectorAll('[data-when]').forEach(b=>b.addEventListener('click',()=>{
  const now=chosenWhen(),base=answer('obey').replace(WHEN,'').replace(/[.\s]+$/,'');
  if(!base)return;
  $('obey').value=now===b.dataset.when?base:base+' '+b.dataset.when;
  save(true);autoGrow($('obey'));renderNext();
 }));

 /* ── Share: your Circle first ── */
 const circleOf=id=>(circleShare()?.list()||[]).find(c=>c.id===id)||null;
 const alreadyShared=()=>!!shared.get((state.day+1)+':'+target);
 const willPost=()=>!!circleOf(target)&&!alreadyShared()&&!!answer('share-note');
 const shareAnswer=()=>circleOf(target)?(alreadyShared()?circleOf(target).name:''):answer('share');
 function resetShare(){target=null;targetChosen=false;noteEdited=false;sharedNow='';$('share-note').value='';$('share-error').textContent=''}
 function startShare(){
  $('share-error').textContent='';
  const list=circleShare()?.list()||[],typed=answer('share');
  if(!targetChosen||(target!=='other'&&!circleOf(target))){
   // A name someone already typed is kept; otherwise the Circle is chosen.
   const named=list.find(c=>c.name===typed);
   target=typed&&!named?'other':named?.id||circleShare()?.defaultId()||'other';
  }
  if(!noteEdited)$('share-note').value=(answer('obey')||answer('say')).slice(0,3000);
  renderShare();checkShared();
 }
 function renderShare(){
  const list=circleShare()?.list()||[],circle=circleOf(target),box=$('share-targets');
  box.hidden=!list.length;box.replaceChildren();
  for(const c of [...list,{id:'other',name:'Someone else'}]){
   const b=node('button',c.name);b.type='button';b.setAttribute('aria-pressed',String(c.id===target));
   b.addEventListener('click',()=>{target=c.id;targetChosen=true;$('share-error').textContent='';
    if(c.id==='other'&&list.some(x=>x.name===answer('share')))$('share').value='';
    renderShare();checkShared();
    if(c.id==='other')$('share').focus()});
   box.append(b);
  }
  $('share-circle').hidden=!circle;$('share-person').hidden=!!circle;
  $('share-start-circle').hidden=!!list.length;
  if(circle){
   const done=alreadyShared();
   $('share-note').hidden=done;$('share-note-label').hidden=done;
   $('share-note-label').textContent='What '+circle.name+' will see';
   $('share-note-hint').textContent=done?'You already shared on this passage with '+circle.name+'.':'Only this note is shared. Your other answers stay private.';
   if(!done)autoGrow($('share-note'));
  }
  renderNext();
 }
 async function checkShared(){
  const id=target,key=(state.day+1)+':'+id;
  if(!circleOf(id)||shared.has(key))return;
  try{if(await circleShare().hasShared(id,state.day+1))shared.set(key,true);else shared.set(key,false)}catch{return}
  if(step==='share'&&target===id)renderShare();
 }
 async function finish(){
  const circle=circleOf(target),day=state.day,key=(day+1)+':'+target;
  if(willPost()){
   busy=true;$('share-error').textContent='';renderNext();
   try{
    // Never post the same day twice, even from a second device.
    if(!shared.get(key)&&await circleShare().hasShared(target,day+1))shared.set(key,true);
    else{await circleShare().post(target,day+1,answer('share-note'));shared.set(key,true);sharedNow=circle.name}
   }catch{
    busy=false;renderNext();
    $('share-error').textContent='That didn’t reach '+circle.name+'. Your answers are saved. Try again, or choose Someone else.';
    return;
   }
   busy=false;
   if(state.day!==day||step!=='share')return;
  }
  // Completing the day needs a Share answer; the Circle's name is that answer.
  if(circle&&alreadyShared())$('share').value=circle.name;
  save();go('done');
 }
 $('share-note').addEventListener('input',()=>{noteEdited=true;autoGrow($('share-note'));renderNext()});
 for(const k of ['say','obey','share'])$(k).addEventListener('input',renderNext);

 /* ── Done ── */
 function renderDone(){
  const e=entry(),obey=String(e.obey||'').trim(),after=readings[state.day+1];
  $('done-shared').hidden=!sharedNow;$('done-shared').textContent=sharedNow?'Shared with '+sharedNow+'.':'';
  $('done-step').hidden=!obey;$('done-obey').textContent=obey;
  $('done-next').hidden=!after;
  if(after){$('done-next-ref').textContent='Next · '+after[1];$('done-next-title').textContent=after[0]}
  const person=answer('share');
  $('share-btn').textContent=target==='other'&&person&&person.length<=24?'Send to '+person:'Send to a friend';
  $('share-btn').hidden=!(e.say||e.obey);$('send-status').textContent='';
 }

 $('flow-start').addEventListener('click',()=>go(firstOpenStep()));
 $('flow-next').addEventListener('click',next);
 $('flow-back').addEventListener('click',()=>history.back());
 $('flow-close').addEventListener('click',close);
 $('flow-home').addEventListener('click',close);
 $('all-readings').addEventListener('click',allReadings);
 window.addEventListener('sos:progress-saved',renderHome);
 window.addEventListener('sos:circles-ready',()=>{shared.clear();if(step==='share'&&!busy)startShare()});
 window.addEventListener('sos:day-rendered',()=>{
  if(picked&&picked.day!==state.day)picked=null;
  decorateReading();renderHome();
  if(flowDay!==state.day){
   flowDay=state.day;resetShare();
   if(step)close(); // the Circle's calendar moved to another day
  }else if(step&&step!=='done')renderNext();
 });
 flowDay=state.day;decorateReading();renderHome();
 // Reloading mid-step returns to that step.
 const saved=history.state?.sosStep;if(STEPS.includes(saved))show(saved);else if(saved)history.replaceState(null,'');
})();
