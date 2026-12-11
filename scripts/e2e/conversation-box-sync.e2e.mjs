// End-to-end: Conversation Box synchronization integrity, in a real browser
// against a real PostgreSQL with migration 04 (proposed, not yet applied to
// production) and its RLS and grants, through pg-bridge.mjs.
//
// Covers: a single-person account written to by an older app build, two
// devices editing the same person at the same moment, a long multilingual
// note, and connections that drop before and after the server commits.
//
//   Needs: psql, an EMPTY throwaway database in PGHOST/PGPORT/PGUSER/PGDATABASE,
//   and Playwright with Chromium. Never point it at production.
//   node scripts/e2e/conversation-box-sync.e2e.mjs
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {psql, serve, CLIENT} from './pg-bridge.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8133, BASE = `http://127.0.0.1:${PORT}`;
const SOLO = {id: 'd0000000-0000-4000-8000-000000000001', email: 'solo@example.test'};
const PAIR = {id: 'd0000000-0000-4000-8000-000000000002', email: 'pair@example.test'};
let failures = 0;
const check = (ok, label, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); if (!ok) failures++; };
const sql = async (s) => { const r = await psql(s); if (r.error) throw new Error(r.error.message); return r.out; };
const json = async (s) => JSON.parse((await sql(`select coalesce(json_agg(x), '[]') from (${s}) x`)) || '[]');
const people = (u) => json(`select record_id, rev, person_name, box_name, person_note from public.conversation_people where user_id = '${u.id}' order by person_name, record_id`);

// Real migrations, then production-shaped rows that exist BEFORE migration 04.
for (const f of ['scripts/circles-test-bootstrap.sql', 'supabase/migrations/20261122120000_follow_multiplying_circles.sql',
  'supabase/migrations/20261122190000_follow_circle_shared_schedules.sql', 'supabase/migrations/20261123090000_follow_circle_conversations.sql',
  'supabase/migrations/20261124090000_follow_circle_activities.sql',
  'supabase/migrations/20261211120000_follow_circle_announcements.sql', 'supabase/migrations/20261211180000_follow_circle_guests.sql',
  'supabase/migrations/20261211200000_follow_circle_guest_lights.sql', 'supabase/migrations/20261211220000_follow_circle_column_guards.sql',
  'scripts/e2e/fixtures.sql']) await sql(fs.readFileSync(path.join(ROOT, f), 'utf8'));
await sql(`insert into auth.users(id, email) values ('${SOLO.id}', '${SOLO.email}'), ('${PAIR.id}', '${PAIR.email}');
  insert into public.conversation_people(user_id, person_name, box_name, person_note) values
   ('${SOLO.id}', 'Solo', 'casual', 'the only person on this account'),
   ('${PAIR.id}', 'Ada', 'casual', 'v1'), ('${PAIR.id}', 'Bo', 'meaningful', null);`);
await sql(fs.readFileSync(path.join(ROOT, 'supabase/proposed/04_conversation_box_transactional_sync.sql'), 'utf8'));

const log = [];
const server = await serve(ROOT, PORT, log);
const browser = await chromium.launch();
const pageErrors = [];
async function device(user) {
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}});
  // A returning visitor: the once-a-day Rise & Shine countdown has been seen.
  await ctx.addInitScript(() => { try { localStorage.setItem('obeytools:sos-countdown-seen:v1', new Date().toDateString()) } catch {} });
  await ctx.route('**/*', (route) => {
    const url = route.request().url();
    if (url.includes('cdn.jsdelivr.net/npm/@supabase/supabase-js')) return route.fulfill({contentType: 'text/javascript', body: CLIENT});
    if (url.startsWith(BASE)) return route.continue();
    return route.abort();
  });
  await ctx.addInitScript((user) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1');
    localStorage.setItem('__e2e_session', JSON.stringify({user, access_token: 'e2e'}));
    localStorage.setItem('onboarding-seen', '1'); localStorage.setItem('onboarding-safety-seen', '1');
  }, user);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(user.email + ': ' + e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(BASE + '/conversation-box.html');
  await page.waitForTimeout(1200);
  return page;
}
const settle = (page, ms = 900) => page.waitForTimeout(ms);
const edit = (page, fn, arg) => page.evaluate(([f, a]) => { new Function('a', f)(a); saveConversations(); }, [fn.toString().replace(/^[^{]*{|}$/g, ''), arg]);
const local = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), key);
const isSync = (req) => req.method() === 'POST' && (req.postData() || '').includes('"rpc":"cb_sync"');
// The exact calls an older build (TestFlight 1.0.0 (3)) makes: delete all, then re-insert.
const oldBuild = (body) => fetch(BASE + '/__db', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}).then((r) => r.json());

