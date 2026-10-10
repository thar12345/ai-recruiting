---
name: adding-a-feature-slice
description: "Routes a new product capability that spans several layers (a command, screen, background job or provider-backed feature) through the repository's layer order, naming templates and hand-offs to the layer skills. Use when implementing a feature end to end, a vertical slice, or a ticket touching more than one of domain, schema, application, web or workflows."
---

# Adding a feature slice

This skill is a router. It gives the layer order, the names and the hand-offs. The layer skills own their own checklists, so open them instead of working from memory. Rules come from `AGENTS.md`; this skill never overrides it.

## When to use

- A new command, screen, background job or provider-backed feature.
- A ticket that changes more than one of: domain, schema, application, database, integrations, workflows, web.
- Not for a one-layer change: open that layer's skill directly. Not for a bug: use `debugging-with-evidence`.

## Start here

1. Read `AGENTS.md` (sections "Architecture and implementation rules" and "Work and debugging loop") and the nearest nested `AGENTS.md`. Before editing either Next.js app, read the guide named in `apps/web/AGENTS.md` or `apps/workflows/AGENTS.md` under that app's `node_modules/next/dist/docs/`.
2. Run `git status` and keep unrelated work untouched.
3. Write acceptance criteria, including the failure paths (refusals, stale state, retries).
4. If the work needs several PRs or the scope is unclear, open `planning-a-ticket` first.
5. Pick the closest existing slice as a model. Read `references/worked-example.md` for a command slice or `references/worked-example-background-job.md` for a job and provider slice.

## Layer order

Build bottom up. Tests land with each layer, not at the end. Skip a layer only when the capability truly does not need it.

1. Domain invariants: `packages/domain/src/<concept>.ts` and `packages/domain/test/<concept>.test.ts`. Framework-free. Export from `packages/domain/src/index.ts`. A new package edge: `changing-package-boundaries`.
2. Contracts, only for events, provider output or shared payloads: `packages/contracts/src/<thing>.ts`. Event envelopes register in `packages/contracts/src/outbox-events.ts`. See `adding-an-inngest-function`.
3. Schema and protected function: `supabase/migrations/<ts>_<snake>.sql` and `supabase/tests/<NNN>_<snake>.test.sql`. Open `adding-a-migration`. If the runtime floor must move, also `raising-the-schema-floor`.
4. Application command: `packages/application/src/<capability>.ts`. Command, outcome and receipt types, a port, and the use case. Export from `packages/application/src/index.ts`.
5. Database repository: `packages/database/src/<capability>-repository.ts`. Wire it in `packages/database/src/client.ts`, export from `packages/database/src/index.ts`, test it. Add `scripts/local/verify-<area>-concurrency.ts` when two actors can race.
6. Provider adapter, if a provider is called: `packages/integrations/src/<area>/<provider>-<role>.ts` with a fake in `packages/testkit/src/<area>-fakes.ts`. Open `adding-a-provider-adapter`. A new or changed prompt: `shipping-a-prompt-version`.
7. Background job, if work runs off the request: `apps/workflows/src/inngest/<verb-noun>.ts` and its test. Open `adding-an-inngest-function`.
8. Feature gate, only if the task requires a dark launch: `adding-a-feature-gate`. Do not add a flag speculatively.
9. Web transport and UI: `apps/web/src/features/<area>/` actions, state, data, view model and `components/`, then the route under `apps/web/src/app/(workspace)/`. Open `adding-a-web-action-or-page`. Copy, tokens and accessibility: `writing-ui-copy-and-tokens`.
10. Browser tests: `apps/web/e2e/<area>-<story>.spec.ts`. Open `writing-browser-tests`. Add a smoke title in `scripts/ci-browser-smoke.sh` only when the story is a blocking path.
11. Validate and hand off: `validating-a-change`, then `reviewing-a-diff`, then `finishing-a-change`.

Read `references/naming-templates.md` for the exact file patterns and the wiring each one needs.

## Why this order

- Every layer above imports the one below. Package dependencies run domain, then contracts, then application, then database and integrations, then the apps. Enforced by `eslint.config.mjs`, `dependency-cruiser.config.mjs` and `scripts/architecture/verify-boundaries.ts`.
- PostgreSQL is the canonical state. The schema and its protected function land with the application command that calls them, so the command never runs against a missing door.
- Durable intent comes before any side effect. A command that needs background work writes its row and a versioned outbox event in one transaction. See `private.request_reply_classification_internal` in `supabase/migrations/20260917010000_triage_intake_and_inbox.sql`. Events carry identifiers only. The worker reloads state inside its claim. No provider call runs inside a database transaction.
- The UI comes last because it only calls the application command and renders its outcomes.
- A shipped migration is never edited. Change behavior with a new migration, as `supabase/migrations/20261010000000_retire_candidate_review_skip.sql` does.

## Fail closed at every layer

Authorization, company and role data scope, suppression, approval and state transitions must refuse when unsure. Return a named outcome (`actor_forbidden`, `not_found`, `state_conflict`, `suppressed`) and let the UI map it. Never add a bypass to make a happy-path test pass. Test each refusal.

## Stacking rule for multi-PR slices

- Prefer one coherent PR. Split only when one PR would not be reviewable.
- The first PR targets the base branch. Each later PR targets its immediate predecessor.
- Document the dependency in the PR body using `.github/PULL_REQUEST_TEMPLATE.md`.
- Keep every layer green on its own: tests, `pnpm check`, and the database and browser checks that layer needs.
- Do not push, open or merge anything unless the task asks. Plan and branch names: `planning-a-ticket`. The PR itself: `finishing-a-change`.

## Closing review of the final diff

Review the whole diff against its real base for each item below (`AGENTS.md`, "Work and debugging loop", step 6):

1. Boundary leaks: deep imports, framework code in domain, provider calls outside adapters.
2. Authorization and data scope: actor, company and role checks on every new door.
3. PII and secrets: logs, events, fixtures and test artifacts carry identifiers only.
4. Unsafe retries and side effects: idempotency key, replay outcome, fenced claim, no provider call in a transaction.
5. Migration compatibility: grants, RLS, pgTAP, schema revision, backup classification, Prisma projection.
6. Accessibility: keyboard, focus, labels, contrast, reduced motion, loading, empty and error states.
7. Missing failure-path coverage: every refusal outcome has a test at the right layer.

## Definition of done

Acceptance criteria are met. Failure paths are tested. Architecture and product contracts hold. Docs are updated. The diff holds only intended work. Applicable local and remote checks are green, and anything not run is reported. Gate commands live in `AGENTS.md` ("Validation contract"); run them through `validating-a-change`.

## References

- Read `references/worked-example.md` for the Candidate Review trace (approve and reject).
- Read `references/worked-example-background-job.md` when the slice has a worker or provider (triage reply classification).
- Read `references/naming-templates.md` when creating files.
