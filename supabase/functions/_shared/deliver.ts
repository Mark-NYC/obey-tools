// One-to-one email. Written to public.email_messages first, then sent if the
// shared allowance permits. Anything that can't go now stays queued and
// email-ops sends it later. Same key, same person: never two copies.
import type {Call} from "./resend.ts";
export const FROM="Follow Daily <daily@obey.tools>";
export type Mail={key:string;flow:string;priority:"essential"|"normal"|"bulk";to:string;subject:string;html:string;text:string;headers?:Record<string,string>;ttlHours:number};
export type Outcome="sent"|"queued"|"failed"|"expired";
export async function deliver(db:any,call:Call,m:Mail):Promise<Outcome>{
 const payload={from:FROM,to:[m.to],subject:m.subject,html:m.html,text:m.text,...(m.headers?{headers:m.headers}:{})};
 return await attempt(db,call,{idem_key:m.key,flow:m.flow,priority:m.priority,recipient:m.to,payload,expires_at:new Date(Date.now()+m.ttlHours*3600e3).toISOString()});
}
type Row={idem_key:string;flow:string;priority:string;recipient:string;payload:unknown;expires_at:string};
export async function attempt(db:any,call:Call,m:Row):Promise<Outcome>{
 const {data,error}=await db.rpc("email_reserve",{p_key:m.idem_key,p_flow:m.flow,p_priority:m.priority,p_to:m.recipient,p_payload:m.payload,p_expires:m.expires_at});
 if(error||!data?.[0])throw Error("Email ledger unavailable");
 const r=data[0];
 if(r.decision!=="send")return r.decision;
 const res=await call("POST","/emails",r.payload,{idem:m.idem_key});
 const done=res.ok?{p_id:r.id,p_result:"sent",p_provider_id:String(res.data?.id||"")}
  :{p_id:r.id,p_result:res.kind,p_error:res.message,p_retry_at:res.retryAt?.toISOString()??null};
 const saved=await db.rpc("email_finish",done);
 // If this write is lost the lease expires and the idempotency key absorbs the retry.
 if(saved.error)console.error("email_finish failed",saved.error.code);
 return res.ok?"sent":res.kind==="rejected"?"failed":"queued";
}
export async function drain(db:any,call:Call,limit=40){
 const out:Record<string,number>={sent:0,queued:0,failed:0,expired:0};
 const {data,error}=await db.rpc("email_due",{p_limit:limit});
 if(error)throw Error("Email queue unavailable");
 for(const m of data||[])out[await attempt(db,call,m)]++;
 return out;
}
