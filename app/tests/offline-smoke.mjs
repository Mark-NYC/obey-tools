// Offline smoke test for the iOS web bundle (app/www).
//
// Serves www/ with the SAME path rules as the native ObeyRouter.swift
// (extensionless → .html, folder → index.html) and blocks every request that
// leaves the device, i.e. simulates airplane mode. Then, in an iPhone-sized
// WebKit-like viewport, it opens every page and asserts:
//   • no uncaught script errors
//   • no missing bundled files (404s)
//   • the native shell mounted, and the tab bar appears exactly on hub pages
//   • nothing overflows the phone width
//
// Uses Playwright's Chromium (pre-installed in CI / cloud sessions). This is
// NOT a substitute for testing on a real iPhone or the iOS Simulator.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
let chromium
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')) }

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WWW = path.join(APP, 'www')
const OUT = path.join(APP, 'test-output')
fs.mkdirSync(OUT, { recursive: true })
if (!fs.existsSync(path.join(WWW, 'index.html'))) { console.error('Run `npm run build` first.'); process.exit(1) }

// Mirror of ios/App/App/ObeyRouter.swift — keep in sync.
function route(p) {
  const exists = (f) => fs.existsSync(path.join(WWW, f)) && fs.statSync(path.join(WWW, f)).isFile()
  if (p === '' || p === '/') return '/index.html'
  if (exists(p)) return p
  if (!path.extname(p)) {
    const trimmed = p.replace(/\/$/, '')
    // Like GitHub Pages: "/x/" is the folder index, "/x" prefers x.html.
    if (p.endsWith('/') && exists(trimmed + '/index.html')) return trimmed + '/index.html'
    if (exists(trimmed + '.html')) return trimmed + '.html'
    if (exists(trimmed + '/index.html')) return trimmed + '/index.html'
    return '/index.html'
  }
  return null
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.ico': 'image/x-icon' }

const missing = []
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const r = route(p)
  if (!r || !path.join(WWW, r).startsWith(WWW)) { missing.push(p); res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(r)] || (path.extname(r) ? 'application/octet-stream' : 'text/html') })
  fs.createReadStream(path.join(WWW, r)).pipe(res)
})
await new Promise((r) => server.listen(8123, '127.0.0.1', r))
const BASE = 'http://127.0.0.1:8123'

const pages = fs.readdirSync(WWW).filter((f) => f.endsWith('.html') && f !== '404.html')
  .concat(['bible-study/', 'stories-of-hope/', 'band/', 'uco', 'commands-of-christ', 'conversation-box'])
const SHOTS = new Set(['index.html', 'commands-of-christ.html', 'be-baptized.html', 'stories-of-hope.html', 'app-settings.html', '4-questions.html', '3-circles.html', 'conversation-box.html'])

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true })
let external = 0
await context.route('**/*', (r) => {
  if (r.request().url().startsWith(BASE)) return r.continue()
  external++
  return r.abort('internetdisconnected')
})
await context.setOffline(false) // local server must stay reachable; externals are aborted above

