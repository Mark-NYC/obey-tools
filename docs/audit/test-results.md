# Test results for the December 2026 audit

Run locally on commit `1fe8b53` in headless Chromium (Linux). No production systems were touched. CI history was read through the GitHub API.

| Suite | Command | Result |
|---|---|---|
| App build | `cd app && npm ci && npm run build` | ✅ 83 pages, CDNs vendored, shell injected. `app/www` is 16 MB and **includes `2026-report/`**. |
| Offline smoke | `node app/tests/offline-smoke.mjs` | ✅ ALL PASS: 63 pages offline, 11 external requests blocked |
| Offline-first | `node app/tests/offline-first.mjs` | ✅ ALL PASS: A (airplane mode, no account), B (sync and merge, conflicts, failures, account switching, deletion), C (native backup restore), D (website regressions) |
| Navigation audit | `node app/tests/navigation-audit.mjs` | ✅ ALL PASS: 59 screens × 3 iPhone sizes, plus Home, unsaved-text, Account, Settings, presenter, and Urdu/Spanish bar checks |
| Growing Faith visual | `node app/tests/growing-faith-visual.mjs` | ❌ `two clear paths: 4 !== 2` |
| Root unit tests | `node --test tests/daily-sos-*.test.mjs tests/growing-faith.test.mjs` | ❌ 45 pass, 1 fail: `Growing Faith landing has only one hero headline and two concise choices` (4 !== 2) |
| Circles static contracts | `node scripts/test-{follow-circles,following-together,circle-conversations,circles-unified}.mjs` | ✅ all PASS |
| Syntax | `node --check follow-circles.js daily-sos-circles.js church.js` | ✅ |
| Urdu integration | `NODE_PATH=… CHROMIUM_PATH=… node tests/i18n/run.cjs` | ❌ "i18n not ready" on 8 pages that do not load `i18n.js`: `daily-sos.html`, `follow-circles.html`, `follow-daily-confirm.html`, `follow-daily-manage.html`, `navigators-bible-plan.html`, `proverbs-daily.html`, `privacy.html`, `support.html`. Not run in CI. |

## Why the two Growing Faith tests fail

Both tests assert that the Follow Daily hub offers exactly **two** choices. Commits `b6e1c7f` (Proverbs for Today) and `8052392` (Navigators Bible Plan) raised it to four cards without updating the tests.

Which side is right is a product decision. The audit recommends keeping one recommended practice plus "other plans" (README §3.8, FD-1). Then update the tests to match.

## CI status on `main` (GitHub API, verified)

- `ios.yml` has **failed on every `main` run since 23 November**. The last success was `5dee243`, "Unify Circles for FOLLOW DAILY and Conversations".
- Each run fails at *Growing Faith routes and design consistency*. Because that step fails:
  - the **offline-first suite and navigation audit never run** in CI;
  - the **Xcode Simulator build job is skipped** (`needs: web`).
- `daily-sos-email.yml` runs that include the same test also fail.
- `app-store-release.yml` runs only `npm test` and `offline-first.mjs`, so a release is not blocked by this failure.

## Not run

- `scripts/*.sql` RLS contract tests and `scripts/e2e/*`: they need the Postgres 17 service that CI provides.
- iOS Simulator and device: they need macOS. **No physical-device testing was performed.**
- `tests/band` (Band excluded from this audit) and `tests/live` (experimental feature).
