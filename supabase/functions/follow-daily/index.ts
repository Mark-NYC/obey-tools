// Follow Daily email sign-up and preferences. daily-sos-delivery still sends the
// readings and still serves the older sign-up form in installed apps.
// POST /subscribe {email,track,timezone,sendHour}: sends the one-click confirmation
// POST /confirm?token=: starts the emails
// GET  /manage?token=: preferences. POST {status} or {track} changes them
import {createClient} from "npm:@supabase/supabase-js@2.110.6";
import {resend,resendKey} from "../_shared/resend.ts";
import {deliver} from "../_shared/deliver.ts";
const url=Deno.env.get("SUPABASE_URL")||"";
const keys=JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")||"{}");
const db=createClient(url,keys.default||Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",{auth:{persistSession:false,autoRefreshToken:false}});
// Any origin: the iOS app's pages load from capacitor://localhost. No cookies are used.
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"content-type"};
const json=(d:unknown,status=200)=>Response.json(d,{status,headers:{"Cache-Control":"no-store",...cors}});
const TOKEN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function print(input:string){
 // Same salt as daily-sos-delivery, so both forms share one limit.
 const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode((url||"daily-sos")+":"+input));
 return Array.from(new Uint8Array(b)).map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function subscribe(req:Request){
 if(Number(req.headers.get("content-length")||"0")>4096)return json({error:"Request too large"},413);
 const body=await req.json().catch(()=>null);
 if(!body)return json({error:"Invalid request"},400);
 const email=String(body.email||"").trim().toLowerCase(),tz=String(body.timezone||""),hour=Number(body.sendHour),track=body.track==="own"?"own":"together";
 if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||tz.length>80||!Number.isInteger(hour)||hour<0||hour>23)return json({error:"Invalid preferences"},400);
 const {data:zone}=await db.rpc("sos_valid_timezone",{p_timezone:tz});
 if(!zone)return json({error:"Choose a valid time zone"},400);
 const {data:rt}=await db.from("sos_email_runtime").select("enabled").eq("singleton",true).single();
 const key=rt?.enabled&&await resendKey(db);
 if(!key)return json({error:"Signup temporarily unavailable"},503);
 const ip=(req.headers.get("cf-connecting-ip")||req.headers.get("x-real-ip")||req.headers.get("x-forwarded-for")?.split(",")[0]||"unknown").trim().slice(0,100);
 const a=await db.rpc("sos_signup_throttle",{p_fingerprint:"ip:"+await print("ip:"+ip),p_limit:12,p_interval:"1 hour"});
 const b=await db.rpc("sos_signup_throttle",{p_fingerprint:"email:"+await print("email:"+email),p_limit:3,p_interval:"24 hours"});
 if(a.error||b.error)return json({error:"Signup temporarily unavailable"},503);
 if(!a.data||!b.data)return json({error:"Too many requests. Try again later."},429);
 const {data:p,error}=await db.from("sos_email_pending").upsert({email,timezone:tz,send_hour:hour,track,confirmation_token:crypto.randomUUID(),
  expires_at:new Date(Date.now()+24*3600e3).toISOString(),requested_at:new Date().toISOString(),attempts:1},{onConflict:"email"}).select("confirmation_token").single();
 if(error||!p)return json({error:"Could not prepare confirmation"},503);
 const link="https://obey.tools/follow-daily-confirm.html?token="+p.confirmation_token;
 const what=track==="together"?"You’ll get the same passage as everyone else, each morning at 7:00 AM Eastern.":"You’ll start at Day 1 tomorrow, at the time you chose.";
 const ignore="If you didn’t ask for this, ignore this email.";
 const html='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div style="max-width:540px;margin:auto;padding:28px;color:#19372a;font-family:Arial,sans-serif"><strong>OBEY.TOOLS</strong>'+
  '<h1 style="font:700 29px Georgia,serif">Confirm your Follow Daily emails</h1><p style="font-size:16px;line-height:1.6">'+what+'</p>'+
  '<p><a href="'+link+'" style="display:inline-block;background:#00a468;color:#fff;text-decoration:none;border-radius:4px;padding:14px 22px;font-weight:700">Confirm Daily Emails</a></p>'+
  '<p style="font-size:13px;color:#68746c">'+ignore+'</p></div>';
 const sent=await deliver(db,resend({key}),{key:"follow-daily-confirm-"+p.confirmation_token,flow:"follow-daily-confirm",priority:"essential",ttlHours:20,to:email,
  subject:"Confirm your Follow Daily emails",html,text:what+"\n\nConfirm: "+link+"\n\n"+ignore});
 return sent==="sent"||sent==="queued"?json({ok:true}):json({error:"Could not send confirmation right now"},503);
}
Deno.serve(async req=>{
 try{
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  const u=new URL(req.url),action=u.pathname.split("/").at(-1),token=u.searchParams.get("token")||"";
  if(action==="subscribe"&&req.method==="POST")return await subscribe(req);
  if(action!=="confirm"&&action!=="manage")return json({error:"Not found"},404);
  if(!TOKEN.test(token))return json({error:"Invalid link"},400);
  if(action==="confirm"){
   if(req.method!=="POST")return json({error:"Method not allowed"},405);
   const {data,error}=await db.rpc("follow_daily_confirm",{p_token:token});
   if(error)return json({error:"Unable to confirm right now."},503);
   return data?json({ok:true,...data}):json({error:"This link has expired or has already been used. Please sign up again."},410);
  }
  const change:Record<string,string>={};
  if(req.method==="POST"){
   const body=await req.json().catch(()=>({}));
   if(["own","together"].includes(body.track))change.p_track=body.track;
   else if(["active","paused","stopped"].includes(body.status))change.p_status=body.status;
   else return json({error:"Invalid preference"},400);
  }else if(req.method!=="GET")return json({error:"Method not allowed"},405);
  const {data,error}=await db.rpc("follow_daily_manage",{p_token:token,...change});
  if(error)return json({error:"Could not save preference."},503);
  if(!data)return json({error:"This management link is no longer available."},404);
  return data.error?json({error:data.error},409):json({ok:true,...data});
 }catch(e){console.error("follow-daily",e instanceof Error?e.message:"unknown");return json({error:"Something went wrong. Please try again."},500)}
});
