# End-state String AI acceptance (PRO-183, 2026-09-13)

Aggregate-only record of the end-state acceptance run from
[the sourcing quality plan](../../../sourcing-quality-improvement.md#verification), steps 3
and 4. It holds no names, LinkedIn URLs, profile text, company names, member identifiers or
request IDs. It follows the [Phase 2 note](../pro-182/phase-2-string-ai-acceptance.md).

## Environment

- The main checkout's long-lived local database, which holds the String AI Role, fast-forwarded
  to `main` `f485f5dd` (after A5-21, A5-24, PRO-184, PRO-185, PRO-186 and PRO-187). Nothing
  was reset. A 0600 backup was taken first. The twelve pending migrations
  `20260912160000`–`20260912180000` were applied forward with the repository-pinned Supabase
  CLI (`migration up --include-all --local`) with no conflict. The head is now
  `20260912180000`, and `pnpm local:health` passed. PRO-195 (compact expansion and
  feedback-review prompts, migration `20260912200000`) merged to `main` at `3ceed1f8` after
  this run. The main checkout stayed at `f485f5dd`, and that migration was not applied.
- Activated locally:
  - generation v13 and agent v9, through `pnpm local:ai:prompts` with explicit ids after a
    preview. Template and schema hashes matched the reviewed rows. This retired v11 and v7.
  - scorer prompt v5 with cost policy `openai-gpt-5.6-terra-2026-09-12-v5`, the pair A5-21
    requires. One hash-verified migration-owner transaction retired the v4 pair, activated
    v5 and confirmed the policy is ready (thresholds 1, 176 milli-USD per attempt).
  - Already active from their migrations and left unchanged: signal policy
    `candidate-signals-2026-09-12-v2`, enrichment policy `sourcing-enrichment-2026-09-12-v1`
    (top-K 60, GitHub maximum 30). New Runs pin classifier `strategy-criterion-evidence-v3`.
  - expansion and feedback review stayed at v3. No expansion was requested, and the A5-13
    review had no eligible input, so it made no AI call.
- Gates, set in the local dev process only: `A4_STRATEGY_POOL_PROBE_ENABLED`,
  `A5_RANKED_ROUTE_ENABLED`, `A5_COMPANY_COHORT_ROUTE_ENABLED`, `A5_EMPLOYER_FACTS_ENABLED`
  and `A5_PERSON_ENRICH_ENABLED` were `1`. `A5_GITHUB_ENRICH_ENABLED` was off for budget, and
  `A5_SIGNAL_PROBE_ENABLED` was off because its 100-identity chunk proof does not exist.
- The scheduled account probe at 01:30 UTC recorded current Search, Profile and employer-facts
  admission proofs before any request.
- Phase 2 Run 7 `bd517813-…` was closed through the product's Close with failures command
  (`failed`, partial results retained). A `partially_completed` Crust Run on the same Role
  refuses top-K enrichment of a new Run as `run_active`.
- Chrome opened `127.0.0.1:3000` but showed a browser error page, so every step used the
  protected application commands the Server Actions call, as the active Member.

## Steps and outcomes

| Step               | Outcome                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regenerate (v13)   | The first job failed as `strategy_sources_invalid` after the model returned (17,151 input / 7,616 output tokens). No validation sub-code was stored (defect 4). The product Retry succeeded: Strategy v4 `1f96b6ce-…`, prompt v13, Filters V3.                                                                                                                   |
| Refinement         | Iteration 0 was accepted with three routes, and every route was probed: 56,647 (`too_broad`), 6,018 (`within_range`) and 51,528 (`too_broad`, a cohort upper bound). The iteration-1 regeneration was refused as `strategy_anti_pattern_coverage_invalid`, so iteration 0 was kept with two too-broad routes. No extra regeneration: a cohort route was present. |
| Inspect Strategy   | Nine hard `current_title` phrase exclusions: founder 1, C-level 3, VP 1, Head of 1, Manager 1, Director 1, other 1. All four Role Brain anti-patterns are covered by a `hard_exclude` and a `penalty` criterion. 13 criteria, 11 positive; 2 resolvable on Search under classifier v3 (location, seniority).                                                     |
| Approve, preflight | Approved. The indexed-value preflight checked 4 region values in one Member action in 5 s (outcome `complete`, remaining 0, no cooldown wait).                                                                                                                                                                                                                   |
| A5-13 review       | A no-change review (0 eligible inputs) against Run 7's completion revision was requested and accepted, with no AI run.                                                                                                                                                                                                                                           |
| Run request        | Run 8 `cef495c8-…` (100 rows) was created on the first request: no `account_stale`, no `value_check_required`.                                                                                                                                                                                                                                                   |
| Run 8              | Search → cohort resolution → surfacing → employer facts → signals → Stage-1 scoring → top-60 Person Enrich → Stage-2 scoring → reconciliation, in about 18 minutes. Status `completed`, 68 results.                                                                                                                                                              |

## Routes

| Route | Kind             | Sort                    | Share, limit | Probe total        | Receipt `total_count` | Returned           | `retrieval_fit` |
| ----- | ---------------- | ----------------------- | ------------ | ------------------ | --------------------- | ------------------ | --------------- |
| 0     | ranked           | query (no sort)         | 40, 40       | 56,647             | 56,537                | 40 (2 quarantined) | 38 strong       |
| 1     | filtered         | `profile_updated`       | 30, 30       | 6,018              | 6,000                 | 30                 | n/a             |
| 2     | `company_cohort` | `recently_changed_jobs` | 30, 30       | 51,528 upper bound | 0                     | 0                  | n/a             |

Route 2 is recently-left within 12 months, with six Company Brain competitor names and a
company limit of 6. Its Company Search resolved 6 companies (provider total 7, 0.18 credits),
but the person Search answered total 0 and billed nothing (defect 1).

Cross-route duplicates: 0 (68 references, 68 distinct people). The results summary lists
all three route pools and an aggregate pool of 62,537.

## Metrics

Title classes use a regex over current titles and are approximate. Location uses the stored
profile's country, region and city. Expectations are the plan's Verification steps 3 and 4
plus the PRO-183 task.

| Metric                                    | Baseline `e8ead61d-…` | Phase 1 `6ea798f1-…` | Phase 2 `bd517813-…`             | End state `cef495c8-…`                                                                       | Target                         | Result                        |
| ----------------------------------------- | --------------------- | -------------------- | -------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------- |
| Routes                                    | one pool              | one route            | 3 (ranked, 2 filtered)           | 3 (ranked, filtered, company cohort)                                                         | 2–4 incl. ranked + cohort      | Pass                          |
| Per-route pools measured                  | —                     | —                    | 2 of 3                           | 3 of 3 (56,647 / 6,018 / 51,528 upper bound)                                                 | all measured                   | Pass; 1 ranked above 50,000   |
| Cohort route returns people               | —                     | —                    | —                                | 0 (6 companies resolved)                                                                     | `between_jobs`/`recently_left` | Fail (defect 1)               |
| Results returned                          | 99                    | 100                  | 99                               | 68                                                                                           | 100                            | Fail: cohort share lost       |
| US-located                                | 10/99                 | 100/100              | 99/99                            | 68/68 (NY 40, NJ 19, CT 9); a New York metro city in 34/68                                   | —                              | Held                          |
| US IC engineering titles                  | 5/99 IC overall       | 95/100               | 85/99                            | 65/68 (60 IC, 5 staff, principal or lead engineers)                                          | ≥ 60%                          | Pass                          |
| Founder, C-level, VP, Director, Head of   | 76/99                 | 2/100                | 1/99                             | 0/68                                                                                         | —                              | Improved                      |
| Criteria resolvable on Search             | —                     | 0/10 (v1)            | 1/13 (v2)                        | 2/13 (v3: location, seniority)                                                               | ≥ 3 incl. title (PRO-186)      | Fail (defect 5)               |
| Stage 1 Tier 1 / Tier 2                   | 0 / 0                 | not scored           | 0 / 0                            | 0 / 0 (68 Tier 3)                                                                            | —                              | Expected cap                  |
| Stage 1 median coverage                   | 0.08                  | not scored           | 0.0000                           | 0.2143                                                                                       | —                              | Improved                      |
| Top-K enriched                            | —                     | —                    | —                                | 60/60 profiles loaded, 0 failures; GitHub 5 `skipped_disabled`                               | top-60                         | Pass                          |
| Stage 2 scored                            | —                     | —                    | —                                | 49/60 (11 failed, defect 3)                                                                  | all                            | Fail                          |
| Stage 2 Tier 1 / Tier 2                   | —                     | —                    | —                                | 7 / 22 (20 Tier 3)                                                                           | > 0                            | Pass                          |
| Stage 2 median coverage                   | —                     | —                    | —                                | 0.6786 (range 0.2143–0.9643)                                                                 | ≥ 0.7                          | Fail (narrow)                 |
| Prose criteria resolve                    | —                     | —                    | —                                | 10 of 10 non-Search criteria resolve in Stage 2 (253 of 490 outcomes); 0 in Stage 1          | yes                            | Pass                          |
| Employer facts loaded                     | —                     | —                    | off                              | Search tier 69/69 employers; Enrich tier 8/15 (7 stranded, defect 2)                         | ≥ 80%                          | Pass (Search); Enrich partial |
| Funding / acquisition coverage            | —                     | —                    | off                              | funding round or date 48/69; acquisition status 17/69; headcount and growth 69/69            | —                              | —                             |
| Receptivity score coverage                | —                     | —                    | 99/99                            | 68/68 (median 43, range 0–75, 20 at or above 50)                                             | every result                   | Pass                          |
| Signal coverage (median)                  | —                     | —                    | 0.6667                           | 0.8333 (range 0.6111–0.8889)                                                                 | —                              | Improved                      |
| Quadrants                                 | —                     | —                    | 0 / 0 / 12 / 86                  | strong fit: 8 likely, 21 less likely; weaker fit: 12 likely, 27 less likely; 0 unscored      | quadrant sort works            | Pass                          |
| Results page sorts                        | —                     | —                    | distinct                         | `fit`, `receptivity` and `quadrant` first pages differ pairwise (50 of 68 rows)              | differ                         | Pass                          |
| Retired `profile_updated_within_30d` chip | —                     | —                    | met for 99                       | flag met for 68 at weight 0; the chip component hides weight-0 signals (code, UI not viewed) | hidden                         | Pass (code)                   |
| `account_stale`, stranded `rate_wait`     | —                     | both                 | none                             | none                                                                                         | none                           | Pass                          |
| False cooldown spacing                    | —                     | —                    | ~2 min between Searches          | Searches 1–3 s apart; Company Search ~2.5 s; Company Enrich ~5 s; Person Enrich at 15 rpm    | none                           | Pass                          |
| `input_too_large`                         | —                     | —                    | 1 (as `provider_not_configured`) | 0                                                                                            | only when real                 | Pass                          |
| Total Crustdata credits                   | —                     | 3.03                 | 3.06                             | 80.44                                                                                        | ≤ 100                          | Pass                          |

### Scoring detail

| Stage | Evaluated | Tier 1 / 2 / 3 | Score 0 / 1–49 / 50–79 / 80–99 / 100 | Median coverage | Needs enriched evidence |
| ----- | --------- | -------------- | ------------------------------------ | --------------- | ----------------------- |
| 1     | 68        | 0 / 0 / 68     | 1 / 0 / 25 / 1 / 41                  | 0.2143          | 67                      |
| 2     | 49        | 7 / 22 / 20    | 0 / 20 / 22 / 7 / 0                  | 0.6786          | 0                       |

The accepted evaluation is Stage 2 for 49 results and Stage 1 for 19: 8 not selected for
enrichment and 11 whose Stage-2 scoring failed. The results summary reports `enrichedCount`
49 and `medianEvidenceCoverage` 0.5000 over the accepted mix (defect 6).

Criterion outcomes as matched / missed / unknown:

| Criterion (effect)                        | Resolvable on Search | Stage 1     | Stage 2     |
| ----------------------------------------- | -------------------- | ----------- | ----------- |
| location fit (positive)                   | yes                  | 48 / 0 / 20 | 41 / 0 / 8  |
| seniority fit (positive)                  | yes                  | 61 / 6 / 1  | 46 / 3 / 0  |
| title fit (positive)                      | no                   | 0 / 0 / 68  | 49 / 0 / 0  |
| backend and infrastructure depth          | no                   | 0 / 0 / 68  | 42 / 0 / 7  |
| web-data adjacent domain                  | no                   | 0 / 0 / 68  | 37 / 0 / 12 |
| hands-on senior behaviour                 | no                   | 0 / 0 / 68  | 28 / 0 / 21 |
| small-team scope                          | no                   | 0 / 0 / 68  | 21 / 0 / 28 |
| reliability systems                       | no                   | 0 / 0 / 68  | 20 / 0 / 29 |
| end-to-end ownership                      | no                   | 0 / 0 / 68  | 14 / 0 / 35 |
| production ownership                      | no                   | 0 / 0 / 68  | 11 / 0 / 38 |
| applied AI                                | no                   | 0 / 0 / 68  | 4 / 0 / 45  |
| misaligned technical background (penalty) | no                   | 0 / 0 / 68  | 0 / 27 / 22 |

The `hard_exclude` criterion is enforced by the Filters exclusions and is not scored.

### Signals

Signals met, not met and unknown, out of 68: `between_jobs` 0/68/0, `recently_left` 2/66/0,
`post_cliff_window` 7/61/0, `fully_vested` 31/37/0, `big_company_fully_vested` 22/46/0,
`title_stagnation` 32/36/0, `pre_cliff` 14/54/0, `recently_started` 6/62/0,
`management_drift` 0/68/0, `founder_of_shutdown_company` 0/67/1, `employer_status_deleted`
0/63/5, `employer_acquired` 14/0/54, `employer_headcount_decline_6m` 1/62/5,
`employer_next_round_trigger` 11/35/22, `stale_funding` 19/28/21,
`profile_updated_within_30d` 68/0/0 (weight 0). `employer_layoff_event` and
`open_to_work_retrieved` are unknown for all 68, because the feed and the signal probe were
off. The cohort route produced no results, so recently-left detection on it was not
measurable.

### Precision proxy on the top 20

This is not the plan's hand-labelled golden set. It is a structured check of the top 20 rows
in quadrant order (8 strong fit likely to move, 12 strong fit less likely) against the Role
Brain's must-haves, using the accepted Stage-2 criterion outcomes. All 20 were scored in
Stage 2 (7 Tier 1, 13 Tier 2). The title criterion matched 20, location 19, seniority 19,
backend and infrastructure depth 20 and hands-on senior behaviour 19. The misaligned-background
penalty matched none. 18 of 20 satisfy title, location, seniority and backend depth together
with no penalty, a proxy precision@20 of 0.90.

## Defects

Observed at `main` `f485f5dd`.

1. **A company-cohort route can resolve companies and return no people, and its share is
   lost.** The compiled person Search for route 2 is the whole route child (one region, five
   current-title anchors and a current function) AND the nine hard exclusions AND
   `experience.employment_details.past.company_id in [6]` with any
   `experience.employment_details.end_date` in the last twelve months. The pool probe
   measured the template before the cohort narrowed it (51,528, an upper bound), and PRO-184
   refinement never regenerates a too-broad cohort count, so nothing measured the narrowed
   request. The resolved cohort answered total 0, and the Run returned 68 of 100. Fix: after
   cohort resolution, probe the narrowed person request with `limit: 1` (0.03 credits) and
   either reallocate an empty route's share to the other routes or record an explicit
   empty-cohort outcome in the Run summary. Also have the generation prompt keep a cohort
   route's person template broad (every boundary region, broader IC anchors, no function
   filter), because the company cohort already narrows it.
