---
name: adding-an-inngest-function
description: Adds or changes a Provena OS worker function, cron or outbox event in apps/workflows, covering the event contract, SQL producer parity, function shape, route registration, registry inventories and tests. Use when adding an Inngest function, cron or outbox event, or changing retries, concurrency or triggers of one.
paths: ["apps/workflows/**", "packages/contracts/src/outbox-events.ts"]
---

# Adding an Inngest function

Rules come from `AGENTS.md` ("Architecture and implementation rules": durable intent first, events carry only identifiers, retry and concurrency declared). `apps/workflows/AGENTS.md` requires reading the installed Next.js guide under `apps/workflows/node_modules/next/dist/docs/` before you edit `apps/workflows/src/app/api/inngest/route.ts`.

Worked examples: `apps/workflows/src/inngest/classify-reply.ts` (AI worker with lease), `send-triage-reply.ts` (provider send), `outbox-dispatcher.ts` (cron plus wake), `redact-webhook-payloads.ts` (cron only).

## Decide first

- Cron-only function: no event, skip steps 1 and 2.
- New consumer of an existing event: skip steps 1 and 2 and reuse its `eventType`.
- Change to an existing function: edit the function and its test. Touch the inventories (step 6) only if its id, `onFailure` or trigger count changes. See "Changing an existing function" in `references/registry-inventory.md`.
- Name each sensitive operation (reloaded bodies, profiles, provider payloads). Each gets exactly one `step.run`.

## Checklist

1. **Define the event, if new.** Add the strict envelope schema, the name `provena/<area>.<action>.requested.v1`, and the registry entry (lane, `schemaVersion: 1`) in `packages/contracts/src/outbox-events.ts`. Export from `packages/contracts/src/index.ts`. Add the name to the lists in `packages/contracts/test/outbox-events.test.ts`. Read `references/event-registration.md`.
2. **Match the SQL producer.** Producers are SQL: a migration inserts into `app.outbox_events` with `jsonb_build_object` keys equal to the schema keys. Use `adding-a-migration` for the migration, grants, pgTAP and Prisma work. Then run `pnpm exec tsx scripts/database/verify-outbox-event-producers.ts` and confirm no line names your event. A mismatch dead-letters every row.
3. **Ports and adapters.** Application owns the use case and ports (`packages/application`). Database and integrations implement them. Use `adding-a-provider-adapter` for a new adapter and `adding-a-feature-gate` for a new env var. An adapter selected by a gate has an `unavailable*` fail-closed twin.
4. **Write the function** in `apps/workflows/src/inngest/<verb-noun>.ts` as `create<VerbNoun>(inngest, ...ports)`. Start from `references/function-template.ts`. Follow `references/runtime-policy.md` for steps, retries, concurrency, `RetryAfterError`, terminal returns and `onFailure`. Export failure-path helpers by name so a test can reach them.
5. **Register it** in `createHandlers` in `apps/workflows/src/app/api/inngest/route.ts`: import the factory, build the adapter from `config` (real adapter only when the key and gate are present, else the `unavailable*` one), and add the call to the `functions` array. Leave `handle` alone: it returns 503 when config fails to load and closes the database in `finally`. `maxDuration` stays 300.
6. **Update every inventory.** Function ids and counts are listed by hand in tests, the local runtime check and both deploy workflows. Read `references/registry-inventory.md` and run its greps. Add the `-failure` id too when the function has `onFailure`.
7. **Unit test** beside the function in `apps/workflows/src/inngest/<name>.test.ts` with `@inngest/test`. Start from `references/test-template.ts`. Assert id, retries, concurrency and triggers. Assert the serialised output holds no personal data. Cover busy lease, terminal outcomes, a throwing port, and the `onFailure` helpers. For parallel steps use `inngestCheckpoints` from `apps/workflows/src/test/inngest-checkpoints.ts` (see `reconcile-sending.test.ts`).
8. **Route test.** In `apps/workflows/src/app/api/inngest/route.test.ts`, add the gate cases (adapter not built when the key or gate is off, built when both are on), as the existing classifier and reply-send cases do.
9. **Integration driver, if the capability has one.** Drivers live in `apps/workflows/testkit/verify-*-integration.ts` and are wired from `scripts/local/verify-workflow-runtime.ts`. Extend the nearest one only when the capability needs a real Inngest run. A failing check prints one content-free line, `Workflow runtime check failed: check=... reason=...` (`scripts/local/workflow-runtime-diagnostics.ts`).
10. **Validate.** Use `validating-a-change` to pick and order checks. The narrow loop:
    - `pnpm --filter @provena/workflows exec vitest run src/inngest/<name>.test.ts`
    - `pnpm --filter @provena/workflows exec vitest run src/app/api/inngest/route.test.ts`
    - `pnpm --filter @provena/contracts test` (when the event changed)
    - `pnpm exec tsx --test scripts/local/verify-workflow-runtime.test.ts scripts/infrastructure/staging-deployment-workflow.test.ts scripts/infrastructure/production-deployment-workflow.test.ts`
    - Then `pnpm check`. A job or database change also needs `pnpm check:database:core`.

`pnpm test:integration` refuses a database with any active Member. It needs a disposable local stack and `pnpm local:setup` first. Do not run it without that stack.

## Rules that bite

- Events and step outputs carry identifiers, outcome codes, counts and timestamps only. Reload everything else from PostgreSQL inside the step.
- The function id is permanent and versioned, `<verb-noun>-v1`. A new version is a new function. Surface any rename or retirement to the user.
- Terminal outcomes return. Only retryable ones throw. A busy lease throws `RetryAfterError`.
- Retries and concurrency are never defaults. State the reason in the doc comment.
- Persist durable intent before the provider call or the Inngest handoff. No provider call inside a database transaction.
- Do not weaken a registry assertion or skip a test to get green. The deploy gates compare the live registry with these lists.

## Reference files

- `references/function-template.ts`: function skeleton lifted from `classify-reply.ts`.
- `references/test-template.ts`: test skeleton lifted from `classify-reply.test.ts`.
- `references/event-registration.md`: envelope, naming, registry entry, partitions, producer parity, wake path.
- `references/registry-inventory.md`: every file that lists function ids, entry shapes, greps.
- `references/runtime-policy.md`: retries, concurrency, step boundaries, throw or return, `onFailure`.

## Hand-offs

`adding-a-migration` (producer), `adding-a-provider-adapter` (adapter), `adding-a-feature-gate` (env var and gate), `validating-a-change` (checks), `debugging-with-evidence` (a failing run).