// Bugs that also occur on the live website (same code, mobile emulation), not
// introduced by the app build. Reported, not hidden: they print as KNOWN.
const KNOWN_SITE_ISSUES = {
  // (empty — the Conversation Box first-load error was fixed; keep it that way)
}
const failures = []
const known = []
for (const file of pages) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const before = missing.length
  try {
    await page.goto(`${BASE}/${file}`, { waitUntil: 'load', timeout: 20000 })
    await page.waitForTimeout(600)
  } catch (e) { errors.push('navigation: ' + e.message) }
  if (await page.evaluate(() => !!document.querySelector('meta[http-equiv="refresh"]')).catch(() => true)) { await page.close(); continue }
  const r = await page.evaluate(() => ({
    shell: document.documentElement.classList.contains('oa-app'),
    bar: !!document.getElementById('oa-bar'),
    tabbar: !!document.querySelector('#oa-tabbar, [class*=tabbar]'),
    home: !!document.getElementById('oa-home'),
    study: !!document.querySelector('.study-back-only'),
    studyBack: !!document.querySelector('#oa-bar .oa-study-back'),
    settings: !!document.getElementById('oa-settings'),
    isHome: document.documentElement.classList.contains('oa-home'),
    overflow: document.documentElement.scrollWidth > innerWidth + 2,
  })).catch((e) => ({ evalError: e.message }))
  const problems = []
  if (r.evalError) problems.push(r.evalError)
  if (!r.shell) problems.push('native shell not mounted')
  if (!r.bar) problems.push('top bar missing')
  if (r.tabbar) problems.push('a tab bar is present (there must be none)')
  if (r.study ? (!r.studyBack || r.home || r.settings) : (!r.isHome && !r.home)) problems.push('incorrect navigation for screen')
  if (r.overflow) problems.push('horizontal overflow at 390px')
  const knownRe = KNOWN_SITE_ISSUES[file.replace(/\.html$/, '')]
  const realErrors = errors.filter((m) => !(knownRe && knownRe.test(m)))
  if (realErrors.length < errors.length) known.push(`${file}: ${errors.filter((m) => knownRe.test(m)).join(' | ')}`)
  if (realErrors.length) problems.push('script errors: ' + realErrors.join(' | '))
  if (missing.length > before) problems.push('missing files: ' + missing.slice(before).join(', '))
  if (SHOTS.has(file)) await page.screenshot({ path: path.join(OUT, file.replace(/\W+/g, '_') + '.png') })
  console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${file}${problems.length ? '\n      ' + problems.join('\n      ') : ''}`)
  if (problems.length) failures.push(file)
  await page.close()
}

// Behaviour checks on the shell itself.
const page = await context.newPage()
await page.goto(`${BASE}/index.html`)
await page.click('a.btn-commands')
await page.waitForURL(/commands-of-christ/)
await page.click('#oa-home')
await page.waitForURL(/\/(index(\.html)?)?$/)
console.log('PASS  Home button returns to the tool-selection screen')

const rewritten = await page.evaluate(() => ({
  url: window.ObeyApp.toPublicUrl('/be-baptized.html?x=1'),
  root: window.ObeyApp.toPublicUrl('/index.html'),
}))
const okUrls = rewritten.url === 'https://obey.tools/be-baptized?x=1' && rewritten.root === 'https://obey.tools/'
console.log(`${okUrls ? 'PASS' : 'FAIL'}  shared links point at https://obey.tools (${rewritten.url}, ${rewritten.root})`)
if (!okUrls) failures.push('public URL rewrite')

// The shell must never restyle the website: its tokens stay intact.
const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ot-accent').trim())
console.log(`${accent.toUpperCase() === '#00D084' ? 'PASS' : 'FAIL'}  site design tokens untouched (--ot-accent ${accent})`)
if (accent.toUpperCase() !== '#00D084') failures.push('design tokens')

await page.goto(`${BASE}/app-settings.html`)
await page.waitForTimeout(400)
const hiddenOk = await page.evaluate(() => ['account-signout', 'account-delete'].every((id) => getComputedStyle(document.getElementById(id)).display === 'none'))
console.log(`${hiddenOk ? 'PASS' : 'FAIL'}  signed-out Settings hides Sign out / Delete account`)
if (!hiddenOk) failures.push('settings signed-out state')

await page.goto(`${BASE}/3-circles.html`)
await page.evaluate(() => { const a = document.createElement('a'); a.href = 'https://obey.tools/gather'; a.id = 'x'; a.textContent = 'x'; document.body.prepend(a) })
await page.click('#x')
await page.waitForURL(/\/gather$/)
console.log('PASS  obey.tools links open the bundled page in-app')


