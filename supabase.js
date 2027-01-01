// Pinned version: an unpinned import silently upgrades, which can change auth
// behavior (e.g. default flow type) under our users. Bundled here, so signing in
// doesn't wait on a chain of files from another site.
import { createClient } from '/vendor/supabase-js-2.110.6.js'
import { clearAccountDeviceData } from './device-privacy.js'

export const SUPABASE_URL = 'https://mjiswwujcsmayuytoaul.supabase.co'
export const SUPABASE_ANON_KEY = 'sb_publishable_aeoSNC04TluHCUKD34W3rg_xJ5QcmKW'

// A recovery link that lands anywhere but the reset page (e.g. Supabase fell
// back to the Site URL because redirectTo wasn't allow-listed) would just sign
// the person in and never show the new-password form. Send it to the reset
// page with the token intact, before the client consumes the hash.
if (/[#&]type=recovery\b/.test(location.hash) && !/reset-password(\.html)?$/.test(location.pathname)) {
    location.replace('/reset-password.html' + location.hash)
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
        persistSession: true,
        storage: localStorage,
        storageKey: 'obey-tools-auth',
        autoRefreshToken: true,
        detectSessionInUrl: true,
        // Implicit flow keeps email links (confirm / recovery) working even when
        // opened in a different browser than the one that requested them —
        // PKCE would require the original browser's stored code verifier.
        flowType: 'implicit',
    }
})

// Every sign-out, from any page, removes this account's data from the browser
// (device-privacy.js). It runs before the session ends, so pages that reload on
// SIGNED_OUT find nothing, and again afterwards, because some pages (Daily SOS,
// Navigators) save the signed-in copy while they handle SIGNED_OUT.
// The iOS app keeps device data; clearAccountDeviceData() is a no-op there.
if (supabase.auth && typeof supabase.auth.signOut === 'function') {
    const signOut = supabase.auth.signOut.bind(supabase.auth)
    // Phone notifications name other people: stop them on this device too. The
    // push service then rejects it and the server forgets it. Never delays long.
    const stopPush = async () => {
        if (typeof navigator === 'undefined' || !navigator.serviceWorker) return
        const reg = await navigator.serviceWorker.getRegistration('/')
        await (await reg?.pushManager?.getSubscription())?.unsubscribe()
    }
    supabase.auth.signOut = async function (options) {
        await Promise.race([stopPush().catch(() => {}), new Promise(r => setTimeout(r, 1500))])
        clearAccountDeviceData()
        try {
            return await signOut(options)
        } finally {
            clearAccountDeviceData()
        }
    }
}
