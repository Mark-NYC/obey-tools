import test from 'node:test';
import assert from 'node:assert/strict';
import {avatarInitials,avatarColor,validAvatar,communityAvatar,loadAvatarMap} from '../community-avatars.js';

const jpeg='data:image/jpeg;base64,/9j/'+ 'A'.repeat(40);
test('initials are meaningful, stable, and safe for blank and international names',()=>{
  assert.equal(avatarInitials('Sarah Jane'),'SJ');
  assert.equal(avatarInitials('  محمد  علی  '),'مع');
  assert.equal(avatarInitials(''),'?' );
  assert.equal(avatarColor('Sarah'),avatarColor('Sarah'));
});
test('only bounded JPEG data can reach the avatar renderer',()=>{
  for(const bad of ['https://tracker.example/a.jpg','data:image/svg+xml;base64,AAAA','javascript:alert(1)','data:image/jpeg;base64,AAAA','data:image/jpeg;base64,/9j/'+'A'.repeat(88000)])assert.equal(validAvatar(bad),false);
  assert.equal(validAvatar(jpeg),true);
});
test('avatar query only returns readable, requested photos and deduplicates ids',async()=>{
  let ids;const client={from(table){assert.equal(table,'community_avatars');return {select(fields){assert.equal(fields,'user_id,image_data');return {in(key,values){ids=values;return Promise.resolve({data:[{user_id:'a',image_data:jpeg},{user_id:'b',image_data:'https://bad'}]})}}}}}};
  const result=await loadAvatarMap(client,['a','a','b','c']);
  assert.deepEqual(ids,['a','b','c']);assert.equal(result.get('a'),jpeg);assert.equal(result.has('b'),false);assert.equal(result.has('c'),false);
});
test('missing database migration, auth denial, offline failure all preserve initials',async()=>{
  const client={from(){return {select(){return {in(){throw Error('offline')}}}}}};
  assert.deepEqual([...await loadAvatarMap(client,['a'])],[]);
});
test('large lists are fetched in bounded batches',async()=>{
  const calls=[];const client={from(){return {select(){return {in(_key,ids){calls.push(ids);return Promise.resolve({data:[]})}}}}}};
  await loadAvatarMap(client,Array.from({length:63},(_,i)=>String(i)));assert.deepEqual(calls.map(a=>a.length),[30,30,3]);
});
test('a missing photo table is asked about once, not on every message',async()=>{
  let asked=0;const client={from(){return {select(){return {in(){asked++;return Promise.resolve({data:null,error:{code:'PGRST205'}})}}}}}};
  await loadAvatarMap(client,['a']);await loadAvatarMap(client,['b']);assert.equal(asked,1);
});
