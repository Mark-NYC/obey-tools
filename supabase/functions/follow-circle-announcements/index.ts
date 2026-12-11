// Scheduled Circle announcements (for example the 21-day fast countdown).
// POST /follow-circle-announcements: cron only. Authenticated with the same
// database-held secret as Daily SOS delivery, and paused by the same switch
// (public.sos_email_runtime.enabled).
// GET/POST /follow-circle-announcements/opt-out?t=TOKEN: the link in every
// email. GET shows a confirm button (so link scanners change nothing); POST,
// including one-click List-Unsubscribe-Post, turns these reminders off for that
// Circle only.
import {createClient} from "npm:@supabase/supabase-js@2.110.6";

type Job={announcement_id:string;user_id:string;email:string;display_name:string;circle_id:string;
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
 const optOut=fnUrl+"/opt-out?t="+job.token;
 const paras=text.split(/\n\s*\n/).map(p=>'<p style="margin:0 0 16px">'+esc(p.trim()).replace(/\n/g,"<br>")+"</p>").join("");
 const html='<div style="font:16px/1.6 -apple-system,Segoe UI,sans-serif;color:#1c1c1e;max-width:540px;margin:auto;padding:8px">'+
  '<p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#00744a;font-weight:700;margin:0 0 16px">'+esc(job.circle_name)+"</p>"+
  paras+
  '<p style="margin:24px 0"><a style="background:#00a468;color:#fff;padding:13px 22px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block" href="'+esc(job.button_url)+'">'+esc(job.button_label)+"</a></p>"+
  '<p style="font-size:12px;color:#6b6b72;border-top:1px solid #e7e7ea;padding-top:12px">You’re getting this because you joined '+esc(job.circle_name)+' on OBEY.TOOLS. <a style="color:#6b6b72" href="'+esc(optOut)+'">Stop these reminders</a>.</p></div>';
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
    headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"circle-announce-"+job.announcement_id+"-"+job.user_id},
    body:JSON.stringify({from,to:[job.email],subject:job.subject,html:m.html,text:m.text,
     headers:{"List-Unsubscribe":"<"+m.optOut+">","List-Unsubscribe-Post":"List-Unsubscribe=One-Click"}})});
   if(!res.ok)throw Error("Resend HTTP "+res.status);
   await db.rpc("follow_circle_finish_announcement",{p_announcement:job.announcement_id,p_user:job.user_id,p_sent:true});
   sent++;
  }catch(e){
   failed++;
   await db.rpc("follow_circle_finish_announcement",{p_announcement:job.announcement_id,p_user:job.user_id,p_sent:false,p_error:e instanceof Error?e.message:String(e)});
  }
 }
 return json({ok:true,claimed:(jobs||[]).length,sent,failed});
}

function page(title:string,body:string,status=200){
 return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><div style="font:17px/1.6 -apple-system,Segoe UI,sans-serif;max-width:460px;margin:12vh auto;padding:0 20px;color:#1c1c1e"><h1 style="font-size:24px">'+esc(title)+"</h1>"+body+"</div>",
  {status,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
}
async function optOut(req:Request,url:URL){
 const t=url.searchParams.get("t")||"";
 if(!validToken(t))return page("Link not recognised","<p>This link isn’t valid. You can change Circle emails in your Circle settings on obey.tools.</p>",400);
 if(req.method==="GET")return page("Stop these reminders?",'<form method="post"><p>You’ll stay in the Circle and can still read and share there. Only these reminder emails will stop.</p><button style="font:inherit;background:#00a468;color:#fff;border:0;border-radius:10px;padding:12px 20px;cursor:pointer">Stop reminders</button></form>');
 const {data,error}=await db.rpc("follow_circle_announcements_opt_out",{p_token:t});
 if(error)return page("Something went wrong","<p>Please try again in a moment.</p>",503);
 if(!data)return page("Link not recognised","<p>This link isn’t valid. You can change Circle emails in your Circle settings on obey.tools.</p>",404);
 return page("Reminders stopped","<p>You won’t get more reminder emails from "+esc(String(data))+'. You can turn them back on in your Circle settings.</p><p><a href="https://obey.tools/follow-circles.html">Open your Circles</a></p>');
}

Deno.serve(async req=>{
 try{
  const url=new URL(req.url);
  if(url.pathname.endsWith("/opt-out")&&(req.method==="GET"||req.method==="POST"))return await optOut(req,url);
  if(req.method==="POST"&&url.pathname.endsWith("/follow-circle-announcements"))return await dispatch(req);
  return json({error:"Not found"},404);
 }catch(e){console.error("announcements exception",e instanceof Error?e.message:"unknown");return json({error:"Internal error"},500)}
});
