// The privacy policy must match what the code actually does.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const policy = fs.readFileSync(new URL('../privacy.html', import.meta.url), 'utf8').replace(/<[^>]+>/g, ' ')
const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8')

test('every third-party service the code calls is named in the policy', () => {
    const uses = [
        ['Supabase', read('supabase.js').includes('supabase.co')],
        ['Resend', read('supabase/functions/daily-sos-delivery/index.ts').includes('api.resend.com')],
        ['Nominatim', read('geo.js').includes('nominatim') || read('conversation-box.html').includes('nominatim')],
        ['Esri', /arcgisonline|arcgis/i.test(read('conversation-box.html') + read('geo.js'))],
        ['Google Analytics', read('index.html').includes('googletagmanager')],
    ]
    for (const [name, used] of uses) if (used) assert.ok(policy.includes(name), `policy must name ${name}`)
})

test('policy covers Circles, prayer requests, email reminders and website sign-out', () => {
    for (const s of ['Circles', 'Prayer requests', 'initials', 'Daily SOS email', 'signing out removes'])
        assert.ok(policy.toLowerCase().includes(s.toLowerCase()), s)
})

test('deletion text matches the deployed flow (explicit confirmation, not a required transfer)', () => {
    assert.ok(!/subject to the need to transfer ownership/i.test(policy))
    assert.ok(/Settings → Delete account/.test(policy))
    const settings = read('app/native-shell/pages/app-settings.html')
    assert.ok(settings.includes("delete_my_account_with_owned_content") && settings.includes('account_deletion_impact'))
    assert.ok(/confirm/i.test(policy) && /permanently deleted/.test(policy))
})

test('retention wording covers the Conversation Box archive and maintenance copies (migration 04 is live)', () => {
    assert.ok(/archive/.test(policy) && /deleted with your account/.test(policy), 'removed-people archive and its deletion')
    assert.ok(/database maintenance/.test(policy) && /then deleted/.test(policy), 'maintenance copies and their limited retention')
    // The 30-day period is promised only once migration 06 is applied.
    assert.ok(!/30 days/.test(policy), 'do not promise 30 days before 06 is applied')
})
