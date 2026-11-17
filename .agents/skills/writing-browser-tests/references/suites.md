# Browser suites

Every suite is built by `createBrowserSuite` in `apps/web/playwright.shared.ts`.
Read each config for its own gates; this table is a map, not a substitute.

Contents:

- Shared behaviour
- Suite table
- Which suite owns a spec
- Smoke list
- Gotchas

## Shared behaviour

From `apps/web/playwright.shared.ts`:

- `testDir` is `./e2e`. One worker, `fullyParallel: false`. Files and tests run in order.
- In CI (`process.env.CI` set): `retries: 2`, `failOnFlakyTests: true`, `forbidOnly: true`. A test that passes on retry still fails the job.
- Locally: no retries.
- Chromium only, `colorScheme: "light"`, `screenshot: "only-on-failure"`, `trace: "off"`.
- Output goes to `test-results/<reportName>` and `playwright-report/<reportName>`.
- The web server spreads `PROVIDER_FREE_TEST_OVERRIDES` (from `@provena/config/provider-free-test`, source `packages/config/src/provider-free-test.ts`) first, then the suite's `environment`. So every provider key and provider gate is blank unless a suite reopens it by name.
- `reuseExistingServer: false`, 120 s start timeout. A busy port fails the start.
- A gate is the server process's environment. A spec that needs a different gate state needs a different server, so a different suite.

## Suite table

| Config (in `apps/web/`)                      | Port | Server                    | Gates open on the server                                                                                                                      | Spec selection                                                                                                                                      | Script                                      | In CI                                            |
| -------------------------------------------- | ---- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------ |
| `playwright.config.ts`                       | 3100 | `next start` (production) | None. `TRIAGE_INBOX_ENABLED` pinned blank; Slack gate blank                                                                                   | Everything except `testIgnore`: `*.dev.spec.ts`, the three sending-release specs, six Slack specs, `publish-candidates.spec.ts`, `triage-*.spec.ts` | `test:e2e:production` (builds first)        | Smoke job `production`; nightly full             |
| `playwright.dev.config.ts`                   | 3101 | `next dev`                | None. `TRIAGE_INBOX_ENABLED` blank                                                                                                            | `**/*.dev.spec.ts` (today `design-system.dev.spec.ts`)                                                                                              | `test:e2e:development`                      | Nightly full only                                |
| `playwright.publish.config.ts`               | 3120 | `vite` publish harness    | None. Harness page, no Next server                                                                                                            | `publish-candidates.spec.ts` (plain `@playwright/test`, no synthetic Member)                                                                        | `test:e2e:publish`                          | Nightly full only                                |
| `playwright.sending-release.config.ts`       | 3102 | `next start`              | `SENDING_RELEASE_ENABLED=1`                                                                                                                   | `campaign-release-admission`, `campaign-client-review`, `campaign-resume-reflow` specs                                                              | `test:e2e:sending-release` (builds first)   | Smoke job `gates` (admission spec); nightly full |
| `playwright.slack.config.ts`                 | 3102 | `next start`              | `SLACK_CLIENT_APPROVAL_ENABLED=1`, fake `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET`, `TRIAGE_INBOX_ENABLED=1`, `TRIAGE_REPLY_SEND_ENABLED=1` | `company-slack-channel`, `slack-submission-delivery`, `slack-phase1/2/3-journey`, `slack-tasks` specs                                               | `test:e2e:slack` (no build)                 | Nightly full only                                |
| `playwright.triage.config.ts`                | 3102 | `next start`              | `TRIAGE_CLASSIFIER_ENABLED=1`, `TRIAGE_INBOX_ENABLED=1`, `TRIAGE_REPLY_SEND_ENABLED=1`                                                        | `triage-*.spec.ts` except `triage-reply-gate-off.spec.ts`                                                                                           | `test:e2e:triage` (no build)                | Smoke job `gates` (inbox spec); nightly full     |
| `playwright.triage-reply-gate-off.config.ts` | 3102 | `next start`              | `TRIAGE_CLASSIFIER_ENABLED=1`, `TRIAGE_INBOX_ENABLED=1`, `TRIAGE_REPLY_SEND_ENABLED` blank                                                    | `triage-reply-gate-off.spec.ts`                                                                                                                     | `test:e2e:triage-reply-gate-off` (no build) | Nightly full only                                |
| `playwright.chat-everyone.config.ts`         | 3102 | `next start`              | None on the server. Its setup turns on the database switch `app.chat_rollout_policy` and its teardown turns it off                            | `chat-everyone.spec.ts`                                                                                                                             | `test:e2e:chat-everyone` (no build)         | Nightly full only                                |

Notes on the table:

