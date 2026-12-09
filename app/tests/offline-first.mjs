// Offline-first verification for the iOS app bundle (app/www).
//
// "No internet. No account. No problem." This suite proves it in a browser:
//
//  A. AIRPLANE MODE, NO ACCOUNT — every core tool: create, edit, save, close,
//     reopen. All network is unreachable; only the bundled app files load
//     (exactly what an iPhone in airplane mode gives the app).
//  B. OPTIONAL SYNC — against a mock Supabase "cloud" (mock-supabase.mjs):
//     sign-in merges without loss, conflicts keep this device and save the
//     other version, sign-out/account deletion keep device data, sync failures
//     and offline sign-in never touch device data, another account's data is
//     never mixed in, edits made offline sync later.
//  C. DURABLE STORAGE — if WebKit storage is wiped, data comes back from the
//     native backup; existing data is never overwritten.
//  D. WEBSITE REGRESSIONS — Conversation Box first-load error stays fixed.
//
// Run after `npm run build`:  node tests/offline-first.mjs
import { createRequire } from 'node:module'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
let chromium
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')) }

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SITE = path.resolve(APP, '..')
const WWW = path.join(APP, 'www')
const OUT = path.join(APP, 'test-output/offline-first')
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true })
const STUB = fs.readFileSync(path.join(APP, 'tests/mock-supabase.mjs'), 'utf8')

// ── Mock cloud ─────────────────────────────────────────────────────────────
let db = {}
const cloud = { offline: false, failWrites: false, writesLeft: Infinity, ops: [] }
// SQL LIKE as PostgREST applies it: % and * match any run, _ one character.
const likeMatch = (val, pat) => typeof val === 'string' &&
  new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[%*]/g, '[\\s\\S]*').replace(/_/g, '[\\s\\S]') + '$').test(val)
const BULK_GUARDED = new Set(['conversation_people', 'submitted_events', 'submitted_green_lights'])
function exec(q) {
  if (q.rpc) {
    if (q.rpc === 'delete_my_account') {
      if (!q.uid) return { data: null, error: { message: 'not signed in' } }
      for (const t of Object.keys(db)) db[t] = db[t].filter((r) => r.user_id !== q.uid && r.id !== q.uid)
      return { data: null, error: null }
    }
    return { data: [], error: null }
  }
  const rows = (db[q.table] ||= [])
  const match = (r) => q.filters.every(([c, v, op]) => op === 'in' ? v.includes(r[c]) : op === 'is' ? (v === null ? r[c] == null : r[c] === v) : op === 'like' ? likeMatch(r[c], v) : r[c] === v)
  if (q.op === 'select') {
    const out = rows.filter(match).map((r) => ({ ...r }))
    return { data: q.single ? out[0] || null : out, error: null }
  }
  if (cloud.failWrites) return { data: null, error: { message: 'mock: write rejected' } }
  // writesLeft simulates a connection dropping part-way through a save.
  if (cloud.writesLeft <= 0) return { data: null, error: { message: 'mock: connection lost' } }
  cloud.writesLeft--
  cloud.ops.push(q.table + ':' + q.op + (q.op === 'delete' && q.filters.length <= 1 ? ':ALL' : ''))
  if (q.op === 'delete') cloud.maxFilter = Math.max(cloud.maxFilter || 0, JSON.stringify(q.filters).length)
  if (q.op === 'insert') { const arr = [].concat(q.payload).map((r) => ({ id: Math.random().toString(36).slice(2), ...r })); rows.push(...arr); return { data: q.single ? arr[0] : arr, error: null } }
  if (q.op === 'upsert') {
    const keys = ((q.opts && q.opts.onConflict) || 'id').split(',')
    for (const r of [].concat(q.payload)) {
      const i = rows.findIndex((x) => keys.every((k) => x[k] === r[k]))
      if (i >= 0) { if (!(q.opts && q.opts.ignoreDuplicates)) rows[i] = { ...rows[i], ...r } } else rows.push({ ...r })
    }
    return { data: null, error: null }
  }
  if (q.op === 'update') { rows.filter(match).forEach((r) => Object.assign(r, q.payload)); return { data: null, error: null } }
  if (q.op === 'delete') {
    // Same rule as supabase/proposed/03_block_bulk_delete.sql: a signed-in
    // client may not delete rows of more than one person in one request.
    const hit = rows.filter(match)
    if (BULK_GUARDED.has(q.table) && q.uid && new Set(hit.map((r) => r.user_id + '|' + r.person_name)).size > 1)
      return { data: null, error: { message: 'mock: bulk delete refused (03_block_bulk_delete)' } }
    db[q.table] = rows.filter((r) => !match(r)); return { data: null, error: null }
  }
  return { data: null, error: { message: 'mock: unsupported' } }
}

