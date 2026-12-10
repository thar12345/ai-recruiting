---
name: writing-browser-tests
description: "In apps/web only. Writes and changes Playwright browser specs, fixtures and suite configs for the web app, and decides what joins CI browser smoke. Use when proving user-visible behaviour in Playwright, adding or changing an e2e spec, fixture or playwright config, choosing a browser suite, or selecting CI smoke tests."
---

# Writing browser tests

Browser tests live in `apps/web/e2e/` and run on the Playwright suites in `apps/web/playwright*.config.ts`. Every suite is provider-free and signs in a synthetic Member. Automated tests never need Google (`README.md`).

## Rules that apply to every step

- Import `test` and `expect` from `apps/web/e2e/authenticated-test.ts` for any signed-in spec. It creates the synthetic Member and its Supabase session (`apps/web/e2e/local-auth-runtime.ts` supplies the local keys).
- Fixtures write through the real SQL producers and never delete append-only history. Restore any shared state you change.
- Locators are roles with accessible names. Copy is read from `apps/web/messages/en.json`, never typed as a literal. Test ids appear only as axe `include` selectors (`apps/web/e2e/outreach-members.spec.ts`).
- Never add `waitForTimeout`, a loosened assertion, a skip or a bigger timeout to hide a flake. CI has `retries: 2` and `failOnFlakyTests`, so a pass on retry still fails the job (`apps/web/playwright.shared.ts`).
- Wait on a landmark before asserting (`waitForLandmark` in `apps/web/e2e/landmarks.ts`). Streaming markup can match twice, and strict-mode errors are not retried.
- Do not run `pnpm test:e2e` against a database in an unknown state. Follow step 4.

## Procedure

1. **Choose the suite.** A gate is the server's environment, so the story picks the server. Read `references/suites.md`.
   - Default-closed behaviour and gate-off boundaries: production suite (`apps/web/playwright.config.ts`, port 3100).
   - Sending release, Slack or Triage gate open: `playwright.sending-release.config.ts`, `playwright.slack.config.ts` or `playwright.triage.config.ts` (port 3102).
   - A mixed gate state no suite holds, such as Triage inbox on with reply sending off: a new suite. Go to step 6.

2. **Write the fixture through SQL producers.** Read `references/fixture-rules.md`, then start from `references/fixture-template.md`.
   - Prefer an existing fixture: `sourcing-fixture.ts`, `triage-fixture.ts`, `outreach-fixture.ts`, `roles-dashboard-fixture.ts` under `apps/web/e2e/`.
   - New fixture: a fresh Company and Role per call, assigned to `syntheticSession.ids.memberId`. Use the migrator login only for facts with no producer, and the worker or web login for their own functions.
   - If the fixture needs a worker's effect, reuse a bridge such as `apps/web/e2e/sourcing-worker-bridge.ts`. Do not import `apps/workflows` from a new file. The only exception is `apps/web/e2e/outreach-enrichment-worker-fixture.ts` (`dependency-cruiser.config.mjs`).

3. **Write the spec.** Start from `references/spec-template.md`. Its shape comes from the Sourcing tab's candidate-card spec, which was deleted with that surface. Read `apps/web/e2e/role-candidates.spec.ts` for the same checks (phone width, dark mode, no sideways scroll) on a surface that still exists. A further model is `apps/web/e2e/triage-inbox.spec.ts` (landmark-scoped helpers, ICU message helper).
   - Prove persistence against stored rows or a reload, not only the screen.
   - Check phone width (320 is the common choice; 375, 390, 768, 1280 and 1440 also appear), no horizontal overflow, and `expectNoAccessibilityViolations` from `apps/web/e2e/accessibility.ts`.
   - A `Card` hides its overflow (`apps/web/src/components/ui/card.tsx`), so a page-width check cannot see a long value clipped at the card's edge. Where a row shows user-supplied text such as a link or an address, compare its elements' boxes with their column or card, as `apps/web/e2e/role-archive.spec.ts` and `apps/web/e2e/roles-dashboard.spec.ts` do.
   - Check dark mode with `test.use({ colorScheme: "dark" })` when colour is involved.
   - Use `page.emulateMedia({ reducedMotion: "reduce" })` when the story has motion (`apps/web/e2e/heyreach-export.spec.ts`).
   - Attach screenshots with `testInfo.attach` for the PR (step 7).
   - Keep the title stable and specific. Smoke selection matches it by exact text.

