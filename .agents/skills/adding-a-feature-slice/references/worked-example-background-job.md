# Worked example: triage reply classification (job and provider)

A reply arrives for a candidate. The system requests a label from a provider, stores the label and a short rationale, and lets a Member relabel or classify again. This slice adds a durable job, an outbox event, a worker and a provider adapter to the layers in `worked-example.md`.

## Contents

- Shape of the slice
- 1. Domain
- 2. Contracts
- 3. Schema and pgTAP
- 4. Application
- 5. Database repository
- 6. Provider adapter and fake
- 7. Worker
- 8. Gate and prompt
- 9. Producers and web
- 10. Acceptance and browser tests
- How the job and provider layers slot in

## Shape of the slice

1. A producer calls a protected SQL door. In one transaction it writes a job row, an AI run row, an outbox event and an audit event.
2. The outbox dispatcher publishes the event to Inngest. The event holds identifiers only.
3. The worker claims the job, reloads the thread from PostgreSQL, calls the provider, validates the output and completes the job with its claim token.
4. Every failure is a recorded, named code. Nothing hides in worker memory.

## 1. Domain

- `packages/domain/src/triage/labels.ts`: the label set `replyLabels`, `isReplyLabel`, the classifier input types (`ReplyClassificationInput`) and `normalizeReplyClassificationRationale`.
- `packages/domain/test/triage/labels.test.ts`: label and rationale rules.
- `packages/domain/src/index.ts`: exports the module.

The classifier input type has no profile, Brain, address or header field. The adapter cannot leak what the type never carries.

## 2. Contracts

- `packages/contracts/src/triage-classification.ts`: the strict provider-output schema (`replyClassificationOutputSchema`) and the JSON Schema stored with prompt version 1.
- `packages/contracts/test/triage-classification.test.ts`: valid and invalid outputs.
- `packages/contracts/src/outbox-events.ts`: `triageClassificationRunRequestedEventName`, its envelope schema (identifiers only) and its registry entry on the `interactive` lane.
- `packages/contracts/test/outbox-events.test.ts`: registry coverage.
- `packages/contracts/src/index.ts`: re-exports both.

Provider output is untrusted. The Zod schema in contracts is the authority, not the JSON Schema sent to the provider.

## 3. Schema and pgTAP

- `supabase/migrations/20260917010000_triage_intake_and_inbox.sql`: adds the `replies` classification columns, `app.reply_classification_jobs` with a unique index for one live job per reply, and these doors:
  - `private.request_reply_classification_internal` writes the AI run, its sources, the outbox event, the job run, the job row and an audit event. The event is inserted first because the job run's foreign key is not deferrable.
  - `private.request_reply_classification` is the web door. `private.request_reply_classification_for_content` is the worker door. The internal body has no grant to anyone.
  - `private.claim_reply_classification`, `complete_reply_classification`, `fail_reply_classification` and `dead_letter_reply_classification` fence each attempt by claim token and lease.
- `supabase/migrations/20260917060000_activate_triage_reply_classification_prompt.sql`: activates the prompt in its own migration after the code that needs it. See `shipping-a-prompt-version`.
- `supabase/tests/135_triage_intake.test.sql`: lists the exact grant for each function and role, including the ones that must have none.
- `supabase/tests/143_triage_reply_classification_prompt_activation.test.sql`: asserts the prompt row is active.

Open `adding-a-migration` for the DDL checklist.

## 4. Application

- `packages/application/src/triage/classification.ts`: the error-code taxonomy (the SQL constraint must move with it), `ReplyClassifierPort`, `ReplyClassificationJobStorePort`, `ReplyClassificationDuePort`, `classifyReplyAgain` and `runReplyClassification`.
- `packages/application/src/triage/content-arrived.ts`: the sweep that requests classification for replies whose content has arrived.
- `packages/application/test/triage/classification.test.ts`: success, each failure code, retry, replay and stale claim.
- `packages/application/src/index.ts`: exports the module.

`runReplyClassification` shows the order for any provider job. Claim first, call the adapter with no transaction open, treat a thrown error as retryable, validate the output with the contract, then complete with the claim token.

## 5. Database repository

- `packages/database/src/triage-classification-repository.ts`: implements the job-store and due ports over the SQL doors, with runtime validation of every returned row.
- `packages/database/src/client.ts`: imports the factory, builds it, and exposes `requestReplyClassification`, `claimReplyClassification`, `completeReplyClassification`, `failReplyClassification`, `deadLetterReplyClassification` and `listRepliesDueForClassification` on `Database`.
- `packages/database/src/index.ts`: exports the factory.
- `packages/database/test/triage-classification-repository.test.ts`: row parsing and refusal mapping.

