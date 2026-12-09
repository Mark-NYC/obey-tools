# Phase 2: Shared design and development standards (plan)

**Goal.** Write down what makes Conversation Box the quality benchmark, so
every tool can be built and reviewed against the same written standard and
shared code. Then upgrade Church Circle first. No visual redesign of other
tools and no new features in this phase.

**Starting point (from the repository today).**
- Conversation Box defines its look in page-local `--cb-*` variables.
- Church Circle uses a different set, `--ot-*`, with `buttons.css`.
- Each page carries its own inline `<style>`.
- Sync is solid but tool-specific: Conversation Box uses the `cb_sync`
  RPC; Church Circle uses `local-sync.js` merges with direct table writes.
- Tests are strong but per tool.

## Deliverables

| # | Deliverable | Contents | Done when |
|---|---|---|---|
| 1 | `docs/standards/design.md` | Taken from Conversation Box, not invented: type scale (Bebas titles, body sizes), colour roles, spacing, radius, tap targets (≥ 44 px), one primary action per row, a single dialog pattern (scrim, No/Yes side by side, Escape, focus moved in), bottom sheets on phones, SVG icons instead of emoji, RTL mirroring, empty and first-run states, 375/768/1440 layouts | Reviewed against Conversation Box screenshots; no page changes yet |
| 2 | `tokens.css` (shared) | One set of variables merging `--cb-*` and `--ot-*` under neutral names. The old names stay as aliases, so nothing changes visually. | Visual diff of Conversation Box and Church Circle is pixel-identical at 3 sizes |
| 3 | `docs/standards/development.md` | Offline-first rules (device copy first; never block on the network). Sync rules: account data writes only through an authenticated RPC with record ids and revisions, retries are idempotent, conflicts go to Recovered from sync, no client delete-all. Sign-out privacy: every storage key classified. i18n: no hard-coded strings, English-only pages declared. Migration rules: proposed, preflight, backup, rollback, local and CI test, independent review, applied by the owner. | Each rule points to the code or test that already does it |
| 4 | Shared test kit | Lift the Conversation Box checks into reusable helpers: offline/airplane, two-device conflict, interrupted and lost-reply saves, long multilingual text, sign-out key inventory, 3-size screenshots, i18n RTL. | Conversation Box suites use the kit with no lost checks |
| 5 | Tool scorecard | One table per tool, scored against 1 and 3 (pass / gap / n.a.), with the gaps listed | All tools scored; gaps become the upgrade backlog |
| 6 | **Church Circle upgrade** (first tool) | Bring it to the standard: shared tokens and dialog pattern; its account sync through an authenticated RPC with record ids, revisions and idempotent retries, modelled on 04 (proposed migration, reviewed before applying); the shared test kit at 3 sizes and in Urdu | Scorecard all pass; offline, two-device and interrupted-save tests pass; screenshots before and after reviewed |

## Order and checkpoints

1. Deliverables 1 and 3: documents only. Checkpoint: owner review.
2. Deliverable 2 (tokens, no visual change) and 4 (test kit). Checkpoint:
   pixel-identical diffs; CI green.
3. Deliverable 5: scorecard. Checkpoint: owner agrees the Church Circle gap
   list.
4. Deliverable 6: Church Circle.
   - Client and migration on one branch; the migration proposed with its
     preflight, rollback and tests.
   - Checkpoint: independent review; the owner applies the migration;
     production smoke with a test account; device checklist.

## Out of scope

- Redesigning other tools.
- New features.
- Band.
- Changing Conversation Box itself: only extracting from it.

## Carried over from Phase 1 (do before or alongside Phase 2)

- Review and apply 05.
- Approve and apply 06.
- Set up the off-site backup.
- Run the signed-in smoke test.
- TestFlight build and device checklist.
- Baseline the production schema (no data) into `supabase/migrations/`.
