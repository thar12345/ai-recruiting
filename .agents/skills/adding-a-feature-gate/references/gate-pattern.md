# Gate pattern

Contents: [The exact-1 contract](#the-exact-1-contract), [Gate plus key](#gate-plus-key), [Workflows selection](#workflows-selection), [Web side](#web-side), [Playwright gate configs](#playwright-gate-configs), [Worked example](#worked-example).

## The exact-1 contract

`packages/config/src/internal/runtime-env.ts` defines the one schema every gate uses:

```ts
const optionalEnabledSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.literal("1").optional(),
);
```

- Blank or absent becomes `undefined`, which is off.
- `1` is on.
- Anything else (`0`, `true`, `TRUE`, ` 1`, `1 `) fails parsing with an issue that names the variable. The config never guesses.
- The typed field is a boolean computed as `parsed.NAME === "1"`, so no caller sees the string.
- Gates are non-secret. They come from GitHub `vars.`, never `secrets.` (the deploy workflow tests assert this for several gates).
- `INNGEST_DEV` uses `z.literal("1").optional()` without the blank rule. It is local-only and is not a model for product gates.

Cases to copy are in `packages/config/test/web-server.test.ts` ("opens %s only for the exact value 1", "rejects non-exact Triage gate") and `packages/config/test/workflows.test.ts` ("defaults the Triage classifier gate off and accepts only literal one").

## Gate plus key

A gate states intent. A key states capability. A provider path needs both, and each missing half keeps the path off.

| Path                       | Predicate                                                                                                 | Where                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Triage classifier, drafter | `triageClassifierEnabled && openAiApiKey !== undefined` (`isTriageClassifierAvailable`)                   | `apps/workflows/src/lib/triage-classifier-ai.ts`       |
| Triage reply send          | reply-send gate, `instantlyProviderExecutionEnabled` and `instantlyApiKey` (`isTriageReplySendAvailable`) | `apps/workflows/src/lib/triage-reply-send.ts`          |
| Contact enrichment         | `contactEnrichmentEnabled` and `crustDataApiKey` in `createEnrichmentMemberProvider`                      | `apps/workflows/src/lib/enrichment-member-provider.ts` |
| Slack client approval      | `slackClientApprovalEnabled` and `slackBotToken` in `createSlack`                                         | `apps/workflows/src/lib/slack.ts`                      |
| OpenAI-only features       | key alone (`config.openAiApiKey === undefined ? unavailableX : createOpenAIX(key)`)                       | `apps/workflows/src/app/api/inngest/route.ts`          |

Two failure styles exist. Choose one and say so in the interface doc comment.

- Fail closed at runtime. The config accepts a gate without its key; the helper returns the `unavailable` port, and work fails as `configuration_unavailable`. Triage uses this. The helper doc comment explains why: gate-on without a key must not turn a `not_enabled` reply into a job that can only fail.
- Fail at startup. A validator refuses configuration when the gate is `1` and a required secret is missing. Slack uses this through `validateSlackClientApproval` in `runtime-env.ts`, and also requires `SLACK_CORE_MEMBER_USER_IDS` on workflows.

Gate state that the database cannot read must be passed to the database command by the caller. Web passes `triageClassifierEnabled` to Classify again and `triageReplySendEnabled` to the send command for that reason. Web cannot see workflows-only keys, so never document a web gate as "on" when workflows lacks the key.

## Workflows selection

1. Build a typed `Pick<WorkflowsConfig, ...>` for the helper so tests pass small objects.
2. Export `isXAvailable(config)` and make every consumer call it, including the "tell the database it is on" call (model: `createAcceptReply(client, database, isTriageClassifierAvailable(config))`).
3. Export a factory that returns the real adapter only when available, else the shared `unavailableX` port from the package that owns the port (`@provena/application` or `@provena/integrations/...`). Never return `undefined` to a function that expects a port.
4. Wire it in `createHandlers(config)` in `apps/workflows/src/app/api/inngest/route.ts`.
5. Test selection in `apps/workflows/src/app/api/inngest/route.test.ts`. It mocks `loadWorkflowsConfig`, then asserts the `createOpenAI...` factory was called with the key (gate and key present) or not called (gate only). Models: "selects the reply classifier and message drafter only with the exact gate and the shared key" and "keeps intake from requesting classification when the gate is on without the key".
6. A config load failure in the route returns `503 {status: "unavailable"}` (`unavailableResponse`). Keep it.

## Web side

- Wrap the typed field in a `*.server.ts` function with `try { return loadWebServerConfig().field } catch { return false }`. Unreadable configuration keeps the feature closed. Model: `apps/web/src/features/triage/triage-runtime-availability.server.ts`.
- Gate the screen (model: `apps/web/src/app/(workspace)/triage/page.tsx` returns the unavailable screen) and every Server Action (model: each action in `apps/web/src/features/companies/slack-channel-actions.ts` calls `slackClientApprovalEnabled()` first).
- Unavailable copy comes from `apps/web/messages/en.json` (`writing-ui-copy-and-tokens`).
- Webhook routes check the gate and the secret before reading the body (model: `apps/web/src/app/api/slack/events/handler.ts`).

## Playwright gate configs

`apps/web/playwright.shared.ts` `createBrowserSuite` builds the server env in this order: `APP_ORIGIN`, then `PROVIDER_FREE_TEST_OVERRIDES`, then the suite's `environment`. So every workflows-named gate and key starts blank, and a suite opens only what it lists.

- A gate is a server process property. One server cannot show both states, so each state needs its own suite and its own `testMatch`. Models: `playwright.triage.config.ts` (gates on), `playwright.triage-reply-gate-off.config.ts` (one gate blank), `playwright.config.ts` (inbox off).
- Servers reuse ports 3100 and 3102. The comments in those configs explain that the authenticated test harness admits no other origin, so a new suite runs after the previous one stops and starts the existing build.
- Web-only gates are not in `PROVIDER_FREE_TEST_OVERRIDES`. Pin them with `environment: { NAME: "" }` in `playwright.config.ts`, `playwright.dev.config.ts`, `playwright.publish.config.ts`, `playwright.sending-release.config.ts` and `playwright.live-sourcing.config.ts`, as `TRIAGE_INBOX_ENABLED` is.
- The `*-browser-contract.test.ts` files pin each suite's env, the other suites' off state, and the `package.json` script order. Extend them with the config.
- Specs must not call a provider. The Triage suite runs with no key and no worker, so a request is stored and never executed.

## Worked example

`TRIAGE_CLASSIFIER_ENABLED` touches, in order: `.env.example`; `runtime-env.ts` (both name lists, both schemas, both parse inputs, both config types, both returns); `web-server.ts` and `workflows.ts` readers; `provider-free-test.ts` (policy and overrides) and its two tests; `scripts/local/environment.ts` and its test; `session-start.sh`, `scripts/codex/common.sh`, `scripts/codex/install.sh`; both deploy workflows in three steps; both deploy workflow tests; `triage-classifier-ai.ts` and `route.ts`; `triage-runtime-availability.server.ts`; the Triage and Slack Playwright configs and contract tests; and the config tests. Use this list as the full-size checklist and drop what does not apply.
