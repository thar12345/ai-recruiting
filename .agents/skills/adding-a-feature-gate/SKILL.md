---
name: adding-a-feature-gate
description: "Adds or renames a Provena OS environment variable, provider API key or exact-1 enablement switch, and lists every file it must reach. Use when adding or renaming an env var, API key or *_ENABLED gate (TRIAGE_CLASSIFIER_ENABLED, SLACK_CLIENT_APPROVAL_ENABLED), editing .env.example, or when pnpm lint:environment fails."
---

# Adding a feature gate or environment variable

Rules come from `AGENTS.md` and `README.md` ("every provider path stays off without its key"). Variable names and tests below were verified in code; re-grep a model variable before copying a pattern.

## Hard rules

- A gate is on only when its value is exactly `1`. Blank or absent is off. Any other value (`true`, `0`, ` 1`) fails config parsing by name.
- Only `packages/config` reads `process.env`. `pnpm lint:environment` rejects any other read (`packages/config/scripts/verify-environment-access.ts`).
- A gate never selects a provider alone. Selection needs the gate and the key, inside an availability helper.
- Without its key or gate, the path must stay off and fail closed. Never add a bypass to make a test pass.
- A code task never sets, rotates or prints hosted credentials, and never reads a `.env.local` file (`AGENTS.md` "Security and authority"). Name variables only.

## Checklist

1. **Name and classify.** Pick gate, key, or plain value. Pick secret or non-secret. Pick web, workflows, both, public, local-only, release-only or backup-only. Gates end in `_ENABLED`. Read `references/secret-classes.md`. A rename is an add plus a remove: grep the old name everywhere.
2. **Grep a model.** Gate model: `grep -rn "TRIAGE_CLASSIFIER_ENABLED" --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.git .`. Key model: the same for `OPENAI_API_KEY`. Copy every site the model touches that applies.
3. **Config schema.** In `packages/config/src/internal/runtime-env.ts`: add the name to `WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES` and/or `WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES`, a field in `webServerSchema` and/or `workflowsSchema` (`optionalEnabledSchema` for gates, `optionalStringSchema` for keys), the line in the `parseWebServerEnv` / `parseWorkflowsEnv` input object, the `WebServerConfig` / `WorkflowsConfig` field with a short doc comment, and the frozen return value. For keys, add the `rejectPlaceholder` check. Which list a name is in decides the hosted deployment boundary (`packages/config/src/internal/environment-boundary.ts`).
4. **Typed readers.** Add one literal `process.env.NAME` line to `readEnvironment()` in `packages/config/src/web-server.ts` and/or `workflows.ts`. Each listed name needs exactly one read. Public `NEXT_PUBLIC_*` names go through `web-public-env.ts` and `web-public.ts` instead.
5. **Provider-free policy.** For a workflows name, classify it in `PROVIDER_FREE_TEST_ENVIRONMENT_POLICY` in `packages/config/src/provider-free-test.ts` (`blank` for gates and keys, else `preserve`). For `blank`, add `""` to `PROVIDER_FREE_TEST_OVERRIDES` and update its pinned tests. Web-only gates are not covered by that policy: pin them in each Playwright config (step 11).
6. **Readiness (only if a release must verify the gate).** Add it to `web-readiness-env.ts` and/or `workflows-readiness-env.ts` and the `ready` routes, then to the `EXPECTED_*` checks in the deploy workflows. Hand off to `preflighting-a-release`. The Triage classifier and inbox gates are not in readiness.
7. **Availability helper and selection.** Put the gate-and-key predicate in `apps/workflows/src/lib/` (model: `triage-classifier-ai.ts`). Select `unavailableX` or the real adapter in `apps/workflows/src/app/api/inngest/route.ts`. For web, add a `*.server.ts` reader that returns `false` on config error (model: `apps/web/src/features/triage/triage-runtime-availability.server.ts`). Read `references/gate-pattern.md`. Adapter details belong to `adding-a-provider-adapter`; function wiring to `adding-an-inngest-function`.
8. **`.env.example`.** Add the name with a blank value and a comment saying which app reads it and what else it needs. Never a real value. No test pins this file, so review it by hand.
9. **Local and cloud scripts.** `scripts/local/environment.ts` (blank value in the bundle of each app that reads it; `scripts/local/environment.test.ts`). Existing `.env.local` files are never overwritten, so an absent name must mean off. The cloud scripts pass provider keys and gates through from the environment's variables, so a new key needs no cloud change. Only a gate that sends email, replies or messages to real people joins the forced-off list in `scripts/claude-cloud/session-start.sh`, `scripts/codex/install.sh`, `scripts/codex/common.sh` (`provena_outbound_off`) and the env file in `scripts/codex/managed.sh`, with their tests.
10. **Hosted workflows.** In `.github/workflows/deploy-staging.yml` and `deploy-production.yml`, add the name in three steps each: preflight, workflow deploy, web deploy (only the apps that read it). Gates come from `vars.`, secrets from `secrets.`. Update the pinned name lists in `scripts/infrastructure/staging-deployment-workflow.test.ts` and `production-deployment-workflow.test.ts`. Do not set the hosted values.
11. **Browser suites.** A gate is the server process's environment, so each gate state needs its own Playwright server. Pin web-only gates to `""` in `apps/web/playwright*.config.ts` and extend the `*-browser-contract.test.ts` that pins them. Hand off to `writing-browser-tests`.
12. **Tests.** Add: exact-`1` and rejection cases in `packages/config/test/web-server.test.ts` or `workflows.test.ts`; a boundary case in `environment-boundary.test.ts`; the name in `SERVER_IDENTIFIERS` in `browser-boundary.test.ts`; helper tests beside the helper; selection cases in `apps/workflows/src/app/api/inngest/route.test.ts`.
13. **Docs.** If `infrastructure/vercel/PRODUCTION_RELEASE.md` or `infrastructure/vercel/README.md` names the family of variables, update it.
14. **Verify.** Run, then hand off to `validating-a-change` for the rest (`pnpm check`, and `pnpm test:e2e` if browser suites changed):

```bash
pnpm lint:environment
pnpm typecheck
pnpm test:scripts
pnpm --filter @provena/config test
pnpm build:test
pnpm build:workflows:test
```

`pnpm build:test` and `pnpm build:workflows:test` run the builds with every provider gate blanked (`scripts/test/run-provider-free.ts`).

## References

- Read `references/variable-touchpoints.md` for the file-by-file table and which test fails when a step is skipped.
- Read `references/gate-pattern.md` when writing the schema, availability helper, `unavailableX` selection or Playwright gate configs.
- Read `references/secret-classes.md` when deciding secret vs non-secret, shared vs per-app, or where a hosted value lives.

## Known gaps

- No test compares `.env.example` with the config name lists.
- The deploy preflight steps are not pinned by name for most gates, so diff them against a sibling gate by eye.
