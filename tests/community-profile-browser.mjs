// Run with Playwright (or playwright-core + CHROMIUM_PATH).
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const stub=`
export const SUPABASE_URL=location.origin;
export const SUPABASE_ANON_KEY='test-public';
const user={id:'owner',email:'fixture@example.invalid',user_metadata:{full_name:'Sample Person'},identities:[{provider:'google'}]};
export const supabase={
 auth:{onAuthStateChange(callback){queueMicrotask(()=>callback('INITIAL_SESSION',{user}));return {}},getSession:async()=>({data:{session:{user,access_token:'fixture-token'}}})},
 from(name){if(name!=='community_avatars')throw Error('unexpected table');
  return {select(){return {eq(){return {maybeSingle:async()=>({data:JSON.parse(sessionStorage.getItem('fixture-photo')||'null')})}}}},
   upsert:async row=>{sessionStorage.setItem('fixture-photo',JSON.stringify(row));return {}},
   delete(){return {eq:async()=>{sessionStorage.removeItem('fixture-photo');return {}}}}}
 }
};
`;
const root=resolve(new URL('..',import.meta.url).pathname);
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/supabase.js'){res.setHeader('Content-Type','text/javascript');res.end(stub);return}
 if(path==='/auth/v1/settings'){res.setHeader('Content-Type','application/json');res.end('{"external":{"google":true}}');return}
 if(path==='/functions/v1/community-avatar-import'){res.setHeader('Content-Type','application/json');res.statusCode=404;res.end('{"error":"Fixture provider has no photo."}');return}
 try{const file=resolve(root,'.'+path);if(!file.startsWith(root+'/'))throw Error();const data=await readFile(file);
 res.setHeader('Content-Type',extname(path)==='.js'?'text/javascript':extname(path)==='.html'?'text/html; charset=utf-8':'application/octet-stream');res.end(data)}
 catch{res.statusCode=404;res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errs=[];page.on('pageerror',e=>errs.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/my-profile.html');
 await page.locator('#editor').waitFor({state:'visible'});
 await page.waitForFunction(()=>!document.querySelector('#import-gravatar').disabled);
 assert.equal(await page.locator('#share').isChecked(),false);
 assert.equal(await page.locator('#preview').textContent(),'SP');
 await page.locator('#import-gravatar').click();
 await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Fixture provider'));
 const base64=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=400;c.height=400;const ctx=c.getContext('2d');ctx.fillStyle='#a26942';ctx.fillRect(0,0,400,400);return c.toDataURL('image/png').split(',')[1]});
 await page.locator('#upload').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(base64,'base64')});
 await page.waitForFunction(()=>!document.querySelector('#save').disabled);
 await page.locator('#save').click();
 await page.waitForFunction(()=>document.querySelector('#notice').textContent==='Profile photo saved.');
 let row=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-photo')));
 assert.match(row.image_data,/^data:image\/jpeg;base64,\/9j\//);assert.equal(row.share_in_circles,false);assert.ok(row.image_data.length<88000);
 await page.locator('#share').check();await page.locator('#save').click();
 await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('fixture-photo')).share_in_circles===true);
 await page.reload();await page.waitForFunction(()=>document.querySelector('#share').checked===true);
 await page.screenshot({path:'/tmp/obey-avatar-profile-mobile.png',fullPage:true});
 page.on('dialog',d=>d.accept());await page.locator('#remove').click();
 await page.waitForFunction(()=>!sessionStorage.getItem('fixture-photo'));assert.equal(await page.locator('#preview').textContent(),'SP');
 assert.deepEqual(errs,[]);
 console.log('PASS: mobile profile, private default, provider failure, upload, save, share, reload, remove');
}finally{await browser.close();server.close()}
