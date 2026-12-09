# OBEY.TOOLS post-launch audit (December 2026)

**Scope:** the website at the repository root (GitHub Pages, obey.tools), the Capacitor iOS app in `app/`, and the Supabase code in `supabase/`, `scripts/` and the pages that call it.
**Benchmark:** Conversation Box after its redesign (`docs/conversation-box-redesign/README.md`).
**Excluded at the owner's request:** the Band dashboard (`band.html`, `band/`, `supabase/band-*`).
**Type of work:** an audit and roadmap. No production code, database, deployment or URL was changed. The only additions are this report and the screenshots in `docs/audit/screenshots/`.

## How to read this report

Every finding is labelled with how it was established.

| Label | Meaning |
|---|---|
| **Verified** | Seen in the code at the cited line, or observed by running the page or a test in this audit. |
| **Inferred** | Follows from the code, but the behaviour was not run here. |
| **Unverified** | Depends on production state that is not in this repository (Supabase policies, App Store Connect, the live site). Needs a check before anyone acts on it. |

**Limits of this audit:**
- **The live site was not reachable.** obey.tools and cdn.jsdelivr.net are blocked by this environment's network policy, so everything comes from the repository at commit `1fe8b53`, served locally.
- **No physical iPhone or iOS Simulator was used.** iOS findings come from the Swift and JavaScript source and from the project's own Chromium-based offline tests.
- **Supabase was not queried.** Policies for most core tables are not in the repository (see S-1).

## Contents