2. **Employer facts stop part-way and are never resumed.** `resolvePersistedEmployerFacts` in
   `apps/workflows/src/inngest/resolve-employer-facts.ts` counts `waits` for the whole
   resolution and never resets it after a settled call (`maximumWaits` 12). Company Enrich is
   paced at 15 rpm, so ordinary spacing uses the budget after 8 Enrich calls (01:42:28 to
   01:43:03). The loop returns `deferred` with 7 of 15 Enrich requests `pending`, the Run
   computes signals and completes, and no recovery re-drives `employer_fact_requests`. The
   pending requests were never billed. Signals read the missing facts as unknown
   (`employer_next_round_trigger` 22, `stale_funding` 21). Fix: bound consecutive waits
   (reset on settle) or size the budget to the remaining requests; add a bounded recovery
   re-drive for pending employer-fact requests; and compute signals only after facts settle,
   or append a successor signal evaluation once they do.
3. **Stage-2 scoring fails 11 of 60 enriched results after one attempt.** Outcomes:
   `invalid_evidence` 8 (`sourcing_scoring_evidence_invalid`), `invalid_schema` 1
   (`sourcing_scoring_output_invalid`) and `provider_unavailable` 2, which ended in 0 s with
   no usage. `evaluateSourcingAssessment` in `packages/domain/src/sourcing-scoring.ts`
   distinguishes duplicate evidence, an invalid reference and an invalid claim, but
   `packages/application/src/sourcing-evaluation.ts` settles every one as
   `sourcing_scoring_evidence_invalid` and stores no sub-code. The stored failed and
   succeeded outputs have the same shape (null-valued references on unknown outcomes in all
   57), so the refused rule is most likely an exact `valueJson` echo mismatch on a long
   enriched field, or an unknown outcome citing a present field. Each failed result keeps its
   Tier 3 Stage-1 evaluation. Stage 2 measured 2.506 of its 10.560 USD reservation. Fix:
   persist the closed sub-code on the attempt and a closed cause for an adapter throw; allow
   one bounded retry for `invalid_evidence` and `invalid_schema` inside the existing Stage-2
   ceiling; and consider canonicalising both sides before the `valueJson` comparison.
