---
name: adding-a-provider-adapter
description: "Adds or changes an adapter between an application port and an external provider so it fails closed, validates what it receives and cannot contact anyone twice. Use when adding an external provider call, endpoint, webhook or AI capability (OpenAI, Crustdata, Instantly, Slack, bounded HTTPS fetch) or changing an existing adapter's contract."
---

# Adding a provider adapter

A provider is an adapter behind an application port. PostgreSQL stays the source of truth. Read `AGENTS.md` first. Never read, print or commit a key, and never call a real provider to "see the shape". A code task does not authorize a live call.

## Rules that do not bend

- A provider network call never runs inside a database transaction. Persist the durable intent first, then hand off.
- Missing key or gate off means the adapter fails closed (`unavailableX`), never a silent no-op.
- Provider output, webhook bodies and AI output are untrusted. Parse with a zod schema (`safeParse`) before use.
- Thrown errors, logs, events and telemetry carry codes and identifiers only. No bodies, headers, URLs, keys or personal data.
- Adapters never read `process.env`. The composition root injects the key.

## Checklist

1. **Define the port** in `packages/application/src`. Examples: `packages/application/src/triage/ports.ts`, `packages/application/src/slack-port.ts`, `packages/application/src/outreach-ports.ts`. Use a closed outcome union with an `errorCode` and `retryable`. A call with a side effect returns `accepted`, `rejected` or `ambiguous` (`ProviderCallOutcome`). Export it from `packages/application/src/index.ts`, the only public entry.
2. **Write the adapter** in `packages/integrations/src/<provider>/` with three exports. Copy `references/adapter-template.ts`.
   - `createXFromSender(sender)`: takes a narrow sender a test can fake. For fetch providers the sender is the injected `fetchApi` (`packages/integrations/src/outreach/instantly/client.ts`).
   - `createX(apiKey)`: builds the real client. OpenAI uses `maxRetries: 0` and a literal timeout. Crust takes `{ apiKey, fetchApi }` and returns `unavailableX` for a blank key (`packages/integrations/src/crust/company-identify.ts`).
   - `unavailableX`: a frozen port that fails closed, for example `configuration_unavailable` (`packages/integrations/src/triage/openai-reply-classifier.ts`) or `provider_not_configured`.
   - Put `import "server-only";` first in every entry and transport file. Pure schema or contract modules leave it out so testkit and plain Node can import them (`packages/integrations/src/outreach/crust/contract.ts`).
   - OpenAI calls: literal `store: false`, `strict: true`, `maxRetries: 0`, `timeout`. Put untrusted text under `untrustedRequest`. Take model and JSON schema from the stored prompt row, never a constant. Use `shipping-a-prompt-version` for the prompt.
3. **Validate the response.** AI output: the adapter returns `output: unknown`, and the application `safeParse`s it against `packages/contracts/src` (`runReplyClassification` in `packages/application/src/triage/classification.ts`). Wire providers use a schema that names only fields the mapping reads: `packages/integrations/src/outreach/instantly/schemas.ts`, `packages/integrations/src/outreach/instantly/campaign-schemas.ts`, `packages/integrations/src/crust/professional-search-contract.ts`, `packages/integrations/src/outreach/crust/contract.ts`, `packages/contracts/src/slack-payloads.ts`. Bound the body size (`readJson` in `packages/integrations/src/crust/http.ts`). A malformed reply to a call with a side effect is `ambiguous`, not `rejected`.
4. **Classify errors.** OpenAI: `packages/integrations/src/openai-provider-failure.ts`. HTTP providers: `classifyProviderHttpStatus` and `ProviderCallError` in `packages/integrations/src/outreach/execution.ts`. A timeout after dispatch is `ambiguous`. A `409` is `conflict`, not retryable.
5. **Export the subpath and extend boundary tests.** See "Integrations boundaries" below.
6. **Gate on the key.** See "Gating" below.
7. **Wrap a side effect in a provider-effect claim.** Messages, emails, orders, channel or card writes. Read `references/provider-effects.md`. Reads and AI calls do not claim an effect, but a paid or capped read still needs durable admission from its caller.
8. **Add a testkit fake** in `packages/testkit/src/<area>-fakes.ts`, exported from `packages/testkit/src/index.ts`. Copy `references/fake-template.ts`. A fake may import a pure contract subpath to share the real parser (`packages/testkit/src/contact-enrichment-fake.ts`).
9. **Add fixtures and tests.** Read `references/fixture-rules.md` before adding any fixture.
10. **Validate.** Hand off to `validating-a-change`. Narrow first, then the gates in "Validate".

