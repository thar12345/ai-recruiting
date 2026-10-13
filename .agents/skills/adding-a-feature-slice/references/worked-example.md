# Worked example: Candidate Review (approve and reject)

A Member approves or rejects a sourced candidate from the Sourcing tab. The command is a pure database door with no background job and no provider call. It shows the layers in build order.

## Contents

- Shape of the slice
- 1. Domain
- 2. Schema and pgTAP
- 3. Application
- 4. Database repository
- 5. Concurrency verifier
- 6. Web transport
- 7. Web UI and route
- 8. Browser tests
- What to copy and what not to copy

## Shape of the slice

Approve and reject are two commands over one reviewed result. Both take an actor, scope ids, an expected lock version and an idempotency key. Reject also carries a validated reason. Every refusal is a named outcome the UI maps to copy.

Note on history: the slice once had a Skip command. `supabase/migrations/20261010000000_retire_candidate_review_skip.sql` removed it and kept `skipped` as a legal stored disposition. Treat that file as the model for retiring behavior without rewriting stored data.

## 1. Domain

- `packages/domain/src/candidate-review-reason.ts`: the rejection-reason rules. Standard codes, a pinned Brain source, or custom text, trimmed and length-checked, returned as `{ ok: true, value }` or `{ ok: false, code }`.
- `packages/domain/test/candidate-review-reason.test.ts`: every standard code, the Brain source ids, blank and over-long text, and unknown catalog versions.
- `packages/domain/src/index.ts`: re-exports the module. Other packages import it only as `@provena/domain`.

The same validator runs in the web action and in the repository, so the rule lives once.

## 2. Schema and pgTAP

- `supabase/migrations/20260921164625_candidate_profile_review_reads.sql`: the protected read functions the review screen needs.
- `supabase/migrations/20260921200113_approve_reviewed_candidate.sql`: `private.approve_reviewed_candidate`. It is `security definer` with an empty `search_path`. It checks the active member, the role and company, the idempotency record, an approved Role Brain, a completed run, the exact evidence ids, eligibility and suppression. Only then does it write the review action, run the protected pipeline transition, write the audit event and store the receipt for replay. It ends with `revoke all` and `grant execute ... to provena_web`, and inserts an `app.schema_revisions` row.
- `supabase/migrations/20260921221332_reject_reviewed_candidate.sql`: `private.reject_reviewed_candidate`, same shape plus the reason arguments.
- `supabase/migrations/20260923073824_complete_sourcing_profile_scoring.sql`: renames the original to `approve_reviewed_candidate_unchecked` and puts a guard under the old name. It is a new migration, not an edit.
- `supabase/migrations/20260929000000_sourcing_run_lineage.sql`: adds the `run_superseded` refusal to approve and reject.
- `supabase/migrations/20261010000000_retire_candidate_review_skip.sql`: drops the Skip door, checks the surviving doors exist, and moves the runtime floor.
- `supabase/tests/156_candidate_profile_review.test.sql`: asserts only `provena_web` can execute approve, walks an approval through the real doors, and checks that the review facets read fails closed for an inactive actor.
- `supabase/tests/157_candidate_rejection.test.sql`: asserts the reject function exists, `provena_web` can execute it and `authenticated` cannot.
- `supabase/tests/186_retire_candidate_review_skip.test.sql`: asserts the retired functions are gone and the revision pins the floor.

Open `adding-a-migration` for the full DDL checklist. Open `raising-the-schema-floor` when a change like the last one moves the floor.

## 3. Application

- `packages/application/src/candidate-review.ts`: the command types (`ApproveReviewedCandidateCommand`, `RejectReviewedCandidateCommand`), receipt types, outcome unions that name every refusal, and `CandidateReviewPort`. The use cases `approveReviewedCandidate` and `rejectReviewedCandidate` are one-line pass-throughs to the port. The file also holds the pure profile decoder `decodeCandidateReviewProfile`.
- `packages/application/test/candidate-review.test.ts`: tests the decoder, since the use cases hold no logic.
- `packages/application/src/index.ts`: exports the module.

The decision logic is in SQL, so the application layer stays thin. Do not invent logic here to fill the layer.

## 4. Database repository