4. **Strategy generation refusals lose their cause and the refinement.** The first job's
   `strategy_sources_invalid` left no candidate row, no stored validation sub-code and no
   error detail, although a full model call was spent. In the retried job, the iteration-1
   regeneration from pool feedback was refused as `strategy_anti_pattern_coverage_invalid`,
   so the loop kept iteration 0 with a ranked route above 50,000. Fix: record the validation
   sub-code for a failed first candidate as refinement already does for later iterations, and
   give the regeneration input the required anti-pattern source keys and checksums (or allow
   one bounded regeneration retry) so pool feedback can narrow a too-broad route.
5. **Only 2 of 13 criteria resolve on Search.** Under classifier v3, `title_fit` classifies as
   prose and title and stays unresolvable, so the Strategy misses the PRO-186 canary bar of at
   least three including a title criterion (Phase 2 had 1 of 13). Fix: phrase the title
   criterion as the [PRO-185 audit](../pro-185/criteria-resolvability-audit.md) recommends,
   or classify the title-family wording v13 produced as a title criterion in a classifier v4.
6. **The results summary mislabels enrichment.** `enrichedCount` is 49, but 60 profiles were
   enriched; it counts Stage-2 accepted evaluations. `medianEvidenceCoverage` (0.5000) mixes
   Stage-1 and Stage-2 evaluations. Fix: report enriched profiles, Stage-2 scored results and
   per-stage coverage separately.

