import test from 'node:test'
import assert from 'node:assert/strict'
import {probe,run,github,TITLE} from '../scripts/uptime-check.mjs'
const reply=(status,body='')=>({status,ok:status<400,text:async()=>body,json:async()=>JSON.parse(body||'null')})
const site=(auth,db)=>({url:'https://x',key:'k',timeout:50,fetch:async u=>{const r=u.includes('/auth/')?auth:db;if(r instanceof Error)throw r;return r}})
const refused=reply(401,'{"code":"42501"}')
function setup(...answers){
 const log=[];let open
 return {log,go:()=>run({owner:'o',sleep:async()=>log.push('wait'),check:async()=>answers.shift(),
  issues:{find:async()=>open,open:async t=>(log.push('open '+t),open=7),close:async(n,b)=>{log.push('close');open=undefined}}})}
}
test('the database refusing a visitor counts as answering',async()=>{
 assert.deepEqual(await probe(site(reply(200),refused)),[])
})
test('no answer, a gateway error or a bad key all count as down',async()=>{
 assert.equal((await probe(site(Error('timeout'),Error('timeout')))).length,2)
 assert.deepEqual(await probe(site(reply(200),reply(522))),['Database: answered 522'])
 assert.deepEqual(await probe(site(reply(200),reply(401,'{"message":"Invalid API key"}'))),['Database: answered 401'])
})
test('one failed check alerts nobody',async()=>{
 const s=setup(['x'],[]);assert.equal(await s.go(),'up');assert.deepEqual(s.log,['wait'])
})
test('an outage alerts once, then once more when it is over',async()=>{
 const s=setup(['x'],['x'],['x'],['x'],[],[])
 assert.equal(await s.go(),'down, told the owner');assert.equal(await s.go(),'still down, already told')
 assert.equal(await s.go(),'back up, told the owner');assert.equal(await s.go(),'up')
 assert.deepEqual(s.log.filter(x=>x!=='wait'),['open '+TITLE,'close'])
})
test('GitHub calls: finds only its own issue, and fails loudly',async()=>{
 const urls=[],ok=github({repo:'o/r',token:'t',owner:'o',fetch:async u=>(urls.push(u),reply(200,JSON.stringify([{title:'other',number:1},{title:TITLE,number:2}])))})
 assert.equal(await ok.find(),2);assert.match(urls[0],/creator=github-actions%5Bbot%5D/)
 await assert.rejects(github({repo:'o/r',token:'t',owner:'o',fetch:async()=>reply(403)}).open('t','b'),/403/)
})
