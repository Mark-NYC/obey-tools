import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
const source=await readFile(new URL('../supabase/functions/community-avatar-import/index.ts',import.meta.url),'utf8');
let handler,user,requests=[],responder;
globalThis.Deno={env:{get:()=> 'fixture'},serve:fn=>{handler=fn}};
globalThis.__testClient=()=>({auth:{getUser:async token=>token==='accepted'?{data:{user}}:{data:{user:null},error:true}}});
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{requests.push(String(url));assert.equal(options.redirect,'manual');return responder(url)};
const js=stripTypeScriptTypes(source,{mode:'strip'}).replace(/import \{createClient\} from "[^"]+";/,'const createClient=globalThis.__testClient;');
await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
function req(source,token='accepted',origin='https://obey.tools'){return new Request('https://fixture.invalid',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({source})})}
const fixture={email:'Test@Example.invalid',email_confirmed_at:'2026-12-30',identities:[{provider:'google',identity_data:{picture:'https://lh3.googleusercontent.com/photo'}}]};
function reset(){user=structuredClone(fixture);requests=[];responder=()=>new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/jpeg'}})}
test('missing/invalid auth, unknown origins and unsupported source do not contact third parties',async()=>{
  reset();assert.equal((await handler(req('google','wrong'))).status,401);
  assert.equal((await handler(req('google','accepted','https://bad.invalid'))).status,403);
  assert.equal((await handler(req('arbitrary'))).status,400);
  assert.equal(requests.length,0);
});
test('Google imports only the authenticated identity photo and never accepts arbitrary redirect',async()=>{
  reset();assert.equal((await handler(req('google'))).status,200);assert.deepEqual(requests,['https://lh3.googleusercontent.com/photo']);
  reset();user.identities[0].identity_data.picture='https://evil.invalid/';assert.equal((await handler(req('google'))).status,400);assert.equal(requests.length,0);
  reset();responder=()=>new Response(null,{status:302,headers:{location:'https://evil.invalid/'}});assert.equal((await handler(req('google'))).status,400);assert.equal(requests.length,1);
});
test('Gravatar uses only hash of verified caller email',async()=>{
  reset();assert.equal((await handler(req('gravatar'))).status,200);assert.match(requests[0],/^https:\/\/gravatar.com\/avatar\/[a-f0-9]{64}\?s=256&d=404$/);assert.equal(requests[0].includes('Test'),false);
  reset();user.email_confirmed_at=null;assert.equal((await handler(req('gravatar'))).status,400);assert.equal(requests.length,0);
});
test('non-raster and oversize provider responses are rejected',async()=>{
  reset();responder=()=>new Response('<svg/>',{headers:{'Content-Type':'image/svg+xml'}});assert.equal((await handler(req('google'))).status,422);
  reset();responder=()=>new Response(new Uint8Array(1024*1024+1),{headers:{'Content-Type':'image/jpeg'}});assert.equal((await handler(req('google'))).status,422);
});
test.after(()=>{globalThis.fetch=originalFetch;delete globalThis.Deno;delete globalThis.__testClient});
