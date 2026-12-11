// Production smoke test: Conversation Box sync on the LIVE site (obey.tools)
// against the live Supabase project, signed in as a DEDICATED TEST ACCOUNT.
//
// Safety:
// - Every record it creates is named "ZZ-SMOKE-<run>-…".
// - It refuses to start if the account holds any Conversation Box person or
//   mark not named ZZ-SMOKE-…, so it can never touch real data.
// - It removes everything it created at the end, also after a failure.
// - It never prints the password or tokens.
//
// Needs: Node 22 and Playwright with Chromium (npx playwright install chromium).
//
//   OBEY_SMOKE_EMAIL=… OBEY_SMOKE_PASSWORD=… OBEY_SMOKE_CONFIRM=production \
//     node scripts/production-smoke/cb-sync-smoke.mjs
//
// Removed people stay in conversation_people_removed (the server-side
// archive). Clients cannot delete from it, by design. The script prints the
// one owner-only SQL statement that clears this account's ZZ-SMOKE archive
// rows; run it in the Supabase SQL editor, or delete the test account.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = createRequire('/opt/node-tools/')('playwright')); }

const SITE = process.env.OBEY_SMOKE_SITE || 'https://obey.tools';
const API = 'https://mjiswwujcsmayuytoaul.supabase.co';
const KEY = 'sb_publishable_aeoSNC04TluHCUKD34W3rg_xJ5QcmKW'; // public anon key, as in supabase.js
const { OBEY_SMOKE_EMAIL: EMAIL, OBEY_SMOKE_PASSWORD: PASSWORD, OBEY_SMOKE_CONFIRM: CONFIRM } = process.env;
if (!EMAIL || !PASSWORD || CONFIRM !== 'production') {
  console.error('Set OBEY_SMOKE_EMAIL, OBEY_SMOKE_PASSWORD (a dedicated test account) and OBEY_SMOKE_CONFIRM=production.');
  process.exit(2);
}
const RUN = 'ZZ-SMOKE-' + Date.now().toString(36);
const N = (s) => `${RUN}-${s}`;
const isSmoke = (name) => String(name || '').startsWith('ZZ-SMOKE-');
const isSmokeMark = (name) => /(^|-)ZZ-SMOKE-/.test(String(name || ''));

