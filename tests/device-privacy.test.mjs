// Every browser storage key the website uses must be classified: either it is
// removed on website sign-out (device-privacy.js) or it is deliberately kept.
// A new key that is not classified fails this test, so personal data can't be
// added without deciding what happens to it on a shared computer.
// Behaviour is tested in a real browser in app/tests/offline-first.mjs (D2).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, dirname, join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PRIVATE_DEVICE_KEYS, PRIVATE_DEVICE_PREFIXES } from '../device-privacy.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKIP = new Set(['app', 'node_modules', '.git', '.github', 'tests', 'scripts', 'supabase', 'docs', 'assets', 'lang', 'band', 'redirect'])
// Band is outside this phase's scope (see docs/audit/band-security-note.md).
const SKIP_FILES = new Set(['band.html'])

// Removed on sign-out through the account buckets in device-privacy.js.
const BUCKETED = [
    'obeytools:daily-sos:v2', 'obeytools:daily-sos:revisions:v1', 'obeytools:daily-sos:sync-owner:v1', 'obeytools:daily-sos:bucket:v1:',
    'obey-navigators-reading-v1', 'obey-navigators-owner-v1', 'obey-navigators-bucket:',
]
// Kept on sign-out, with the reason.
const KEPT = {
    'user-name': 'the person\'s own display name, set without an account',
    'supabase.gotrue-js.locks.debug': 'debug switch inside the bundled Supabase client, never set by the site',
    'obeytools:photos-off:v1': 'time only: profile photos are not available yet', 'obeytools:google-on:v1': 'whether Google sign-in is offered',
    'obeytools_lang': 'language', 'onboarding-seen': 'UI flag', 'onboarding-safety-seen': 'UI flag', 'loc-permission-seen': 'UI flag',
    'obeytools_install_banner_dismissed': 'UI flag', 'obeyapp_reminder': 'iOS reminder time',
    'obeytools:daily-sos:milestones:v1': 'reading milestone counts, no content',
    'obeytools:sos-email:requested:v1': 'UI flag: daily-email signup already offered', 'obeytools:sos-email:nudge-dismissed:v1': 'UI flag: date the email prompt was dismissed', 'obeytools:rs-home-bar:v1': 'UI flag: home Rise & Shine bar dismissed',
    'obeytools:daily-sos:preferences:v1': 'menu preference',
    'obeytools:sos-countdown-seen:v1': 'date the pre-fast countdown was last shown, a UI flag',
    'obeytools:sos-text-size:v1': 'Scripture text size, a display preference',
    'obeytools:story-progress:synced:v1': 'which lesson steps were last synced, plus a one-way fingerprint of the account; no names or account id',
    'obeytools:theme:v1': 'light or dark page theme, a display preference',
    'obeytools:fast21:level:v1': '21 Days page: which way to join was picked, a UI preference set without an account',
    'obeytools:daily-sos:v1': 'legacy pre-v2 guest copy, read once for migration',
    'vp_ticker_minimized': 'map display preference', 'vp_theme': 'map display preference', 'vp_overlay_compact': 'map display preference', 'vp_layer_state': 'map display preference',
    'obey.fast21.public-map.v1': 'only the publicly displayed signup total and approximate map dots',
    'obey.fast21.public-map.retry.v1': 'public map retry timestamp, no account data',
    'obeyapp:storage-marker': 'iOS storage marker',
}
const KEPT_PATTERNS = [
    [/-accordion-hint-seen$/, 'UI flag'],
    [/^john-[a-z-]+-progress(-steps)?$/, 'study progress, no names'],
    [/^(command|hope)-[a-z-]+-progress(-steps)?$/, 'study progress, no names'],
    [/^obey-proverbs-v1:/, 'Proverbs reading notes: device only, never sent to an account, so removing them would lose them (documented risk)'],
]

function files(dir, out = []) {
    for (const name of readdirSync(dir)) {
        if (SKIP.has(name) || SKIP_FILES.has(name)) continue
        const p = join(dir, name)
        if (statSync(p).isDirectory()) files(p, out)
        else if (['.html', '.js', '.mjs'].includes(extname(p)) || name === 'uco') out.push(p)
    }
    return out
}

function usedKeys() {
    const keys = new Map()
    const add = (k, f) => { if (!keys.has(k)) keys.set(k, f.slice(root.length + 1)) }
    for (const f of files(root)) {
        const src = readFileSync(f, 'utf8')
        // Literal keys: localStorage.getItem('x') / setItem("x", …) / removeItem(`x`)
        for (const m of src.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(\s*(['"`])([^'"`$]+)\1/g)) add(m[2], f)
        // Keys held in constants: FOO_KEY = 'x', KEY='x', stateKey='x', storageKey = 'x'
        // (data-story-key is a lesson's translation name and is never stored; data-story-progress-key is still checked.)
        for (const m of src.matchAll(/(?<!\bdata-story-)\b((?:[A-Z_]*KEY|[a-z]*[kK]ey|LS_[A-Z_]+|BUCKET_PREFIX))\s*=\s*(['"])([^'"]+)\2/g))
            if (!/ANON_KEY|API_KEY/.test(m[1])) add(m[3], f)
    }
    return keys
}

const isPrivate = (k) => PRIVATE_DEVICE_KEYS.includes(k) || PRIVATE_DEVICE_PREFIXES.some((p) => k.startsWith(p)) || BUCKETED.includes(k)
const isKept = (k) => k in KEPT || KEPT_PATTERNS.some(([re]) => re.test(k))

test('every storage key the website uses is classified for sign-out', () => {
    const unclassified = [...usedKeys()].filter(([k]) => !isPrivate(k) && !isKept(k)).map(([k, f]) => `${k} (${f})`)
    assert.deepEqual(unclassified, [], 'Classify these keys in device-privacy.js (removed) or in this test (kept):')
})

test('the keys found in the audit as left behind are now removed on sign-out', () => {
    for (const k of ['obey-sync-recovery', 'cbMarks-synced', 'conversations-synced', 'cb-huddle-picks', 'cb-prayers', 'cb-steps', 'cb-share-pref', 'obey-pending-map-events'])
        assert.ok(PRIVATE_DEVICE_KEYS.includes(k), k)
})

test('no key is both removed and kept', () => {
    const both = [...PRIVATE_DEVICE_KEYS, ...BUCKETED].filter(isKept)
    assert.deepEqual(both, [])
})

test('every page that can sign out uses the shared client (sign-out goes through device-privacy.js)', () => {
    const supa = readFileSync(join(root, 'supabase.js'), 'utf8')
    assert.match(supa, /import \{ clearAccountDeviceData \} from '\.\/device-privacy\.js'/)
    assert.match(supa, /supabase\.auth\.signOut = async function/)
    for (const f of files(root)) {
        const src = readFileSync(f, 'utf8')
        if (/createClient\(/.test(src) && !f.endsWith('supabase.js'))
            assert.fail(`${f.slice(root.length + 1)} creates its own Supabase client; sign-out there would skip the device wipe`)
    }
})

test('the website stores nothing in IndexedDB or sessionStorage (all device data is covered above)', () => {
    const hits = files(root).filter((f) => /\bindexedDB\b|\bsessionStorage\.(?:setItem|getItem)/.test(readFileSync(f, 'utf8')))
        .map((f) => f.slice(root.length + 1))
    assert.deepEqual(hits, [], 'New IndexedDB or sessionStorage use must be added to device-privacy.js and this test')
})
