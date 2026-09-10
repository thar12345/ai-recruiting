# A5-13 implementation handoff

**Ticket:** [A5-13 — Review recent feedback before another search](./tickets/A5-13.md)

**Current branch:** `codex/a5-13-feedback-review`

**Stack parent:** `codex/a5-12-expansion`

**Recorded parent/head at handoff:** `23fa7dc7f8fcb31b355347ffab28f9ee59faeac0`

**Parent PR:** [#365](https://github.com/provena-eng/provena-os/pull/365)

**Planned PR title:** `Review recent feedback before another search.`

**Status:** implementation is present but uncommitted; final validation, commit, push, PR creation, and CI are still required.

## Read this first

The working tree contains the complete A5-13 implementation plus its tests and
documentation. Do not reset, clean, or recreate the branch. The branch still
points at the exact A5-12 parent commit because none of the A5-13 work has been
committed yet.

Preserve these local-only files and states:

- Do not stage or edit `.codex/**`. It is untracked user-local state.
- Do not edit or stage `supabase/config.toml`. It is marked `skip-worktree` and
  contains the user's local Google Auth configuration.
- The A5-13 migration is the only file currently staged, and it was edited
  again after staging. `git status` therefore shows it as `AM`. Stage its final
  working copy with the rest of the feature before committing.
- The generated Prisma projection in `packages/database/prisma/schema.prisma`
  has a large model reorder. This came from the repository's verified local
  introspection path after the new completion-revision foreign key was added;
  it is expected and must not be manually reverted.

Use the repository-pinned Node path for commands:

```sh
/usr/bin/env PATH=/Users/shivamsuri/.nvm/versions/node/v24.19.0/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin <command>
```

## What is implemented

### Database contract and repeat-Run gate

`supabase/migrations/20260909160000_strategy_feedback_review.sql` advances the
schema/runtime revision to `20260909160000` and activates the pre-run feedback
review contract.

The migration now provides the following behavior:

- Extends feedback-review, job, AI-run, and Strategy provenance fields needed
  to bind a review to an exact Role, preceding Crust Run, immutable completion
  revision/checksum, approved base Strategy, Brain inputs, prompt, generation,
  actor, and idempotency key.
- Seeds prompt version 1 for capability `strategy_feedback_review`. It is
  inactive by default and uses the fixed ID
  `a5130000-0000-4000-8000-000000000001`.
- Defines the closed eligible feedback set in
  `private.strategy_feedback_event_is_eligible`: candidate-review CPL
  rejection/client pass feedback and supported structured Strategy edits.
  Copy complaints, raw messages, Slack content, and manual notes are excluded.
- `private.request_strategy_feedback_review` locks and verifies the latest
  successful Crust Run/completion and exact approved current Strategy, freezes
  a deterministic latest-50 corpus at a stored cutoff using descending
  `(recorded_at, id)`, and persists exact input IDs and ordinals.
- Empty input creates a durable `no_change` review without an AI run, job, or
  outbox event, but still requires explicit Member acceptance.
- Nonempty input creates one dedicated AI run, job, and IDs-only
  `provena/strategy-feedback-review.generate.requested.v1` outbox event.
- `private.claim_strategy_feedback_review` reloads the private input text and
  Strategy only inside the worker claim. The event and step result contain no
  feedback text or Strategy payload.
- `private.settle_strategy_feedback_review` validates the complete proposed
  after-state, referenced feedback IDs, exact changed blocks, warnings, and
  compiler-supported Strategy shape before storing a readable proposal.
- `private.accept_strategy_feedback_review` and
  `private.reject_strategy_feedback_review` are exact-lock/idempotent Member
  commands. A changed acceptance appends an unapproved `feedback_confirmed`
  Strategy version and one causal schema-v2 Feedback Event; unchanged items
  preserve their prior provenance. A no-change acceptance binds the exact base
  approval and appends no version or feedback.
- A firm hard-constraint change requires an explicit acknowledgement warning.
- Feedback, completion, and Strategy changes stale dependent decisions. The
  next Run exempts only the exact Feedback Event created by its own accepted
  review; unrelated later feedback still blocks the Run.
- `private.validate_repeat_sourcing_run_feedback_review` runs before insert on
  Crust sourcing runs. A first Crust Run needs no review. A repeat Run must
  carry the exact accepted review for the immediately preceding completed
  Crust Run and its approved base/result Strategy. Imports neither consume nor
  satisfy this gate.
- RLS, grants, backup access, immutable-history behavior, comments, schema
  inventory, and protected-function privilege assertions are included.

Important functions to review together are:

```text
private.strategy_feedback_event_is_eligible
private.strategy_feedback_review_output_is_valid
private.strategy_feedback_review_basis_is_current
private.request_strategy_feedback_review
private.claim_strategy_feedback_review
private.settle_strategy_feedback_review
private.dead_letter_strategy_feedback_review
private.accept_strategy_feedback_review
private.reject_strategy_feedback_review
private.load_strategy_feedback_review_workspace
private.invalidate_strategy_feedback_reviews_on_feedback
private.invalidate_strategy_feedback_reviews_on_completion
private.validate_repeat_sourcing_run_feedback_review
private.sourcing_feedback_readiness
private.validate_strategy_v2_version
```

One browser-discovered defect was fixed late in the pass:
`private.load_strategy_feedback_review_workspace` originally omitted
`countsChecksum` from each review JSON object. The TypeScript contract requires
that exact checksum for accept/reject commands, so the web boundary correctly
failed closed for nonempty review history. The migration now returns
`review_row.counts_checksum`, and
`supabase/tests/62_strategy_feedback_review.test.sql` asserts it.

### Domain, contracts, application, and database adapters

The new vertical slice is implemented in:

- `packages/domain/src/strategy-feedback-review.ts`
- `packages/contracts/src/strategy-feedback-review.ts`
- `packages/application/src/strategy-feedback-review.ts`
- `packages/database/src/strategy-feedback-review-repository.ts`

The domain validator normalizes and compares complete Strategy V2 after-state,
requires exact changed-block parity, limits inputs to 50, verifies every source
ID belongs to the frozen corpus, and requires a `firm_constraint_changed`
acknowledgement when hard constraints change.

The contracts define strict Zod/JSON schemas for request/resolve commands,
worker output, protected workspace/history rows, input-source links, diff lines,
failure states, and warnings. Package barrel exports were updated.

The application layer implements protected request/load/accept/reject use cases
and the sensitive worker operation. `generateStrategyFeedbackReview` owns one
claim, one agent invocation, application validation, and one settlement. The
unavailable agent fails closed.

The database repository maps only the documented closed outcome sets and
parses every protected JSON response before exposing it. It is wired through
the web and worker database clients. Schema compatibility constants/tests and
the canonical Prisma projection are updated.

### OpenAI integration and workflow registration

The production adapter and composition are in:

- `packages/integrations/src/strategy/openai-strategy-feedback-review.ts`
- `apps/workflows/src/lib/strategy-feedback-review-ai.ts`
- `apps/workflows/src/inngest/generate-strategy-feedback-review.ts`

The OpenAI adapter follows the existing reviewed Responses API boundary:
strict structured output, `store: false`, no tools, no SDK retry, a 30-second
application deadline, bounded output, and safe mapped failures. Production
composition selects it only when both conditions hold:

```text
A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED=1
OPENAI_API_KEY is present
```

Every other branch injects the same unavailable port. The gate is workflows
only, exact-`1`, default-off, and is included in `.env.example`, config parsing,
provider-free test environments, deployment workflows, and operations docs.

The main function and its failure handler are registered as:

```text
generate-strategy-feedback-review-v1
generate-strategy-feedback-review-v1-failure
```

This raises the exact workflow registry from 32 to 34 functions. Local runtime
verification and staging/production deployment assertions now use a query limit
of 64 and require the exact 34 IDs and trigger pairs. Do not revert these count
changes as incidental churn.

### Web product surface

The protected web feature is under
`apps/web/src/features/roles/strategy-feedback-review/` and is mounted in its
own Suspense/error boundary on the Role Sourcing page.

It includes:

- protected data loading and database bridge;
- server actions for request, retry through another bounded request, accept,
  and reject;
- exact hidden operands for Role, completion revision/checksum, Strategy
  version/root lock, proposal checksum, and idempotency/correlation;
- ready, generating, pending, failed, stale, rejected, and accepted states;
- reviewed input count/cutoff and protected source labels/links;
- explicit no-change rendering or a readable Filters/Criteria line diff;
- Member reason capture and hard-rule acknowledgement;
- clear copy that applying a change does not approve a Strategy or start a Run.

The sourcing-run request contract and test harness now carry
`strategyFeedbackReviewId`; database validation remains authoritative.

### Documentation and operational surfaces

The current behavior and default-off rollout boundary are reflected in:

```text
AGENTS.md
docs/BUILD_PLAN.md
docs/DATABASE_ARCHITECTURE.md
docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md
docs/INNGEST_AND_INTEGRATION_CONTRACTS.md
docs/INTEGRATION_API_READINESS.md
docs/OPERATIONS_RUNBOOKS.md
docs/PRD.md
docs/SUPABASE_IMPLEMENTATION.md
docs/plans/a5-crustdata-sourcing/execution-status.md
```

The execution-status row still says the PR is pending, which is correct at this
handoff. Update it with the final commit/PR/CI evidence only after those exist.

## Test coverage added

The principal new tests are:

- `packages/domain/test/strategy-feedback-review.test.ts`
- `packages/contracts/test/strategy-feedback-review.test.ts`
- `packages/application/test/strategy-feedback-review.test.ts`
- `packages/integrations/test/strategy/openai-strategy-feedback-review.test.ts`
- `apps/workflows/src/lib/strategy-feedback-review-ai.test.ts`
- `apps/workflows/src/inngest/generate-strategy-feedback-review.test.ts`
- `apps/web/src/features/roles/strategy-feedback-review/*.test.tsx`
- `supabase/tests/62_strategy_feedback_review.test.sql`
- `apps/web/e2e/sourcing-run.spec.ts`

The PgTap test covers first/no-feedback no-op, zero AI spend, deterministic
latest-50 cutoff ties, unsupported-category exclusion, claim-time private
reload, grounded changed output, hard-constraint acknowledgement, exact
self-event exemption, accepted-result approval, one-active-Run locking,
completion invalidation, and unrelated same-Member feedback invalidation.

The browser case now exercises a realistic provider-free sequence:

1. Create approved Brain prerequisites.
2. Generate Strategy v1 through the real worker with a fake generator.
3. Repair it to executable Strategy v2 through the browser and approve v2.
4. Request Run 1 through the real application/database request path.
5. Complete Run 1 through `private.reconcile_sourcing_run` with zero results.
6. Preserve the immutable compatibility-review Feedback Event.
7. Request the feedback review through the browser.
8. Settle the dedicated feedback worker through the real worker store with a
   provider-free fake that returns a grounded no-change over that exact event.
9. Render the input and no-change result, then accept it through the browser.
10. Request Run 2 with the exact accepted review and verify it persists and
    reloads as queued.

The local browser helper intentionally activates the seeded A5-13 prompt with
`activated_at=coalesce(activated_at, now())`. Prompt lifecycle timestamps are
one-way, so it does not attempt to deactivate the prompt during cleanup. The
actual production AI port is still disabled by the provider-free environment;
the test explicitly injects its fake worker agent.

## Validation evidence already obtained

The following checks passed before the latest browser-harness refinements:

- `pnpm db:reset`
- `pnpm db:test`: 72 SQL files and 2,890 assertions at that point
- `pnpm db:drift`
- repository-wide `pnpm lint`
- repository-wide `pnpm typecheck`
- package unit suites:
  - domain: 42 files / 908 tests
  - contracts: 15 files / 177 tests
  - application: 54 files / 1,000 tests
  - integrations: 36 files / 783 tests
  - database: 51 files / 1,136 tests
  - config: 14 files / 300 tests
  - observability: 1 file / 5 tests
  - testkit: 17 files / 216 tests
  - workflows: 40 files / 319 tests
- web unit suite alone: 127 files / 1,831 tests
- `pnpm build:test`
- `pnpm test:integration`, including the real local 34-function Inngest
  provider-free smoke test
- staging and production workflow contract tests: 29 tests

Validation after the final harness changes:

- `pnpm --filter @provena/web typecheck` passed.
- Focused production Chromium test passed:

  ```sh
  pnpm --filter @provena/web exec playwright test \
    e2e/sourcing-run.spec.ts --grep "accepts a grounded no-change"
  ```

  Result: 1 passed in 34.4 seconds; the test body itself took 15.5 seconds.

- `git diff --check` passed immediately before this handoff document was
  created.

Important qualification: after adding the late `countsChecksum` SQL assertion,
PgTap has not been rerun. The expected assertion total will increase by one.
The exact full E2E suite has also not yet been run against the final harness.

## Known local-only validation caveat

The top-level `pnpm test`/`pnpm check:foundation` can fail locally in
`scripts/database/auth-config-contract.test.ts` because the user's
`skip-worktree` `supabase/config.toml` contains a local
`[auth.external.google]` section. Do not remove or modify that user setting.
The tracked clean-checkout config does not contain the section, so CI should not
have this failure.

If a final local `pnpm check:foundation` stops only at that exact assertion,
record it as the known local-config exception and rely on the clean GitHub CI
checkout for the authoritative result. Do not weaken the contract test.

The most recent `pnpm format:check` was interrupted after Prettier identified
only `apps/web/e2e/sourcing-run-harness-client.ts`; that file was formatted with
Prettier. Rerun the full check because the confirming pass did not finish.

## Local database state at handoff

- The local database was reset from the corrected A5-13 migration.
- Reset removed the deterministic web/worker login passwords; the repository's
  exact `localRuntimeProvisioningSql` was then applied to restore them.
- The seeded A5-13 prompt is currently active locally because prompt activation
  is intentionally one-way and the passing E2E fixture activated it.
- One orphaned synthetic Crust connection left by an earlier failed cleanup was
  explicitly deleted. The final passing fixture cleaned up normally.
- No real provider was called and no hosted state was changed.

If another reset is needed, remember that `pnpm db:reset` may again require the
local runtime-login provisioning step before Playwright can use
`provena_web_login` and `provena_worker_login`. Prefer the repository setup or
health provisioner when its lifecycle lock is available.

## Exact remaining work

### 1. Re-establish a clean validation baseline

Run these sequentially. Do not run top-level validation commands concurrently;
an earlier concurrent typecheck/test attempt raced Prisma generation and caused
a transient `ENOTEMPTY` error.

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm db:drift
pnpm db:test
pnpm build:test
pnpm test:integration
pnpm test:e2e
```

Also run the final required command without interruption:

```sh
pnpm check:foundation
```

Apply the local-config qualification above only if the sole failure is the
known Google Auth section in the skip-worktree file.

Before committing, run:

```sh
git diff --check
git status --short
git diff --stat
```

Review the diff for secrets, raw feedback/provider payload leakage, missing
grants, and accidental `.codex` or `supabase/config.toml` inclusion.

### 2. Stage and commit A5-13

Stage the feature while explicitly excluding local state:

```sh
git add -- . ':!.codex' ':!supabase/config.toml'
git diff --cached --name-only
```

Verify the staged list contains neither `.codex/**` nor
`supabase/config.toml`. One logical commit is appropriate. Suggested subject:

```text
feat(sourcing): review feedback before repeat searches
```

After committing, capture the exact A5-13 head SHA and update
`docs/plans/a5-crustdata-sourcing/execution-status.md` if the project expects
that evidence in the same PR. If updating after the first commit, make a small
documentation follow-up commit rather than rewriting unrelated history.

### 3. Push and open the stacked PR

Push `codex/a5-13-feedback-review`, then create the PR against the immediate
stack parent, not `main`:

```sh
git push -u origin codex/a5-13-feedback-review
gh pr create \
  --base codex/a5-12-expansion \
  --head codex/a5-13-feedback-review \
  --title "Review recent feedback before another search." \
  --body-file <prepared-pr-body>
```

The PR body should reference A5-13, state the exact base SHA above, summarize
the database/worker/UI/gate behavior, list validation evidence and the local
config caveat, and explicitly state:

- no provider was called;
- the new AI gate and prompt remain default-off;
- no email is sent;
- repeat searches are blocked closed without the accepted review;
- rollback disables new repeat requests but preserves immutable review,
  Strategy, AI, job, outbox, and feedback history.

Watch every required check until green:

```sh
gh pr checks <PR-URL> --watch
```

Fix A5-13 failures on this branch. Per the stack owner instruction, do not spend
time rebasing unrelated PR merges or resolving stack conflicts now; publish the
stack and leave cross-stack conflict cleanup until the end.

### 4. Continue the stack only after A5-13 CI is green

Create the next branch from the final A5-13 head:

```sh
git switch -c codex/a5-14-workflow-acceptance
```

Then follow `docs/plans/a5-crustdata-sourcing/tickets/A5-14.md`. Its PR base must
be `codex/a5-13-feedback-review`. A5-14 is the provider-free whole-workflow
acceptance harness; it should reuse the protected commands and registered
workers implemented here rather than adding alternate fixture-only business
write paths.

## Areas worth one final reviewer pass

These are not known defects, but they deserve focused review because they were
the last-touched or highest-risk surfaces:

1. Confirm the new workspace JSON `countsChecksum` field is present in both the
   migration and the final PgTap result after reset.
2. Confirm the E2E feedback fake always receives at least one frozen input. Its
   strict provider output cites every received event, and the contract requires
   at least one source ID.
3. Confirm prompt activation in the serial browser fixture cannot race another
   test. The suite currently uses one database/browser worker for these cases.
4. Confirm `private.sourcing_feedback_readiness` and the insert trigger agree on
   exact base/result Strategy semantics and the review's own generated-event
   exception.
5. Confirm all deployment registry assertions use 34 functions, a limit of 64,
   and both feedback-review main/failure IDs.
6. Confirm `A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED` stays out of the web/browser
   environment and only appears in workflows/server configuration.
7. Inspect the large Prisma reorder only for actual model/foreign-key changes;
   do not hand-sort it.

## Non-goals that must remain true

- Do not activate the hosted prompt, hosted feature gate, or a provider account.
- Do not run a paid/live OpenAI or Crust canary as part of A5-13 completion.
- Do not put raw feedback, Strategy content, profile data, provider keys, or raw
  provider errors in Inngest events, step results, logs, or browser state.
- Do not approve an AI-proposed Strategy automatically.
- Do not start a sourcing Run from review acceptance.
- Do not weaken or bypass the repeat-Run database gate for availability.
- Do not treat candidate imports as the preceding Crust search.
- Do not delete immutable review/version/feedback history during rollback.