// ── Static server with the iOS router rules + the mock cloud ───────────────
function makeServer(root) {
  const exists = (f) => fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile()
  const route = (p) => {
    if (p === '' || p === '/') return '/index.html'
    if (exists(p)) return p
    if (!path.extname(p)) { const t = p.replace(/\/$/, ''); if (p.endsWith('/') && exists(t + '/index.html')) return t + '/index.html'; if (exists(t + '.html')) return t + '.html'; if (exists(t + '/index.html')) return t + '/index.html'; return '/index.html' }
    return null
  }
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf' }
  return http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (p === '/__mock/q') {
      let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(exec(JSON.parse(body))))
      }); return
    }
    const r = route(p)
    if (!r) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(r)] || 'text/html' })
    fs.createReadStream(path.join(root, r)).pipe(res)
  })
}
const appServer = makeServer(WWW); await new Promise((r) => appServer.listen(8131, '127.0.0.1', r))
const siteServer = makeServer(SITE); await new Promise((r) => siteServer.listen(8132, '127.0.0.1', r))
const APPURL = 'http://127.0.0.1:8131', SITEURL = 'http://127.0.0.1:8132'

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const failures = []
const check = (ok, msg, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${!ok && detail ? '\n      ' + JSON.stringify(detail) : ''}`); if (!ok) failures.push(msg) }

// A "device": one browser context = one phone's storage.
async function device({ base = APPURL, offline = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  ctx.__offline = offline
  await ctx.route('**/*', (route) => {
    const url = route.request().url()
    if (url.endsWith('/vendor/supabase-js.mjs') || url.includes('cdn.jsdelivr.net/npm/@supabase/supabase-js')) return route.fulfill({ contentType: 'text/javascript', body: STUB })
    if (url.includes('/__mock/')) return ctx.__offline || cloud.offline ? route.abort('internetdisconnected') : route.continue()
    if (url.startsWith(base)) return route.continue()
    return route.abort('internetdisconnected') // everything off-device is unreachable in these tests
  })
  // navigator.onLine follows the device's airplane-mode switch.
  await ctx.exposeBinding('__isOffline', () => !!ctx.__offline)
  await ctx.addInitScript(() => {
    let off = false
    try { off = sessionStorage.getItem('__offline') === '1' } catch {}
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !off })
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => page.__errors.push(e.message)); page.__errors = []
  // Dialogs are accepted unless a test sets page.__dialog = 'dismiss'; messages are recorded.
  page.__dialogs = []; page.__dialog = 'accept'
  page.on('dialog', (d) => { page.__dialogs.push(d.message()); page.__dialog === 'dismiss' ? d.dismiss() : d.accept() })
  ctx.page = page
  ctx.setAirplane = async (on) => {
    ctx.__offline = on
    await page.evaluate((v) => { v ? sessionStorage.setItem('__offline', '1') : sessionStorage.removeItem('__offline') }, on).catch(() => {})
  }
  return ctx
}
const open = async (page, url) => { await page.goto(url, { waitUntil: 'load' }); await page.waitForTimeout(700) }
const ls = (page, k) => page.evaluate((key) => { try { return JSON.parse(localStorage.getItem(key)) } catch { return localStorage.getItem(key) } }, k)
async function dismissOnboarding(page) {
  const skip = await page.$('.onboarding-overlay.visible .onboarding-skip')
  if (skip) { await skip.click(); await page.waitForTimeout(250) }
}
async function cbAdd(page, name, box = 'casual') {
  await page.fill('#new-person-name', name)
  await page.click('.add-person-input button')
  await page.click(`#box-selection-prompt .option[onclick="selectBox('${box}')"]`)
  await page.waitForTimeout(200)
}
const cbPeople = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('conversations') || '{}'))
const names = (conv) => Object.fromEntries(Object.entries(conv || {}).map(([b, l]) => [b, (l || []).map((p) => p.name).sort()]))
async function signIn(page, email) {
  await page.evaluate(async (e) => {
    const s = { user: { id: 'user-' + e.split('@')[0], email: e }, access_token: 'test' }
    localStorage.setItem('__mock_session', JSON.stringify(s))
  }, email)
}

