// Rise & Shine participation emails. Cron-only (hourly), plus a public
// unsubscribe page. Three kinds, each switched on separately in
// public.participation_email_runtime.enabled_kinds:
//   invite  one invitation to every account on Dec 22, one reminder on Dec 30
//   missed  "no catch-up needed" after two quiet days (Jan 1–21, at most weekly)
//   leader  Circle stewards on fast Days 3, 7 and 14: who has shared lately
// Every send is recorded once in public.participation_email_sends, and the
// Resend idempotency key repeats that identity, so a rerun never double-sends.
// POST ?dry=1 lists what would be sent without sending anything.
import {createClient} from "npm:@supabase/supabase-js@2.110.6";

const env=(k:string)=>Deno.env.get(k)||"";
const keys=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}");
const projectUrl=env("SUPABASE_URL"),service=keys.default||env("SUPABASE_SERVICE_ROLE_KEY");
const db=createClient(projectUrl,service,{auth:{persistSession:false,autoRefreshToken:false}});
const from="Follow Daily <daily@obey.tools>";
const fnUrl=projectUrl.replace(/\/$/,"")+"/functions/v1/participation-emails";
const SITE="https://obey.tools";
const FAST_CIRCLE=SITE+"/follow-circles.html?invite=8c58288b3b8543a9b4fe158d88c24d2edae8f0741cfe429fb7042aa4b23aa1e9";
const ZONE="America/New_York",SEND_FROM_HOUR=9,PER_RUN=60;
const FAST_START="2027-01-01",FAST_END="2027-01-21";
const INVITES:Record<string,string>={"2026-12-22":"invite-1","2026-12-30":"invite-2"};
const LEADER_DAYS=[3,7,14];

const safe=(v:string)=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
async function resendKey(){
 const k=env("SOS_RESEND_API_KEY")||env("RESEND_API_KEY")||env("sos_resend_api_key");
 if(k)return k;
 const {data,error}=await db.rpc("sos_resend_token");
 return error?"":String(data||"");
}
function nyDate(d=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:ZONE,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}).formatToParts(d).map(x=>[x.type,x.value]));
 return {date:p.year+"-"+p.month+"-"+p.day,hour:Number(p.hour)};
}
const dayDiff=(a:string,b:string)=>Math.round((Date.parse(a+"T00:00:00Z")-Date.parse(b+"T00:00:00Z"))/864e5);
const fastDay=(date:string)=>date<FAST_START||date>FAST_END?0:dayDiff(date,FAST_START)+1;

type Mail={to:string;subject:string;lines:string[];buttons:Array<[string,string]>;why:string};
function render(m:Mail,unsub:string){
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'+
 '<body style="margin:0;background:#ffffff"><div style="max-width:540px;margin:auto;padding:30px 24px;font:16px/1.6 Arial,Helvetica,sans-serif;color:#243b2d">'+
 '<p style="margin:0 0 18px;font:700 13px/1.4 Arial,Helvetica,sans-serif;letter-spacing:2px;color:#007c4a">OBEY.TOOLS · RISE &amp; SHINE 2027</p>'+
 m.lines.map(l=>'<p style="margin:0 0 14px">'+safe(l)+'</p>').join("")+
 m.buttons.map(([label,href],i)=>'<a href="'+safe(href)+'" style="display:block;text-align:center;text-decoration:none;border-radius:4px;font:700 15px/1.4 Arial,Helvetica,sans-serif;padding:14px 18px;margin:'+(i?'10px':'22px')+' 0 0;'+(i?'border:1px solid #00a468;color:#007c4a':'background:#00a468;color:#ffffff')+'">'+safe(label)+'</a>').join("")+
 '<p style="margin:30px 0 0;font:12px/1.7 Arial,Helvetica,sans-serif;color:#748078;text-align:center">'+safe(m.why)+'<br><a href="'+safe(unsub)+'" style="color:#748078">Unsubscribe from these emails</a></p>'+
 '</div></body></html>';
 const text=m.lines.join("\n\n")+"\n\n"+m.buttons.map(([l,h])=>l+": "+h).join("\n")+"\n\n"+m.why+"\nUnsubscribe: "+unsub;
 return {html,text};
}

