// account-overlay.js — shared full-screen sign-in overlay.
//
// Turns a page's standard #auth-section (containing #auth-form and #auth-status)
// into a full-screen charcoal sign-in view opened by a person icon top-right.
// One implementation for the whole site: auth.js calls initAccountOverlay() from
// its init* helpers, so most pages need no changes. Idempotent and self-contained
// — it injects its own CSS, syncs the icon's signed-in dot, and auto-closes the
// overlay when the user signs in.
import { supabase } from './supabase.js'
import { t, getLang } from './i18n.js'
import {communityAvatar,loadAvatarMap,communityProfilesReady} from './community-avatars.js'
import {mountGoogleSignIn} from './google-profile-auth.js'

const CSS = `
/* The overlay logo uses Bebas Neue. The study pages otherwise use system fonts
   and don't load it, so declare it here (self-hosted) for a consistent logo. */
@font-face {
    font-family: 'Bebas Neue';
    font-style: normal;
    font-weight: 400;
    font-display: block;
    src: url(/assets/fonts/bebas-neue-latin.woff2) format('woff2');
    unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}

/* Person icon that opens the sign-in overlay. Any legacy .account-btn (from the
   study-page redesign) is hidden so there is exactly one, consistent trigger. */
.account-btn { display: none !important; }
.acct-icon-btn {
    position: fixed;
    top: max(16px, env(safe-area-inset-top, 0px));
    right: 16px;
    z-index: 1500;
    width: 42px;
    height: 42px;
    display: grid;
    place-items: center;
    padding: 0;
    margin: 0;
    border: none;
    border-radius: 12px;
    background: #3a3a3c;
    color: #fff;
    cursor: pointer;
    box-shadow: 0 2px 10px rgba(0,0,0,0.18);
    transition: background 0.15s ease, transform 0.1s ease;
}
.acct-profile-link[hidden] { display:none !important; }
.acct-icon-btn:hover { background: #4a4a4d; }
.acct-icon-btn:active { transform: scale(0.94); }
.acct-icon-btn svg { width: 22px; height: 22px; display: block; }
.acct-icon-btn.signed-in::after {
    content: '';
    position: absolute;
    top: 7px;
    right: 7px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #00D084;
    border: 2px solid #3a3a3c;
}

/* Where a page has a top row, the button sits in it as part of the page:
   "Sign in", or the person's initial once signed in. Home has no such row and
   keeps the floating icon. */
.menu-account { display: flex; flex: none; min-width: 44px; min-height: 44px; justify-content: flex-end; margin-inline-start: auto; }
:is(.menu-navigation, .top-nav.study-back-only, .cb-top):has(> .menu-account) { padding-inline-end: 18px; }
.acct-icon-btn.acct-inline {
    position: relative;
    inset: auto;
    z-index: auto;
    width: auto;
    min-width: 44px;
    height: 44px;
    background: none;
    box-shadow: none;
    color: var(--menu-accent, inherit);
    font-family: inherit;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
}
.acct-icon-btn.acct-inline:not([data-ready]) { visibility: hidden; }
.acct-icon-btn.acct-inline:not(.signed-in):hover { text-decoration: underline; text-underline-offset: 4px; }
.acct-icon-btn.acct-inline.signed-in::after { content: none; }
.acct-icon-btn.acct-inline:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.acct-initial {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: color-mix(in srgb, currentColor 14%, transparent);
    font-size: 15px;
    font-weight: 700;
}
#auth-section.account-overlay .acct-overlay-why {
    margin: -8px 0 20px;
    color: #c7c7cc;
    font-size: 16px;
    line-height: 1.45;
    text-align: center;
}
#auth-section.account-overlay.acct-authed .acct-overlay-why { display: none; }

/* Full-screen charcoal overlay. Display-toggled via .open so nothing that sets
   visibility:visible can force it open. */
#auth-section.account-overlay {
    position: fixed;
    inset: 0;
    z-index: 2000;
    margin: 0;
    padding: calc(max(16px, env(safe-area-inset-top, 0px)) + 8px) 24px 24px;
    box-sizing: border-box;
    background: #1c1c1e;
    visibility: visible;
    display: none;
}
#auth-section.account-overlay.open {
    display: flex !important;
    flex-direction: column;
    animation: acctOverlayIn 0.18s ease;
}
@keyframes acctOverlayIn { from { opacity: 0; } to { opacity: 1; } }
#auth-section.account-overlay #auth-collapsed { display: none !important; }
/* Overlay owns form-vs-status visibility (via .acct-authed) with !important so a
   page's own auth CSS/JS — e.g. conversation-box's collapsed banner, or a
   responsive .auth-section rule — can't hide the form or status inside it. */
#auth-section.account-overlay #auth-form   { display: block !important; }
#auth-section.account-overlay #auth-status { display: none !important; }
#auth-section.account-overlay.acct-authed #auth-form   { display: none !important; }
#auth-section.account-overlay.acct-authed #auth-status { display: flex !important; }
#auth-section.account-overlay .acct-close {
    position: absolute;
    top: calc(max(16px, env(safe-area-inset-top, 0px)) + 6px);
    right: 16px;
    width: 40px;
    height: 40px;
    display: grid;
    place-items: center;
    border: none;
    border-radius: 12px;
    background: rgba(255,255,255,0.08);
    color: #fff;
    font-size: 24px;
    line-height: 1;
    cursor: pointer;
}
#auth-section.account-overlay .acct-close:hover { background: rgba(255,255,255,0.14); }
#auth-section.account-overlay .acct-overlay-inner { margin: auto; width: 100%; max-width: 340px; }
#auth-section.account-overlay .acct-overlay-logo {
    font-family: 'Bebas Neue', cursive;
    font-size: 52px;
    font-weight: 400;
    letter-spacing: 2px;
    color: #00D084;
    -webkit-text-stroke: 2px #000;
    text-align: center;
    margin-bottom: 24px;
}
#auth-section.account-overlay input {
    display: block;
    width: 100%;
    box-sizing: border-box;
    padding: 13px 14px;
    margin: 0 0 10px;
    border: 1px solid #48484b;
    border-radius: 11px;
    background: #2a2a2d;
    color: #fff;
    font-size: 16px;
    font-family: inherit;
    outline: none;
}
#auth-section.account-overlay input::placeholder { color: #8e8e93; }
#auth-section.account-overlay input:focus { border-color: #00D084; }
#auth-section.account-overlay .auth-buttons { display: flex; gap: 10px; margin-top: 4px; }
#auth-section.account-overlay .auth-buttons > button {
    flex: 1;
    padding: 13px;
    border: none;
    border-radius: 11px;
    font-size: 16px;
    font-family: inherit;
    cursor: pointer;
}
#auth-section.account-overlay .auth-buttons > button:first-child { background: #00D084; color: #08231a; font-weight: 700; }
#auth-section.account-overlay .auth-buttons > button:last-child { background: transparent; color: #f2f2f7; font-weight: 600; border: 1px solid #5a5a5d; }
#auth-section.account-overlay .auth-forgot-btn {
    display: block;
    width: 100%;
    margin-top: 12px;
    padding: 6px;
    background: none;
    border: none;
    color: #8e8e93;
    font-size: 14px;
    font-family: inherit;
    cursor: pointer;
    text-align: center;
}
#auth-section.account-overlay .auth-status { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
#auth-section.account-overlay .auth-status-text { font-size: 15px; color: #c7c7cc; }
#auth-section.account-overlay .auth-logout-btn {
    padding: 9px 16px;
    border: 1px solid #5a5a5d;
    border-radius: 11px;
    background: transparent;
    color: #f2f2f7;
    font-weight: 600;
    font-size: 14px;
    font-family: inherit;
    cursor: pointer;
    white-space: nowrap;
}

/* On phones the fixed account icon shares the top-right corner with the study
   template's full-width back pill. Reserve room so the pill never sits under
   the icon. Injected here so every page using the overlay is fixed at once. */
@media (max-width: 699px) {
    .top-nav { padding-right: 66px; }
}
`

