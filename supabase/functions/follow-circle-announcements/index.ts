// Circle announcements (for example the 21-day fast).
// POST /follow-circle-announcements: cron only. Authenticated with the same
// database-held secret as Daily SOS delivery, and paused by the same switch
// (public.sos_email_runtime.enabled).
// POST /signup: public, from obey.tools. Name + email + chosen way. Sends the
// guide email at once; it carries a one-tap confirm, and only confirmed
// addresses get later reminders.
// POST /confirm?token=, POST /stop?token=: called by obey.tools/circle-email.html.
// GET /confirm and GET /opt-out redirect there (Supabase serves no HTML pages).
// POST /opt-out?t=: one-click List-Unsubscribe-Post.
// GET /lights?campaign=: public map summary (total and dot per ZIP region).
import {createClient} from "npm:@supabase/supabase-js@2.110.6";
import {ZIP3_DOT} from "./zip3.ts";
import {CAMPAIGNS,INK,SAND,SANS,SOFT,button,esc,heading,kicker,para,render,shell,type Job} from "../_shared/announcement.ts";
import {resend,resendKey} from "../_shared/resend.ts";
import {deliver} from "../_shared/deliver.ts";

const projectUrl=Deno.env.get("SUPABASE_URL")||"";
const keys=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}");
const secretKey=keys.default||Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const db=createClient(projectUrl,secretKey,{auth:{persistSession:false,autoRefreshToken:false}});
const fnUrl=projectUrl.replace(/\/$/,"")+"/functions/v1/follow-circle-announcements";
const PER_RUN=40;