let failures = 0;
const check = (ok, label, extra) => { console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 400))); if (!ok) failures++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// REST as the signed-in test user (token read from the page, never printed).
let token = null, uid = null;
async function rest(path, { method = 'GET', body } = {}) {
  const r = await fetch(API + '/rest/v1/' + path, {
    method, headers: { apikey: KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  return { status: r.status, data };
}
const people = async () => (await rest(`conversation_people?select=record_id,rev,person_name,box_name,person_note&user_id=eq.${uid}&order=person_name`)).data || [];
const smokePeople = async () => (await people()).filter((p) => p.person_name.startsWith(RUN));

// Sign in over REST first, so the guard runs before any page can sync.
let session = null;
{
  const r = await fetch(API + '/auth/v1/token?grant_type=password', {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  session = await r.json();
  if (!r.ok || !session.access_token) { console.error('sign-in failed: ' + (session.error_description || session.msg || r.status)); process.exit(2); }
  token = session.access_token; uid = session.user.id;
  if (!session.expires_at) session.expires_at = Math.floor(Date.now() / 1000) + (session.expires_in || 3600);
}

const browser = await chromium.launch();
async function device() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.addInitScript((s) => {
    if (sessionStorage.getItem('__smoke_seeded')) return;
    sessionStorage.setItem('__smoke_seeded', '1');
    localStorage.setItem('onboarding-seen', '1'); localStorage.setItem('onboarding-safety-seen', '1');
    localStorage.setItem('obey-tools-auth', JSON.stringify(s)); // supabase.js storageKey
  }, session);
  await page.goto(SITE + '/conversation-box.html');
  await page.waitForTimeout(3000);
  const signedIn = await page.evaluate(async () => !!(await window.supabase.auth.getSession()).data.session);
  if (!signedIn) throw new Error('the page did not pick up the test session');
  return { ctx, page, errors };
}
const edit = (page, fn, arg) => page.evaluate(([f, a]) => { new Function('a', f)(a); saveConversations(); }, [fn.toString().replace(/^[^{]*{|}$/g, ''), arg]);
const local = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('conversations') || '{}'));
const recovery = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('obey-sync-recovery') || '[]'));
const isSync = (req) => req.method() === 'POST' && req.url().includes('/rpc/cb_sync');
const settle = (ms = 2500) => wait(ms);

let A, B;
try {
  // ── Guard: the account must hold nothing but ZZ-SMOKE data ──────────────
  const existing = await people();
  const marks = [...((await rest(`submitted_events?select=person_name&user_id=eq.${uid}`)).data || []),
    ...((await rest(`submitted_green_lights?select=person_name&user_id=eq.${uid}`)).data || [])];
  if (existing.some((p) => !isSmoke(p.person_name)) || marks.some((m) => !isSmokeMark(m.person_name))) {
    console.error('STOP: this account holds Conversation Box data that is not ZZ-SMOKE test data. Use a dedicated test account.');
    await browser.close(); process.exit(3);
  }
  A = await device();
  B = await device();
  const pa = A.page, pb = B.page;

  // ── 1. Add, edit, rename, move ──────────────────────────────────────────
  await edit(pa, (a) => { conversations.casual.push({ name: a, date: '', color: null }); }, N('Ada')); await settle();
  let ada = (await smokePeople()).find((p) => p.person_name === N('Ada'));
  check(ada && ada.record_id && ada.rev === 1, 'add: one record with a stable id', ada);
  const id = ada?.record_id;
  await edit(pa, (a) => { conversations.casual.find((p) => p.name === a).person_note = 'first note'; }, N('Ada')); await settle();
  await edit(pa, (a) => { conversations.casual.find((p) => p.name === a[0]).name = a[1]; }, [N('Ada'), N('Adaeze')]); await settle();
  await pa.evaluate((a) => moveConversation(a, 'casual', 'meaningful'), N('Adaeze')); await settle();
  ada = (await smokePeople()).find((p) => p.record_id === id);
  check(ada && ada.person_name === N('Adaeze') && ada.box_name === 'meaningful' && ada.person_note === 'first note' && (await smokePeople()).length === 1,
    'edit, rename and move keep the same record (never delete and re-add)', ada);

  // ── 2. Second device ────────────────────────────────────────────────────
  await pb.reload(); await settle();
  check((await local(pb)).meaningful?.some((p) => p.name === N('Adaeze') && p.person_note === 'first note'), 'second device receives the change');

  // ── 3. Concurrent edits: A's save is held until B's has committed ───────
  let release; const held = new Promise((r) => { release = r; });
  await pa.route('**/rpc/cb_sync', async (route) => { await held; return route.continue(); });
  await edit(pa, (a) => { conversations.meaningful.find((p) => p.name === a).person_note = 'from device A'; }, N('Adaeze')); await wait(500);
  await edit(pb, (a) => { conversations.meaningful.find((p) => p.name === a).person_note = 'from device B'; }, N('Adaeze')); await settle();
  release(); await settle(4000); await pa.unroute('**/rpc/cb_sync');
  const same = (await smokePeople()).filter((p) => p.record_id === id);
  const kept = [same[0]?.person_note, ...(await recovery(pa)).map((r) => r.data?.person_note), ...(await recovery(pb)).map((r) => r.data?.person_note)];
  check(same.length === 1 && kept.includes('from device A') && kept.includes('from device B'),
    'concurrent edits: one record, neither version lost (account + Recovered from sync)', { rows: same.length, kept });

  // ── 4. Long multilingual note ───────────────────────────────────────────
  const chunk = 'Prayed together. نصلي معًا. 一起祷告。 Молились вместе. 함께 기도했습니다. प्रार्थना की। Orando juntos — 🙏 ';
  const longNote = chunk.repeat(Math.ceil(34000 / chunk.length)).slice(0, 34000);
  await edit(pa, (a) => { conversations.casual.push({ name: a[0], date: '', color: null, person_note: a[1] }); }, [N('Long'), longNote]); await settle(4000);
  const longRow = (await smokePeople()).filter((p) => p.person_name === N('Long'));
  check(longRow.length === 1 && longRow[0].person_note === longNote, 'long multilingual note (~34k chars): exact text in the account', { rows: longRow.length, len: longRow[0]?.person_note?.length });
  await pb.reload(); await settle(4000);
  check((await local(pb)).casual?.find((p) => p.name === N('Long'))?.person_note === longNote, 'long note arrives byte-for-byte on the second device');

  // ── 5. Progress marks ───────────────────────────────────────────────────
  await pa.evaluate((a) => { submittedEvents.spiritual.add(a); submittedEvents.discovery.add(a); saveConversations(); }, N('Adaeze')); await settle();
  const ev = ((await rest(`submitted_events?select=person_name,event_type&user_id=eq.${uid}`)).data || []).filter((m) => m.person_name === N('Adaeze'));
  check(ev.length === 2, 'spiritual and discovery marks synced', ev);
  await pa.evaluate((a) => { submittedEvents.discovery.delete(a); saveConversations(); }, N('Adaeze')); await settle();
  const ev2 = ((await rest(`submitted_events?select=person_name,event_type&user_id=eq.${uid}`)).data || []).filter((m) => m.person_name === N('Adaeze'));
  check(ev2.length === 1 && ev2[0].event_type === 'spiritual', 'removing one mark syncs; the other stays', ev2);

  // ── 6. Offline, then reconnect ──────────────────────────────────────────
  const before = JSON.stringify(await smokePeople());
  await A.ctx.setOffline(true);
  await edit(pa, (a) => { conversations.casual.push({ name: a, date: '', color: null }); }, N('Offline')); await settle();
  check(JSON.stringify(await smokePeople()) === before, 'offline: account unchanged');
  check((await local(pa)).casual?.some((p) => p.name === N('Offline')), 'offline: the device keeps the new person');
  await A.ctx.setOffline(false); await pa.evaluate(() => window.dispatchEvent(new Event('online'))); await settle(4000);
  if (!(await smokePeople()).some((p) => p.person_name === N('Offline'))) { await edit(pa, () => {}); await settle(4000); }
  check((await smokePeople()).filter((p) => p.person_name === N('Offline')).length === 1, 'reconnect: the offline addition uploads exactly once');

  // ── 7. Older clients cannot write directly ──────────────────────────────
  const countBefore = (await smokePeople()).length;
  const del = await rest(`conversation_people?user_id=eq.${uid}`, { method: 'DELETE' });
  const ins = await rest('conversation_people', { method: 'POST', body: { user_id: uid, person_name: N('Direct'), box_name: 'casual' } });
  const upd = await rest(`conversation_people?user_id=eq.${uid}`, { method: 'PATCH', body: { person_note: '' } });
  const mdel = await rest(`submitted_events?user_id=eq.${uid}`, { method: 'DELETE' });
  check([del, ins, upd, mdel].every((r) => r.status === 401 || r.status === 403) && (await smokePeople()).length === countBefore,
    'older-build writes (delete-all, insert, overwrite, delete marks) are refused; nothing changed', [del.status, ins.status, upd.status, mdel.status]);

  // ── 8. Removal is archived server-side ──────────────────────────────────
  const off = (await smokePeople()).find((p) => p.person_name === N('Offline'));
  await pa.evaluate((a) => deleteConversation(a, 'casual'), N('Offline')); await settle();
  const arch = (await rest(`conversation_people_removed?select=record_id&record_id=eq.${off?.record_id}`)).data || [];
  check(!(await smokePeople()).some((p) => p.person_name === N('Offline')) && arch.length === 1, 'remove: gone from the list, archived in conversation_people_removed');

  check(A.errors.length === 0 && B.errors.length === 0, 'no page errors', [...A.errors, ...B.errors]);
} catch (e) {
  failures++; console.log('FAIL ' + e.message);
} finally {
  // ── Cleanup: remove every ZZ-SMOKE person and mark through the app ───────
  try {
    if (A && uid) {
      await A.ctx.setOffline(false);
      await A.page.reload(); await settle(3000);
      await A.page.evaluate(() => {
        const smoke = (n) => String(n).startsWith('ZZ-SMOKE-') || /-ZZ-SMOKE-/.test(String(n));
        for (const box of Object.keys(conversations)) conversations[box] = conversations[box].filter((p) => !smoke(p.name));
        for (const k of ['spiritual', 'discovery']) for (const n of [...submittedEvents[k]]) if (smoke(n)) submittedEvents[k].delete(n);
        submittedGreenLights = submittedGreenLights.filter((n) => !smoke(n));
        localStorage.setItem('submittedGreenLights', JSON.stringify(submittedGreenLights));
        saveConversations();
      });
      await settle(5000);
      const left = (await people()).filter((p) => isSmoke(p.person_name));
      const leftMarks = ((await rest(`submitted_events?select=person_name&user_id=eq.${uid}`)).data || []).filter((m) => isSmokeMark(m.person_name));
      check(left.length === 0 && leftMarks.length === 0, 'cleanup: no ZZ-SMOKE people or marks left in the account', { left: left.length, leftMarks: leftMarks.length });
      console.log(`\nArchive cleanup (owner, Supabase SQL editor), when you are done reviewing:\n  delete from public.conversation_people_removed where user_id = '${uid}' and person->>'person_name' like 'ZZ-SMOKE-%';`);
    }
  } catch (e) { failures++; console.log('FAIL cleanup: ' + e.message); }
  await browser.close();
}
console.log(failures ? `\nPRODUCTION SMOKE: ${failures} FAILED (${RUN})` : `\nPRODUCTION SMOKE PASSED (${RUN})`);
process.exit(failures ? 1 : 0);
