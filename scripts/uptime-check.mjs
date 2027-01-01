// Is sign-in and the database answering? Runs outside Supabase (GitHub Actions),
// because Supabase can't report its own outage. Uses only the public browser key,
// reads no data and never restarts anything.
// Down twice in a row: opens a GitHub issue, which GitHub emails to the owner.
// Back up: comments once and closes it. An open issue means "already told".
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'

export const TITLE='obey.tools sign-in is down'
// The database refuses this read to visitors (42501). That refusal comes from the
// database itself, so it proves the database is answering, at almost no cost.
export async function probe({url,key,fetch:f=fetch,timeout=15000}){
 const ask=async(path,good)=>{
  const t=Date.now()
  try{const r=await f(url+path,{headers:{apikey:key},signal:AbortSignal.timeout(timeout)}),body=await r.text()
   return good(r.status,body)?null:`answered ${r.status}`}
  catch{return `no answer after ${Math.round((Date.now()-t)/1000)} seconds`}
 }
 const [auth,db]=await Promise.all([
  ask('/auth/v1/health',s=>s===200),
  ask('/rest/v1/follow_circles?select=id&limit=1',(s,b)=>s===200||b.includes('"42501"'))])
 return [auth&&'Sign-in: '+auth,db&&'Database: '+db].filter(Boolean)
}
export async function run({check,issues,owner,wait=180000,sleep=ms=>new Promise(r=>setTimeout(r,ms)),test=false}){
 if(test){await issues.close(await issues.open('Test: obey.tools down alert',`@${owner} this is only a test. Nothing is wrong.`),'Test finished.');return 'test sent'}
 let bad=await check()
 if(bad.length){await sleep(wait);bad=await check()} // one blip is not an outage
 const known=await issues.find()
 if(bad.length){
  if(known)return 'still down, already told'
  await issues.open(TITLE,`@${owner} obey.tools failed two checks in a row.\n\n- ${bad.join('\n- ')}\n\nTo fix it, open Supabase → project settings → **Restart project**. This issue closes by itself when the site is back.`)
  return 'down, told the owner'
 }
 if(known){await issues.close(known,`@${owner} obey.tools is answering again.`);return 'back up, told the owner'}
 return 'up'
}
export function github({repo,token,owner,fetch:f=fetch}){
 const call=async(method,path,body)=>{
  const r=await f(`https://api.github.com/repos/${repo}/issues${path}`,{method,headers:{authorization:`Bearer ${token}`,accept:'application/vnd.github+json'},body:body&&JSON.stringify(body)})
  if(!r.ok)throw Error(`GitHub ${method} ${r.status}`);return r.json()
 }
 return {
  // Only issues this check opened itself: anyone can open one with the same title.
  find:async()=>(await call('GET','?state=open&creator=github-actions%5Bbot%5D&per_page=100')).find(i=>i.title===TITLE)?.number,
  open:async(title,body)=>(await call('POST','',{title,body,assignees:[owner]})).number,
  close:async(n,body)=>{await call('POST',`/${n}/comments`,{body});await call('PATCH',`/${n}`,{state:'closed'})}
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const js=fs.readFileSync(new URL('../supabase.js',import.meta.url),'utf8')
 const url=js.match(/https:\/\/[a-z]+\.supabase\.co/)?.[0],key=js.match(/eyJ[\w.-]+|sb_publishable_[\w-]+/)?.[0]
 if(!url||!key)throw Error('Site address or public key not found in supabase.js')
 const check=()=>probe({url,key})
 if(process.env.DRY_RUN){const bad=await check();console.log(bad.length?bad.join('; '):'up')}
 else{const owner=process.env.GITHUB_REPOSITORY_OWNER
  console.log(await run({check,owner,test:process.env.TEST_ALERT==='true',issues:github({repo:process.env.GITHUB_REPOSITORY,token:process.env.GITHUB_TOKEN,owner})}))}
}