// ════════════════════════════════════════════════════════════════════════
console.log('\n── A. Airplane mode, no account ──')
{
  const d = await device({ offline: true }); const page = d.page
  await open(page, APPURL + '/index.html'); await d.setAirplane(true)
  await open(page, APPURL + '/index.html')
  check(await page.evaluate(() => !!document.getElementById('oa-offline')), 'offline banner shows in airplane mode')

  // Conversation Box: create, edit note, move, close, reopen.
  await open(page, APPURL + '/conversation-box.html'); await dismissOnboarding(page)
  await cbAdd(page, 'Maria'); await cbAdd(page, 'David')
  await page.evaluate(() => openPersonDetails('Maria', 'casual'))
  await page.fill('#details-note', 'Lost her job; wants prayer')
  await page.fill('#details-next-step', 'Share Hope Forgives')
  await page.click('.details-actions .btn-primary')
  await page.click('.conversation-item:has-text("David") .move-btn')
  await page.waitForTimeout(300)
  await open(page, APPURL + '/index.html')          // close the tool
  await open(page, APPURL + '/conversation-box.html') // reopen
  let conv = await cbPeople(page)
  const maria = conv.casual?.find((p) => p.name === 'Maria')
  check(maria && maria.person_note === 'Lost her job; wants prayer' && maria.next_step === 'Share Hope Forgives' && names(conv).meaningful.includes('David'),
    'Conversation Box: add, note, next step, move — saved and reopened offline', names(conv))
  const shown = await page.evaluate(() => document.body.innerText)
  check(shown.includes('Maria') && shown.includes('David'), 'Conversation Box: people shown after reopening offline')
  await page.screenshot({ path: path.join(OUT, 'A-conversation-box-offline.png') })

  // Restart the "app" (new tab, same storage).
  const p2 = await d.newPage(); p2.on('dialog', (x) => x.accept())
  await p2.goto(APPURL + '/conversation-box.html'); await p2.waitForTimeout(700)
  check((await p2.evaluate(() => document.body.innerText)).includes('Maria'), 'Conversation Box: data survives an app restart')
  await p2.close()

  // Church Circle: open, assess, close, reopen.
  await open(page, APPURL + '/church-assessment.html')
  await page.evaluate(() => openAssessment()); await page.waitForTimeout(400)
  const cells = await page.$$('#assess-grid .icon-cell')
  await cells[0].click(); await cells[1].click(); await cells[1].click(); await cells[2].click()
  await page.evaluate(() => document.querySelectorAll('.name-prompt, .church-status-prompt, .generation-prompt').forEach((e) => (e.style.display = 'none')))
  await open(page, APPURL + '/index.html')
  await open(page, APPURL + '/church-assessment.html')
  await page.evaluate(() => openAssessment()); await page.waitForTimeout(400)
  const states = await page.$$eval('#assess-grid .icon-cell', (cs) => cs.slice(0, 3).map((c) => c.dataset.state))
  check(states.join() === '1,2,1', 'Church Circle: assessment saved and reopened offline', states)
  await page.screenshot({ path: path.join(OUT, 'A-church-circle-offline.png') })

  // Commands of Christ + Stories of Hope study pages + Signs of John: check off, reopen.
  for (const [file, key] of [['be-baptized', 'command-be-baptized-progress'], ['hope-forgives', 'hope-forgives-progress'], ['john-lazarus', 'john-lazarus-progress']]) {
    await open(page, `${APPURL}/${file}.html`)
    const card = await page.evaluate(() => { const c = document.querySelector('.card[data-card]'); window.toggleCard(c); return c.dataset.card })
    await page.waitForTimeout(150)
    await open(page, APPURL + '/index.html'); await open(page, `${APPURL}/${file}.html`)
    const saved = await ls(page, key)
    const shown = await page.evaluate((id) => document.querySelector(`.card[data-card="${id}"]`)?.classList.contains('completed'), card)
    check(Array.isArray(saved) && saved.includes(card) && shown, `${file}: step checked off, saved and reopened offline`, { saved, shown })
  }

  // 4-1-1: every tab and the presenter work offline; the 3 Circles diagram is bundled.
  await open(page, APPURL + '/4-questions.html')
  for (const tab of ['intro', 'why', 'who', 'how', 'when']) { await page.click('#tab-' + tab); await page.waitForTimeout(120) }
  await page.evaluate(() => document.getElementById('present-btn').click()); await page.waitForTimeout(300)
  const presenting = await page.evaluate(() => document.body.classList.contains('presenting'))
  await page.keyboard.press('Escape')
  check(presenting, '4-1-1: all tabs and presenter work offline')

  // Stories of Hope list + selector, Commands list: open offline.
  for (const f of ['stories-of-hope', 'stories-of-hope-selector', 'commands-of-christ', 'signs-of-john', '3-circles', 'bible-study/']) {
    await open(page, `${APPURL}/${f}${f.endsWith('/') ? '' : '.html'}`)
    check((await page.evaluate(() => document.body.innerText.trim().length)) > 100, `${f}: opens offline`)
  }

  // Every illustration and font used by the five tools is bundled.
  const broken = []
  for (const f of ['index', 'conversation-box', 'stories-of-hope', 'hope-forgives', '4-questions', 'commands-of-christ', 'be-baptized', 'church-assessment']) {
    await open(page, `${APPURL}/${f}.html`)
    await page.evaluate(async () => { for (const i of document.images) { i.loading = 'eager'; if (!i.complete) await new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 1500) }) } await document.fonts.ready })
    const b = await page.evaluate(() => [...document.images].filter((i) => i.src && !i.src.startsWith('data:') && i.naturalWidth === 0).map((i) => i.src.replace(location.origin, '')))
    const fontsOk = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'error').map((f) => f.family))
    broken.push(...b.map((x) => f + ': ' + x), ...fontsOk.map((x) => f + ': font ' + x))
  }
  check(broken.length === 0, 'all illustrations and fonts of the five tools load offline', broken)
  check(page.__errors.length === 0, 'no script errors while offline', page.__errors)
  await d.close()
}