- Port 3102 is shared by five suites. They run one after another, never together.
- `authenticated-test.ts` admits only origins 3100, 3101 and 3102 (`supportedApplicationOrigins`). The publish harness on 3120 does not use it.
- "No build" scripts reuse the production build from an earlier step. Run `pnpm --workspace-root run build:test` first when you invoke them alone (the config comments say so).
- No browser suite spends provider budget. Live provider runs are the owner-approved canary and recorder scripts in `scripts/local/` (see `running-ai-evals`), never a Playwright suite.

## Which suite owns a spec

Pick by the server state the story needs, then confirm in the config.

- Default-closed behaviour, or the gate-off boundary of a feature: production suite. Example: `apps/web/e2e/app.spec.ts` proves the Triage unavailable boundary because production pins `TRIAGE_INBOX_ENABLED` blank.
- A story that needs `SENDING_RELEASE_ENABLED`: sending-release suite.
- Slack or Triage stories with a gate open: the Slack or Triage suite.
- A mixed gate state no other suite holds (for example inbox on, reply sending off): its own suite. See `apps/web/playwright.triage-reply-gate-off.config.ts`.
- A story that needs the chat switched on for every Member: the chat-everyone suite. The switch is a database row, not a server gate, so it cannot be mixed into a suite that runs beside other specs. Its config sets and resets it in `globalSetup` and `globalTeardown`.
- A dev-only page such as `/dev/design-system`: name the spec `*.dev.spec.ts`.
- A component with no route yet: the publish harness pattern in `apps/web/e2e/publish-harness/` and `apps/web/playwright.publish.config.ts`.

A spec file belongs to exactly one suite. Production lists the others' specs in `testIgnore`; the gated suites use `testMatch`. If you add a spec to a gated suite, add it to that suite's `testMatch` and to production's `testIgnore`.

## Smoke list

`scripts/ci-browser-smoke.sh` runs these by exact title regex (`--grep`) with `--retries=0`. Two CI jobs call it: `browser` runs `production` and `browser_gates` runs `gates` (`.github/workflows/ci.yml`).

| Mode         | Config                                 | Spec file                                | Label                          |
| ------------ | -------------------------------------- | ---------------------------------------- | ------------------------------ |
| `production` | `playwright.config.ts`                 | `e2e/auth.spec.ts` (two titles)          | Auth and keyboard access       |
| `production` | `playwright.config.ts`                 | `e2e/roles-dashboard.spec.ts`            | Persisted Role                 |
| `production` | `playwright.config.ts`                 | `e2e/company-suppression.spec.ts`        | Suppression                    |
| `production` | `playwright.config.ts`                 | `e2e/sourcing-chat.spec.ts`              | Sourcing chat                  |
| `production` | `playwright.config.ts`                 | `e2e/chat-turn.spec.ts`                  | Agent chat                     |
| `production` | `playwright.config.ts`                 | `e2e/sourcing-threads.spec.ts`           | Sourcing chats                 |
| `production` | `playwright.config.ts`                 | `e2e/outreach-publish.spec.ts`           | Publish eligibility            |
| `gates`      | `playwright.sending-release.config.ts` | `e2e/campaign-release-admission.spec.ts` | Provider-free launch admission |
| `gates`      | `playwright.triage.config.ts`          | `e2e/triage-inbox.spec.ts`               | Persisted Triage action        |

The titles themselves live in `scripts/ci-browser-smoke.sh`. Read the file for the current list rather than copying titles from here.

## Gotchas

- Renaming a smoke test breaks CI: `run_selected` lists the selection first and exits 1 with `Empty smoke selection: <label>` when `Total: 0`. `scripts/infrastructure/ci-workflow.test.ts` pins that behaviour ("an empty browser smoke selection fails before executing tests"). Change the title and the script together.
- The three Slack journey specs (`slack-phase1/2/3-journey.spec.ts`) call `test.skip` unless `providerFreeGithubCi()` is true (`CI=true` and `GITHUB_ACTIONS=true`). Locally they report skipped, not passed. Their evidence is GitHub's nightly run.
- `test:e2e` and `test:e2e:ci` order the suites differently. `test:e2e:ci` builds once and invokes `test:e2e:ci:production`, then `test:e2e:ci:gates`. Production runs `playwright.config.ts`; gates runs publish, sending-release, Slack, Triage, triage-reply-gate-off, chat-everyone and development in that order. Both groups are in `apps/web/package.json` and reuse the build.
- Nightly Regression invokes the root `test:e2e:ci:production` and `test:e2e:ci:gates` wrappers on separate runners and databases. Each wrapper checks ports and zero active Members, then builds once with `build:test`. The matrix allows two concurrent jobs, keeps the 75-minute limit per job and uses `fail-fast: false`. Reports and raw results are uploaded as `regression-browser-<lane>-<run_attempt>`. Do not run the groups concurrently against a shared local stack; use `pnpm test:e2e:ci` for the full sequential run.