/* All seven studies share one UI; their existing passage and progress IDs stay distinct. */
const hopeStories = [
  {
    "file": "hope-for-the-rejected.html",
    "key": "hope-rejected-progress",
    "page": "hope_rejected",
    "ref": "LUK 7:36-50",
    "verses": 15
  },
  {
    "file": "hope-changes-things.html",
    "key": "hope-changes-things-progress",
    "page": "hope_changes",
    "ref": "LUK 19:1-10",
    "verses": 10
  },
  {
    "file": "hope-for-the-nonreligious.html",
    "key": "hope-nonreligious-progress",
    "page": "hope_nonreligious",
    "ref": "LUK 18:9-17",
    "verses": 9
  },
  {
    "file": "hope-forgives.html",
    "key": "hope-forgives-progress",
    "page": "hope_forgives",
    "ref": "MAT 18:21-35",
    "verses": 15
  },
  {
    "file": "hope-is-waiting-for-you.html",
    "key": "hope-waiting-for-you-progress",
    "page": "hope_is_waiting",
    "ref": "LUK 15:11-32",
    "verses": 22
  },
  {
    "file": "hope-rose-from-the-dead.html",
    "key": "hope-rose-from-dead-progress",
    "page": "hope_rose_from_dead",
    "ref": "LUK 24:1-20",
    "verses": 20
  },
  {
    "file": "hope-through-death.html",
    "key": "hope-through-death-progress",
    "page": "hope_through_death",
    "ref": "LUK 23:26-43",
    "verses": 18
  }
]
for (const story of hopeStories) {
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${BASE}/${story.file}?lang=en`)
    await page.waitForFunction(() => window.i18n?.isReady && document.querySelectorAll('.accordion-step').length === 6)
    const rows = page.locator('.accordion-step')
    const expected = ['Loving Accountability', 'Hear the Story', 'Discover & Obey', 'Practice', 'Follow & Fish', 'Pray']
    if (JSON.stringify(await rows.locator('.accordion-title').allTextContents()) !== JSON.stringify(expected)) throw Error('unexpected titles')
    const icons = ['repent-icon.webp', 'word-icon.webp', 'word-icon.webp', 'go-make-disciples-icon.webp', 'repent-icon.webp', 'pray-icon.webp']
    if (JSON.stringify(await rows.locator('.story-step-icon img').evaluateAll(images => images.map(image => image.getAttribute('src').split('/').pop()))) !== JSON.stringify(icons)) throw Error('icon mismatch')
    await page.waitForFunction(() => [...document.querySelectorAll('.story-step-icon img')].every(image => image.complete && image.naturalWidth > 0))
    if (await page.locator('.accordion-summary, .accordion-section-label, .interaction-hint, [data-card="care"]').count()) throw Error('extra overview content')
    if (await page.locator('.story-phase').count() !== 3) throw Error('phase indicator missing')
    if (await page.locator('.story-pill-page .top-nav').isVisible() || await page.locator('#oa-bar .story-back').count() !== 1 || await page.locator('#oa-home, #oa-settings').count() !== 0) throw Error('incorrect native study navigation')
    await rows.nth(0).locator('.accordion-trigger').click()
    if (await page.locator('.accordion-overview a[href*="conversation-box"]').count()) throw Error('Conversation Box must not appear')
    const completion = rows.nth(0).locator('.complete-step-btn')
    const size = await completion.evaluate(button => ({ width: button.offsetWidth, height: button.offsetHeight, text: button.textContent.trim(), label: button.getAttribute('aria-label') }))
    if (size.width !== 44 || size.height !== 44 || size.text || !size.label) throw Error('completion control is not an accessible circle')
    await completion.click()
    await page.waitForFunction(() => {
      const completed = document.querySelector('.accordion-step.completed')
      return completed && getComputedStyle(completed).backgroundColor === 'rgb(255, 255, 255)' && getComputedStyle(completed.querySelector('.story-step-icon')).backgroundColor === 'rgb(255, 228, 154)'
    })
    if (await rows.nth(1).locator('.accordion-trigger').getAttribute('aria-expanded') !== 'true') throw Error('next step did not open')
    const instructions = rows.nth(1).locator('ol.story-instructions > li')
    if (await instructions.count() !== 3) throw Error('three ordered instructions required')
    if ((await instructions.nth(0).innerText()).trim() !== 'Leader: tell the story from memory.') throw Error('tell instruction missing')
    if (!(await instructions.nth(1).innerText()).includes('Read the story together.')) throw Error('read instruction missing')
    if ((await instructions.nth(2).innerText()).trim() !== 'Retell the story in your own words.') throw Error('retell instruction missing')
    await instructions.nth(1).locator('.bible-btn').click()
    const passage = instructions.nth(1).locator('[data-bible-ref]')
    if (await passage.getAttribute('data-bible-ref') !== story.ref || !(await passage.isVisible())) throw Error('wrong or hidden passage')
    if (await passage.locator('.bible-verse').count() !== story.verses) throw Error('Bible verse count mismatch')
    await instructions.nth(1).locator('.bible-btn').click()
    await rows.nth(4).locator('.accordion-trigger').click()
    await rows.nth(4).locator('.complete-step-btn').click()
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), story.key)
    if (!['accountability', 'follow-goal', 'fish-goal'].every(id => saved.includes(id))) throw Error('legacy progress IDs lost')
    await page.reload()
    await page.waitForFunction(() => document.querySelectorAll('.accordion-step.completed').length === 2)
    page.once('dialog', dialog => dialog.accept())
    await page.locator('.reset-section button').click()
    await page.waitForFunction(() => [...document.querySelectorAll('.accordion-step')].every(row => !row.classList.contains('completed') && getComputedStyle(row.querySelector('.story-step-icon')).backgroundColor === 'rgba(0, 0, 0, 0)'))
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 })
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2)) throw Error('horizontal overflow at ' + width)
      if (!(await page.locator('#oa-bar .oa-bar-row').evaluate(row => row.scrollWidth <= row.clientWidth + 1))) throw Error('header overflow at ' + width)
    }
    console.log('PASS  ' + story.file + ' shared story template and saved progress')
  } catch (error) {
    console.error('FAIL  ' + story.file + ': ' + error.message)
    failures.push(story.file + ' shared template')
  }
}
for (const [index, lang] of ['en','ar','bn','bo','de','es','ne','ru','si','ta','uk','ur'].entries()) {
  const story = hopeStories[index % hopeStories.length]
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${BASE}/${story.file}?lang=${lang}`)
    await page.waitForFunction(() => window.i18n?.isReady && document.querySelectorAll('.accordion-step').length === 6)
    const info = await page.evaluate(({page: key, lang}) => {
      const title = document.querySelector('h1').textContent.trim()
      return {
        translatedTitle: title === window.t(key + '.title'),
        lang: window.i18n.getLang(),
        dir: document.documentElement.dir,
        overflow: document.documentElement.scrollWidth > innerWidth + 2,
        labels: [...document.querySelectorAll('.accordion-title')].map(el => el.textContent.trim())
      }
    }, {page:story.page,lang})
    if (!info.translatedTitle || info.lang !== lang || info.dir !== (['ar','ur'].includes(lang) ? 'rtl' : 'ltr') || info.overflow || info.labels.some(label => !label || label.startsWith('story_study.'))) throw Error('translation or layout mismatch')
    await page.locator('.accordion-step').nth(1).locator('.accordion-trigger').click()
    if (await page.locator('ol.story-instructions > li').count() !== 3) throw Error('ordered reading missing')
    console.log('PASS  Stories of Hope translation ' + lang)
  } catch (error) {
    console.error('FAIL  Stories of Hope ' + lang + ': ' + error.message)
    failures.push('story translation ' + lang)
  }
}


