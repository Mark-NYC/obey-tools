import test from 'node:test';
import assert from 'node:assert/strict';
import {hiddenPeople,reportReason,safetyMenu} from '../circle-safety.js';

class Node{
 constructor(tag){this.tag=tag;this.children=[];this.on={}}
 append(...n){this.children.push(...n)} setAttribute(){} addEventListener(k,f){this.on[k]=f}
 click(){return this.on.click()}
}
function setup({insertError=null}={}){
 const calls=[],said=[];
 globalThis.document={createElement:t=>new Node(t)};
 const client={from:table=>({insert:async row=>{calls.push([table,row]);return {error:insertError}},
  select:()=>({eq:async()=>({data:[{blocked_user_id:'b'}],error:null})})})};
 return {client,calls,said,say:(m,e)=>said.push([m,!!e])};
}
const post={id:'p1',circle_id:'c1',author_id:'b',body:'😀'.repeat(900)};

test('a report always fits the 500-character database limit',()=>{
 for(const reason of ['rude','x'.repeat(500)])for(const context of ['','Proverbs 31']){
  const text=reportReason(reason,context,post.body);
  assert.ok(text.length>=4&&text.length<=500,String(text.length));
 }
 assert.match(reportReason('rude','Proverbs 5','hello'),/^rude \[Proverbs 5: “hello”\]$/);
});
test('reports link Circle posts, and describe the others in words',async()=>{
 globalThis.prompt=()=>'unkind';
 for(const linkable of [true,false]){
  const s=setup(),menu=safetyMenu({...s,userId:'me',post,linkable,context:linkable?'':'Proverbs 5'});
  await menu.children[1].click();
  assert.equal(s.calls[0][0],'follow_circle_reports');
  assert.equal(s.calls[0][1].post_id,linkable?'p1':null);
  assert.equal(s.calls[0][1].reporter_id,'me');
  assert.deepEqual(s.said,[['Report submitted.',false]]);
 }
});
test('hiding a person saves the block and refreshes; a failure is shown',async()=>{
 globalThis.confirm=()=>true;
 for(const insertError of [null,{code:'23505'},{code:'42501',message:'denied'}]){
  const s=setup({insertError});let refreshed=0;
  await safetyMenu({...s,userId:'me',post,onHidden:()=>refreshed++}).children[2].click();
  assert.deepEqual(s.calls[0],['follow_circle_blocks',{user_id:'me',blocked_user_id:'b'}]);
  assert.equal(refreshed,insertError?.message?0:1);
  assert.equal(s.said.length,insertError?.message?1:0);
 }
});
test('hidden people are read for filtering',async()=>{
 assert.deepEqual([...await hiddenPeople(setup().client,'me')],['b']);
});
test('every place that shows Circle posts offers report and hide',async()=>{
 const {readFile}=await import('node:fs/promises');
 const read=f=>readFile(new URL('../'+f,import.meta.url),'utf8');
 for(const f of ['proverbs-circles.js','navigators-community.js'])assert.match(await read(f),/safetyMenu\(/,f);
 // These have the fuller menu (circle-actions.js): the same two, plus edit and delete.
 for(const f of ['daily-sos-circles.js','follow-circles.js'])assert.match(await read(f),/messageMenu\(/,f);
 const menu=await read('circle-actions.js');
 assert.match(menu,/if\(!mine\)\{add\('Report',report\);add\('Hide this person',hide\)\}/);
});
