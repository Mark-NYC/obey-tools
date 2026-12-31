import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import {fileURLToPath} from 'node:url'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const read=file=>fs.readFileSync(path.join(root,file),'utf8')
const context={window:{}}
vm.runInNewContext(read('daily-sos-journey.js'),context,{filename:'daily-sos-journey.js'})
const J=context.window.OBEY_SOS_JOURNEY
const DAY=86400000
const done=(extra={})=>({read:true,insight:true,say:'s',obey:'o',share:'h',...extra})
const readings=Array.from({length:365},(_,i)=>['Title '+(i+1),'Ref '+(i+1)])

test('completion requires all five parts, matching the page definition',()=>{
 assert.equal(J.isComplete(done()),true)
 assert.equal(J.isComplete(done({share:'  '})),true,'sharing is optional')
 assert.equal(J.isComplete(done({obey:'  '})),false)
 assert.equal(J.isComplete(done({insight:false})),false)
 assert.deepEqual([...J.completedDays({3:done(),1:done(),2:{read:true}})],[1,3])
})

test('milestones count completed readings and are never taken away',()=>{
 assert.deepEqual([...J.earnedMilestones(6)],[])
 assert.deepEqual([...J.earnedMilestones(7)],[7])
 assert.deepEqual([...J.earnedMilestones(31)],[7,30])
 // Someone who cleared answers (count fell) keeps what was earned.
 assert.deepEqual([...J.earnedMilestones(2,[7,30])],[7,30])
 assert.deepEqual([...J.earnedMilestones(0,['bogus',12])],[])
 assert.equal(J.nextMilestone(7),30)
 assert.equal(J.nextMilestone(365),null)
 assert.deepEqual([...J.MILESTONES],[7,30,90,180,365])
})

test('weekly recap uses only real completion times and private commitments',()=>{
 const now=Date.UTC(2026,10,22,12)
 const entries={0:done({obey:'Call my brother',check:'done'}),1:done(),2:done(),3:{read:true,obey:'Pray for Sam'}}
 const revisions={
  '1:share':now-2*DAY,'1:obey':now-2*DAY,     // completed this week
  '2:read':now-10*DAY,'2:share':now-9*DAY,     // completed last week
  // day 3 complete locally but no timestamp: never guessed into the week
  '4:obey':now-DAY                              // commitment written, reading unfinished
 }
 const week=J.weekRecap({entries,revisions,readings,now})
 assert.deepEqual([...week.completed].map(c=>c.day),[1])
 assert.equal(week.completed[0].title,'Title 1')
 assert.deepEqual([...week.commitments].map(c=>[c.day,c.obey,c.check]),[[1,'Call my brother','done'],[4,'Pray for Sam',null]])
})

test('bulk imports (first sign-in upload) never count as this week’s activity',()=>{
 const now=Date.UTC(2026,10,22,12),t=now-1000
 const entries={0:done(),1:done(),2:done({obey:'Serve'})}
 const revisions={'1:share':t,'1:obey':t+1,'2:share':t+2,'3:obey':t+3,'3:share':t+3}
 const week=J.weekRecap({entries,revisions,readings,now})
 assert.equal(week.completed.length,0)
 assert.equal(week.commitments.length,0)
 // A genuine single-day save in the same window still counts.
 const ok=J.weekRecap({entries,revisions:{...revisions,'3:share':now-5*DAY,'3:obey':now-5*DAY},readings,now})
 assert.deepEqual([...ok.completed].map(c=>c.day),[3])
})

test('weekly recap is empty rather than invented when there is no history',()=>{
 const week=J.weekRecap({entries:{0:done()},revisions:{},readings,now:Date.now()})
 assert.equal(week.completed.length,0)
 assert.equal(week.commitments.length,0)
})

