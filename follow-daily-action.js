// Email link takes the reader to our site, which completes confirmation automatically.
// Previews and email scanners that only fetch the link do not activate subscriptions.
(() => {
 'use strict';
 const api='https://mjiswwujcsmayuytoaul.supabase.co/functions/v1/follow-daily';
 const $=id=>document.getElementById(id);
 const params=new URLSearchParams(location.search);
 const token=params.get('token')||'';
 const isConfirm=location.pathname.includes('follow-daily-confirm');
 const unsubscribeRequested=params.get('unsubscribe')==='1';
 // Keep private tokens out of copied links, browser history and subsequent referrers.
 history.replaceState(null,'',location.pathname);
 const message=$('message'),description=$('description');
 const valid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token);
 const showError=text=>{message.textContent=text||'Something went wrong. Please try again.';message.style.color='#94442b'};
 let active=token;
 async function request(path,options){
  const response=await fetch(api+path+'?token='+encodeURIComponent(active)+(options?'':'&format=json'),{
   ...options,headers:{'Content-Type':'application/json',...(options?.headers||{})},cache:'no-store'
  });
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(body.error||'Could not complete request');
  return body;
 }
 if(!valid){showError('This link is invalid. Please request a fresh email.');if(isConfirm)$('confirm').hidden=true;return}
 // "Day 12 arrives tomorrow at 7:00 AM" on this person's own clock.
 const arrives=at=>{
  const d=new Date(at),day=x=>x.toLocaleDateString('en-CA'),time=d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
  const gap=Math.round((Date.parse(day(d))-Date.parse(day(new Date())))/864e5);
  return (gap<=0?'today':gap===1?'tomorrow':'on '+d.toLocaleDateString('en-US',{weekday:'long'}))+' at '+time;
 };
 if(isConfirm){
  const button=$('confirm');
  let inFlight=false;
  const confirm=async()=>{
   if(inFlight)return;
   inFlight=true;
   button.disabled=true;
   message.textContent='Confirming your subscription…';
   try{
    const result=await request('/confirm',{method:'POST',body:'{}'});
    $('heading').textContent='You’re subscribed!';
    active=result.token;
    const show=r=>{
     const shared=r.track==='together';
     description.textContent=r.completed?'Your 365-day journey is already complete.':shared
      ?'You’re reading with everyone. Day '+r.day+' arrives '+arrives(r.next_send_at)+'.'
      :'You’re reading at your own pace. Day '+r.day+' arrives '+arrives(r.next_send_at)+'.';
     $('circle').hidden=!shared;
     $('own-pace').hidden=!shared;
    };
    show(result);
    button.hidden=true;
    message.textContent='';
    $('back').textContent='Open Follow Daily';
    $('own-pace').addEventListener('click',async()=>{
     const own=$('own-pace');own.disabled=true;message.textContent='Switching…';
     try{
      const s=await request('/manage',{method:'POST',body:JSON.stringify({track:'own'})});
      show({track:s.track,day:s.nextDay,next_send_at:s.nextSendAt,completed:s.status==='completed'});
      message.textContent='Done. You can switch back from any email.';
     }catch(e){showError(e.message);own.disabled=false}
    });
   }catch(e){
    showError(e.message);
    button.hidden=false;
    button.disabled=false;
    button.textContent='Try confirmation again';
   }finally{inFlight=false}
  };
  button.addEventListener('click',confirm);
  // The email click is the user's confirmation: open the page and auto-submit.
  // Keep a retry button only if the request fails (e.g. temporary network loss).
  confirm();
  return;
 }
 let current;
 const actions=$('actions'),toggle=$('toggle'),stop=$('unsubscribe'),pace=$('pace');
 function render(s){
  current=s;description.textContent=
   'Status: '+({active:'Active',paused:'Paused',stopped:'Stopped',completed:'Completed'}[s.status]||s.status)+
   '. '+(s.track==='together'?'You’re reading with everyone.':'You’re reading at your own pace.')+(s.status==='completed'?'':' Your next reading is Day '+s.nextDay+' of 365.');
  // Switching keeps your place: going back to your own pace picks up where you stopped.
  pace.hidden=s.status==='stopped'||(s.track==='own'?!s.togetherDay:s.ownDay>365);
  pace.textContent=s.track==='own'?'Read with everyone (Day '+s.togetherDay+')':'Read at my own pace (Day '+s.ownDay+')';
  toggle.hidden=stop.hidden=s.status==='completed';
  actions.hidden=s.status==='completed'&&pace.hidden;
  if(s.status==='completed')return;
  toggle.textContent=s.status==='active'?'Pause daily emails':'Resume daily emails';
  stop.hidden=s.status==='stopped';
  if(unsubscribeRequested&&s.status!=='stopped')message.textContent='To stop emails, choose Unsubscribe below.';
 }
 async function change(next,done){
  toggle.disabled=stop.disabled=pace.disabled=true;message.textContent='Saving your preferences…';
  try{
   render(await request('/manage',{method:'POST',body:JSON.stringify(next)}));message.textContent=done;
  }catch(e){showError(e.message)}
  finally{toggle.disabled=stop.disabled=pace.disabled=false}
 }
 toggle.addEventListener('click',()=>current.status==='active'?change({status:'paused'},'Your emails are paused.'):change({status:'active'},'Your emails are back on.'));
 stop.addEventListener('click',()=>change({status:'stopped'},'You’re unsubscribed.'));
 pace.addEventListener('click',()=>change({track:current.track==='own'?'together':'own'},'Saved. Your next email follows your choice.'));
 request('/manage').then(s=>{render(s);message.textContent=''}).catch(e=>showError(e.message));
})();
