// Email health, for people listed in email_ops_admins. The database refuses everyone else.
import {supabase} from './supabase.js';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e};
const when=t=>t?new Date(t).toLocaleString([],{dateStyle:'medium',timeStyle:'short'}):'';
const say=(m,bad)=>{$('notice').textContent=m;$('notice').classList.toggle('error',!!bad)};
function table(id,rows,empty){const b=$(id);b.replaceChildren();
 for(const r of rows){const tr=el('tr','');tr.append(...r.map(v=>el('td',v??'')));b.append(tr)}
 if(!rows.length){const td=el('td',empty);td.colSpan=4;const tr=el('tr','');tr.append(td);b.append(tr)}}
async function load(){
 say('');const {data:u}=await supabase.auth.getUser();$('loading').hidden=true;
 $('auth-needed').hidden=!!u?.user;$('dash').hidden=true;if(!u?.user)return;
 const {data:d,error}=await supabase.rpc('email_dashboard');
 if(error)return say(error.code==='42501'?'This account can’t open email health.':'Couldn’t load email health. Please try again.',true);
 const b=d.budget,r=d.runtime,now=Date.now();$('dash').hidden=false;
 const blocked=r.blocked_until&&Date.parse(r.blocked_until)>now,stale=!r.last_run_at||now-Date.parse(r.last_run_at)>2*36e5;
 const bad=blocked||stale||d.week.failed>0;
 $('state').className=bad?'lead bad':'lead';
 $('state').textContent=blocked?'Sending is paused until '+when(r.blocked_until)+': the Resend allowance is used up. Waiting mail goes out after that.'
  :stale?'The email worker hasn’t checked in for over two hours.':d.week.failed?d.week.failed+' emails failed this week. See the list below.'
  :'Healthy. Last check '+when(r.last_run_at)+'.'+(r.broadcasts_enabled?'':' Broadcasts are switched off.');
 const contacts=d.provider?.contacts,sent=d.broadcasts.filter(x=>x.status==='sent');
 const over=Math.max(b.month_used,b.day_used)>b.month_cap||(contacts?.used??0)>(contacts?.limit??1000);
 const tiles=[['One-to-one today',b.day_used,'of '+b.day_cap+'. Resets at midnight UTC'],['Left today',b.day_left,r.daily_reserve+' held for sign-ups and passwords'],
  ['Left this month',b.month_left,'of '+b.month_cap],['Broadcast contacts',contacts?.used??Math.max(0,...d.audiences.map(a=>a.synced)),'of '+(contacts?.limit??1000)+' free'],
  ['Broadcasts sent',sent.length,sent.reduce((n,x)=>n+(x.recipients||0),0)+' deliveries, no allowance used'],['Waiting',d.waiting,'sent automatically'],
  ['Failed, 7 days',d.week.failed,d.week.sent+' sent'],['Monthly cost',over?'Check':'$0',over?'Past a free limit. Check Resend':'inside Resend’s free limits']];
 $('tiles').replaceChildren(...tiles.map(([a,n,c])=>{const t=el('div','','tile');t.append(el('span',a),el('strong',String(n)),el('small',c));return t}));
 const words={planned:'Scheduled',sending:'Sending',dispatching:'Confirming with Resend',fallback:'Handed to the one-to-one sender',cancelled:'Cancelled'};
 table('upcoming',d.broadcasts.filter(x=>x.status!=='sent'&&(x.status!=='cancelled'||x.last_error)).map(x=>[when(x.send_at),x.subject,(words[x.status]||x.status)+(x.last_error?': '+x.last_error:'')]),'Nothing scheduled.');
 table('done',sent.reverse().map(x=>[when(x.sent_at),x.subject,String(x.recipients)]),'None yet.');
 table('lists',d.audiences.map(a=>[a.name,String(a.eligible),String(a.synced)]).concat([['Unsubscribed',String(d.suppressed),'']]),'No lists.');
 table('problems',d.problems.map(x=>[x.flow,x.recipient,x.status,x.last_error||'']),'Nothing waiting or failed.');
}
$('refresh').onclick=load;
$('sign-in-form').addEventListener('submit',async e=>{e.preventDefault();const {error}=await supabase.auth.signInWithPassword({email:$('auth-email').value.trim(),password:$('auth-password').value});if(error)return say(error.message,true);load()});
load().catch(()=>{$('loading').hidden=true;say('Couldn’t load email health. Please try again.',true)});