// ── Recipients ──────────────────────────────────────────────────────────────
type Person={id:string;email:string};
async function accounts():Promise<Person[]>{
 const out:Person[]=[];
 for(let page=1;page<50;page++){
  const {data,error}=await db.auth.admin.listUsers({page,perPage:200});
  if(error)throw error;
  for(const u of data.users)if(u.email&&u.email_confirmed_at&&!(u as {is_anonymous?:boolean}).is_anonymous)out.push({id:u.id,email:u.email});
  if(data.users.length<200)break;
 }
 return out;
}
async function optedOut():Promise<Set<string>>{
 const {data,error}=await db.from("participation_email_optouts").select("user_id").not("opted_out_at","is",null);
 if(error)throw error;
 return new Set((data||[]).map(r=>r.user_id));
}
async function unsubLink(userId:string){
 await db.from("participation_email_optouts").upsert({user_id:userId},{onConflict:"user_id",ignoreDuplicates:true});
 const {data}=await db.from("participation_email_optouts").select("token").eq("user_id",userId).single();
 return fnUrl+"/unsubscribe?token="+encodeURIComponent(String(data?.token||""));
}
async function alreadySent(kind:string,userId:string,period:string){
 const {data}=await db.from("participation_email_sends").select("status").eq("kind",kind).eq("user_id",userId).eq("period",period).maybeSingle();
 return data?.status==="sent";
}

// ── The three kinds ─────────────────────────────────────────────────────────
type Job={kind:string;user:Person;period:string;mail:Mail};

async function inviteJobs(today:string,people:Person[]):Promise<Job[]>{
 const period=INVITES[today];if(!period)return [];
 // The reminder skips people who are already set up: a confirmed daily email and a Circle.
 let ready=new Set<string>();
 if(period==="invite-2"){
  const [{data:subs},{data:members}]=await Promise.all([
   db.from("sos_email_subscriptions").select("user_id").eq("status","active").not("user_id","is",null),
   db.from("follow_circle_members").select("user_id")]);
  const inCircle=new Set((members||[]).map(m=>m.user_id));
  ready=new Set((subs||[]).map(s=>s.user_id).filter(id=>inCircle.has(id)));
 }
 return people.filter(p=>!ready.has(p.id)).map(user=>({kind:"invite",user,period,mail:period==="invite-1"?{
  to:user.email,subject:"January 1: let’s read Day 1 together",
  lines:["On January 1 we start Rise & Shine: 21 days of Scripture, prayer and fasting.",
   "Everyone reads the same Gospel passage each day on Following Jesus’ Way, then answers three short questions: Say, Obey, Share. You can share what stood out with a Circle of friends.",
   "Two things make it easy to keep going:"],
  buttons:[["Get each day’s passage by email",SITE+"/daily-sos.html#email-reminders"],["Join the Rise & Shine Circle",FAST_CIRCLE],["Start a Circle with your friends",SITE+"/follow-circles.html?new=1"]],
  why:"You’re getting this because you have an OBEY.TOOLS account. It’s a one-time Rise & Shine invitation, with one reminder on December 30."
 }:{
  to:user.email,subject:"Rise & Shine starts Friday",
  lines:["Friday, January 1, we all read Day 1 together.",
   "If you’d like the passage in your inbox each morning, or want friends to read along with you, now’s a good time to set that up."],
  buttons:[["Get each day’s passage by email",SITE+"/daily-sos.html#email-reminders"],["Join the Rise & Shine Circle",FAST_CIRCLE],["Invite friends: start a Circle",SITE+"/follow-circles.html?new=1"]],
  why:"You’re getting this because you have an OBEY.TOOLS account. This is the last Rise & Shine reminder."
 }}));
}