4. **Run it locally in the right order.** Read `references/local-run-order.md`. In short: `pnpm test:e2e:install` once, `pnpm local:setup`, then `pnpm db:test` if you need it, then `pnpm backup:recovery:smoke` only if backup tooling changed, then `pnpm local:setup` again, then `pnpm test:e2e`.
   - Browser fixtures leave rows that pgTAP and the recovery drill reject. Run those first or reset between.
   - Run the whole owning suite, not only your title, before hand-off.
   - In a cloud session with no Docker, use GitHub CI's browser results and say so. Never start `dockerd` by hand (`AGENTS.md`).
   - The three Slack journey specs skip locally unless `CI=true` and `GITHUB_ACTIONS=true`. A local skip is not a pass.

5. **Decide whether it joins CI smoke.** Smoke runs on every pull request through `scripts/ci-browser-smoke.sh`, in the `browser` and `browser_gates` jobs of `.github/workflows/ci.yml`. Nightly Regression runs `pnpm test:e2e:ci:production` and `pnpm test:e2e:ci:gates` on separate runners and databases (`.github/workflows/regression.yml`). Together they cover the full matrix; `pnpm test:e2e:ci` remains the sequential local entry.
   - Add a critical journey to the smoke list by exact title: one `run_selected <config> <file> '<title regex>' '<label>'` line in the `production` or `gates` case.
   - Keep the list short. One test per feature area, the one that proves the end-to-end journey.
   - An empty selection exits 1 (`Empty smoke selection`), pinned by `scripts/infrastructure/ci-workflow.test.ts`. If you rename a smoke test, change the script in the same commit.
   - Most specs stay nightly-only. Say which you chose and why in the PR.

6. **New config only if no suite fits.** Read `references/new-config-checklist.md`. It lists the four registration places and the extra edits that go with them:
   - `test:e2e` and the appropriate `test:e2e:ci:production` or `test:e2e:ci:gates` group in `apps/web/package.json` (`test:e2e:ci` invokes both groups);
   - a browser-contract test, `apps/web/src/features/<feature>/<name>-browser-contract.test.ts`;
   - the allowed origin ports in `apps/web/e2e/authenticated-test.ts`;
   - `scripts/test/require-provider-free-ports.ts`.
     Also update `testIgnore` in `apps/web/playwright.config.ts`, and pin `TRIAGE_INBOX_ENABLED` explicitly.

7. **Attach visual evidence to the PR.** `.github/PULL_REQUEST_TEMPLATE.md` has a "Visual evidence" section, required for user-visible UI changes.
   - The attached screenshots land in `apps/web/playwright-report/<reportName>/` and `apps/web/test-results/<reportName>/`. CI uploads both as artifacts.
   - Inspect the affected states at the viewports you tested before you attach anything. `testing-in-the-browser` drives the running app for that, and `attaching-visual-evidence` uploads the result.
   - Use `N/A` only when the change is not user-visible.

## Hand-offs

- Full validation order and the final gate: use `validating-a-change`. `pnpm check` does not run Playwright.
- The page, action or component under test: `adding-a-web-action-or-page`.
- Copy, colour tokens and type roles that the spec asserts: `writing-ui-copy-and-tokens`.
- A failing CI browser job: `repairing-ci`.

## References

- Read `references/suites.md` when choosing or auditing a suite, or when adding a smoke test. It has the config, port, gates, script and CI table.
- Read `references/fixture-rules.md` when writing or editing a `*-fixture.ts` or touching the synthetic Member.
- Read `references/local-run-order.md` before running any browser command, and when a run fails with a broad, unrelated collapse.
- Read `references/new-config-checklist.md` when a story needs a server state no suite holds.
- Start from `references/spec-template.md` and `references/fixture-template.md`. Both are fenced code to copy, not files that are built; their headers say how to retarget the imports.
