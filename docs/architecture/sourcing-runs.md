# Sourcing runs

A run turns an approved checklist version into scored people. The surrounding
flow is in [sourcing.md](sourcing.md). Provider adapters are in
[providers-and-integrations.md](providers-and-integrations.md).

## Run request

`runSourcingSearchAction` in `apps/web/src/features/roles/sourcing-actions.ts`
calls the door `request_sourcing_run`. A checklist run records the requested
match count, page size, credit cap in milli-credits and `pool_as_of_date`
(`packages/contracts/src/sourcing-run.ts`). The door inserts a `queued` run, a
job run and an outbox row. A partial unique index,
`sourcing_runs_one_active_crust_idx`, allows one active run per Role, enforced
under a Role row lock across threads.

## Execution

| Function                                | File                                                              | Retries and concurrency              | Notes                                                                                                                                        |
| --------------------------------------- | ----------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `execute-sourcing-run-v1` (single-shot) | `apps/workflows/src/inngest/execute-sourcing-run.ts`              | Retries 0. One per Role.             | One paid search must never run twice. An incomplete result dead-letters.                                                                     |
| `execute-sourcing-scan-v1`              | `apps/workflows/src/inngest/execute-sourcing-scan.ts`             | Crash retries only. One per Role.    | One step per page. A `waiting` pacing gate sleeps until `nextEligibleAt`, within a bounded horizon, then fails with `provider_rate_limited`. |
| `evaluate-sourcing-run-v1`              | `apps/workflows/src/inngest/evaluate-sourcing-run.ts`             | Bounded retries. One per Role.       | Judgement batches. Short-circuits on auth, credits, refusal or configuration failures.                                                       |
| `rescore-sourcing-run-v1`               | `apps/workflows/src/inngest/rescore-sourcing-run.ts`              | Database-only retries. One per Role. | Batches from stored snapshots. One job-level claim token.                                                                                    |
| `redact-filtered-profile-snapshots-v1`  | `apps/workflows/src/inngest/redact-filtered-profile-snapshots.ts` | Cron.                                | Redacts `profile_json` of snapshots only hidden rows reference, 30 days after the newest reference, unless a calibration sample retains it.  |
| `draw-sourcing-label-samples-v1`        | `apps/workflows/src/inngest/draw-sourcing-label-samples.ts`       | Cron. Concurrency 1.                 | Draws up to five rows per kind from each completed run into `app.sourcing_label_samples`. Counts-only telemetry.                             |

### Scan page mechanics

`runSourcingScanPage` in `packages/application/src/sourcing-run-scan.ts` handles
one provider page:

1. Claim the page with `claim_sourcing_run_page`.
2. Recompile the pinned spec.
3. Make one Crust person search call.
4. Normalize rows. Invalid rows are quarantined.
5. Ensure company facts within a budget.
6. Evaluate the checklist.
7. Persist in chunks with `persist_sourcing_run_chunk`.
8. Settle the page.

`app.sourcing_run_pages` has one row per `(run, page_ordinal)`. Status moves
`claimed`, `dispatched`, then `persisted`, `failed` or `ambiguous`. The row holds
cursors, credits, counts and per-requirement pass counts.

- Each paid page is fenced with `claim_provider_effect` and
  `complete_provider_effect`, key `v1|sourcing_scan_page|<page id>`. A page found
  still `dispatched` after a crash becomes `ambiguous`. The run then fails with
  `sourcing_search_outcome_unknown`, and the page is never reissued.
- The scan stops with `target_reached`, `pool_exhausted`, `credit_cap`,
  `page_cap` or `failed`.
- The page cap is defined in SQL by the newest scan page cap migration and
  mirrored by `sourcingScanPageCap` in
  `packages/application/src/sourcing-company-facts.ts`. The worker loop stops a
  few pages beyond it as a backstop.