/* Commands of Christ pilot: eight pills, legacy cloud/local IDs, and the next command. */
try {
  await page.goto(`${BASE}/be-baptized.html?lang=en`)
  await page.waitForFunction(() => window.i18n?.isReady && document.querySelectorAll('.accordion-step').length === 8)
  const rows = page.locator('.accordion-step')
  if (JSON.stringify(await rows.locator('.accordion-title').allTextContents()) !== JSON.stringify(['Care & Worship','Follow & Fish','Vision','Hear the Story','Discover & Obey','Practice','Follow & Fish','Commission with Prayer'])) throw Error('wrong command steps')
  if (await page.locator('#oa-bar .story-back').count() !== 1) throw Error('missing command navigation')
  const care = rows.nth(0)
  if (!(await care.locator('.story-step-icon img').getAttribute('src')).endsWith('love-icon.webp')) throw Error('Care & Worship must use the heart')
  const visionIcon = page.locator('.accordion-step[data-primary="vision"] .story-step-icon img')
  if (!(await visionIcon.getAttribute('src')).endsWith('vision-icon.jpg')) throw Error('Vision must use the original eye icon')
  await page.waitForFunction(() => { const icon = document.querySelector('.accordion-step[data-primary="vision"] .story-step-icon img'); return icon?.complete && icon.naturalWidth > 0 })
  await care.locator('.accordion-trigger').click()
  const groups = care.locator('.command-bullet-group')
  if (await groups.count() !== 2) throw Error('Care and Worship must have separate groups')
  if (JSON.stringify(await groups.locator('.command-bullet-heading span').allTextContents()) !== JSON.stringify(['Care','Worship'])) throw Error('group headings missing')
  if (!(await groups.nth(0).locator('img').getAttribute('src')).endsWith('love-icon.webp') || !(await groups.nth(1).locator('img').getAttribute('src')).endsWith('worship-icon.webp')) throw Error('group icons incorrect')
  if (await groups.nth(0).locator('ul > li').count() !== 2 || await groups.nth(1).locator('ul > li').count() !== 3) throw Error('group bullet counts incorrect')
  if (!(await care.innerText()).includes('Praise God together.')) throw Error('worship prompts lost')
  await care.locator('.complete-step-btn').click()
  const combined = await page.evaluate(() => JSON.parse(localStorage.getItem('command-be-baptized-progress')))
  if (!['care','worship'].every(id => combined.includes(id))) throw Error('combined pill lost legacy IDs')
  await care.locator('.accordion-trigger').click()
  await care.locator('.complete-step-btn').click()
  await rows.nth(1).locator('.accordion-trigger').click()
  if (await rows.nth(1).locator('a[href*="conversation-box"]').count() !== 1) throw Error('missing Conversation Box')
  const lookBackFish = rows.nth(1).locator('ul.command-discovery-list > li')
  if (JSON.stringify(await lookBackFish.allTextContents()) !== JSON.stringify(['How did you obey Jesus?', 'Who did you share with?'])) throw Error('Look Back Follow & Fish must use bullets')
  const lookForwardFish = rows.nth(6).locator('ul.command-discovery-list > li')
  if (JSON.stringify(await lookForwardFish.allTextContents()) !== JSON.stringify(['What is Jesus asking you to obey?', 'Who needs to hear this story?'])) throw Error('Look Forward Follow & Fish must use bullets')
  await rows.nth(2).locator('.accordion-trigger').click()
  await rows.nth(2).locator('.command-inline-link').click()
  if (!(await page.locator('#visionPopup').isVisible())) throw Error('Church Circle not opened')
  await page.locator('#visionPopup .popup-close').click()
  await rows.nth(3).locator('.accordion-trigger').click()
  if (await rows.nth(3).locator('ol > li').count() !== 3) throw Error('reading order')
  await rows.nth(3).locator('.command-reading summary').click()
  if (!(await rows.nth(3).locator('[data-bible-ref="MAT 28:19-19"]').isVisible())) throw Error('command passage hidden')
  const commandReading = rows.nth(3).locator('[data-bible-ref="MAT 28:19-19"]')
  if (await commandReading.locator('.bible-translation').textContent() !== 'Christian Standard Bible' || !(await commandReading.locator('.bible-verse').textContent()).includes('Go, therefore, and make disciples')) throw Error('Command reading must use CSB')
  await rows.nth(3).locator('.bible-btn').click()
  if (!(await rows.nth(3).locator('[data-bible-ref="ACT 8:26-39"]').isVisible())) throw Error('story passage hidden')
  await rows.nth(3).locator('.complete-step-btn').click()
  const progress = await page.evaluate(() => ({ cards: JSON.parse(localStorage.getItem('command-be-baptized-progress')), steps: JSON.parse(localStorage.getItem('command-be-baptized-progress-steps')) }))
  if (!progress.cards.includes('teaching') || progress.cards.includes('discuss-god') || progress.steps.teaching.length !== 3) throw Error('legacy teaching/discovery mapping')
  const discovery = rows.nth(4).locator('ul.command-discovery-list > li')
  if (JSON.stringify(await discovery.allTextContents()) !== JSON.stringify(['What do we learn about God?', 'What do we learn about people?', 'Pray and listen.', 'How will you obey?'])) throw Error('Discover & Obey requires four bullet prompts')
  await rows.nth(4).locator('.complete-step-btn').click()
  await page.reload()
  await page.waitForFunction(() => document.querySelectorAll('.accordion-step.completed').length === 2)
  await rows.nth(5).locator('.accordion-trigger').click()
  if (await rows.nth(5).locator('a[href*="3-circles"]').count() !== 1) throw Error('missing 3 Circles')
  for (let index = 0; index < 8; index++) {
    const row = rows.nth(index)
    if ((await row.getAttribute('class')).includes('completed')) continue
    if (await row.locator('.accordion-trigger').getAttribute('aria-expanded') !== 'true') await row.locator('.accordion-trigger').click()
    await row.locator('.complete-step-btn').click()
  }
  if (!(await page.locator('#next-command-panel').isVisible())) throw Error('next command missing')
  page.once('dialog', dialog => dialog.accept())
  await page.locator('.reset-section .btn').click()
  if (await page.locator('.accordion-step.completed').count() || await page.locator('#next-command-panel').isVisible()) throw Error('reset did not clear command')
  console.log('PASS  Be Baptized eight-pill template, Bible, tools and legacy progress')
} catch (error) {
  console.error('FAIL  Be Baptized template: ' + error.message)
  failures.push('Be Baptized template')
}

