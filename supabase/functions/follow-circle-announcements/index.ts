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

type Job={announcement_id:string;recipient:string;email:string;display_name:string;circle_id:string;
 circle_name:string;subject:string;body:string;button_label:string;button_url:string;token:string};
const projectUrl=Deno.env.get("SUPABASE_URL")||"";
const keys=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}");
const secretKey=keys.default||Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const db=createClient(projectUrl,secretKey,{auth:{persistSession:false,autoRefreshToken:false}});
const from="Follow Daily <daily@obey.tools>";
const fnUrl=projectUrl.replace(/\/$/,"")+"/functions/v1/follow-circle-announcements";
const PER_RUN=40;

const esc=(s:string)=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
const json=(d:unknown,status=200)=>Response.json(d,{status,headers:{"Cache-Control":"no-store"}});
function constantEqual(a:string,b:string){
 if(!a||!b||a.length!==b.length)return false;
 let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0;
}
async function resendToken(){
 const t=Deno.env.get("SOS_RESEND_API_KEY")||Deno.env.get("RESEND_API_KEY")||Deno.env.get("sos_resend_api_key")||"";
 if(t)return t;
 const {data,error}=await db.rpc("sos_resend_token");
 return error?"":String(data||"");
}
const validToken=(t:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(t);

// Body is plain text written by the steward. Blank lines make paragraphs and
// {name} becomes the member's Circle name. No HTML from the database is trusted.
export function render(job:Job){
 const name=(job.display_name||"friend").trim()||"friend";
 const text=job.body.replaceAll("{name}",name);
 const optOut="https://obey.tools/circle-email.html?stop="+job.token;
 // A campaign's emails carry its name; email-only signups never joined the Circle.
 const campaign=Object.values(CAMPAIGNS).find(c=>c.circle===job.circle_id);
 const label=campaign?campaign.title:job.circle_name;
 const why=job.recipient.startsWith("g:")?"you signed up for "+label:"you joined "+job.circle_name;
 const paras=text.split(/\n\s*\n/).map(p=>'<p style="margin:0 0 16px">'+esc(p.trim()).replace(/\n/g,"<br>")+"</p>").join("");
 const html='<div style="font:16px/1.6 -apple-system,Segoe UI,sans-serif;color:#1c1c1e;max-width:540px;margin:auto;padding:8px">'+
  '<p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#a77700;font-weight:700;margin:0 0 16px">'+esc(label)+"</p>"+
  paras+
  '<p style="margin:24px 0"><a style="background:#f5b82e;color:#1a1405;padding:13px 22px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block" href="'+esc(job.button_url)+'">'+esc(job.button_label)+"</a></p>"+
  '<p style="font-size:12px;color:#6b6b72;border-top:1px solid #e7e7ea;padding-top:12px">You’re getting this because '+esc(why)+' on OBEY.TOOLS. <a style="color:#6b6b72" href="'+esc(optOut)+'">Stop these reminders</a>.</p></div>';
 const plain=text+"\n\n"+job.button_label+": "+job.button_url+"\n\nStop these reminders: "+optOut;
 return {html,text:plain,optOut};
}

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
 for(const job of (jobs||[]) as Job[]){
  try{
   const m=render(job);
   const res=await fetch("https://api.resend.com/emails",{method:"POST",
    headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"circle-announce-"+job.announcement_id+"-"+job.recipient},
    body:JSON.stringify({from,to:[job.email],subject:job.subject,html:m.html,text:m.text,
     headers:{"List-Unsubscribe":"<"+fnUrl+"/opt-out?t="+job.token+">","List-Unsubscribe-Post":"List-Unsubscribe=One-Click"}})});
   if(!res.ok)throw Error("Resend HTTP "+res.status);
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
const CAMPAIGNS:Record<string,{circle:string;invite:string;page:string;title:string}>={
 fast21:{circle:"853d179d-f43b-4e7b-b803-1d71f7b61211",
  invite:"https://obey.tools/follow-circles.html?invite=8c58288b3b8543a9b4fe158d88c24d2edae8f0741cfe429fb7042aa4b23aa1e9",
  page:"https://obey.tools/21-day-fast",title:"Rise & Shine 2027"}
};
const WAYS=["","Fast as you feel led","Fast + read and respond daily","Fast + read daily + pray together"];
const cors={"Access-Control-Allow-Origin":"https://obey.tools","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Vary":"Origin"};
const cjson=(d:unknown,status=200)=>Response.json(d,{status,headers:{"Cache-Control":"no-store",...cors}});
const emailCheck=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function fingerprint(input:string){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(projectUrl+":circle-guest:"+input));
 return Array.from(new Uint8Array(bytes)).map(b=>b.toString(16).padStart(2,"0")).join("");
}
export function guideEmail(c:{invite:string;page:string;title:string},name:string,way:number,confirmUrl:string|null,stopUrl:string){
 const steps=[
  "Ask God what He is inviting you to set aside for these 21 days: a meal, a food, social media, or something else. Write it down and tell one person."];
 if(way>=2){
  steps.push("From January 1, open Following Jesus’ Way each day and respond with SOS: Say, Obey, Share. https://obey.tools/daily-sos.html");
  steps.push("Join the Follow & Fish 2027 Circle to share what God shows you and encourage others: "+c.invite);
 }
 if(way===3)steps.push("Close the fast with us in prayer: Thursday, January 21, 7–8pm Eastern, on Google Meet. The link is shared in the Circle.");
 const intro="Thank you for saying yes. On January 1 we begin 21 days of fasting and seeking God together.";
 const health="If you plan to fast from food and are pregnant or nursing, have a medical condition, or take regular medication, talk with your doctor first.";
 const verse="“Arise, shine; for your light has come, and the LORD’s glory has risen on you.” Isaiah 60:1";
 const confirmText="Tap below so we can send you a few reminders before and during the fast.";
 const btn=(href:string,label:string)=>'<p style="margin:22px 0"><a style="background:#f5b82e;color:#1a1405;padding:14px 22px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block" href="'+esc(href)+'">'+esc(label)+"</a></p>";
 const linkify=(t:string)=>esc(t).replace(/(https:\/\/obey\.tools\/[^\s<]+)/g,'<a style="color:#00744a" href="$1">$1</a>');
 const html='<div style="font:16px/1.6 -apple-system,Segoe UI,sans-serif;color:#1c1c1e;max-width:540px;margin:auto;padding:8px">'+
  '<p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#a77700;font-weight:700;margin:0 0 6px">'+esc(c.title)+' · January 1–21</p>'+
  '<h1 style="font:700 26px/1.2 Georgia,serif;margin:0 0 16px">You’re in, '+esc(name)+'.</h1>'+
  "<p>"+esc(intro)+"</p>"+
  (confirmUrl?"<p>"+esc(confirmText)+"</p>"+btn(confirmUrl,"Yes, send me reminders"):"")+
  '<p style="margin:18px 0 6px"><strong>You chose:</strong> '+esc(WAYS[way])+"</p>"+
  '<p style="margin:12px 0 6px"><strong>Your next steps</strong></p><ol style="padding-left:20px;margin:0 0 16px">'+steps.map(s=>"<li style=\"margin:0 0 8px\">"+linkify(s)+"</li>").join("")+"</ol>"+
  '<p style="font-size:14px;color:#5a4500;background:#fff8e1;padding:12px;border-radius:10px">'+esc(health)+"</p>"+
  '<p style="font:italic 16px/1.5 Georgia,serif;color:#3a3a3c">'+esc(verse)+"</p>"+
  '<p style="font-size:12px;color:#6b6b72;border-top:1px solid #e7e7ea;padding-top:12px">You signed up at <a style="color:#6b6b72" href="'+esc(c.page)+'">obey.tools/21-day-fast</a>. Didn’t sign up? Ignore this email and you won’t hear from us again. <a style="color:#6b6b72" href="'+esc(stopUrl)+'">Stop emails</a>.</p></div>';
 const text="You’re in, "+name+".\n\n"+intro+"\n\n"+(confirmUrl?confirmText+"\n"+confirmUrl+"\n\n":"")+"You chose: "+WAYS[way]+"\n\nYour next steps:\n"+steps.map((s,i)=>(i+1)+". "+s).join("\n")+"\n\n"+health+"\n\n"+verse+"\n\nStop emails: "+stopUrl;
 return {subject:"You’re in: "+c.title+" starts January 1",html,text};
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
 if(!c||email.length>254||!emailCheck.test(email)||!name||![1,2,3].includes(way))return cjson({error:"Please enter your first name and a valid email."},400);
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
 const m=guideEmail(c,name,way,confirmed?null:"https://obey.tools/circle-email.html?confirm="+g.confirm_token,"https://obey.tools/circle-email.html?stop="+g.token);
 const res=await fetch("https://api.resend.com/emails",{method:"POST",
  headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"circle-guide-"+g.id+"-"+(confirmed?"w"+way+"-"+Date.now().toString().slice(0,-5):g.confirm_token)},
  body:JSON.stringify({from,to:[email],subject:m.subject,html:m.html,text:m.text})});
 if(!res.ok){console.error("guide email failed",res.status);return cjson({error:"We couldn’t send your email right now. Please try again soon."},503)}
 return cjson({ok:true,way});
}
async function confirm(url:URL){
 const t=url.searchParams.get("token")||"";
 if(!validToken(t))return cjson({error:"This link isn’t valid."},400);
 const {data,error}=await db.from("follow_circle_guests").update({status:"confirmed",confirmed_at:new Date().toISOString()})
  .eq("confirm_token",t).neq("status","stopped").select("first_name,way").maybeSingle();
 if(error)return cjson({error:"Please try again in a moment."},503);
 if(!data){
  const {data:done}=await db.from("follow_circle_guests").select("status").eq("confirm_token",t).maybeSingle();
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
 return Response.json({count:data.count||0,lights:lit},{headers:{"Cache-Control":"public, max-age=120",...cors}});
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
  if(req.method==="POST"&&p.endsWith("/follow-circle-announcements"))return await dispatch(req);
  return json({error:"Not found"},404);
 }catch(e){console.error("announcements exception",e instanceof Error?e.message:"unknown");return json({error:"Internal error"},500)}
});