Also observed: the three Strategy generation AI runs have no calculated cost
(`cost_minor` 0), while scoring runs do.

Phase 2 defects confirmed fixed: every route was probed and its measured state recorded
(PRO-184); the preflight finished four values in one action (PRO-184, PRO-187); no scoring
item failed as `input_too_large` or `provider_not_configured`, and the summary lists every
route pool (PRO-185); the retired profile-updated signal carries weight 0 and no chip
(PRO-185); Searches ran seconds apart (PRO-187).

## Spend and state left

- Crustdata: 80.44 credits for this ticket, against a 120-credit cap with a stop at 110. The
  free balance went from 313.94 to 233.50. Every paid call is in the shared spend log.

  | Category                                              | Credits   |
  | ----------------------------------------------------- | --------- |
  | Refinement pool probes (3 × 0.03)                     | 0.09      |
  | Route Searches (1.20 + 0.90 + 0.00)                   | 2.10      |
  | Company cohort Company Search                         | 0.18      |
  | Employer facts (Search 2.07 over 69, Enrich 8 × 2.00) | 18.07     |
  | Person Enrich (60 × 1.00)                             | 60.00     |
  | Signal probe, GitHub enrichment (gates off)           | 0         |
  | **Total**                                             | **80.44** |

  Four indexed-value autocomplete calls were free.

- OpenAI: three Strategy generation calls (one accepted candidate at 17,151 input / 8,529
  output tokens, two refused at 34,795 / 14,815 in total). Their cost is not calculated in
  the database; at the pinned rate card it is about 0.38 USD. Stage-1 scoring made 68 calls
  (515,044 input / 74,423 output tokens, 1.956 USD measured). Stage-2 made 60 attempts
  (467,302 / 129,000 tokens, 2.506 USD measured; 2 unmeasured). The total is about 4.85 USD.
- Run 8 is `completed` with 68 results, 68 signal evaluations, 60 loaded enrichments and 7
  employer-fact Enrich requests still `pending`. Run 7 is `failed` (closed with failures).
  Strategy v4 `1f96b6ce-…` is approved. Active prompts: generation v13, agent v9, scorer v5
  (cost policy v5), expansion v3, feedback review v3.
