import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=readFileSync(new URL('../fast-map-snapshot.js',import.meta.url),'utf8');
function setup({fetch,local=new Map(),date='2026-12-19T12:00:00Z',blocked=false}={}){
 let now=Date.parse(date);
 function storage(map){return {
  getItem:key=>{if(blocked)throw Error('storage disabled');return map.get(key)??null},
  setItem:(key,value)=>{if(blocked)throw Error('storage disabled');map.set(key,value)},
  removeItem:key=>map.delete(key)
 }}
 const window={};
 const context={window,Date:class extends Date {static now(){return now}},fetch,localStorage:storage(local),AbortController,setTimeout,clearTimeout};
 vm.runInNewContext(source,context);
 return {cache:window.FastMapSnapshot,local,advance:minutes=>{now+=minutes*60000}};
}

test('first-time visitor gets a dated, verified count during an outage',async()=>{
 const {cache,local}=setup({fetch:async()=>({ok:false})});
 assert.equal(cache.read().signupCount,40);
 const result=await cache.load('/lights');
 assert.equal(result.signupCount,40);
 assert.equal(result.stale,true);
 assert.equal(result.asOf,'2026-12-18T20:28:00.000Z');
 assert.equal(local.has('obey.fast21.public-map.v1'),false);
});

test('valid live count and lights replace fallback without keeping personal fields',async()=>{
 let calls=0;
 const {cache,local}=setup({fetch:async()=>{calls++;return {ok:true,json:async()=>({signupCount:42,lights:[[10,2]],email:'not part of the public cache'})}}});
 const result=await cache.load('/lights');
 assert.equal(result.signupCount,42);
 assert.equal(result.stale,false);
 assert.equal(JSON.stringify(result.lights),'[[10,2]]');
 assert.equal([...local.values()][0].includes('email'),false);
 assert.equal((await cache.load('/lights')).signupCount,42);
 assert.equal(calls,1);
});

test('failed or incomplete responses never overwrite the last good count or lights',async()=>{
 let calls=0;
 const {cache,advance}=setup({fetch:async()=>({ok:true,json:async()=>(++calls===1?{signupCount:42,lights:[[10,2]]}:{count:17,lights:[]})})});
 await cache.load('/lights');advance(6);
 const result=await cache.load('/lights');
 assert.equal(result.signupCount,42);
 assert.equal(result.stale,true);
 assert.equal(JSON.stringify(result.lights),'[[10,2]]');
 await cache.load('/lights');
 assert.equal(calls,2);
});

test('even when browser storage is disabled the public snapshot remains available',async()=>{
 const {cache}=setup({blocked:true,fetch:async()=>{throw new TypeError('network failure')}});
 assert.equal((await cache.load('/lights')).signupCount,40);
});
