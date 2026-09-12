# Phase 2 String AI acceptance (PRO-182, 2026-09-12)

Aggregate-only record of the Phase 2 acceptance run from
[the sourcing quality plan](../../../sourcing-quality-improvement.md#verification). It holds
no names, LinkedIn URLs, profile text, member identifiers or request IDs. It follows the
[Phase 1 note](../pro-176/phase-1-string-ai-acceptance.md).

## Environment

- The main checkout's long-lived local database, which holds the String AI Role, at
  `main` `4db380d5` (after A5-18, A5-22, A5-23, PRO-178, PRO-180 and PRO-181). Nothing was
  reset. A 0600 backup was taken first. The twelve pending migrations were applied forward
  with the repository-pinned Supabase CLI (`migration up --include-all --local`), including
  the A5-18 migrations `20260911170000`–`20260911172000` that sort before the Phase 1 head.
  No conflict occurred. The head is now `20260912140200`, and `pnpm local:health` passed.
  A5-21 (Person Enrich) merged to `main` at `d8824258` after this run started. The main
  checkout stayed at `4db380d5`, and none of the A5-21 migrations were applied.
- Activated locally:
  - generation v11 and agent v7, through `pnpm local:ai:prompts` with explicit ids and the
    reviewed hashes. This retired v9 and v5.
  - scorer prompt v4 with cost policy `openai-gpt-5.6-terra-2026-09-11-v4`, the pair A5-18
    requires. One hash-verified migration-owner transaction retired the v3 pair, activated
    v4 and confirmed the policy is ready.
  - classifier `strategy-criterion-evidence-v2`, which the A5-18 migration pins for every
    new Run. Signal policy `candidate-signals-2026-09-11-v1` is seeded active.
  - expansion and feedback review stayed at v3. The A5-13 review had no eligible input,
    so it made no AI call, and no expansion was requested.
- Stale Run 6 `6ea798f1-…` was cancelled through the product command. Close-with-failures
  answered `not_partial`.
- `A4_STRATEGY_POOL_PROBE_ENABLED=1` and `A5_RANKED_ROUTE_ENABLED=1` were set in the local
  dev process only. The signal probe, employer facts, company events and Person Enrich
  gates were off.
- Chrome did not respond, so every step used the protected application commands the
  Server Actions call, as the active Member.

## Steps and outcomes

| Step                             | Outcome                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regenerate (`prompt_superseded`) | Succeeded: Strategy v3 `eb767fee-…`, prompt v11, Filters V3, 15,078 input / 7,699 output tokens. One refinement candidate, accepted at iteration 0.                                                                                                                                                                                                                                                                                           |
| Refinement pool probes           | Route 0: 56,717. Route 1: 17,950. Route 2 was never admitted, because all five permit waits ran out (defect 1). The out-of-range route was not regenerated. No manual regeneration: the workspace offers none for a Strategy on the latest prompt, and the only out-of-range route is the ranked one.                                                                                                                                         |
| Inspect Strategy                 | Hard constraints: `current_title` excludes "Manager" and "Director", linked to one `hard_exclude` criterion. The Role Brain's anti-pattern is management only, and v11 defines that family as exactly Manager and Director, so the rule holds. There is no founder, C-level, VP or Head of exclusion; this Brain does not call for one. Routes and criteria are below.                                                                        |
| Approve, A5-13 review            | Approved. A new no-change review (0 eligible inputs) was requested and accepted.                                                                                                                                                                                                                                                                                                                                                              |
| Run request                      | The first request was refused before commit: `value_check_required` for three `person_region` values. Each free autocomplete check answered exact but returned `Retry-After` 60 s, which ends the action, so it took three Member actions (defect 4). The next request, made inside that cooldown, created Run 7 `bd517813-…`. No `account_stale`. The three route Searches ran about two minutes apart and none was stranded in `rate_wait`. |
| Run 7                            | Search: 3.000 credits, 100 returned, 1 quarantined, 99 eligible and net new. Surfacing: 0 exclusions. Signals: 99/99. Scoring: 98 succeeded and 1 failed (defect 2). Status is `partially_completed` (`scoring_incomplete`).                                                                                                                                                                                                                  |

## Routes

| Route | Kind     | Sort              | Share, limit | Boundary and title anchor                                                                        | Probe total  | Receipt `total_count` | Returned           | `retrieval_fit` |
| ----- | -------- | ----------------- | ------------ | ------------------------------------------------------------------------------------------------ | ------------ | --------------------- | ------------------ | --------------- |
| 0     | ranked   | query (no sort)   | 40, 40       | New York region; nine IC software, backend, platform and data titles                             | 56,717       | 56,643                | 40 (1 quarantined) | 39 strong       |
| 1     | filtered | `profile_updated` | 30, 30       | New Jersey region; the same nine titles                                                          | 17,950       | 17,935                | 30                 | n/a             |
| 2     | filtered | `role_started`    | 30, 30       | Connecticut region, with a relocation intent grounded in the location rule; the same nine titles | not measured | 5,586                 | 30                 | n/a             |

Cross-route duplicates: 0 (99 references, 99 distinct people).

## Metrics

Title classes use a regex over current titles and are approximate. The Phase 1 targets are
from the plan's Verification step 1 and the Phase 2 expectations from step 2.

| Metric                                           | Baseline `e8ead61d-…` | Phase 1 `6ea798f1-…`  | Phase 2 `bd517813-…`                                                                     | Target              | Result                       |
| ------------------------------------------------ | --------------------- | --------------------- | ---------------------------------------------------------------------------------------- | ------------------- | ---------------------------- |
| Tier 1 / Tier 2                                  | 0 / 0                 | not scored            | 0 / 0 (98 Tier 3)                                                                        | > 0                 | Fail: coverage caps the tier |
| Median evidence coverage                         | 0.08                  | not scored            | 0.0000 (max 0.0909)                                                                      | ≥ 0.35              | Fail                         |
| US-located                                       | 10/99                 | 100/100               | 99/99 (NY 39, NJ 30, CT 30); a New York metro city in 49/99                              | —                   | Held                         |
| US IC engineering titles                         | 5/99 IC overall       | 95/100                | 85/99 (plus 9 engineering leads)                                                         | ≥ 60%               | Pass                         |
| Founder, C-level, VP, Director or Head of titles | 76/99                 | 2/100                 | 1/99 (one VP)                                                                            | —                   | Improved                     |
| Founders penalised                               | no                    | not scored            | none retrieved                                                                           | yes                 | Not applicable               |
| Location criterion resolved                      | 1/99                  | no location criterion | `nyc_office_participation` matched 35 (all route 0), unknown 63, missed 0                | yes                 | Partial                      |
| Criteria resolvable on Search                    | —                     | 0/10 (classifier v1)  | 1/13 (classifier v2: location only; no relocation kind)                                  | —                   | Tier 1/2 still unreachable   |
| Per-route pool                                   | 7,400,151 (one pool)  | 81,145 (one route)    | 56,643 / 17,935 / 5,586                                                                  | 50–50,000 each      | Fail on ranked route 0       |
| Evaluations produced / unavailable               | 99 / 0                | 0 / 100               | 98 / 1                                                                                   | all                 | 1 failed (defect 2)          |
| Score distribution                               | —                     | —                     | 63 at 0; 7 from 50–80; 28 at 100 (all nonzero scores in route 0)                         | —                   | —                            |
| `needs_enriched_evidence`, manual review         | —                     | —                     | 35, 63                                                                                   | —                   | —                            |
| Receptivity score coverage                       | —                     | —                     | 99/99 eligible (median 30, range 0–53, 12 at or above 50)                                | every result        | Pass                         |
| Signal coverage (median)                         | —                     | —                     | 0.6667 (range 0.6111–0.6667)                                                             | —                   | Employer facts off           |
| Quadrants                                        | —                     | —                     | strong fit: 0 likely / 0 less likely; weaker fit: 12 likely / 86 less likely; 1 unscored | quadrant sort works | Pass (see sort row)          |
| Results page sorts                               | —                     | —                     | `fit`, `receptivity` and `quadrant` return distinct first-page orders (50 of 99 rows)    | differ              | Pass                         |
| Chips visible                                    | —                     | —                     | rows carry `signals` and `quadrant`; UI not viewed                                       | visible             | Not verified (no browser)    |

Signals met, out of 99: `between_jobs` 0, `recently_left` 16, `post_cliff_window` 15,
`fully_vested` 25, `big_company_fully_vested` 19, `title_stagnation` 19, `pre_cliff` 37,
`recently_started` 26, `management_drift` 1, `profile_updated_within_30d` 99 (defect 5),
`founder_of_shutdown_company` 0 (2 unknown), `employer_status_deleted` 0 (3 unknown).
Employer-fact signals and `open_to_work_retrieved` are unknown for all 99 because their gates
were off. Tenure measures are known for all 99.

Tier 1/2 is low for a structural reason, not a scoring fault. Twelve of thirteen criteria
are prose, title, seniority or company size, and none of them resolves on Search evidence.
Policy v2 caps Tier 1 at coverage 0.50 and Tier 2 at 0.35. With one resolvable positive
criterion out of eleven, the best coverage is 0.0909, so a score of 100 still ranks as
Tier 3. Person Enrich (A5-21) is the planned way to lift coverage. It merged after this run and was
not part of this measurement.

## Defects

Observed at `main` `4db380d5`.

1. **The refinement loop accepts a partly measured candidate.** `probeStrategyCandidatePools`
   in `packages/application/src/strategy-generation-refinement.ts` probes every route in one
   step. Pool probes share the Search endpoint spacing, and consecutive Search calls came
   about two minutes apart. The workflow (`apps/workflows/src/inngest/generate-strategy.ts`)
   allows five waits (5, 5, 15, 30 and 65 s). That covers only one more route, so a
   three-route candidate stays `waiting`. The loop then breaks on
   `pools.outcome !== "measured"` and persists the candidate. Route 0 (56,717, above the
   bound) was never regenerated, and route 2 was never measured. Fix: size the wait budget
   to the unmeasured routes, or keep waiting while each retry admits a new route. When the
   budget runs out, record an explicit pool-unmeasured state on the version instead of
   accepting silently.
2. **Scoring refuses inputs near the byte bound as `provider_not_configured`.**
   `packages/domain/src/sourcing-scoring.ts` trims evidence until the canonical input alone
   is at most `sourcingEvaluationInputMaximumUtf8Bytes` (64,000). It then passes
   `completeEnvelopeUtf8ByteCount` as the input plus the prompt overhead. `reviewedRequest` in
   `packages/integrations/src/sourcing/openai-candidate-scorer.ts` requires that envelope
   count to be at most the same 64,000. An input between 64,000 minus the overhead and
   64,000 therefore fails without a provider call, under a misleading code. One of 99 items
   (63,961 bytes) failed this way and left the Run `partially_completed`. Fix: trim to the
   bound minus the envelope overhead, or check each bound against its own measurement in
   the adapter, and return a distinct code such as `input_too_large`.
3. **The results summary reports one route's pool.** For this three-route Run,
   `load_sourcing_run_results_page` returns `summary.poolSize` 5,586, which is route 2's
   receipt total alone. Fix: report per-route pool totals, or label a single figure
   explicitly, for multi-route Runs.
4. **Indexed-value preflight checks one value a minute.** Every autocomplete answer
   carried `Retry-After` 60 s, and `checkStrategyIndexedValues` ends the action on any
   Retry-After. A Strategy with three indexed values needed three Member actions over three
   minutes before a Run could be requested. Fix: wait for the provider's Retry-After inside
   the action's bounded budget, or queue the remaining values durably and let the Run
   request wait on them.
5. **`profile_updated_within_30d` does not discriminate.** The signal reads
   `basic_profile.profile_updated_at`. Every result's date fell between 2026-09-09 and
   2026-09-11, which looks like the provider's refresh time rather than the candidate's own
   activity. It added its weight to all 99. Fix: confirm the field's meaning with a bounded
   canary, then publish a new signal policy version that drops or re-sources the signal.

Phase 1 defect 4 (`hard_exclude` rejected by scoring) is fixed: this Strategy's linked
`hard_exclude` criterion scored normally. PRO-180's fixes held: no `account_stale` and no
stranded `rate_wait`.

## Spend and state left

- Crustdata: 3.06 credits for this ticket (two pool probes at 0.03, then Search at 1.20,
  0.90 and 0.90), plus three free autocomplete calls. The free balance went from 317.42 to
  314.36. Every call is in the shared spend log.
- OpenAI: one Strategy generation (15,078 input / 7,699 output tokens) and 98 scoring calls
  (756,638 input / 103,429 output tokens, measured 2.801 USD). The failed item made no call.
- Run 7 is `partially_completed` with 98 evaluations, one failed work item and 99 signal
  evaluations. Run 6 is `cancelled`. The Strategy is v3 `eb767fee-…`, approved.