async function missedJobs(today:string,people:Person[]):Promise<Job[]>{
 if(!fastDay(today))return [];
 const since=new Date(Date.now()-14*864e5).toISOString();
 const {data,error}=await db.from("sos_daily_progress").select("user_id,saved_at").gte("saved_at",since).limit(20000);
 if(error)throw error;
 const last=new Map<string,string>();
 for(const r of data||[])if(!last.has(r.user_id)||r.saved_at>last.get(r.user_id)!)last.set(r.user_id,r.saved_at);
 const byId=new Map(people.map(p=>[p.id,p]));
 const jobs:Job[]=[];
 const weekAgo=new Date(Date.now()-7*864e5).toISOString();
 for(const [userId,at] of last){
  const user=byId.get(userId);if(!user)continue;
  if(Date.now()-Date.parse(at)<48*3600*1000)continue;
  const {data:recent}=await db.from("participation_email_sends").select("sent_at").eq("kind","missed").eq("user_id",userId).eq("status","sent").gte("sent_at",weekAgo).limit(1);
  if(recent?.length)continue;
  jobs.push({kind:"missed",user,period:"missed-"+nyDate(new Date(at)).date,mail:{
   to:user.email,subject:"Today’s passage is waiting (no catch-up needed)",
   lines:["It’s been a couple of days since your last SOS. That’s okay. There’s nothing to catch up on.",
    "Pick up with today’s reading. One passage, three short questions, and your Circle will be glad to see you back."],
   buttons:[["Open today’s reading",SITE+"/daily-sos.html"]],
   why:"You’re getting this because you’ve been reading Following Jesus’ Way during Rise & Shine. At most one of these a week."
  }});
 }
 return jobs;
}

async function leaderJobs(today:string,people:Person[]):Promise<Job[]>{
 const n=fastDay(today);if(!LEADER_DAYS.includes(n))return [];
 const byId=new Map(people.map(p=>[p.id,p]));
 const {data:members,error}=await db.from("follow_circle_members").select("circle_id,user_id,display_name,role,progress_visible");
 if(error)throw error;
 const {data:circles}=await db.from("follow_circles").select("id,name,closed_at");
 const open=new Map((circles||[]).filter(c=>!c.closed_at).map(c=>[c.id,c.name]));
 const jobs:Job[]=[];
 for(const [circleId,name] of open){
  const list=(members||[]).filter(m=>m.circle_id===circleId);
  if(list.length<2)continue;
  const {data:posts}=await db.from("follow_circle_posts").select("author_id,created_at").eq("circle_id",circleId).is("parent_id",null).gte("created_at",FAST_START+"T00:00:00Z").limit(5000);
  const lastPost=new Map<string,string>();
  for(const p of posts||[])if(!lastPost.has(p.author_id)||p.created_at>lastPost.get(p.author_id)!)lastPost.set(p.author_id,p.created_at);
  for(const steward of list.filter(m=>m.role==="steward")){
   const user=byId.get(steward.user_id);if(!user)continue;
   const others=list.filter(m=>m.user_id!==steward.user_id);
   const shown=others.filter(m=>m.progress_visible!==false);
   const hidden=others.length-shown.length;
   const lines=shown.map(m=>{const at=lastPost.get(m.user_id);
    if(!at)return m.display_name+": hasn’t shared yet";
    const d=dayDiff(today,nyDate(new Date(at)).date);
    return m.display_name+": shared "+(d<=0?"today":d===1?"yesterday":d+" days ago");});
   jobs.push({kind:"leader",user,period:"leader-day"+n+"-"+circleId,mail:{
    to:user.email,subject:"Rise & Shine Day "+n+": how "+name+" is doing",
    lines:["It’s Day "+n+" of Rise & Shine. Here’s who has shared in "+name+":",...lines,
     ...(hidden?[hidden+(hidden===1?" member keeps":" members keep")+" their activity private."]:[]),
     "A short text to someone who’s been quiet can mean a lot. Not to check up on them, just to say you’re glad they’re reading with you."],
    buttons:[["Open "+name,SITE+"/follow-circles.html?circle="+encodeURIComponent(circleId)]],
    why:"You’re getting this because you lead "+name+". Sent on Days 3, 7 and 14 of Rise & Shine."
   }});
  }
 }
 return jobs;
}