const json=(d:unknown,status=200)=>Response.json(d,{status,headers:{"Cache-Control":"no-store"}});
function constantEqual(a:string,b:string){
 if(!a||!b||a.length!==b.length)return false;
 let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0;
}
const resendToken=()=>resendKey(db);
const validToken=(t:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(t);

async function dispatch(req:Request){
 if(!secretKey)return json({error:"Server configuration unavailable"},503);
 const {data:runtime,error}=await db.from("sos_email_runtime").select("enabled,cron_secret").eq("singleton",true).single();
 if(error||!runtime)return json({error:"Service unavailable"},503);
 if(!constantEqual(req.headers.get("x-sos-cron-secret")||"",runtime.cron_secret))return json({error:"Forbidden"},403);
 if(!runtime.enabled)return json({ok:true,enabled:false,sent:0});
 const key=await resendToken();
 if(!key)return json({error:"Sender credentials not configured"},503);
 const {data:jobs,error:claimError}=await db.rpc("follow_circle_claim_announcements",{p_limit:PER_RUN});
 if(claimError){console.error("claim failed",claimError.code);return json({error:"Queue unavailable"},503)}
 let sent=0,failed=0;
 const call=resend({key});
 for(const job of (jobs||[]) as Job[]){
  try{
   const m=render(job);
   const outcome=await deliver(db,call,{key:"circle-announce-"+job.announcement_id+"-"+job.recipient,flow:"announcement",priority:"normal",ttlHours:24,to:job.email,subject:job.subject,html:m.html,text:m.text,
    headers:{"List-Unsubscribe":"<"+fnUrl+"/opt-out?t="+job.token+">","List-Unsubscribe-Post":"List-Unsubscribe=One-Click"}});
   // Queued: the ledger owns it and sends it; this row turns to sent when next checked.
   if(outcome!=="sent")throw Error("Email ledger: "+outcome);
   await db.rpc("follow_circle_finish_announcement",{p_announcement:job.announcement_id,p_recipient:job.recipient,p_sent:true});
   sent++;
  }catch(e){
   failed++;
   await db.rpc("follow_circle_finish_announcement",{p_announcement:job.announcement_id,p_recipient:job.recipient,p_sent:false,p_error:e instanceof Error?e.message:String(e)});
  }
 }
 return json({ok:true,claimed:(jobs||[]).length,sent,failed});
}

// ---- Public signup (email only, no account) ----
const WAYS=["","Fast as you feel led","Fast + read and respond daily"];
// "*": the iPhone app's pages come from capacitor://localhost. Nothing here relies on cookies.
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type"};
const cjson=(d:unknown,status=200)=>Response.json(d,{status,headers:{"Cache-Control":"no-store",...cors}});
const emailCheck=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function fingerprint(input:string){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(projectUrl+":circle-guest:"+input));
 return Array.from(new Uint8Array(bytes)).map(b=>b.toString(16).padStart(2,"0")).join("");
}
export function guideEmail(c:{invite:string;page:string;title:string},name:string,way:number,confirmUrl:string|null,stopUrl:string,readingInvite:string|null=null){
 const steps=[
  "Ask God what He is inviting you to set aside for these 21 days: a meal, a food, social media, or something else. Write it down and tell one person."];
 if(way===2){
  if(confirmUrl)steps.push("After you confirm, you can try the Day 1 passage and write your first SOS: Say, Obey, Share.");
  else if(readingInvite)steps.push("Choose whether to get the 21 daily readings by email: "+readingInvite);
  else steps.push("Try the Day 1 passage and write your first SOS: Say, Obey, Share. https://obey.tools/daily-sos.html?day=1&fast21=ready");
 }
 const intro="Thank you for saying yes. On January 1 we begin 21 days of fasting and seeking God together.";
 const health="If you plan to fast from food and are pregnant or nursing, have a medical condition, or take regular medication, talk with your doctor first.";
 const verse="“Arise, shine; for your light has come, and the LORD’s glory has risen on you.” Isaiah 60:1";
 const confirmText="First, confirm your email so we can send you a few reminders before and during the fast.";
 const headingText=confirmUrl?"Confirm your Rise & Shine reminders, "+name+".":"You’re confirmed, "+name+".";
 // Raw addresses stay in the plain-text version; the HTML shows a short link instead.
 const linkify=(t:string)=>esc(t).replace(/:?\s*(https:\/\/obey\.tools\/[^\s<]+)/g,(_m,u:string)=>' <a style="color:#e2d4b4;font-weight:700" href="'+u+'">'+(u.includes("follow-circles")?"Join the Circle":u.includes("daily-sos")?"Open it":"Open")+" →</a>");
 const small=(t:string)=>'<p style="margin:22px 0 8px;font:700 11px/1.4 '+SANS+';letter-spacing:.22em;text-transform:uppercase;color:'+SAND+'">'+t+"</p>";
 const html=shell(kicker(c.title+" · January 1–21")+heading(headingText)+
  (confirmUrl?para(esc(confirmText))+button(confirmUrl,"Yes, send me reminders"):"")+
  para(esc(intro))+
  small("You chose")+'<p style="margin:0 0 4px;color:#eeece6;font-weight:700">'+esc(WAYS[way])+"</p>"+
  small("Your next steps")+'<ol style="padding-left:20px;margin:0 0 20px;color:'+INK+'">'+steps.map(s=>'<li style="margin:0 0 10px">'+linkify(s)+"</li>").join("")+"</ol>"+
  '<p style="margin:0 0 18px;font-size:14px;color:'+SOFT+';background:#1f1d19;border-left:2px solid '+SAND+';padding:12px 14px">'+esc(health)+"</p>"+
  '<p style="margin:0 0 16px;font:italic 16px/1.5 Georgia,serif;color:#b9b5ac">'+esc(verse)+"</p>",
  'You signed up at <a style="color:#b9b5ac" href="'+esc(c.page)+'">obey.tools/21-day-fast</a>. Didn’t sign up? Ignore this email and you won’t hear from us again. <a style="color:#b9b5ac" href="'+esc(stopUrl)+'">Stop emails</a>.');
 const text=headingText+"\n\n"+(confirmUrl?confirmText+"\n"+confirmUrl+"\n\n":"")+intro+"\n\n"+"You chose: "+WAYS[way]+"\n\nYour next steps:\n"+steps.map((s,i)=>(i+1)+". "+s).join("\n")+"\n\n"+health+"\n\n"+verse+"\n\nStop emails: "+stopUrl;
 return {subject:confirmUrl?"Confirm your email for "+c.title:c.title+": your fast guide",html,text};
}
async function signup(req:Request){
 if(Number(req.headers.get("content-length")||"0")>2048)return cjson({error:"Request too large"},413);
 let body:Record<string,unknown>;try{body=await req.json()}catch{return cjson({error:"Invalid request"},400)}
 const c=CAMPAIGNS[String(body.campaign||"")];
 const email=String(body.email||"").trim().toLowerCase();
 const name=String(body.name||"").replace(/[\u0000-\u001f<>]/g,"").trim().slice(0,60);
 const way=Number(body.way);
 const zip=String(body.zip||"").trim();
 if(zip&&!/^[0-9]{5}(-?[0-9]{4})?$/.test(zip))return cjson({error:"Please enter a 5-digit ZIP code, or leave it empty."},400);
 if(!c||email.length>254||!emailCheck.test(email)||!name||![1,2].includes(way))return cjson({error:"Please enter your first name and a valid email."},400);
 const ip=(req.headers.get("cf-connecting-ip")||req.headers.get("x-real-ip")||req.headers.get("x-forwarded-for")?.split(",")[0]||"unknown").trim().slice(0,100);
 const [ipKey,emailKey]=await Promise.all([fingerprint("ip:"+ip),fingerprint("email:"+email)]);
 const a=await db.rpc("sos_signup_throttle",{p_fingerprint:"guest-ip:"+ipKey,p_limit:12,p_interval:"1 hour"});
 const b=await db.rpc("sos_signup_throttle",{p_fingerprint:"guest-email:"+emailKey,p_limit:3,p_interval:"24 hours"});
 if(a.error||b.error)return cjson({error:"Signup is unavailable right now. Please try again soon."},503);
 if(!a.data||!b.data)return cjson({error:"Too many tries. Please try again later."},429);
 const {data:prior}=await db.from("follow_circle_guests").select("id,status").eq("circle_id",c.circle).eq("email",email).maybeSingle();
 const confirmed=prior?.status==="confirmed";
 // Only the 3-digit region is kept, never the full ZIP. An empty ZIP keeps any earlier one.
 const row={circle_id:c.circle,email,first_name:name,way,requested_at:new Date().toISOString(),...(zip?{zip3:zip.slice(0,3)}:{}),
  ...(confirmed?{}:{status:"pending",confirm_token:crypto.randomUUID()})};
 const {data:g,error}=await db.from("follow_circle_guests").upsert(row,{onConflict:"circle_id,email"}).select("id,status,confirm_token,token").single();
 if(error||!g)return cjson({error:"Signup is unavailable right now. Please try again soon."},503);
 const key=await resendToken();
 if(!key)return cjson({error:"Email is unavailable right now. Please try again soon."},503);
 const confirmLink=g.confirm_token?"https://obey.tools/circle-email.html?confirm="+g.confirm_token:null;
 const m=guideEmail(c,name,way,confirmed?null:confirmLink,"https://obey.tools/circle-email.html?stop="+g.token,confirmed?confirmLink:null);
 let outcome;
 try{outcome=await deliver(db,resend({key}),{key:"circle-guide-"+g.id+"-"+(confirmed?"w"+way+"-"+Date.now().toString().slice(0,-5):g.confirm_token),flow:"signup",priority:"essential",ttlHours:48,to:email,subject:m.subject,html:m.html,text:m.text})}
 catch(e){console.error("guide email failed",e instanceof Error?e.message:"error")}
 if(outcome!=="sent"&&outcome!=="queued")return cjson({error:"We couldn’t send your email right now. Please try again soon."},503);
 return cjson({ok:true,way,confirmed:g.status==="confirmed",delayed:outcome==="queued"});
}
async function confirm(url:URL){
 const t=url.searchParams.get("token")||"";
 if(!validToken(t))return cjson({error:"This link isn’t valid."},400);
 const {data,error}=await db.from("follow_circle_guests").update({status:"confirmed",confirmed_at:new Date().toISOString()})
  .eq("confirm_token",t).eq("status","pending").select("first_name,way").maybeSingle();
 if(error)return cjson({error:"Please try again in a moment."},503);
 if(!data){
  const {data:done,error:readError}=await db.from("follow_circle_guests").select("status,first_name,way").eq("confirm_token",t).maybeSingle();
  if(readError)return cjson({error:"Please try again in a moment."},503);
  if(done?.status==="confirmed")return cjson({ok:true,name:done.first_name,way:done.way});
  if(done?.status==="stopped")return cjson({error:"You stopped these emails earlier. Sign up again on the Rise & Shine page to restart them."},410);
  return cjson({error:"This link isn’t valid."},404);
 }
 return cjson({ok:true,name:data.first_name,way:data.way});
}
async function stop(t:string){
 if(!validToken(t))return cjson({error:"This link isn’t valid."},400);
 const {data,error}=await db.rpc("follow_circle_announcements_opt_out",{p_token:t});
 if(error)return cjson({error:"Please try again in a moment."},503);
 if(!data)return cjson({error:"This link isn’t valid."},404);
 return cjson({ok:true,circle:String(data)});
}
async function lights(url:URL){
 const c=CAMPAIGNS[url.searchParams.get("campaign")||""];
 if(!c)return cjson({error:"Unknown campaign"},404);
 const {data,error}=await db.rpc("follow_circle_campaign_lights",{p_circle:c.circle});
 if(error||!data)return cjson({error:"Unavailable"},503);
 const lit:[number,number][]=[];
 for(const [z,n] of Object.entries((data.regions||{}) as Record<string,number>))if(z in ZIP3_DOT)lit.push([ZIP3_DOT[z],n]);
 const {count:signupCount,error:countError}=await db.from("follow_circle_guests")
  .select("id",{count:"exact",head:true}).eq("circle_id",c.circle).in("status",["pending","confirmed"]);
 if(countError)console.error("Campaign signup count unavailable",countError.code);
 return Response.json({count:data.count||0,lights:lit,...(signupCount===null||countError?{}:{signupCount})},{headers:{"Cache-Control":"public, max-age=120",...cors}});
}
// POST /preview {to, slugs?}: send sample emails to one address. Same secret as the cron.
async function preview(req:Request){
 const {data:runtime}=await db.from("sos_email_runtime").select("cron_secret").eq("singleton",true).single();
 if(!runtime||!constantEqual(req.headers.get("x-sos-cron-secret")||"",runtime.cron_secret))return json({error:"Forbidden"},403);
 const body=await req.json().catch(()=>({}));
 const to=String(body.to||"").trim().toLowerCase();
 if(!emailCheck.test(to))return json({error:"Bad address"},400);
 const key=await resendToken();if(!key)return json({error:"Sender credentials not configured"},503);
 const c=CAMPAIGNS.fast21,demo="00000000-0000-4000-8000-000000000000",out:{subject:string;html:string;text:string}[]=[];
 out.push(guideEmail(c,"Friend",2,"https://obey.tools/circle-email.html?confirm="+demo,"https://obey.tools/circle-email.html?stop="+demo));
 const slugs=Array.isArray(body.slugs)?body.slugs.map(String).slice(0,10):[];
 if(slugs.length){
  const {data:rows}=await db.from("follow_circle_announcements").select("slug,subject,body,button_label,button_url").eq("circle_id",c.circle).in("slug",slugs);
  for(const r of rows||[]){const m=render({announcement_id:"preview",recipient:"g:preview",email:to,display_name:"Friend",circle_id:c.circle,circle_name:"Follow & Fish 2027",subject:r.subject,body:r.body,button_label:r.button_label,button_url:r.button_url,token:demo});out.push({subject:r.subject,html:m.html,text:m.text})}
 }
 let sent=0;const call=resend({key});
 for(const m of out){if(await deliver(db,call,{key:"preview-"+crypto.randomUUID(),flow:"preview",priority:"bulk",ttlHours:1,to,subject:"[Preview] "+m.subject,html:m.html,text:m.text})==="sent")sent++}
 return json({ok:true,sent,of:out.length});
}
const toSite=(q:string)=>new Response(null,{status:302,headers:{"Location":"https://obey.tools/circle-email.html?"+q,"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});

Deno.serve(async req=>{
 try{
  const url=new URL(req.url),p=url.pathname;
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(p.endsWith("/signup")&&req.method==="POST")return await signup(req);
  if(p.endsWith("/lights")&&req.method==="GET")return await lights(url);
  if(p.endsWith("/confirm")){
   const t=url.searchParams.get("token")||"";
   if(req.method==="GET")return toSite("confirm="+encodeURIComponent(t));
   if(req.method==="POST")return await confirm(url);
  }
  if(p.endsWith("/stop")&&req.method==="POST")return await stop(url.searchParams.get("token")||"");
  if(p.endsWith("/opt-out")){
   const t=url.searchParams.get("t")||"";
   if(req.method==="GET")return toSite("stop="+encodeURIComponent(t));
   if(req.method==="POST")return await stop(t);
  }
  if(req.method==="POST"&&p.endsWith("/preview"))return await preview(req);
  if(req.method==="POST"&&p.endsWith("/follow-circle-announcements"))return await dispatch(req);
  return json({error:"Not found"},404);
 }catch(e){console.error("announcements exception",e instanceof Error?e.message:"unknown");return json({error:"Internal error"},500)}
});
