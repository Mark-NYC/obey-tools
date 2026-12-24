// The rules for combining a lesson's progress on this device with the copy in
// the account. Pure functions: story-progress.js does the reading and writing.
//
// Progress is { cards: ['pray', …], steps: { 'read-story': ['1', …] } }.
// `base` is what both sides held at the last sync, so a step that is missing
// on one side can be told apart: never done there, or unchecked since.

const flat = p => new Set([
    ...(Array.isArray(p?.cards) ? p.cards : []).map(id => 'c ' + id),
    ...Object.entries(p?.steps && typeof p.steps === 'object' ? p.steps : {})
        .flatMap(([id, list]) => (Array.isArray(list) ? list : []).map(n => 's ' + id + ' ' + n)),
])

function unflat(set) {
    const out = { cards: [], steps: {} }
    for (const item of set) {
        const [kind, id, n] = item.split(' ')
        if (kind === 'c') out.cards.push(id)
        else (out.steps[id] ||= []).push(n)
    }
    return out
}

export function same(a, b) {
    const x = flat(a), y = flat(b)
    return x.size === y.size && [...x].every(i => y.has(i))
}

// sameOwner: the last sync here was with this account, or there never was one.
// Otherwise the device still shows someone else's synced progress: the account
// wins, plus anything done here since that person's last sync.
export function merge(local, cloud, base, sameOwner = true) {
    const l = flat(local), c = flat(cloud), b = flat(base)
    if (!sameOwner) return unflat(new Set([...c, ...[...l].filter(i => !b.has(i))]))
    return unflat(new Set([...l, ...c].filter(i => (l.has(i) && c.has(i)) || !b.has(i))))
}