try {
  // ── 1. Single-person account and an older app build ─────────────────────
  const solo = (await people(SOLO))[0];
  check(solo && solo.record_id && solo.rev === 1, 'migration keeps the existing record and gives it a stable id', solo);
  const del = await oldBuild({uid: SOLO.id, table: 'conversation_people', op: 'delete', filters: [['eq', 'user_id', SOLO.id]]});
  const ins = await oldBuild({uid: SOLO.id, table: 'conversation_people', op: 'insert', payload: [{user_id: SOLO.id, person_name: 'Solo', box_name: 'casual'}]});
  const upd = await oldBuild({uid: SOLO.id, table: 'conversation_people', op: 'update', payload: {person_note: ''}, filters: [['eq', 'user_id', SOLO.id]]});
  const after = await people(SOLO);
  check(del.error && ins.error && upd.error && after.length === 1 && after[0].person_note === solo.person_note && after[0].rev === 1,
    'older build on a single-person account: delete-all, re-insert and overwrite are all refused; the record is untouched',
    {del: del.error, ins: ins.error, upd: upd.error, after});
  const markDel = await oldBuild({uid: SOLO.id, table: 'submitted_events', op: 'delete', filters: [['eq', 'user_id', SOLO.id]]});
  check(!!markDel.error, 'older build cannot delete progress marks directly either', markDel);

  const s = await device(SOLO);
  check((await s.textContent('body')).includes('Solo'), 'current build on the same account shows the person');
  await edit(s, () => { conversations.casual.find((p) => p.name === 'Solo').person_note = 'updated by the current build'; }); await settle(s);
  const soloNow = await people(SOLO);
  check(soloNow.length === 1 && soloNow[0].record_id === solo.record_id && soloNow[0].rev === 2 && soloNow[0].person_note === 'updated by the current build',
    'current build edits the same record through cb_sync (same id, next revision)', soloNow);
  check(log.filter((x) => x.body.uid === SOLO.id && x.body.table === 'conversation_people' && x.body.op !== 'select').length === 3,
    'current build makes no direct writes to the table (only the three older-build attempts above)');

  // ── 2. Two devices editing the same person at the same moment ───────────
  const A = await device(PAIR), B = await device(PAIR);
  const ada0 = (await people(PAIR)).find((p) => p.person_name === 'Ada');
  // Hold device A's save in flight until device B's save has committed.
  let release, held = new Promise((r) => { release = r; });
  await A.route('**/__db', async (route) => { if (isSync(route.request())) await held; return route.continue(); });
  const aSaving = edit(A, () => { conversations.casual.find((p) => p.name === 'Ada').person_note = 'from the phone'; });
  await aSaving; await settle(A, 300);
  await edit(B, () => { conversations.casual.find((p) => p.name === 'Ada').person_note = 'from the laptop'; }); await settle(B);
  release(); await settle(A, 1500); await A.unroute('**/__db');
  const adaRows = (await people(PAIR)).filter((p) => p.person_name === 'Ada');
  const recA = (await local(A, 'obey-sync-recovery')) || [], recB = (await local(B, 'obey-sync-recovery')) || [];
  const kept = [adaRows[0]?.person_note, ...recA.map((r) => r.data?.person_note), ...recB.map((r) => r.data?.person_note)];
  check(adaRows.length === 1 && adaRows[0].record_id === ada0.record_id, 'concurrent edits of one person: still one record, same id', adaRows);
  check(kept.includes('from the phone') && kept.includes('from the laptop'),
    'concurrent edits: neither version is lost (one in the account, the other in Recovered from sync)', kept);
  await B.reload(); await settle(B, 1500);
  check((await local(B, 'conversations')).casual.find((p) => p.name === 'Ada')?.person_note === adaRows[0].person_note,
    'the other device converges on the stored version after reopening');

  // ── 3. Long multilingual note ───────────────────────────────────────────
  const chunk = 'Prayed together. نصلي معًا. 一起祷告。 Молились вместе. 함께 기도했습니다. प्रार्थना की। Orando juntos — 🙏 ';
  const longNote = chunk.repeat(Math.ceil(34000 / chunk.length)).slice(0, 34000);
  await edit(A, (a) => { conversations.meaningful.find((p) => p.name === 'Bo').person_note = a; }, longNote); await settle(A, 1500);
  const edited = longNote.slice(0, 17000) + ' [middle edit ✓ تعديل] ' + longNote.slice(17000) + ' end.';
  await edit(A, (a) => { conversations.meaningful.find((p) => p.name === 'Bo').person_note = a; }, edited); await settle(A, 1500);
  const bo = (await people(PAIR)).filter((p) => p.person_name === 'Bo');
  check(bo.length === 1 && bo[0].person_note === edited, 'long multilingual note (~34k chars), edited in the middle and end: one record, exact text',
    {rows: bo.length, len: bo[0]?.person_note?.length, want: edited.length});
  await B.reload(); await settle(B, 1500);
  check((await local(B, 'conversations')).meaningful.find((p) => p.name === 'Bo')?.person_note === edited,
    'the long note arrives byte-for-byte on the other device');

  // ── 4. Interrupted transactions ─────────────────────────────────────────
  const before = await people(PAIR);
  const syncedBefore = JSON.stringify(await local(A, 'conversations-synced'));
  await A.route('**/__db', (route) => (isSync(route.request()) ? route.abort('internetdisconnected') : route.continue()));
  await edit(A, () => { conversations.casual.push({name: 'Cy', date: '', color: null}); conversations.casual.find((p) => p.name === 'Ada').person_note = 'offline edit'; });
  await settle(A);
  check(JSON.stringify(await people(PAIR)) === JSON.stringify(before), 'connection drops before commit: account unchanged', await people(PAIR));
  const aLocal = await local(A, 'conversations');
  check(aLocal.casual.some((p) => p.name === 'Cy') && aLocal.casual.find((p) => p.name === 'Ada').person_note === 'offline edit' &&
    JSON.stringify(await local(A, 'conversations-synced')) === syncedBefore,
    'device keeps its offline edits and does not mark them synced');
  await A.unroute('**/__db');

  // The server commits, then the reply is lost on the way back.
  let lost = 0;
  await A.route('**/__db', async (route) => {
    if (isSync(route.request()) && lost++ === 0) { await route.fetch(); return route.abort('connectionreset'); }
    return route.continue();
  });
  await edit(A, () => {}); await settle(A, 1200);
  const committed = await people(PAIR);
  check(committed.filter((p) => p.person_name === 'Cy').length === 1 && committed.find((p) => p.person_name === 'Ada').person_note === 'offline edit',
    'reply lost after commit: the offline edits are in the account exactly once', committed);
  await edit(A, () => {}); await settle(A, 1200);
  const retried = await people(PAIR);
  check(JSON.stringify(retried) === JSON.stringify(committed), 'retry after a lost reply: no duplicate record and no extra revision', {committed, retried});
  await A.unroute('**/__db');

  // ── 5. Removal is recoverable on the server ─────────────────────────────
  const cy = retried.find((p) => p.person_name === 'Cy');
  await edit(A, () => { conversations.casual = conversations.casual.filter((p) => p.name !== 'Cy'); }); await settle(A);
  const removed = await json(`select record_id, person->>'person_name' as name from public.conversation_people_removed where record_id = '${cy.record_id}'`);
  check(!(await people(PAIR)).some((p) => p.person_name === 'Cy') && removed.length === 1 && removed[0].name === 'Cy',
    'removing a person keeps a server-side copy in conversation_people_removed', removed);

  check(pageErrors.length === 0, 'no page errors', pageErrors);
  const sqlErrors = log.filter((x) => x.error && x.body.rpc === 'cb_sync').map((x) => x.error.message);
  check(sqlErrors.length === 0, 'cb_sync never errored', sqlErrors);
} finally {
  await browser.close();
  server.close();
}
console.log(failures ? `CONVERSATION BOX SYNC E2E: ${failures} FAILED` : 'CONVERSATION BOX SYNC E2E PASSED');
process.exit(failures ? 1 : 0);
