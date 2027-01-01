// The email platform's worker. Cron only, same secret and master switch as Daily SOS.
// POST /email-ops         send due broadcasts, sync contacts hourly, drain the queue
// POST /email-ops/probe   read-only: what this Resend key can do, and plan limits
// POST /email-ops/sync    sync contacts now
// POST /email-ops/test    {to, key}: send one planned broadcast to one test address only
// POST /email-ops/inspect {id}: how a test broadcast was rendered (checks only, no content)
import {createClient} from "npm:@supabase/supabase-js@2.110.6";
import {resend,resendKey,type Call} from "../_shared/resend.ts";
import {drain,FROM} from "../_shared/deliver.ts";
import {announcementTemplate,cleanName,loadText,readingTemplate,sendDue,setup,sync} from "../_shared/broadcast.ts";
const env=(k:string)=>Deno.env.get(k)||"";
const keys=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}");
const db=createClient(env("SUPABASE_URL"),keys.default||env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
function same(a:string,b:string){if(!a||a.length<32||a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0}

async function usage(call:Call){
 const r=await call("GET","/usage");
 if(r.ok&&r.data?.emails?.daily)await db.from("email_runtime").update({provider_usage:r.data,provider_checked_at:new Date().toISOString()}).eq("singleton",true);
 return r.ok?"ok":r.message;
}
async function probe(call:Call){
 const out:Record<string,unknown>={};
 for(const p of ["/segments","/contacts","/broadcasts","/contact-properties","/usage"]){
  const r=await call("GET",p);
  out[p]=r.ok?p==="/usage"?r.data:{ok:true,count:r.data?.data?.length,names:p==="/contacts"?undefined:r.data?.data?.map((x:any)=>x.name||x.key)}:{ok:false,error:r.message};
 }
 return out;
}
// Resend's free plan allows three segments: our two audiences and its default "General".
// Tests borrow that one, and stop if anyone else is ever put in it.
const TEST="General";
async function test(call:Call,body:any){
 const to=String(body.to||"").trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))throw Error("Bad address");
 const {data:b}=await db.from("email_broadcasts").select("key,announcement_id,day_no").eq("key",String(body.key||"")).maybeSingle();
 if(!b)throw Error("Unknown broadcast key");
 await setup(db,call);
 const segs=await call("GET","/segments");if(!segs.ok)throw Error(segs.message);
 let id=segs.data.data.find((s:any)=>s.name===TEST)?.id;
 if(!id){const s=await call("POST","/segments",{name:TEST});if(!s.ok)throw Error(s.message);id=s.data.id}
 const members=await call("GET","/segments/"+id+"/contacts?limit=100");if(!members.ok)throw Error(members.message);
 if(members.data.data.some((c:any)=>c.email.toLowerCase()!==to))throw Error("The General segment holds other people, so no test was sent");
 const found=await call("GET","/contacts/"+encodeURIComponent(to));
 if(!found.ok){
  if(found.status!==404)throw Error(found.message);
  const r=await call("POST","/contacts",{email:to,first_name:cleanName(body.name||"Test"),properties:{rs_stop:crypto.randomUUID(),rs_read:crypto.randomUUID()},segments:[{id}]});if(!r.ok)throw Error(r.message);
 }else{const r=await call("POST","/contacts/"+encodeURIComponent(to)+"/segments/"+id,undefined,{retry:true});if(!r.ok&&r.status!==409)throw Error(r.message)}
 const check=await call("GET","/segments/"+id+"/contacts?limit=100");
 if(!check.ok||check.data.data.length!==1||check.data.data[0].email.toLowerCase()!==to)throw Error("Test segment must hold only the test address");
 const {data:a}=b.announcement_id?await db.from("follow_circle_announcements").select("circle_id,subject,body,button_label,button_url").eq("id",b.announcement_id).single():{data:null};
 if(!a&&b.day_no>21)await loadText();
 const t=a?announcementTemplate(a):readingTemplate(b.day_no);
 const made=await call("POST","/broadcasts",{name:"test-"+b.key,segment_id:id,from:FROM,subject:"[Test] "+t.subject,html:t.html,text:t.text});if(!made.ok)throw Error(made.message);
 const sent=await call("POST","/broadcasts/"+made.data.id+"/send",{});if(!sent.ok)throw Error(sent.message);
 return {id:made.data.id};
}
async function inspect(call:Call,id:string){
 if(!/^[0-9a-f-]{36}$/i.test(id))throw Error("Bad id");
 const b=await call("GET","/broadcasts/"+id);if(!b.ok)throw Error(b.message);
 const out:Record<string,unknown>={status:b.data.status,sent_at:b.data.sent_at};
 for(const type of ["sent","delivered","bounced"]){const r=await call("GET","/broadcasts/"+id+"/recipients?type="+type);out[type]=r.ok?r.data.data?.length:r.message;
  const mail=type==="sent"&&r.ok&&r.data.data?.[0]?.id;
  if(mail){const m=await call("GET","/emails/"+mail);const h=m.ok?String(m.data.html||""):"";
   out.rendered=m.ok&&h?{leftoverTags:/\{\{\{/.test(h),name:!/Hi friend|, friend/.test(h),stopLink:/stop=[0-9a-f-]{36}/.test(h),links:[...h.matchAll(/href="(https:\/\/[^/"]+)/g)].map(x=>x[1])}:m.ok?"no html returned":m.message}}
 return out;
}
async function run(call:Call,on:boolean){
 const {data:rt}=await db.from("email_runtime").select("last_run_at").eq("singleton",true).single();
 const out:Record<string,unknown>={usage:await usage(call)};
 const hourly=!rt?.last_run_at||Date.now()-Date.parse(rt.last_run_at)>55*60e3;
 out.planned=(await db.rpc("email_plan_broadcasts")).data;
 const broadcasts=[];
 for(let i=0;i<2;i++){const b=await sendDue(db,call);if(!b)break;broadcasts.push(b);if("error" in b)break}
 out.broadcasts=broadcasts;
 // One-to-one mail goes out even if Resend's contact side is having trouble.
 out.queue=await drain(db,call).catch(e=>String(e));
 if(on&&(hourly||broadcasts.length))out.sync=await sync(db,call).catch(e=>e instanceof Error?e.message:"sync failed");
 await db.from("email_runtime").update({last_run:out,...(hourly?{last_run_at:new Date().toISOString()}:{})}).eq("singleton",true);
 return out;
}
Deno.serve(async req=>{
 try{
  if(req.method!=="POST")return Response.json({error:"Not found"},{status:404});
  const {data:rt}=await db.from("sos_email_runtime").select("enabled,cron_secret").eq("singleton",true).single();
  if(!rt||!same(req.headers.get("x-sos-cron-secret")||"",rt.cron_secret))return Response.json({error:"Forbidden"},{status:403});
  const key=await resendKey(db);if(!key)return Response.json({error:"Sender not configured"},{status:503});
  const call=resend({key}),action=new URL(req.url).pathname.split("/").at(-1);
  const body=await req.json().catch(()=>({}));
  if(action==="probe")return Response.json(await probe(call));
  if(!rt.enabled)return Response.json({ok:true,enabled:false});
  if(action==="sync")return Response.json(await sync(db,call));
  if(action==="test")return Response.json(await test(call,body));
  if(action==="inspect")return Response.json(await inspect(call,String(body.id||"")));
  if(action!=="email-ops")return Response.json({error:"Not found"},{status:404});
  const {data:er}=await db.from("email_runtime").select("broadcasts_enabled").eq("singleton",true).single();
  return Response.json(await run(call,!!er?.broadcasts_enabled));
 }catch(e){const m=e instanceof Error?e.message:"unknown";console.error("email-ops",m);return Response.json({error:m.slice(0,300)},{status:500})}
});
