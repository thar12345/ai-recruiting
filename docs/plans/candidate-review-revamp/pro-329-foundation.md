# PRO-329 — Review foundation implementation plan

| Field                    | Value                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                                                                                                     |
| Owner                    | Shivam Suri (product); one Sonnet implementer                                                                                                                                                |
| Tracking                 | [PRO-329](https://linear.app/provena-os/issue/PRO-329) in [UI Revamp 1.0](https://linear.app/provena-os/project/ui-revamp-10-85b55518eaab); parent plan `../candidate-review-revamp.md` (P1) |
| Target                   | Sourcing tab review; no hosted activation                                                                                                                                                    |
| Target branch            | `main`                                                                                                                                                                                       |
| Verified repository base | `fbb4ea16b9a3de8ce5420bc49378a908506a0573`                                                                                                                                                   |
| Last verified            | `2026-10-08`                                                                                                                                                                                 |
| Review cadence           | After each phase checkpoint                                                                                                                                                                  |

This plan is executed in the worktree `/Users/shivamsuri/provena_src/provena-os-pro-329`
on branch `feat/pro-329-candidate-review-foundation`. Every path below is relative
to that worktree root. Use the repository's Node and pnpm:

```sh
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"
node --version   # v24.19.0
pnpm --version   # 11.24.0
```

The implementer follows this plan exactly. Where it says "byte for byte", move
code without editing it. Where a decision is marked **P-n**, it is final for
this ticket and for PRO-331, PRO-332 and PRO-333, which branch from this
branch before it merges.

## Outcome

Inline candidate review is live on the Sourcing results table, and every
contract the three parallel tickets consume exists and is frozen:

- `private.load_sourcing_run_review_facets` (page-scoped review facets, with
  optional raw profiles) and a 12-argument `private.load_sourcing_run_results_filtered_page`
  overload with the SQL Decision filter; schema head and every runtime floor
  at `20261009000000`.
- `SourcingReviewFacetsPort` and its types in `@provena/application`, the
  exact-key adapter in `@provena/database`, `SourcingResultsReviewFilter` in
  `@provena/contracts`.
- Both URL keys (`resultsReview`, `resultsView`) in the results view-model.
- `sourcing-results.tsx` split into `results-table.tsx`, `results-filters.tsx`,
  `results-pagination.tsx`, `results-band-tabs.tsx`, `results-evidence.tsx`
  and the shell.
- `candidate-decision-actions.ts` (Approve / Reject Server Actions, no
  redirect), `candidate-decision-controls.tsx`, the reusable
  `candidate-rejection-dialog.tsx`, and `candidate-profile-view-model.ts`
  (renamed).
- Approve / Reject on every reviewable row; the stored decision shown in their
  place; a Decision filter; a counts line; a Role-level banner.

### Success measures

- From the results table a Member approves a row and the row reads
  "Approved" with "by {name} · {date}", with no navigation; reload shows the
  same from the database. Reject via a standard chip, a Brain anti-pattern or
  a custom reason saves exactly as today and the row reads "Rejected" with the
  reason.
- `pnpm check`, `pnpm db:test`, `pnpm check:database:core` and the five
  rewritten Playwright specs are green on this branch.
- The frozen-contract section at the end of this plan is accurate against the
  final code, so PRO-331/332/333 can start from it without reading this
  ticket's diff.

## Current evidence

The parent plan's **Current evidence** table (verified at `fbb4ea16b9`,
2026-10-08) is the authority. Facts this plan additionally relies on, verified
on the same base:

| Claim                                                                                                                                                                                                                                                                                                                                    | Source/path                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The current results reader is the 11-arg `load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid)`; its `base` CTE does not select `review_disposition`; the 10-arg pre-thread wrapper calls it                                                                                            | `supabase/migrations/20261008010000_sourcing_results_also_in.sql:29`, `20261008000000_sourcing_chat_threads.sql:4785` |
| The queue read's "actionable" predicate: `eligibility='eligible' and review_disposition in ('pending','skipped') and candidacy surfaced and private.find_person_suppression(company,person) is null`; `unavailableCount` = disposition not in (approved,rejected) and not actionable; `readyCount` = distinct `cpl_approved` candidacies | `supabase/migrations/20260922004517_skip_and_resume_candidate_review.sql:76-110`                                      |
| The detail read's `approvalAvailability` precedence and its `rejectionReasons` / `decision` JSON (standard text snapshotted by the reject command equals `Product.rejection.standards.*`)                                                                                                                                                | `20260922004517_*.sql:379-470`, `20260921221332_reject_reviewed_candidate.sql:175-177`                                |
| `run_superseded` predicate: `exists (select 1 from app.sourcing_runs child where child.parent_run_id = p_run_id and child.status = 'completed')`; a legacy run can be made a rescore child by setting `parent_run_id`, `lineage_kind='rescore'`, `lineage_root_run_id`                                                                   | `20260929000000_sourcing_run_lineage.sql:1615-1660`, lineage checks at `:61-83`                                       |
| Run completeness used by approve: `private.sourcing_run_evaluation_coverage(run)` (`missing_count`, `inconsistent_evidence`) and `private.sourcing_run_result_evaluation_complete(result)`                                                                                                                                               | `20260923073824_complete_sourcing_profile_scoring.sql:80,1774-1860`                                                   |
| `app.members.display_name text` (nullable); `app.review_actions(action, actor_member_id, feedback_event_id, occurred_at)` with one terminal action per result                                                                                                                                                                            | baseline `:209`, `:1397-1415`                                                                                         |
| `requireActiveMember()` returns `ActiveMember` with `displayName: string \| null`                                                                                                                                                                                                                                                        | `apps/web/src/lib/auth/require-member.ts:179`, `packages/domain/src/member.ts:34`                                     |
| Named date formats: `shortDate`, `shortDateTime`, `monthYear`                                                                                                                                                                                                                                                                            | `apps/web/src/i18n/formats.ts`                                                                                        |
| `Badge` variants include `success`, `destructive`, `outline`; `Alert` variants include `warning`, `destructive`                                                                                                                                                                                                                          | `apps/web/src/components/ui/badge.tsx`, `alert.tsx`                                                                   |
| Array parameters cross the Prisma executor as `${ids}::uuid[]`                                                                                                                                                                                                                                                                           | `packages/database/src/sending-member-facets-repository.ts:34`                                                        |
| The e2e lane has one synthetic session (`syntheticSession.ids.memberId`, display name "Synthetic Operator"), `withOwnerClient`, `readCandidateApprovalFootprint`, `readCandidateRejectionFootprint`, `readReviewPublicationFootprint`, `settleQueuedSourcingRun`, `committedActionResponseDropper` (local to `sourcing-run.spec.ts`)     | `apps/web/e2e/authenticated-test.ts:21,405-430`, `sourcing-fixture.ts:95-275`, `sourcing-run.spec.ts:82`              |
| The web lint rule refuses literal copy in JSX and template-literal `t()` keys; existing code keys dynamic lookups through `as const satisfies Record<…>` maps                                                                                                                                                                            | `apps/web/eslint.config.mjs:137`, `sourcing-results.tsx:190-230`                                                      |
| Every `"use server"` module must be listed in `route-authorization-policy.test.ts`                                                                                                                                                                                                                                                       | `apps/web/src/lib/auth/route-authorization-policy.test.ts:112-151`                                                    |
| `catalog-usage.test.ts` fails on a duplicate key and on a key no source file renders                                                                                                                                                                                                                                                     | `apps/web/src/lib/i18n/catalog-usage.test.ts`                                                                         |
| `pnpm db:test` and `pnpm test:e2e` refuse a database with an active Member (`local:members:require-empty`); `pnpm check:database:core` runs `local:setup` itself and resets data                                                                                                                                                         | `package.json:69,84,92`                                                                                               |

### Known gaps and assumptions

- The Linear ticket lists `results.filters.decision{All,…}` and
  `results.decision.reject` among the new keys. `filters.all` ("All") already
  exists and the Reject trigger renders `Product.rejection.trigger`; a key no
  screen renders fails `catalog-usage.test.ts`, so this plan reuses those two
  existing keys instead of adding unrendered duplicates (**P-11**).
- The ticket says the counts line uses ICU plurals. "undecided", "approved"
  and "rejected" do not inflect in English, so the message uses `{n, number}`
  placeholders; a plural form with identical branches would be noise (**P-12**).
- The ticket names both `review: { status; run; rows }` on the data result
  and facet fields on `SourcingResultsRowView`. One carrier is enough: the
  facet rides on each row as `row.review` and the data result carries the
  run-level facet only (**P-3**). PRO-331's cards then read `row.review`
  without a second lookup.

## Scope

### In scope

Everything in the Linear ticket's two scope sections, with the decisions
below. The ticket's "Files this ticket owns" list is the ownership authority.

### Non-goals

Card view UI (PRO-331); deleting the `/review` route, `review-screen.tsx`,
`candidate-review-data.ts`, `candidate-review-actions.ts`,
`scoped-review-query.ts`, `unfinished-review-runs.tsx` edits, boundary prose
in `AGENTS.md`/`README.md`/`docs/PRD.md` (PRO-332); dropping Skip, queue and
detail SQL, pgTAP 156–159/178/183/184 rewrites, `candidate-review.ts` /
`candidate-review-repository.ts` trimming (PRO-333); bulk decisions, undo,
AI highlights, logos, keyboard shortcuts.

### Constraints

- Approve and Reject keep their exact SQL contracts. No new write path.
- The new read is `security definer`, active-Member-pair checked, granted to
  `provena_web` only, exact-key checked in TypeScript, with pgTAP.
- Profile content reaches the Member's screen only; it never enters an event,
  a log or a model request. This ticket never requests profiles (`p_include_profiles = false`);
  the flag exists for PRO-331.
- Copy comes from `apps/web/messages/en.json`; colours are semantic
  utilities; the decision word is always present beside its colour.
- The floor move to `20261009000000` requires the documented maintenance
  cutover (old web builds retired before the migration is applied).

## Sources and decisions

Owner decisions D1–D8 and plan decisions D9–D20 are in
`docs/plans/candidate-review-revamp.md` and are not changed here. The
planner's own decisions, all taking the recommended option:

| ID   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P-1  | **Two phases, one branch, one PR.** Phase A (database + packages, three commits) and Phase B (web + browser specs, six commits). Each phase ends at a checkpoint gate. No stacked PR.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| P-2  | **`unavailableReason` precedence** in the facet read: `already_decided` (terminal action or disposition approved/rejected) → `run_superseded` → `role_inactive` → `role_brain_not_approved` → `candidate_changed` (run not `completed`, coverage gap, inconsistent evidence, or an eligible row whose evaluation is incomplete — this is what makes an awaiting-judgement row read `candidate_changed`, as the ticket requires) → `ineligible` (eligibility ≠ `eligible`) → `candidate_changed` (no candidacy or candidacy not `surfaced`) → `suppressed` → reviewable. `decision` is returned whatever `reviewable` is. |
| P-3  | **Facet carrier in the web view-model.** `SourcingResultsRowView.review: SourcingResultsReviewRowView \| null` (null when the facet read failed or omitted the row). `SourcingResultsData.review: { status: "ready"; run: SourcingResultsReviewRunView } \| { status: "unavailable" }`. `SourcingResultsReviewRowView.profile` is `null` in this ticket and typed for PRO-331.                                                                                                                                                                                                                                           |
| P-4  | **Action success payload.** `{ status: "success"; decision: SourcingResultsDecisionView }` where the action fills `action`, `actorMemberId` (receipt), `actorDisplayName` (`actor.displayName`), `occurredAt` (receipt, ISO) and, for Reject, `reasonText`/`note` from the validated reason (`standard` → the catalogue text the SQL snapshots, `brain` → the item text posted as `reasonText`… see §5.4 for the exact rule). The row shows this until `router.refresh()` replaces it with stored truth.                                                                                                                 |
| P-5  | **Idempotency key lifecycle** in the controls: one `useState(() => crypto.randomUUID())` per mount, shared by Approve and the dialog's `Common`; a `useEffect` on the action state regenerates it after any error whose code is not `unavailable`; the `unavailable` state re-submits the same frozen `FormData` ("Retry same request").                                                                                                                                                                                                                                                                                 |
| P-6  | **Role-level banner** is one `Alert variant="warning"` with its own title and description per cause, rendered only when the run is `completed` and the facet run says `!roleActive`, `!roleBrainApproved` or `runSuperseded` (first match in that order). Role-inactive has no link (the activation card is on this page); Brain-not-approved links to `/roles/{roleId}` ("Open the Role overview"); superseded links to `/roles/{roleId}/sourcing?thread={threadId}` or `/roles/{roleId}/sourcing` ("Go to the newest run").                                                                                            |
| P-7  | **Facet-unavailable alert** is `Alert variant="warning"`, non-blocking, above the table, only when the run is `completed`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| P-8  | **Decision cell** renders for every row (so desktop table columns stay aligned). Its sr-only narrow-width label renders only when the cell has content (controls, badge or a per-row alert).                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P-9  | **Decision filter copy**: label "Decision", items All (reuse `filters.all`), Undecided, Approved, Rejected; `id="sourcing-results-review"`; counted in `hasFilters`, cleared by Clear filters, included in the "No matching candidates" empty-state condition.                                                                                                                                                                                                                                                                                                                                                           |
| P-10 | **Date in the decision caption** uses the `shortDate` named format (`format.dateTime(new Date(occurredAt), "shortDate")`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| P-11 | Reuse `results.filters.all` and `Product.rejection.trigger`; do not add `filters.decisionAll` or `decision.reject`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| P-12 | `results.review.counts` uses `{n, number}` placeholders, not plurals.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| P-13 | **`review-screen.tsx` minimal edit**: pass the dialog's new `common` (no `pass`/`afterResultId`) and `onRecorded(decision)`; its own `rejectionRecorded` state becomes `{ navigationUnavailable: false }` on record, so the old screen shows `Product.rejection.saved` ("Rejection recorded.") and no navigation. Its test mocks the new reject action module. PRO-332 deletes both.                                                                                                                                                                                                                                     |
| P-14 | **pgTAP fixture** for `185_*` uses the real doors (`request_sourcing_run` 13-arg, `claim_sourcing_run`, `persist_sourcing_run_chunk`, `complete_sourcing_run`) and the real `approve_` / `reject_` / `skip_reviewed_candidate` commands, as `184_*` and `158_*` do; the superseded case marks a second completed legacy run as the first run's rescore child by direct update (`parent_run_id`, `lineage_kind = 'rescore'`, `lineage_root_run_id`).                                                                                                                                                                      |
| P-15 | **Two Members on one row** in the browser lane is proven by a new fixture helper that records the second Member's decision through the real `private.approve_reviewed_candidate` SQL door (owner client, a second synthetic active Member) while the first Member's page is open; the first Member's click then shows the stored decision by name (`conflict` + `existingDecision`).                                                                                                                                                                                                                                     |
| P-16 | The `review` facet read is **not** issued when the results page is `no_completed_run`; its `review` is `{ status: "unavailable" }` there and the shell never consults it in that state.                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## Architecture and contract impact

| Surface                  | Current behavior                                        | Intended change                                                                                                                                                                     | Compatibility or failure concern                                                                    |
| ------------------------ | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Product/domain           | Decision from `/review`; Skip defers                    | Decision from the results row; Skip untouched on the old screen (PRO-332 removes it)                                                                                                | `candidate-review-reason.ts` unchanged                                                              |
| Data/migrations          | No page-scoped review read; 11-arg results reader       | `20261009000000_sourcing_review_facets.sql`: new read, 12-arg overload with `p_review`, 11-arg wrapper; head and floors move                                                        | Maintenance cutover; rollback is a forward migration dropping both and restoring the previous floor |
| API/events/serialization | Server Actions redirect into the queue                  | New row-scoped actions return a receipt-derived decision; no redirect; no events                                                                                                    | Idempotency keys still client-generated                                                             |
| UI/copy/accessibility    | Footer link into `/review`; `Product.Role.review.*`     | Decision column, Decision filter, counts line, banner, unavailable alert; keys under `Product.Role.sourcing.results.{decision,review,filters,columns}` and `Product.rejection.save` | Badge word always present; sr-only cell labels; dialog focus trap and return                        |
| Providers/workflows      | None                                                    | None                                                                                                                                                                                | —                                                                                                   |
| Config/security/privacy  | Profile reaches the Member's screen only                | Same; `p_include_profiles` defaults to `false` in every caller this ticket adds                                                                                                     | —                                                                                                   |
| Operations/observability | Sourcing read diagnostics on `loadCandidateReviewQueue` | Same reporter observes `load_sourcing_run_review_facets` (the executor keys on the `select private.<name>(` prefix)                                                                 | Runbook cutover note                                                                                |

### Invariants

- A row offers Approve/Reject only when `row.review.reviewable` is true, and
  the command stays the authority: every refusal code is rendered, none is
  bypassed.
- A stored decision is never covered by a control; `row.review.decision !== null`
  always wins the cell.
- `skipped` is never written by anything this ticket adds; it reads as
  undecided in counts, in the filter and in "Also in".
- No navigation after a decision; `router.refresh()` reconciles.

### Failure and degraded behavior

- Facet read throws or refuses → `review.status = "unavailable"`, every
  `row.review = null`, the warning alert shows, the table still renders.
- Action `conflict` → per-row destructive alert naming the stored decision
  (`existingDecision`), controls removed for that row until refresh.
- Action `superseded` → per-row alert with the "Go to the newest run" link.
- Action `unavailable` → per-row alert and "Retry same request" with the same
  key and frozen request.
- Action `forbidden` / `invalid` → per-row alert; key regenerated.

## Delivery graph

```text
Phase A (database + packages) ──► Phase B (web + browser specs) ──► checkpoint ──► push ──► PR
```

| ID  | Outcome                                                                                                                         | Commits | Checkpoint gate                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------- |
| A   | Migration, pgTAP 185, floor copies, contracts, application port, database adapter and wiring                                    | 1–3     | `pnpm db:test`, `pnpm --filter @provena/database test`, `pnpm --filter @provena/application test`, `pnpm typecheck` |
| B   | Split modules, URL keys, data loader, actions, controls, dialog, table, shell, en.json, unit/component tests, five e2e rewrites | 4–9     | `pnpm check`, `pnpm check:database:core`, `pnpm local:setup`, the five specs                                        |

## Files

### Create

| Path                                                                                              | Purpose                                                                 |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `supabase/migrations/20261009000000_sourcing_review_facets.sql`                                   | The read, the overload, the wrapper, grants, comments, revision row     |
| `supabase/tests/185_sourcing_review_facets.test.sql`                                              | pgTAP                                                                   |
| `packages/application/src/sourcing-review-facets.ts`                                              | Types, port, use case                                                   |
| `packages/application/test/sourcing-review-facets.test.ts`                                        | Use-case delegation test                                                |
| `packages/database/src/sourcing-review-facets-repository.ts`                                      | Exact-key adapter                                                       |
| `packages/database/test/sourcing-review-facets-repository.test.ts`                                | Adapter test                                                            |
| `apps/web/src/features/roles/candidate-decision-actions.ts` (+ `.test.ts`)                        | Row-scoped Approve / Reject Server Actions                              |
| `apps/web/src/features/roles/candidate-decision-action-state.ts`                                  | The action state union, importable by client code without `server-only` |
| `apps/web/src/features/roles/components/sourcing/candidate-decision-controls.tsx` (+ `.test.tsx`) | Shared controls and badge                                               |
| `apps/web/src/features/roles/components/sourcing/results-table.tsx` (+ `.test.tsx`)               | `ResultsTable`, `ResultsEmptyCard`                                      |
| `apps/web/src/features/roles/components/sourcing/results-filters.tsx` (+ `.test.tsx`)             | `ResultsFilters`, `hasActiveResultsFilters`                             |
| `apps/web/src/features/roles/components/sourcing/results-pagination.tsx`                          | `ResultsPagination`                                                     |
| `apps/web/src/features/roles/components/sourcing/results-band-tabs.tsx`                           | `ResultsBandTabs`                                                       |
| `apps/web/src/features/roles/components/sourcing/results-evidence.tsx` (+ `.test.tsx`)            | Evidence text helpers, `WhyChips`, `AlsoInStatus`                       |
| `apps/web/src/features/roles/components/sourcing/results-test-fixtures.ts`                        | The row/run/facet fixtures the results component tests share            |

### Change

`supabase/tests/01_foundations_structure.test.sql`, `02_foundations_privileges.test.sql`,
`63_sending_day_authorization_runtime.test.sql`, `184_sourcing_results_also_in.test.sql`
(floor literals only); `packages/database/src/schema-compatibility.ts` (+ `test/schema-compatibility.test.ts`);
`scripts/database/provision-hosted-database.ts` (+ `.test.ts`); `.github/workflows/deploy-staging.yml`;
`scripts/infrastructure/staging-deployment-workflow.test.ts`; `AGENTS.md` (floor line only);
`docs/SUPABASE_IMPLEMENTATION.md`; `docs/OPERATIONS_RUNBOOKS.md`; `docs/DATABASE_ARCHITECTURE.md`
(one sentence in the function inventory); `packages/contracts/src/sourcing-run.ts` (+ `index.ts`);
`packages/application/src/sourcing-run.ts`, `packages/application/src/index.ts`;
`packages/database/src/sourcing-run-repository.ts` (+ test), `client.ts`, `index.ts`;
`apps/web/src/features/roles/sourcing-results-view-model.ts` (+ test), `sourcing-results-data.ts` (+ test);
`apps/web/src/features/roles/components/sourcing/sourcing-results.tsx` (+ test);
`apps/web/src/features/roles/components/candidate-rejection-dialog.tsx`;
`apps/web/src/features/roles/components/review-screen.tsx` (+ test, minimal);
`apps/web/src/lib/auth/route-authorization-policy.test.ts`; `apps/web/messages/en.json`;
`apps/web/e2e/sourcing-fixture.ts`, `sourcing-run.spec.ts`, `sourcing-activation.spec.ts`,
`sourcing-activation-journey.spec.ts`, `sourcing-lineage.spec.ts`, `sourcing-pagination.spec.ts`;
`docs/plans/candidate-review-revamp.md` (progress log).

### Rename

`apps/web/src/features/roles/candidate-review-view-model.ts` → `candidate-profile-view-model.ts`
and its test, with `git mv`; importer `review-screen.tsx` updated. Exports
(`formatCandidateReviewDate`, `orderCandidateReviewHistory`) keep their names.

### Delete

Nothing. (PRO-332 and PRO-333 delete.)

## 1. Database contract

### 1.1 Migration `supabase/migrations/20261009000000_sourcing_review_facets.sql`

Follow `20261008010000_sourcing_results_also_in.sql` byte for byte in its
frame: `begin; set local lock_timeout = '5s'; set local statement_timeout = '60s';
set role provena_migrator; set search_path = '';` … `reset search_path; reset role; commit;`.
Header comment: PRO-329 (P1), what the read is for, why the floor moves (the
web row reader checks the page row keys exactly and the web adapter calls
the 12-arg overload).

#### 1.1.1 `private.load_sourcing_run_review_facets`

```sql
create function private.load_sourcing_run_review_facets(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[],
  p_include_profiles boolean
)
returns table (outcome text, run_json jsonb, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$ … $function$;
```

Body, in order:

1. `if p_result_ids is null or p_include_profiles is null or pg_catalog.cardinality(p_result_ids) > 100 then return query select 'invalid_request'::text, null::jsonb, null::jsonb; return; end if;`
2. Active-pair check exactly as `load_candidate_review_queue` (members `id`,
   `auth_user_id`, `status = 'active'`) → `actor_forbidden`, nulls.
3. Role under an active Company exactly as the queue → `role_not_found`.
4. `select sr.* into run_record from app.sourcing_runs sr where sr.id = p_run_id and sr.role_id = p_role_id and sr.source = 'crust_search'::app.run_source;` → `run_not_found` when null.
5. Load `role_record` (`app.roles`) and `brain_record` (`app.role_brains` by `role_id`, may be null).
6. `superseded := exists (select 1 from app.sourcing_runs child where child.parent_run_id = run_record.id and child.status = 'completed'::app.run_status);`
7. `select * into coverage_record from private.sourcing_run_evaluation_coverage(run_record.id);`
   `run_finished := run_record.status = 'completed'::app.run_status and coverage_record.missing_count = 0 and not coverage_record.inconsistent_evidence;`
8. `role_active := role_record.status = 'active'::app.role_status;`
   `brain_approved := brain_record.id is not null and brain_record.current_version_id is not null and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id;`
9. Counts, one `classified` CTE over every `app.sourcing_run_results rr where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id`, left-joining `app.candidacies ca on ca.id = rr.candidacy_id and ca.role_id = rr.role_id and ca.person_id = rr.person_id`, with
   `actionable := coalesce(rr.eligibility = 'eligible' and rr.review_disposition in ('pending','skipped') and ca.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state and private.find_person_suppression(role_record.company_id, rr.person_id) is null, false)`:
   - `undecided_count := count(*) filter (where actionable)`
   - `approved_count := count(*) filter (where review_disposition = 'approved')`
   - `rejected_count := count(*) filter (where review_disposition = 'rejected')`
   - `unavailable_count := count(*) filter (where review_disposition not in ('approved','rejected') and not actionable)`
   - `ready_count := count(distinct candidacy_id) filter (where candidacy_id is not null and exists (select 1 from app.candidacies c where c.id = classified.candidacy_id and c.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state))`
10. `reasons_json` exactly as `load_candidate_review_detail` builds
    `rejectionReasons` (`standardCatalogVersion` 1, the five codes in that
    order, `brainVersionId` = `brain_record.current_version_id` when
    `brain_approved` else null, `brain` = the current version's
    `anti_pattern` items `{itemId, stableKey, text}` ordered by `ordinal, id`
    when `brain_approved` else `'[]'`).
11. `return query select 'loaded'::text, jsonb_build_object('runId', run_record.id, 'runSuperseded', superseded, 'roleActive', role_active, 'roleBrainApproved', brain_approved, 'undecidedCount', undecided_count, 'approvedCount', approved_count, 'rejectedCount', rejected_count, 'unavailableCount', unavailable_count, 'readyCount', ready_count, 'rejectionReasons', reasons_json), null::jsonb;`
12. One row per requested id that belongs to the run, in the order of
    `(match_rank, id)` (ids not in the run are omitted, never refused):

```sql
return query
select 'loaded'::text, null::jsonb,
  pg_catalog.jsonb_build_object(
    'resultId', rr.id,
    'candidacyId', rr.candidacy_id,
    'profileSnapshotId', rr.profile_snapshot_id,
    'strategyVersionId', rr.strategy_version_id,
    'candidacyLockVersion', ca.lock_version::text,
    'reviewDisposition', rr.review_disposition,
    'reviewable', reason.value is null,
    'unavailableReason', reason.value,
    'decision', case when terminal.id is null then null else pg_catalog.jsonb_build_object(
      'action', terminal.action,
      'actorMemberId', terminal.actor_member_id,
      'actorDisplayName', actor.display_name,
      'occurredAt', terminal.occurred_at,
      'feedback', case when fe.id is null then null else pg_catalog.jsonb_build_object(
        'sourceKind', fe.structured_feedback_json->>'sourceKind',
        'sourceText', fe.structured_feedback_json->>'sourceText',
        'note', fe.structured_feedback_json->>'note') end) end)
  || case when p_include_profiles then pg_catalog.jsonb_build_object(
      'profileSchemaVersion', ps.profile_schema_version,
      'profile', ps.profile_json) else '{}'::jsonb end
from app.sourcing_run_results rr
join app.person_profile_snapshots ps on ps.id = rr.profile_snapshot_id and ps.person_id = rr.person_id
left join app.candidacies ca on ca.id = rr.candidacy_id and ca.role_id = rr.role_id and ca.person_id = rr.person_id
left join lateral (select ra.* from app.review_actions ra where ra.sourcing_run_result_id = rr.id and ra.action in ('approve','reject') limit 1) terminal on true
left join app.members actor on actor.id = terminal.actor_member_id
left join app.feedback_events fe on fe.id = terminal.feedback_event_id and fe.candidacy_id = terminal.candidacy_id
cross join lateral (select case
  when terminal.id is not null or rr.review_disposition in ('approved','rejected') then 'already_decided'
  when superseded then 'run_superseded'
  when not role_active then 'role_inactive'
  when not brain_approved then 'role_brain_not_approved'
  when not run_finished or (rr.eligibility = 'eligible' and not private.sourcing_run_result_evaluation_complete(rr.id)) then 'candidate_changed'
  when rr.eligibility <> 'eligible' then 'ineligible'
  when ca.id is null or ca.current_pipeline_state is distinct from 'surfaced'::app.candidate_pipeline_state then 'candidate_changed'
  when private.find_person_suppression(role_record.company_id, rr.person_id) is not null then 'suppressed'
  else null end value) reason
where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
  and rr.id = any (p_result_ids)
order by rr.match_rank, rr.id;
```

Notes: `review_disposition` is already `pending|approved|rejected|skipped|not_reviewable`
by check constraint; `occurred_at` serializes as an ISO string with offset
(the adapter reads it with the same `readJsonTimestamp` rule the results
reader uses). An empty `p_result_ids` returns the run row only.

Grants and comment:

```sql
revoke all privileges on function private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean) to provena_web;
comment on function private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean) is
  'PRO-329. One run''s review facets for a page of result ids (at most 100): run-level counts, Role/Brain/supersession flags and rejection reasons once, then per row the fence operands, reviewability with its closed reason, the stored decision with actor name and feedback, and, only when asked, the raw saved profile. Active-Member-pair checked; web only; reads nothing a Member cannot already open on the review route.';
```

#### 1.1.2 `private.load_sourcing_run_results_filtered_page` 12-arg overload

Create the 12-arg function by copying the 11-arg body from
`20261008010000_sourcing_results_also_in.sql:29-306` with exactly these
changes:

- Signature: `(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_page integer, p_page_size integer, p_company text, p_tier text, p_score text, p_band text, p_strategy_id uuid, p_review text)`; same return table, `STABLE SECURITY DEFINER SET search_path TO ''`.
- Validation block gains `or p_review is null or p_review not in ('all','undecided','approved','rejected')` (same `22023` exception; keep the band/tier mutual-exclusion refusal).
- `base` CTE selects `rr.review_disposition` beside `rr.exclusion_reason`.
- `filtered` CTE gains, after the band predicate:
  ```sql
  and (p_review = 'all'
    or (p_review = 'undecided' and b.review_disposition in ('pending','skipped'))
    or (p_review = 'approved' and b.review_disposition = 'approved')
    or (p_review = 'rejected' and b.review_disposition = 'rejected'))
  ```
- Row JSON keys are unchanged (`resultRowKeys` does not move).

Then replace the 11-arg function with a wrapper:

```sql
create or replace function private.load_sourcing_run_results_filtered_page(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid,
  p_page integer, p_page_size integer, p_company text, p_tier text, p_score text,
  p_band text, p_strategy_id uuid)
returns table(outcome text, run_json jsonb, rows_json jsonb, pagination_json jsonb, company_options_json jsonb)
language sql stable security definer set search_path = ''
as $function$
  select * from private.load_sourcing_run_results_filtered_page(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_page, p_page_size,
    p_company, p_tier, p_score, p_band, p_strategy_id, 'all');
$function$;
```

Grants: revoke-all / grant-to-`provena_web` on the 12-arg signature; the
11-arg signature keeps its existing grant (`create or replace` preserves it —
pgTAP 184's privilege check proves it). Comments on both (the 12-arg carries
the PRO-326/327 comment text plus "PRO-329: `p_review` narrows by review
disposition before pagination; `undecided` is pending or skipped (D4)"; the
11-arg says it pins `p_review = 'all'`).

#### 1.1.3 Revision

```sql
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261009000000', '20261009000000', null);
```

### 1.2 pgTAP `supabase/tests/185_sourcing_review_facets.test.sql`

Structure after `184_*` (plan count first, `set local role` switches,
`\gset` variables, temp helpers). Fixture ids use the `…0001850x` block.

Fixture (as `provena_migrator` after `insert into auth.users`):
Member A `…018511` / auth `…018501`, `display_name 'Facet Reviewer'`; Company
`…018521`; active Role `…018531` (`time_zone 'UTC'`); Role Brain `…018541`
with version `…018551` (`human_edit`, `schema_version 1`), one
`role_brain_items` row `…018552` (`stable_key 'moves_too_often'`, section
`anti_pattern`, `display_text 'Moves too often for this team'`, ordinal 0,
`origin_kind 'human_authored'`, `created_by_member_id` A), `current_version_id`
= `latest_approved_version_id` = `…018551`; strategy `…018561` (`title 'Facet thread'`)
with version `…018571` (filters as 184); run 1 through
`private.request_sourcing_run(A, auth, role, version, null, 100, null, 'facets-run-1', gen_random_uuid(), null, null, null, current_date, strategy)`,
`claim_sourcing_run`, `persist_sourcing_run_chunk` with six people
(`facets-p1`…`facets-p6`, profileJson `schemaVersion 2` plus
`fullName`/`currentCompanyName 'Ramp'`), `complete_sourcing_run(job, token, 6, 6, null)`.
Capture each row's `id`, `candidacy_id`, `profile_snapshot_id`, `person_id`
by `provider_rank` into `r1..r6`, `c1..c6`, `p1..p6`, `person5`.

As `provena_web` (member A): approve `r1` (`approve_reviewed_candidate`, lock
0, `'pending'`, key `…018581`); reject `r2` with the 18-argument call shaped
exactly as `157_candidate_rejection.test.sql:82-85`
(`…, 0, 'pending', key …018582, gen_random_uuid(), 'standard', 'too_senior', 1, null, null, 'Note 185'`);
skip `r3` with the 12-argument `skip_reviewed_candidate` call shaped as
`158_candidate_review_skip_resume.test.sql:81-84` (key `…018583`). As migrator: insert a
`company_suppressions` row for `person5` (as 158 does); set `c6`
`current_pipeline_state = 'published'`.

Run 2 (thread `…018561`, `'facets-run-2'`): persist `facets-p1` (duplicate
of run 1's person) and `facets-p7` (new), complete with `(2, 1, null)`.
Capture run 2's rows `d1` (duplicate) and `d7`.

Assertions (`select plan(N)` with the final count):

1. revision row `20261009000000` / `20261009000000` / `release_sha is null`.
2. `has_function('private','load_sourcing_run_review_facets', array['uuid','uuid','uuid','uuid','uuid[]','boolean'])`.
3. `function_privs_are(… 'provena_web', array['EXECUTE'])`; 4. `… 'provena_worker', array[]::text[]`; 5. `… 'authenticated', array[]::text[]`.
4. `has_function('private','load_sourcing_run_results_filtered_page', array['uuid','uuid','uuid','uuid','integer','integer','text','text','text','text','uuid','text'])`; 7. its web EXECUTE; 8. the 11-arg signature still has web EXECUTE.
5. Wrong auth user → `actor_forbidden`, both json null.
6. Unknown role → `role_not_found`.
7. Unknown run / run of another role → `run_not_found`.
8. 101 ids (`(select array_agg(pg_catalog.gen_random_uuid()) from pg_catalog.generate_series(1, 101))`) → `invalid_request`, both json null.
9. Empty array → exactly one row, `run_json` not null, `row_json` null.
10. Run 1, all six ids: seven rows (one run row + six row rows), row order by `match_rank`.
11. `run_json` counts: `undecidedCount` 2 (r3 skipped, r4 pending), `approvedCount` 1, `rejectedCount` 1, `unavailableCount` 2 (r5 suppressed, r6 candidate changed), `readyCount` 1 — and equal to `load_candidate_review_queue`'s `pendingCount + skippedCount`, `approvedCount`, `rejectedCount`, `unavailableCount`, `readyCount` for the same run (read the queue with `(A, auth, role, run1, null, 'pending', null)` and compare each).
12. `run_json` flags: `runSuperseded false`, `roleActive true`, `roleBrainApproved true`.
13. `rejectionReasons`: `standardCatalogVersion 1`, five standard codes in order, `brainVersionId = …018551`, `brain = [{itemId …018552, stableKey moves_too_often, text 'Moves too often for this team'}]`.
14. r1: `reviewable false`, `unavailableReason 'already_decided'`, `decision.action 'approve'`, `decision.actorMemberId` A, `decision.actorDisplayName 'Facet Reviewer'`, `decision.feedback` null, `decision.occurredAt` not null.
15. r2: `already_decided`, `decision.action 'reject'`, `feedback.sourceKind 'standard'`, `feedback.sourceText 'Too senior'`, `feedback.note 'Note 185'`.
16. r3: `reviewable true`, `reviewDisposition 'skipped'`, `unavailableReason` null, `decision` null, `candidacyLockVersion '0'`.
17. r4: `reviewable true`, `reviewDisposition 'pending'`, `candidacyId = c4`, `profileSnapshotId = p4`, `strategyVersionId = …018571`.
18. r5: `reviewable false`, `suppressed`.
19. r6: `reviewable false`, `candidate_changed`.
20. Keys of a row without profiles are exactly `{candidacyId,candidacyLockVersion,decision,profileSnapshotId,resultId,reviewDisposition,reviewable,strategyVersionId,unavailableReason}` (compare `(select array_agg(k order by k) from jsonb_object_keys(row_json) k)`).
21. With `p_include_profiles = true` for r4: keys gain exactly `profile` and `profileSchemaVersion`; `profileSchemaVersion = 2`; `profile->>'fullName' = 'Person facets-p4'`.
22. With `p_include_profiles = false`, no row carries `profile`.
23. An id from run 2 (d7) requested against run 1 is omitted: requesting `array[r4, d7]` returns one row row.
24. Run 2's duplicate row d1: `reviewable false`, `ineligible`, `candidacyId` null, `decision` null.
25. Run 2's d7: `reviewable true`.
26. Decision filter on the 12-arg page: run 1, `p_review 'undecided'` → `pagination_json->>'totalCount' = '2'` and provider ranks `{3,4}`; `'approved'` → `{1}`; `'rejected'` → `{2}`; `'all'` → 6 rows.
27. `p_review 'bogus'` → `throws_ok` with `22023`.
28. The 11-arg wrapper on run 1 returns the same `rows_json` as the 12-arg call with `'all'` (`is(a, b)`).
29. Role set `archived` (migrator): r4 reads `role_inactive`; `run_json->>'roleActive' = 'false'`; restore.
30. Brain `latest_approved_version_id = null`: r4 reads `role_brain_not_approved`, `rejectionReasons.brainVersionId` null and `brain = '[]'`; restore.
31. Superseded: as migrator `update app.sourcing_runs set parent_run_id = run1, lineage_kind = 'rescore', lineage_root_run_id = run1 where id = run2`; run 1 read: `runSuperseded true`, r4 `run_superseded`, r1 still `already_decided` with its decision intact, counts unchanged.
32. Evaluating run: as migrator `update app.sourcing_runs set status = 'evaluating' where id = run2` (after resetting the lineage columns to null); run 2 read: d7 `candidate_changed`; restore `completed`.

Finish with `select * from finish(); rollback;` as the suite's siblings do.

### 1.3 Schema-floor copies (every one; search `20261008010000` must afterwards match only historical migration text, the PRO-327 doc paragraphs and old plan files)

| File                                                                 | Edit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/database/src/schema-compatibility.ts`                      | `MAX_SCHEMA_REVISION`, `MINIMUM_RUNTIME_SCHEMA_REVISION`, `WEB_MIN_SCHEMA_REVISION`, `WORKER_MIN_SCHEMA_REVISION` → `"20261009000000"`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `packages/database/test/schema-compatibility.test.ts:185-197`        | Add a comment paragraph for `20261009000000` (review facets + 12-arg reader, floor follows because the web adapter calls the overload) and change the four `toBe` literals.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `scripts/database/provision-hosted-database.ts`                      | In `isReviewedSlackContractBridge`: `toCurrent`/`toMinimum` literals → `20261009000000`; append `["20261009000000", "20261009000000"]` to its `boundaries`. In `verifyHostedReleaseCompatibility`: the `slackContractBridge` `checkedHead`/`checkedFloor` literals → `20261009000000`.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `scripts/database/provision-hosted-database.test.ts`                 | Append an inventory entry `{ filename: "20261009000000_sourcing_review_facets.sql", name: "sourcing_review_facets", statements: ["select 290"], version: "20261009000000" }`; append `["20261009000000","20261009000000"]` to the accepted boundary list and `["20261009000000","20261008010000"]` to the rejected list; update any literal that pins the bridge target to `20261008010000`.                                                                                                                                                                                                                                                                                                                                               |
| `.github/workflows/deploy-staging.yml:526-527,626-629`               | `TARGET_SCHEMA_HEAD` / `TARGET_SCHEMA_MINIMUM_RUNTIME` tests and the `.schemaRevision` / `.minimumRuntimeSchemaRevision` / `.runtimeMaximumSchemaRevision` jq literals → `20261009000000` (leave the `20261004050000` and `20261001020000` blocks alone).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `scripts/infrastructure/staging-deployment-workflow.test.ts:824-825` | The two `TARGET_SCHEMA_*` strings → `20261009000000`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `supabase/tests/01_foundations_structure.test.sql:230-233`           | `"count": 290`, both revisions → `20261009000000`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `supabase/tests/02_foundations_privileges.test.sql`                  | Every `'20261008010000'` (eight) → `'20261009000000'`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql:8-9`   | Literal → `20261009000000`; append ", and the sourcing review facets migration" to the message.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `supabase/tests/184_sourcing_results_also_in.test.sql:15-16`         | **No edit.** Its assertion checks that the `20261008010000` revision row exists with its own minimum, which stays true; it does not assert the head. Confirm it still passes under `pnpm db:test`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `AGENTS.md:1443`                                                     | "`20261008010000` (the results row reader checks its keys exactly)" → "`20261009000000` (the results row reader checks its keys exactly and the web adapter calls the 12-argument results overload)". No other `AGENTS.md` prose.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `docs/SUPABASE_IMPLEMENTATION.md:1757-1771`                          | After the PRO-327 paragraph add: "PRO-329 then adds `20261009000000`, the review facets: `private.load_sourcing_run_review_facets` (page-scoped review state, decision and optional raw profile; web only) and a 12-argument `load_sourcing_run_results_filtered_page` overload whose `p_review` narrows by review disposition before pagination, the 11-argument signature staying as a wrapper pinned to `all`. The web adapter calls the overload, so the head and every floor follow it." Update the head/floor paragraph to `20261009000000`, "289 … reach 289" → 290, and the bridge boundary "up to `20261009000000`". In **Protected database commands** add the bullet "Web-only `private.load_sourcing_run_review_facets(...)`". |
| `docs/OPERATIONS_RUNBOOKS.md` (after the PRO-327 paragraph at ~1211) | "Migration `20261009000000` (PRO-329) adds the review facets read and the 12-argument results overload and moves the head and floors so a web build that would call the 11-argument reader with the new query cannot overlap it. It needs the same maintenance cutover. To roll back, revert the web code and ship a forward migration dropping `private.load_sourcing_run_review_facets` and the 12-argument overload and recreating the 11-argument body from `20261008010000`; no data was written by this migration."                                                                                                                                                                                                                  |
| `docs/DATABASE_ARCHITECTURE.md:1543`                                 | After "`load_unfinished_candidate_review_runs` names each run's thread." add "PRO-329 adds `load_sourcing_run_review_facets` and a `p_review` overload of `load_sourcing_run_results_filtered_page`."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## 2. `@provena/contracts`

`packages/contracts/src/sourcing-run.ts`, beside the band filter (line ~195):

```ts
export const sourcingResultsReviewFilters = [
  "all",
  "undecided",
  "approved",
  "rejected",
] as const;
export const sourcingResultsReviewFilterSchema = z.enum(
  sourcingResultsReviewFilters,
);
export type SourcingResultsReviewFilter = z.infer<
  typeof sourcingResultsReviewFilterSchema
>;
```

Export all three from `packages/contracts/src/index.ts` beside
`sourcingResultsBandFilters` (lines 457, 458, 480).

## 3. `@provena/application`

### 3.1 `packages/application/src/sourcing-review-facets.ts` (new)

```ts
import type { CandidateReviewStandardReasonCode } from "@provena/domain";
import {
  decodeCandidateReviewProfile,
  type CandidateReviewActor,
  type CandidateReviewProfile,
} from "./candidate-review.ts";

export const sourcingReviewFacetsMaximumResultIds = 100;

export const sourcingReviewUnavailableReasons = [
  "already_decided",
  "role_inactive",
  "role_brain_not_approved",
  "ineligible",
  "candidate_changed",
  "suppressed",
  "run_superseded",
] as const;
export type SourcingReviewUnavailableReason =
  (typeof sourcingReviewUnavailableReasons)[number];

export const sourcingReviewDispositions = [
  "pending",
  "approved",
  "rejected",
  "skipped",
  "not_reviewable",
] as const;
export type SourcingReviewDisposition =
  (typeof sourcingReviewDispositions)[number];

export type SourcingReviewFacetsCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    runId: string;
    resultIds: readonly string[];
    includeProfiles: boolean;
  }>;

export type SourcingReviewFacetsDecision = Readonly<{
  action: "approve" | "reject";
  actorMemberId: string;
  actorDisplayName: string | null;
  occurredAt: Date;
  feedback: Readonly<{
    sourceKind: "standard" | "brain" | "custom";
    sourceText: string;
    note: string | null;
  }> | null;
}>;

export type SourcingReviewFacetsProfile =
  | Readonly<{
      status: "loaded";
      schemaVersion: number;
      profile: CandidateReviewProfile;
    }>
  | Readonly<{ status: "unsupported_profile" }>;

export type SourcingReviewFacetsRow = Readonly<{
  resultId: string;
  candidacyId: string | null;
  profileSnapshotId: string;
  strategyVersionId: string;
  candidacyLockVersion: string | null;
  reviewDisposition: SourcingReviewDisposition;
  reviewable: boolean;
  unavailableReason: SourcingReviewUnavailableReason | null;
  decision: SourcingReviewFacetsDecision | null;
  /** Null when the command did not ask for profiles. */
  profile: SourcingReviewFacetsProfile | null;
}>;

export type SourcingReviewFacetsRejectionReasons = Readonly<{
  standardCatalogVersion: number;
  standards: readonly CandidateReviewStandardReasonCode[];
  brainVersionId: string | null;
  brain: readonly Readonly<{
    itemId: string;
    stableKey: string;
    text: string;
  }>[];
}>;

export type SourcingReviewFacetsRun = Readonly<{
  runId: string;
  runSuperseded: boolean;
  roleActive: boolean;
  roleBrainApproved: boolean;
  undecidedCount: number;
  approvedCount: number;
  rejectedCount: number;
  unavailableCount: number;
  readyCount: number;
  rejectionReasons: SourcingReviewFacetsRejectionReasons;
}>;

export type SourcingReviewFacetsOutcome =
  | Readonly<{
      outcome: "loaded";
      run: SourcingReviewFacetsRun;
      rows: readonly SourcingReviewFacetsRow[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "invalid_request";
    }>;

export interface SourcingReviewFacetsPort {
  loadSourcingRunReviewFacets(
    command: SourcingReviewFacetsCommand,
  ): Promise<SourcingReviewFacetsOutcome>;
}

export const loadSourcingRunReviewFacets = (
  port: SourcingReviewFacetsPort,
  command: SourcingReviewFacetsCommand,
) => port.loadSourcingRunReviewFacets(command);
```

`decodeCandidateReviewProfile` is re-exported from this module too
(`export { decodeCandidateReviewProfile }`) so the database adapter and
PRO-331 import the decoder from the facets module, not from
`candidate-review.ts` (which PRO-333 trims). Export everything from
`packages/application/src/index.ts` beside the `candidate-review.ts` block
(line ~1901).

`packages/application/src/sourcing-run.ts`: `SourcingRunResultsPageCommand`
gains `review?: SourcingResultsReviewFilter` (import the type from contracts;
doc comment: "PRO-329: Decision filter, applied in SQL before pagination;
defaults to `all` for a caller that predates it").

Test `packages/application/test/sourcing-review-facets.test.ts`: the use case
delegates the exact command to the port and returns its outcome unchanged
(two cases: loaded, refusal), following `candidate-review.test.ts`'s style if
one exists, else a minimal `vi.fn()` port.

## 4. `@provena/database`

### 4.1 `packages/database/src/sourcing-review-facets-repository.ts` (new)

Export `SourcingReviewFacetsQueryExecutor` (same shape as
`CandidateReviewQueryExecutor`) and
`createSourcingReviewFacetsRepository(execute, createError = () => new Error("Sourcing review facets database unavailable.")): SourcingReviewFacetsPort`.

Behaviour:

- Validate before any SQL: every id (actor pair, role, run, each result id)
  matches the canonical UUID pattern, `resultIds.length <= 100`,
  `includeProfiles` is boolean. Malformed → `Object.freeze({ outcome: "invalid_request" })`
  without executing.
- Query:
  ```ts
  await execute`select outcome, run_json as "runJson", row_json as "rowJson"
    from private.load_sourcing_run_review_facets(${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
      ${command.roleId}::uuid, ${command.runId}::uuid, ${command.resultIds}::uuid[], ${command.includeProfiles}::boolean)`;
  ```
- Rows must have exactly the keys `outcome, runJson, rowJson` (reuse the
  `exactRows` shape: write a local `exactRows` like `sourcing-run-repository.ts:68`;
  the database package does not share helpers across repositories today, so
  copy the three small readers (`isRecord`, `readUuid`, `readJsonTimestamp`)
  locally with the same bodies).
- First row: `outcome` in the refusal set `{actor_forbidden, role_not_found, run_not_found, invalid_request}`
  with both json null → return `{ outcome }`. Otherwise `outcome === "loaded"`,
  `runJson` has exactly the keys `[approvedCount, readyCount, rejectedCount, rejectionReasons, roleActive, roleBrainApproved, runId, runSuperseded, unavailableCount, undecidedCount]`
  (`runFacetKeys`), `rowJson === null`; every later row `outcome === "loaded"`,
  `runJson === null`, `rowJson` has exactly `rowFacetKeys = [candidacyId, candidacyLockVersion, decision, profileSnapshotId, resultId, reviewDisposition, reviewable, strategyVersionId, unavailableReason]`
  when `!includeProfiles`, or those plus `profile, profileSchemaVersion` when
  `includeProfiles`. Anything else throws `createError()`.
- Run reading: counts are safe non-negative integers; flags booleans; `runId`
  equals `command.runId` (case-insensitive); `rejectionReasons` exact keys
  `[brain, brainVersionId, standardCatalogVersion, standards]`, `standards`
  an array of strings validated against `candidateReviewStandardReasonCodes`
  from `@provena/domain` (the database package already imports
  `candidatePipelineStates` from there), `brain` entries with exact keys
  `[itemId, stableKey, text]`.
- Row reading: `reviewDisposition` in the closed set; `unavailableReason`
  null or in the closed set, and `reviewable === (unavailableReason === null)`;
  `candidacyLockVersion` null or a decimal string (`/^(0|[1-9]\d*)$/`);
  `decision` null or exact keys `[action, actorDisplayName, actorMemberId, feedback, occurredAt]`
  with `action` in `{approve, reject}`, `occurredAt` through `readJsonTimestamp`,
  `feedback` null or exact keys `[note, sourceKind, sourceText]`,
  `sourceKind` in `{standard, brain, custom}`; a `reject` decision with
  `feedback === null` is accepted (the data model allows it; the UI reads
  "Rejected" alone).
- Profile: when `includeProfiles`, `profileSchemaVersion` a safe integer;
  `decodeCandidateReviewProfile(version, rowJson.profile)` null →
  `{ status: "unsupported_profile" }`, else `{ status: "loaded", schemaVersion, profile }`.
  When `!includeProfiles`, `profile: null`.
- Any thrown error (including the executor's) → `throw createError()`; raw
  errors never leak.

Export `createSourcingReviewFacetsRepository` and `SourcingReviewFacetsQueryExecutor`
from `packages/database/src/index.ts` beside the candidate-review export.

### 4.2 `packages/database/src/client.ts`

- Import the creator; after `candidateReview` (line ~701) create
  `const sourcingReviewFacets = createSourcingReviewFacetsRepository(executeMemberAccessQuery, () => new RuntimeDatabaseError());`.
- Add `SourcingReviewFacetsPort` to the `Database` interface's `extends` list
  (beside `CandidateReviewPort`, line ~344) and to the type import list.
- Add the delegation beside `loadCandidateReviewQueue` (line ~3323):
  ```ts
  loadSourcingRunReviewFacets: async (...arguments_: Parameters<SourcingReviewFacetsPort["loadSourcingRunReviewFacets"]>) => {
    if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
    return sourcingReviewFacets.loadSourcingRunReviewFacets(...arguments_);
  },
  ```

### 4.3 `packages/database/src/sourcing-run-repository.ts`

In `loadSourcingRunResultsPage` (line ~1767): add
`!["all","undecided","approved","rejected"].includes(command.review ?? "all")`
to the validation disjunction (→ `role_not_found`, as every other malformed
filter does); pass `${command.review ?? "all"}::pg_catalog.text` as the
twelfth argument after `${identifiers[3]}::pg_catalog.uuid`.

### 4.4 Tests

- `packages/database/test/sourcing-review-facets-repository.test.ts`, style of
  `candidate-review-repository.test.ts` (`vi.fn<Executor>().mockResolvedValue(rows)`):
  1. maps the run row and three row rows (reviewable pending, decided approve
     with actor name, decided reject with feedback) into the outcome, with
     `occurredAt` as a `Date`; asserts the SQL template's first chunk contains
     `private.load_sourcing_run_review_facets(` and the array argument is the
     exact `resultIds` array;
  2. decodes a v2 profile when `includeProfiles` and returns
     `unsupported_profile` for `profileSchemaVersion: 99`;
  3. refuses 101 ids and a malformed id before executing (`execute` not
     called, outcome `invalid_request`);
  4. returns each SQL refusal unchanged;
  5. throws the safe error for an extra key on a row, a row carrying `profile`
     when profiles were not requested, `reviewable` disagreeing with
     `unavailableReason`, an unknown `unavailableReason`, and an executor
     rejection — asserting the message is the safe one.
- `packages/database/test/sourcing-run-repository.test.ts`
  (`loadSourcingRunResultsPage` block): assert the executed template has
  twelve `${}` slots, the twelfth is `"all"` by default and `"undecided"` when
  `command.review = "undecided"`; a `review: "bogus"` command answers
  `role_not_found` without executing (cast through `unknown` as the existing
  malformed-filter cases do).
- `packages/database/test/schema-compatibility.test.ts`: literals (§1.3).

## 5. Web

### 5.1 `apps/web/src/features/roles/sourcing-results-view-model.ts`

- `sourcingResultsQueryKeys` gains `"resultsReview"` and `"resultsView"`
  (append after `"resultsBefore"`); the signature keys follow automatically.
- `SourcingResultsPageQuery` gains
  `review: SourcingResultsReviewFilter;` (doc: PRO-329 D7, default `all`) and
  `view: SourcingResultsViewMode;` where
  `export type SourcingResultsViewMode = "table" | "cards";` (doc: PRO-329 D6,
  URL only, rendered by PRO-331).
- `parseSourcingResultsPage`: `review` = raw in `{undecided, approved, rejected}`
  else `"all"`; `view` = raw `"cards"` ? `"cards"` : `"table"`.
- `sourcingResultsHref`: `if (state.review !== "all") params.set("resultsReview", state.review); if (state.view !== "table") params.set("resultsView", state.view);`
  after the band line.
- New exported types:
  ```ts
  export type SourcingResultsDecisionView = Readonly<{
    action: "approve" | "reject";
    actorMemberId: string;
    actorDisplayName: string | null;
    occurredAt: string;
    reasonText: string | null;
    note: string | null;
  }>;
  export type SourcingResultsProfileView = SourcingReviewFacetsProfile; // re-export shape (import type from @provena/application)
  export type SourcingResultsReviewRowView = Readonly<{
    resultId: string;
    candidacyId: string | null;
    profileSnapshotId: string;
    strategyVersionId: string;
    candidacyLockVersion: string | null;
    reviewDisposition: SourcingReviewDisposition;
    reviewable: boolean;
    unavailableReason: SourcingReviewUnavailableReason | null;
    decision: SourcingResultsDecisionView | null;
    profile: SourcingResultsProfileView | null;
  }>;
  export type SourcingResultsReviewRunView = Readonly<{
    runId: string;
    runSuperseded: boolean;
    roleActive: boolean;
    roleBrainApproved: boolean;
    undecidedCount: number;
    approvedCount: number;
    rejectedCount: number;
    unavailableCount: number;
    readyCount: number;
    rejectionReasons: SourcingReviewFacetsRejectionReasons;
  }>;
  export function toSourcingResultsReviewRunView(
    run: SourcingReviewFacetsRun,
  ): SourcingResultsReviewRunView;
  export function toSourcingResultsReviewRowView(
    row: SourcingReviewFacetsRow,
  ): SourcingResultsReviewRowView;
  ```
  `toSourcingResultsReviewRowView` maps `decision` to
  `{ action, actorMemberId, actorDisplayName, occurredAt: occurredAt.toISOString(), reasonText: feedback?.sourceText ?? null, note: feedback?.note ?? null }`.
- `SourcingResultsRowView` gains `review: SourcingResultsReviewRowView | null;`
  (doc: P-3). `toSourcingResultsView(result, facets: ReadonlyMap<string, SourcingReviewFacetsRow> | null = null)`
  sets `review: facets?.get(row.resultId) === undefined ? null : toSourcingResultsReviewRowView(…)`.
- Test additions (`sourcing-results-view-model.test.ts`): `resultsReview`
  parses the three values and ignores `all`/junk; `resultsView=cards` parses
  and `resultsView=grid` reads `table`; `sourcingResultsHref` emits
  `resultsReview` and `resultsView` only when non-default and round-trips
  `?resultsView=cards&resultsReview=undecided` through parse → href; the
  signature changes when either key changes; `toSourcingResultsView` attaches
  the facet to the matching row and `null` to an unmatched one; the decision
  mapper turns `occurredAt` into ISO and splits feedback into
  `reasonText`/`note`. Update the existing `query` fixtures to carry
  `review: "all", view: "table"`.

### 5.2 `apps/web/src/features/roles/sourcing-results-data.ts`

- `SourcingResultsData` ready branch: replace `review?: CandidateReviewQueueOutcome | null`
  with `review: Readonly<{ status: "ready"; run: SourcingResultsReviewRunView }> | Readonly<{ status: "unavailable" }>;`.
- Pass `review: page.review` in `command`.
- After the checklist reband, in place of the `loadCandidateReviewQueue` call:
  ```ts
  export type SourcingResultsReviewData =
    | Readonly<{ status: "ready"; run: SourcingResultsReviewRunView }>
    | Readonly<{ status: "unavailable" }>;
  // inside loadSourcingResultsData:
  let review: SourcingResultsReviewData = Object.freeze({
    status: "unavailable",
  });
  let facets: ReadonlyMap<string, SourcingReviewFacetsRow> | null = null;
  try {
    const outcome = await loadSourcingRunReviewFacets(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
      runId: result.run.id,
      resultIds: result.rows.map((row) => row.resultId),
      includeProfiles: false,
    });
    if (outcome.outcome === "loaded") {
      review = Object.freeze({
        status: "ready",
        run: toSourcingResultsReviewRunView(outcome.run),
      });
      facets = new Map(outcome.rows.map((row) => [row.resultId, row]));
    }
  } catch {
    /* the table still renders; controls are withheld */
  }
  ```
  `SourcingResultsData`'s ready branch uses `review: SourcingResultsReviewData`.
  Keep `requirementLabels` as is (run it in `Promise.all` with the facet read).
  `view: toSourcingResultsView(result, facets)`.
- Both `no_completed_run` returns set `review: { status: "unavailable" }` (P-16).
- Test (`sourcing-results-data.test.ts`): mock `loadSourcingRunReviewFacets`
  instead of `loadCandidateReviewQueue`; assert it is called with the page's
  result ids, `includeProfiles: false` and the loaded run id (also after the
  removed-pin recovery and the checklist reband); a rejected facet promise
  leaves `status: "ready"` with `review.status === "unavailable"` and every
  `row.review === null`; a `loaded` facet attaches `row.review` by id; the page
  command carries `review: page.review`. Update `page` fixtures with
  `review: "all", view: "table"`.

### 5.3 Module split (commit 4, byte-for-byte move)

Create the five modules from `sourcing-results.tsx` with these exact exports
and no behaviour change (keep every comment with its code):

| Module                                  | Exports                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `results-evidence.tsx` (`"use client"`) | `type Translate`, `type Format`, `eligibilityText`, `AlsoInStatus`, `matchText`, `scoreText`, `matchOrScoreColumnKey`, `checklistScoreText`, `whyVerdictKey`, `whyBadgeVariant`, `whyStatusKey`, `whyDetails`, `WhyChips`, `unscoredKind`, `tierText`, `reasonText`, `monthsToYearsText`, `trajectoryText`, `tenureText` |
| `results-filters.tsx`                   | `ResultsFilters`, `hasActiveResultsFilters(query, hideTier): boolean` (the extracted `hasFilters` expression)                                                                                                                                                                                                            |
| `results-pagination.tsx`                | `ResultsPagination`                                                                                                                                                                                                                                                                                                      |
| `results-band-tabs.tsx`                 | `ResultsBandTabs`                                                                                                                                                                                                                                                                                                        |
| `results-table.tsx`                     | `ResultsTable`, `ResultsEmptyCard` (the former `EmptyCard`)                                                                                                                                                                                                                                                              |
| `sourcing-results.tsx`                  | `SourcingResults` only                                                                                                                                                                                                                                                                                                   |

Move tests with the code: `sourcing-results.test.tsx` keeps the cases that
render `SourcingResults`; the pure-text cases that can be expressed against
helpers move to `results-evidence.test.tsx` only if they already test a helper
directly (none do today — so in commit 4 the test file is unchanged and must
pass as is; commits 7–8 add the new module tests).

### 5.4 `apps/web/src/features/roles/candidate-decision-action-state.ts` (new) and `candidate-decision-actions.ts` (new)

State module (no `server-only`, following `sourcing-action-state.ts`):

```ts
export type CandidateDecisionActionErrorCode =
  | "invalid"
  | "forbidden"
  | "superseded"
  | "conflict"
  | "unavailable"
  | "reason"
  | "stale_reason"
  | "refused";
export type CandidateDecisionActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: CandidateDecisionActionErrorCode;
      existingDecision?: Readonly<{
        action: "approve" | "reject";
        reason: string | null;
      }>;
    }>
  | Readonly<{ status: "success"; decision: SourcingResultsDecisionView }>;
export const idleCandidateDecisionActionState = Object.freeze({
  status: "idle",
} as const satisfies CandidateDecisionActionState);
```

Actions module (`"use server"; import "server-only";`):

- `approveCandidateFromResultsAction(state, formData)` and
  `rejectCandidateFromResultsAction(state, formData)`.
- Exact-key validation copied from `candidate-review-actions.ts` with
  `pass` and `afterResultId` removed from `keys`, `schema`, and the three
  rejection key sets; the `pass === "pending" && afterResultId !== ""` check
  removed. `$ACTION_` keys are ignored as today.
- Same `requireActiveMember()`, `createDatabase(url, { runtime: "web" })`,
  `approveReviewedCandidate` / `rejectReviewedCandidate`, `correlationId: randomUUID()`.
- Outcome mapping identical to the old actions (`forbidden`, `superseded`,
  `conflict` + `existingDecision` via the same `existingDecision()` helper
  reading `loadCandidateReviewDetail` — copy the helper; PRO-333 will switch
  it to the facets read when it drops the detail read), `reason`,
  `stale_reason` (with `revalidatePath`), `refused`, `unavailable`.
- Success: `revalidatePath(\`/roles/${roleId}\`, "layout")`inside`try`(a
throw still returns success — the row shows the decision and the shell's`router.refresh()`reconciles), then return`{ status: "success", decision }`where`decision = { action, actorMemberId: receipt.actorMemberId, actorDisplayName: actor.displayName, occurredAt: receipt.occurredAt.toISOString(), reasonText, note }`;
for Approve `reasonText = null, note = null`; for Reject
`reasonText = reason.value.kind === "custom" ? reason.value.text : common.data.reasonText === "" ? null : …`— precisely: **custom** →`reasonText = text, note = null`; **standard** → `reasonText = standardReasonText[code]`(a local map of the five codes to the exact English the SQL snapshots: Too senior / Too junior / Wrong industry / Tenure too long / Already done this exact role),`note = trimmed note or null`; **brain** → `reasonText = null`(the server does not have the item text),`note = trimmed note or null`. The dialog overlays the brain item's text client-side (§5.6).
- **No redirect, no `next/navigation` import.** `database.close()` in `finally`.
- Register `"features/roles/candidate-decision-actions.ts"` in
  `route-authorization-policy.test.ts` between
  `"features/roles/candidate-review-actions.ts"` and `"features/roles/role-brain/diff-actions.ts"`
  (the list is sorted).
- Test `candidate-decision-actions.test.ts` (mocks as `candidate-review-actions.test.ts`
  minus `redirect`, `loadCandidateReviewQueue`): exact keys (an extra `pass`
  key is `invalid`; a missing key is `invalid`; a duplicated key is `invalid`);
  the approve command carries the nine fields plus actor pair and a UUID
  correlation id; success returns the decision from the receipt with
  `actorDisplayName` from the actor and `occurredAt` ISO; `revalidatePath`
  called with `(/roles/{id}, "layout")`; `redirect` is never imported (assert
  `vi.mock("next/navigation")` is absent by not mocking it — the module must
  load without it); each refusal maps (`actor_forbidden→forbidden`,
  `run_superseded→superseded`, `state_conflict→conflict` with
  `existingDecision` from the detail read, `role_inactive→unavailable` for
  approve and `refused` for reject, `reason_stale→stale_reason`,
  `reason_too_long→reason`); the executor throwing after save still returns
  success; a `replayed` outcome is success.

### 5.5 `candidate-decision-controls.tsx` (new, `"use client"`)

```ts
export type CandidateDecisionControlsProps = Readonly<{
  row: SourcingResultsReviewRowView;
  roleId: string;
  runId: string;
  reasons: SourcingResultsReviewRunView["rejectionReasons"];
  /** PRO-331 passes the thread so the superseded link lands on the chat. */
  threadId?: string | null;
  onDecided: (decision: SourcingResultsDecisionView) => void;
}>;
export function CandidateDecisionControls(
  props: CandidateDecisionControlsProps,
): React.ReactNode;
export function CandidateDecisionBadge({
  decision,
}: Readonly<{ decision: SourcingResultsDecisionView }>): React.ReactNode;
```

Rendering (`useTranslations("Product.Role.sourcing.results.decision")`, `useFormatter`):

- `const decided = localDecision ?? row.decision;` If `decided !== null` →
  `<CandidateDecisionBadge decision={decided} />` and nothing else.
- Else if `!row.reviewable || row.candidacyId === null || row.candidacyLockVersion === null || (row.reviewDisposition !== "pending" && row.reviewDisposition !== "skipped")` → `null`.
- Else a `div.flex.flex-wrap.items-start.gap-2`:
  - `<form action={approveAction}>` with hidden inputs `roleId, runId, resultId, candidacyId, profileSnapshotId, strategyVersionId, expectedLockVersion (= candidacyLockVersion), expectedReviewDisposition, idempotencyKey` and a `Button size="sm" type="submit" disabled={pending}` reading `t("approving")` while `isApproving` else `t("approve")`; when the state is `unavailable` the same button reads `t("retry")` and submits the form again — its hidden inputs, including the key, are unchanged, so the request is byte-identical (no frozen `FormData` ref is needed on this side; the dialog keeps its own).
  - `<CandidateRejectionDialog common={{…}} reasons={reasons} disabled={isApproving} onPending={setRejecting} onRecorded={record} triggerSize="sm" />`.
  - `useActionState` over a `safelyApprove` wrapper that catches a transport
    rejection into `{ status: "error", code: "unavailable" }` with
    `unstable_rethrow` (copy from the dialog).
  - P-5 key lifecycle; `record(decision)` sets `localDecision` and calls
    `onDecided(decision)`; the approve success state does the same via
    `useEffect`.
  - Per-row `Alert variant="destructive"` beneath the buttons when
    `state.status === "error"`: title `t("errors.title")`, description from
    `decisionErrorKey` (`as const satisfies Record<CandidateDecisionActionErrorCode, string>`)
    — `conflict` with `existingDecision` reads `errors.existingApproved` /
    `errors.existingRejected` (`{reason}`); `superseded` adds a `Link` to
    `/roles/{roleId}/sourcing?thread={threadId}` (or without the query when
    null) reading `errors.supersededLink`. A `conflict` or `superseded` error
    hides the buttons (the stored decision is shown by name in the alert; the
    shell's refresh replaces the row).
- `CandidateDecisionBadge`: `Badge variant="success"` + `t("approved")` or
  `Badge variant="destructive"` + `t("rejected")`; beneath, when
  `reasonText !== null`: `p.type-caption` with
  `note === null ? reasonText : t("reasonWithNote", { reason: reasonText, note })`;
  then `p.type-caption.text-muted-foreground` `t("byMemberOn", { name: actorDisplayName ?? t("unknownMember"), date: format.dateTime(new Date(occurredAt), "shortDate") })`.
  The whole badge block is a `div` with `role="status"` only when it came
  from `localDecision` (so the announcement happens once after a save), plain
  `div` otherwise.

Component test `candidate-decision-controls.test.tsx` (mock
`@/features/roles/candidate-decision-actions`, render with `renderWithIntl`):

1. a reviewable pending row shows Approve and Reject; clicking Approve posts
   exactly the nine fields with the mount's key; while pending the button
   reads "Approving…" and is disabled; on success the buttons are replaced by
   "Approved" + "by Synthetic Operator · 21 Sep 2026" (use a fixed
   `occurredAt`) and `onDecided` was called once with the decision;
2. a row carrying `decision` renders the badge and the reason + note and no
   buttons; a reject badge reads "Rejected";
3. `conflict` with `existingDecision: { action: "reject", reason: "Too senior" }`
   shows "This candidate was already rejected: Too senior" and no buttons;
4. `superseded` shows the link to `/roles/{roleId}/sourcing?thread={threadId}`;
5. `unavailable` keeps the key: the retry submission's `FormData` equals the
   first;
6. `forbidden` regenerates the key: the next submission's `idempotencyKey`
   differs;
7. `reviewable: false` with any reason renders nothing; a `skipped` row
   renders the buttons (D4);
8. the dialog records: mock reject success → the badge reads "Rejected" with
   the chip's text and `onDecided` fires once.

### 5.6 `candidate-rejection-dialog.tsx`

- `Common` loses `pass` and `afterResultId`.
- Imports `rejectCandidateFromResultsAction` and `CandidateDecisionActionState`
  from the new modules (the `safelyReject…` wrapper stays, typed to the new
  state).
- Props: `common`, `reasons: SourcingResultsReviewRunView["rejectionReasons"]`
  (structurally identical to `CandidateReviewDetail["rejectionReasons"]`, so
  `review-screen.tsx` still compiles), `disabled`, `onPending`,
  `onRecorded: (decision: SourcingResultsDecisionView) => void`,
  optional `triggerSize?: "sm" | "default"` (default `"default"`; the controls
  pass `"sm"`).
- Remember the chosen chip: `submitStandard` stores
  `{ kind: "standard", label: t(\`standards.${code}\`) }`in a ref,`submitBrain`stores`{ kind: "brain", label: reason.text }`, `submitCustom`stores`{ kind: "custom" }`. On `state.status === "success"`: compose
`decision = { ...state.decision, reasonText: state.decision.reasonText ?? chosen.label ?? null }`(fills the brain item text the server does not return; standard and custom
already arrive filled), call`onRecorded(decision)`, reset `note`to`""`,
and `setOpen(false)`.
- Footer button reads `t("save")`; the `saved` / `navigationUnavailable`
  success paragraph is removed from the dialog (it closes instead).
- Keep: two-click chip save, note retention on error, Cancel/Escape writing
  nothing, "Retry same request" on `unavailable` with the frozen request,
  `closeDisabled` while pending or uncertain, key regeneration after a
  definitive refusal.
- Focus: after close, Base UI's Dialog returns focus to the trigger; the
  trigger is inside the row/card, which satisfies D13/D18. Add
  `data-testid`? No — specs use roles.
- en.json: add `Product.rejection.save: "Save"`; remove `saveNext`; change
  `customDescription` to "A note is included with a quick pick. Save uses it as the full custom reason."

`review-screen.tsx` (P-13): pass `common` without `pass`/`afterResultId`;
`handleRejectionRecorded = useCallback(() => setRejectionRecorded((recorded) => recorded ?? { navigationUnavailable: false }), [])`.
`review-screen.test.tsx`: mock `@/features/roles/candidate-decision-actions`
(`rejectCandidateFromResultsAction`) in place of the old reject mock; in
"lifts confirmed saved truth" expect "Rejection recorded." and the dialog
closed; in the submission assertions drop `pass`/`afterResultId`.

### 5.7 `results-table.tsx`

Props gain `review: SourcingResultsReviewRunView | null`, `onDecided: (decision: SourcingResultsDecisionView) => void`.

- Header: after Status, `<TableHead className="min-w-44 whitespace-normal" role="columnheader" scope="col">{t("results.columns.decision")}</TableHead>`.
- Cell after Status (P-8):
  ```tsx
  <TableCell
    className="block whitespace-normal @2xl/results:table-cell"
    role="cell"
  >
    {content === null ? null : (
      <>
        <span className="sr-only @2xl/results:hidden">
          {t("results.columns.decision")}
        </span>
        {content}
      </>
    )}
  </TableCell>
  ```
  where `content` is `<CandidateDecisionControls row={row.review} roleId runId={view.run.id} reasons={review.rejectionReasons} threadId onDecided />`
  when `review !== null && row.review !== null && (row.review.decision !== null || row.review.reviewable)`, else `null`.
- `AlsoInStatus` is unchanged; the copy change for `skipped` lives in
  en.json (`results.alsoIn.decision.skipped: "Pending"`).
- Empty-state and `hasFilters` conditions use `hasActiveResultsFilters(query, isChecklist)`.

Test `results-table.test.tsx` (render `ResultsTable` directly with the
fixtures from `sourcing-results.test.tsx`, extracted into a shared
`results-test-fixtures.ts` beside the tests): controls on a reviewable row
only; the badge on a decided row; nothing in the cell for awaiting,
duplicate (`alsoIn`), suppressed, error and `reviewable: false` rows; a
`skipped` `alsoIn.decision` reads "Also in … · Pending"; `review === null`
renders no Decision content but keeps the column header.

### 5.8 `results-filters.tsx`

Add the Decision `Select` after Score, before Rows per page:
`label htmlFor="sourcing-results-review"` = `t("results.filters.decision")`;
items `[{all, t("results.filters.all")}, {undecided, t("results.filters.decisionUndecided")}, {approved, …Approved}, {rejected, …Rejected}]`;
`onValueChange={(value) => change({ review: value as SourcingResultsPageQuery["review"] })}`;
`hasActiveResultsFilters` includes `query.review !== "all"`; Clear sets
`review: "all"`. Test `results-filters.test.tsx`: the select renders with
"All" selected by default, selecting "Undecided" navigates with
`review: "undecided"` and `page: 1`, Clear appears for a review-only filter
and resets it.

### 5.9 Shell `sourcing-results.tsx`

- Remove the footer review block and the `candidateReviewHref` import.
- `reviewRun = data.status === "ready" && data.review.status === "ready" ? data.review.run : null`.
- Above the table (inside the loaded branch, before `<ResultsTable>`), when
  `data.view.run.status === "completed"`:
  - if `data.review.status === "unavailable"`: `Alert variant="warning"` with
    `CircleAlertIcon`, title `t("results.decision.unavailableTitle")`,
    description `t("results.decision.unavailableDescription")`;
  - else the Role-level banner (P-6) when applicable.
- `onDecided={() => router.refresh()}` passed to the table.
- After the table (where the old footer was), when `reviewRun !== null && data.view.run.status === "completed"`:
  ```tsx
  <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
    <p className="text-sm text-muted-foreground" role="status">
      {t("results.review.counts", { undecided, approved, rejected })}
    </p>
    <Link
      className={buttonVariants({ variant: "outline" })}
      href={`/roles/${roleId}/outreach`}
    >
      {t("results.review.outreach", { count: reviewRun.readyCount })}
    </Link>
  </div>
  ```
- Everything else (summary line, tabs, filters, scoring-repair block,
  polling, canonicalisation) unchanged.

Test updates in `sourcing-results.test.tsx`: replace the queue-based
fixtures with `review: { status: "ready", run: … }` and `row.review`; the
counts line "2 undecided · 1 approved · 1 rejected" and the Outreach link
`/roles/{id}/outreach` with "Go to Outreach · 1 Ready from this run"; the
banner for `roleActive: false` (title "Role not active", no Approve
anywhere), `roleBrainApproved: false` (link to `/roles/{id}`), and
`runSuperseded: true` (link to `/roles/{id}/sourcing?thread={threadId}`);
the unavailable alert when `review.status === "unavailable"`; `onDecided`
→ `mocks.refresh` called once after a mocked approve success (drive the
real controls with the mocked action); no counts line or alert for an
`evaluating` run; the existing cases keep passing with `review` fixtures
added.

### 5.10 `apps/web/messages/en.json`

Under `Product.Role.sourcing.results` (keep key order alphabetical within
each object as the file does elsewhere; add exactly these):

```json
"columns": { …, "decision": "Decision" },
"filters": { …, "decision": "Decision", "decisionUndecided": "Undecided", "decisionApproved": "Approved", "decisionRejected": "Rejected" },
"review": {
  "counts": "{undecided, number} undecided · {approved, number} approved · {rejected, number} rejected",
  "outreach": "Go to Outreach · {count, number} Ready from this run"
},
"decision": {
  "approve": "Approve",
  "approving": "Approving…",
  "approved": "Approved",
  "rejected": "Rejected",
  "byMemberOn": "by {name} · {date}",
  "unknownMember": "a Member",
  "reasonWithNote": "{reason} — {note}",
  "retry": "Retry same request",
  "unavailableTitle": "Review controls aren't available right now",
  "unavailableDescription": "Reload the page in a moment. The candidates are still listed below.",
  "banner": {
    "roleInactiveTitle": "Role not active",
    "roleInactive": "This Role is not active. Activate it from the Role activation card above before approving or rejecting candidates.",
    "roleBrainNotApprovedTitle": "Role Brain not approved",
    "roleBrainNotApproved": "Approve the current Role Brain before reviewing candidates.",
    "roleBrainLink": "Open the Role overview",
    "supersededTitle": "This run has newer results",
    "superseded": "A newer search already carried these candidates forward with their decisions kept.",
    "supersededLink": "Go to the newest run"
  },
  "errors": {
    "title": "Could not record the decision",
    "invalid": "The submitted decision was invalid. Reload and try again.",
    "forbidden": "Your Member access changed. Reload before continuing.",
    "conflict": "Another reviewer or workflow changed this candidate. Reload to see the stored decision.",
    "existingApproved": "This candidate was already approved.",
    "existingRejected": "This candidate was already rejected: {reason}",
    "superseded": "This run has newer results. A newer search already carried this candidate forward with its decision kept.",
    "supersededLink": "Go to the newest run",
    "unavailable": "We could not confirm whether the decision was recorded. Retry this same request to check without creating a duplicate."
  }
}
```

Remove `results.review.action`, `results.review.reviewSkipped`,
`results.review.description` and replace `results.review.counts` with the
new message. Change `results.alsoIn.decision.skipped` to `"Pending"`. Under
`Product.rejection`: add `"save": "Save"`, remove `"saveNext"`, reword
`customDescription` (§5.6).

Every added key must be rendered by a source file in this ticket
(`catalog-usage.test.ts`). The row alert in the controls can only show the
Approve action's error codes — `invalid`, `forbidden`, `superseded`,
`conflict` (with `existingApproved` / `existingRejected`) and `unavailable`;
a Reject error is shown inside the dialog with `Product.rejection.errors.*`
and the dialog cannot close while an error is pending. So `decision.errors`
has exactly the keys `title, invalid, forbidden, conflict, existingApproved,
existingRejected, superseded, supersededLink, unavailable`, and the controls'
`decisionErrorKey` map is typed
`Record<Exclude<CandidateDecisionActionErrorCode, "reason" | "stale_reason" | "refused">, string>`.

### 5.11 Accessibility, phone width, dark mode

- All controls are real `button`s in DOM order; the Approve form and the
  dialog trigger have visible labels; no keyboard shortcuts.
- The badge word is text; `success`/`destructive` colours are supplementary;
  the reason and caption are `type-caption`.
- Narrow widths: the Decision cell follows the existing `block @2xl/results:table-cell`
  pattern with its sr-only label (P-8); the controls wrap (`flex-wrap`) so
  Approve and Reject stack at 320px without horizontal overflow.
- Dark mode via tokens only (`bg-success/10 text-success` etc. come from
  `Badge`/`Alert` variants); no literal colours.
- The dialog traps focus and returns it to the Reject trigger of the same
  row on close.
- Inspect at 320px and in dark mode in the browser lane
  (`sourcing-run.spec.ts` already attaches 320px screenshots and axe scans
  after a decision; keep those attachments on the table).

## 6. Browser specs

Common replacements: `review` constant usages that referenced
`Product.Role.review` are replaced by `sourcing.results.decision` /
`sourcing.results.review`; the `"Review · N remaining"` link is replaced by
the counts line text; approve from the row is
`page.getByRole("row", { name: /Candidate 1/u }).getByRole("button", { name: "Approve" })`
(at desktop widths; at phone widths use `page.getByRole("button", { name: "Approve" }).first()`
within the row located by `getByText`). Route interception for dropped
responses moves from `**/roles/**/review**` to `**/roles/**/sourcing**`.

Add to `apps/web/e2e/sourcing-fixture.ts`:

```ts
/** PRO-329 (P-15): a second active Member decides a row through the real
 * protected command while the browser's Member still sees the controls. */
export async function decideSourcingResultAsAnotherMember(
  roleId: string,
  fullName: string,
  action: "approve",
): Promise<Readonly<{ actorMemberId: string; displayName: string }>>;
```

It inserts (once per call, fresh ids) an `auth.users` row and an active
`app.members` row with `display_name 'Second Reviewer'` exactly as
`authenticated-test.ts:405-430` does, reads the row's `id, candidacy_id,
profile_snapshot_id, strategy_version_id, sourcing_run_id` and the candidacy
`lock_version` by `fullName`, and calls
`private.approve_reviewed_candidate(member, auth, role, run, result, candidacy, snapshot, version, lock, 'pending', gen_random_uuid(), gen_random_uuid())`
with `set local role provena_web`, failing unless the outcome is `approved`.

### 6.1 `sourcing-run.spec.ts`

- "approves a persisted result and reloads its stored Ready decision":
  expect the counts line "2 undecided · 0 approved · 0 rejected"; click
  Approve in Candidate 1's row; expect that row's "Approved" badge and
  "by Synthetic Operator · {today shortDate}" (match `/by Synthetic Operator ·/u`);
  `expect(page).toHaveURL(/\/sourcing/u)` (no navigation); footprint +1;
  reload → badge persists and counts read "1 undecided · 1 approved · 0 rejected";
  keep the Outreach selector check; approve Candidate 2 and expect
  "0 undecided · 2 approved · 0 rejected" and no Approve button on the page;
  keep the 320px overflow check, screenshot and axe scan.
- "exhausted scoring stays incomplete…": replace the `"Review · 2 remaining"`
  absence assertion with `expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0)`;
  after repair, expect Approve enabled in the first row (replacing the
  `/review` click and heading focus).
- "hands reviewed candidates to an explicit subset publication…" (the
  55-candidate journey): no `/review` navigation; on the Sourcing tab the
  counts line reads "55 undecided · 0 approved · 0 rejected"; delete the
  photo assertions and the `images.example.test` route stub from this test
  (the table shows no photo; PRO-331 proves the photo on the card, and
  `review-screen.test.tsx` still covers the photo until PRO-332); dropped-response
  approve: route `**/roles/**/sourcing**`, click Approve on Worker Candidate
  001, expect the row alert `decision.errors.unavailable`, footprint
  `reviewActions: 1`, click "Retry same request", expect the badge; unroute;
  approve 002; reject 003 via the dialog's `Too senior` chip with a dropped
  response (`rejection.errors.unavailable`, footprint `rejected: 1`, then
  `rejection.retry` → dialog closes, row reads "Rejected" + "Too senior");
  **delete the Skip loop** — rows 004…055 stay undecided; expect the counts
  line "52 undecided · 2 approved · 1 rejected"; the "Go to Outreach · 2 Ready
  from this run" link replaces the finish-screen handoff (keep the 320px
  overflow check on the Sourcing tab); the rest of the Publish journey is
  unchanged except: `reviewResults` expectations use `pending` for 004 and
  055 (not `skipped`), the "52 skipped" filters become
  `disposition === "pending"` with the same 52 names, and the final back
  navigation lands on the Sourcing tab reading "Go to Outreach · 1 Ready from
  this run" after reload.
- "rejects persisted results with quick-pick and custom reasons…": open
  Reject on Candidate 1's row; picker screenshot and 320px axe scan as today;
  Cancel writes nothing; reject Candidate 1 with `Too senior` → row reads
  "Rejected" and "Too senior", footprint +1; reject Candidate 2 with the
  custom text via `rejection.save` → row reads the custom text; reload →
  both persist; no Approve/Reject buttons remain; screenshot.
- Two Members on one row (new test, "shows the other Member's stored decision
  when two Members decide one row"): settle two rows; open the Sourcing tab;
  `await decideSourcingResultAsAnotherMember(roleId, "Candidate 1", "approve")`;
  click Approve on Candidate 1 → expect `decision.errors.existingApproved`
  in that row and no buttons there; reload → the row reads "Approved" with
  "by Second Reviewer"; footprint `reviewActions: 1`.
- Any remaining `review.` constant from `Product.Role.review` is removed;
  `const review = …` is replaced by `const decision = sourcing.results.decision`.

### 6.2 `sourcing-activation.spec.ts`

Draft Role: on the Sourcing tab expect the banner title
`decision.banner.roleInactiveTitle` and `page.getByRole("button", { name: "Approve" })` count 0;
the counts line still reads "3 undecided · 0 approved · 0 rejected";
activate; expect the banner gone and Approve enabled in the first row;
approve 001, reject 002 (`Too senior`), **leave 003 undecided** (no Skip);
footprint `reviewResults` = approved / rejected / pending; reload → counts
"1 undecided · 1 approved · 1 rejected"; keep the 320px axe scan and
screenshots on the Sourcing tab. Remove the `Review skipped (1)` href
assertion.

### 6.3 `sourcing-activation-journey.spec.ts`

Same shape as 6.2 for the created Role: after the worker settles, expect
Approve enabled in the first row (320px and desktop axe scans and screenshots
on the Sourcing tab), approve 001, reject 002, 003 stays undecided
(`pending`), footprint and activation assertions unchanged otherwise; remove
the finish heading and `Review skipped` assertions.

### 6.4 `sourcing-lineage.spec.ts`

Replace `"Review · 100 remaining"` with the counts line
"100 undecided · 0 approved · 0 rejected"; approve "Match Person 1" from
its row (wait for the POST to `/sourcing`); after the continuation, expect
"159 undecided · 1 approved · 0 rejected" and that the row for Match Person
1 on the child run reads "Approved" (carried decision) with no buttons.

### 6.5 `sourcing-pagination.spec.ts`

Replace both `"Review · 124 remaining"` assertions with the counts line
"124 undecided · 0 approved · 0 rejected"; add: select Decision = "Undecided"
(`getByRole("combobox", { name: "Decision" })`, option "Undecided"), expect
the URL to carry `resultsReview=undecided`, page 2 link to keep it, and
Clear filters to remove it; approve one candidate on page 1 under Decision =
Undecided and expect that candidate to leave the page only after the row
first shows "Approved" (assert the badge, then after `router.refresh()`
settles expect the name absent and "123 undecided · 1 approved · 0 rejected").

## 7. Ordered steps and commits

Commit footer on every commit: a blank line then `Refs: PRO-329`. No
`Co-Authored-By` or other attribution trailer. Stage explicit paths.

| #   | Phase | Work                                                                                                                                                                                                                                                                                                                                                                                                                   | Commit message                                                               |
| --- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | A     | §1.1 migration, §1.2 pgTAP 185, §1.3 every floor copy and doc line. Run `pnpm db:test` (needs a fresh local stack: `pnpm local:setup` first, see §8).                                                                                                                                                                                                                                                                  | `feat(database): add the sourcing review facets read and decision filter`    |
| 2   | A     | §2 contracts, §3 application module, exports, test.                                                                                                                                                                                                                                                                                                                                                                    | `feat(application): add the sourcing review facets port and decision filter` |
| 3   | A     | §4 adapter, client wiring, index export, results repository twelfth argument, tests. **Checkpoint A** (§8).                                                                                                                                                                                                                                                                                                            | `feat(database): adapt the review facets read and pass the decision filter`  |
| 4   | B     | §5.3 split, byte for byte; `sourcing-results.test.tsx` unchanged and green.                                                                                                                                                                                                                                                                                                                                            | `refactor(web): split the sourcing results table into named modules`         |
| 5   | B     | §5.1 view-model and test.                                                                                                                                                                                                                                                                                                                                                                                              | `feat(web): parse the review and view keys on the sourcing results url`      |
| 6   | B     | §5.2 data loader and test.                                                                                                                                                                                                                                                                                                                                                                                             | `feat(web): read review facets beside the sourcing results page`             |
| 7   | B     | §5.4 actions + state + test + policy registration; §5.5 controls + test; §5.6 dialog, review-screen minimal edit, its test; `git mv` of the profile view-model and importer; only the en.json keys these files render: `Product.rejection.save` (+ remove `saveNext`, reword `customDescription`) and `decision.{approve,approving,approved,rejected,byMemberOn,unknownMember,reasonWithNote,retry,errors.*}`.         | `feat(web): add row-scoped approve and reject actions and controls`          |
| 8   | B     | §5.7 table, §5.8 filters, §5.9 shell, the remaining en.json changes (`columns.decision`, `filters.decision*`, `review.counts`/`review.outreach`, `decision.unavailableTitle`/`unavailableDescription`, `decision.banner.*`, `alsoIn.decision.skipped`, the three `review.*` removals), `results-test-fixtures.ts`, all component tests. `pnpm --filter @provena/web test` and `pnpm --filter @provena/web lint` green. | `feat(web): approve and reject candidates from the sourcing results table`   |
| 9   | B     | §6 fixture helper and five spec rewrites. **Checkpoint B** (§8).                                                                                                                                                                                                                                                                                                                                                       | `test(web): review candidates inline in the sourcing browser specs`          |
| 10  | B     | Progress-log rows in `docs/plans/candidate-review-revamp.md` and in this plan, with the validation evidence table filled from the real runs; Prettier on both files.                                                                                                                                                                                                                                                   | `docs(plans): record the pro-329 foundation evidence`                        |

If `pnpm format:check` touches a file in steps 1–9, run `pnpm format` and
amend that step's commit before moving on.

## 8. Validation gates

Local Supabase is machine-wide and one-at-a-time. Before Phase A's database
work, make sure no other worktree's stack is running:

```sh
docker ps --format '{{.Names}}' | grep '^supabase_db_'      # shows supabase_db_provena-os-<hash>
npx supabase stop --project-id provena-os-<hash>            # for any stack that is not this worktree's
```

Then, in this worktree, in this order:

1. **Narrow, during steps 1–3**
   - `pnpm local:setup` (provisions the local stack and logins; required before `db:test`)
   - `pnpm db:test` — the whole pgTAP suite including `185_*`, `01/02/63/184`
   - `pnpm --filter @provena/contracts test`, `pnpm --filter @provena/application test`, `pnpm --filter @provena/database test`
   - `pnpm typecheck`
2. **Checkpoint A (after step 3)**: `pnpm check` must pass (format, lint,
   typecheck, unit tests, both test builds). Fix before Phase B.
3. **Narrow, during steps 4–9**
   - `pnpm --filter @provena/web test -- sourcing-results` (and the new test files by name)
   - `pnpm --filter @provena/web lint`
4. **Checkpoint B (after step 9)**
   - `pnpm check`
   - `pnpm check:database:core` (resets local data; runs `local:setup`, `db:test`, the candidate-review concurrency drill, drift)
   - `pnpm local:setup` (again — the core check leaves state the browser lane must not see)
   - `pnpm build:test` then the five specs on the production config:
     `pnpm --filter @provena/web exec playwright test e2e/sourcing-run.spec.ts e2e/sourcing-activation.spec.ts e2e/sourcing-activation-journey.spec.ts e2e/sourcing-lineage.spec.ts e2e/sourcing-pagination.spec.ts`
     (the root `pnpm test:e2e` runs every config and takes much longer; run it once at the end if time allows, after `pnpm local:setup`).
   - Open the Sourcing tab in the test build at 320px and in dark mode and
     inspect the Decision column, the dialog and the banner; record what was
     inspected in the progress log.
5. Record exact commands and results in **Validation evidence**. Never claim
   a check passed that was not run.

`pnpm db:test` and `pnpm test:e2e` refuse a database with an active Member;
`pnpm local:setup` restores the expected state after either the core check
or a manual login.

## 9. Documentation and observability

- Floor lines and the function inventory (§1.3). No boundary prose in
  `AGENTS.md`/`README.md` (PRO-332 owns it).
- The facet read is observed by the existing sourcing read reporter through
  the executor's `select private.<name>(` prefix; no new telemetry.
- Progress log entries in both plans (step 10).

## 10. Risk, rollout, and rollback

- Risk: the floor move needs the maintenance cutover before a hosted apply;
  nothing in this ticket activates a hosted environment.
- Rollout: merge to `main`; PRO-331/332/333 branch after the merge commit.
- Rollback: revert the web commits; a forward migration drops
  `private.load_sourcing_run_review_facets` and the 12-arg overload,
  recreates the 11-arg body from `20261008010000`, and restores the previous
  floor. No data is written by the migration, so rollback loses nothing.

## 11. Frozen contracts for PRO-331 / PRO-332 / PRO-333

What the parallel tickets may rely on exactly as written here; nothing else
in this ticket's files is a contract.

**Database**

- `private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean) returns table(outcome text, run_json jsonb, row_json jsonb)`, web only, at most 100 ids, keys as in §1.1.1; with `p_include_profiles = true` each row additionally carries `profileSchemaVersion` and raw `profile`.
- `private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)` with `p_review in ('all','undecided','approved','rejected')`; the 11-arg signature is a wrapper pinned to `all`; row keys unchanged.
- Schema head and all floors `20261009000000`; PRO-333's migration is `20261010000000` and moves them again; PRO-331 and PRO-332 carry no migration and never touch a floor copy.
- pgTAP `185_sourcing_review_facets.test.sql` exists; PRO-333 adds `186_*` and rewrites 156–159/178/183/184.

**Packages**

- `@provena/contracts`: `sourcingResultsReviewFilters`, `sourcingResultsReviewFilterSchema`, `SourcingResultsReviewFilter`.
- `@provena/application` (`sourcing-review-facets.ts`): `SourcingReviewFacetsPort`, `loadSourcingRunReviewFacets`, `SourcingReviewFacetsCommand`, `SourcingReviewFacetsOutcome`, `SourcingReviewFacetsRun`, `SourcingReviewFacetsRow`, `SourcingReviewFacetsDecision`, `SourcingReviewFacetsProfile`, `SourcingReviewFacetsRejectionReasons`, `SourcingReviewUnavailableReason`, `SourcingReviewDisposition`, `sourcingReviewFacetsMaximumResultIds`, and the re-exported `decodeCandidateReviewProfile`. `SourcingRunResultsPageCommand.review?`. **PRO-333 must keep** `decodeCandidateReviewProfile`, `CandidateReviewProfile`, `CandidateReviewPosition`, `CandidateReviewSchool`, `CandidateReviewCollectionEvidence`, `CandidateReviewActor` and the Approve/Reject/unfinished-runs members of `candidate-review.ts`; it removes only the Skip command and the queue/detail port methods and types.
- `@provena/database`: `createSourcingReviewFacetsRepository`, `SourcingReviewFacetsQueryExecutor`; `Database` implements `SourcingReviewFacetsPort` (web runtime only). The new actions module's `existingDecision()` helper still calls `loadCandidateReviewDetail`; PRO-333 replaces that one call with the facets read when it drops the detail port.

**Web**

- `sourcing-results-view-model.ts` is frozen: `sourcingResultsQueryKeys` includes `resultsReview` and `resultsView`; `SourcingResultsPageQuery.review` / `.view`; `SourcingResultsViewMode`; `SourcingResultsRowView.review: SourcingResultsReviewRowView | null`; `SourcingResultsReviewRowView.profile: SourcingResultsProfileView | null` (always `null` from this ticket's loader); `SourcingResultsReviewRunView`; `SourcingResultsDecisionView`; `toSourcingResultsView(result, facets)`, `toSourcingResultsReviewRunView`, `toSourcingResultsReviewRowView`; `sourcingResultsHref` emits both keys when non-default. PRO-331 reads `query.view`; PRO-332's unfinished list links with `resultsReview=undecided`.
- `sourcing-results-data.ts` (PRO-331 owns it afterwards): `SourcingResultsData.review: { status: "ready"; run } | { status: "unavailable" }`; the facet read is called once per page with `includeProfiles: false`; PRO-331 switches it to `includeProfiles: query.view === "cards"` and maps `row.profile` through `toSourcingResultsReviewRowView` (which already carries `profile`).
- `sourcing-results.tsx` shell (PRO-331 owns it afterwards) renders `ResultsTable` inside the loaded branch; PRO-331 branches on `query.view` there and shares tabs, filters, counts line, banner, alert and pagination.
- Frozen modules PRO-331 imports and never edits: `results-table.tsx` (`ResultsTable`, `ResultsEmptyCard`), `results-filters.tsx` (`ResultsFilters`, `hasActiveResultsFilters`), `results-pagination.tsx`, `results-band-tabs.tsx`, `results-evidence.tsx` (every export in §5.3), `candidate-decision-controls.tsx` (`CandidateDecisionControls` with props `{ row, roleId, runId, reasons, threadId?, onDecided }`, `CandidateDecisionBadge`), `candidate-rejection-dialog.tsx` (`common` without `pass`/`afterResultId`, `onRecorded(decision)`, `triggerSize`), `candidate-decision-actions.ts`, `candidate-decision-action-state.ts`, `candidate-profile-view-model.ts` (`formatCandidateReviewDate`, `orderCandidateReviewHistory`).
- en.json: `Product.Role.sourcing.results.{columns.decision, filters.decision*, review.{counts,outreach}, decision.*}` and `Product.rejection.save` exist; `results.review.{action,reviewSkipped,description}` and `Product.rejection.saveNext` are gone; `results.alsoIn.decision.skipped` reads "Pending". PRO-331 adds `results.view.*` and `candidateCard.*`; PRO-332 deletes `Product.Role.review.*` and `Product.rejection.navigationUnavailable`.
- `route-authorization-policy.test.ts` lists `features/roles/candidate-decision-actions.ts`; PRO-332 removes `features/roles/candidate-review-actions.ts` from it.
- Browser lane: `decideSourcingResultAsAnotherMember` in `sourcing-fixture.ts`; the five rewritten specs assert the counts line, the Decision column and the dialog; `candidate-review.spec.ts` is untouched here and deleted by PRO-332.

### Corrections after implementation

Where the code differs from the text above, the code is the contract:

- **No explicit `router.refresh()`.** The Approve and Reject actions call
  `revalidatePath("/roles/{id}", "layout")`, and the action response carries the
  refreshed tree, so the counts line, the Decision filter and the row all update
  from it. An extra `router.refresh()` repeated that round trip and, when a later
  request failed while that refresh was still streaming, left the Reject dialog on
  "Saving rejection…" until reload (reproduced in the lost-response journey, and
  gone without it). The shell therefore passes no `onDecided`, and PRO-331 must
  not add one. `onDecided` is optional on `CandidateDecisionControls` and
  `ResultsTable` and fires once with the stored decision.
- **A decided row leaves an Undecided page with its confirmation.** The refreshed
  tree arrives in the same commit as the local decision, so under Decision =
  Undecided the badge is not observable first; the spec asserts the counts and the
  absence of the row instead.
- **`ResultsTable` renders the empty state or the table only.** The summary line,
  band tabs, filters, banner or alert, and pagination moved into the shell inside
  the `@container/results` wrapper, so a second presentation shares them. Its props
  are `{ query, roleId, t, threadId, view, requirementLabels, review, onDecided? }`.
- **Carried rows read the Candidacy's decision.** `load_sourcing_run_review_facets`
  finds a row's terminal action on its own result, or, for a row whose disposition
  is approved or rejected, on the same Candidacy (a continuation's carried row is
  a different result decided on its parent). pgTAP 185 covers it.
- **Decision = Undecided filters by stored disposition** (pending or skipped), so a
  suppressed or moved-on row still shows under it; the counts line's "undecided"
  keeps the queue read's narrower "actionable" meaning. pgTAP 185 asserts four
  rows (ranks 3 to 6), not two.
- **`results-evidence.tsx` looks messages up through tables of full keys**
  (`eligibilityKeys`, `alsoInDecisionKeys`, `tierUnscoredKeys`, `reasonUnscoredKeys`,
  `trajectoryLabelKeys`) rather than template literals, because the catalogue-usage
  check attributes a message to the file that calls `useTranslations`.
- Added beyond the file list: `apps/web/e2e/sourcing-review-locators.ts`
  (`reviewCountsLine`, `candidateRow`), a `loadSourcingRunReviewFacets` mock in the
  two `api/ready/route.test.ts` files, a dark-mode phone-width case in
  `sourcing-run.spec.ts`, and a two-line change to `candidate-review.spec.ts`
  (it now enters review through the unfinished-reviews list, because the results
  footer link it clicked is gone).
- `pnpm --filter @provena/web typecheck` runs `next typegen`, which regenerates the
  typed message keys; a bare `tsc` reports new keys as missing until it has run.
- **`existingDecision()` moved to the facets read in PRO-332**, not PRO-333:
  PRO-333 must not touch `apps/web`, and PRO-332's handoff grep needs the web
  app free of `loadCandidateReviewDetail`. The readiness route tests in both
  apps still name `loadCandidateReviewQueue`, `loadCandidateReviewDetail` and
  `skipReviewedCandidate` because their stubs `satisfies Database`; PRO-333
  removes those members together with the port.

## 12. Validation evidence

| Scope      | Command or evidence                                                                               | Result                                                                                                                                                                                                                                                                | SHA/date     | Owner       |
| ---------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ----------- |
| Narrow     | `pnpm db:test`                                                                                    | Passed before the carried-decision change: 147 files, 7,088 tests. Re-run inside `check:database:core` on the final head: passed.                                                                                                                                     | `2026-10-08` | Implementer |
| Narrow     | `pnpm --filter @provena/database test`, `pnpm --filter @provena/application test`                 | Passed (database 2,460 tests; application 3,083; contracts 502).                                                                                                                                                                                                      | `2026-10-08` | Implementer |
| Narrow     | `pnpm --filter @provena/web test`, `pnpm --filter @provena/web lint`                              | Passed inside `pnpm check`.                                                                                                                                                                                                                                           | `2026-10-08` | Implementer |
| Repository | `pnpm check`                                                                                      | Passed at checkpoint A and on the final head. One unrelated `create-role-dialog.test.tsx` timeout under load on the first checkpoint-A run passed alone and on the rerun.                                                                                             | `2026-10-08` | Implementer |
| Repository | `pnpm check:database:core`                                                                        | Every step passed except the last, `test:slack-decision-concurrency`, which refuses a local database by design and runs only in GitHub CI.                                                                                                                            | `2026-10-08` | Implementer |
| Browser    | the five specs on `playwright.config.ts` after `pnpm local:setup`; 320px and dark-mode inspection | 24 passed, no retries (the five specs plus the second-Member and dark-mode cases). `candidate-review.spec.ts` and `roles-dashboard.spec.ts` passed. 320px and dark-mode screenshots of the table, a stored decision, the reason dialog and the Role banner were read. | `2026-10-08` | Implementer |
| Remote CI  | CI + Database workflows on the PR head                                                            | Planned                                                                                                                                                                                                                                                               |              | Owner       |

## 13. Open decisions

None. Every product question is answered in the parent plan (D1–D20); the
planner's own choices are P-1…P-16 above.

## 14. Progress log

| Date         | SHA         | Change or evidence                                                  | Next step                     |
| ------------ | ----------- | ------------------------------------------------------------------- | ----------------------------- |
| `2026-10-08` | `7904ff1aa` | Plan written against the verified base; no code                     | Implementer starts step 1     |
| `2026-10-08` | final head  | Steps 1-10 implemented and gated locally; corrections in section 11 | Owner pushes and opens the PR |

## 15. Completion and archive

- [x] Steps 1–10 committed in order with the listed messages.
- [x] Checkpoints A and B green; evidence recorded in §12.
- [x] §11 re-read against the final diff and corrected if anything drifted.
- [ ] Branch pushed and PR opened (by the owner's instruction only); PRO-331/332/333 branch from this branch's head.
