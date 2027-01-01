// Follow Daily email-only opt-in. No password, account, or magic-link login.
const functions='https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/';
const endpoint=functions+'daily-sos-delivery',signup=functions+'follow-daily';
const $=id=>document.getElementById(id);
const card=$('email-reminders');
const REQUESTED_KEY='obeytools:sos-email:requested:v1',DISMISS_KEY='obeytools:sos-email:nudge-dismissed:v1';
if(card){
 const status=$('email-reminder-status'),button=$('email-start');
 // Links from emails (…/daily-sos.html#email-reminders) open the signup directly.
 if(location.hash==='#email-reminders'){card.open=true;requestAnimationFrame(()=>card.scrollIntoView({block:'start'}))}
 const tz=$('email-timezone'),hour=$('email-hour');
 const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'America/New_York';
 const zones=new Set([zone,'UTC','America/New_York','America/Chicago','America/Denver','America/Los_Angeles','Europe/London','Europe/Paris','Asia/Kolkata','Asia/Tokyo','Australia/Sydney']);
 try{for(const z of Intl.supportedValuesOf('timeZone'))zones.add(z)}catch{}
 for(const z of [...zones].sort()){const o=document.createElement('option');o.value=z;o.textContent=z.replaceAll('_',' ');tz.append(o)}
 tz.value=zone;
 // "With everyone" is one shared email at 7:00 AM Eastern; only your own pace has a time to choose.
 const track=()=>card.querySelector('input[name="email-track"]:checked')?.value||'together';
 const showTrack=()=>{$('email-own-time').hidden=track()!=='own'};
 for(const r of card.querySelectorAll('input[name="email-track"]'))r.addEventListener('change',showTrack);
 showTrack();
 const sharedTime=(()=>{
  const now=new Date(),at=z=>new Intl.DateTimeFormat('en-US',{timeZone:z,hour:'numeric',minute:'2-digit'});
  // The moment it is next 7:00 AM in New York, shown on this person's clock.
  const ny=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hourCycle:'h23',hour:'numeric',minute:'numeric'}).formatToParts(now).map(p=>[p.type,+p.value]));
  const seven=new Date(now.getTime()+((7-ny.hour+24)%24*60-ny.minute)*60e3),local=at(zone).format(seven);
  return '7:00 AM Eastern'+(local.replace(/\s/g,' ')==='7:00 AM'?'':' ('+local+' your time)');
 })();
 $('email-together-note').textContent='The same passage we’re all reading that day. '+sharedTime+'.';
 const feedback=message=>{status.textContent=message};
 let ready=false,busy=false;
 try{const r=await fetch(endpoint+'/health',{cache:'no-store'});ready=r.ok&&!!(await r.json()).ready}catch{}
 $('email-not-ready').hidden=ready;
 $('email-public-signup').hidden=!ready;
 if(!ready)feedback('Email delivery is temporarily unavailable. Please check back.');
 const valid=email=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
 // One request path for the footer form and the after-finishing prompt.
 // Resolves to 'ok', 'limited' or 'failed'. Delivery still needs the
 // one-click confirmation from the inbox (double opt-in).
 async function subscribe(email,track,timezone,sendHour){
  try{
   const res=await fetch(signup+'/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,track,timezone,sendHour})});
   if(res.status===429)return 'limited';
   if(!res.ok)return 'failed';
   try{localStorage.setItem(REQUESTED_KEY,'1')}catch{}
   return 'ok';
  }catch{return 'failed'}
 }
 card.querySelector('form').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!ready||busy)return;
  const email=$('email-input').value.trim();
  if(!valid(email)){feedback('Enter a valid email address.');return}
  busy=true;button.disabled=true;feedback('Sending your confirmation email…');
  const r=await subscribe(email,track(),tz.value,Number(hour.value));
  if(r==='limited')feedback('Too many requests. Please try again later.');
  else if(r==='ok'){feedback('Check your inbox. Tap Confirm Daily Emails to start. No account needed.');button.textContent='Confirmation email requested'}
  else feedback('Could not send your confirmation. Please try again.');
  busy=false;button.disabled=false;
 });
 // Just finished a day: offer tomorrow's passage by email, one tap, inside
 // the celebration. Shown once per day, and never again after a signup
 // request or "Not now" on this device.
 const flag=k=>{try{return localStorage.getItem(k)}catch{return null}};
 // Signed-in address, published by daily-sos-circles.js (this module never touches auth).
 const accountEmail=()=>String(window.sosAccountEmail||'');
 window.addEventListener('sos:day-completed',e=>{
  if(!ready||!e?.detail?.fresh||flag(REQUESTED_KEY)||flag(DISMISS_KEY)===new Date().toDateString())return;
  const box=document.querySelector('#status .celebrate > div');
  if(!box||box.querySelector('.email-nudge'))return;
  const wrap=document.createElement('form');wrap.className='email-nudge';wrap.noValidate=true;
  const head=document.createElement('p');head.className='email-nudge-h';head.textContent='Get tomorrow’s passage in your inbox?';
  const row=document.createElement('div');row.className='email-nudge-row';
  const input=document.createElement('input');input.type='email';input.autocomplete='email';input.placeholder='you@example.com';input.value=accountEmail();input.setAttribute('aria-label','Email address');
  const go=document.createElement('button');go.type='submit';go.textContent='Email me each morning';
  row.append(input,go);
  const note=document.createElement('p');note.className='email-nudge-note';note.setAttribute('role','status');
  note.textContent='The passage everyone is reading, '+sharedTime+'. Prefer your own pace? You can switch when you confirm.';
  const later=document.createElement('button');later.type='button';later.className='email-nudge-later';later.textContent='Not now';
  later.addEventListener('click',()=>{try{localStorage.setItem(DISMISS_KEY,new Date().toDateString())}catch{}wrap.remove()});
  wrap.append(head,row,note,later);
  wrap.addEventListener('submit',async ev=>{
   ev.preventDefault();const email=input.value.trim();
   if(!valid(email)){note.textContent='Enter a valid email address.';input.focus();return}
   go.disabled=true;note.textContent='Sending your confirmation email…';
   const r=await subscribe(email,'together',zone,7);
   if(r==='ok'){row.remove();later.remove();head.textContent='Almost there.';note.textContent='Check your inbox and tap Confirm Daily Emails. The first passage arrives the next morning.'}
   else{go.disabled=false;note.textContent=r==='limited'?'Too many requests. Please try again later.':'Could not send your confirmation. Please try again.'}
  });
  box.append(wrap);
 });
}
