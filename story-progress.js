// Stories of Hope, Signs of John and Commands of Christ progress follows the account.
//
// localStorage stays the working copy, so lessons work signed out and offline.
// When signed in, every lesson is synced on page load, on sign-in, after a
// change and when the connection returns. Each run covers all lessons, so a
// step checked offline reaches the account from whichever lesson or list page
// is opened next.
import { supabase } from './supabase.js'
import { merge, same } from './story-progress-merge.js'

const LESSONS = [
    'hope-rejected', 'hope-nonreligious', 'hope-changes-things', 'hope-forgives',
    'hope-through-death', 'hope-rose-from-dead', 'hope-waiting-for-you',
    'john-water-to-wine', 'john-royal-official-son', 'john-paralytic', 'john-feeding-five-thousand',
    'john-walking-on-water', 'john-man-born-blind', 'john-lazarus', 'john-only-way',
    'command-repent-believe', 'command-be-baptized', 'command-pray', 'command-signs-and-wonders',
    'command-go-make-disciples', 'command-love-one-another', 'command-worship', 'command-lords-supper',
    'command-generosity', 'command-gather', 'command-holy-spirit', 'command-word-of-god',
]
// The account has always stored Commands without the prefix ('pray').
const rowName = id => id.replace(/^command-/, '')
// { owner, base: { lesson: progress } }. Owner is a short one-way fingerprint,
// not the account id, so it can stay on the device after sign-out.
const SYNCED_KEY = 'obeytools:story-progress:synced:v1'

function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback }
}
function fingerprint(text) {
    let h = 2166136261
    for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619)
    return (h >>> 0).toString(36)
}
const readLocal = id => ({ cards: read(id + '-progress', []), steps: read(id + '-progress-steps', {}) })
function writeLocal(id, p) {
    localStorage.setItem(id + '-progress', JSON.stringify(p.cards))
    localStorage.setItem(id + '-progress-steps', JSON.stringify(p.steps))
}

async function run() {
    const { data: { session } } = await supabase.auth.getSession()
    const user = session?.user
    if (!user) return
    const { data, error } = await supabase.from('command_progress')
        .select('command, completed_cards, step_progress').eq('user_id', user.id).in('command', LESSONS.map(rowName))
    if (error) throw error
    const rows = new Map((data || []).map(r => [r.command, { cards: r.completed_cards, steps: r.step_progress }]))

    // From here to the last localStorage write there is no await, so a tap
    // can't land in between and be lost.
    const owner = fingerprint(user.id)
    const saved = read(SYNCED_KEY, {})
    const sameOwner = !saved.owner || saved.owner === owner
    const base = { ...(sameOwner ? saved.base : {}) }
    const uploads = {}
    let changed = false
    for (const id of LESSONS) {
        const local = readLocal(id), cloud = rows.get(rowName(id))
        // Someone else's device copy with no sync record can't be told apart
        // from their progress, so none of it is taken over.
        const known = saved.base?.[id] || (sameOwner ? undefined : local)
        const merged = merge(local, cloud, known, sameOwner)
        if (!same(merged, local)) { writeLocal(id, merged); changed = true }
        if (same(merged, cloud)) base[id] = merged
        else uploads[id] = merged
        if (!sameOwner && !base[id]) base[id] = { cards: cloud?.cards || [], steps: cloud?.steps || {} }
    }
    localStorage.setItem(SYNCED_KEY, JSON.stringify({ owner, base }))
    if (changed) window.dispatchEvent(new Event('story:progress-synced'))

    const ids = Object.keys(uploads)
    if (!ids.length) return
    const { error: failed } = await supabase.from('command_progress').upsert(ids.map(id => ({
        user_id: user.id, command: rowName(id),
        completed_cards: uploads[id].cards, step_progress: uploads[id].steps,
        updated_at: new Date().toISOString(),
    })), { onConflict: 'user_id,command' })
    if (failed) throw failed
    const after = read(SYNCED_KEY, {})
    if (after.owner !== owner) return
    localStorage.setItem(SYNCED_KEY, JSON.stringify({ owner, base: { ...after.base, ...uploads } }))
}

let running = false, again = false, timer
async function sync() {
    clearTimeout(timer)
    timer = 0
    if (running) { again = true; return }
    running = true
    try { await run() }
    // Offline or refused: the device copy is intact and the next run retries.
    catch (error) { console.warn('Progress not synced yet:', error?.message || error) }
    running = false
    if (again) { again = false; sync() }
}

// The lesson page calls this after every change.
export function changed() {
    clearTimeout(timer)
    timer = setTimeout(sync, 600)
}

// Deferred: Supabase must not be called from inside its own auth callback.
supabase.auth.onAuthStateChange(event => {
    if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') setTimeout(sync, 0)
})
window.addEventListener('online', sync)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) sync() })