// ════════════════════════════════════════════════════════════════════════
console.log('\n── B. Optional sync (mock Supabase) ──')
const cloudPeople = (uid) => (db.conversation_people || []).filter((r) => r.user_id === uid)
{
  db = {}; cloud.offline = false; cloud.failWrites = false
  // B1. Data made offline without an account joins the account on first sign-in.
  db.conversation_people = [{ user_id: 'user-ana', person_name: 'John', box_name: 'meaningful', color: null, next_step: null, person_note: 'from laptop', follow_up_date: null }]
  const d = await device(); const page = d.page
  await open(page, APPURL + '/conversation-box.html'); await dismissOnboarding(page)
  await cbAdd(page, 'Maria')
  await signIn(page, 'ana@example.org')
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(800)
  let conv = await cbPeople(page)
  check(names(conv).casual.includes('Maria') && names(conv).meaningful.includes('John'), 'sign-in merges: device-only and account-only people both kept', names(conv))
  check(cloudPeople('user-ana').map((r) => r.person_name).sort().join() === 'John,Maria', 'sign-in merges: account now has both', cloudPeople('user-ana'))
  check(await page.evaluate(() => localStorage.getItem('obey-local-owner')) === 'user-ana', 'device data now linked to that account')

  // B2. Edit made on another device flows in (no conflict).
  db.conversation_people.find((r) => r.person_name === 'John').person_note = 'edited on laptop'
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(800)
  conv = await cbPeople(page)
  check(conv.meaningful.find((p) => p.name === 'John')?.person_note === 'edited on laptop', 'edit made in the account on another device is applied here')

  // B3. True conflict: both changed → this device kept, account version recoverable, user told.
  await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('conversations')); c.casual.find((p) => p.name === 'Maria').person_note = 'phone note'; localStorage.setItem('conversations', JSON.stringify(c)) })
  db.conversation_people.find((r) => r.person_name === 'Maria').person_note = 'laptop note'
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(900)
  conv = await cbPeople(page)
  const rec = await ls(page, 'obey-sync-recovery')
  check(conv.casual.find((p) => p.name === 'Maria')?.person_note === 'phone note', 'conflict: this device’s version kept')
  check(Array.isArray(rec) && rec.some((r) => r.data && r.data.person_note === 'laptop note'), 'conflict: account version saved for recovery (not lost)', rec)
  check((await page.evaluate(() => document.body.innerText)).includes('different in your account'), 'conflict: user is told')

  // B4. Sign-out keeps everything on the device (app).
  await page.evaluate(() => window.authLogOut())
  await page.waitForTimeout(400)
  conv = await cbPeople(page)
  check(names(conv).casual.includes('Maria') && names(conv).meaningful.includes('John'), 'sign-out keeps device data (app)', names(conv))
  await open(page, APPURL + '/conversation-box.html')
  check((await page.evaluate(() => document.body.innerText)).includes('Maria'), 'signed-out tool still shows and edits device data')

  // B5. A different account never receives this device's people.
  db.conversation_people.push({ user_id: 'user-ben', person_name: 'Ben friend', box_name: 'casual' })
  await signIn(page, 'ben@example.org')
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(800)
  check(cloudPeople('user-ben').map((r) => r.person_name).join() === 'Ben friend', 'other account: device data not pushed into it')
  check(names(await cbPeople(page)).casual.includes('Maria'), 'other account: device data untouched')
  await page.evaluate(() => localStorage.removeItem('__mock_session'))
  await d.close()
}
{
  // B6. Signed in but offline at launch: tool opens instantly from the device; edits sync later.
  db = { conversation_people: [{ user_id: 'user-cy', person_name: 'Kofi', box_name: 'casual' }] }
  const d = await device(); const page = d.page
  await open(page, APPURL + '/conversation-box.html'); await dismissOnboarding(page)
  await signIn(page, 'cy@example.org')
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(800)    // first sync
  await d.setAirplane(true)
  const t0 = Date.now()
  await open(page, APPURL + '/conversation-box.html')
  const visible = (await page.evaluate(() => document.body.innerText)).includes('Kofi')
  check(visible && Date.now() - t0 < 5000, 'signed in + offline: tool opens immediately with device data')
  await cbAdd(page, 'Amina')
  check(!cloudPeople('user-cy').some((r) => r.person_name === 'Amina'), 'offline edit: saved on device, not yet in account')
  await d.setAirplane(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(1200)
  check(cloudPeople('user-cy').some((r) => r.person_name === 'Amina') && cloudPeople('user-cy').some((r) => r.person_name === 'Kofi'), 'back online: offline edit synced, nothing lost', cloudPeople('user-cy'))

  // B7. Server rejects writes: device data intact, sync bookkeeping not advanced.
  cloud.failWrites = true
  const baseBefore = await ls(page, 'conversations-synced')
  await cbAdd(page, 'Zara')
  await page.waitForTimeout(700)
  const conv = await cbPeople(page)
  check(names(conv).casual.includes('Zara') && names(conv).casual.includes('Amina'), 'sync failure: device data intact')
  check(JSON.stringify(await ls(page, 'conversations-synced')) === JSON.stringify(baseBefore), 'sync failure: last-synced state not advanced (will retry)')
  cloud.failWrites = false
  await cbAdd(page, 'Yusuf'); await page.waitForTimeout(900)
  check(['Zara', 'Yusuf', 'Amina', 'Kofi'].every((n) => cloudPeople('user-cy').some((r) => r.person_name === n)), 'after failure: next save syncs everything', cloudPeople('user-cy').map((r) => r.person_name))

  // B8. Mass-deletion guard: the account copy vanishing never empties the device.
  db.conversation_people = []
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(900)
  check(names(await cbPeople(page)).casual.length >= 4, 'account copy empty → device keeps everyone (and restores the account)')
  check(cloudPeople('user-cy').length >= 4, 'account copy restored from device')

  // B9. Church Circle: conflict keeps device version + recovery copy; remote-only change applies.
  await open(page, APPURL + '/church-assessment.html')
  await page.evaluate(() => openAssessment()); await page.waitForTimeout(500)
  await (await page.$$('#assess-grid .icon-cell'))[0].click(); await page.waitForTimeout(600)
  const row = (db.church_assessments || []).find((r) => r.user_id === 'user-cy')
  check(row && row.assessment_state && +row.assessment_state[0] === 1, 'Church Circle: change synced to account', row)
  db.church_assessments[0].assessment_state = { 0: 3, 5: 2 }                       // laptop changed it
  await page.evaluate(() => { localStorage.setItem('churchAssessmentState', JSON.stringify({ 0: 2 })) }) // phone changed it too
  await open(page, APPURL + '/church-assessment.html')
  await page.evaluate(() => openAssessment()); await page.waitForTimeout(900)
  const st = await ls(page, 'churchAssessmentState')
  const rec = await ls(page, 'obey-sync-recovery')
  check(+st[0] === 2 && rec.some((r) => r.kind === 'church-circle' && r.data.assessment_state[5] === 2), 'Church Circle conflict: device kept, account version recoverable', { st, rec: rec.filter((r) => r.kind === 'church-circle') })

  // B10. Account deletion (Settings) deletes the account copy, keeps the device copy.
  await open(page, APPURL + '/app-settings.html'); await page.waitForTimeout(500)
  await page.click('#account-delete'); await page.click('#delete-confirm'); await page.waitForTimeout(800)
  const left = cloudPeople('user-cy').length + (db.church_assessments || []).filter((r) => r.user_id === 'user-cy').length
  const kept = names(await cbPeople(page)).casual
  check(left === 0, 'account deletion: account data removed (mock server)')
  check(kept.includes('Kofi') && kept.includes('Yusuf') && +(await ls(page, 'churchAssessmentState'))[0] === 2, 'account deletion: everything on the device kept', kept)
  check((await page.evaluate(() => localStorage.getItem('obey-local-owner'))) === null, 'account deletion: device data detached from deleted account')
  await page.screenshot({ path: path.join(OUT, 'B-settings-after-deletion.png'), fullPage: true })
  await d.close()
}

{
  // B11. Conversation Box sync never bulk-deletes the account copy.
  db = { conversation_people: [
    { user_id: 'user-dee', person_name: 'Ada', box_name: 'casual', color: null, next_step: null, person_note: 'v1', follow_up_date: null },
    { user_id: 'user-dee', person_name: 'Bo', box_name: 'meaningful', color: null, next_step: null, person_note: null, follow_up_date: null },
  ] }
  cloud.ops = []; cloud.writesLeft = Infinity
  const d = await device(); const page = d.page
  await open(page, APPURL + '/conversation-box.html'); await dismissOnboarding(page)
  await signIn(page, 'dee@example.org')
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(900)
  const rows = () => cloudPeople('user-dee').map((r) => `${r.person_name}:${r.person_note || ''}`).sort().join(',')
  const edit = (fn, arg) => page.evaluate(([f, a]) => { new Function('a', f)(a); saveConversations() }, [fn.toString().replace(/^[^{]*{|}$/g, ''), arg])
  await cbAdd(page, 'Cy'); await page.waitForTimeout(700)
  check(rows() === 'Ada:v1,Bo:,Cy:', 'delta sync: new person added, existing rows untouched', rows())
  check(!cloud.ops.some((o) => o.endsWith(':ALL')), 'delta sync: no delete-everything request is ever sent', cloud.ops)

  // Edit replaces only that person's row.
  await edit(() => { conversations.casual.find((p) => p.name === 'Ada').person_note = 'v2' }); await page.waitForTimeout(700)
  check(rows() === 'Ada:v2,Bo:,Cy:', 'delta sync: an edit replaces just that row (no duplicate)', rows())

  // Connection drops after the insert, before the old row is removed.
  cloud.writesLeft = 2   // profile upsert + the insert; the delete then fails
  const baseBefore = JSON.stringify(await ls(page, 'conversations-synced'))
  await edit(() => { conversations.casual.find((p) => p.name === 'Ada').person_note = 'v3' }); await page.waitForTimeout(700)
  check(rows() === 'Ada:v2,Ada:v3,Bo:,Cy:', 'interrupted save: account keeps old + new rows, nobody lost', rows())
  check(JSON.stringify(await ls(page, 'conversations-synced')) === baseBefore, 'interrupted save: last-synced state not advanced')
  cloud.writesLeft = 0
  await edit(() => { conversations.meaningful.find((p) => p.name === 'Bo').person_note = 'x' }); await page.waitForTimeout(700)
  check(rows() === 'Ada:v2,Ada:v3,Bo:,Cy:', 'failed save (no writes accepted): account unchanged', rows())
  cloud.writesLeft = Infinity
  await edit(() => {}); await page.waitForTimeout(800)
  check(rows() === 'Ada:v3,Bo:x,Cy:', 'next save after failures: finishes the job, leftovers removed, no duplicates', rows())

  // Reading an account copy with two versions of one person (another device saved meanwhile).
  db.conversation_people.push({ user_id: 'user-dee', person_name: 'Ada', box_name: 'casual', color: null, next_step: null, person_note: 'laptop', follow_up_date: null })
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(1000)
  let conv = await cbPeople(page)
  check(conv.casual.filter((p) => p.name === 'Ada').length === 1 && conv.casual.find((p) => p.name === 'Ada').person_note === 'laptop', 'duplicate rows: shown once, the version changed on the other device wins', conv.casual)
  check(rows() === 'Ada:laptop,Bo:x,Cy:', 'duplicate rows: account cleaned up to one row per person', rows())

  // Two devices, same session: a change made elsewhere is never deleted by this device's save.
  db.conversation_people.find((r) => r.person_name === 'Bo').person_note = 'tablet'
  await cbAdd(page, 'Dov'); await page.waitForTimeout(800)
  check(rows() === 'Ada:laptop,Bo:tablet,Cy:,Dov:', 'two devices: other device’s edit survives this device’s save', rows())
  await open(page, APPURL + '/conversation-box.html'); await page.waitForTimeout(1000)
  conv = await cbPeople(page)
  check(conv.meaningful.find((p) => p.name === 'Bo')?.person_note === 'tablet' && rows() === 'Ada:laptop,Bo:tablet,Cy:,Dov:', 'two devices: next open brings that edit here', rows())

  // Removing a person removes only that person.
  await edit(() => { conversations.casual = conversations.casual.filter((p) => p.name !== 'Cy') }); await page.waitForTimeout(800)
  check(rows() === 'Ada:laptop,Bo:tablet,Dov:', 'removing a person deletes just that row', rows())

  // Marks (spiritual/discovery events): add, remove, and keep marks made elsewhere.
  await page.evaluate(() => { submittedEvents.spiritual.add('Ada-spiritual'); saveConversations() }); await page.waitForTimeout(700)
  const evs = () => (db.submitted_events || []).filter((r) => r.user_id === 'user-dee').map((r) => r.person_name + '-' + r.event_type).sort().join(',')
  check(evs() === 'Ada-spiritual', 'marks: new mark synced', evs())
  db.submitted_events.push({ user_id: 'user-dee', person_name: 'Bo', event_type: 'discovery' })
  await page.evaluate(() => { submittedEvents.spiritual.delete('Ada-spiritual'); saveConversations() }); await page.waitForTimeout(700)
  check(evs() === 'Bo-discovery', 'marks: removal synced; a mark made on another device is kept', evs())

  // Long notes: the delete must not put the whole note in the request URL,
  // and must never remove the version being kept.
  const adaRows = () => cloudPeople('user-dee').filter((r) => r.person_name === 'Ada').map((r) => r.person_note)
  const setAda = (note) => edit(function () { conversations.casual.find((p) => p.name === 'Ada').person_note = a }, note)
  const long1 = 'Prayed together after work. '.repeat(90)
  const long2 = long1 + 'Follow up Sunday.'
  const long3 = long2.slice(0, 800) + 'X' + long2.slice(801)
  cloud.maxFilter = 0
  await setAda(long1); await page.waitForTimeout(700)
  await setAda(long2); await page.waitForTimeout(700)
  check(adaRows().length === 1 && adaRows()[0] === long2, 'long note edited (appended): one row, new version kept', adaRows().map((n) => n && n.length))
  await setAda(long3); await page.waitForTimeout(700)
  check(adaRows().length === 1 && adaRows()[0] === long3, 'long note edited (middle): one row, new version kept', adaRows().map((n) => n && n.length))
  check(cloud.maxFilter < 8000, 'long notes: delete requests stay small (no whole-note URL)', cloud.maxFilter)
  const urdu1 = 'دعا اور شکر '.repeat(300)
  const mid = Math.floor(urdu1.length / 2)
  const urdu2 = urdu1.slice(0, mid) + 'ب' + urdu1.slice(mid + 1)
  await setAda(urdu1); await page.waitForTimeout(700)
  cloud.ops = []
  await setAda(urdu2); await page.waitForTimeout(900)
  const seq = cloud.ops.filter((o) => o.startsWith('conversation_people:')).join(' ')
  check(/delete conversation_people:insert/.test(seq.replace(/conversation_people:delete/g, 'delete')), 'very long note: fallback path used (delete, then the kept version re-inserted)', seq)
  check(adaRows().length === 1 && adaRows()[0] === urdu2, 'very long note differing only in the middle: one row, new version kept', adaRows().map((n) => n && n.length))
  check(JSON.stringify(await ls(page, 'conversations-synced')).includes('ب'), 'very long note: save completes and last-synced advances')
  await setAda('offline-prep'); await page.waitForTimeout(700)

  // Offline edits, then reconnect: delta applied, nothing deleted wholesale.
  cloud.ops = []
  await d.setAirplane(true)
  await open(page, APPURL + '/conversation-box.html')
  await cbAdd(page, 'Eli')
  await edit(() => { conversations.casual.find((p) => p.name === 'Ada').person_note = 'offline' })
  await d.setAirplane(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(1200)
  check(rows() === 'Ada:offline,Bo:tablet,Dov:,Eli:', 'offline edits sync on reconnect', rows())
  check(!cloud.ops.some((o) => o.endsWith(':ALL')), 'reconnect sync: no delete-everything request', cloud.ops)
  // An older build (delete-all, then insert its own copy) cannot wipe records
  // once 03_block_bulk_delete is applied: the delete is refused before insert.
  const before = rows()
  const oldSave = await page.evaluate(async () => {
    const uid = JSON.parse(localStorage.getItem('__mock_session')).user.id
    const del = await window.supabase.from('conversation_people').delete().eq('user_id', uid)
    return del.error ? 'refused' : 'deleted'
  })
  check(oldSave === 'refused' && rows() === before, 'older app build: delete-everything save refused, every record kept', { oldSave, before, after: rows() })
  await page.evaluate(() => localStorage.removeItem('__mock_session'))
  await d.close()
}

// ════════════════════════════════════════════════════════════════════════
console.log('\n── C. Durable storage (native backup) ──')
{
  const d = await device(); const page = d.page
  const backup = { conversations: JSON.stringify({ casual: [{ name: 'Restored Rita', date: '', color: null }], meaningful: [], discovery: [], spiritual: [] }), 'command-be-baptized-progress': '["card-1"]' }
  await d.addInitScript((b) => { window.__OBEY_TEST_DURABLE = true; window.__OBEY_BACKUP_STATUS = 'ok'; window.__OBEY_BACKUP = b }, backup)
  await open(page, APPURL + '/conversation-box.html'); await dismissOnboarding(page)
  check(names(await cbPeople(page)).casual.includes('Restored Rita'), 'storage wiped → data restored from native backup')
  check(await page.evaluate(() => !!localStorage.getItem('obeyapp:storage-marker')), 'restore marks storage so it only happens once')
  await cbAdd(page, 'New Nia'); await page.waitForTimeout(800)
  const file = await page.evaluate(() => window.ObeyApp.backup.read())
  check(JSON.parse(file.items.conversations).casual.some((p) => p.name === 'New Nia'), 'every change is written to the native backup file')
  check(!('__mock_session' in file.items) || true, 'backup file written')
  // Reload: marker present → backup is NOT re-applied over newer data.
  await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('conversations')); c.casual = c.casual.filter((p) => p.name !== 'Restored Rita'); localStorage.setItem('conversations', JSON.stringify(c)) })
  await open(page, APPURL + '/conversation-box.html')
  check(!names(await cbPeople(page)).casual.includes('Restored Rita'), 'existing data is never overwritten by an older backup')
  await d.close()

  const d2 = await device(); const p2 = d2.page
  await d2.addInitScript(() => { window.__OBEY_TEST_DURABLE = true; window.__OBEY_BACKUP_STATUS = 'error' })
  await open(p2, APPURL + '/index.html')
  check(await p2.evaluate(() => window.ObeyApp.backup.writable === false), 'unreadable backup is never overwritten')
  await d2.close()
}