test('previous commitment survives missed days and keeps its saved response',()=>{
 const entries={4:{obey:'Text Maya',check:'pending'},5:{read:true}}
 const prev=J.previousCommitment(entries,8)
 assert.equal(prev.index,4);assert.equal(prev.day,5);assert.equal(prev.gap,4)
 assert.equal(prev.text,'Text Maya');assert.equal(prev.check,'pending')
 assert.equal(J.previousCommitment(entries,20),null,'only looks back a week of readings')
 assert.equal(J.previousCommitment({},0),null)
 assert.equal(J.previousCommitment({7:{obey:'  '}},8),null,'blank answers are not commitments')
})

test('welcome back appears only after real time away and never counts missed days',()=>{
 const now=Date.UTC(2026,10,22)
 assert.equal(J.welcomeBack({last:0,now}),null)
 assert.equal(J.welcomeBack({last:now-DAY,now}),null)
 assert.deepEqual({...J.welcomeBack({last:now-5*DAY,now})},{away:5})
 assert.equal(J.lastActivity({'1:cursor':now,'2:say':now-3*DAY}),now-3*DAY,'navigation alone is not activity')
 assert.equal(J.lastActivity({'2:say':now+5},now),0,'writes after opening the page are ignored')
})

test('friend sentences use real names, deduplicate, and stay compact',()=>{
 assert.equal(J.friendsSentence([]),'')
 assert.equal(J.friendsSentence(['Anna']),'Anna reflected on this passage')
 assert.equal(J.friendsSentence(['Anna','David','Anna']),'Anna and David reflected on this passage')
 assert.equal(J.friendsSentence(['Anna','David','Maya','Sam']),'Anna, David and 2 others reflected on this passage')
 assert.equal(J.listNames(['you','Maya']),'you and Maya')
})

test('celebrations describe what actually happened',()=>{
 assert.deepEqual({...J.celebration({day:12,count:1})},{title:'Day 12 complete',line:'Your first reading is complete.',milestone:null})
 assert.equal(J.celebration({day:12,count:13}).line,'That’s 13 readings so far.')
 const m=J.celebration({day:40,count:30,newMilestone:30})
 assert.equal(m.title,'30 readings completed');assert.equal(m.milestone,30)
})

test('engagement stays inside existing elements and avoids competitive mechanics',()=>{
 const html=read('daily-sos.html'),circles=read('daily-sos-circles.js')
 for(const banned of [/\bXP\b/,/leaderboard/i,/streak/i,/points?\b.*earned/i,/Today’s Mission/i,/confetti/i])
  assert.doesNotMatch(html+circles,banned)
 assert.match(html,/<script src="\/daily-sos-journey\.js"><\/script>/)
 assert.match(html,/prefers-reduced-motion:no-preference/)
 assert.match(html,/openedComplete\|\|celebratedDay===i/,'no repeat celebrations when reopening a completed day')
 // Commitment response is saved on the day it was made, preserving history.
 assert.match(html,/const e=entry\(day\);e\.check=b\.dataset\.check;state\.entries\[day\]=e/)
 // Encouragement shows who, not a tally.
 assert.doesNotMatch(circles,/total\?' · '\+total/)
 assert.match(circles,/'Encouraged by '\+names2\(who\)/)
 assert.doesNotMatch(circles,/state\.entries/,'community code never reads private SOS answers')
})

test('activity names who replied or encouraged, once each',()=>{
 assert.equal(J.activitySentence({}),'')
 assert.equal(J.activitySentence({replied:['Maya','Maya']}),'Maya replied to you')
 assert.equal(J.activitySentence({encouraged:['Sam','Chris']}),'Sam and Chris encouraged you')
 assert.equal(J.activitySentence({replied:['Maya'],encouraged:['Maya']}),'Maya replied and encouraged you')
 assert.equal(J.activitySentence({replied:['Maya'],encouraged:['Sam']}),'Maya replied to you. Sam encouraged you')
})