const PERSON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12.2a4.4 4.4 0 1 0 0-8.8 4.4 4.4 0 0 0 0 8.8Zm0 2.2c-4.7 0-8.1 2.6-8.1 6.2h16.2c0-3.6-3.4-6.2-8.1-6.2Z" fill="currentColor"/></svg>'

let mounted = false

const initialOf = (user) => {
    const name = (user.user_metadata?.full_name || user.user_metadata?.name || user.email || '').trim()
    return ([...name][0] || '').toLocaleUpperCase()
}

export function initAccountOverlay() {
    if (mounted) return
    const section = document.getElementById('auth-section')
    const form    = document.getElementById('auth-form')
    const status  = document.getElementById('auth-status')
    // No standard sign-in box on this page (e.g. invite / reset-password) — skip.
    if (!section || !form || !status) return
    mounted = true

    if (!document.getElementById('account-overlay-css')) {
        const style = document.createElement('style')
        style.id = 'account-overlay-css'
        style.textContent = CSS
        document.head.appendChild(style)
    }

    // Drop inline styles that would beat the shared CSS.
    section.querySelectorAll('input, .auth-buttons button, .auth-forgot-btn, .auth-logout-btn')
        .forEach(el => el.removeAttribute('style'))
    section.removeAttribute('style')

    const openOverlay  = () => { section.classList.add('open');    document.body.style.overflow = 'hidden' }
    const closeOverlay = () => { section.classList.remove('open'); document.body.style.overflow = '' }

    // Reparent to <body> so the fixed overlay is never hidden by an ancestor —
    // on gated pages #auth-section sits inside #main-container, which is
    // display:none until access is granted.
    if (section.parentElement !== document.body) document.body.appendChild(section)

    // The top rows this page offers. The map has one per layout (phone, desktop).
    const slots = [...document.querySelectorAll('[data-account-slot]')]
    const row = !slots.length && document.querySelector('.menu-navigation, .top-nav.study-back-only, .cb-top')
    if (row) {
        const el = document.createElement('span')
        el.className = 'menu-account'
        row.append(el)
        slots.push(el)
    }

    // Build the overlay structure once: logo + form + status wrapped, plus a close button.
    section.classList.add('account-overlay')
    if (!section.querySelector('.acct-overlay-inner')) {
        const close = document.createElement('button')
        close.type = 'button'
        close.className = 'acct-close'
        close.setAttribute('aria-label', t('settings.close'))
        close.dataset.i18nAriaLabel = 'settings.close'
        close.innerHTML = '&times;'
        close.addEventListener('click', closeOverlay)

        const logo = document.createElement('div')
        logo.className = 'acct-overlay-logo'
        logo.textContent = 'OBEY.TOOLS'

        const inner = document.createElement('div')
        inner.className = 'acct-overlay-inner'
        inner.appendChild(logo)
        if (slots.length) {
            const why = document.createElement('p')
            why.className = 'acct-overlay-why'
            inner.appendChild(why)
        }
        inner.appendChild(form)
        inner.appendChild(status)

        section.appendChild(close)
        section.appendChild(inner)
    }

    const profileLink = document.createElement('a')
    profileLink.href = '/my-profile.html'
    profileLink.className = 'acct-profile-link'
    profileLink.textContent = 'My profile'
    profileLink.hidden = true
    profileLink.style.cssText = 'display:block;text-align:center;color:#00D084;font-weight:600;margin-top:18px'
    section.querySelector('.acct-overlay-inner').append(profileLink)
    const googleNotice = document.createElement('p')
    googleNotice.setAttribute('role','status')
    googleNotice.style.cssText='color:#f3aca7;font-size:14px'
    form.append(googleNotice)
    mountGoogleSignIn(form, message => { googleNotice.textContent = message })
    // One trigger per page: in the top row, or a fixed person icon without one.
    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.className = 'acct-icon-btn'
    trigger.setAttribute('aria-label', t('study_ui.open_sign_in'))
    trigger.innerHTML = PERSON_SVG
    trigger.addEventListener('click', openOverlay)
    const place = () => {
        // A gated page can hide its row until access is granted; float until then.
        const slot = slots.length > 1 ? slots.find(el => el.getClientRects().length) : slots[0]
        const parent = slot || document.body
        if (trigger.parentElement === parent) return
        trigger.classList.toggle('acct-inline', !!slot)
        parent.appendChild(trigger)
        renderLabel()
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && section.classList.contains('open')) closeOverlay()
    })

    // Single source of truth for the overlay's state: icon dot, form-vs-status,
    // status text, and auto-close on sign-in. Self-contained so it works the
    // same on plain, user-gated, and leader-gated pages.
    const statusText = document.getElementById('auth-status-text')
    let lastUser = null, lastPhoto = null
    const renderLabel = () => {
        const inline = trigger.classList.contains('acct-inline')
        const initial = lastUser ? initialOf(lastUser) : ''
        if (initial) {
            const mark = communityAvatar(lastUser.user_metadata?.full_name || lastUser.user_metadata?.name || initial, 'acct-initial',lastPhoto)
            trigger.replaceChildren(mark)
        } else if (inline && !lastUser) trigger.textContent = t('conversation_box.auth_sign_in_btn')
        else trigger.innerHTML = PERSON_SVG
    }
    place()
    if (slots.length > 1) {
        const watch = new ResizeObserver(place)
        slots.forEach(el => watch.observe(el.parentElement))
    }
    const applyState = (session) => {
        const user = session?.user ?? null
        const changed = user?.id !== lastUser?.id
        lastUser = user
        if (changed) {
            lastPhoto = null
            if (user) {
                const id = user.id
                // Run after the auth callback has released its session lock.
                setTimeout(async () => {
                    const photos = await loadAvatarMap(supabase,[id])
                    if(lastUser?.id===id){lastPhoto=photos.get(id)||null;renderLabel()}
                },0)
            }
        }
        profileLink.hidden = true
        if (user) setTimeout(async () => {
            if (await communityProfilesReady(supabase) && lastUser?.id === user.id) profileLink.hidden = false
        }, 0)
        window._supabaseUser = user
        trigger.classList.toggle('signed-in', !!user)
        trigger.setAttribute('aria-label', t(user ? 'study_ui.open_account' : 'study_ui.open_sign_in'))
        // Names only what does sync.
        const why = section.querySelector('.acct-overlay-why')
        if (why) {
            why.hidden = getLang() !== 'en'
            why.textContent = 'Keep your progress, conversations and daily readings on every device.'
        }
        trigger.dataset.ready = ''
        renderLabel()
        // Form-vs-status is driven by this class + !important CSS above.
        section.classList.toggle('acct-authed', !!user)
        if (statusText) statusText.textContent = user
            ? t('auth.signed_in_as', { email: user.email })
            : t('auth.not_signed_in')
        if (user && section.classList.contains('open')) closeOverlay()
    }
    supabase.auth.getSession().then(({ data: { session } }) => applyState(session), () => applyState(null))
    supabase.auth.onAuthStateChange((_event, session) => applyState(session))
    // Re-apply once translations load (status text is set imperatively).
    window.addEventListener('i18n:ready', () => applyState({ user: lastUser }))
}
