// The only place that talks to Resend. Paces calls, waits out rate limits and
// says what kind of failure it was, so callers never guess from a status code.
export type Kind="daily_quota"|"monthly_quota"|"rate_limit"|"temporary"|"rejected";
export type Reply={ok:true;status:number;data:any}|{ok:false;status:number;kind:Kind;message:string;retryAt?:Date};
type Env={key:string;fetch?:typeof fetch;sleep?:(ms:number)=>Promise<unknown>;now?:()=>Date};

export const nextUtcDay=(d:Date)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+1,0,1));
export function classify(status:number,name:string):Kind{
 if(name==="daily_quota_exceeded")return "daily_quota";
 if(name==="monthly_quota_exceeded")return "monthly_quota";
 if(name==="rate_limit_exceeded"||status===429)return "rate_limit";
 if(status===408||status===0||status>=500||name==="concurrent_idempotent_requests")return "temporary";
 return "rejected";
}
export function resend(env:Env){
 const doFetch=env.fetch||fetch,sleep=env.sleep||((ms:number)=>new Promise(r=>setTimeout(r,ms))),now=env.now||(()=>new Date());
 let last=0;
 // retry: only for calls that are safe to repeat (reads, idempotency keys, PATCH, DELETE).
 return async function call(method:string,path:string,body?:unknown,opt:{idem?:string;retry?:boolean}={}):Promise<Reply>{
  const repeat=opt.retry??(method!=="POST"||!!opt.idem);
  for(let attempt=0;;attempt++){
   const wait=last+220-Date.now();if(wait>0)await sleep(wait);last=Date.now();
   let status=0,data:any={},headers=new Headers();
   try{
    const r=await doFetch("https://api.resend.com"+path,{method,signal:AbortSignal.timeout(15000),
     headers:{"Authorization":"Bearer "+env.key,"Content-Type":"application/json",...(opt.idem?{"Idempotency-Key":opt.idem}:{})},
     ...(body===undefined?{}:{body:JSON.stringify(body)})});
    status=r.status;headers=r.headers;data=await r.json().catch(()=>({}));
    if(r.ok)return {ok:true,status,data};
   }catch(e){data={message:e instanceof Error?e.message:"network error"}}
   const kind=classify(status,String(data?.name||""));
   const seconds=Number(headers.get("retry-after")||headers.get("ratelimit-reset")||0);
   // A rate-limited request was refused, not processed, so repeating it is always safe.
   if(attempt<3&&(kind==="rate_limit"||(kind==="temporary"&&repeat))){await sleep(Math.min(10000,Math.max(seconds*1000,500*2**attempt))+Math.random()*250);continue}
   const retryAt=kind==="daily_quota"?nextUtcDay(now()):kind==="monthly_quota"?new Date(now().getTime()+6*3600e3):kind==="rate_limit"?new Date(now().getTime()+Math.max(60,seconds)*1000):undefined;
   return {ok:false,status,kind,message:("Resend HTTP "+status+" "+(data?.name||"")+": "+(data?.message||"unknown error")).slice(0,280),retryAt};
  }
 };
}
export type Call=ReturnType<typeof resend>;
export async function resendKey(db:any){
 const k=Deno.env.get("SOS_RESEND_API_KEY")||Deno.env.get("RESEND_API_KEY")||Deno.env.get("sos_resend_api_key")||"";
 if(k)return k;
 const {data,error}=await db.rpc("sos_resend_token");return error?"":String(data||"");
}
