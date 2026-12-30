// App Store bundle content check (run after `npm run build`).
// The native app must ship only intended content: no ministry report, no
// personal giving or payment links, no developer test pages. The website keeps
// these pages; only app/www is checked here.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WWW = path.join(APP, 'www')
const SITE = path.resolve(APP, '..')
const failures = []
const check = (ok, msg, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${!ok && detail ? '\n      ' + JSON.stringify(detail) : ''}`); if (!ok) failures.push(msg) }

if (!fs.existsSync(WWW)) { console.error('app/www missing: run `npm run build` first'); process.exit(1) }
const files = []
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : files.push(p) } }
walk(WWW)
const rel = (p) => path.relative(WWW, p).split(path.sep).join('/')

const NOT_SHIPPED = ['2026-report/', 'assets/images/2026-report/', 'hope-for-the-rejected-live-test.html', 'live-join-test.html', 'google4e6ae98eb033b6e5.html', 'CNAME']
const shipped = files.map(rel).filter((f) => NOT_SHIPPED.some((x) => f === x || f.startsWith(x)))
check(shipped.length === 0, 'ministry report, its images and developer test pages are not in the app', shipped)

// Personal giving / payment links (App Store 3.1.1, 3.2.1(vi)).
const GIVING = /venmo\.com|cash\.app|paypal\.me|paypal\.com\/donate|give\.big\.life|buymeacoffee|patreon\.com|ko-fi\.com|gofundme\.com/i
const textFiles = files.filter((f) => /\.(html|js|mjs|json|css)$/.test(f))
const giving = textFiles.filter((f) => GIVING.test(fs.readFileSync(f, 'utf8'))).map(rel)
check(giving.length === 0, 'no personal giving or payment links anywhere in the app', giving)

const report = textFiles.filter((f) => /\/2026-report\b/.test(fs.readFileSync(f, 'utf8'))).map(rel)
check(report.length === 0, 'no page in the app links to the ministry report', report)

// Repo-only material never ships.
const repoOnly = files.map(rel).filter((f) => /^(supabase|scripts|docs|tests|\.github)\//.test(f) || f.endsWith('.md') || f.endsWith('.sql'))
check(repoOnly.length === 0, 'no repo-only files (SQL, docs, tests, markdown) in the app', repoOnly.slice(0, 10))

// Emailed links must open obey.tools, never capacitor://localhost.
const badRedirect = textFiles.filter((f) => /emailRedirectTo:\s*(window\.)?location\./.test(fs.readFileSync(f, 'utf8'))).map(rel)
check(badRedirect.length === 0, 'sign-in and invite emails link to the public website', badRedirect)

// iOS ends the app if a photo picker or Save Image is used without these texts.
const plist = fs.readFileSync(path.join(APP, 'ios/App/App/Info.plist'), 'utf8')
const manifest = fs.readFileSync(path.join(APP, 'ios/App/App/PrivacyInfo.xcprivacy'), 'utf8')
const project = fs.readFileSync(path.join(APP, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8')
check(manifest.includes('FileTimestamp') && project.includes('PrivacyInfo.xcprivacy in Resources */,'), 'privacy manifest is bundled and covers file dates')
for (const key of ['NSCameraUsageDescription', 'NSPhotoLibraryAddUsageDescription', 'NSLocationWhenInUseUsageDescription'])
  check(new RegExp(`<key>${key}</key>\\s*<string>[^<]{20,}</string>`).test(plist), `Info.plist explains ${key}`)

// The website still has the report (only the app excludes it).
check(fs.existsSync(path.join(SITE, '2026-report/index.html')), 'website keeps the ministry report')

console.log(failures.length ? `\n${failures.length} FAILED` : '\nALL PASS')
process.exit(failures.length ? 1 : 0)
