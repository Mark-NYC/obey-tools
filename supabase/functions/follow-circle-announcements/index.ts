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

// Shared look (matches obey.tools/21-day-fast): charcoal card, sand type, square sand button.
// Email apps won't load web fonts or reliably show images, so it is solid colour and system type.
const SAND="#cbb894",INK="#e6e3dc",SOFT="#c6c3bb",MUTED="#8f8b83";
const SANS="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const HEAVY="'Arial Black','Archivo Black',Arial,Helvetica,sans-serif";
const kicker=(t:string)=>'<p style="margin:0 0 14px;font:700 11px/1.4 '+SANS+';letter-spacing:.24em;text-transform:uppercase;color:'+SAND+'">'+esc(t)+"</p>";
const heading=(t:string)=>'<h1 style="margin:0 0 18px;font:900 25px/1.15 '+HEAVY+';text-transform:uppercase;letter-spacing:-.01em;color:'+SAND+'">'+esc(t)+"</h1>";
const para=(html:string)=>'<p style="margin:0 0 16px;color:'+INK+'">'+html+"</p>";
const button=(href:string,label:string)=>'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td bgcolor="'+SAND+'" style="background:'+SAND+';border-radius:2px">'+
 '<a href="'+esc(href)+'" style="display:inline-block;padding:15px 26px;font:800 13px/1 '+SANS+';letter-spacing:.16em;text-transform:uppercase;color:#16140f;text-decoration:none">'+esc(label)+"</a></td></tr></table>";
function shell(inner:string,footer:string){
 return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>'+
  '<body style="margin:0;padding:0;background:#0e0d0c" bgcolor="#0e0d0c">'+
  '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0e0d0c" style="background:#0e0d0c"><tr><td align="center" style="padding:26px 12px 34px">'+
  '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:0 4px 14px;font:900 14px/1 '+HEAVY+';letter-spacing:.06em;color:#eeece6">OBEY.TOOLS</td></tr>'+
  '<tr><td bgcolor="#161513" style="background:#161513;border:1px solid #4d4537;padding:30px 26px 14px;font:16px/1.6 '+SANS+';color:'+INK+'">'+inner+"</td></tr>"+
  '<tr><td style="padding:16px 4px 0;font:12px/1.6 '+SANS+';color:'+MUTED+'">'+footer+"</td></tr></table></td></tr></table></body></html>";
}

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
 const paras=text.split(/\n\s*\n/).map(p=>para(esc(p.trim()).replace(/\n/g,"<br>"))).join("");
 // A campaign subject such as "Rise & Shine, Day 1: we begin together" becomes the heading "Day 1: we begin together".
 const title=campaign&&job.subject.startsWith(campaign.title.replace(/ \d{4}$/,""))?job.subject.slice(campaign.title.replace(/ \d{4}$/,"").length).replace(/^[\s:,·–-]+/,""):"";
 const html=shell(kicker(label)+(title?heading(title):"")+paras+button(job.button_url,job.button_label),
  "You’re getting this because "+esc(why)+' on OBEY.TOOLS. <a style="color:#b9b5ac" href="'+esc(optOut)+'">Stop these reminders</a>.');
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
const WAYS=["","Fast as you feel led","Fast + read and respond daily"];
const cors={"Access-Control-Allow-Origin":"https://obey.tools","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Vary":"Origin"};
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
 const res=await fetch("https://api.resend.com/emails",{method:"POST",
  headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"circle-guide-"+g.id+"-"+(confirmed?"w"+way+"-"+Date.now().toString().slice(0,-5):g.confirm_token)},
  body:JSON.stringify({from,to:[email],subject:m.subject,html:m.html,text:m.text})});
 if(!res.ok){console.error("guide email failed",res.status);return cjson({error:"We couldn’t send your email right now. Please try again soon."},503)}
 return cjson({ok:true,way,confirmed:g.status==="confirmed"});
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
 let sent=0;
 for(const m of out){if(sent)await new Promise(r=>setTimeout(r,700));const res=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},
  body:JSON.stringify({from,to:[to],subject:"[Preview] "+m.subject,html:m.html,text:m.text})});if(res.ok)sent++}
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
