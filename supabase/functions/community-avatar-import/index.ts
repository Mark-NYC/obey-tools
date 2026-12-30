// Authenticated, single-owner avatar import. The browser explicitly requests
// one of two providers; arbitrary URLs and third-party identifiers are rejected.
import {createClient} from "npm:@supabase/supabase-js@2.110.6";
const MAX = 1024*1024;
const origins = new Set(["https://obey.tools","https://www.obey.tools"]);
const imageTypes = new Set(["image/jpeg","image/png","image/webp","image/gif"]);
function allowed(url: URL, source: string) {
  if(url.protocol!=="https:" || url.username || url.password || url.port) return false;
  return source==="google"
    ? /^lh[3-6]\.googleusercontent\.com$/.test(url.hostname)
    : /^(?:[a-z0-9-]+\.)?gravatar\.com$/.test(url.hostname);
}
function json(message:string,status:number,headers:HeadersInit) {
  return Response.json({error:message},{status,headers});
}
Deno.serve(async req=>{
  const origin=req.headers.get("origin")||"";
  const headers:Record<string,string>={"Cache-Control":"no-store","Vary":"Origin",
    "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods":"POST, OPTIONS"};
  if(origin&&!origins.has(origin))return json("Origin not allowed.",403,headers);
  if(origin)headers["Access-Control-Allow-Origin"]=origin;
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return json("Method not allowed.",405,headers);
  const token=req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if(!token)return json("Sign in first.",401,headers);
  try {
    const client=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,
      {auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error}=await client.auth.getUser(token);
    if(error||!user||user.is_anonymous)return json("Sign in first.",401,headers);
    const body=await req.json().catch(()=>null);
    const source=body?.source;
    if(source!=="google"&&source!=="gravatar")return json("Choose a supported photo source.",400,headers);
    let url: URL;
    if(source==="google"){
      const identity=user.identities?.find(i=>i.provider==="google");
      const picture=identity?.identity_data?.avatar_url||identity?.identity_data?.picture;
      if(typeof picture!=="string")return json("No Google photo is available. Connect your Google account or upload a photo.",404,headers);
      url=new URL(picture);
    } else {
      if(!user.email||!user.email_confirmed_at)return json("Confirm your account email first.",400,headers);
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
        new TextEncoder().encode(user.email.trim().toLowerCase()))),b=>b.toString(16).padStart(2,"0")).join("");
      url=new URL("https://gravatar.com/avatar/"+hash+"?s=256&d=404");
    }
    let res:Response|undefined;
    for(let hop=0;hop<3;hop++){
      if(!allowed(url,source))return json("Unsupported photo address.",400,headers);
      res=await fetch(url,{redirect:"manual",signal:AbortSignal.timeout(8000),headers:{Accept:"image/jpeg,image/png,image/webp,image/gif"}});
      if(res.status>=300&&res.status<400){
        const next=res.headers.get("location");await res.body?.cancel();
        if(!next)return json("Photo unavailable.",404,headers);url=new URL(next,url);continue;
      }
      break;
    }
    if(!res?.ok)return json("No profile photo found. You can upload one instead.",404,headers);
    const type=(res.headers.get("content-type")||"").split(";")[0].toLowerCase();
    if(!imageTypes.has(type)||Number(res.headers.get("content-length")||0)>MAX||!res.body){
      await res.body?.cancel();return json("Unsupported photo format or size.",422,headers);
    }
    const reader=res.body.getReader();let size=0;const chunks:Uint8Array[]=[];
    while(true){
      const next=await reader.read();if(next.done)break;
      size+=next.value.byteLength;
      if(size>MAX){await reader.cancel();return json("Photo too large.",422,headers)}
      chunks.push(next.value);
    }
    const bytes=new Uint8Array(size);let pos=0;for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.byteLength}
    return new Response(bytes,{headers:{...headers,"Content-Type":type,"X-Content-Type-Options":"nosniff"}});
  }catch{return json("Photo could not be imported. Try uploading one instead.",502,headers)}
});