## 6. Provider adapter and fake

- `packages/integrations/src/triage/openai-reply-classifier.ts`: the adapter. No tools, `store: false`, strict JSON schema, no retries inside the sender. The model and schema come from the stored prompt row the claim loaded, never from a constant.
- `packages/integrations/src/openai-provider-failure.ts`: the shared failure mapping, so every capability reports the same named codes.
- `packages/integrations/package.json`: the `./triage/openai-reply-classifier` export. Callers import the public path, not `src`.
- `packages/integrations/test/triage/openai-reply-classifier.test.ts` and `openai-reply-classifier-client.test.ts`: the adapter against a faked sender.
- `packages/testkit/src/triage-fakes.ts`: `FakeReplyClassifier`, re-exported from `packages/testkit/src/index.ts`.

Open `adding-a-provider-adapter` for the adapter checklist.

## 7. Worker

- `apps/workflows/src/inngest/classify-reply.ts`: `createClassifyReply`. It declares the trigger event, `retries: 5`, concurrency per company, one `step.run` for the sensitive attempt, and an `onFailure` that dead-letters after the lease. The step returns identifiers and flags only, so no candidate words reach Inngest history.
- `apps/workflows/src/inngest/classify-reply.test.ts`: runs the function in a test engine with `FakeReplyClassifier`, plus the dead-letter helpers.
- `apps/workflows/src/app/api/inngest/route.ts`: registers the function with the real database and adapter.
- `apps/workflows/src/lib/triage-classifier-ai.ts`: picks the real adapter only when the gate and the key are both present. Otherwise it returns an adapter that fails every job closed.

Open `adding-an-inngest-function` for retry, idempotency and `step.*` rules.

## 8. Gate and prompt

- `packages/config/src/internal/runtime-env.ts`: declares `TRIAGE_CLASSIFIER_ENABLED`. Config files in `packages/config/src/` expose it to the web and workflows runtimes.
- `isTriageClassifierAvailable` in `apps/workflows/src/lib/triage-classifier-ai.ts` is the single predicate. The database cannot read the gate, so callers pass it in.

Open `adding-a-feature-gate` before adding a gate of your own.

## 9. Producers and web

- `apps/workflows/src/inngest/accept-reply.ts`: consumes Sending's `provena/reply.classify.requested.v1` event and calls `acceptReplyHandoff`, which can request classification.
- `apps/web/src/features/triage/triage-actions.ts`: `classifyAgainAction` validates input, checks the gate, runs the command through `runTriageCommand`, and wakes the outbox after commit with `scheduleCommittedOutboxWake` from `apps/web/src/server/a2-outbox-wake.ts`.
- `apps/web/src/features/triage/triage-command-runner.server.ts`: the shared database, actor and correlation id setup.
- `apps/web/src/features/triage/triage-actions.test.ts`: each outcome maps to a state.
- `apps/web/src/features/triage/triage-browser-contract.test.ts`: checks that the Playwright configs open the Triage gates as the suite expects.
- `apps/web/src/app/(workspace)/triage/page.tsx`, with the screen in `apps/web/src/features/triage/components/triage-page.tsx`.

## 10. Acceptance and browser tests

- `scripts/local/verify-triage-acceptance.ts`: package script `test:triage-acceptance`, part of `check:database:core`.
- `apps/web/e2e/triage-inbox.spec.ts`: "relabels with a note, tags an alternate address and classifies again". Fixture: `apps/web/e2e/triage-fixture.ts`.
- `scripts/ci-browser-smoke.sh`: the `gates` case runs that test under "Persisted Triage action" with `playwright.triage.config.ts`.

## How the job and provider layers slot in

- The request door is part of the schema step. It persists the job and the outbox event before anything is published.
- The contract step owns the event envelope and the provider-output schema. Both are versioned.
- The application step owns the ports. The worker and the web depend on the ports, never on the adapter.
- The adapter and its fake come before the worker, so the worker test runs with no network.
- The worker comes after the repository because it calls the claim, complete and fail doors through `Database`.
- The gate and the prompt activation come last in the backend. With the gate or the prompt off, intake still completes and the reply records `not_enabled`. With the gate on and no key, jobs fail closed as `configuration_unavailable`.