/* Verify every command's individual data and shared eight-pill layout. */
const commandCases = [
  [
    "repent-and-believe",
    "command-repent-believe-progress",
    "MRK 1:15-15",
    "LUK 19:1-10",
    1,
    10,
    "be-baptized"
  ],
  [
    "be-baptized",
    "command-be-baptized-progress",
    "MAT 28:19-19",
    "ACT 8:26-39",
    1,
    13,
    "holy-spirit"
  ],
  [
    "holy-spirit",
    "command-holy-spirit-progress",
    "",
    "ACT 4:27-31",
    0,
    5,
    "the-word-of-god"
  ],
  [
    "the-word-of-god",
    "command-word-of-god-progress",
    "JHN 8:31-32",
    "JHN 15:1-17",
    2,
    17,
    "love-one-another"
  ],
  [
    "love-one-another",
    "command-love-one-another-progress",
    "JHN 15:12-12",
    "LUK 10:25-37",
    1,
    13,
    "lords-supper"
  ],
  [
    "lords-supper",
    "command-lords-supper-progress",
    "LUK 22:19-20",
    "LUK 22:7-20",
    2,
    14,
    "pray"
  ],
  [
    "pray",
    "command-pray-progress",
    "MAT 6:9-9",
    "MAT 6:5-15",
    1,
    11,
    "signs-and-wonders"
  ],
  [
    "signs-and-wonders",
    "command-signs-and-wonders-progress",
    "JHN 14:6-14",
    "LUK 5:17-26",
    9,
    10,
    "generosity"
  ],
  [
    "generosity",
    "command-generosity-progress",
    "MAT 6:1-4",
    "MRK 12:41-44",
    4,
    4,
    "worship"
  ],
  [
    "worship",
    "command-worship-progress",
    "MRK 12:28-34",
    "LUK 7:36-50",
    7,
    15,
    "go-make-disciples"
  ],
  [
    "go-make-disciples",
    "command-go-make-disciples-progress",
    "MAT 28:18-20",
    "LUK 10:1-11",
    3,
    11,
    "gather"
  ],
  [
    "gather",
    "command-gather-progress",
    "HEB 10:24-25",
    "ACT 2:36-47",
    2,
    12,
    "commands-of-christ"
  ]
]
for (const [name, key, commandRef, storyRef, commandCount, storyCount, next] of commandCases) {
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${BASE}/${name}.html?lang=en`)
    await page.waitForFunction(() => window.i18n?.isReady && document.querySelectorAll('.accordion-step').length === 8)
    const steps = page.locator('.accordion-step')
    if (JSON.stringify(await steps.locator('.accordion-title').allTextContents()) !== JSON.stringify(['Care & Worship','Follow & Fish','Vision','Hear the Story','Discover & Obey','Practice','Follow & Fish','Commission with Prayer'])) throw Error('shared layout missing')
    if (await page.locator('#oa-bar .oa-study-back').count() !== 1 || await page.locator('#oa-home, #oa-settings').count()) throw Error('wrong study navigation')
    const hearing = steps.nth(3)
    await hearing.locator('.accordion-trigger').click()
    if (commandRef) {
      await hearing.locator('.command-reading summary').click()
      const command = hearing.locator('[data-bible-ref="' + commandRef + '"]')
      if (!(await command.isVisible()) || await command.locator('.bible-verse').count() !== commandCount || await command.locator('.bible-translation').textContent() !== 'Christian Standard Bible') throw Error('command passage missing or wrong')
    } else if (await hearing.locator('.command-reading').count()) throw Error('Holy Spirit must not invent a command verse')
    await hearing.locator('.bible-btn').click()
    const story = hearing.locator('.inline-bible-wrap [data-bible-ref="' + storyRef + '"]')
    if (!(await story.isVisible()) || await story.locator('.bible-verse').count() !== storyCount) throw Error('original story missing or wrong')
    await hearing.locator('.complete-step-btn').click()
    const saved = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key)
    if (!saved?.includes('teaching')) throw Error('legacy progress key lost')
    await page.reload()
    await page.waitForFunction(() => document.querySelector('.accordion-step[data-primary="teaching"]')?.classList.contains('completed'))
    if ((await page.locator('#next-command-panel .nc-btn').getAttribute('href')).replace(/^\//,'').replace(/\.html$/,'') !== next) throw Error('next command changed')
    page.once('dialog', dialog => dialog.accept())
    await page.locator('.reset-section .btn').click()
    if (await steps.locator('.completed').count() || await page.locator('.accordion-step.completed').count()) throw Error('reset failed')
    console.log('PASS  ' + name + ' shared command, correct Scripture and saved progress')
  } catch (error) {
    console.error('FAIL  ' + name + ': ' + error.message)
    failures.push(name + ' command rollout')
  }
}

await browser.close()
server.close()
console.log(`\n${pages.length} pages checked offline, ${external} external requests blocked. Screenshots: ${path.relative(process.cwd(), OUT)}/`)
if (known.length) console.log(`KNOWN website issues (pre-existing, not app regressions):\n  ${known.join('\n  ')}`)
if (failures.length) { console.error(`${failures.length} FAILED: ${failures.join(', ')}`); process.exit(1) }
console.log('ALL PASS')
