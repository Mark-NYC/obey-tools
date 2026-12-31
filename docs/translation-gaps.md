# Translation gaps (Urdu), December 9, 2026

`tests/i18n/run.cjs` runs in CI (iOS workflow, web job). It checks:
- the dictionary;
- every page in Urdu;
- RTL layout and mobile width;
- the 4-1-1 tabs, Church Circle steps, studies, language switching and Arabic.

This document lists what is **not translated yet**. Counts come from
`I18N_AUDIT=1`: the number of distinct visible Latin-script strings on the page
in Urdu. Brands, Bible edition abbreviations (OUCV) and Biblica attributions
are intentional.

## English-only pages (declared, tested)

These pages had no i18n initialisation at all. Phase 1 added it: they now
load `i18n.js`, keep the reader's language choice, and show shared messages
(such as sign-out prompts) in that language. Their own content is still
English, so they declare `<html data-content-lang="en">`. That keeps them
left-to-right, because English laid out right-to-left reverses punctuation.

The test pins this exact list. A page that opts out without review fails CI.

| Page | Untranslated strings | Notes |
|---|---:|---|
| `daily-sos.html` | ~430 | Daily readings, insights and UI: large content set |
| `navigators-bible-plan.html` | ~426 | Reading plan: large content set |
| `proverbs-daily.html` | ~60 | Proverbs UI |
| `privacy.html` | ~29 | Legal text: needs a reviewed translation, not machine text |
| `2027.html`, `my-profile.html`, `rise-and-shine-prayer.html`, `fast-reading.html` | not counted | English only since December 2026 |
| `follow-circles.html` | ~10 shell (more after sign-in) | Circles UI |
| `support.html` | ~8 | |
| `follow-daily-manage.html` | ~7 | Email preferences |
| `follow-daily-confirm.html` | ~7 | Email confirmation |
| `email.html` | not counted | Admin-only email health page |

## Partly translated pages (Urdu layout, some English left)

| Page | Strings | Examples |
|---|---:|---|
| `3-circles.html` | 32 | Language list of the external 3 Circles resource (intentional: native names) |
| `church.html` | 9 | "Circles", "CHURCH VIEW", "See how conversations are moving across your church's Circles…" |
| `progress.html`, `index.html`, `conversation-box-guide.html`, `404.html`, `reset-password.html` | 1–2 | Brand names only (intentional) |

## Needs native-speaker review
- `auth.unsynced_signout_confirm` (added in Phase 1): written without native
  review.
- The checklist in `docs/urdu-review.md` still applies.

## Not covered by automated tests
- Languages other than Urdu and Arabic: only the dictionary fallback is tested.
- Email content (Daily SOS emails) is English only.
- The iOS app's native Settings page (`app/native-shell/pages/app-settings.html`):
  only the sign-in labels are translated; deletion, export and backup text is
  English. It is not in the browser test either, because it exists only in the
  app bundle.
