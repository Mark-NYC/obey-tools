// Sends due Circle notifications to phones and computers that opted in (Web Push).
// Called by the database trigger follow_circle_wake_push. No email, no third-party
// account, no cost per message. verify_jwt=false: it checks its own secret.
// POST ?setup=1 creates the signing keys once and sends nothing.
import {createClient} from "npm:@supabase/supabase-js@2.110.6";
import webpush from "npm:web-push@3.6.7";
import {pushMessage,type Due} from "./message.ts";
const env=(k:string)=>Deno.env.get(k)||"";
const keys=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}");
const db=createClient(env("SUPABASE_URL"),keys.default||env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
function same(a:string,b:string){if(a.length<32||a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0}
async function runtime(){
 const read=async()=>{const {data,error}=await db.from("circle_push_runtime").select("secret,public_key,private_key").eq("singleton",true).single();if(error)throw Error("Runtime unavailable");return data};
 const rt=await read();if(rt.public_key)return rt;
 const k=webpush.generateVAPIDKeys();
 // Two first runs at once: only one pair is kept.
 await db.from("circle_push_runtime").update({public_key:k.publicKey,private_key:k.privateKey}).eq("singleton",true).is("public_key",null);
 return await read();
}
async function send(d:Due,vapid:{publicKey:string;privateKey:string}){
 const r=webpush.generateRequestDetails({endpoint:d.endpoint,keys:{p256dh:d.p256dh,auth:d.auth}},JSON.stringify(pushMessage(d)),
  {TTL:43200,urgency:"normal",vapidDetails:{subject:"https://obey.tools",...vapid}});
 const res=await fetch(r.endpoint,{method:"POST",headers:r.headers as Record<string,string>,body:r.body as unknown as BodyInit,signal:AbortSignal.timeout(8000),redirect:"error"});
 await res.body?.cancel();
 // Turned off or uninstalled: forget it.
 if(res.status===404||res.status===410){await db.from("push_subscriptions").delete().eq("endpoint",d.endpoint);return "gone"}
 if(!res.ok)throw Error("Push service HTTP "+res.status);
 return "sent";
}
Deno.serve(async req=>{
 try{
  if(req.method!=="POST")return new Response("Not found",{status:404});
  const given=req.headers.get("x-circle-push-secret")||"";
  const {data:check}=await db.from("circle_push_runtime").select("secret").eq("singleton",true).single();
  if(!check||!same(given,check.secret))return new Response("Forbidden",{status:403});
  const rt=await runtime(),out:Record<string,number>={sent:0,gone:0,failed:0};
  if(new URL(req.url).searchParams.has("setup"))return Response.json({ready:!!rt.public_key});
  const {data,error}=await db.rpc("circle_push_claim");if(error)throw Error("Queue unavailable");
  const due=(data||[]) as Due[];
  for(let i=0;i<due.length;i+=20)for(const r of await Promise.allSettled(due.slice(i,i+20).map(d=>send(d,{publicKey:rt.public_key,privateKey:rt.private_key})))){
   if(r.status==="fulfilled")out[r.value]++;else{out.failed++;console.error("push failed",r.reason instanceof Error?r.reason.message:"error")}
  }
  return Response.json(out);
 }catch(e){console.error("circle-push",e instanceof Error?e.message:"error");return Response.json({error:"Unavailable"},{status:500})}
});
