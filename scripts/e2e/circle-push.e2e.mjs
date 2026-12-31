// The circle-push function, run for real against a stand-in database and push
// service. The stand-in decrypts what arrives, as a phone would.
//   Needs Deno (DENO=path) and the npm package http_ece (NODE_PATH or local).
import {createRequire} from 'node:module';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const ece=createRequire(import.meta.url)('http_ece');
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),PORT=8141,FN=8000;
let failures=0;const check=(ok,label,extra)=>{console.log((ok?'PASS ':'FAIL ')+label+(ok||extra===undefined?'':' '+JSON.stringify(extra)));if(!ok)failures++};
const SECRET='s'.repeat(64),rt={secret:SECRET,public_key:null,private_key:null};
const phone=crypto.createECDH('prime256v1');phone.generateKeys();
const auth=crypto.randomBytes(16),got=[],deleted=[];let claims=0,queue=[];
const due=(name,x={})=>({user_id:'u',kind:'mention',actor:'Alice Lee',circle:'Morning Crew',circle_id:'c1',root:'r1',endpoint:`http://127.0.0.1:${PORT}/push/${name}`,p256dh:phone.getPublicKey('base64url'),auth:auth.toString('base64url'),...x});
const server=http.createServer((req,res)=>{const chunks=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{
 const body=Buffer.concat(chunks),u=new URL(req.url,'http://x'),json=(o,s=200)=>{res.writeHead(s,{'content-type':'application/json'});res.end(o===undefined?'':JSON.stringify(o))};
 if(u.pathname==='/rest/v1/circle_push_runtime'){if(req.method==='PATCH'){if(!rt.public_key)Object.assign(rt,JSON.parse(body));return json(undefined,204)}return json(rt)}
 if(u.pathname==='/rest/v1/rpc/circle_push_claim'){claims++;const q=queue;queue=[];return json(q)}
 if(u.pathname==='/rest/v1/push_subscriptions'&&req.method==='DELETE'){deleted.push(u.searchParams.get('endpoint'));return json(undefined,204)}
 if(u.pathname.startsWith('/push/')){const n=u.pathname.slice(6);got.push({n,headers:req.headers,body});return json(undefined,n==='gone'?410:n==='busy'?500:201)}
 json({message:'unexpected '+u.pathname},500)})});
await new Promise(r=>server.listen(PORT,'127.0.0.1',r));
const fn=spawn(process.env.DENO||'deno',['run','--no-lock','--node-modules-dir=none','--allow-net','--allow-env','--allow-read','--allow-sys',path.join(ROOT,'supabase/functions/circle-push/index.ts')],{env:{...process.env,SUPABASE_URL:`http://127.0.0.1:${PORT}`,SUPABASE_SERVICE_ROLE_KEY:'test',NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1'},stdio:['ignore','pipe','pipe']});
let log='';fn.stdout.on('data',d=>log+=d);fn.stderr.on('data',d=>log+=d);
const call=(q='',secret=SECRET,method='POST')=>fetch(`http://127.0.0.1:${FN}/${q}`,{method,headers:{'x-circle-push-secret':secret}});
try{
 for(let i=0;;i++){try{await call('','x');break}catch{if(i>240)throw Error('Function did not start: '+log.slice(-600));await new Promise(r=>setTimeout(r,250))}}
 check((await call('','wrong')).status===403&&(await call('','')).status===403&&claims===0,'Refuses anyone without the secret');
 const setup=await (await call('?setup=1')).json(),key=rt.public_key;
 check(setup.ready===true&&!!key&&claims===0,'Setup creates the signing keys and sends nothing',setup);
 await call('?setup=1');check(rt.public_key===key,'Running setup again keeps the same keys');
 queue=[due('ok'),due('gone',{kind:'pray'}),due('busy',{kind:'reply'}),due('report',{kind:'report'})];
 const out=await (await call()).json();
 check(out.sent===2&&out.gone===1&&out.failed===1,'One bad phone does not stop the others',out);
 check(deleted.length===1&&deleted[0].endsWith('/push/gone'),'A phone that turned it off is forgotten; a busy push service is not',deleted);
 const open=n=>{const g=got.find(x=>x.n===n);return JSON.parse(ece.decrypt(g.body,{version:'aes128gcm',privateKey:phone,authSecret:auth.toString('base64url')}).toString())};
 const m=open('ok');
 check(m.title==='Alice Lee mentioned you'&&m.body==='Morning Crew'&&m.url==='/follow-circles.html?circle=c1&post=r1','The phone can decrypt it: who, which Circle, and a link',m);
 const r=open('report');check(r.title==='A message was reported'&&!JSON.stringify(r).includes('Alice'),'A report never names the reporter',r);
 // The push service checks this signature against the key the browser subscribed with.
 const h=got[0].headers.authorization,[,t,k]=/^vapid t=([^,]+), ?k=(.+)$/.exec(h)||[],[a,b,sig]=(t||'').split('.'),raw=Buffer.from(key,'base64url');
 const pub=crypto.createPublicKey({format:'jwk',key:{kty:'EC',crv:'P-256',x:raw.subarray(1,33).toString('base64url'),y:raw.subarray(33).toString('base64url')}});
 check(k===key&&crypto.verify('sha256',Buffer.from(a+'.'+b),{key:pub,dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64url')),'Signed with our key');
}catch(e){check(false,'Run completed',e.message)}
fn.kill();server.close();console.log(failures?failures+' failed':'All passed');process.exit(failures?1:0);