- `packages/database/src/candidate-review-repository.ts`: `createCandidateReviewRepository(execute, makeError)`. It validates ids, calls `private.approve_reviewed_candidate` and `private.reject_reviewed_candidate`, parses the single returned row, reads the lock version as a decimal string, and maps a bad row to a safe error.
- `packages/database/src/client.ts`: imports the factory, builds it from the member-access query executor, and exposes `approveReviewedCandidate`, `rejectReviewedCandidate` and `loadUnfinishedCandidateReviewRuns` on `Database`. That `Database` is the port the web passes to the use cases.
- `packages/database/src/index.ts`: exports the factory and its executor type.
- `packages/database/test/candidate-review-repository.test.ts`: drives the repository with a mocked executor, including malformed rows and large lock versions.

## 5. Concurrency verifier

- `scripts/local/verify-candidate-review-concurrency.ts`: races decisions against a disposable local database, with a fixture built through the production ingestion functions.
- `package.json`: script `test:candidate-review-concurrency`, also part of `check:database:core` and `check:foundation`.

Run it only against the disposable local stack, as `AGENTS.md` ("Validation contract") says.

## 6. Web transport

- `apps/web/src/features/roles/candidate-decision-action-state.ts`: the client-safe state union and error codes (`forbidden`, `superseded`, `conflict`, `stale_reason`). It is separate so client code never pulls in `server-only` imports.
- `apps/web/src/features/roles/candidate-decision-actions.ts`: `"use server"` actions. They accept an exact set of form keys, parse with a strict zod schema, call `requireActiveMember`, create a `web` runtime database, call the use case, map each outcome to a state, revalidate the role layout, and close the database.
- `apps/web/src/features/roles/candidate-decision-actions.test.ts`: mocks the boundaries and covers invalid input, forbidden, superseded, conflict, replay and thrown errors.

## 7. Web UI and route

- `apps/web/src/features/roles/sourcing-results-data.ts`: loads the results page and review facets for the active member.
- `apps/web/src/features/roles/candidate-review-runs-data.ts`: loads unfinished review runs through `loadUnfinishedCandidateReviewRuns`.
- `apps/web/src/features/roles/sourcing-results-view-model.ts`, `candidate-card-view-model.ts`, `candidate-profile-view-model.ts`: turn stored rows into display shapes.
- `apps/web/src/features/roles/components/sourcing/candidate-decision-controls.tsx`: the Approve and Reject triggers and the decision badge. Its test is `candidate-decision-controls.test.tsx` in the same folder.
- `apps/web/src/features/roles/components/candidate-decision-dialog.tsx`: the reason dialog that calls the approve and reject actions, driven by `useActionState`, with its error alert inside it.
- `apps/web/messages/en.json`: all visible and accessibility copy, under `Product.Role.sourcing.results.decision` and `Product.rejection`.
- `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx`: a thin page. It requires a member, parses the query, and wraps the workspace section, which also reads unfinished review runs for the step default and run picker, and the Review step's results in their own Suspense boundaries.

Open `adding-a-web-action-or-page` and `writing-ui-copy-and-tokens` for these files.

## 8. Browser tests

- `apps/web/e2e/sourcing-candidate-cards.spec.ts`: the test "approves and rejects from a card with the row's footprints and keeps focus in the card" checks stored rows and focus.
- `apps/web/e2e/sourcing-unfinished-reviews.spec.ts`: the run picker and the old-bookmark redirect.
- `apps/web/e2e/sourcing-fixture.ts` and `apps/web/e2e/sourcing-review-locators.ts`: shared fixture and locators.
- `scripts/ci-browser-smoke.sh`: the blocking `production` case runs only "picks an unfinished run from the run picker and opens it on Review" under the label "Candidate review". The approve and reject test runs in the full matrix.

Open `writing-browser-tests` before adding or choosing a smoke title.

## What to copy and what not to copy

Copy:

- One validator in the domain, reused at both edges.
- A protected SQL door with a named outcome per refusal, plus a pgTAP test for privileges and the inactive-actor case.
- A client-safe state file beside the `"use server"` file.
- A thin page and a feature folder.

Do not copy:

- The pass-through application layer when the use case holds real logic. Put that logic in the application layer or domain, not in the repository.
- Per-slice smoke titles. Add one to `scripts/ci-browser-smoke.sh` only for a blocking path.
