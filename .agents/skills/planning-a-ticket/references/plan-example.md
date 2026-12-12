<!--
Worked example, trimmed. Source: git show
dd58b15^:docs/plans/candidate-review-revamp/pro-333-retire-review-skip.md
(the original ran 1,117 lines). Personal names, local paths and tool names were
removed. Lines starting with "Elided:" mark whole sections cut for length.
The migration, test and script paths named below are historical evidence from
that commit and may not exist at the head you plan against.

Contents: Header and Outcome, Current evidence, Scope, Decisions, Architecture
and contract impact, Delivery graph, Ordered steps, Validation lanes, Open
decisions, Progress log.
-->

# PRO-333: Retire Skip and the review queue and detail reads at the database

| Field                    | Value                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------- |
| Status                   | `Done`                                                                                |
| Owner                    | Product owner; one implementer                                                        |
| Tracking                 | PRO-333 in the "UI Revamp 1.0" project; parent plan P4; predecessor PRO-332 (P3)      |
| Target                   | Database and packages only; no hosted activation                                      |
| Target branch            | `feat/pro-332-remove-review-screen` (the PRO-332 PR), then `main` once PRO-332 merges |
| Verified repository base | `76bf2129b27d46760bc5c122d2d030131385a6be` (head of PR #705)                          |
| Last verified            | `2026-10-08`                                                                          |
| Review cadence           | After each commit's gate                                                              |

Every path and line reference below describes the tree after PRO-329 and
PRO-332. Where the plan quotes SQL or TypeScript, write it as quoted; where it
says "delete lines a to b", verify the lines first.

## Outcome

The database offers no Skip command and no per-candidate review queue or detail
read. The application and database packages carry no port, type or adapter for
them. Stored `skipped` rows stay exactly as they are and are approved or
rejected like pending ones. The schema head and every runtime floor move to
`20261010000000`.

### Success measures

- `pnpm db:test` is green with `158_*` deleted, `156/157/159/184/185` rewritten
  and a new `186_retire_candidate_review_skip.test.sql` proving the six
  signatures are gone and a `skipped` row can still be approved and rejected.
- The retired names match only the absence proofs in `186_*`; historical
  migration text is untouched.
- `pnpm check`, `pnpm check:database:core` and `pnpm check:foundation` are green
  on the final head.

## Current evidence

Verified at `76bf2129b2` on `2026-10-08`, before PRO-332 landed:

| Claim                                                                                          | Evidence                               | Source/path                                                                 |
| ---------------------------------------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------- |
| Six functions are to be dropped, each with a known last definition                             | Read of the migrations                 | `20260922004517`, `20260923073824`, `20260929000000` under `supabase/`      |
| Nothing else in SQL calls them                                                                 | Grep over `supabase/migrations`        | `load_unfinished_candidate_review_runs` and the approve/reject doors        |
| The Linear ticket's list of pgTAP files to rewrite is wrong for three of them                  | Grep over `supabase/tests`             | `178_*`, `183_*` contain none of the names; `156`, `157`, `159` do          |
| `skipped` is a legal stored value and a historical `skip` action never blocks a later decision | Read of the check constraint and index | `sourcing_run_results_disposition_check`, `review_actions_one_terminal_idx` |
| Two readiness-route tests stub the whole `Database` type and must shrink with the port         | Grep over `apps`                       | `apps/web/src/app/api/ready/route.test.ts`, the workflows twin              |

### Assumptions about PRO-332 (verify first, step 0)

PRO-332 is assumed to have deleted the review screen, its data and action
modules and their tests, and to have moved `existingDecision()` onto the facets
read. After the branch reset, step 0 proves each assumption with a grep before
anything is changed. The handoff grep must print exactly six lines, three in
each readiness test. Any other hit means PRO-332 left a caller: stop and report.

## Scope

### In scope

- The migration that drops the six functions, the pgTAP rewrites, the package
  and adapter removals, the concurrency script, and the docs and floor lines.
- Removing three stub members from two readiness-route tests. This is the one
  allowed exception to "do not touch `apps/*`", because those objects
  `satisfies Database`.

### Non-goals

- Any UI, message, route or card that PRO-331 or PRO-332 owns.
- Undo, rewriting `skipped` rows, removing `skipped` from the check constraint
  or `skip` from the enum, and any hosted deployment or migration.

### Constraints

- Approve and Reject keep their exact SQL contracts and keep accepting
  `p_expected_review_disposition in ('pending','skipped')`.
- One migration; its timestamp is later than the foundation's.
- The head and all four floors move, so hosted application needs the documented
  maintenance cutover.

## Decisions

| ID    | Decision                                                                                                                      |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- |
| P4-1  | Plain `drop function` without `if exists`, dependents first, no `cascade`. A drifted history should abort loudly.             |
| P4-2  | The migration ends with a `do` block asserting the kept contracts still exist, so the decision to keep `skipped` is enforced. |
| P4-8  | The concurrency script drops the Skip races and gains one race over a row stored `skipped`: Approve versus Reject.            |
| P4-12 | Four commits, each green at its own gate: database, packages plus the two stubs, the script, docs.                            |

Elided: P4-3 to P4-7 and P4-9 to P4-11.

## Architecture and contract impact

| Surface                  | Current behavior                              | Intended change                         | Compatibility or failure concern                     |
| ------------------------ | --------------------------------------------- | --------------------------------------- | ---------------------------------------------------- |
| Product/domain           | Skip is callable but nothing calls it         | Skip gone; `skipped` stays legal        | None to the domain                                   |
| Data/migrations          | Six web-granted or internal functions         | One migration drops them; floors move   | Maintenance cutover; rollback is a forward migration |
| API/events/serialization | `CandidateReviewPort` has six methods         | Three remain                            | `Database` type shrinks; mocks must drop the keys    |
| UI/copy/accessibility    | None (PRO-332 owns it)                        | None                                    | N/A                                                  |
| Providers/workflows      | None                                          | None                                    | N/A                                                  |
| Config/security/privacy  | Profile content reached the screen via a read | Only the facets read remains            | Fewer `security definer` entry points                |
| Operations/observability | Runbook describes the previous cutover        | Runbook gains the new note and rollback | None                                                 |

### Invariants

- A `skipped` row is never rewritten by anything in this ticket.
- No web or worker role can call a dropped signature; no new grant is added.

### Failure and degraded behavior

- A build from before this head fails readiness against the migrated database
  instead of failing at a Member's click.

## Delivery graph

```text
PRO-329 (P1) ──► PRO-331 (P2)
      └────────► PRO-332 (P3) ──► PRO-333 (P4)
```

| ID  | Outcome                               | Branch                              | Base branch/PR                                | Depends on |
| --- | ------------------------------------- | ----------------------------------- | --------------------------------------------- | ---------- |
| P3  | Remove the review screen from the web | `feat/pro-332-remove-review-screen` | `feat/pro-329-candidate-review-foundation`    | P1         |
| P4  | Retire Skip and the reads in the DB   | `feat/pro-333-retire-review-skip`   | `feat/pro-332-remove-review-screen` (PR #709) | P1, P3     |

Elided: the concurrency map. In the source, the file that two parallel slices
touch (`apps/web/messages/en.json`) has a disjoint-hunks rule, and the local
Supabase stack is one per worktree.

## Ordered steps and commits

Each commit message follows `.github/COMMIT_MESSAGE_TEMPLATE.md` and ends with
`Refs: PRO-333`.

0. **Verify the base.** Status is clean on the right branch. The handoff grep
   prints exactly the six stub lines. The facets call is present in
   `candidate-decision-submission.ts`. No later migration or `186_*` exists yet.
1. **Commit 1: database.** Migration, pgTAP rewrites, floor copies. Gate:
   `pnpm db:test` and the schema-compatibility tests, inside the stack lock.
2. **Commit 2: packages and the two readiness stubs.** Gate: package tests,
   `pnpm typecheck`, `pnpm lint`.
3. **Commit 3: concurrency script.** Gate: `pnpm local:setup` then
   `pnpm test:candidate-review-concurrency --confirm-disposable-local`.
4. **Commit 4: docs.** Gate: Prettier check on touched Markdown and
   `git diff --check`.
5. **Final gates.** `pnpm check`, `pnpm check:database:core`, the browser lane,
   then `pnpm check:foundation` once on the final head. Record results below.
   Do not push; report.

Never weaken an assertion, add a grant, disable a trigger or loosen a timeout
to make a gate pass; report the failure instead.

## Rollback

A forward migration with a later timestamp recreates the six functions with
their grants and a revision row. The drop wrote no data, so the rollback is
data-safe. It matters only if PRO-332's web code is also reverted.

## Open decisions

| Check                                               | If it fails                                                |
| --------------------------------------------------- | ---------------------------------------------------------- |
| The handoff grep prints exactly the six stub lines  | Stop and report the extra line; do not write the migration |
| A direct insert into the review actions table works | Drop that insert and assert a `skip` count of `0` instead  |

## Progress log

| Date         | SHA          | Change or evidence                                                         | Next step          |
| ------------ | ------------ | -------------------------------------------------------------------------- | ------------------ |
| `2026-10-08` | `76bf2129b2` | Plan written against the foundation head; evidence verified; no code       | Reset onto PRO-332 |
| `2026-10-09` | `4580afb29`  | Implemented in four commits; step 0 matched; deviations and gates recorded | Open the PR        |
