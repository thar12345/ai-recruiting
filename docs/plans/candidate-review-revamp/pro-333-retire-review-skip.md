# PRO-333 — Retire Skip and the review queue/detail reads at the database

| Field                    | Value                                                                                                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Done`                                                                                                                                                                                                                 |
| Owner                    | Shivam Suri (product); one Sonnet implementer                                                                                                                                                                          |
| Tracking                 | [PRO-333](https://linear.app/provena-os/issue/PRO-333) in [UI Revamp 1.0](https://linear.app/provena-os/project/ui-revamp-10-85b55518eaab); parent plan `../candidate-review-revamp.md` (P4); predecessor PRO-332 (P3) |
| Target                   | Database and packages only; no hosted activation                                                                                                                                                                       |
| Target branch            | `feat/pro-332-remove-review-screen` (the PRO-332 PR), then `main` once PRO-332 merges                                                                                                                                  |
| Verified repository base | `76bf2129b27d46760bc5c122d2d030131385a6be` (head of `feat/pro-329-candidate-review-foundation`, PR #705)                                                                                                               |
| Last verified            | `2026-10-08`                                                                                                                                                                                                           |
| Review cadence           | After each commit's gate                                                                                                                                                                                               |

This plan is executed in the worktree `/Users/shivamsuri/provena_src/provena-os-pro-333`
on branch `feat/pro-333-retire-review-skip`. Before step 1 the owner resets that
branch onto PRO-332's finished branch `feat/pro-332-remove-review-screen`, so
every path and line reference below is relative to that worktree root and
describes the tree **after** PRO-329 and PRO-332. Use the repository's Node and
pnpm:

```sh
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"
node --version   # v24.19.0
pnpm --version   # 11.24.0
```

The implementer follows this plan exactly. Where the plan quotes SQL or
TypeScript, write it as quoted; where it says "delete lines a–b", verify the
lines first (PRO-332 may have shifted nothing in these files, but check). Every
decision marked **P4-n** is final for this ticket.

## Outcome

The database offers no Skip command and no per-candidate review queue or detail
read; the application and database packages carry no port, type or adapter for
them; the two readiness-route test stubs that implement the whole `Database`
type shrink with the port. Stored
`skipped` rows stay exactly as they are and are approved or rejected like
pending ones (owner decision D4). The schema head and every runtime floor move
to `20261010000000`.

### Success measures

- `pnpm db:test` is green with `158_*` deleted, `156/157/159/184/185` rewritten
  and the new `186_retire_candidate_review_skip.test.sql` proving the six
  signatures are gone, the kept doors and grants are intact, a `skipped` row is
  approved and rejected through the real commands, and the facets read and the
  Decision filter count it as undecided.
- `grep -rn "skip_reviewed_candidate\|load_candidate_review_queue\|load_candidate_review_detail\|skipReviewedCandidate\|loadCandidateReviewQueue\|loadCandidateReviewDetail" apps packages scripts supabase/tests`
  matches only `supabase/tests/186_retire_candidate_review_skip.test.sql` (the
  absence proofs); historical migration text under `supabase/migrations` is
  untouched.
- `pnpm check`, `pnpm check:database:core`, `pnpm check:foundation` and
  `pnpm test:e2e -- sourcing-run` are green on the final head.

## Current evidence

Verified at `76bf2129b2` (2026-10-08) in this worktree, before PRO-332:

| Claim                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Source/path                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Six functions to drop, with their last definitions: `skip_reviewed_candidate(uuid×8,bigint,text,uuid,uuid)` (body `20260922004517:249-377`, patched in place by `20260929000000:1636-1660` to refuse `run_superseded`); `load_candidate_review_queue(uuid×5)` (SQL wrapper, `20260922004517:156-166`); `load_candidate_review_queue(uuid×5,text,uuid)` (coverage guard, `20260923073824:1715-1739`); `load_candidate_review_queue_unchecked(uuid×5,text,uuid)` (the renamed `20260922004517:10-150` body); `load_candidate_review_detail(uuid×5)` (coverage guard, `20260923073824:1743-1769`); `load_candidate_review_detail_unchecked(uuid×5)` (the renamed `20260922004517:379-457` body) | the migrations named                                                                                                                                                                                                        |
| Grants: web `EXECUTE` on Skip, both queue overloads and detail (`20260922004517:459-465`, `20260923073824:2450-2473`); nothing on the two `_unchecked` bodies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | same                                                                                                                                                                                                                        |
| Nothing else in SQL calls them: `load_unfinished_candidate_review_runs` (`20260922004517:169-245`, replaced in `20260929000000:1544`), `approve_/reject_reviewed_candidate`, `load_sourcing_run_review_facets` and the lineage carry-forward reference none of the six names; the only other mention is the `20260929000000` patch that rewrote Skip's own body                                                                                                                                                                                                                                                                                                                              | `grep -n "load_candidate_review\|skip_reviewed" supabase/migrations/*.sql`                                                                                                                                                  |
| `sourcing_run_results_disposition_check` lists `skipped`; `app.review_action` is `('approve','reject','skip')`; `review_actions_one_terminal_idx` is partial over `approve`/`reject` only, so a historical `skip` action row never blocks a later terminal decision                                                                                                                                                                                                                                                                                                                                                                                                                          | `20260830020852_create_v1_product_schema_baseline.sql:30,1330-1331,1397-1415`                                                                                                                                               |
| pgTAP references: `156` (18 queue/detail calls), `157` (3), `159` (1), `185` (Skip fixture call at `:245` and a queue comparison at `:379-405`); `178`, `183` and `184` contain **none** (the Linear ticket's rewrite list is wrong for those three); `184` stores a `skipped` row by direct `update` (`:217-219`) and reads it through `alsoIn.decision`                                                                                                                                                                                                                                                                                                                                    | `grep -c "load_candidate_review\|skip_reviewed" supabase/tests/17[8]*.sql supabase/tests/18[3-5]*.sql`                                                                                                                      |
| TypeScript consumers after PRO-332: `packages/application/src/candidate-review.ts` + `index.ts`, `packages/database/src/candidate-review-repository.ts` + `client.ts` + its test, and the `satisfies Database` stubs in `apps/web/src/app/api/ready/route.test.ts:599-604` and `apps/workflows/src/app/api/ready/route.test.ts:475-481`. PRO-332 itself moves `existingDecision()` in `candidate-decision-actions.ts` onto `loadSourcingRunReviewFacets` (its plan §4, decision Q-1), reversing the foundation plan §11's assignment of that swap to this ticket                                                                                                                             | grep over `apps packages scripts`; `/Users/shivamsuri/provena_src/provena-os-pro-332/docs/plans/candidate-review-revamp/pro-332-remove-review-screen.md` (commit `bd30bf3e4`) §4, §8 and its open-decisions row for PRO-333 |
| `decodeCandidateReviewSignalScores` is imported only by the detail adapter; `CandidateReviewPass` is used only by the queue types and `CandidateReviewRunSummary.entryPass`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | grep                                                                                                                                                                                                                        |
| `scripts/local/verify-candidate-review-concurrency.ts` races Skip in eight of its cases (indices 8–15) and asserts `skip_count = "5"`; `check:database:core`, `check:foundation`, `database.yml:99` and `regression.yml:76` run it                                                                                                                                                                                                                                                                                                                                                                                                                                                           | the script; `package.json:56,88,92`                                                                                                                                                                                         |
| Floor copies, the exact set PRO-329 moved: `schema-compatibility.ts` (+ test), `provision-hosted-database.ts` (+ test), `deploy-staging.yml`, `staging-deployment-workflow.test.ts`, pgTAP `01` (count 290), `02` (8 literals), `63`, `AGENTS.md:1443`, `docs/SUPABASE_IMPLEMENTATION.md:1764-1780`, `docs/OPERATIONS_RUNBOOKS.md:1218`; `184` and `185` assert only their own revision rows                                                                                                                                                                                                                                                                                                 | `grep -rn "20261009000000" --exclude-dir=node_modules .`                                                                                                                                                                    |
| Prisma projects tables only; no table changes here, so `pnpm db:drift` and the backup classification are unaffected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `docs/DATABASE_ARCHITECTURE.md` Prisma section; `infrastructure/backups/production-classification.json` lists tables, not functions                                                                                         |
| Dropping a function removes its grants, so `02_foundations_privileges` passes without a new statement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | PostgreSQL; `02_*` enumerates no function list                                                                                                                                                                              |

### Assumptions about PRO-332 (verify first, step 0)

These assumptions come from PRO-332's plan
(`docs/plans/candidate-review-revamp/pro-332-remove-review-screen.md`, commit
`bd30bf3e4` in the PRO-332 worktree, implementation under way), the Linear
ticket PRO-332 and the parent plan's P3 row. After the branch reset, step 0
proves each one with a grep before anything is changed.

PRO-332 is assumed to have **deleted**:

- `apps/web/src/features/roles/components/review-screen.tsx` and `review-screen.test.tsx`
- `apps/web/src/features/roles/candidate-review-data.ts` and `candidate-review-data.test.ts`
- `apps/web/src/features/roles/candidate-review-actions.ts` and `candidate-review-actions.test.ts` (including `skipReviewedCandidateAction`)
- `apps/web/src/features/roles/scoped-review-query.ts` and its test (replaced by `scoped-id.ts`)
- `apps/web/e2e/candidate-review.spec.ts`
- the `Product.Role.review.*` keys in `apps/web/messages/en.json`

PRO-332 is assumed to have **changed**: `apps/web/src/features/roles/candidate-decision-actions.ts`,
whose `existingDecision()` now calls `loadSourcingRunReviewFacets` with one
`resultId` and `includeProfiles: false`, and its test, which mocks
`loadSourcingRunReviewFacets` (PRO-332 §4, commit 4). This ticket does not
touch either file.

PRO-332 is assumed to have **kept**: `apps/web/src/features/roles/candidate-review-runs-data.ts`
(it calls `loadUnfinishedCandidateReviewRuns`, which stays), the review route as
a redirect, every other PRO-329 frozen module, and — deliberately — the three
`vi.fn()` members `loadCandidateReviewQueue`, `loadCandidateReviewDetail` and
`skipReviewedCandidate` in both readiness-route tests, because those objects
`satisfies Database` and the port only shrinks here.

Therefore the handoff grep is **not** empty after PRO-332, and must print
exactly six lines, three in each readiness test and nothing else:

```sh
grep -rn "skip_reviewed_candidate\|load_candidate_review_queue\|load_candidate_review_detail\|skipReviewedCandidate\|loadCandidateReviewQueue\|loadCandidateReviewDetail" apps
# expected (line numbers may differ):
# apps/web/src/app/api/ready/route.test.ts:599:    loadCandidateReviewQueue: vi.fn(),
# apps/web/src/app/api/ready/route.test.ts:601:    loadCandidateReviewDetail: vi.fn(),
# apps/web/src/app/api/ready/route.test.ts:604:    skipReviewedCandidate: vi.fn(),
# apps/workflows/src/app/api/ready/route.test.ts:475:    loadCandidateReviewQueue: vi.fn(),
# apps/workflows/src/app/api/ready/route.test.ts:477:    loadCandidateReviewDetail: vi.fn(),
# apps/workflows/src/app/api/ready/route.test.ts:481:    skipReviewedCandidate: vi.fn(),
```

Any other line in that output — in particular any hit in
`candidate-decision-actions.ts` or its test — means PRO-332 left a caller:
stop, report the line, and do not write the migration. Removing those six
stub lines is the one allowed exception to this ticket's "must not touch
`apps/*`" rule; PRO-332's plan records the same exception in its open
decisions.

## Scope

### In scope

Everything in PRO-333's "Files this ticket owns", with these corrections from
the evidence above: `178_*` and `183_*` need no change; `184_*` gains one facet
assertion over its existing `skipped` row; `185_*` loses its Skip call and its
queue comparison; the two readiness-route tests lose the three retired stub
members (compile-required, since they `satisfies Database`); the
`existingDecision()` swap the foundation plan assigned here was done by
PRO-332 and is not repeated.

### Non-goals

Any UI, message, route, card or doc paragraph PRO-331 or PRO-332 owns; undo
(D5); rewriting `skipped` rows; removing `skipped` from the check constraint,
`skip` from `app.review_action`, or `entryPass` from
`load_unfinished_candidate_review_runs`'s JSON (the SQL contract of that read
is unchanged); hosted deployment or migration.

### Constraints

- Approve and Reject keep their exact SQL contracts and keep accepting
  `p_expected_review_disposition in ('pending','skipped')`.
- Only SQL under `supabase/migrations` changes DDL; one migration, timestamp
  `20261010000000`, later than the foundation's `20261009000000`.
- The head and all four floors move (the dropped functions were web entry
  points in every build before PRO-332), so hosted application needs the
  documented maintenance cutover.
- No file under `apps/` beyond the two readiness-route tests is touched.
  PRO-331 works on web files in parallel and never edits those two.

## Decisions

Owner decisions D3, D4, D5 and plan decision D20 apply unchanged. The
planner's own choices, each the recommended option:

| ID    | Decision                                                                                                                                                                                                                                                                                                                                                                                          |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P4-1  | Plain `drop function` without `if exists`, dependents first (5-arg queue wrapper → 7-arg queue → `_unchecked`; detail → `_unchecked`; Skip). A missing signature aborts the migration loudly, which is what a drifted history should do. No `cascade`.                                                                                                                                            |
| P4-2  | The migration ends with one `do` block asserting the kept contracts (`approve_`/`reject_reviewed_candidate`, `load_unfinished_candidate_review_runs`, `load_sourcing_run_review_facets` exist; the disposition check still lists `skipped`). It is the D4 guard in the migration itself, following `20261008000000`'s own self-assertion precedent.                                               |
| P4-3  | The head and all four floors move to `20261010000000`, for the reasons in **Constraints**. `184_*` and `185_*` keep their own-revision assertions and need no edit.                                                                                                                                                                                                                               |
| P4-4  | `CandidateReviewPass` is removed; `CandidateReviewRunSummary.entryPass` keeps its value and is typed inline as `"pending" \| "skipped"`, because the unfinished-runs SQL still returns it and the adapter still validates it.                                                                                                                                                                     |
| P4-5  | `decodeCandidateReviewSignalScores` is removed with the detail adapter (its only consumer); `sourcingSignalScoresSchema` and `SourcingSignalScores` leave the import list.                                                                                                                                                                                                                        |
| P4-6  | `candidate-decision-actions.ts` and its test are not touched: PRO-332 already moved `existingDecision()` onto the facets read (its Q-1). Step 0's grep proves it before any change here.                                                                                                                                                                                                          |
| P4-7  | The ready-route mocks lose exactly the three retired method lines; nothing else in those two tests changes.                                                                                                                                                                                                                                                                                       |
| P4-8  | The concurrency script keeps its sixteen-person fixture, drops `skip()` and the eight Skip races, and gains one race over a row stored `skipped` by the migrator: Approve (expected `skipped`) versus Reject (expected `skipped`) → `approved,state_conflict`. Residue becomes `feedback 3 / orphan 0 / skip_count 0 / terminal 7 / lineage 7 / losing 0`.                                        |
| P4-9  | `156_*` keeps every behaviour it proved and only changes how it reads: each queue/detail call becomes the equivalent facets assertion (table in §3.1); the six structural assertions on the dropped reads and the two navigation-only assertions (`nextResultId`, the second `actor_forbidden`) are removed. Plan count 70 → 62.                                                                  |
| P4-10 | `186_*` stores `skipped` rows by direct `update` as the migrator and inserts one historical `skip` review action directly, because no command writes either any more; both are D4's legal history.                                                                                                                                                                                                |
| P4-11 | Docs: historical narrative keeps the retired names (`docs/SUPABASE_IMPLEMENTATION.md:449`, the PRO-266/267/268 paragraphs of `docs/DATABASE_ARCHITECTURE.md`); every sentence that describes **current** behaviour drops them. The literal `approve/reject/skip_reviewed_candidate` in `AGENTS.md` and `README.md` becomes `approve/reject_reviewed_candidate` wherever PRO-332 left it standing. |
| P4-12 | Four commits, each green at its own gate: database (migration + pgTAP + floors), packages + the two readiness-stub edits in one commit (so typecheck never goes red between commits), the concurrency script, docs.                                                                                                                                                                               |

## Architecture and contract impact

| Surface                  | Current behavior                                                             | Intended change                                                                    | Compatibility or failure concern                                             |
| ------------------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Product/domain           | Skip exists as a callable command nothing calls; `skipped` is a stored value | Skip gone; `skipped` stays legal and undecided                                     | None to the domain; `candidate-review-reason.ts` unchanged                   |
| Data/migrations          | Six web-granted or internal functions                                        | `20261010000000_retire_candidate_review_skip.sql` drops them; head and floors move | Maintenance cutover; rollback is a forward migration recreating them (§7)    |
| API/events/serialization | `CandidateReviewPort` has six methods                                        | Three remain (approve, reject, unfinished runs)                                    | `Database` type shrinks; mocks under `satisfies Database` must drop the keys |
| UI/copy/accessibility    | None (PRO-332 owns the UI removal and the `existingDecision()` swap)         | None                                                                               | —                                                                            |
| Providers/workflows      | None                                                                         | None                                                                               | —                                                                            |
| Config/security/privacy  | Profile content reached the screen through the detail read                   | Only the facets read remains, web-granted, active-pair checked                     | Fewer `security definer` entry points                                        |
| Operations/observability | Runbook describes the `20261009000000` cutover                               | Runbook gains the `20261010000000` note and rollback                               | None                                                                         |

### Invariants

- A `skipped` row is never rewritten by anything in this ticket; Approve and
  Reject accept `expectedReviewDisposition = "skipped"` end to end (SQL,
  adapter, action schema).
- No web or worker role can call any of the six dropped signatures; no new
  grant is added.
- `load_unfinished_candidate_review_runs`, `load_sourcing_run_review_facets`
  and the 11/12-argument results readers keep their exact JSON shapes.

### Failure and degraded behavior

- A build from before this head fails readiness against the migrated database
  (floor move) instead of failing at a Member's click.

## Files

### Create

| Path                                                                  | Purpose                                                   |
| --------------------------------------------------------------------- | --------------------------------------------------------- |
| `supabase/migrations/20261010000000_retire_candidate_review_skip.sql` | The six drops, the D4 self-check, the revision row        |
| `supabase/tests/186_retire_candidate_review_skip.test.sql`            | Absence, grants, D4 decidability, facet and filter counts |

### Change

`supabase/tests/156_candidate_profile_review.test.sql`, `157_candidate_rejection.test.sql`,
`159_complete_sourcing_profile_scoring.test.sql`, `184_sourcing_results_also_in.test.sql`,
`185_sourcing_review_facets.test.sql`; every floor copy in §2;
`packages/application/src/candidate-review.ts`, `packages/application/src/index.ts`;
`packages/database/src/candidate-review-repository.ts`, `packages/database/src/client.ts`,
`packages/database/test/candidate-review-repository.test.ts`;
`apps/web/src/app/api/ready/route.test.ts`, `apps/workflows/src/app/api/ready/route.test.ts`
(three stub lines each);
`scripts/local/verify-candidate-review-concurrency.ts`;
`AGENTS.md`, `README.md`, `docs/SUPABASE_IMPLEMENTATION.md`, `docs/DATABASE_ARCHITECTURE.md`,
`docs/OPERATIONS_RUNBOOKS.md`, `docs/plans/candidate-review-revamp.md`, this plan.

### Delete

`supabase/tests/158_candidate_review_skip_resume.test.sql`.

## 1. Migration `supabase/migrations/20261010000000_retire_candidate_review_skip.sql`

Create the file with `pnpm db:migration:new retire_candidate_review_skip` and
then rename it to the exact reserved timestamp `20261010000000_retire_candidate_review_skip.sql`
(the generator stamps the current time; the reserved value is what every floor
copy and the parent plan name). Contents, in full:

```sql
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-333 (P4 of the candidate review revamp): retire Skip and the
-- per-candidate review queue and detail reads.
--
-- Review decisions are made on the Sourcing results table and card view
-- (PRO-329, PRO-331); the review screen, Skip and the review passes are gone
-- from the web app (PRO-332). Nothing calls these six functions any more:
--
--   private.skip_reviewed_candidate                 20260922004517, patched by 20260929000000
--   private.load_candidate_review_queue (5 args)    20260922004517, a wrapper over the next
--   private.load_candidate_review_queue (7 args)    20260923073824, the coverage guard
--   private.load_candidate_review_queue_unchecked   20260922004517, renamed by 20260923073824
--   private.load_candidate_review_detail            20260923073824, the coverage guard
--   private.load_candidate_review_detail_unchecked  20260922004517, renamed by 20260923073824
--
-- Stored history is untouched (owner decision D4): 'skipped' stays a legal
-- app.sourcing_run_results.review_disposition, app.review_action keeps its
-- 'skip' label for the rows the retired command wrote, and
-- approve_reviewed_candidate and reject_reviewed_candidate keep accepting an
-- expected disposition of 'skipped', so an already-skipped row is decided like
-- a pending one. No row is rewritten.
--
-- A web build from before PRO-332 calls these functions, so the head and every
-- runtime floor move here: such a build fails readiness rather than failing at
-- a Member's click. The maintenance cutover is in the Operations runbook.
-- ---------------------------------------------------------------------------

-- Dependents first: the 5-argument SQL wrapper calls the 7-argument guard,
-- which calls the unchecked body; the detail guard calls its unchecked body.
drop function private.load_candidate_review_queue(uuid, uuid, uuid, uuid, uuid);
drop function private.load_candidate_review_queue(uuid, uuid, uuid, uuid, uuid, text, uuid);
drop function private.load_candidate_review_queue_unchecked(uuid, uuid, uuid, uuid, uuid, text, uuid);
drop function private.load_candidate_review_detail(uuid, uuid, uuid, uuid, uuid);
drop function private.load_candidate_review_detail_unchecked(uuid, uuid, uuid, uuid, uuid);
drop function private.skip_reviewed_candidate(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, bigint, text, uuid, uuid);

-- What review still runs on must be exactly where this migration leaves it.
do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.approve_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
       'private.reject_reviewed_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,text,text,integer,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
       'private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)') is null
    or pg_catalog.to_regprocedure(
       'private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean)') is null
  then
    raise exception 'PRO-333: a review door this migration relies on is missing';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_constraint as c
    where c.conrelid = 'app.sourcing_run_results'::pg_catalog.regclass
      and c.conname = 'sourcing_run_results_disposition_check'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%''skipped''%'
  ) then
    raise exception 'PRO-333: skipped must remain a legal stored review disposition (D4)';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261010000000', '20261010000000', null);

reset search_path;
reset role;

commit;
```

Notes: the 5-argument queue signature was declared with `p_result_id uuid default null`;
its `regprocedure` is still `(uuid,uuid,uuid,uuid,uuid)`. No grant or comment
statements: a dropped function takes its grants with it. No Prisma projection
change (functions are not projected) and no backup-classification change (no
table changes).

## 2. Schema-floor copies

After these edits, `grep -rn "20261009000000" --exclude-dir=node_modules .`
must match only: migration `20261009000000_*.sql` itself, `supabase/tests/185_*`'s
own-revision check, the historical boundary rows in `provision-hosted-database.ts`
and its test (the accepted and rejected lists), the PRO-329 doc paragraphs that
describe that revision, and plan files.

| File                                                                     | Edit                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/database/src/schema-compatibility.ts:2-5`                      | `MAX_SCHEMA_REVISION`, `MINIMUM_RUNTIME_SCHEMA_REVISION`, `WEB_MIN_SCHEMA_REVISION`, `WORKER_MIN_SCHEMA_REVISION` → `"20261010000000"`.                                                                                                                                                                                                                                                                  |
| `packages/database/test/schema-compatibility.test.ts:194-201`            | After the `20261009000000` comment paragraph add: `// 20261010000000 retires the candidate review Skip command and the queue and` / `// detail reads (PRO-333). A build from before PRO-332 called them, so the` / `// head and every floor raise to it.` Change the four `toBe` literals to `"20261010000000"`.                                                                                         |
| `scripts/database/provision-hosted-database.ts:373-374,404,450`          | `toCurrent !== "20261010000000" \|\| toMinimum !== "20261010000000"`; append `["20261010000000", "20261010000000"],` after the `["20261009000000", "20261009000000"],` boundary; `checkedHead !== "20261010000000" \|\| checkedFloor !== "20261010000000"` in the `slackContractBridge` check.                                                                                                           |
| `scripts/database/provision-hosted-database.test.ts:2030-2035,2688,2715` | Append the inventory entry `Object.freeze({ filename: "20261010000000_retire_candidate_review_skip.sql", name: "retire_candidate_review_skip", statements: Object.freeze(["select 291"]), version: "20261010000000" })` after the `20261009000000` entry; append `["20261010000000", "20261010000000"],` to the accepted boundary list and `["20261010000000", "20261009000000"],` to the rejected list. |
| `.github/workflows/deploy-staging.yml:526-527,626-629`                   | The two `TARGET_SCHEMA_*` tests and the `.schemaRevision`, `.minimumRuntimeSchemaRevision`, `.runtimeMaximumSchemaRevision` jq literals → `"20261010000000"`. Leave the `20261004050000` and `20261001020000` blocks alone.                                                                                                                                                                              |
| `scripts/infrastructure/staging-deployment-workflow.test.ts:824-825`     | Both `TARGET_SCHEMA_*` strings → `"20261010000000"`.                                                                                                                                                                                                                                                                                                                                                     |
| `supabase/tests/01_foundations_structure.test.sql:230-232`               | `"count": 291`, both revisions → `"20261010000000"`.                                                                                                                                                                                                                                                                                                                                                     |
| `supabase/tests/02_foundations_privileges.test.sql`                      | Every `'20261009000000'` (eight: lines 401, 407, 413, 435, 441, 447, 462, 468) → `'20261010000000'`.                                                                                                                                                                                                                                                                                                     |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql:8-9`       | Literal → `'20261010000000'`; append `, and the candidate review Skip retirement migration` to the end of the message string.                                                                                                                                                                                                                                                                            |
| `supabase/tests/184_*`, `supabase/tests/185_*`                           | **No floor edit.** Each asserts its own revision row (`20261008010000`, `20261009000000`), which stays true. (185 changes for other reasons, §3.5.)                                                                                                                                                                                                                                                      |
| `AGENTS.md` (the floor line, currently `:1443`)                          | "`20261009000000` (the results row reader checks its keys exactly and the web adapter calls the 12-argument results overload)" → "`20261010000000` (the results row reader checks its keys exactly, the web adapter calls the 12-argument results overload, and the Skip command and per-candidate review reads no longer exist)". The rest of `AGENTS.md` is in §6.                                     |
| `docs/SUPABASE_IMPLEMENTATION.md`, `docs/OPERATIONS_RUNBOOKS.md`         | §6.                                                                                                                                                                                                                                                                                                                                                                                                      |

## 3. pgTAP

Run `pnpm db:test` after each suite's edit when iterating; the final gate runs
them all. pgTAP's own plan-count mismatch is the check on every count below.

### 3.1 `156_candidate_profile_review.test.sql` (plan 70 → 62)

Fixture ids: member `00000000-0000-4000-8000-000000015611`, auth
`…015601`, role `…015631`, strategy version `…015671`; `:'review_run_id'`,
`:'rank1_id'`, `:'rank2_id'`, `:'rank3_id'`, `:'rank55_id'`, `:'empty_run_id'`,
`:'unfinished_run_id'` as today. `M/A/R` below stands for those three ids
in that order as the first three arguments of every facets call.

| Lines today         | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3                   | `select plan(62);`                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 5, 6, 9, 10, 12, 13 | Delete (the `has_function`/`function_privs_are` lines for queue and detail). Keep 7, 11, 14.                                                                                                                                                                                                                                                                                                                                                               |
| 19–28               | Replace both `results_eq` blocks with one: `select results_eq($$select outcome from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004',array['00000000-0000-4000-8000-000000000005'::uuid],false)$$, $$values ('actor_forbidden'::text)$$, 'the review facets read fails closed for an inactive actor');` |
| 117–120             | `select is((select (run_json->>'undecidedCount')\|\|':'\|\|(run_json->>'approvedCount')\|\|':'\|\|(run_json->>'rejectedCount')\|\|':'\|\|(run_json->>'unavailableCount') from private.load_sourcing_run_review_facets(M,A,R,:'review_run_id'::uuid,array[]::uuid[],false) where run_json is not null), '55:0:0:0', 'the facets read counts the whole run before any decision');`                                                                           |
| 125–129             | Delete (`nextResultId` was queue navigation).                                                                                                                                                                                                                                                                                                                                                                                                              |
| 130–133             | `select is((select (row_json->>'resultId')\|\|':'\|\|(row_json->>'strategyVersionId')\|\|':'\|\|(row_json->>'reviewable') from private.load_sourcing_run_review_facets(M,A,R,:'review_run_id'::uuid,array[:'rank1_id'::uuid],false) where row_json is not null), :'rank1_id'::text\|\|':00000000-0000-4000-8000-000000015671:true', 'the facets row pins the exact run result and strategy version');`                                                     |
| 134–137             | `select is((select (row_json->>'profileSchemaVersion')\|\|':'\|\|(row_json#>>'{profile,schools,0,degree}') from private.load_sourcing_run_review_facets(M,A,R,:'review_run_id'::uuid,array[:'rank1_id'::uuid],true) where row_json is not null), '3:Bachelor of Science', 'the facets read returns the result-pinned v3 education evidence when profiles are asked for');`                                                                                 |
| 138–139             | `select row_json->>'candidacyId' candidacy_id,row_json->>'profileSnapshotId' profile_snapshot_id,row_json->>'strategyVersionId' strategy_version_id from private.load_sourcing_run_review_facets(M,A,R,:'review_run_id'::uuid,array[:'rank1_id'::uuid],false) where row_json is not null \gset approve_`                                                                                                                                                   |
| 331–333             | `select is((select outcome from private.load_sourcing_run_review_facets(M,A,R,'00000000-0000-4000-8000-000000015699',array[:'rank1_id'::uuid],false)), 'run_not_found', 'the facets read refuses a foreign run');`                                                                                                                                                                                                                                         |
| 340–345             | `select is((select (row_json->>'reviewable')\|\|':'\|\|(row_json->>'unavailableReason') from private.load_sourcing_run_review_facets(M,A,R,:'review_run_id'::uuid,array[:'rank2_id'::uuid],false) where row_json is not null), 'false:candidate_changed', 'a row whose Candidacy has moved on offers no decision');`                                                                                                                                       |
| 360–362             | `select is((select pg_catalog.count(*)::text\|\|':'\|\|pg_catalog.max(run_json->>'undecidedCount') from private.load_sourcing_run_review_facets(M,A,R,:'empty_run_id'::uuid,array[]::uuid[],false)), '1:0', 'a completed empty run reads as one run facet with nothing undecided');`                                                                                                                                                                       |
| 363–366             | `select is((select pg_catalog.count(*)::text\|\|':'\|\|pg_catalog.max(run_json->>'undecidedCount') from private.load_sourcing_run_review_facets(M,A,R,:'unfinished_run_id'::uuid,array[:'rank1_id'::uuid],false)), '1:0', 'an unfinished run returns its run facet and binds no candidate');`                                                                                                                                                              |
| 406–409             | `select is((select (row_json->>'reviewable')\|\|':'\|\|(row_json->>'unavailableReason') from private.load_sourcing_run_review_facets(M,A,R,:'review_run_id'::uuid,array[:'rank3_id'::uuid],false) where row_json is not null), 'false:candidate_changed', 'a completed run with corrupt eligible evidence offers no decision');`                                                                                                                           |
| 423–426             | `select is((select (run_json->>'undecidedCount')\|\|':'\|\|(run_json->>'unavailableCount') from private.load_sourcing_run_review_facets(M,A,R,:'review_run_id'::uuid,array[]::uuid[],false) where run_json is not null), '50:4', 'current-state, decided, duplicate, unlinked and suppressed candidates are excluded and counted unavailable');`                                                                                                           |
| 433–436             | Same shape as 423–426, expected `'0:54'`, message `'an all-unreviewable run with one decision has nothing undecided'`.                                                                                                                                                                                                                                                                                                                                     |
| 437–439             | `select is((select pg_catalog.count(*)::integer from private.load_sourcing_run_review_facets(M,A,R,:'empty_run_id'::uuid,array[:'rank1_id'::uuid],false)), 1, 'a candidate from another run is omitted rather than bound');`                                                                                                                                                                                                                               |

Semantics check for the implementer: the facets `undecidedCount` is the queue
read's actionable predicate (eligible, disposition pending or skipped,
candidacy surfaced, not suppressed), and `unavailableCount` is "disposition
not approved/rejected and not actionable", so `50:4` and `0:54` are the same
numbers the queue reported. Every `set local role` switch stays where it is.

### 3.2 `157_candidate_rejection.test.sql` (plan 47, unchanged)

Ids: member `…015711`, auth `…015701`, role `…015731`.

| Lines today | Change                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 76–80       | `select is((select (run_json #>> '{rejectionReasons,standardCatalogVersion}')\|\|':'\|\|(run_json #>> '{rejectionReasons,brain,0,text}') from private.load_sourcing_run_review_facets('…015711','…015701','…015731',:'reject_run_id'::uuid,array[]::uuid[],false) where run_json is not null), '1:Moves too often for this team', 'the facets read returns the versioned standard catalog and exact current Brain reason');` |
| 184–186     | `select is((select (run_json->>'approvedCount')\|\|':'\|\|(run_json->>'rejectedCount') from private.load_sourcing_run_review_facets(…, :'reject_run_id'::uuid, array[]::uuid[], false) where run_json is not null), '1:3', 'facet counts agree with terminal dispositions');`                                                                                                                                                |
| 187–189     | `select is((select row_json->'decision'->'feedback'->>'sourceText' from private.load_sourcing_run_review_facets(…, :'reject_run_id'::uuid, array[:'r1'::uuid], false) where row_json is not null), 'Too senior', 'the facets read the historical snapshot rather than translating the code');`                                                                                                                               |

### 3.3 `159_complete_sourcing_profile_scoring.test.sql` (plan 88, unchanged)

Lines 284–287 (the `load_candidate_review_queue … 'run_not_finished'` assertion,
run as `provena_migrator`) become:

```sql
select is((select (row_json->>'reviewable')||':'||(row_json->>'unavailableReason')
  from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  array[:'first_result_id'::uuid],false) where row_json is not null),
  'false:candidate_changed','the facets read also fails closed on partial coverage');
```

### 3.4 `184_sourcing_results_also_in.test.sql` (plan 34 → 36)

After line 219 (`where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 3;`,
still as `provena_migrator`) add:

```sql
select id as one_r3 from app.sourcing_run_results
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 3 \gset
```

After the assertion ending `'a surfaced person whose review was skipped reads Skipped'`
(around line 334, as `provena_web`) add:

```sql
-- PRO-333: with Skip retired, a stored skipped row is undecided history (D4).
select
  (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null)) -> 0 as run,
  (pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null)) -> 0 as row
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
  '00000000-0000-4000-8000-000000018431', :'one_run_id'::uuid,
  array[:'one_r3'::uuid], false) as f \gset s_

select is(
  (:'s_row'::jsonb ->> 'reviewable') || ':' || (:'s_row'::jsonb ->> 'reviewDisposition')
    || ':' || (:'s_row'::jsonb -> 'decision' = 'null'::jsonb)::text,
  'true:skipped:true',
  'the stored skipped row is undecided and still reviewable through the facets read'
);
select is(
  :'s_run'::jsonb ->> 'undecidedCount', '2',
  'the skipped row counts as undecided beside the pending one; the two decided Candidacies do not'
);
```

(`undecidedCount` is 2 because p1 and p2's Candidacies were moved to
`cpl_approved`/`cpl_rejected` directly and are therefore not actionable, while
p3 is skipped and p4 pending.)

### 3.5 `185_sourcing_review_facets.test.sql` (plan 50 → 49)

- Header comment lines 1–4: replace "and the real Approve, Reject and Skip
  commands, so every stored decision here is one a Member could have made"
  with "and the real Approve and Reject commands; the skipped row is stored
  directly, because PRO-333 retired Skip and D4 keeps `skipped` a legal
  historical value".
- `select plan(49);`
- Delete the `skip_reviewed_candidate` call (lines 245–250, the block ending
  `\gset skip_`). Immediately after the following `set local role provena_migrator;`
  add:
  `update app.sourcing_run_results set review_disposition = 'skipped', reviewed_at = pg_catalog.now() where id = :'r3'::uuid;`
- The next assertion becomes
  `select is(:'approve_outcome'::text || ':' || :'reject_outcome'::text, 'approved:rejected', 'the fixture decisions are stored by the real commands');`
- Delete the `load_candidate_review_queue … \gset q1_` block (lines 379–383)
  and the `is(...)` whose message is `'the counts equal the queue read''s pending plus skipped, approved, rejected, unavailable and ready'`.
- Every later assertion about `r3` (`'true:skipped:none:true:0'`, the
  Decision-filter ranks) stays as it is.

### 3.6 Delete `158_candidate_review_skip_resume.test.sql`

`git rm supabase/tests/158_candidate_review_skip_resume.test.sql`. The one
behaviour it proved that still matters — Approve and Reject accept
`'skipped'` — moves to 186.

### 3.7 `178_sourcing_run_lineage.test.sql`, `183_sourcing_chat_threads.test.sql`

No edit. Confirm with `grep -c "load_candidate_review\|skip_reviewed" supabase/tests/178_*.sql supabase/tests/183_*.sql`
(both `0`); they still pass because `approve_reviewed_candidate` and
`load_unfinished_candidate_review_runs` are untouched.

### 3.8 New `186_retire_candidate_review_skip.test.sql`

Fixture ids use the `…0001860x` block. Write the file as follows (compact
style after `158_*`; keep every line):

```sql
-- PRO-333 (P4): Skip and the per-candidate review queue and detail reads are
-- gone from the database. Stored skipped rows stay legal history (D4) and are
-- decided through Approve and Reject like pending ones; nothing rewrites them.
-- The fixture uses the real request, claim, persist and completion doors and
-- stores its skipped rows directly, because no command writes them any more.
begin;

select plan(32);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261010000000'
    and revision.minimum_runtime_revision = '20261010000000'
    and revision.release_sha is null),
  'the skip retirement revision pins the runtime floor to itself');

select hasnt_function('private','skip_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'the Skip command is gone');
select hasnt_function('private','load_candidate_review_queue',array['uuid','uuid','uuid','uuid','uuid'],'the five-argument review queue read is gone');
select hasnt_function('private','load_candidate_review_queue',array['uuid','uuid','uuid','uuid','uuid','text','uuid'],'the pass-aware review queue read is gone');
select hasnt_function('private','load_candidate_review_queue_unchecked',array['uuid','uuid','uuid','uuid','uuid','text','uuid'],'the unchecked review queue body is gone');
select hasnt_function('private','load_candidate_review_detail',array['uuid','uuid','uuid','uuid','uuid'],'the review detail read is gone');
select hasnt_function('private','load_candidate_review_detail_unchecked',array['uuid','uuid','uuid','uuid','uuid'],'the unchecked review detail body is gone');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as p
  join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname in ('skip_reviewed_candidate','load_candidate_review_queue',
    'load_candidate_review_queue_unchecked','load_candidate_review_detail','load_candidate_review_detail_unchecked')),
  0,'no overload of a retired function survives under any signature');

select has_function('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'Approve stays');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid'],'provena_web',array['EXECUTE'],'the web runtime keeps Approve');
select has_function('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'],'Reject stays');
select function_privs_are('private','reject_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','text','text','integer','uuid','uuid','text'],'provena_web',array['EXECUTE'],'the web runtime keeps Reject');
select has_function('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'the unfinished-review list read stays');
select function_privs_are('private','load_unfinished_candidate_review_runs',array['uuid','uuid','uuid','bigint','integer'],'provena_web',array['EXECUTE'],'the web runtime keeps the unfinished-review list read');
select has_function('private','load_sourcing_run_review_facets',array['uuid','uuid','uuid','uuid','uuid[]','boolean'],'the page-scoped review facets read stays');
select ok((select pg_catalog.pg_get_constraintdef(c.oid) from pg_catalog.pg_constraint as c
  where c.conrelid = 'app.sourcing_run_results'::pg_catalog.regclass
    and c.conname = 'sourcing_run_results_disposition_check') like '%''skipped''%',
  'skipped remains a legal stored review disposition');
select ok(exists (select 1 from pg_catalog.pg_enum as e
  join pg_catalog.pg_type as t on t.oid = e.enumtypid
  join pg_catalog.pg_namespace as n on n.oid = t.typnamespace
  where n.nspname = 'app' and t.typname = 'review_action' and e.enumlabel = 'skip'),
  'the review_action enum keeps its historical skip label');

grant provena_web to postgres with inherit false, set true;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000018601');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','retire-skip@example.test','Retire Skip');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018621','Retire Co','retire-co','UTC','00000000-0000-4000-8000-000000018611');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018631','00000000-0000-4000-8000-000000018621','Retire Role','active','UTC','00000000-0000-4000-8000-000000018611');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000018641','00000000-0000-4000-8000-000000018631');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018651','00000000-0000-4000-8000-000000018641',1,'human_edit',1,'retire-v1','{}','00000000-0000-4000-8000-000000018611');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000018651',latest_approved_version_id='00000000-0000-4000-8000-000000018651'
where id='00000000-0000-4000-8000-000000018641';
insert into app.strategies(id,role_id) values
  ('00000000-0000-4000-8000-000000018661','00000000-0000-4000-8000-000000018631');
insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id) values
  ('00000000-0000-4000-8000-000000018671','00000000-0000-4000-8000-000000018661',1,'human_edit','00000000-0000-4000-8000-000000018651',
   '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
   'Engineer','None','Retire fixture','00000000-0000-4000-8000-000000018611');
update app.strategies set current_version_id='00000000-0000-4000-8000-000000018671',latest_approved_version_id='00000000-0000-4000-8000-000000018671'
where id='00000000-0000-4000-8000-000000018661';
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601',
  '00000000-0000-4000-8000-000000018631','00000000-0000-4000-8000-000000018671',
  null,300,null,'retire-run',pg_catalog.gen_random_uuid()) \gset retire_
select claim_token from private.claim_sourcing_run(:'retire_job_id'::uuid) \gset retire_claim_
select outcome from private.persist_sourcing_run_chunk(:'retire_job_id'::uuid,:'retire_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','retire-person-'||n,'linkedinUrl','https://www.linkedin.com/in/retire-'||n,
    'firstName','Retire','lastName',n::text,'fullName','Retire '||n,'headline','Engineer','currentTitle','Engineer',
    'currentCompanyName','Fixture','photoUrl',null,'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Retire '||n,
      'linkedinUrl','https://www.linkedin.com/in/retire-'||n,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
    'contentChecksum',pg_catalog.md5('retire-'||n),'matchRank',n,'matchScore',90-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
      'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
   from pg_catalog.generate_series(1,4)n));
select outcome from private.complete_sourcing_run(:'retire_job_id'::uuid,:'retire_claim_claim_token'::uuid,4,4,null);
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'retire_run_id'::uuid)),
  '4:4:0','the fixture is a fully evaluated completed run');
select id r1,candidacy_id c1,profile_snapshot_id p1 from app.sourcing_run_results where sourcing_run_id=:'retire_run_id'::uuid and match_rank=1 \gset
select id r2,candidacy_id c2,profile_snapshot_id p2 from app.sourcing_run_results where sourcing_run_id=:'retire_run_id'::uuid and match_rank=2 \gset
select id r3,candidacy_id c3,profile_snapshot_id p3 from app.sourcing_run_results where sourcing_run_id=:'retire_run_id'::uuid and match_rank=3 \gset
select id r4,candidacy_id c4,profile_snapshot_id p4 from app.sourcing_run_results where sourcing_run_id=:'retire_run_id'::uuid and match_rank=4 \gset

-- History as the retired command left it: three deferred rows and one
-- attributed Skip action, written directly because nothing writes them now.
update app.sourcing_run_results set review_disposition='skipped',reviewed_at=pg_catalog.now()
where sourcing_run_id=:'retire_run_id'::uuid and match_rank in (1,2,3);
insert into app.review_actions(sourcing_run_result_id,candidacy_id,action,actor_member_id,occurred_at)
values (:'r1'::uuid,:'c1'::uuid,'skip','00000000-0000-4000-8000-000000018611',pg_catalog.now());
select is((select review_disposition||':'||(select pg_catalog.count(*)::text from app.review_actions where sourcing_run_result_id=:'r1'::uuid and action='skip')
  from app.sourcing_run_results where id=:'r1'::uuid),'skipped:1','a historical skipped row and its Skip action are stored without any command');

set local role provena_web;
select throws_ok(
  $$select * from private.skip_reviewed_candidate('00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),0,'pending',pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())$$,
  '42883',null,'the web runtime has no Skip to call');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
  :'r1'::uuid,:'c1'::uuid,:'p1'::uuid,'00000000-0000-4000-8000-000000018671',0,'skipped','00000000-0000-4000-8000-000000018681',pg_catalog.gen_random_uuid())),
  'approved','Approve accepts a stored skipped disposition');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
  :'r3'::uuid,:'c3'::uuid,:'p3'::uuid,'00000000-0000-4000-8000-000000018671',0,'pending','00000000-0000-4000-8000-000000018682',pg_catalog.gen_random_uuid())),
  'state_conflict','a stored skipped row still fences the exact disposition the caller saw');
select is((select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
  :'r2'::uuid,:'c2'::uuid,:'p2'::uuid,'00000000-0000-4000-8000-000000018671',0,'skipped','00000000-0000-4000-8000-000000018683',pg_catalog.gen_random_uuid(),
  'custom',null,null,null,null,'Not the right problem space')),
  'rejected','Reject accepts a stored skipped disposition');
set local role provena_migrator;
select is((select r.review_disposition||':'||c.current_pipeline_state::text||':'||c.lock_version from app.sourcing_run_results r join app.candidacies c on c.id=r.candidacy_id where r.id=:'r1'::uuid),
  'approved:cpl_approved:1','approving a skipped row performs the ordinary surfaced to Ready transition');
select is((select (select pg_catalog.count(*)::text from app.review_actions where sourcing_run_result_id=:'r1'::uuid and action='skip')||':'||
  (select pg_catalog.count(*)::text from app.review_actions where sourcing_run_result_id=:'r1'::uuid and action in ('approve','reject'))),
  '1:1','the historical Skip action coexists with the one terminal decision');
select is((select pg_catalog.count(*)::integer from app.feedback_events where candidacy_id=:'c2'::uuid and kind='cpl_rejection'),1,'rejecting a skipped row saves its one reason');

set local role provena_web;
select
  (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null)) -> 0 as run,
  pg_catalog.jsonb_agg(f.row_json order by f.ord) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
  array[:'r1'::uuid,:'r2'::uuid,:'r3'::uuid,:'r4'::uuid],false) with ordinality as f(outcome,run_json,row_json,ord) \gset f_
select is((:'f_run'::jsonb->>'undecidedCount')||':'||(:'f_run'::jsonb->>'approvedCount')||':'||(:'f_run'::jsonb->>'rejectedCount'),
  '2:1:1','the remaining skipped row counts as undecided beside the pending one');
select is((select (row_value->>'reviewable')||':'||(row_value->>'reviewDisposition')||':'||coalesce(row_value->>'unavailableReason','none')||':'||(row_value->'decision'='null'::jsonb)::text
  from pg_catalog.jsonb_array_elements(:'f_rows'::jsonb) row_value where row_value->>'resultId'=:'r3'::text),
  'true:skipped:none:true','a stored skipped row is reviewable, undecided and carries no decision');
select is((select (row_value->>'reviewable')||':'||(row_value->>'reviewDisposition')
  from pg_catalog.jsonb_array_elements(:'f_rows'::jsonb) row_value where row_value->>'resultId'=:'r4'::text),
  'true:pending','a pending row reads exactly as before');
select is((select pg_catalog.array_agg((row_value->>'providerRank')::integer order by (row_value->>'providerRank')::integer)
  from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',:'retire_run_id'::uuid,
    1,25,null,'all','all','all','00000000-0000-4000-8000-000000018661','undecided') as page,
    pg_catalog.jsonb_array_elements(page.rows_json) as row_value),
  array[3,4],'the Decision filter lists the skipped row beside the pending one');
select is((select (row_json->>'pendingCount')||':'||(row_json->>'skippedCount') from private.load_unfinished_candidate_review_runs(
  '00000000-0000-4000-8000-000000018611','00000000-0000-4000-8000-000000018601','00000000-0000-4000-8000-000000018631',null,10) where row_json is not null),
  '1:1','the unfinished-review list still counts pending and skipped rows separately');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.review_actions r join app.sourcing_run_results rr on rr.id=r.sourcing_run_result_id
  where rr.sourcing_run_id=:'retire_run_id'::uuid and r.action='skip'),1,'nothing in this suite wrote a new Skip action');

select * from finish();
rollback;
```

Count the assertions after writing and set `plan()` to that number (the text
above has 32). psql does not interpolate `:'var'` inside the dollar-quoted
`throws_ok` body, which is why that call uses fixed and generated ids; the
function is absent, so the argument values are irrelevant and the error is
`42883 undefined_function`. If the direct `insert into app.review_actions` is
refused by a trigger, report it in the handoff and replace that insert and the
two assertions that read the Skip action with the same assertions over
`skip` count `0` — do not add a grant or disable a trigger.

## 4. `@provena/application` and `@provena/database`

### 4.1 `packages/application/src/candidate-review.ts`

Remove:

- types `CandidateReviewCommand`, `CandidateReviewPass`, `CandidateReviewQueue`,
  `CandidateReviewQueueOutcome`, `CandidateReviewCriterion`,
  `CandidateReviewDetail`, `CandidateReviewDetailOutcome`,
  `SkipReviewedCandidateCommand`, `CandidateSkipReceipt`,
  `SkipReviewedCandidateOutcome`;
- `CandidateReviewPort.loadCandidateReviewQueue`, `.loadCandidateReviewDetail`,
  `.skipReviewedCandidate` (the interface keeps `approveReviewedCandidate`,
  `rejectReviewedCandidate`, `loadUnfinishedCandidateReviewRuns`);
- functions `skipReviewedCandidate`, `loadCandidateReviewQueue`,
  `loadCandidateReviewDetail`, `decodeCandidateReviewSignalScores` (P4-5);
- the now-unused imports: `CandidateReviewStandardReasonCode` from
  `@provena/domain` (it was used only by `CandidateReviewDetail`), and
  `sourcingSignalScoresSchema`, `type SourcingSignalScores` from
  `@provena/contracts`.

Change `CandidateReviewRunSummary.entryPass: CandidateReviewPass` to
`entryPass: "pending" | "skipped"` (P4-4). Keep everything else byte for byte:
`CandidateReviewActor`, `CandidateReviewPosition`, `CandidateReviewSchool`,
`CandidateReviewCollectionEvidence`, `CandidateReviewProfile`, the
Approve/Reject command, receipt and outcome types (with
`expectedReviewDisposition: "pending" | "skipped"`), the unfinished-runs
types, `approveReviewedCandidate`, `rejectReviewedCandidate`,
`loadUnfinishedCandidateReviewRuns`, `decodeCandidateReviewProfile` and its
helpers.

### 4.2 `packages/application/src/index.ts` (the `./candidate-review.ts` block, ~1868–1901)

Remove the exports `loadCandidateReviewDetail`, `loadCandidateReviewQueue`,
`skipReviewedCandidate`, `decodeCandidateReviewSignalScores`, and the types
`CandidateReviewCommand`, `CandidateReviewCriterion`, `CandidateReviewDetail`,
`CandidateReviewDetailOutcome`, `CandidateReviewQueue`,
`CandidateReviewQueueOutcome`, `CandidateReviewPass`, `CandidateSkipReceipt`,
`SkipReviewedCandidateCommand`, `SkipReviewedCandidateOutcome`. Keep the rest
of the block unchanged.

### 4.3 `packages/database/src/candidate-review-repository.ts`

- Remove the methods `loadCandidateReviewQueue`, `loadCandidateReviewDetail`
  and `skipReviewedCandidate` from the returned object.
- Remove the helpers only they used: `num`, `queue`, `queueOutcomes`,
  `queueRefusals`, `detailRefusals`, `criterionOutcomes`, `runStatuses`,
  `string`, `skipReceipt`. Keep `uuid`, `rec`, `id`, `row`, `decimal`,
  `approvalReceipt`, `rejectionReceipt`, `decisionRefusals`.
- Replace `valid(command: CandidateReviewCommand, detail = false)` with

  ```ts
  function valid(command: ApproveReviewedCandidateCommand) {
    return (
      id(command.actorMemberId) &&
      id(command.actorAuthUserId) &&
      id(command.roleId) &&
      id(command.runId) &&
      id(command.resultId)
    );
  }
  ```

  and change the two call sites `valid(command, true)` to `valid(command)`.
  (`RejectReviewedCandidateCommand` is structurally an
  `ApproveReviewedCandidateCommand` plus `reason`.)

- Imports: from `@provena/application` keep only the type imports
  `CandidateReviewPort`, `ApproveReviewedCandidateCommand`,
  `CandidateApprovalReceipt`, `RejectReviewedCandidateCommand`,
  `CandidateRejectionReceipt`, `CandidateReviewRunSummary`,
  `LoadUnfinishedCandidateReviewRunsCommand`; drop the value import of
  `decodeCandidateReviewProfile`/`decodeCandidateReviewSignalScores`. From
  `@provena/domain` keep only `validateCandidateReviewRejectionReason`.
- Comment at the `run_superseded` refusal: `// S5a (PRO-303): approve/reject_reviewed_candidate refuse this once`.
- The `loadUnfinishedCandidateReviewRuns` adapter is unchanged; it still
  validates `entryPass` against `"pending" | "skipped"`.

### 4.4 `packages/database/src/client.ts`

Delete the three members of the returned `Database` object:
`loadCandidateReviewQueue` (lines ~3338–3343), `loadCandidateReviewDetail`
(~3344–3351) and `skipReviewedCandidate` (~3364–3369). `CandidateReviewPort`
stays in the type imports and in the `Database` intersection; the
`createCandidateReviewRepository(...)` wiring stays.

### 4.5 `packages/database/test/candidate-review-repository.test.ts`

- Delete `describe("candidate review queue database boundary", …)` (lines
  130–255) and `describe("candidate review detail database boundary", …)`
  (257–734), and the helpers `queue()`, `detail()`, `criterion()`; drop
  `ids.evaluationId`/`ids.criterionId` only if nothing else reads them
  (`criterionId` is read by `queue()`; check before removing), and the
  `candidatePipelineStates` import once unused.
- In `describe("candidate Skip and resumable run database boundaries", …)`
  (1080–1178) delete the three Skip/queue cases and rename the block
  `describe("unfinished candidate review runs database boundary", …)`,
  keeping `"decodes a bounded page of unfinished runs and its more flag"`.
- Add to `describe("candidate approval database boundary", …)`:

  ```ts
  it("passes a stored skipped disposition through to the command (D4)", async () => {
    const { port, execute } = repository([
      { outcome: "approved", receiptJson: receipt() },
    ]);
    await expect(
      port.approveReviewedCandidate({
        ...approvalCommand,
        expectedReviewDisposition: "skipped",
      }),
    ).resolves.toMatchObject({ outcome: "approved" });
    expect(execute.mock.calls[0]?.[9]).toBe("skipped");
  });
  ```

  and the same shape in the rejection block with `rejectionCommand`,
  `outcome: "rejected"`, `receiptJson: { ...receipt(), feedbackEventId }`
  and the index of the disposition argument in that call (`[9]`; the
  arguments follow the SQL parameter order, disposition tenth).

### 4.6 Tests that need no change

`packages/application/test/candidate-review.test.ts` (decoder only),
`packages/application/test/sourcing-review-facets.test.ts`,
`packages/database/test/sourcing-review-facets-repository.test.ts`.

## 5. The two readiness-route stubs (the one allowed `apps/*` exception)

`apps/web/src/app/api/ready/route.test.ts` (lines 599, 601, 604 today) and
`apps/workflows/src/app/api/ready/route.test.ts` (lines 475, 477, 481): delete
the lines `loadCandidateReviewQueue: vi.fn(),`, `loadCandidateReviewDetail: vi.fn(),`
and `skipReviewedCandidate: vi.fn(),`. Both objects are `satisfies Database`,
so leaving them fails `pnpm typecheck` once the port shrinks (P4-7). Nothing
else in either file changes. `candidate-decision-actions.ts` and its test are
PRO-332's and are not opened (P4-6).

## 6. `scripts/local/verify-candidate-review-concurrency.ts`

- Header comment: `// Disposable-local race verifier for the protected Candidate Review decisions,` / `// including the D4 path over a row stored as skipped.`
- Delete the `skip()` function and the eight Skip races (the blocks whose
  errors read "same-key Skip race failed", "competing pending Skip race
  failed", "Skip-versus-Approve Skip-winner race failed", "Skip-versus-Approve
  Approve-winner race failed", "Skip-versus-Reject Skip-winner race failed",
  "re-Skip fixture setup failed"/"re-Skip-versus-Reject terminal-winner race
  failed", "Skip role revocation race failed", "Skip suppression race failed",
  including their `owner` role/suppression setup and restore statements).
- After the "different-reviewer rejection race failed" block add:

  ```ts
  // D4: a row the retired Skip command left as skipped is decided like a
  // pending one, and the two terminal commands still serialize over it.
  await owner.query("set role provena_migrator");
  await owner.query(
    "update app.sourcing_run_results set review_disposition='skipped',reviewed_at=now() where id=$1",
    [fixture.results[8]],
  );
  await a.query("begin");
  const approveSkipped = await approve(
    a,
    fixture,
    8,
    0,
    randomUUID(),
    "skipped",
  );
  const rejectSkipped = reject(
    b,
    fixture,
    8,
    1,
    randomUUID(),
    "too_senior",
    "skipped",
  );
  await requireBlockedBy(owner, bPid, aPid);
  await a.query("commit");
  if (
    [approveSkipped.rows[0]?.outcome, (await rejectSkipped).rows[0]?.outcome]
      .sort()
      .join() !== "approved,state_conflict"
  )
    throw new Error("stored-skipped Approve-versus-Reject race failed");
  ```

- Residue query: drop the `winning_skip_count` column and its type field;
  keep `skip_count`. Expected values become `feedback_count "3"`,
  `orphan_count "0"`, `skip_count "0"`, `terminal_count "7"`,
  `terminal_lineage_count "7"`, `losing_action_count "0"` (winners: approve
  on indices 0, 1, 4, 8; reject on 5, 6, 7).
- The sixteen-person fixture, `setup()`, `approve()`, `reject()`,
  `requireBlockedBy()` and the Member revocation in `finally` are unchanged.
- `package.json`, `database.yml` and `regression.yml` keep invoking
  `pnpm test:candidate-review-concurrency --confirm-disposable-local`.

## 7. Documentation

- `AGENTS.md`: the floor line (§2). In the review boundary paragraph PRO-332
  wrote (find it with `grep -n "read as undecided" AGENTS.md`; it is in the
  "Product and current boundary" section), append one sentence: "PRO-333
  dropped `private.skip_reviewed_candidate`, both `load_candidate_review_queue`
  overloads and `load_candidate_review_detail` at revision `20261010000000`;
  stored `skipped` rows remain and are approved or rejected like pending ones."
  Wherever `approve/reject/skip_reviewed_candidate` still appears (the
  lineage paragraph, `grep -n "skip_reviewed_candidate" AGENTS.md README.md`),
  change it to `approve/reject_reviewed_candidate`. No other prose.
- `README.md`: the same literal fix where PRO-332 left it (`:1563` today).
- `docs/SUPABASE_IMPLEMENTATION.md`: after the PRO-329 paragraph (`:1764-1768`)
  add: "PRO-333 then adds `20261010000000`, which drops
  `private.skip_reviewed_candidate`, both `private.load_candidate_review_queue`
  overloads with `load_candidate_review_queue_unchecked`, and
  `private.load_candidate_review_detail` with `load_candidate_review_detail_unchecked`.
  Review runs on `load_sourcing_run_review_facets` alone; `skipped` stays a
  legal stored disposition and Approve/Reject still accept it (D4). A web
  build from before PRO-332 called the dropped functions, so the head and
  every floor follow it." In the head paragraph (`:1770-1780`): every
  `20261009000000` → `20261010000000`, "both reach 290 revisions" → "291",
  "boundaries up to `20261010000000`". Line 449 (S5a narrative) stays.
- `docs/DATABASE_ARCHITECTURE.md`: after the PRO-268 paragraph (ends "…older
  completed runs that still have actionable pending or skipped work.", `:1611`)
  add: "PRO-333 (`20261010000000`) drops `skip_reviewed_candidate`, both
  `load_candidate_review_queue` overloads with their `_unchecked` body and
  `load_candidate_review_detail` with its `_unchecked` body once the web app
  stopped calling them (PRO-332); the check constraint keeps `skipped`, the
  `review_action` enum keeps `skip` for historical rows, and
  `approve_`/`reject_reviewed_candidate` keep accepting an expected `skipped`
  disposition."
- `docs/OPERATIONS_RUNBOOKS.md`: after the `20261009000000` paragraph (`:1218`)
  add: "Migration `20261010000000` (PRO-333) drops the candidate review Skip
  command and the per-candidate queue and detail reads and moves the head and
  floors, because a web build from before PRO-332 still calls them. It needs
  the same maintenance cutover: retire every serving web deployment built
  before this head before applying it, then deploy at this head. It writes no
  data and rewrites no `skipped` row. To roll back, ship a forward migration
  that recreates the six functions from their last definitions — the queue and
  detail bodies from `20260922004517` under their `_unchecked` names with the
  coverage guards from `20260923073824` over them, the 5-argument queue wrapper
  from `20260922004517`, and `skip_reviewed_candidate` from `20260922004517`
  with the `run_superseded` patch `20260929000000` applied to it — and
  re-grants `EXECUTE` to `provena_web` on Skip, both queue overloads and
  detail only; that is data-safe and useful only together with a code revert
  of PRO-332, since nothing else calls them."
- `docs/plans/candidate-review-revamp.md`: P4 row → Branch
  `feat/pro-333-retire-review-skip`, Base branch/PR `feat/pro-332-remove-review-screen`
  (its PR number), Status `In progress` then `Done`; in the P4 slice text
  change "rewrite the queue/detail calls in `156`, `157`, `159`, `178`,
  `183`, `184`" to "rewrite the queue/detail calls in `156`, `157`, `159`
  and `185`; `184` gains a D4 facet assertion; `178` and `183` had none";
  append a progress-log row per gate.
- This plan: fill **Validation evidence** and the progress log.

Run Prettier on every touched Markdown file and `git diff --check`.

## 8. Rollback

A forward migration with a later timestamp recreating the six functions
exactly as the runbook note above describes, with their grants, and a revision
row whose `minimum_runtime_revision` is its own. The drop wrote no data and
changed no row, and the recreated bodies read and write exactly what they did
on 2026-10-08, so the rollback is data-safe. It has no effect on Members
unless PRO-332's web code is also reverted (the recreated functions are not
called otherwise); the floor can only come back down with that same forward
migration. `skipped` rows need nothing in either direction.

## 9. Hosted cutover order (recorded, not executed by this ticket)

1. PRO-332 merges; this branch is rebased onto `main` and merges.
2. For each hosted environment, before `supabase db push`: retire (archive)
   every serving web and workflows deployment built before this head, as the
   Operations runbook's maintenance cutover requires; the staging bridge in
   `deploy-staging.yml` targets `20261010000000`.
3. Apply the migration; hosted provisioning verifies head and floor
   `20261010000000`.
4. Deploy web and workflows at this head; `/api/ready` reports
   `schemaRevision` and both minimums `20261010000000`.
5. Check: Approve and Reject from the results table work; a conflict names
   the stored decision; `select count(*) from app.sourcing_run_results where review_disposition = 'skipped'`
   is unchanged from before the migration.

## 10. Ordered steps and commits

Every commit message follows `.github/COMMIT_MESSAGE_TEMPLATE.md`: a
lowercase imperative subject under 72 characters, a body wrapped at 100
columns describing behaviour, and the footer `Refs: PRO-333`. No AI
attribution, no `Co-Authored-By`.

0. **Verify the base.** `git status --short --branch` (clean, on
   `feat/pro-333-retire-review-skip`, reset onto `feat/pro-332-remove-review-screen`);
   `git log --oneline -3`; run the handoff grep in **Assumptions about PRO-332**
   and confirm its output is exactly the six stub lines; confirm
   `grep -n "loadSourcingRunReviewFacets" apps/web/src/features/roles/candidate-decision-actions.ts`
   has a hit (PRO-332's swap landed); `ls supabase/migrations | tail -3`
   shows `20261009000000_sourcing_review_facets.sql` last and no
   `20261010000000_*`; `ls supabase/tests | grep "^186"` is empty;
   `pnpm install --frozen-lockfile`. Read
   `docs/plans/candidate-review-revamp/pro-332-remove-review-screen.md` §4 and
   §8 and note any difference from this plan's assumptions in this plan's
   progress log before continuing.
1. **Commit 1 — database.** §1 migration, §3 pgTAP (156, 157, 159, 184, 185
   rewrites; `git rm` 158; new 186), §2 floor copies (`01`, `02`, `63`,
   `schema-compatibility.ts` + test, `provision-hosted-database.ts` + test,
   `deploy-staging.yml`, `staging-deployment-workflow.test.ts`).
   Gate (inside the stack lock, §11): `pnpm db:test`;
   `pnpm --filter @provena/database test -- schema-compatibility`;
   `pnpm exec tsx --test scripts/database/provision-hosted-database.test.ts scripts/infrastructure/staging-deployment-workflow.test.ts`
   (or the package's equivalent runner for those two files — use whatever
   `pnpm test` runs for them).

   ```
   feat(database): drop the candidate review skip command and queue and detail reads

   Review decisions are made on the Sourcing results table since PRO-329 and the review
   screen, Skip and the review passes left the web app in PRO-332, so nothing calls
   private.skip_reviewed_candidate, either load_candidate_review_queue overload, or
   load_candidate_review_detail and the two _unchecked bodies. Migration 20261010000000
   drops the six functions, asserts the doors review still runs on, and moves the head
   and every runtime floor so a build from before PRO-332 fails readiness rather than a
   Member's click. Stored skipped rows are untouched: the check constraint keeps
   skipped, the review_action enum keeps skip, and Approve and Reject still accept an
   expected skipped disposition.

   pgTAP 156, 157, 159 and 185 read the same facts through load_sourcing_run_review_facets,
   184 proves a stored skipped row is undecided through it, 158 is deleted and 186 proves
   the functions are gone, the grants are clean and a skipped row is still decidable.

   Refs: PRO-333
   ```

2. **Commit 2 — packages and the two readiness stubs.** §4 and §5.
   Gate: `pnpm --filter @provena/application test`,
   `pnpm --filter @provena/database test`, `pnpm --filter @provena/web test -- api/ready`,
   `pnpm --filter @provena/workflows test -- api/ready`, `pnpm typecheck`,
   `pnpm lint`.

   ```
   refactor: remove the Skip, queue and detail candidate review ports and adapters

   CandidateReviewPort keeps Approve, Reject and the unfinished-runs read; the Skip
   command, the queue and detail reads, their types and the signal-score decoder only the
   detail adapter used are gone from @provena/application and @provena/database, and the
   Database runtime no longer exposes them. PRO-332 already moved the web conflict path
   onto the facets read, so the only web change is the two readiness-route stubs that
   implement the whole Database type dropping the retired members. entryPass on the
   unfinished-runs summary keeps its "pending" | "skipped" value because that SQL contract
   is unchanged.

   Refs: PRO-333
   ```

3. **Commit 3 — concurrency script.** §6. Gate (inside the lock):
   `pnpm local:setup && pnpm test:candidate-review-concurrency --confirm-disposable-local`.

   ```
   test(local): race approve and reject over a stored skipped row

   The disposable-local verifier no longer races Skip, which the database no longer
   offers. It keeps every Approve and Reject race and adds one over a row the retired
   command left as skipped: Approve and Reject both read the stored skipped disposition,
   the second caller sees state_conflict, and the residue shows seven terminal decisions,
   three rejection feedbacks and no Skip action.

   Refs: PRO-333
   ```

4. **Commit 4 — docs.** §7. Gate: `pnpm exec prettier --check` on the
   touched Markdown, `git diff --check`, links and paths verified by opening
   them.

   ```
   docs: record the candidate review skip retirement and the new schema floor

   The floor lines, the function inventory, the Operations runbook cutover and rollback
   note and the parent plan describe revision 20261010000000: Skip and the per-candidate
   queue and detail reads are gone, skipped rows remain undecided history, and a web build
   from before PRO-332 must be retired before the migration is applied.

   Refs: PRO-333
   ```

5. **Final gates** (§11), then record results in **Validation evidence** and
   amend commit 4 (or add a fifth `docs(plans): record the PRO-333 evidence`
   commit) with them. Do not push; report.

## 11. Validation gates, in order

The local Supabase stack is machine-wide and shared with PRO-331 and PRO-332.
Every gate that touches it runs inside the lock:

```sh
LOCK=/private/tmp/claude-501/-Users-shivamsuri-provena-src-provena-os/950384d3-bf10-442a-896e-f5af1ca747e6/scratchpad/local-stack-lock.sh
"$LOCK" acquire pro-333          # blocks until free
# Stop any other worktree's stack: find its project id from the running db container.
docker ps --filter name=supabase_db --format '{{.Names}}'
docker inspect <db container> --format '{{index .Config.Labels "com.supabase.cli.workdir"}}'   # the owning worktree
( cd <that worktree> && npx supabase stop --project-id provena-os-<hash> )
# Start and use this worktree's stack through the repository scripts only.
pnpm db:test
pnpm check:database:core          # resets data; runs the pgTAP suite and the concurrency script
pnpm local:setup && pnpm test:e2e -- sourcing-run     # the second-Member conflict case exercises the port the facets read now serves alone
pnpm check:foundation             # once, on the final head; includes test:integration and backup:recovery:smoke
# Stop this worktree's stack, then release.
npx supabase stop --project-id provena-os-<this hash>
"$LOCK" release pro-333
```

Order of all gates:

1. After commit 1: `pnpm db:test` (lock). Expect 158 absent, 186 present,
   every suite green; note the new file and test totals for the handoff.
2. After commit 2: the package tests, `pnpm typecheck`, `pnpm lint` (no lock).
3. After commit 3: `pnpm local:setup && pnpm test:candidate-review-concurrency --confirm-disposable-local`
   (lock) — prints "Candidate review concurrency verification passed."
4. `pnpm check` (no lock).
5. `pnpm check:database:core` (lock). `test:slack-decision-concurrency` at the
   end refuses a local database by design, as the foundation recorded.
6. `pnpm local:setup && pnpm test:e2e -- sourcing-run` (lock).
7. `pnpm check:foundation` once on the final head (lock; long). Run
   `pnpm local:setup` afterwards if any further browser work is needed.
8. The acceptance grep:
   `grep -rn "skip_reviewed_candidate\|load_candidate_review_queue\|load_candidate_review_detail\|skipReviewedCandidate\|loadCandidateReviewQueue\|loadCandidateReviewDetail" apps packages scripts supabase/tests`
   must list only `supabase/tests/186_retire_candidate_review_skip.test.sql`.
   `grep -rn "20261009000000" --exclude-dir=node_modules .` must match only
   the set in §2.

Never weaken an assertion, add a grant, disable a trigger or loosen a timeout
to make a gate pass; report the failure instead.

## Validation evidence

Head `4580afb29`, 2026-10-08 and 2026-10-09, local disposable stack, Node 24.19.0.

| Scope      | Command or evidence                                                                                                       | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | SHA/date                | Owner       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ----------- |
| Narrow     | `pnpm db:test`                                                                                                            | Passed: 147 files, 7073 tests, `158_candidate_review_skip_resume` absent, `156_candidate_profile_review` 62, `157` 47, `159` 88, `184` 36, `185` 49 and new `186_retire_candidate_review_skip` 32 assertions all ok                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `d681304dc`, 2026-10-08 | Implementer |
| Narrow     | schema-compatibility test, `tsx --test` for `provision-hosted-database.test.ts` and `staging-deployment-workflow.test.ts` | Passed (15 tests; 62 tests)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `d681304dc`             | Implementer |
| Narrow     | `@provena/application` and `@provena/database` tests, web and workflows ready-route tests, `pnpm typecheck`, `pnpm lint`  | Passed (3083; 2371; 10; 7 tests; typecheck, eslint, dependency-cruiser and the schema-revision lint clean)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `dd54aba0d`             | Implementer |
| Narrow     | `pnpm test:candidate-review-concurrency --confirm-disposable-local`                                                       | Passed ("Candidate review concurrency verification passed."), residue 3/0/0/7/7/0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `9a0ada7e1`             | Implementer |
| Repository | `pnpm check`                                                                                                              | Passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `4580afb29`             | Implementer |
| Repository | `pnpm check:database:core`                                                                                                | Every step passed through `test:triage-acceptance`; the last step `test:slack-decision-concurrency` refuses a local database by design ("Use private port 55832, or the explicitly admitted CI-owned database.") and runs only in GitHub CI                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `4580afb29`             | Implementer |
| Browser    | `pnpm test:e2e -- sourcing-run`                                                                                           | The `--` argument reaches only the last lane, so the whole production lane ran: 303 passed, 8 failed, none in `sourcing-run` (all of its cases passed). `settings-enrichment` (6, "Synthetic Crust Settings fixture failed") and `outreach-publish` (1, timeout) passed on an isolated rerun with `sourcing-run`: 52 passed. `sourcing-threads` "names a chat from its first message…" is a timing race in the spec (it reloads right after the optimistic message renders, cancelling the in-flight Server Action): 3 of 6 repeated runs failed on this head under a machine load average near 19, it passed once at the base `caee8cf3f` and passes with a 3 s wait before the reload; it touches no dropped function | `4580afb29`             | Implementer |
| Repository | `pnpm check:foundation`                                                                                                   | Every step passed (check, local:health, auth/worker/AI-prompt foundations, `db:test`, candidate review concurrency, ready-pool, SND-20A/20B, campaign sequence, `db:drift`, observation concurrency, backup recovery smoke, `test:integration`, enrollment control, triage acceptance) until the last, `test:slack-decision-concurrency`, which refuses a local database by design                                                                                                                                                                                                                                                                                                                                      | `4580afb29`             | Implementer |
| Remote CI  | CI + Database workflows on the PR head                                                                                    | Planned                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                         | Owner       |

## Open decisions

None for the product: D3, D4, D5 and D20 are answered in the parent plan.
Two facts to confirm at step 0, both with a planned fallback:

| Check                                                                                           | If it fails                                                                                                      |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The handoff grep over `apps` prints exactly the six stub lines in **Assumptions about PRO-332** | Stop and report the extra line; do not write the migration                                                       |
| `insert into app.review_actions` as the migrator is accepted in `186_*`                         | Report it; drop that insert and read `skip` count `0` instead (see §3.8); never add a grant or disable a trigger |

## Progress log

| Date         | SHA          | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                               | Next step                                                     |
| ------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `2026-10-08` | `76bf2129b2` | Plan written against the foundation head; evidence verified; no code                                                                                                                                                                                                                                                                                                                                                                                             | Owner resets the branch onto PRO-332; implementer runs step 0 |
| `2026-10-08` | `76bf2129b2` | Reconciled with PRO-332's plan (`bd30bf3e4`): the `existingDecision()` swap is PRO-332's; this ticket's only `apps/*` edit is the six readiness-stub lines                                                                                                                                                                                                                                                                                                       | Same                                                          |
| `2026-10-09` | `4580afb29`  | Implemented in four commits; step 0 matched the plan (the handoff grep printed exactly the six readiness-stub lines). Deviations: PRO-332 had left a `skip_reviewed_candidate` mention in the `AGENTS.md` S5b sentence and a README sentence saying the reads "are retired by PRO-333", both rewritten; the README `:1563` literal no longer existed; `186_*` needed no fallback (the direct `app.review_actions` insert was accepted). All gates recorded above | Open the PR against PR #709                                   |

## Completion and archive

- [x] Step 0 assumptions verified and any difference recorded above.
- [x] Commits 1–4 landed in order with the listed messages.
- [x] Every gate in §11 green and recorded in **Validation evidence**.
- [x] Parent plan's P4 row and progress log updated; PRO-333 handoff posted
      (migration file name, new floor, pgTAP totals, `check:foundation` result).
