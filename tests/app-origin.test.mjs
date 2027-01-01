// Pages inside the iPhone app load from capacitor://localhost, so functions that
// pages call directly must accept more than https://obey.tools.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const root=new URL('../',import.meta.url),read=f=>fs.readFileSync(new URL(f,root),'utf8')
for(const fn of ['follow-circle-announcements','daily-sos-delivery','follow-daily'])test(fn+' answers the iPhone app',()=>{
 assert.match(read('supabase/functions/'+fn+'/index.ts'),/"Access-Control-Allow-Origin":"\*"/)
})