test('the first three days in a row are celebrated, and a missed day is never mentioned',()=>{
 const now=new Date(2027,0,3,8).getTime(),full={read:true,insight:true,say:'a',obey:'b'}
 const on=(index,at)=>Object.fromEntries(['read','insight','say','obey'].map((f,n)=>[(index+1)+':'+f,at+n*1000]))
 const at=back=>new Date(2027,0,3-back,21).getTime()
 const row=(backs,when=now)=>J.daysInARow({index:9,now:when,
  entries:Object.fromEntries([...backs.map((_,i)=>[i,full]),[9,full]]),
  revisions:Object.assign({},...backs.map((b,i)=>on(i,at(b))))})
 assert.equal(row([]),1);assert.equal(row([1]),2);assert.equal(row([1,2]),3)
 assert.equal(row([1,2,3]),0,'nothing counts past three')
 assert.equal(row([2]),1,'a gap simply starts again')
 assert.equal(row([1,2,0],new Date(2027,0,3,22).getTime()),0,'a second reading the same day is not another day')
 const imported={entries:{0:full,1:full,9:full},revisions:{...on(0,at(1)),...on(1,at(1))},index:9,now}
 assert.equal(J.daysInARow(imported),1,'a bulk import says nothing about when someone read')
 assert.equal(J.daysInARow({entries:{0:full},revisions:{...on(0,at(1)),'1:share':now},index:9,now}),2,'sharing later does not move the day')
 assert.equal(J.celebration({day:1,count:1,row:1}).title,'You started')
 assert.equal(J.celebration({day:5,count:5,row:1}).title,'Day 5 complete','no fresh start message after time away')
 assert.equal(J.celebration({day:2,count:2,row:2}).title,'Two days in a row')
 assert.equal(J.celebration({day:3,count:3,row:3}).encourage,true)
 assert.equal(J.celebration({day:7,count:7,newMilestone:7,row:3}).title,'7 readings completed','a milestone comes first')
 assert.equal(J.celebration({day:4,count:4,row:0}).line,'That’s 4 readings so far.')
})

test('together today is a count with no names, hidden until enough people have read',()=>{
 const circles=read('daily-sos-circles.js'),sql=read('supabase/migrations/20261231180000_sos_together_today.sql')
 assert.match(circles,/rpc\('sos_together_today',\{p_day:n\}\)/)
 assert.match(circles,/total\.data>=4\?total\.data:0/)
 assert.match(sql,/case when count\(\*\)>=4/)
 assert.match(sql,/returns integer/,'one number, never who')
})

test('the finish-screen map shows only real lights and leaves the page colors alone',()=>{
 const circles=read('daily-sos-circles.js'),map=read('rise-map.js')
 assert.match(circles,/RiseMap\(canvas,\{actualOnly:true,spread:false,sky:false,/)
 assert.match(map,/else if\(!spread\)d\.on=1e9/,'places without a signup stay dark')
 assert.match(map,/if\(!sky\);else if\(reduce\)paintSky\(1\)/)
 assert.match(circles,/fasted together, from/,'stays up after the fast, in the past tense')
})

test('faces come only from the reader’s own Circles',()=>{
 const circles=read('daily-sos-circles.js'),sql=read('supabase/migrations/20261231190000_sos_together_faces.sql')
 assert.match(circles,/user\?supabase\.rpc\('sos_together_faces'/,'guests never ask for faces')
 assert.match(sql,/m\.progress_visible/);assert.match(sql,/follow_circle_blocks/)
 assert.match(sql,/from public,anon;/)
})

test('a light is added only by saying yes, keeps three digits and can be undone',()=>{
 const circles=read('daily-sos-circles.js'),sql=read('supabase/migrations/20261231200000_sos_map_regions.sql'),policy=read('privacy.html')
 assert.match(circles,/if\(user\)await askForLight/);assert.match(circles,/remove_map_light/)
 assert.match(circles,/first 3 digits/);assert.match(policy,/first three digits/)
 assert.match(sql,/zip3 ~ '\^\[0-9\]\{3\}\$'/);assert.match(sql,/revoke all on public\.sos_map_regions from public,anon,authenticated/)
})