// ── Sending ─────────────────────────────────────────────────────────────────
async function run(dry:boolean){
 const {data:runtime}=await db.from("participation_email_runtime").select("enabled_kinds").eq("singleton",true).maybeSingle();
 const kinds:string[]=runtime?.enabled_kinds||[];
 const now=nyDate();
 if(!dry&&now.hour<SEND_FROM_HOUR)return {today:now.date,kinds,waiting:"before "+SEND_FROM_HOUR+":00 New York time",sent:0};
 const out=await optedOut();
 const people=(await accounts()).filter(p=>!out.has(p.id));
 const jobs:Job[]=[];
 // A dry run shows every kind for today, switched on or not.
 if(dry||kinds.includes("invite"))jobs.push(...await inviteJobs(now.date,people));
 if(dry||kinds.includes("missed"))jobs.push(...await missedJobs(now.date,people));
 if(dry||kinds.includes("leader"))jobs.push(...await leaderJobs(now.date,people));
 if(dry)return {today:now.date,fastDay:fastDay(now.date),enabledKinds:kinds,wouldSend:jobs.length,
  byKind:jobs.reduce((a,j)=>(a[j.kind]=(a[j.kind]||0)+1,a),{} as Record<string,number>),
  sample:jobs.slice(0,3).map(j=>({kind:j.kind,subject:j.mail.subject,lines:j.mail.lines}))};
 const key=await resendKey();if(!key)throw Error("Sender not configured");
 let sent=0,failed=0,skipped=0;
 for(const job of jobs){
  if(sent+failed>=PER_RUN)break;
  if(await alreadySent(job.kind,job.user.id,job.period)){skipped++;continue}
  const identity="participation-"+job.kind+"-"+job.period+"-"+job.user.id;
  try{
   const unsub=await unsubLink(job.user.id);
   const {html,text}=render(job.mail,unsub);
   const res=await fetch("https://api.resend.com/emails",{method:"POST",
    headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":identity},
    body:JSON.stringify({from,to:[job.mail.to],subject:job.mail.subject,html,text,
     headers:{"List-Unsubscribe":"<"+unsub+">","List-Unsubscribe-Post":"List-Unsubscribe=One-Click"}})});
   if(!res.ok)throw Error("Resend "+res.status);
   await db.from("participation_email_sends").upsert({kind:job.kind,user_id:job.user.id,period:job.period,status:"sent",sent_at:new Date().toISOString(),error:null});
   sent++;
  }catch(e){
   failed++;
   await db.from("participation_email_sends").upsert({kind:job.kind,user_id:job.user.id,period:job.period,status:"failed",error:String(e).slice(0,200)});
  }
 }
 return {today:now.date,kinds,sent,failed,skipped,pending:Math.max(0,jobs.length-sent-failed-skipped)};
}

// ── Unsubscribe (GET shows a button; POST, also one-click, records it) ──────
const page=(body:string)=>new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OBEY.TOOLS emails</title><div style="max-width:460px;margin:60px auto;padding:0 24px;font:17px/1.6 Arial,Helvetica,sans-serif;color:#243b2d">'+body+'</div>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
async function unsubscribe(req:Request,url:URL){
 const token=url.searchParams.get("token")||"";
 if(!/^[0-9a-f-]{36}$/i.test(token))return page("<p>This link isn’t valid.</p>");
 if(req.method==="GET")return page('<p><b>Stop Rise &amp; Shine emails?</b></p><p>This stops invitations, reminders and Circle check-ins. Your daily reading emails, if you get them, are separate.</p><form method="post"><button style="font:700 16px Arial;padding:12px 20px;border:0;border-radius:4px;background:#00a468;color:#fff">Unsubscribe</button></form>');
 const {error}=await db.from("participation_email_optouts").update({opted_out_at:new Date().toISOString()}).eq("token",token);
 if(error)return page("<p>Something went wrong. Please try again.</p>");
 return page("<p><b>You’re unsubscribed.</b> You won’t get Rise &amp; Shine emails again.</p>");
}

Deno.serve(async req=>{
 const url=new URL(req.url);
 try{
  if(url.pathname.endsWith("/unsubscribe"))return await unsubscribe(req,url);
  if(req.method!=="POST")return new Response("Method not allowed",{status:405});
  const {data:rt}=await db.from("participation_email_runtime").select("cron_secret").eq("singleton",true).maybeSingle();
  const given=req.headers.get("x-participation-cron-secret")||"";
  if(!rt?.cron_secret||given.length<32||given!==rt.cron_secret)return new Response("Unauthorized",{status:401});
  return Response.json({ok:true,...await run(url.searchParams.get("dry")==="1")});
 }catch(e){return Response.json({error:String(e).slice(0,200)},{status:500})}
});
