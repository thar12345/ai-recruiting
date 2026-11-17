# New Playwright config checklist

Add a config only when a story needs a server state no existing suite holds: a different gate, a different flag, or a different server (see `suites.md`, "Which suite owns a spec"). Otherwise add the spec to an existing suite.

Contents:

- Steps
- Why each place exists
- Verify

## Steps

Do all of these in the same change.

1. Create `apps/web/playwright.<name>.config.ts` with `createBrowserSuite` from `apps/web/playwright.shared.ts`.
   - Set `baseURL`, `command`, `readinessPath`, `reportName` and `testMatch`.
   - Put every gate the suite opens in `environment`, and nothing else.
   - Pin `TRIAGE_INBOX_ENABLED: ""` unless the suite is meant to open it. It is not in `PROVIDER_FREE_TEST_OVERRIDES`, so it is not blanked for you, and `.env.local` could otherwise open it. Every existing config pins it (`playwright.config.ts`, `playwright.dev.config.ts`, `playwright.publish.config.ts`, `playwright.sending-release.config.ts`).
   - Open a gate by repeating its name with a value. Repeat a gate that is already blank when it is the one fact the suite holds (`playwright.triage-reply-gate-off.config.ts` does this).
   - Write a doc comment that says why the suite cannot share a server with another one.
2. Choose the port.
   - Prefer reusing 3102 for a `next start` suite that runs after the others have stopped.
   - A new port means a new origin: add it to `supportedApplicationOrigins` in `apps/web/e2e/authenticated-test.ts` if specs sign in. `apps/web/src/features/outreach/campaign-release-browser-contract.test.ts` matches that set with a regular expression, so update the expression too.
   - Add the new port to the array in `scripts/test/require-provider-free-ports.ts` (today `3001, 3102, 3120, 8288`).
3. Move the specs between suites.
   - Add the new spec files to the config's `testMatch`.
   - Add them to `testIgnore` in `apps/web/playwright.config.ts`, so the production suite does not also run them. If the files belong to a family another gated suite matches (for example `triage-*`), add them to that config's `testIgnore` as well.
4. Register the scripts in `apps/web/package.json`.
   - Add `test:e2e:<name>`: `playwright test --config=playwright.<name>.config.ts`. Prefix it with `pnpm --workspace-root run build:test &&` only when it is the first server-backed script to run after a build. Later scripts reuse the build (see the sending-release and slack scripts).
   - Add `pnpm test:e2e:<name>` to the `test:e2e` chain. Contract tests pin the tail of this string with a regular expression, so keep the order they expect or update them.
   - Add `playwright test --config=playwright.<name>.config.ts` to exactly one CI group. `test:e2e:ci:production` contains the production config; `test:e2e:ci:gates` contains publish, sending-release, Slack, Triage, reply-gate-off, chat-everyone and development, in that order. Keep chat-everyone before development and shared-port suites sequential. `test:e2e:ci` builds once and invokes both groups. Update the exact partition contract in `scripts/infrastructure/database-workflow.test.ts` when adding a config.
5. Root `package.json`: no new script is needed. `test:e2e`, `test:e2e:production`, `test:e2e:development`, `test:e2e:ci`, `test:e2e:ci:production` and `test:e2e:ci:gates` wrap the web scripts. The two CI group wrappers build once after both preflights; their web scripts reuse that build. Add a root wrapper only if the existing ones stop covering the suite. A root wrapper must repeat the two preflights (`tsx scripts/test/require-provider-free-ports.ts && pnpm local:members:require-empty`).
6. Add a browser-contract test at `apps/web/src/features/<feature>/<name>-browser-contract.test.ts`. Model it on:
   - `apps/web/src/features/triage/triage-browser-contract.test.ts` (gate-on suite plus gate-off sibling)
   - `apps/web/src/features/companies/slack-browser-contract.test.ts`
   - `apps/web/src/features/outreach/campaign-release-browser-contract.test.ts`

   It starts with `// @vitest-environment node`, imports the configs directly, and pins:
   - `testMatch` (and `testIgnore` where it applies),
   - `webServer` command, `env` (spread `PROVIDER_FREE_TEST_OVERRIDES`, then `APP_ORIGIN` and the gates), `reuseExistingServer: false` and `url`,
   - that provider keys and execution gates stay blank,
   - that every other suite's server keeps your gate off (add the new config to the `it.each` list in the Triage contract when it concerns a Triage gate),
   - the `test:e2e` and owning CI group script strings, with `test:e2e:ci` retaining both groups,
   - that production's `testIgnore` lists the new specs.

7. Decide on CI smoke (SKILL.md step 5). If a critical journey lives in the new suite, add a `run_selected` line to the `gates` case in `scripts/ci-browser-smoke.sh`. No workflow edit is needed: `browser_gates` in `.github/workflows/ci.yml` already runs that case and the two nightly CI groups cover the full chain on separate runners and databases.
8. If the suite needs a hand-started service or spends provider budget, say so in the config header and keep it out of `test:e2e`, `test:e2e:ci`, both CI groups and every workflow. That is a decision to raise with the user first; provider-backed runs belong in the owner-approved scripts under `scripts/local/`.

## Why each place exists

| Place                                  | What breaks if you skip it                                               |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `testIgnore` in `playwright.config.ts` | The production server (gates blank) runs a spec that needs a gate open   |
| `supportedApplicationOrigins`          | `requireApplicationOrigin` fails every signed-in test with a fixed error |
| `require-provider-free-ports.ts`       | A stale process holds the port and the web server fails to start late    |
| `test:e2e` and `test:e2e:ci`           | The suite never runs locally or in the nightly regression                |
| Browser-contract test                  | A later edit can open a provider gate or move a spec with no failure     |
| `scripts/ci-browser-smoke.sh`          | The journey runs only nightly, not on every pull request                 |

## Verify

Run the narrow checks first.

- `pnpm --filter @provena/web test` runs the browser-contract tests with the rest of the web unit tests.
- `pnpm test:scripts` runs `scripts/infrastructure/ci-workflow.test.ts` and the other script tests.
- `pnpm check` is the gate before hand-off. It does not run Playwright.

Then run the new suite following `local-run-order.md`. In a cloud session with no Docker, rely on GitHub CI for the browser result and say so.
