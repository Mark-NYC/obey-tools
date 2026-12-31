import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { merge, same } from '../story-progress-merge.js'

const p = (cards, steps = {}) => ({ cards, steps })
const eq = (a, b) => assert.ok(same(a, b), JSON.stringify(a) + ' ≠ ' + JSON.stringify(b))

test('first sign-in keeps what was done on the device and in the account', () => {
    eq(merge(p(['care']), p(['pray'])), p(['care', 'pray']))
    eq(merge(p(['care'], { 'read-story': ['1'] }), undefined), p(['care'], { 'read-story': ['1'] }))
})
test('an unchecked step stays unchecked, whichever device unchecked it', () => {
    eq(merge(p([]), p(['pray']), p(['pray'])), p([]))
    eq(merge(p(['pray']), p([]), p(['pray'])), p([]))
})
test('changes on two devices both count', () => {
    eq(merge(p(['care', 'pray']), p(['practice']), p(['care'])), p(['pray', 'practice']))
})
test('a reset lesson stays reset', () => {
    eq(merge(p([]), p(['care'], { x: ['1', '2'] }), p(['care'], { x: ['1', '2'] })), p([]))
})
test('a second person on the same device does not get the first person’s progress', () => {
    eq(merge(p(['care', 'pray']), undefined, p(['care', 'pray']), false), p([]))
    eq(merge(p(['care', 'pray', 'practice']), p(['follow-goal']), p(['care', 'pray']), false), p(['follow-goal', 'practice']))
})
test('damaged saved data is treated as empty', () => {
    eq(merge({ cards: 'x', steps: null }, null, 7), p([]))
})
test('every Stories of Hope, Signs of John and Commands of Christ lesson is synced', () => {
    const root = new URL('../', import.meta.url)
    const sync = readFileSync(new URL('story-progress.js', root), 'utf8')
    const lessons = readdirSync(root).filter(f => /^(hope|john)-.*\.html$/.test(f))
        .map(f => readFileSync(new URL(f, root), 'utf8').match(/data-story-progress-key="([a-z-]+)-progress"/)?.[1]).filter(Boolean)
    assert.equal(lessons.length, 15)
    const commands = readdirSync(root).filter(f => f.endsWith('.html'))
        .map(f => readFileSync(new URL(f, root), 'utf8').match(/storageKey = '(command-[a-z-]+)-progress'/)?.[1]).filter(Boolean)
    assert.equal(commands.length, 12)
    lessons.push(...commands)
    for (const id of lessons) assert.ok(sync.includes(`'${id}'`), id)
})