## Integrations boundaries

- `packages/integrations/package.json` has no `.` export. Every public path is a reviewed `exports` subpath. `scripts/architecture/verify-boundaries.ts` asserts the root is absent.
- The package may import only `application`, `contracts` and `domain` (`dependency-cruiser.config.mjs`). It may not import config, database, observability or testkit (`eslint.config.mjs`).
- `apps/web` may import only `<provider>/ingress`, `slack/interactive` and `slack/compose`. `jd-extraction` is allowed in exactly one file, `apps/web/src/server/job-description-resolver.ts`, and `agent-chat/ai-sdk` in exactly one, `apps/web/src/server/agent-chat-model.ts` (`apps/web/eslint.config.mjs`). Web may import `ai` for stream helpers and types only; ESLint bans its model-calling exports and the `@ai-sdk/*` packages there. Execution subpaths stay workers-only.
- A new web-facing subpath must match the pattern in `webIntegrationSubpaths` in `apps/web/eslint.config.mjs`, with allowed and forbidden cases added to `scripts/architecture/verify-boundaries.ts`. A workers-only subpath needs a forbidden case there, like `slack/execution`.
- Run `pnpm lint:architecture`. Use `changing-package-boundaries` for any other boundary change.

## Gating when keys are absent

- Keys and gates are workflows config: add the name to `WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES` and `workflowsSchema` in `packages/config/src/internal/runtime-env.ts`. Gates are exact `1`.
- Every name needs a `blank` entry in `PROVIDER_FREE_TEST_ENVIRONMENT_POLICY` and an empty string in `PROVIDER_FREE_TEST_OVERRIDES` (`packages/config/src/provider-free-test.ts`). The module throws at import when the policy is incomplete. Provider-free tests then run with no key.
- Export one availability predicate (gate AND key), and use it everywhere. Examples: `isTriageClassifierAvailable` in `apps/workflows/src/lib/triage-classifier-ai.ts`, `isTriageReplySendAvailable` in `apps/workflows/src/lib/triage-reply-send.ts`.
- The composition root picks `createX(key)` or `unavailableX`: `createHandlers` in `apps/workflows/src/app/api/inngest/route.ts`. A webhook route returns 503 when its secret is absent (`apps/workflows/src/app/api/webhooks/instantly/[connectionPublicId]/handler.ts`).
- Add the name to `.env.example` with no value. Use `adding-a-feature-gate` for the variable itself.
- Static keys come from environment names. No checked migration uses Supabase Vault, so there is no checked store for a dynamic or per-connection credential. Ask before inventing one.

## Webhooks and ingress

Read a bounded body, check the secret, parse with the `packages/contracts/src` schema, persist to the inbox, answer fast. See `packages/contracts/src/instantly-webhooks.ts` and the handler above. Processing runs later from the inbox; use `adding-an-inngest-function`.

## Validate

- `pnpm --filter @provena/integrations test` and `pnpm --filter @provena/application test`
- `pnpm lint:architecture` when you touch exports or env names (it runs the boundary and environment checks)
- `pnpm check` before handoff
- Effect claims against a real database: `pnpm test:worker-foundation`, only on a disposable local stack

## References

- Read `references/adapter-template.ts` when writing the adapter.
- Read `references/fake-template.ts` when writing the testkit fake.
- Read `references/provider-effects.md` when the call can contact a person, spend money or write to the provider.
- Read `references/fixture-rules.md` when adding or recording a fixture, or running a probe.
- Read `references/providers.md` to find the nearest existing provider, subpaths, schemas, gates and fakes.
