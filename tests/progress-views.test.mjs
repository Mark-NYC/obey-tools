import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')

test('every ZIP region the server can light has a place on the real map',()=>{
 const ctx={window:{}};vm.runInNewContext(read('rise-map-places.js'),ctx)
 const places=ctx.window.RiseMapPlaces
 const zips=ctx.window.RiseMapZips
 const server=[...read('supabase/functions/follow-circle-announcements/zip3.ts').matchAll(/"(\d{3})":(\d+)/g)]
 assert.equal(Object.keys(zips).length,server.length)
 for(const [,z,d] of server)assert.equal(zips[z],+d,'same table as the server: '+z)
 const dots=[...read('supabase/functions/follow-circle-announcements/zip3.ts').matchAll(/"\d{3}":(\d+)/g)].map(m=>m[1])
 assert.ok(dots.length>800)
 for(const d of dots){const p=places[d];assert.ok(p,'dot '+d);assert.ok(p[0]>18&&p[0]<72&&p[1]>-180&&p[1]<-66,'dot '+d+' '+p)}
 assert.ok(Math.abs(places[1591][0]-40.7)<.3&&Math.abs(places[1591][1]+73.9)<.3,'New York sits in New York')
})
test('one map: following is added to the conversation map and takes nothing away',()=>{
 const page=read('view-progress.html')
 for(const id of ['toggle-churches','toggle-spiritual','toggle-discovery','toggle-counts','pulse-sp-l','pulse-disc-l','pulse-cities-l','pulse-laborers-l','hotspots-list','map-country','map-city'])assert.ok(page.includes('id="'+id+'"'),id)
 assert.match(page,/id="toggle-following" checked/)
 assert.match(page,/id="following-line" hidden/,'without totals the page is the conversation map')
})
test('Following needs three people who said yes, and saved lights never change',()=>{
 const sql=read('supabase/migrations/20261231210000_progress_map_views.sql')
 assert.match(sql,/from public\.sos_map_regions r join readers/);assert.match(sql,/having count\(\*\)>=3/)
 assert.match(sql,/on conflict do nothing/);assert.match(sql,/from public,anon;/)
})
test('the public page shows the fast lights without inventing any',()=>{
 assert.match(read('progress.html'),/actualOnly: true, spread: false, sky: false/)
})