1. [Executive summary](#1-executive-summary)
2. [Current application architecture](#2-current-application-architecture)
3. [Tool-by-tool assessment](#3-tool-by-tool-assessment)
4. [UX and design consistency findings](#4-ux-and-design-consistency-findings)
5. [Technical findings](#5-technical-findings)
6. [Offline reliability assessment](#6-offline-reliability-assessment)
7. [Connected pathway opportunities](#7-connected-pathway-opportunities)
8. [Security and data integrity concerns](#8-security-and-data-integrity-concerns)
9. [Recommended shared design and development standards](#9-recommended-shared-design-and-development-standards)
10. [Prioritized improvement roadmap](#10-prioritized-improvement-roadmap)
- [Appendix A: tests run](#appendix-a-tests-run-in-this-audit)
- [Appendix B: page inventory](#appendix-b-page-inventory-and-reachability)

---

## 1. Executive summary

OBEY.TOOLS is in better shape than most apps right after launch. The five core tools are simple, reproducible and tied to Scripture. They work with no account and no internet inside the iOS app, and that claim has automated tests behind it (`app/tests/offline-first.mjs`, all passing in this audit). Conversation Box, Commands of Christ and Stories of Hope already follow a recognisable shared pattern: a numbered list, Look Back / Look Up / Look Forward, and one clear action per row.

The main risks are not in what users see. They are in four places:

1. **Data and privacy promises that the code does not fully keep.**
   - On the website, signing out is meant to clear names from a shared computer. Three newer keys still hold names and notes after sign-out (S-3, verified).
   - The privacy policy describes account deletion differently from the deletion function that is deployed, and it predates Circles, prayer requests and email reminders (S-5, verified).
   - The Conversation Box cloud save deletes the account copy before re-inserting it, so a dropped connection can briefly leave the account empty (D-1, verified in code).
2. **Database access rules that cannot be audited.** Policies for about 15 core tables (`profiles`, `church_assessments`, `conversation_events`, `leader_invites`, MAWL, networks and others) are not in the repository. Leader access rests on `profiles.role`, and pages write to `profiles` directly. Whether a user can make themselves a leader cannot be confirmed from here (S-1 and S-2, unverified, P0 to check).
3. **The redesign has spread unevenly.**
   - Commands of Christ and Stories of Hope have the new accordion step pattern.
   - Signs of John (8 pages) and Church Circle still use the patterns Conversation Box replaced: cards with no buttons, Yes/No dialogs with no backdrop, and share by "open the app and paste" (U-2 and U-3, verified, screenshots).
4. **Copy-paste architecture.** Each of the 20 Commands and Stories pages carries its own copy of about 1,450 lines of HTML, CSS and JS, and 94–96% of it is identical. Every fix must be made 20 times, and Signs of John shows what happens when one is missed (T-1, verified).
5. **The iOS safety net is switched off.** `ios.yml` has failed on every `main` run since 23 November. A Growing Faith test still expects two cards on the Follow Daily hub, which now has four. Because of that one stale test, CI has not run the offline-first suite, the navigation audit or the Xcode Simulator build for about 2½ weeks (verified via the GitHub API; [`test-results.md`](test-results.md)).

The most valuable work for the next quarter is mostly about protecting and connecting what exists, not adding to it:

- **P0:** close the data and privacy gaps, and get the core database schema and RLS into version control.
- **P1:** bring Church Circle and Signs of John up to the Conversation Box standard. Make the website honest about offline use: either cache the core tools or stop prompting people to install it.
- **P2:** extract one shared study script and stylesheet. Add three or four contextual "next step" links between tools, at the moments where a user's real ministry next step changes.
- **Simplify:** the leader layer (MAWL playbook editor, three overlapping progress and map pages) and the hidden or orphaned pages (UCO, the Stories selector, how-were-doing, the live-test pages) are where the app is drifting toward management software.

### Scorecard (1–10)

The evidence behind each score is in section 3.

| Tool | Simplicity | Visual | Usability | Ministry | Reproducible | Integration | Offline | Technical | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| Conversation Box | 8 | 9 | 8 | 9 | 9 | 6 | 9 | 6 | **KEEP** (fix defects) |
| Stories of Hope | 8 | 8 | 8 | 9 | 9 | 5 | 9 | 5 | **POLISH** |
| 4-1-1 (Four Questions) | 8 | 6 | 7 | 9 | 9 | 3 | 10 | 6 | **POLISH** |
| Commands of Christ | 8 | 8 | 8 | 10 | 9 | 7 | 9 | 5 | **KEEP** (refactor underneath) |
| Church Circle | 7 | 6 | 6 | 8 | 9 | 4 | 9 | 6 | **UPGRADE** |
| Signs of John | 7 | 5 | 6 | 8 | 9 | 2 | 8 | 4 | **UPGRADE** |
| Daily SOS (Following Jesus' Way) | 7 | 8 | 8 | 8 | 6 | 5 | 8 | 7 | **POLISH** |
| Follow Daily hub / Growing Faith | 6 | 7 | 7 | 6 | 5 | 3 | 6 | 6 | **SIMPLIFY** |
| Circles (+ church view) | 5 | 7 | 6 | 7 | 4 | 7 | 2 | 8 | **SIMPLIFY** |
| Leader Tools hub + invites | 6 | 6 | 6 | 6 | 5 | 4 | 2 | 6 | **POLISH** |
| MAWL checklist | 4 | 6 | 5 | 7 | 5 | 4 | 1 | 5 | **SIMPLIFY** |
| Progress maps and metrics (3 pages) | 5 | 6 | 6 | 5 | 3 | 4 | 1 | 5 | **CONSOLIDATE** |
| Auth and account | 6 | 6 | 6 | n/a | n/a | 6 | 7 | 5 | **CONSOLIDATE** |
| iOS shell, navigation and Settings | 8 | 8 | 8 | n/a | n/a | 7 | 9 | 8 | **KEEP** |
| Multilingual | 6 | 7 | 6 | 8 | n/a | n/a | 9 | 6 | **UPGRADE** |
| UCO checklist, Stories selector, Bible Study (Mark), live-test pages | 4 | 5 | 4 | 4 | 5 | 1 | 5 | 3 | **REMOVE / CONSOLIDATE** (each decided in §3.13) |

---

## 2. Current application architecture

Verified against the code, not the older docs. Where the docs differ, that is noted.

```
GitHub Pages (repo root, CNAME obey.tools)
 ├─ ~60 top-level .html pages + 9 apologetics folders + follow-daily/, questions/, grow/ (redirect), bible-study/
 │    no framework, no bundler; inline <style>/<script> per page
 ├─ shared ES modules: supabase.js (CDN supabase-js 2.110.6, pinned) · auth.js · account-overlay.js · i18n.js
 ├─ shared classic scripts: local-sync.js (3-way merge) · command-progress.js (union merge) · geo.js · urdu.js
 ├─ shared CSS: buttons.css (--ot-* tokens) · fonts.css (self-hosted Bebas Neue, Amatic SC, Noto Naskh)
 ├─ Follow Daily family: daily-sos.html + 9 daily-sos-*.js (582 KB bundled WEB Scripture) · follow-circles.* · church.* · proverbs-* · navigators-*
 └─ lang/*.json (12 languages) · assets/ (7.8 MB)

app/ (Capacitor 8.6, iOS only)
 ├─ scripts/build-web.mjs: copies the site → www/, vendors CDNs, strips GA, rewrites location.origin, injects shell
 ├─ native-shell/app-shell.js: top bar, safe areas, share, haptics, offline banner, reminders, native backup file
 ├─ native-shell/pages/app-settings.html: account, delete account, reminder, language, offline list, data export
 └─ ios/App/App/ObeyBridgeViewController.swift: GitHub-Pages-style router for extensionless links, swipe-back

Supabase (project mjiswwujcsmayuytoaul)
 ├─ in repo: Circles/Follow Daily migrations (supabase/migrations), SOS email, geo-places, live sessions, account deletion
 └─ NOT in repo: profiles, conversation_people, submitted_events, submitted_green_lights, conversation_events,
    church_assessments, command_progress, leader_invites, networks, network_members, network_checklist_*,
    mawl_checklists, mawl_progress, checklist_collaborators, checklist_item_progress (+ RPCs map_*, progress_metrics,
    redeem_leader_invite, get_leader_id_by_email, place_counts)

CI (.github/workflows): ios.yml (web build + Playwright offline tests + macOS Simulator build), testflight.yml,
app-store-release.yml, follow-circles.yml (Postgres 17 RLS contract tests + e2e), daily-sos-email.yml, follow-circles-live.yml
```

**Where data lives (verified):**

| Data | Device (`localStorage`) | Account (Supabase) | Merge rule |
|---|---|---|---|
| Conversation Box people, notes, next steps | `conversations` | `conversation_people` | Three-way, conflicts kept (`local-sync.js`) |
| Map milestones | `submittedEvents`, `submittedGreenLights`, outbox `obey-pending-map-events` | `submitted_*`, `conversation_events` | Union; outbox retried |
| Church Circle | `churchAssessmentState`, `isChurch`, `churchGeneration`, `baptismCount` | `church_assessments` (one row per user) | Three-way record merge |
| Commands / Stories progress | `command-*-progress`, `hope-*-progress` | `command_progress` | Union (an unchecked step can reappear) |
| Signs of John progress | `john-*-progress` | none | Device only |
| Daily SOS | `obeytools:daily-sos:v2` + per-owner buckets and per-field revisions | `sos_daily_progress` | Per-field last-writer-wins (`daily-sos-sync.js`) |
| Circles, posts, prayer, huddles | small caches (`cb-steps`, `cb-prayers`, `cb-huddle-picks`, `cb-share-pref`) | `follow_circle_*` | Server is the source of truth |

So there are **three different sync models**: three-way merge, union, and per-field revisions. Each is reasonable for its data, but none is documented in one place (T-4).

**Stale documentation:**
- `docs/growing-faith-design-audit.md` says the homepage links to `/grow/`. The homepage does not (`index.html:259–276`), `tests/growing-faith.test.mjs:26` asserts that it must not, and `/grow/` is now a redirect to `/follow-daily/`.
- `docs/ios/README.md` says "no privacy policy page exists". `privacy.html` now exists.

---

## 3. Tool-by-tool assessment

Each tool is evaluated through the personas in the brief: a new believer, a learner, an active disciple-maker, a leader, a group facilitator, someone with limited technical literacy, and someone with unreliable internet. Persona notes are given only where they differ from the general finding.

### 3.1 Conversation Box: KEEP (fix defects, do not redesign)

Screenshot: [`conversation-box-390.png`](screenshots/conversation-box-390.png)

| Question | Answer |
|---|---|
| Purpose obvious? | Yes. A title and a one-line explainer. The first-run hint sits inside stage 1. |
| Next action clear? | Yes. Add bar at the bottom for thumb reach, and one green "next stage →" pill per row. |
| Usable without training? | Yes. Onboarding is optional and "How it works" is a quiet link. |
| Unnecessary steps? | Few. Spiritual → Discovery asks for a response, which is intentional. |
| Hidden functionality? | Back, Remove, notes, focus and prayer are in the details sheet, which is intentional progressive disclosure. |
| Clutter? | Low. The Circles additions (week card, flags, "N praying", share bar) only appear for Circle members. |
| Reproducible without the app? | Yes. It is a four-box drawing on paper. |
| Natural on iPhone? | Yes: bottom sheets, a bottom add bar, 40–48px targets, and RTL mirroring. |

**Defects (verified):**
- **CB-1. Website throws when Supabase can't load.** The `DOMContentLoaded` handler calls `window.supabase.auth` with no guard (`conversation-box.html:2314–2320`). When the Supabase CDN module fails to load (offline browser, a network that blocks jsDelivr, or a flaky connection), this throws: "Cannot read properties of undefined (reading 'auth')". This was observed in this audit's local run. The board still renders because `initializeApp` (`:1066`) is guarded, so the impact is an error plus a sign-in UI that never initialises. It does not affect the iOS app, where the library is bundled.
- **CB-2. A corrupt saved value can stop the tool from loading.** `loadFromLocalStorage` uses bare `JSON.parse` on `conversations`, `submittedEvents` and `submittedGreenLights` (`:794–807`). The page has a safe `readJSON` helper (`:1780`), but it is not used here. One corrupt value blanks the tool. Lower likelihood, high impact.
- **CB-3. Dead WordPress sync code.** `saveConversations` still contains an `if (false && jQuery…)` WordPress branch (`:810–857`).
- **CB-4. The name is the identity.**
  - Person records, map events (`submitEvent` key `${name}-${type}`), week picks and prayers are all keyed by display name.
  - Renaming someone (`saveEditedName`, `:1328`) after they reached Spiritual means moving them again can create a second map event for the same person. It also loses the "this week" flag.
  - Duplicate names are blocked (`:1355`), so two friends named "Sam" need different spellings.
  - This is acceptable for simplicity, but it should be documented. It is the main constraint if the tool grows.
- **D-1** (cloud save is delete-then-insert) is under §8.

**Reusable standards:** these are listed in §9. CB is the reference for dialogs, sheets, the bottom action bar, numbered stages, contextual secondary actions, safety mode and offline-first sync.

**Persona notes:**
- *Unreliable internet:* map milestones made while offline are queued and sent later (`OUTBOX_KEY`). Milestones made while **signed out** are never sent, even after a later sign-in, because `submittedEvents` marks them as done (`:1156–1169`). That is defensible, but the "saved locally" message suggests they will be sent later.
- *Limited literacy:* the stage numbers and the single-action rows work well. The "Discovery response" picker (Rejected / Open / Trusted / Existing) is the one concept that needs teaching.

**Scores:** Simplicity 8 · Visual 9 · Usability 8 · Ministry 9 · Reproducibility 9 · Integration 6 (links to Circles and the map only; no link to Stories of Hope or 4-1-1, see §7) · Offline 9 · Technical 6 (a 2,324-line single file, CB-1 to CB-4, D-1).

### 3.2 Stories of Hope (list + 8 stories): POLISH

Screenshots: [`stories-list-390.png`](screenshots/stories-list-390.png), [`story-hope-forgives-390.png`](screenshots/story-hope-forgives-390.png)

**Strengths (verified):**
- The story pages use the new accordion steps (Look Back → Look Up → Look Forward, numbered, one open at a time, `createStep` with `aria-expanded`).
- CSB passages are embedded, so stories work offline.
- Progress syncs with a union merge.

**Findings:**
- **SH-1. The list shows no progress.** `stories-of-hope.html` reads no progress at all (verified: no `localStorage` and no progress code), so a returning user can't see which stories they have done with whom. Commands of Christ's list has the same gap.
- **SH-2. Stories don't lead to each other.** There is no "next story" at the end. Commands of Christ has a `next-command` panel. Stories have no equivalent.
- **SH-3. The Story Selector is orphaned.** `stories-of-hope-selector.html` matches a person's pain point to a story and links to **Google Forms**, not to the stories. Nothing links to it. It mixes a responder workflow (sending a form) with the story tool.
- **SH-4. A developer test page is public.** `hope-for-the-rejected-live-test.html` is a full copy of a story page with live-facilitation code. It is excluded from the app build (`app/scripts/build-web.mjs:33–37`) but is published on the website.
- **SH-5. The tool is hidden for Ukrainian time zones.** In those time zones the Stories of Hope button is silently replaced with Signs of John (`index.html:376–405`). The swap is reasonable, but those users then have no way to reach Stories of Hope from Home.

**Scores:** 8 · 8 · 8 · 9 · 9 · Integration 5 · Offline 9 · Technical 5 (duplication, T-1).

### 3.3 4-1-1 (Four Questions): POLISH

Screenshot: [`four-questions-390.png`](screenshots/four-questions-390.png)

**Strengths:**
- The hand-drawn SVG diagrams (`feTurbulence` pen filter) are the clearest expression of the "reproducible, hand-drawn" identity in the app.
- Tabs use correct ARIA (`role="tablist"`, roving `tabindex`).
- Presenter mode, and nothing to save, so it is fully offline.

**Findings:**
- **FQ-1. Body text renders in a serif fallback font (verified).** `4-questions.html` sets no `font-family` on `body` (`:42–53`), so the subtitle and other running text use the browser default serif (Times). This is visible in the screenshot, and it is the only page that looks this way.
- **FQ-2. A dead end.**
  - The page's only link is Home (verified, Appendix B).
  - 4-1-1 is "Start here with new believers (green lights)", and the natural next step is Commands of Christ. Nothing points there.
  - The separate `3-circles.html` page (videos and stickers) is not linked from anywhere, even though Commands step 6 is "Practice: 3 Circles".
- **FQ-3. The tabs need horizontal room.** Five boxed tabs fill 390px exactly. At 375px or with longer translations (German, Tamil, Russian) they will crowd or wrap. Inferred, not screenshotted.

**Scores:** 8 · Visual 6 (FQ-1, mixed tab styles) · 7 · 9 · 9 · Integration 3 · Offline 10 · Technical 6.

### 3.4 Commands of Christ (list + 12 studies): KEEP, refactor underneath

Screenshots: [`commands-list-390.png`](screenshots/commands-list-390.png), [`command-be-baptized-390.png`](screenshots/command-be-baptized-390.png)

**Strengths:**
- This is the clearest obedience tool in the app: 8 numbered steps grouped under Look Back, Look Up and Look Forward, with a progress count.
- A "Command complete → next command" panel chains the twelve.
- Embedded CSB passages, an iOS daily reminder that opens this tool, and union-merge sync.

**Findings:**
- **CC-1. Twenty copies of the same code (verified).** `be-baptized.html` and `pray.html` differ by about 118 of about 1,450 lines (ignoring whitespace). Each copy carries the full accordion renderer (`createStep`, `:1200–1320`), progress, sync and auth. See T-1.
- **CC-2. The list shows no progress.** Same as SH-1.
- **CC-3. Unchecking can undo itself.** The union merge means an unchecked step can come back from another device. This is documented and acceptable.
- **CC-4. Non-English readers still see English labels.** The source HTML says "0 of 9 completed" and the runtime renders "0 of 8 steps". The runtime is correct. But 365 `site_text.*` strings (Bible-button labels, page titles) are 0% translated in the 10 partial languages (§5, T-6).

**Scores:** 8 · 8 · 8 · 10 · 9 · Integration 7 · Offline 9 · Technical 5.

### 3.5 Church Circle: UPGRADE

Screenshots: [`church-circle-390.png`](screenshots/church-circle-390.png), [`church-circle-reset-dialog-390.png`](screenshots/church-circle-reset-dialog-390.png)

**Strengths:**
- The hand-drawn 12-practice circle is excellent and reproducible on paper.
- Present mode walks through Acts 2:36–47, with optional spoken narration.
- Health is assessed with three colours, and the record syncs with a three-way merge and kept conflicts.

**Findings (verified unless noted):**
- **CH-1. Pre-redesign dialogs.** Eight fixed popups (`church-assessment.html:185–254`, styles `:411–440`) have:
  - no backdrop;
  - no `role="dialog"` and no focus handling;
  - 100px Yes/No buttons where **"Yes" to "Reset all progress?" is the dark primary button** and "No" is grey.

  This is the exact pattern Conversation Box's audit flagged (items 4, 6 and 7 in `docs/conversation-box-redesign/README.md`).
- **CH-2. Sharing asks people to copy and paste by hand.** "Share" opens a sheet of Messages, WhatsApp and Signal icons that only shows a toast saying "open {app} and paste" (`guideShare`, `:895`). Conversation Box already uses `navigator.share` with an image, which the iOS shell turns into the native share sheet.
- **CH-3. The flow is ambiguous.**
  - The assessment opens with "START HERE" and "SHARE" side by side (screenshot).
  - "Have you identified as a church?" and "Was this church started out of another church?" are asked in modal popups, one at a time, before the circle can be used.
  - The date shown at the top is today's date, not the assessment's.
- **CH-4. One church per account.** `church_assessments` is upserted per `user_id` (`:794–812`). A disciple-maker coaching two house churches can't keep both. This is the most significant ministry limitation in the core five. Any fix should stay minimal, for example "a church name plus a list", not a church-management feature.
- **CH-5. The share image can include unescaped text.** Leader names and location are inserted into the share image with `innerHTML` (`:952`). This only affects the user's own image, so the risk is low, but it should use `textContent`.
- **CH-6. Translation keys are borrowed from Conversation Box.** Yes, No, Submit, Got it and Share all use `conversation_box.*` keys, so renaming a Conversation Box string silently changes Church Circle.

**Scores:** 7 · Visual 6 · Usability 6 · 8 · 9 · Integration 4 · Offline 9 · Technical 6.

### 3.6 Signs of John (list + 8 signs): UPGRADE

Screenshots: [`signs-of-john-390.png`](screenshots/signs-of-john-390.png), [`signs-john-lazarus-390.png`](screenshots/signs-john-lazarus-390.png)

**Findings (verified):**
- **SJ-1. Left behind by the redesign.** The pages still use the pre-accordion card layout: whole cards are tappable `div`s with a radio-like circle, "0 of 13 completed", and **13 steps instead of the 8 used by Commands and Stories**. The `createStep` accordion exists in 20 pages but in none of the 8 John pages.
- **SJ-2. Clickable divs that keyboards and VoiceOver can't use.** About 13 `div onclick` targets per page with no `role` or `tabindex`. Tapping the card body to read it also toggles completion.
- **SJ-3. Progress never leaves the device.** It doesn't import `command-progress.js`, unlike Stories and Commands.
- **SJ-4. Hidden.**
  - The only entry is the Ukrainian time-zone swap on Home (`index.html:376–405`).
  - Everyone else can reach it only by URL.
  - There is no "next sign" link.
- **SJ-5. Persona (Ukrainian user):** Ukrainian is one of the partially translated languages (about 63% overall). The John pages' UI keys are translated, but some `site_text.*` labels fall back to English.

**Decision needed:** either make Signs of John a first-class study (accordion, sync, next sign, a quiet link from the Stories of Hope list), or keep it as a regional variant. In both cases, bring it up to the shared study page so it stops drifting.

**Scores:** 7 · Visual 5 · Usability 6 · 8 · 9 · Integration 2 · Offline 8 · Technical 4.

### 3.7 Daily SOS ("Following Jesus' Way"): POLISH

Files: `daily-sos.html` and its insight, reading and scripture scripts (`daily-sos-*.js`), plus `follow-daily/index.html`.

**Strengths:**
- A 365-day Gospel reading with Read → Insight → Say / Obey / Share.
- The design deliberately rejects streaks, points and leaderboards (`docs/follow-daily-engagement/README.md`), which matches the product philosophy well.
- Scripture (WEB, 582 KB) is bundled.
- Sync stores per-field revisions and has unit tests (`tests/daily-sos-*.test.mjs`).

**Findings:**
- **SOS-1. English only (verified).** `daily-sos.html`, `follow-daily/`, `follow-circles.html`, `church.html`, `proverbs-daily.html` and `navigators-bible-plan.html` do not load `i18n.js`. An Urdu user who chose Urdu on Home lands in an English-only experience.
- **SOS-2. A second login form.** Daily SOS has its own sign-in form (`#sos-sync-login` in `daily-sos-sync.js`) instead of the shared account overlay, and its own owner and bucket model. Same account, different UI.
- **SOS-3. Reachable only by link.** Daily SOS is reachable only from the Follow Daily hub. The hub is intentionally not on Home (test-enforced). People can only find it from a shared link or an email.
- **SOS-4. Emails partly off.** The SOS email reminder workflow exists. Circle email notifications are not sending yet; they wait on a secret (`docs/follow-circles-release-gate.md`). Unverified whether that has changed.

**Scores:** 7 · 8 · 8 · 8 · Reproducibility 6 (depends on the app's insights) · Integration 5 · Offline 8 · Technical 7.

### 3.8 Follow Daily hub / Growing Faith / Questions: SIMPLIFY

Screenshot: [`follow-daily-hub-390.png`](screenshots/follow-daily-hub-390.png)

**Findings:**
- **FD-1. Four doors with no recommendation.** The hub offers four parallel daily practices: Questions About Faith, the Navigators plan, Following Jesus' Way and Proverbs for Today.
  - Navigators and Proverbs are other people's established plans, with their own Circles tables (`navigators_*`, `follow_proverbs_*`).
  - For a new believer, four equal choices and no recommendation is the opposite of "the next action is clear".
- **FD-2. A different visual language.** The hub uses a dark-green hero, rounded cards and a header nav that appear nowhere else (`grow/grow.css`). It looks like a second product.
- **FD-3. Unfinished articles.** The apologetics question pages are marked as "incomplete" in their own doc (`docs/growing-faith-design-audit.md`, "article bodies and videos have not been recovered"). Their videos need YouTube, so they don't work offline.
- **FD-4. A stale doc.** See §2.

**Recommendation:**
- Lead the hub with one recommended practice, "Following Jesus' Way", and put the others under "Other reading plans".
- Keep Questions as a separate, honest-questions resource.
- Do not add the hub to Home until it uses the core visual language. If it is added, make it one quiet link, not a fifth or sixth coloured pill.

**Scores:** 6 · 7 · 7 · 6 · 5 · 3 · 6 · 6.

### 3.9 Circles (Follow Circles, Conversations, church view): SIMPLIFY

**Strengths:**
- The privacy model is strong and tested in the database:
  - initials only for prayer requests;
  - forward-only, insert-only steps;
  - counts only for church leaders;
  - every function revoked from `anon`;
  - a Postgres 17 RLS contract test suite in CI (`follow-circles.yml`).

  This is the best-tested part of the system.

**Findings:**
- **CI-1. The admin layer is growing.** Stewards, steward transfer, member removal, blocking, reporting, moderation, activities settings, a daily-reading switcher, a church linking flow, co-leaders, "Worth a nudge" prompts and a per-Circle huddle table. Each is defensible on its own. Together they are what the brief warns against ("dashboards, administrative layers, complex reporting").
- **CI-2. A pending migration.** `20261124090000_follow_circle_activities.sql` is "not applied anywhere yet". The site detects the missing columns. Unverified whether it has since been applied.
- **CI-3. Online only.** Circles needs the network. That is correct, but it is a growing share of the experience that is unavailable in the low-connectivity settings the app is designed for.

**Recommendation:** freeze the scope of Circles. No new steward or church-view capabilities until real use shows they are needed. Review "Worth a nudge" and the per-Circle huddle table against "the app should facilitate ministry, not become the ministry".

**Scores:** 5 · 7 · 6 · 7 · 4 · 7 · Offline 2 · Technical 8.

### 3.10 Leader Tools, invites and MAWL

**Leader Tools hub (`leader-tools.html`): POLISH.**
- It holds three things: MAWL, View Progress and Leader Invites.
- Invite tokens are 256-bit, generated with `crypto.getRandomValues`, expire after 7 days and can be revoked. That is good practice.
- `how-were-doing.html` links back to Leader Tools, but Leader Tools does not link to it, so it is orphaned (Appendix B).
- The page uses three different sign-in surfaces: the denied panel, the inline form and the overlay.

**MAWL checklist (`mawl-checklist.html`, 1,356 lines): SIMPLIFY.** It has:
- networks, a network picker and network roles;
- a **playbook editor** (sections, items, reorder, archive);
- per-person checklists, collaborators added by email lookup (`get_leader_id_by_email`), and MAWL stages.

Model → Assist → Watch → Leave is a simple, reproducible leadership-development idea. Here it is wrapped in a configurable playbook CMS.

Recommendation: a default playbook that cannot be edited, plus per-person MAWL stages. Move playbook editing out of the main flow, or drop it. Online only. It has 23 `console.*` calls.

**Scores:**

| | Simplicity | Visual | Usability | Ministry | Reproducible | Integration | Offline | Technical |
|---|---|---|---|---|---|---|---|---|
| Hub | 6 | 6 | 6 | 6 | 5 | 4 | 2 | 6 |
| MAWL | 4 | 6 | 5 | 7 | 5 | 4 | 1 | 5 |

### 3.11 Progress tracking and maps: CONSOLIDATE

Three pages show overlapping metrics:
- `view-progress.html`: 2,871 lines, map plus metrics. It requires sign-in but not leader role (`initUserPage`), and is linked from Conversation Box ("View Map") and Leader Tools.
- `progress.html`: public worldwide totals.
- `how-were-doing.html`: leader-only, orphaned. It reads `church_assessments` rows for all users and `conversation_events` counts directly from the client (`:805–822`). That depends on RLS that is not in the repo (S-1).

Personal study progress (Commands, Stories, John, SOS) is not summarised anywhere, which matches the "no dashboards" principle. Keep it that way.

**Recommendation:** one map page (signed-in) and one public totals page. Retire `how-were-doing` or fold its period filter into View Progress.

**Scores:** 5 · 6 · 6 · 5 · 3 · 4 · 1 · 5.

### 3.12 Authentication, account management, invitations and sharing

**Findings:**
- **A-1. Four sign-in UIs.**
  1. An inline `#auth-section` form copied into about 45 pages.
  2. `account-overlay.js`, which converts that form into a full-screen overlay.
  3. The access-denied panel on leader pages.
  4. Daily SOS's own form.

  All of them call the same `auth.js` functions except SOS.
- **A-2. Inconsistent sign-out wipes.** The website's sign-out wipe list is incomplete (S-3). The app deliberately keeps device data, which is documented and tested.
- **A-3. Auth links work in Safari, not the app.** Email confirmation and password reset land on the website, not in the app, because there are no Universal Links. This is documented. People must switch to Safari and back, which is confusing for low-literacy users.
- **A-4. Account deletion.** The deletion functions are deployed (`docs/ios/account-deletion-live-status.md`). The iOS UI that uses them was "not yet released" as of 2026-11-19. Unverified whether the build on the App Store includes it. Apple requires in-app deletion (Guideline 5.1.1(v)).
- **A-5. Sharing is consistent where it uses the platform.** Conversation Box and the study pages use `navigator.share`. Church Circle does not (CH-2). Leader invites use copy-link. The app rewrites shared links to `https://obey.tools/…`, which is verified by `offline-smoke`.

**Scores:** Simplicity 6 · Visual 6 · Usability 6 · Integration 6 · Offline 7 (sign-out works offline: `scope:'local'`) · Technical 5.

### 3.13 Other active features: decisions

| Feature | Status | Recommendation |
|---|---|---|
| **UCO checklist** (`uco`, no file extension) | Orphaned. Saves nothing: data is lost on leave (`docs/ios/offline-and-data.md`). No GA. Because it has no extension, GitHub Pages likely serves it as `application/octet-stream`, so the browser may download it instead of showing it (unverified). | **REMOVE** from the app bundle and the site, or rebuild it as a study if it is still needed. Keep the URL as a redirect if it was ever shared. |
| **Stories selector** | Orphaned. Sends people to Google Forms. | **CONSOLIDATE**: if responders need it, link each match to the story page and put it on the Stories list as "Help me choose". Otherwise remove it. |
| **Bible Study (Mark)** `bible-study/` | Titled "Daily SOS through Mark \| Hope for NYC". Links passages to BibleGateway NIV, so it needs the network. Linked only from `church.js`. | **CONSOLIDATE** into Daily SOS, which already bundles Scripture, or relabel it as a church-specific plan. |
| **3 Circles page** | Orphaned. Its video links need the network. | **KEEP**, and link it from Commands step 6 and the 4-1-1 "How" tab (§7). |
| **Conversation Box guide** | Orphaned lead-magnet page. | **KEEP** as a web-only page and exclude it from the app. |
| **Live facilitation** (`supabase/live-facilitation`, `*-live-test.html`, `live-join-test.html`) | Developer test pages are public on the web. 45 `live.*` strings are 0% translated. | **REMOVE** the test pages from the public site, or add `noindex`. Decide whether the feature ships. |
| **2026 ministry report** `2026-report/` | A web page with personal giving links (Venmo, Cash App, PayPal). It **is copied into the iOS bundle** (verified: `app/www/2026-report/`). | **Exclude from the app build** (P1, App Store 3.2.2 risk). Keep it on the web. |
| **Urdu Bible** `scripture.html` | Bundled Urdu text, licence page present. | **KEEP**. |
| **PWA install banner** (Home) | Prompts to install, but the service worker caches nothing (`service-worker.js`). | See O-1. |

---

## 4. UX and design consistency findings

### 4.1 Shared patterns across tools

| Pattern | Conversation Box (benchmark) | Commands / Stories | Signs of John | Church Circle | 4-1-1 | Follow Daily / SOS | Leader pages |
|---|---|---|---|---|---|---|---|
| Home control | `‹ Home` pill, left | Black pill + coloured back pill | Black pill + gold back pill | Centred black pill | Centred black pill + Present | Text header nav | Centred black pill |
| Title | Bebas, left | Bold sans, left, with icon | Bebas outlined, centred, gold | Bebas, centred | Bebas, centred, two-tone | Bebas in dark hero | Mixed |
| Steps | Numbered stages | Numbered accordion | Unnumbered cards with circles | 12-cell circle | Tabs | Day rail | Lists |
| Dialogs | Scrim, `role=dialog`, focus, Esc, No/Yes side by side, danger style | Vision popup (scrim) | Old | **Old, no scrim** | n/a | Own | `confirm()` / own |
| Sign-in | Collapsed inline | Account icon | Inline form | Inline form | Inline form | Own form | Denied panel |
| Body font | System | System | System | System | **Serif fallback** | System | System |

The shared `--ot-*` tokens in `buttons.css` are used for colour. Geometry and type are not shared: Conversation Box defines its own `--cb-*` tokens (`conversation-box.html:45`), Follow Daily uses `grow/grow.css`, and most pages use inline styles. For example, the Home pill is written as an inline `style=` on 20+ pages.

### 4.2 Against the stated identity

| Brief | Current state | Assessment |
|---|---|---|
| White, black, charcoal, light grey; green and gold accents | Followed. Status colours come from tokens. | ✅ |
| Bold condensed type | Bebas Neue is self-hosted and used for titles. Amatic SC for hand-drawn labels. | ✅ |
| **Clean, square elements** | Radii are 12–14px on cards and buttons, and 999px on Home and nav pills. | ⚠️ The app is consistently *rounded*, not square. This conflicts with the brief. Recommendation: **don't** mass-restyle. Define `--ot-radius` once (it exists: 12px) and stop adding new radius values. Decide deliberately whether "square" means 0–4px. Retrofitting is a large visual change with little ministry value. |
| No decorative shadows | Church Circle's circle has `box-shadow: 0 4px 20px`. Old popups have shadows instead of a backdrop. Home's install banner and auth toasts have shadows. | ⚠️ Remove them where a backdrop or border would do. |
| No gradients | Only a highlighter effect in Church Circle present mode (`linear-gradient(#ffe27a,#ffe27a)`, a flat highlight). | ✅ |
| No unnecessary icons or emoji | Conversation Box removed its emoji. Translation strings still contain symbols such as `&#9654;` and `&#8635;` (Church Circle). | Minor |
| Hand-drawn aesthetics where appropriate | 4-1-1 SVGs, Church Circle icons and study icons are strong. | ✅ Strongest brand asset |

### 4.3 Specific UX findings

- **U-1. Home order and colour.** Home encodes the pathway with colour: white → gold → light green → deep green → black. That is good. The Leader Tools button appears only for leaders.
- **U-2. Church Circle dialogs.** See CH-1 and the screenshot. A destructive "Yes" in the primary style is the most important single UX fix outside Conversation Box.
- **U-3. Signs of John cards.** See SJ-1 and SJ-2.
- **U-4. Two back controls compete.** Study pages show *Home* and *← Commands of Christ* as two adjacent pills of similar weight (screenshot). In the iOS app the page's Home pill is hidden and the shell's `‹ Home` is shown, so the app is cleaner than the web. On the web, make the parent link the single primary back control and Home a quiet text link.
- **U-5. Sign-in is everywhere.** Every study page has an account control, and its inline form initialises on load. For a new believer, sign-in is optional noise. Conversation Box's collapsed "Not signed in · Sign in" line is the right weight.
- **U-6. Touch targets.**
  - Conversation Box meets 40–48px.
  - The Church Circle baptism counter buttons are 50px.
  - The Signs of John completion circles are about 28px visually, but the whole card is the target, which causes accidental toggles (SJ-2).
  - Leader pages have 13px text buttons such as "Forgot password?" with `padding:6px`, under 44px.
- **U-7. Reduced motion.** Only 6 of 60 top-level pages honour `prefers-reduced-motion`. Conversation Box does, the studies partly, and Church Circle present mode animates.
- **U-8. Loading and empty states.**
  - Conversation Box has good first-run empty states.
  - Leader pages show "Loading…" text that becomes `error.message` on failure (`how-were-doing.html:815`). That message is a raw Supabase error and not translated.

---

## 5. Technical findings

- **T-1. Duplicated study pages (verified).**
  - 12 Commands pages × ~1,450 lines and 8 Stories pages × ~1,440 lines differ by about 4–6% each.
  - Signs of John: 8 × ~270 lines, differing by about 30%.
  - About 30,000 lines that are effectively 3 templates.
  - Cost: the accordion upgrade reached 20 pages and missed 8. Any fix to progress, sync or accessibility needs 20–28 edits. The website and the app both carry about 1 MB of repeated code.
  - **Incremental fix:**
    1. Move the shared `<style>` and `<script>` into `/study.css` and `/study.js`.
    2. Leave each page as data (title, references, passage HTML, step text keys).
    3. Keep every URL and storage key.
  - This needs no framework and no build step.
- **T-2. Large single-file tools.** Conversation Box is 2,324 lines (147 KB) and View Progress is 2,871 lines. Splitting Conversation Box's script into `conversation-box.js`, a classic script with no bundler, would make it testable without the page. Low priority, since the code is well commented.
- **T-3. Inline handlers.**
  - 37 `onclick=` attributes in Conversation Box and 29 in Church Circle; global functions everywhere.
  - Conversation Box already moved names out of `onclick` strings (the O'Brien bug).
  - This blocks a strict Content-Security-Policy. Not urgent.
- **T-4. Three sync models, documented in three places.** Three-way merge (`local-sync.js`), union (`command-progress.js`) and per-field revisions (`daily-sos-sync.js`). Each is fine. A short `docs/sync.md` naming each model and its guarantees would stop a fourth from appearing.
- **T-5. CDN dependency on the website.** `supabase.js` imports supabase-js from jsDelivr (pinned). html2canvas, qrcode and Leaflet also come from CDNs. When jsDelivr is unreachable (blocked in some countries, or offline), auth, sync and sharing fail and Conversation Box throws (CB-1). The app vendors these, but the website does not. Self-hosting the same files (the app build already produces them) would close the gap.
- **T-6. Localization (verified with a script against `lang/*.json`).**
  - English and Urdu: 1,393 keys, 100%.
  - The other 10 languages: 59–66% overall.
  - Core-tool groups (`index`, `nav`, `four_questions`, `church_assessment`, `common`, `study_ui`, `cmd_study`, `story_study`) are **100%** translated in Spanish, Arabic, Russian and Ukrainian (sampled).
  - The gaps are in:
    - `conversation_box` (71%: the 28 newest redesign and Circles strings);
    - `auth` (90%);
    - `site_text` (365 keys, 0%: page titles, Bible labels, selector);
    - `selector` and `live` (0%).
  - The Follow Daily family has no i18n at all (SOS-1).
  - The app's Settings, offline banner and unsaved-changes prompt are English only (`docs/ios/README.md`).
  - Scripture is English CSB everywhere except Urdu.
- **T-7. Analytics.** Google Analytics is on 47 web pages and is stripped from the app (verified: the build fails if any GA tag remains). Consistent with the brief.
- **T-8. Legacy and dead code.**
  - The WordPress branch (CB-3).
  - `index.html` comments still say "PLACEHOLDER: page not yet created" for live tools (`:262–271`).
  - The `.btn-sos` style on Home has no element using it.
  - A comment in `index.html` says "Supabase v2 PKCE" while `supabase.js` uses the implicit flow (intentionally).
- **T-9. Console noise.** 23 `console.*` calls in MAWL, 19 in View Progress and 10 in Conversation Box. Harmless, but some log full error objects.
- **T-10. Unused dependencies.** `app/package.json` is tight; every plugin is used by the shell. There is no root `package.json`. The `tests/band` and `tests/live` harnesses carry their own `playwright-core` ranges (`^1.54.0`), which drift from the CI pin (1.63.0).
- **T-11. Accessibility.**
  - About 430 non-semantic click targets on the 8 John pages and in the pre-upgrade source of the other 20 study pages. The runtime accordion replaces the latter with real buttons, so only John is affected for users.
  - Church Circle dialogs have no roles.
  - The home language `<select>` has no label.
  - 27 of 60 pages define `:focus-visible`.
- **T-12. No privacy manifest.** No `PrivacyInfo.xcprivacy` in the app target. Capacitor 8 plugins ship their own manifests, so this may be fine. Unverified: check the last App Store Connect upload for privacy-manifest warnings.

---

## 6. Offline reliability assessment

### 6.1 What works where

The iOS app column comes from the project's tests, run in this audit (Appendix A). The website column is verified from code.

| Tool | iOS app, offline, no account | Website, offline | Needs network |
|---|---|---|---|
| Conversation Box | ✅ tested (add, move, notes, next step, sync merge, native backup) | ❌ unless cached by the browser. No service-worker cache. The page throws if the CDN fails (CB-1). | Map milestones (queued), Circles sharing |
| Commands / Stories | ✅ tested (embedded CSB) | ❌ no SW cache | none |
| 4-1-1 | ✅ | ❌ | none |
| Church Circle | ✅ tested | ❌ | Reverse geocoding for location (optional) |
| Signs of John | ✅ page loads; device-only progress | ❌ | none |
| Daily SOS | ✅ bundled WEB text and insights | ❌ | Sync, email |
| Follow Daily hub, Questions | Hub ✅; question videos ❌ | ❌ | YouTube |
| Bible Study (Mark) | List ✅; passage text ❌ (BibleGateway) | ❌ | BibleGateway |
| Circles, church view, Leader Tools, MAWL, maps, invites | ❌ by design | ❌ | Sign-in + network |
| UCO | Opens; **saves nothing** | Same | n/a |

### 6.2 Scenarios (app)

| Scenario | Status | Evidence |
|---|---|---|
| First launch offline | ✅ | All assets bundled. The build fails if a CDN reference remains. `offline-smoke`: 63 pages, 11 external requests blocked, all pass. |
| Airplane mode | ✅ in Chromium emulation | `offline-first.mjs` A. **Not on device.** |
| Intermittent connectivity | ✅ | Failed sync leaves the base unchanged and retries on the next save or when back online (`offline-first` B). Map outbox capped at 200. |
| App terminated and reopened, device restart | Inferred ✅ | `localStorage` persists. The native backup is written about 0.35 s after each change. |
| iOS clears WebKit storage | ✅ JS side tested | Restored from `Library/obey-local-data-backup.json`, missing keys only (`offline-first` C). Native round trip **not tested on a device**. |
| Reconnection and conflicts | ✅ | Three-way merge; the losing version goes to Settings → Recovered from sync; the user is told. |
| App update | ✅ by design | Same bundle ID, scheme and host. No key migrations. A warning against changing `appId` and hostname is documented. |
| Data-loss protection | Mostly ✅ | Mass-deletion guard, ownership guard. Gaps: D-1 (cloud window), CB-2 (corrupt JSON). |
| Packaged Scripture | ✅ CSB in studies, WEB in SOS, Urdu Bible | BibleGateway links in `bible-study/` are online only. |

### 6.3 Website offline

- **O-1. The install prompt promises an offline app the website can't deliver (verified).**
  - Home shows an "Install App" banner (`index.html:300–372`) and registers `service-worker.js`.
  - That service worker has no fetch handler and caches nothing. An installed home-screen app therefore fails with no connection.
  - For users with unreliable internet who don't have the iOS app (Android users, for example), this is the largest gap.
  - **Options:**
    1. Add a small cache-first service worker for the core five tools and their assets. This is plain JS, no framework, and the file list already exists in `app/scripts/build-web.mjs` and `offline-smoke`.
    2. Stop prompting installation.

  The first is higher impact. It needs a cache-versioning plan so deployments don't serve stale pages (regression risk: medium).

---

## 7. Connected pathway opportunities

The aim is a few contextual links that appear when the user's ministry situation changes. These are not stages, not a dashboard and not a forced sequence. Every tool stays standalone. Each suggested link is a single quiet text link or one secondary button.

| Moment (where the user already is) | Their real next step | Suggested link | Where |
|---|---|---|---|
| Conversation Box: a person reaches **Spiritual** | Share a gospel story with them | "Share a Story of Hope with {name}" opens the Stories list. | Person details sheet, under Next step. Not on the row (keeps one action per row). |
| Conversation Box: Discovery response **Trusted** (green light) | Start following Jesus together | "Start 4-1-1 with {name}" | Same sheet, only for Trusted |
| 4-1-1 end of "When" tab | Begin obeying the commands | "Begin Commands of Christ →" (Repent & Believe) | Below the last tab's Next |
| 4-1-1 "How" tab / Commands step 6 "Practice: 3 Circles" | Learn the gospel tool | Link to `3-circles.html` | Inside the step's instructions |
| Commands **Gather** complete, or Commands step 4 "Vision: Acts 2 Church Circle" | Form a church | "Assess your church with Church Circle" | Existing next-command panel or Vision step (the step already opens a popup about the Church Circle) |
| Stories of Hope story complete | Keep sharing | "Next story →", like Commands' next-command panel | Bottom of story |
| Church Circle assessment shared | Develop leaders | Leaders only: "Track leaders with MAWL" | After share. Hidden for non-leaders |

**Look Back / Look Up / Look Forward:**
- Preserved in Commands, Stories and John.
- Not used in Church Circle, 4-1-1 or Conversation Box, which is correct: those are tools, not meeting guides.
- Do not force the frame onto them.

**Do not:**
- add a pathway progress bar;
- add a "your journey" across tools;
- add the Follow Daily hub as a sixth pill on Home.

---

## 8. Security and data integrity concerns

| ID | Finding | Status | Severity |
|---|---|---|---|
| **S-1** | **Core schema and RLS are not in version control.** About 15 tables used by client code (listed in §2) have no `create table` or policy in the repository. Only Circles and Follow Daily, geo, SOS email, live sessions and account deletion are tracked. Nobody can review, test or recreate access rules for people's names, notes and church data. | Verified (absence); policies themselves unverified | P0 |
| **S-2** | **Possible self-promotion to leader.** Leader access is `profiles.role = 'leader'` (`auth.js:62–88`, `band_is_leader` pattern). The client inserts its own `profiles` row (`auth.js:73`) and upserts it (`conversation-box.html:979`). If production policy allows a user to update their own row with no column restriction (as in the e2e fixture `scripts/e2e/fixtures.sql:17`), a user could set `role='leader'` and read leader-only data (`how-were-doing` reads everyone's `church_assessments`). The same question applies to `leader_invites`: can a non-leader insert an invite and redeem it? | Unverified | P0 to check (read-only) |
| **S-3** | **Website sign-out leaves people's names on shared computers.** The documented website behaviour is "sign-out clears the browser". `PRIVATE_DEVICE_KEYS` (`auth.js:207–216`) does not include `obey-sync-recovery` (full person records, including notes, from sync conflicts), `cb-huddle-picks` (names) or `cb-prayers` (names). This matters most for safety-mode users. | Verified | P0 |
| **S-4** | **Leader UI shows raw database error text.** `how-were-doing.html:815` writes `error.message` into `innerHTML`, and leader-tools writes `redeemed_by_email` into `innerHTML`. Data comes from the database or Supabase, so the risk is low, but escape it. Church Circle share image: CH-5. | Verified | P2 |
| **S-5** | **The privacy policy doesn't match the system.** `privacy.html` (2026-11-18) says deletion is "subject to the need to transfer ownership of shared networks or checklists first". The deployed `delete_my_account_with_owned_content` **deletes** owned shared data instead (`docs/ios/account-deletion-live-status.md`). The policy does not mention Circles posts and reflections, initials-only prayer requests, Daily SOS reflections or email reminders (Resend). | Verified | P0 (App Store 5.1.1, user trust) |
| **S-6** | **In-app deletion may not be in the shipped build.** Apple requires deletion inside the app. As of 2026-11-19 the UI was unreleased. | Unverified | P0 to check |
| **S-7** | **The precise location reaches a third party.** `geo.js` sends coordinates rounded to about 100 m to OpenStreetMap Nominatim before city-level coarsening. The privacy policy discloses Nominatim. The iOS permission text says "rounded to your city before it is saved", which is accurate about saving. Fine as is. Note for restricted countries: `geo.js` has `isRestricted` and time-zone checks. | Verified | Info |
| **D-1** | **The Conversation Box cloud save is delete-then-insert.** `pushToCloud` deletes all `conversation_people`, `submitted_events` and `submitted_green_lights` rows, then inserts, as three separate requests (`conversation-box.html:985–1001`). A connection drop between the two leaves the account empty until the next save. The device copy and the mass-deletion guard make recovery automatic **if the same device saves again**. If that phone is lost first, or a second device syncs in that window and is then wiped, the data is gone. Every save rewrites every row. | Verified (code); probability low | P0 (data loss) |
| **D-2** | **Union merge for study progress can bring back unchecked steps.** | Documented, accepted | Info |
| **D-3** | **A storage quota failure goes unnoticed.** `localStorage.setItem` without try/catch in several save paths (Conversation Box `saveConversations`, Church Circle `saveAssessmentState`). If storage is full, the change seems saved but is not. iOS quota is about 5 MB, and the data is small, so the risk is low. | Verified (code) | P2 |
| **D-4** | **The local backup holds names in plain text.** The native backup file and iCloud device backups contain Conversation Box names and notes in plain text. This is disclosed in the privacy policy. For safety-mode users, consider offering "exclude from iCloud backup". | Verified | P3 |

---

## 9. Recommended shared design and development standards

These come from the Conversation Box benchmark. Each is marked as a **shared standard** (adopt everywhere) or **CB-specific** (keep in Conversation Box only).

### 9.1 Shared standards

1. **One page header.**
   - On the web: a single back control at top left. It points to the parent tool (or Home for a tool's root) and uses the `‹` chevron.
   - Below it: the title in Bebas, then a one-line explainer in `--ot-muted` (15px).
   - In the app, the shell already provides `‹ Home`.
2. **Dialogs and sheets** (from `openDialog`, `conversation-box.html:1755`):
   - a scrim;
   - `role="dialog"` or `alertdialog`, with `aria-modal`;
   - focus moved in, and Escape closes;
   - No/Cancel first and Yes/confirm second, side by side;
   - **destructive confirm in `--ot-danger`, never in the primary style**;
   - bottom sheets on phones.
3. **One primary action per row or screen.** Move secondary actions (back, remove, edit) into the details sheet. Put quiet text actions (How it works, Reset) in the footer.
4. **Numbered steps.** Number the stages or steps wherever there is an order: Conversation Box stages 1–4, study steps 1–8. Use an accordion for step instructions.
5. **Feedback.**
   - A toast for completed actions.
   - A bottom bar with one action for follow-ups (the share bar). It auto-dismisses after 6 seconds and pauses on touch.
   - Inline confirmation next to where the user typed.
6. **Empty states that teach the first action.** "Start by adding one person you connected with this week." Show them inside the first container, not as a separate screen.
7. **SVG icons, not emoji.** Strip leading symbols from translation strings at render time.
8. **Persistence.**
   - The device copy first. Never block on the network.
   - Account sync in the background, using `local-sync.js` rules for anything that names people.
   - Every `JSON.parse` of stored data goes through a safe helper.
   - Every `setItem` is wrapped.
9. **Escaping.** Never put user or database text into `innerHTML` or inline handlers. Use `textContent`, or one shared `esc()`.
10. **Tokens.** Move `--cb-*` (ink, muted, faint, line, bg, green, gold) into `buttons.css` (or a new `tokens.css`) as `--ot-*`. Use one radius token per role: card, control, pill.
11. **Touch and motion.** 44px minimum targets, `:focus-visible` everywhere, and honour `prefers-reduced-motion`.
12. **i18n.** New UI strings are added to `en.json` and `ur.json` together, with English fallback for the others. Don't borrow another tool's keys (CH-6). Put shared words under `common.*`.

### 9.2 Conversation Box only

- The four-stage board and its clockwise and stacked layouts.
- The Discovery response picker and its colours.
- Safety mode (Signal first; hints adjusted).
- Map milestones and "first on the map" messages.
- The Circles additions: week focus, initials-only prayer and the share bar. These rely on a Circle membership no other tool has.

### 9.3 Development standards

- Shared page code goes in root-level files (`study.js`, `study.css`, `dialog.js`). No framework and no bundler. The app build already copies everything.
- Every new table or policy goes in `supabase/migrations/` with a contract test in `scripts/*.sql`, run in `follow-circles.yml` style CI. Extend this to the core tables after S-1.
- Every new page is either linked from somewhere or listed in an excluded-pages list in `build-web.mjs` and `docs/`. CI could fail on orphaned pages (Appendix B can become a script).
- Keep the website and app on one codebase. App-only behaviour lives in `app/native-shell/` or behind `window.ObeyApp`.

---

## 10. Prioritized improvement roadmap

Effort: **S** ≤ ½ day, **M** 1–3 days, **L** > 3 days. "Website and app" means the root files change and the next app build picks them up.

### P0: critical defects, security and data-loss risks

| # | Recommendation | Impact | Effort | Dependencies | Regression risk |
|---|---|---|---|---|---|
| P0-1 | **Export the production schema, RLS policies and functions for all core tables into `supabase/migrations/` as a baseline** (read-only `supabase db dump --schema-only` or `pg_dump -s`). Review against S-2. | Makes the security of people's names and notes reviewable and testable | M | Supabase access | None (read-only) |
| P0-2 | **Verify and, if needed, close the leader self-promotion paths** (S-2): `profiles` UPDATE limited to non-role columns, or `role` changed only via `redeem_leader_invite`. `leader_invites` INSERT only for leaders. | Prevents unauthorised access to leader data | S to check; S–M to fix | P0-1 | Medium: test that existing leaders and invites still work |
| P0-3 | **Complete the website sign-out wipe** (S-3): add `obey-sync-recovery`, `cb-huddle-picks`, `cb-prayers`, `cb-steps` and `cb-share-pref` to `PRIVATE_DEVICE_KEYS`. Add a test to `offline-first` D. | Restores the documented shared-computer promise | S | none | Low. The app path is unaffected (`keepDeviceData`). Recovery copies on the web are lost on sign-out, which is the intended behaviour. |
| P0-4 | **Make the Conversation Box cloud write atomic** (D-1): one `replace_conversation_box(people jsonb, events jsonb, lights jsonb)` RPC in a single transaction. Interim with no database change: insert new rows first, then delete rows not in the new set. | Removes the window where the account copy is empty | M | P0-1 for the RPC; DB change needs approval | Medium: run `offline-first` B and the e2e sync tests |
| P0-5 | **Update the privacy policy** (S-5) to the actual deletion behaviour, and add Circles, prayer requests, SOS reflections and email delivery. | Legal and App Store accuracy; trust | S | Owner sign-off on wording | None |
| P0-0 | **Get iOS CI green again.** Decide the Follow Daily hub's card count (FD-1), then update `tests/growing-faith.test.mjs:157–162` and `app/tests/growing-faith-visual.mjs:60` to match. Until then the offline-first suite, the navigation audit and the Simulator build don't run on `main`. | Restores the regression net that protects users' data | S | Product decision on FD-1 | None (tests only) |
| P0-6 | **Confirm that the App Store build includes in-app account deletion** (S-6, A-4), and test both paths with disposable accounts, as the status doc prescribes. | App Store compliance | S | App Store Connect access, a device | None |

### P1: high-impact usability and reliability

| # | Recommendation | Impact | Effort | Dependencies | Regression risk |
|---|---|---|---|---|---|
| P1-1 | **Church Circle dialogs to the Conversation Box standard** (CH-1): scrim, roles, focus, No/Yes order, danger-styled Reset. | Prevents accidental resets; consistency | M | Shared `dialog.css`/`dialog.js` extracted from Conversation Box (optional) | Low–medium. Keep function names; no data change. |
| P1-2 | **Church Circle native share** (CH-2): use `navigator.share({files})` with the existing html2canvas image, falling back to download. | One-tap sharing with a coach | S | none | Low |
| P1-3 | **Signs of John to the shared study pattern** (SJ-1 to SJ-3): the accordion, union sync through `command-progress.js` (storage keys unchanged), next sign. | Brings 8 pages up to the standard; accessibility | M (S if done after P2-1) | Best done with P2-1 | Medium. Keep `john-*-progress` keys, and map the old 13 card IDs to the new steps without losing progress. |
| P1-4 | **Guard Conversation Box startup** (CB-1, CB-2): `if (window.supabase)` in the `DOMContentLoaded` handler, and `readJSON` in `loadFromLocalStorage`. | No blank tool from corrupt data; no error when the CDN fails | S | none | Low |
| P1-5 | **Website offline (O-1):** a cache-first service worker for the core five tools and their assets, with a versioned cache name per deployment. Otherwise remove the install banner. | Core tools usable without internet on Android and desktop | M | A list of core files (reuse the `offline-smoke` page list) | Medium: stale-cache risk. Use network-first for HTML and cache-first for assets, and test a deploy-update cycle. |
| P1-6 | **Exclude `2026-report/` (and `uco`, `conversation-box-guide.html`) from the app bundle** (`build-web.mjs` `EXCLUDE`). | Avoids an App Store 3.2.2 rejection over personal giving links; smaller bundle | S | none | Low. The `offline-smoke` page list may need updating. |
| P1-7 | **Self-host the website's CDN libraries** (T-5) from the same pinned files the app vendors. | Auth, sync and share work where jsDelivr or unpkg are blocked | S–M | none | Low–medium: update `CDN_MAP` in the app build accordingly |
| P1-8 | **Translate the 28 newest Conversation Box strings and the `auth` gaps** into the 10 partial languages (T-6). | Conversation Box fully translated for every supported language | S (content) | Translators | None |
| P1-9 | **Fix the 4-1-1 font fallback** (FQ-1): `font-family` on `body`. | Removes the most visible visual defect | S | none | Very low. Check Urdu and Arabic, which have their own font override. |

### P2: design consistency and ministry workflow

| # | Recommendation | Impact | Effort | Dependencies | Regression risk |
|---|---|---|---|---|---|
| P2-1 | **Extract `study.js` and `study.css`** from the 20 accordion pages (T-1). The pages keep their URLs, passage HTML and storage keys. | One fix instead of 20–28; enables P1-3 | L | none | Medium–high. Snapshot-compare each page before and after with the existing `navigation-audit`, and keep `offline-smoke` green. |
| P2-2 | **Contextual pathway links** (§7): Spiritual → Stories, Trusted → 4-1-1, 4-1-1 → Commands, 3 Circles links, next story, Gather → Church Circle. | Connects the ministry pathway without forcing it | M | New strings in `en`/`ur` | Low |
| P2-3 | **Shared tokens and header** (§9.1 items 1 and 10): promote `--cb-*` to `--ot-*`, one back control, and remove decorative shadows from old popups. | Visual cohesion | M | none | Low–medium (visual only) |
| P2-4 | **Progress on the Stories and Commands lists** (SH-1, CC-2): a small check or "4/8" per item, read from the existing keys. | Returning users see where they are | S | P2-1 makes it trivial | Low |
| P2-5 | **One sign-in surface** (A-1): use `account-overlay.js` for SOS and leader pages, and collapse the inline forms to Conversation Box's one-line "Sign in". | Less noise for new believers | M | none | Medium: auth flows; run `tests/i18n` and the overlay tests |
| P2-6 | **Follow Daily hub simplification** (FD-1, FD-2): recommend one practice, put the others under "Other reading plans", and use the core header and tokens. Add `i18n.js` to the Follow Daily family (SOS-1) for shared chrome first. | Clear next step; begins localization | M | P2-3 | Low |
| P2-7 | **Consolidate the progress and map pages** (§3.11): retire or merge `how-were-doing` into View Progress, keeping the URL as a redirect. | Fewer leader dashboards | M | P0-1 (the RLS it relies on) | Low |
| P2-8 | **Escape the remaining `innerHTML` sinks** (S-4, CH-5); `try/catch` on `setItem` (D-3). | Hardening | S | none | Low |
| P2-9 | **Remove the public developer test pages** (`*-live-test.html`, `live-join-test.html`), or add `noindex` and move them under `/dev/`. Decide the fate of UCO and the selector (§3.13). | Less confusion and a smaller attack surface | S | Owner decision | Low. Check that no external links point to them. |
| P2-10 | **Update the stale docs** (§2): the Growing Faith audit and the iOS README privacy line. Add `docs/sync.md` (T-4). | Accurate onboarding for future work | S | none | None |

### P3: longer-term opportunities

| # | Recommendation | Impact | Effort | Dependencies | Regression risk |
|---|---|---|---|---|---|
| P3-1 | **More than one church in Church Circle** (CH-4), kept minimal: a church name plus a switcher, still one record per church, with no management features. | Real need for coaches of multiple churches | M–L | DB change (`church_assessments` key) | Medium: migration of the existing one-row-per-user data |
| P3-2 | **Universal Links** so confirmation and reset emails open in the app (A-3). | Smoother sign-up for low-literacy users | M | Paid Apple membership (in place), `apple-app-site-association` on Pages | Low |
| P3-3 | **MAWL simplification** (§3.10): a default playbook that can't be edited, per-person stages, and playbook editing behind "Advanced" or removed. | Leadership development stays reproducible | M | Leader feedback | Medium: existing custom playbooks must be kept |
| P3-4 | **Circles scope freeze and review** (CI-1): check "Worth a nudge" and the huddle table against the philosophy, after real-use data. | Keeps the app from becoming the ministry | S (review) | Usage data | n/a |
| P3-5 | **Split the Conversation Box script into `conversation-box.js`** (T-2) and add unit tests for the merge and move logic. | Testability | M | none | Low–medium |
| P3-6 | **Translate the app shell** (Settings, offline banner) and `site_text.*` for the partial languages. | Full multilingual parity | M (content) | Translators | None |
| P3-7 | **An optional "exclude from iCloud backup" in safety mode** (D-4). | Protection for believers in hostile contexts | S–M | Native change | Low |
| P3-8 | **Orphan-page and duplication checks in CI** (§9.3). | Prevents drift like SJ-1 | S | none | None |

### Suggested order

1. **Week 1.** P0-0 (CI), then P0-1, P0-2 and P0-6 (checks), then P0-3, P0-5, P1-4, P1-6 and P1-9 (small, safe fixes).
2. **Weeks 2–3.** P0-4, P1-1, P1-2, P1-7 and P1-8.
3. **Weeks 3–5.** P2-1, then P1-3 on top of it, then P2-4 and P2-2.
4. **Afterwards.** P1-5 (needs a careful deploy plan), the rest of P2, then P3 as real use shows it's needed.

---

## Appendix A: tests run in this audit

All tests were run locally on commit `1fe8b53`, in headless Chromium, with network access blocked by the environment except to npm.

| Test | Result |
|---|---|
| `app`: `npm ci && npm run build` | ✅ "83 pages, CDN dependencies vendored, shell injected". Bundle 16 MB. **`2026-report/` included.** |
| `app/tests/offline-smoke.mjs` | ✅ ALL PASS: 63 pages offline, 11 external requests blocked; Home, shared-link, token and Settings checks |
| `app/tests/offline-first.mjs` | ✅ ALL PASS: sections A (airplane mode, no account), B (sync and merge), C (native backup) and D (website regressions) |
| `app/tests/navigation-audit.mjs` | ✅ ALL PASS: 59 screens × 3 iPhone sizes |
| `app/tests/growing-faith-visual.mjs` and `tests/growing-faith.test.mjs` | ❌ both expect 2 Follow Daily cards; there are 4. **CI on `main` has been red since 23 November** (P0-0). |
| Root SOS tests, `scripts/test-*.mjs`, `node --check` | ✅ (45/46 root tests pass; the one failure is above) |
| `tests/i18n/run.cjs` (Urdu) | ❌ 8 pages never load `i18n.js` (SOS-1). This test is not in CI. |
| Details | [`test-results.md`](test-results.md) |
| Audit screenshots (`docs/audit/screenshots/`, 390px, @2x) | Captured. One page error recorded: Conversation Box, "Cannot read properties of undefined (reading 'auth')", with the Supabase CDN unreachable (CB-1). |

**Not run:**
- Supabase RLS contract tests (`scripts/*.sql`) and the e2e scripts. They need a Postgres 17 service, which CI provides.
- The iOS Simulator and device builds, which need macOS.
- The `tests/band` and `tests/live` harnesses (Band is excluded; live is experimental).

## Appendix B: page inventory and reachability

From internal `href`s in the repository, verified.

| Reachable from Home (directly or within the tool) | Reachable only from another section | Orphaned (URL only) |
|---|---|---|
| conversation-box, stories-of-hope (+8), 4-questions, commands-of-christ (+12), church-assessment, leader-tools → mawl-checklist, view-progress → progress; invite (link) | follow-daily hub → daily-sos, questions (+9), navigators-bible-plan, proverbs-daily; follow-circles, church.html (from Conversation Box / SOS); bible-study (from church.js); signs-of-john (+8) (Ukrainian time zones only) | how-were-doing, stories-of-hope-selector, 3-circles, conversation-box-guide, uco, scripture.html (Urdu only, via urdu.js), band (excluded), *-live-test, live-join-test, 2026-report |
