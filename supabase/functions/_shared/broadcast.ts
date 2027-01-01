// Keeps Resend's contact list equal to who has opted in, and sends each shared
// email once as a broadcast. The database decides who; Resend only delivers.
import type {Call,Reply} from "./resend.ts";
import {FROM} from "./deliver.ts";
import {render} from "./announcement.ts";
import {emailFor,useText} from "./fast21-email.ts";

type Person={email:string;recipient:string;first_name:string;why:string|null;read_token:string|null};
type Contact={email:string;contact_id:string|null;synced_hash:string|null;segments:string[];stop_token:string};
type Broadcast={key:string;audience:string;announcement_id:string|null;day_no:number|null;send_at:string;status:string;resend_id:string|null};
const GUEST_WHY="you signed up for Rise & Shine 2027";
export const PROPS=[{key:"rs_stop",fallback_value:"none"},{key:"rs_why",fallback_value:GUEST_WHY},{key:"rs_read",fallback_value:"none"}];
const need=(r:Reply,what:string)=>{if(!r.ok)throw Error(what+": "+r.message);return r.data};
const must=(r:{data:any;error:any},what:string)=>{if(r.error)throw Error(what+" ("+(r.error.code||"db")+")");return r.data};

// Names go into the message unescaped, so nothing that could be markup or a merge tag survives.
export const cleanName=(s:string)=>String(s||"").replace(/[<>&"{}\u0000-\u001f]/g,"").replace(/\s+/g," ").trim().slice(0,60);
const cleanWhy=(s:string|null)=>s?String(s).replace(/[<>&"{}\u0000-\u001f]/g,"").slice(0,120):GUEST_WHY;

const NAME="{{{contact.first_name|friend}}}",STOP="{{{contact.rs_stop}}}",WHY="{{{contact.rs_why}}}",READ="{{{contact.rs_read}}}",ALL="{{{RESEND_UNSUBSCRIBE_URL}}}";
// The same designs the one-to-one senders use, with merge tags in place of the
// personal parts and Resend's own unsubscribe added to the footer.
export function announcementTemplate(a:{circle_id:string;subject:string;body:string;button_label:string;button_url:string}){
 const m=render({announcement_id:"",recipient:"g:",email:"",display_name:NAME,circle_id:a.circle_id,circle_name:"",subject:a.subject,body:a.body.replace(/\{\{+|\}\}+/g,""),button_label:a.button_label,button_url:a.button_url,token:STOP});
 const html=m.html.replace("you signed up for Rise &amp; Shine 2027",WHY).replace("Stop these reminders</a>.","Stop these reminders</a> or <a style=\"color:#b9b5ac\" href=\""+ALL+"\">all group emails</a>.");
 if(!html.includes(WHY)||!html.includes(ALL)||!html.includes("stop="+STOP))throw Error("Announcement template lost a merge tag");
 return {subject:a.subject,html,text:m.text+"\nStop all group emails: "+ALL};
}
// Days 1-21 are built in. The rest of the year (580 KB) is read from the same files
// the website uses. If they can't be read the broadcast waits, then the one-to-one sender takes over.
let loaded=false;
export async function loadText(get:typeof fetch=fetch){
 if(loaded)return;
 const file=async(f:string)=>{
  const r=await get("https://obey.tools/"+f,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error("Reading text unavailable: HTTP "+r.status);
  const t=await r.text();return JSON.parse(t.slice(t.indexOf("=",t.indexOf("window."))+1,t.lastIndexOf(";")));
 };
 const [readings,books]=await Promise.all([file("daily-sos-readings.js"),file("daily-sos-scripture.js")]);
 if(readings?.length!==365||!books?.Acts)throw Error("Reading text is incomplete");
 useText(readings,books);loaded=true;
}
const CIRCLE_LINE='<p style="font:15px/1.6 Arial,Helvetica,sans-serif;text-align:center;color:#526259;margin:0 0 30px">Want to talk about it? <a href="https://obey.tools/follow-circles.html?invite=8c58288b3b8543a9b4fe158d88c24d2edae8f0741cfe429fb7042aa4b23aa1e9" style="color:#007b4e;text-decoration:underline">Follow &amp; Fish 2027</a> is reading this today too.</p>';
export function readingTemplate(day:number){
 const fast=day<=21;
 const m=emailFor(day,{delivery_id:"",sub_id:"",recipient:"",day_no:day,tz:"",unsubscribe_id:"READTOKEN"},null,fast);
 const link=' &nbsp;·&nbsp; <a href="'+ALL+'" style="color:#007b4e;text-decoration:underline">Stop all group emails</a></p>';
 let html=m.html.replaceAll("READTOKEN",READ).replace(/Unsubscribe<\/a><\/p>/,"Unsubscribe</a>"+link);
 if(!fast){const say=/(Read · Say · Obey · Share<\/p>)/;if(!say.test(html))throw Error("Reading template changed");html=html.replace(say,"$1"+CIRCLE_LINE)}
 if(!html.includes(ALL)||!html.includes((fast?"stop=":"token=")+READ))throw Error("Reading template lost a merge tag");
 return {subject:m.subject,html,text:m.text.replaceAll("READTOKEN",READ)+"\nStop all group emails: "+ALL};
}

async function list(call:Call,path:string){
 const out:any[]=[];let after="";
 for(let page=0;page<20;page++){
  const d=need(await call("GET",path+"?limit=100"+(after?"&after="+after:"")),"Listing "+path);
  out.push(...(d.data||[]));
  if(!d.has_more||!d.data?.length)return out;
  after=d.data.at(-1).id;
 }
 throw Error("Too many pages in "+path);
}
// Creates only what is missing. Segments are looked up by name, so a lost write never makes a second one.
export async function setup(db:any,call:Call){
 const audiences=must(await db.from("email_audiences").select("key,name,segment_id"),"Audiences");
 if(audiences.some((a:any)=>!a.segment_id)){
  const props=await list(call,"/contact-properties");
  for(const p of PROPS)if(!props.some(x=>x.key===p.key))need(await call("POST","/contact-properties",{...p,type:"string"}),"Creating property");
  const have=await list(call,"/segments");
  for(const a of audiences.filter((a:any)=>!a.segment_id)){
   a.segment_id=have.find(s=>s.name===a.name)?.id||need(await call("POST","/segments",{name:a.name}),"Creating segment").id;
   must(await db.from("email_audiences").update({segment_id:a.segment_id}).eq("key",a.key),"Saving segment");
  }
 }
 return audiences as {key:string;name:string;segment_id:string}[];
}
async function hash(x:unknown){
 const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(x)));
 return Array.from(new Uint8Array(b)).slice(0,12).map(v=>v.toString(16).padStart(2,"0")).join("");
}
// Unsubscribes come in first, then changes go out. Never sends unsubscribed:false.
export async function sync(db:any,call:Call,maxCalls=250){
 const audiences=await setup(db,call);
 const remote=new Map<string,any>((await list(call,"/contacts")).map(c=>[String(c.email).toLowerCase(),c]));
 const contacts=new Map<string,Contact>(must(await db.from("email_contacts").select("*").limit(5000),"Contacts").map((c:Contact)=>[c.email,c]));
 let optedOut=0;
 const known=new Set(must(await db.from("email_suppressions").select("email").limit(5000),"Suppressions").map((x:any)=>x.email));
 for(const [email,c] of remote)if(c.unsubscribed&&!known.has(email))if(must(await db.rpc("email_apply_unsubscribe",{p_email:email}),"Recording unsubscribe"))optedOut++;
 const want=new Map<string,Person&{segments:string[]}>();
 for(const a of audiences)for(const p of must(await db.rpc("email_audience_people",{p_audience:a.key}),"Audience") as Person[]){
  const w=want.get(p.email);
  if(w){w.segments.push(a.segment_id);w.read_token||=p.read_token;w.first_name||=p.first_name;w.why||=p.why}else want.set(p.email,{...p,segments:[a.segment_id]});
 }
 let calls=0,changed=0,pending=0;
 const ours=new Set(audiences.map(a=>a.segment_id));
 const save=async(email:string,row:Record<string,unknown>)=>must(await db.from("email_contacts").update({...row,updated_at:new Date().toISOString()}).eq("email",email),"Saving contact");
 // Removals first: someone who left must be out even if adding others fails.
 for(const c of contacts.values()){
  const keep=want.get(c.email)?.segments||[];
  for(const s of c.segments.filter(s=>ours.has(s)&&!keep.includes(s))){
   const r=await call("DELETE","/contacts/"+encodeURIComponent(c.email)+"/segments/"+s);calls++;
   if(!r.ok&&r.status!==404)throw Error("Removing a contact: "+r.message);
   c.segments=c.segments.filter(x=>x!==s);await save(c.email,{segments:c.segments});changed++;
  }
 }
 for(const [email,p] of want){
  if(remote.get(email)?.unsubscribed)continue; // Resend won't mail them; the one-to-one sender covers a fresh re-signup.
  if(calls>=maxCalls){pending++;continue}
  let c=contacts.get(email);
  if(!c)c=must(await db.from("email_contacts").upsert({email},{onConflict:"email"}).select("*").single(),"New contact") as Contact;
  const fields={first_name:cleanName(p.first_name)||"friend",properties:{rs_stop:c.stop_token,rs_why:cleanWhy(p.why),rs_read:p.read_token||"none"}};
  const h=await hash(fields),there=remote.has(email);
  if(!there){
   const d=need(await call("POST","/contacts",{email,...fields,segments:p.segments.map(id=>({id}))}),"Adding a contact");calls++;changed++;
   await save(email,{contact_id:d.id,synced_hash:h,segments:p.segments});continue;
  }
  if(c.synced_hash!==h){need(await call("PATCH","/contacts/"+encodeURIComponent(email),fields),"Updating a contact");calls++;changed++;await save(email,{contact_id:remote.get(email).id,synced_hash:h})}
  for(const s of p.segments.filter(s=>!c!.segments.includes(s))){
   need(await call("POST","/contacts/"+encodeURIComponent(email)+"/segments/"+s,undefined,{retry:true}),"Adding to a segment");calls++;changed++;
   c.segments=[...c.segments,s];await save(email,{segments:c.segments});
  }
 }
 return {eligible:want.size,changed,optedOut,pending,contacts:remote.size};
}

const FALLBACK_AFTER=30*60e3;
export async function sendDue(db:any,call:Call,now=()=>Date.now(),load=loadText){
 const b=must(await db.rpc("email_claim_broadcast"),"Claiming a broadcast")?.[0] as Broadcast|undefined;
 if(!b)return null;
 const set=async(row:Record<string,unknown>)=>must(await db.from("email_broadcasts").update(row).eq("key",b.key),"Saving broadcast");
 const finish=async()=>({key:b.key,sent:must(await db.rpc("email_broadcast_done",{p_key:b.key}),"Recording broadcast")});
 try{
  // An earlier run pressed send and lost the answer. Ask Resend; never press twice blind.
  if(b.status==="dispatching"){
   const live=need(await call("GET","/broadcasts/"+b.resend_id),"Checking broadcast");
   if(live.status!=="draft")return await finish();
   await set({status:"sending"});b.status="sending";
  }
  await sync(db,call);
  const audience=must(await db.from("email_audiences").select("segment_id,circle_id").eq("key",b.audience).single(),"Audience");
  const people=must(await db.rpc("email_audience_people",{p_audience:b.audience}),"Audience") as Person[];
  const wanted=new Map(people.map(p=>[p.email,p]));
  const inSegment=(await list(call,"/segments/"+audience.segment_id+"/contacts")).filter(c=>!c.unsubscribed).map(c=>String(c.email).toLowerCase());
  const strangers=inSegment.filter(e=>!wanted.has(e));
  if(strangers.length)throw Error(strangers.length+" contact(s) in the segment are not opted in");
  if(!inSegment.length){
   if(!people.length){await set({status:"cancelled",last_error:"No one is subscribed",lease_until:null});return {key:b.key,sent:0}}
   throw Error("Segment is empty but "+people.length+" people are eligible");
  }
  let t;
  if(b.announcement_id)t=announcementTemplate(must(await db.from("follow_circle_announcements").select("circle_id,subject,body,button_label,button_url").eq("id",b.announcement_id).single(),"Announcement"));
  else{if(b.day_no!>21)await load();t=readingTemplate(b.day_no!)}
  if(!b.resend_id){
   // Find a draft left by a run that died before saving its id.
   b.resend_id=(await list(call,"/broadcasts")).find(x=>x.name===b.key&&x.status==="draft")?.id
    ||need(await call("POST","/broadcasts",{name:b.key,segment_id:audience.segment_id,from:FROM,subject:t.subject,html:t.html,text:t.text}),"Creating broadcast").id;
   await set({resend_id:b.resend_id});
  }
  need(await call("PATCH","/broadcasts/"+b.resend_id,{subject:t.subject,html:t.html,text:t.text}),"Updating broadcast");
  must(await db.from("email_broadcast_recipients").delete().eq("broadcast_key",b.key),"Recipients");
  must(await db.from("email_broadcast_recipients").insert(inSegment.map(email=>({broadcast_key:b.key,email,recipient:wanted.get(email)!.recipient}))),"Recipients");
  await set({status:"dispatching",subject:t.subject});b.status="dispatching";
  const r=await call("POST","/broadcasts/"+b.resend_id+"/send",{});
  if(!r.ok){
   const live=need(await call("GET","/broadcasts/"+b.resend_id),"Checking broadcast");
   if(live.status==="draft"){await set({status:"sending"});b.status="sending";throw Error("Sending broadcast: "+r.message)}
  }
  return await finish();
 }catch(e){
  const message=(e instanceof Error?e.message:String(e)).slice(0,300);
  console.error("broadcast failed",b.key,message);
  // Not provably unsent: hold it. Otherwise, after 30 minutes, the original sender takes over.
  if(b.status!=="dispatching"&&now()-Date.parse(b.send_at)>FALLBACK_AFTER){
   if(b.resend_id){
    const gone=await call("DELETE","/broadcasts/"+b.resend_id);
    if(!gone.ok&&gone.status!==404){await set({last_error:message,lease_until:null});return {key:b.key,error:message}}
   }
   await set({status:"fallback",last_error:message,lease_until:null});return {key:b.key,fallback:true,error:message};
  }
  await set({last_error:message,lease_until:null});return {key:b.key,error:message};
 }
}