- The credit cap is checked in `claim_sourcing_run_page`. It stops with
  `credit_cap` when people spend, company spend and the price of unreported pages
  would exceed the cap. The claim returns `remainingCreditMilli`, which the worker
  passes to `ensureCompanyFacts` as its budget after subtracting the page's search
  cost. History fetches keep a reserve for the pages still left.
- Cross-page duplicates are skipped by `persist_sourcing_run_chunk`.
- Normalization is `sourcing-run-normalizer.ts` in
  `packages/application/src/`. It builds `profileJson` field by field, so contact
  data cannot pass through.

## Company facts

Tables `app.company_facts` (key `provider_company_id`),
`app.company_headcount_history` and `app.company_funding_rounds`. Logic is in
`packages/application/src/sourcing-company-facts.ts` and
`sourcing-company-facts-selection.ts`. The repository is
`packages/database/src/company-facts-repository.ts`.

- A snapshot comes from Crust company search by id and goes stale after a
  window. History comes from company enrich and only when a tenure stint needs
  it. History is append-only.
- Snapshots are fetched only for rows whose outcome could still change, and only
  for employers the definition's quantifiers read.
- Write doors are worker only and fenced by the scan or chat job's claim token.
  Per-page company spend is recorded by `record_company_credits_used`.
- A rescore reads the cache and never fetches.

## Scoring and judgement

- Code first. `evaluateSourcingChecklist` handles requirements and bands.
  `sourcing-signal-scorer.ts` produces `match_score` and `match_rank`. Both are
  pure and take an injected as-of date.
- AI on survivors only. Survivors are stored with
  `eligibility = 'awaiting_judgement'`, code evidence and no Candidacy. The run
  moves to `evaluating`. Per batch the steps are begin, call the judge, validate
  (`packages/application/src/sourcing-judgement-validation.ts`), resolve
  (`sourcing-checklist-judgement.ts`) and settle.
- `settle_sourcing_judgement_batch` admits a survivor through
  `private.admit_checklist_survivor`, which opens the Candidacy after rechecking
  duplicates and suppression, or hides it.
- Judge adapter:
  `packages/integrations/src/sourcing-judgement/openai-sourcing-profile-judge.ts`.
  It uses no tools, `store: false`, a strict schema and no SDK retries. Verdicts
  are `met`, `partly`, `not` and `not_enough_evidence`
  (`packages/contracts/src/sourcing-profile-judgement.ts`). Profiles are
  referenced by opaque refs and stripped of identity. A requirement verdict needs
  evidence, otherwise it is `not_enough_evidence`.
- Blend: `sourcing-judgement-blend.ts` combines preference judgements with
  signals using weighted tiers.
- Durable state: `app.sourcing_judgement_batches` (bounded size and attempts,
  claim token and lease, `current_ai_run_id`), `app.strategy_criteria`,
  `app.candidate_evaluations` and `app.criterion_evaluations`. Finalization
  completes only with exact coverage. Otherwise the run fails with valid evidence
  kept, for a missing-only repair through `requestSourcingRunRescoreAction`.

## Continuation and rescore

- "Find more" (`findMoreSourcingMatchesAction`) creates a `continuation` child
  run from the stored provider cursor.
- A tuning save creates a `rescore` child run through
  `request_sourcing_checklist_rescore`. `rescore-sourcing-run-v1` re-evaluates
  from stored snapshots and cached facts at zero provider cost.
- Lineage columns on `sourcing_runs`: `parent_run_id`, `lineage_kind`,
  `lineage_root_run_id`, `pool_as_of_date`, carried-row columns. The newest run
  carries every parent row forward, including decisions. Decisions on a
  superseded run are refused with `run_superseded`.
- Candidates found by another thread appear as `eligibility = 'duplicate'` with
  `exclusion_reason = 'existing_candidacy'`.

## Candidate review and the Ready pool

- Review happens on the results table and cards in the Sourcing tab. The route
  `apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx` only redirects.
  Skip and the review queue reads were retired by
  `supabase/migrations/20261010000000_retire_candidate_review_skip.sql`. Stored
  `skipped` rows can still be decided.
