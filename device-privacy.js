// device-privacy.js: what a website sign-out removes from this browser.
//
// The website is often used on shared or borrowed computers, so signing out
// removes everything on this device that belongs to the account or names
// other people (Conversation Box people and notes, prayer names, private
// reflections, church records, sync bookkeeping). The account keeps its copy;
// signing back in brings it back.
//
// Kept on sign-out (legitimate anonymous, offline use):
//   • language, onboarding and hint flags, display preferences
//   • study progress (command-*, hope-*, john-*): no names, never leaves a person exposed
//   • the person's own display name ('user-name'), set without an account
//   • Daily SOS and Navigators readings made as a guest (their 'guest' bucket)
//
// The iOS app is the person's own phone and promises "no account, no problem":
// it keeps device data on sign-out (window.ObeyApp.keepDeviceData).
//
// Every key a page stores is listed in docs/privacy-storage.md. A key that
// holds personal or account data must be added here too; the regression test
// app/tests/offline-first.mjs (section D) fails when one is left behind.

// Exact keys.
export const PRIVATE_DEVICE_KEYS = [
    // Conversation Box: people, notes, milestones, Circle helpers
    'conversations', 'submittedEvents', 'submittedGreenLights', 'firstOnMapChecked',
    'cb-steps', 'cb-prayers', 'cb-huddle-picks', 'cb-share-pref',
    // Map milestones waiting to be sent: carry this account's user id and a place
    'obey-pending-map-events',
    // Church Circle
    'churchAssessmentState', 'isChurch', 'churchGeneration', 'baptismCount',
    // Sync bookkeeping (local-sync.js). The recovery list holds full copies of
    // people records and notes from sync conflicts.
    'conversations-synced', 'cbMarks-synced', 'churchAssessment-synced', 'obey-local-owner', 'obey-sync-recovery',
    // Follow Daily Circles: which friends' reflections were seen
    'obeytools:following:seen:v1',
    // Follow Daily Circles: the last messages and notifications shown (names, words)
    'obeytools:following:last:v1', 'obeytools:notifications:last:v1',
    // Follow Daily Circles: when replies to you were last seen (holds the account id)
    'obeytools:following:activity-seen:v1',
    // Follow & Fish 2027 invitation waiting for its email link: name and email
    'obey-follow-fish-2027-pending',
    // Leader tools: last network and checklist opened
    'mawl_last_network', 'mawl_last_checklist',
]

// Key prefixes (one key per id).
export const PRIVATE_DEVICE_PREFIXES = [
    'live-host-',   // live-session host tokens
]

// Account-bucketed reading tools. Each keeps the working copy in `state`, the
// current owner ('guest' or a user id) in `owner`, and one saved copy per
// owner under `bucket + owner`. Sign-out removes every account's bucket and
// returns the working copy to the guest's own readings.
const BUCKETED = [
    {   // Daily SOS (daily-sos.html, daily-sos-sync.js). Bucket: { state, revisions }
        state: 'obeytools:daily-sos:v2', owner: 'obeytools:daily-sos:sync-owner:v1',
        bucket: 'obeytools:daily-sos:bucket:v1:', revisions: 'obeytools:daily-sos:revisions:v1',
        restore(b) { return b && typeof b === 'object' && 'state' in b ? { state: b.state, revisions: b.revisions || {} } : null },
    },
    {   // Navigators Bible plan (navigators-community.js). Bucket: the state itself
        state: 'obey-navigators-reading-v1', owner: 'obey-navigators-owner-v1',
        bucket: 'obey-navigators-bucket:', revisions: null,
        restore(b) { return b && typeof b === 'object' ? { state: b } : null },
    },
]

function keepDeviceData() {
    return !!(typeof window !== 'undefined' && window.ObeyApp && window.ObeyApp.keepDeviceData)
}
function storageKeys() {
    const out = []
    try { for (let i = 0; i < localStorage.length; i++) out.push(localStorage.key(i)) } catch {}
    return out
}
function parse(text) { try { return text == null ? null : JSON.parse(text) } catch { return null } }
function remove(key) { try { localStorage.removeItem(key) } catch {} }
function set(key, value) { try { localStorage.setItem(key, value) } catch {} }

function clearBucketed(t) {
    let owner = null
    try { owner = localStorage.getItem(t.owner) } catch {}
    for (const k of storageKeys()) {
        if (k && k.startsWith(t.bucket) && k.slice(t.bucket.length) !== 'guest') remove(k)
    }
    if (owner && owner !== 'guest') {
        // The working copy belongs to the account: put the guest's own readings back.
        const guest = t.restore(parse(localStorage.getItem(t.bucket + 'guest')))
        if (guest) {
            set(t.state, JSON.stringify(guest.state))
            if (t.revisions) set(t.revisions, JSON.stringify(guest.revisions || {}))
        } else {
            remove(t.state)
            if (t.revisions) remove(t.revisions)
        }
        set(t.owner, 'guest')
    }
}

// Removes account and personal data from this browser. No-op in the iOS app.
export function clearAccountDeviceData() {
    if (keepDeviceData()) return
    PRIVATE_DEVICE_KEYS.forEach(remove)
    for (const k of storageKeys()) {
        if (k && PRIVATE_DEVICE_PREFIXES.some(p => k.startsWith(p))) remove(k)
    }
    BUCKETED.forEach(clearBucketed)
}

// Canonical JSON (sorted keys) so equal data compares equal regardless of key order.
function canonical(v) {
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}'
    return JSON.stringify(v === undefined ? null : v)
}
function isEmptyPeople(c) { return !c || !Object.values(c).some(list => Array.isArray(list) && list.length) }

// True when this browser holds Conversation Box or Church Circle changes that
// have not reached the account yet (offline edits, a failed upload). Signing
// out would remove them, so the page asks first.
export function hasUnsyncedChanges(userId) {
    if (!userId) return false
    const owner = (() => { try { return localStorage.getItem('obey-local-owner') } catch { return null } })()
    if (owner && owner !== userId) return false
    const base = (name) => { const b = parse(localStorage.getItem(name + '-synced')); return b && b.userId === userId ? b.data : undefined }

    const people = parse(localStorage.getItem('conversations'))
    if (!isEmptyPeople(people)) {
        const b = base('conversations')
        if (b === undefined || canonical(b) !== canonical(people)) return true
    }
    const state = parse(localStorage.getItem('churchAssessmentState')) || {}
    const record = {
        assessment_state: state,
        is_church: !!parse(localStorage.getItem('isChurch')),
        church_generation: localStorage.getItem('churchGeneration') || null,
        baptism_count: +(localStorage.getItem('baptismCount') || 0),
    }
    const used = Object.values(state).some(v => +v > 0) || record.is_church || record.church_generation || record.baptism_count
    if (used) {
        const b = base('churchAssessment')
        if (b === undefined || canonical(b) !== canonical(record)) return true
    }
    return false
}

if (typeof window !== 'undefined') {
    window.ObeyPrivacy = { clearAccountDeviceData, hasUnsyncedChanges, PRIVATE_DEVICE_KEYS, PRIVATE_DEVICE_PREFIXES }
}
