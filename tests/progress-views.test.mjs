import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')

test('every ZIP region the server can light has a place on the real map',()=>{
 const ctx={window:{}};vm.runInNewContext(read('rise-map-places.js'),ctx)
 const places=ctx.window.RiseMapPlaces
 const dots=[...read('supabase/functions/follow-circle-announcements/zip3.ts').matchAll(/"\d{3}":(\d+)/g)].map(m=>m[1])
 assert.ok(dots.length>800)
 for(const d of dots){const p=places[d];assert.ok(p,'dot '+d);assert.ok(p[0]>18&&p[0]<72&&p[1]>-180&&p[1]<-66,'dot '+d+' '+p)}
 assert.ok(Math.abs(places[1591][0]-40.7)<.3&&Math.abs(places[1591][1]+73.9)<.3,'New York sits in New York')
})
test('the map keeps working without the new totals, and never ranks people',()=>{
 const page=read('view-progress.html')
 assert.match(page,/if \(!has\[progressView\]\)/)
 assert.match(page,/hidden = tabs\.children\.length < 2/)
 assert.doesNotMatch(page.slice(page.indexOf('// ── Views ──'),page.indexOf('// ── Map state ──')),/streak|leaderboard|user_id/i)
})