- Facets come from `private.load_sourcing_run_review_facets` through
  `packages/application/src/sourcing-review-facets.ts`. Dispositions are
  `pending`, `approved`, `rejected`, `skipped`, `not_reviewable`.
- Approve and reject are in `packages/application/src/candidate-review.ts` and
  `packages/database/src/candidate-review-repository.ts`. Commands carry fence
  operands: run, result, Candidacy, snapshot, strategy version, expected lock
  version, expected disposition, idempotency key and correlation id. Reject needs
  a reason and writes a feedback event.
- Refusals: `actor_forbidden`, `run_not_finished`, `run_superseded`,
  `evidence_conflict`, `state_conflict`, `suppressed`, `idempotency_conflict`,
  `already_decided`, `role_inactive`, `role_brain_not_approved`, `ineligible`,
  `candidate_changed`.
- Approval moves the Candidacy `surfaced` to `cpl_approved`. A `cpl_approved`
  Candidacy is in the Ready pool. The publish gate in
  [outreach-and-sending.md](outreach-and-sending.md) moves it to `published`.

## Calibration samples and retention

Recruiters only label candidates that passed the code filters, so hidden rows
would never reach a label. `draw-sourcing-label-samples-v1` takes an explicit
random sample from every completed run, and redaction honours it.

- The cron calls the worker-only door `private.draw_sourcing_label_samples` on
  completed runs whose `sourcing_runs.label_samples_drawn_at` is null. The door
  locks a bounded batch with `for update skip locked`, inserts the samples,
  stamps the marker in one statement, and creates no Candidacy and no
  `sourcing_run_results` write. A replay finds the marker set and writes nothing.
  A run without samples is stamped too.
- `app.sourcing_label_samples` holds one row per sampled result, keyed
  `(sourcing_run_id, sourcing_run_result_id)`. A composite foreign key to
  `sourcing_run_results` carries role, person, profile snapshot and strategy
  version, so each sample names the exact pinned decision.
- Kinds, up to five per run each: `hidden_random` (band `hidden`),
  `near_miss_random` (eligible `near_miss`) and `match_undecided` (eligible
  `match` still `pending` or `skipped`). A row whose snapshot is already
  redacted is not sampled.
- Order is `md5(run id || ':' || result id)` then result id, so one run and one
  set of rows give one sample. `draw_seed` records the run id.
- `retain_until` is `least(drawn_at + 180 days, labelled_at + 30 days)`. The draw
  sets `drawn_at + 180 days`. The labelling door sets `labelled_at` on an
  unlabelled row and writes nothing else. The trigger
  `private.protect_sourcing_label_sample` refuses deletes, other column changes
  and a second label, and recomputes `retain_until`, which can only shrink.
- `private.redact_expired_filtered_profile_snapshots` skips a snapshot while any
  sample for it has `retain_until` after the clock it was given. Redaction
  resumes after that instant. Labels (verdicts, no profile text) are kept.

## Cost and caps

- Crust spend is tracked in milli-credits on `sourcing_chat_turns`,
  `sourcing_runs` (`credits_used_milli`, `company_credits_used_milli`) and
  `sourcing_run_pages`.
- Caps: per-turn tool caps in [sourcing-chat.md](sourcing-chat.md), the page cap,
  the credit cap with an accepted range enforced by the request door, a
  company-facts budget from remaining headroom, and the history reserve.
- One account-wide pacing gate, `app.crust_token_rate_gate`, is shared by chat
  tools, scans and company facts.

## Known gaps

- `person-enrich.ts` and `company-facts.ts` in `packages/integrations/src/crust/`
  are exported and composed nowhere in `apps/`.
- Crust sourcing has no execution flag beyond `CRUSTDATA_API_KEY`. Spend control
  relies on database gates and credit caps.