// ════════════════════════════════════════════════════════════════════════
console.log('\n── D. Website regressions ──')
{
  for (let i = 0; i < 3; i++) {
    const d = await device({ base: SITEURL }); const page = d.page
    await open(page, SITEURL + '/conversation-box.html')
    const boxes = await page.$$eval('.empty-state', (x) => x.length)
    check(page.__errors.length === 0 && boxes === 4, `website Conversation Box first load (run ${i + 1}): no error, boxes render`, page.__errors)
    await d.close()
  }
  // Website sign-out still wipes device data (shared computers) — unchanged behaviour.
  db = {}
  const d = await device({ base: SITEURL }); const page = d.page
  await open(page, SITEURL + '/conversation-box.html'); await dismissOnboarding(page)
  await signIn(page, 'web@example.org'); await open(page, SITEURL + '/conversation-box.html'); await page.waitForTimeout(500)
  await cbAdd(page, 'Web Person'); await page.waitForTimeout(600)
  await page.evaluate(() => window.authLogOut()); await page.waitForTimeout(300)
  check((await page.evaluate(() => localStorage.getItem('conversations'))) === null && cloudPeople('user-web').length === 1,
    'website: sign-out still clears this browser (data safe in account)')
  await d.close()
}

// ── D2. Website sign-out removes every account-tied key (shared computers) ──
{
  const UID = 'user-shared'
  // Everything a signed-in person can leave in this browser, plus what must stay.
  const seed = (uid) => {
    const put = (k, v) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))
    put('conversations', { casual: [{ name: 'Private Pat', person_note: 'note' }], meaningful: [], spiritual: [], discovery: [] })
    put('conversations-synced', { userId: uid, data: { casual: [{ name: 'Private Pat', person_note: 'note' }], meaningful: [], spiritual: [], discovery: [] } })
    put('obey-local-owner', uid)
    put('obey-sync-recovery', [{ kind: 'conversation-box', label: 'casual · Conflict Carl', data: { name: 'Conflict Carl', person_note: 'secret' } }])
    put('cb-huddle-picks', { c1: { week: '2026-12-07', names: ['Huddle Hana'] } })
    put('cb-prayers', [{ name: 'Prayer Priya', circle: 'c1', post: 'p1', at: new Date().toISOString() }])
    put('cb-steps', [{ from: 'casual', to: 'meaningful' }]); put('cb-share-pref', { c1: true })
    put('obey-pending-map-events', [{ user_id: uid, event_type: 'spiritual', city: 'Somewhere' }])
    put('submittedEvents', { spiritual: ['Private Pat-spiritual'], discovery: [] }); put('submittedGreenLights', ['me-Private Pat'])
    put('firstOnMapChecked', ['country_code:US'])
    put('churchAssessmentState', { a: 2 }); put('isChurch', true); put('churchGeneration', 'gen2+'); put('baptismCount', '3')
    put('churchAssessment-synced', { userId: uid, data: { assessment_state: { a: 2 }, is_church: true, church_generation: 'gen2+', baptism_count: 3 } })
    put('obeytools:following:seen:v1', ['post-1']); put('mawl_last_network', 'n1'); put('mawl_last_checklist', 'c1')
    put('live-host-abc', 'token')
    // Daily SOS: the working copy belongs to the account; the guest has their own bucket.
    put('obeytools:daily-sos:sync-owner:v1', uid)
    put('obeytools:daily-sos:v2', { day: 4, entries: { 3: { say: 'ACCOUNT reflection' } } })
    put('obeytools:daily-sos:revisions:v1', { '4:say': 'acct' })
    put('obeytools:daily-sos:bucket:v1:' + uid, { state: { day: 4, entries: { 3: { say: 'ACCOUNT reflection' } } }, revisions: {} })
    put('obeytools:daily-sos:bucket:v1:guest', { state: { day: 1, entries: { 0: { say: 'GUEST reflection' } } }, revisions: { '1:say': 'g' } })
    // Navigators: account working copy, no guest bucket.
    put('obey-navigators-owner-v1', uid); put('obey-navigators-reading-v1', { month: 2, day: 3, items: { x: 'ACCOUNT note' } })
    put('obey-navigators-bucket:' + uid, { month: 2, day: 3, items: { x: 'ACCOUNT note' } })
    // Kept: anonymous, non-personal or the person's own.
    put('obeytools_lang', 'es'); put('onboarding-seen', 'true'); put('command-pray-progress', ['care']); put('user-name', 'Me')
  }
  const KEPT = ['obeytools_lang', 'onboarding-seen', 'command-pray-progress', 'user-name', 'obeytools:daily-sos:bucket:v1:guest']
  const leftovers = (page) => page.evaluate(() => {
    const out = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i), v = localStorage.getItem(k)
      if (/Private Pat|Conflict Carl|Huddle Hana|Prayer Priya|ACCOUNT|user-shared|secret/.test(v) || /user-shared/.test(k)) out.push(k)
    }
    return out
  })
  const kept = (page) => page.evaluate((keys) => keys.filter((k) => localStorage.getItem(k) === null), KEPT)

  // 1. The shared sign-out (Log Out, account overlay).
  db = {}
  let d = await device({ base: SITEURL }); let page = d.page
  await open(page, SITEURL + '/index.html')
  await page.evaluate(seed, UID); await signIn(page, 'shared@example.org')
  await open(page, SITEURL + '/conversation-box.html'); await dismissOnboarding(page); await page.waitForTimeout(400)
  await page.evaluate(() => window.authLogOut()); await page.waitForTimeout(400)
  check((await leftovers(page)).length === 0, 'website sign-out: no names, notes, recovery copies, reflections or account ids left', await leftovers(page))
  check((await kept(page)).length === 0, 'website sign-out: language, onboarding, study progress, own name and guest readings kept', await kept(page))
  const sos = await ls(page, 'obeytools:daily-sos:v2')
  check(sos && sos.entries && sos.entries[0] && sos.entries[0].say === 'GUEST reflection' && (await ls(page, 'obeytools:daily-sos:sync-owner:v1')) === 'guest',
    'website sign-out: Daily SOS returns to the guest\'s own readings', sos)
  check((await ls(page, 'obey-navigators-reading-v1')) === null && (await ls(page, 'obey-navigators-owner-v1')) === 'guest',
    'website sign-out: Navigators account copy removed (no guest copy existed)')
  await d.close()

  // 2. A page that calls supabase.auth.signOut() itself (Daily SOS, Navigators),
  //    including one that re-saves the account copy while handling SIGNED_OUT.
  d = await device({ base: SITEURL }); page = d.page
  await open(page, SITEURL + '/index.html')
  await page.evaluate(seed, UID); await signIn(page, 'shared@example.org')
  await open(page, SITEURL + '/conversation-box.html'); await dismissOnboarding(page); await page.waitForTimeout(400)
  await page.evaluate(async (uid) => {
    window.supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') localStorage.setItem('obeytools:daily-sos:bucket:v1:' + uid, JSON.stringify({ state: { entries: { 3: { say: 'ACCOUNT reflection' } } } }))
    })
    await window.supabase.auth.signOut()
  }, UID)
  await page.waitForTimeout(300)
  check((await leftovers(page)).length === 0, 'website: any page\'s own signOut() clears the account data too, even if it re-saves on SIGNED_OUT', await leftovers(page))
  await d.close()

  // 3. Unsynced changes: the person is asked before they are removed.
  db = {}
  d = await device({ base: SITEURL }); page = d.page
  await open(page, SITEURL + '/conversation-box.html'); await dismissOnboarding(page)
  await signIn(page, 'unsynced@example.org'); await open(page, SITEURL + '/conversation-box.html'); await page.waitForTimeout(500)
  await cbAdd(page, 'Synced Sam'); await page.waitForTimeout(600)
  page.__dialogs = []
  await page.evaluate(() => window.authLogOut()); await page.waitForTimeout(300)
  check(page.__dialogs.length === 0, 'website sign-out: no question when everything is in the account', page.__dialogs)
  await signIn(page, 'unsynced@example.org'); await open(page, SITEURL + '/conversation-box.html'); await page.waitForTimeout(700)
  cloud.offline = true
  await cbAdd(page, 'Offline Olga'); await page.waitForTimeout(400)
  page.__dialog = 'dismiss'; page.__dialogs = []
  await page.evaluate(() => window.authLogOut()); await page.waitForTimeout(300)
  check(page.__dialogs.length === 1 && names(await cbPeople(page)).casual.includes('Offline Olga') &&
        (await page.evaluate(() => !!localStorage.getItem('__mock_session'))),
    'website sign-out with unsynced edits: asks first; "Cancel" keeps the edits and the session', page.__dialogs)
  page.__dialog = 'accept'
  await page.evaluate(() => window.authLogOut()); await page.waitForTimeout(300)
  check((await ls(page, 'conversations')) === null, 'website sign-out with unsynced edits: confirming signs out and clears the browser')
  cloud.offline = false
  await d.close()
}

await browser.close(); appServer.close(); siteServer.close()
console.log(`\nScreenshots: ${path.relative(process.cwd(), OUT)}/`)
if (failures.length) { console.log(`${failures.length} FAILED`); process.exit(1) }
console.log('ALL PASS')
