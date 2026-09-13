# End-state String AI acceptance re-run (PRO-206, 2026-09-13)

Aggregate-only record of the end-state acceptance re-run after the Strategy, Scoring and Data
end-state fixes (PRO-203, PRO-204, PRO-205). It follows the
[PRO-183 run](../pro-183/end-state-string-ai-acceptance.md) and its procedure. It holds no
names, LinkedIn URLs, profile text, company names, member identifiers or request IDs.

## Environment

- The main checkout's long-lived local database, which holds the String AI Role, was
  fast-forwarded from `f485f5dd` to `main` `87b9c39e`. Nothing was reset. A 0600 backup was
  taken first. The seven pending migrations `20260912200000`, `20260913120000`,
  `20260913140000`, `20260913140100`, `20260913150000`, `20260913150100` and `20260913150200`
  were applied forward with the repository-pinned Supabase CLI
  (`migration up --include-all --local`), with no conflict. The head is now `20260913150200`,
  and `pnpm local:health` passed.
- Activated locally:
  - Generation v14 (`a4000000-0000-4000-8000-000000000019`) and agent v10 (`…020`) were
    activated as one set, retiring v13 and v9. `pnpm local:ai:prompts` does not allowlist this
    set (defect 6), so one migration-owner transaction replicated its lifecycle.
    - It verified id, version, provider, model, schema hash (column and computed) and template
      hash against the seed migration: v14 template `4c29887d…`, schema `bf59b7c3…`; v10
      template `677d3d32…`, schema `422cbab9…`.
    - It retired the single active predecessor per capability and activated the successor.
  - Kept active: scorer prompt v5 with cost policy `openai-gpt-5.6-terra-2026-09-12-v5`, signal
    policy `candidate-signals-2026-09-12-v2`, enrichment policy
    `sourcing-enrichment-2026-09-12-v1` (top-K 60, GitHub maximum 30), expansion v3 and
    feedback review v3.
  - PRO-195's compact v6 prompts and invocation policies were not activated. Run 9 pins
    classifier `strategy-criterion-evidence-v4`.
- Gates were set in the local dev process only:
  - On (`1`): `A4_STRATEGY_POOL_PROBE_ENABLED`, `A5_RANKED_ROUTE_ENABLED`,
    `A5_COMPANY_COHORT_ROUTE_ENABLED`, `A5_EMPLOYER_FACTS_ENABLED` and `A5_PERSON_ENRICH_ENABLED`.
  - Off: `A5_GITHUB_ENRICH_ENABLED` (budget) and `A5_SIGNAL_PROBE_ENABLED` (its 100-identity
    chunk proof does not exist).
  - The Search, scoring, Strategy and proposal gates came from the workflows `.env.local`.
- The 08:15 UTC `reconcile-provider-v1` probe recorded current Search, Profile and
  employer-facts admission proofs, expiring 09:00, before any paid request.
- At the same minute, `recover-sourcing-employer-facts-v1` closed Run 8's 7 stranded Enrich
  requests as `failed` / `employer_facts_stalled`. It created no provider attempt, rewrote no
  signal evaluation (Run 8 keeps 68) and appended no enrichment request.
- The browser was not used. Every step used the protected application commands the Server
  Actions call, as the active Member.

## Steps and outcomes

| Step             | Outcome                                                                                                                                                                                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Regenerate (v14) | Job `cb5dc7fb-…` succeeded in about 3 minutes with no product Retry: Strategy v5 `042711ac-…`, prompt v14, Filters V3. Iteration 1 was refused and stored `strategy_output_invalid` / `strategy_grounding_invalid` (PRO-203); the workspace returns it in `latestGeneration.refusals`. Iteration 2 was accepted with all four routes in range.         |
| Inspect Strategy | 4 routes (ranked, 2 filtered, recently-left company cohort). The cohort template is one region and one current-title phrase, as v14 requires. 9 hard `current_title` phrase exclusions; 16 criteria (12 positive, 1 `hard_exclude`, 3 penalties); 3 of 15 profiled criteria resolve on Search under classifier v4.                                     |
| Approve, review  | Approved. A no-change A5-13 review against Run 8's completion revision (0 eligible inputs) was requested and accepted with no AI run. The no-change acceptance appended no version, so the approval stood.                                                                                                                                             |
| Run request      | The first request was refused as `sourcing_run_account_not_ready`: 5 region values of the new version were unverified. The indexed-value preflight checked 5 values in one Member action in 19 s (outcome `complete`, remaining 0, no cooldown wait, 0 credits). The second request created Run 9 `c3bcbc3d-…` (100 rows).                             |
| Run 9            | Search, cohort, employer facts and signals ran as expected, then Run 9 stalled `partially_completed` after one Stage-1 connection loss (defect 2). The product Retry missing (1 evaluation, 176 milli-USD, 0 credits) let it complete; then top-60 Person Enrich, Stage-2 scoring and reconciliation. It was `completed` 27 minutes after the request. |

### Refinement

| Iteration | Attempt outcome                                                          | Pool probes (`limit: 1` totals)                                                                                                          |
| --------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 0         | valid, superseded (17,668 input / 7,084 output tokens)                   | ranked template 13,861; adjacent 53,666 (too broad); relocation 5,095; cohort template 49,293 (upper bound)                              |
| 1         | refused, `strategy_grounding_invalid` (18,568 / 8,908)                   | none                                                                                                                                     |
| 2         | accepted (18,586 / 6,995); every route `within_range`, `refinement` null | adjacent 152; relocation 4,817. The core and cohort children are identical, so both reuse the iteration-0 probe of that filter (49,293). |

## Routes

| Route | Kind                                    | Sort                    | Share | Planned, effective limit      | Generation pool    | Receipt `total_count` | Returned           | `retrieval_fit` |
| ----- | --------------------------------------- | ----------------------- | ----- | ----------------------------- | ------------------ | --------------------- | ------------------ | --------------- |
| 0     | ranked (7-word query)                   | query (no sort)         | 35    | 25, 36 (`received_share`)     | 49,293             | 49,165                | 36 (1 quarantined) | 35 strong       |
| 1     | filtered                                | `profile_updated`       | 30    | 25, 35 (`received_share`)     | 152                | 151                   | 35                 | n/a             |
| 2     | filtered relocation                     | `role_started`          | 15    | 25, 29 (`received_share`)     | 4,817              | 4,774                 | 29                 | n/a             |
| 3     | `company_cohort`, left within 12 months | `recently_changed_jobs` | 20    | 25, 0 (`released_empty_pool`) | 49,293 upper bound | no Search             | 0                  | n/a             |

Route 3 is recently-left within 12 months, with six Company Brain competitor names and a
company limit of 6. Its Company Search resolved 6 companies (provider total 7, 0.18 credits).
The new cohort person-pool probe counted the narrowed request at 0 (billed 0), so the
allocation released the route and gave its 25 rows to routes 0–2 (PRO-203). The batch
returned 100 of 100 and the empty cohort did not make the Run partial, but the cohort route
contributed no people (defect 1).

With four routes, the 25-row route minimum used the whole 100-row batch, so every planned
limit was 25 regardless of the 35/30/15/20 shares (defect 5).

Cross-route duplicates: 0 (99 references, 99 distinct people; 1 row quarantined).

## Metrics

Title classes use a regex over current titles and are approximate. Location uses the stored
profile's country, region and city.

| Metric                                  | Baseline `e8ead61d-…` | Phase 1 `6ea798f1-…` | Phase 2 `bd517813-…`   | PRO-183 `cef495c8-…`                                | PRO-206 `c3bcbc3d-…`                                                                            | Target                         | Result                      |
| --------------------------------------- | --------------------- | -------------------- | ---------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------ | --------------------------- |
| Routes                                  | one pool              | one route            | 3 (ranked, 2 filtered) | 3 (ranked, filtered, company cohort)                | 4 (ranked, 2 filtered, company cohort)                                                          | 2–4 incl. ranked + cohort      | Pass                        |
| Per-route pools measured                | —                     | —                    | 2 of 3                 | 3 of 3                                              | 4 of 4 at generation; narrowed cohort 0 at Run time                                             | all measured                   | Pass                        |
| Every route returns its share           | —                     | —                    | —                      | cohort 0 of 30, share lost                          | cohort 0 of 25, share reallocated to routes 0–2                                                 | no empty cohort route          | Fail (defect 1)             |
| Cohort route returns recently-left      | —                     | —                    | —                      | 0                                                   | 0 (6 companies resolved, narrowed pool 0)                                                       | yes                            | Fail (defect 1)             |
| Results returned                        | 99                    | 100                  | 99                     | 68                                                  | 100 returned, 99 results (1 quarantined)                                                        | 100                            | Pass                        |
| US-located                              | 10/99                 | 100/100              | 99/99                  | 68/68 (NY 40, NJ 19, CT 9)                          | 99/99 (NY 70, NJ 27, CT 2); a New York metro city in 76/99                                      | —                              | Held                        |
| US IC engineering titles                | 5/99 IC overall       | 95/100               | 85/99                  | 65/68                                               | 98/99 (73 IC, 25 staff, principal or lead engineers)                                            | ≥ 60%                          | Pass                        |
| Founder, C-level, VP, Director, Head of | 76/99                 | 2/100                | 1/99                   | 0/68                                                | 0/99                                                                                            | —                              | Held                        |
| Criteria resolvable on Search           | —                     | 0/10 (v1)            | 1/13 (v2)              | 2/13 (v3)                                           | 3/15 (v4: location, seniority, title)                                                           | ≥ 3                            | Pass                        |
| Stage 1 Tier 1 / Tier 2                 | 0 / 0                 | not scored           | 0 / 0                  | 0 / 0                                               | 0 / 0 (99 Tier 3)                                                                               | —                              | Expected cap                |
| Stage 1 median coverage                 | 0.08                  | not scored           | 0.0000                 | 0.2143                                              | 0.3000                                                                                          | —                              | Improved                    |
| Top-K enriched                          | —                     | —                    | —                      | 60/60                                               | 60/60 profiles loaded, 0 failures; GitHub 3 `skipped_disabled`                                  | top-60                         | Pass                        |
| Stage 2 scored                          | —                     | —                    | —                      | 49/60                                               | 53/60 (7 failed)                                                                                | all                            | Partial                     |
| Stage-2 failures genuine, sub-coded     | —                     | —                    | —                      | 11, no sub-codes                                    | 3 with sub-codes; 3 `provider_incomplete` and 1 `provider_timeout` without; retries 0           | genuine refusals with sub-code | Fail (defect 3)             |
| Stage 2 Tier 1 / Tier 2                 | —                     | —                    | —                      | 7 / 22                                              | 3 / 27 (23 Tier 3)                                                                              | > 0                            | Pass                        |
| Stage 2 median coverage                 | —                     | —                    | —                      | 0.6786                                              | 0.5667 (range 0.2667–0.9667)                                                                    | ≥ 0.7 (stretch)                | Miss (structural, defect 4) |
| Summary counts                          | —                     | —                    | —                      | `enrichedCount` 49                                  | `enrichedProfileCount` 60, `stage2ScoredCount` 53; one mixed `medianEvidenceCoverage` 0.3667    | per stage                      | Improved (defect 7)         |
| Employer facts loaded                   | —                     | —                    | off                    | Search 69/69; Enrich 8/15 (7 stranded)              | Search 85/85 employers (78 loaded, 7 cached); Enrich 15/15 (12 loaded, 3 cached)                | Enrich ≥ 80% of eligible       | Pass                        |
| Signals after facts settle              | —                     | —                    | —                      | computed with 7 facts pending                       | last fact settled 08:27:01.58; signals written 08:27:01.72                                      | yes                            | Pass                        |
| Receptivity score coverage              | —                     | —                    | 99/99                  | 68/68 (median 43)                                   | 99/99 (median 37, range 0–75, 18 at or above 50)                                                | every result                   | Pass                        |
| Signal coverage (median)                | —                     | —                    | 0.6667                 | 0.8333                                              | 0.8333 (range 0.6111–0.8889)                                                                    | —                              | Held                        |
| Quadrants                               | —                     | —                    | 0 / 0 / 12 / 86        | strong 8 likely, 21 less; weaker 12 likely, 27 less | strong fit: 7 likely, 23 less likely; weaker fit: 11 likely, 58 less likely; 0 unscored         | quadrant sort works            | Pass                        |
| Results page sorts                      | —                     | —                    | distinct               | pairwise distinct                                   | `fit`, `receptivity` and `quadrant` first pages (50 of 99) differ pairwise                      | differ                         | Pass                        |
| `account_stale`, stranded `rate_wait`   | —                     | both                 | none                   | none                                                | none                                                                                            | none                           | Pass                        |
| False cooldown spacing                  | —                     | —                    | ~2 min                 | Searches 1–3 s apart                                | Searches 6.8–9.3 s; Company Enrich 4.3–6.3 s (median 5.3); Person Enrich 4.2–5.9 s (median 4.9) | none                           | Pass                        |
| Structured precision proxy@20           | —                     | —                    | —                      | 18/20                                               | 19/20                                                                                           | —                              | Improved                    |
| Total Crustdata credits                 | —                     | 3.03                 | 3.06                   | 80.44                                               | 89.70                                                                                           | ≤ 100 (stop at 90)             | Pass                        |

### PRO-206 expectations

| Expectation                                                         | Result                                                                                                                                 |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| All routes return their share (no empty cohort route)               | Fail. The cohort route was released empty; its rows went to the other routes and the batch was full.                                   |
| Cohort route returns recently-left people                           | Fail. 0 people; `recently_left` is met for 20 results, all from the other routes.                                                      |
| Employer facts settle before signals, Enrich tier ≥ 80% of eligible | Pass. 15 of 15 Enrich-tier employers and 85 of 85 Search-tier employers; signals were written after the last fact settled.             |
| Stage-2 failures only genuine refusals, with sub-codes              | Fail. 3 of 7 carry a sub-code; the output-cap and deadline failures carry none; `provider_retry_count` 0 everywhere.                   |
| Tier 1/2 > 0                                                        | Pass. Stage 2: 3 / 27.                                                                                                                 |
| ≥ 3 Search-resolvable criteria                                      | Pass. 3 of 15 under classifier v4. The same wording also gives 3 under v3, so the gain comes from v14's title-only criterion phrasing. |
| Stage-2 median coverage ≥ 0.7 (stretch)                             | Miss. 0.5667, with the structural gap explained below.                                                                                 |
| Total ≤ 100 credits                                                 | Pass. 89.70, under the 90-credit hard stop; no cancel was needed.                                                                      |

### Scoring detail

| Stage | Evaluated | Tier 1 / 2 / 3 | Score 0 / 1–49 / 50–79 / 80–99 / 100 | Median coverage | Needs enriched evidence |
| ----- | --------- | -------------- | ------------------------------------ | --------------- | ----------------------- |
| 1     | 99        | 0 / 0 / 99     | 0 / 1 / 24 / 0 / 74                  | 0.3000          | 98                      |
| 2     | 53        | 3 / 27 / 23    | 0 / 23 / 27 / 3 / 0                  | 0.5667          | 0                       |

The accepted evaluation is Stage 2 for 53 results and Stage 1 for 46: 39 were not selected for
enrichment and 7 failed Stage-2 scoring. Stage-2 Tier 1/2 by route: route 0 18 of 23 scored,
route 1 11 of 21, route 2 1 of 9.

Failed attempts:

| Stage | Outcome            | `error_code`                        | `failure_sub_code`                        | `provider_retry_count` | Count | Evidence                                             |
| ----- | ------------------ | ----------------------------------- | ----------------------------------------- | ---------------------- | ----- | ---------------------------------------------------- |
| 1     | `unknown`          | `provider_unavailable`              | `provider_connection_lost`                | 0                      | 1     | ended after 0.2 s, no usage                          |
| 2     | `unknown`          | `provider_incomplete`               | none                                      | 0                      | 3     | each stopped at exactly 4,000 output tokens, 24–27 s |
| 2     | `timeout`          | `provider_timeout`                  | none                                      | 0                      | 1     | 30 s deadline, usage unknown                         |
| 2     | `invalid_evidence` | `sourcing_scoring_evidence_invalid` | `sourcing_scoring_evidence_claim_invalid` | 0                      | 2     | measured usage                                       |
| 2     | `invalid_schema`   | `sourcing_scoring_output_invalid`   | `sourcing_scoring_output_schema_invalid`  | 0                      | 1     | measured usage                                       |

Criterion outcomes as matched / missed / unknown (Stage 1 of 99, Stage 2 of 53):

| Criterion (effect)                     | Resolvable on Search | Stage 1     | Stage 2     | Stage 2 unknown |
| -------------------------------------- | -------------------- | ----------- | ----------- | --------------- |
| location, NYC or relocation (positive) | yes                  | 75 / 0 / 24 | 49 / 0 / 4  | 8%              |
| current seniority senior (positive)    | yes                  | 97 / 2 / 0  | 53 / 0 / 0  | 0%              |
| current engineering title (positive)   | yes                  | 99 / 0 / 0  | 53 / 0 / 0  | 0%              |
| adjacent product background            | no                   | 0 / 0 / 99  | 46 / 0 / 7  | 13%             |
| backend and infrastructure depth       | no                   | 0 / 0 / 99  | 37 / 0 / 16 | 30%             |
| senior IC scope and judgment           | no                   | 0 / 0 / 99  | 27 / 0 / 26 | 49%             |
| production system ownership            | no                   | 0 / 0 / 99  | 22 / 0 / 31 | 58%             |
| small team or new product ownership    | no                   | 0 / 0 / 99  | 15 / 0 / 38 | 72%             |
| end-to-end technical ownership         | no                   | 0 / 0 / 99  | 13 / 0 / 40 | 75%             |
| reliable asynchronous systems          | no                   | 0 / 0 / 99  | 10 / 0 / 43 | 81%             |
| web data collection experience         | no                   | 0 / 0 / 99  | 5 / 0 / 48  | 91%             |
| applied AI systems                     | no                   | 0 / 0 / 99  | 2 / 0 / 51  | 96%             |
| frontend without backend (penalty)     | no                   | 0 / 0 / 99  | 0 / 29 / 24 | 45%             |
| research only (penalty)                | no                   | 0 / 0 / 99  | 0 / 32 / 21 | 40%             |
| system administration only (penalty)   | no                   | 0 / 0 / 99  | 0 / 34 / 19 | 36%             |

The `hard_exclude` criterion is enforced by the Filters exclusions and is not scored. Every
non-Search criterion resolves for at least some results in Stage 2 (272 of 636 outcomes) and
for none in Stage 1.

**Why Stage-2 coverage is below 0.7.** v14 produced 16 criteria, 9 of them prose-only
positives, against 13 in Run 8. Enriched profiles rarely state the added ones: applied AI is
unknown for 96%, web data collection for 91%, reliable asynchronous systems for 81% and
end-to-end ownership for 75%. More criteria that profiles do not state lower the median, even
though Tier 1/2 grew from 29 to 30.

### Employer facts

| Tier   | Requested | Loaded | Cached | Funding round or date | Acquisition status | Headcount and 6-month growth | Funding rounds |
| ------ | --------- | ------ | ------ | --------------------- | ------------------ | ---------------------------- | -------------- |
| Search | 85        | 78     | 7      | 55/85                 | 11/85              | 85/85                        | —              |
| Enrich | 15        | 12     | 3      | 13/15                 | 0/15               | 15/15                        | 13/15          |

Company Search ran in 6 chunks (78 identities); Company Enrich ran in 12 calls about 5 s apart,
from 08:26:01 to 08:27:00, with no stall. The Run pinned a 36-credit employer-facts ceiling
and spent 26.34.

### Signals

Signals met, not met and unknown, out of 99:

- Employment signals, all settled (0 unknown): `between_jobs` 0/99, `recently_left` 20/79,
  `post_cliff_window` 6/93, `fully_vested` 38/61, `big_company_fully_vested` 25/74,
  `title_stagnation` 28/71, `pre_cliff` 29/70, `recently_started` 22/77,
  `management_drift` 0/99, `founder_of_shutdown_company` 0/99.
- Employer signals: `employer_status_deleted` 0/97/2, `employer_acquired` 13/0/86,
  `employer_headcount_decline_6m` 3/94/2, `employer_next_round_trigger` 19/42/38,
  `stale_funding` 17/46/36.
- `profile_updated_within_30d` is met for all 99 at weight 0.
- `employer_layoff_event` and `open_to_work_retrieved` are unknown for all 99, because the feed
  and the signal probe were off.

`recently_left` by route: route 0 1 of 35, route 1 1 of 35, route 2 18 of 29 (`role_started`
order). The cohort route returned no one, so recently-left detection on it was not measurable.

### Precision proxy on the top 20

This is not the plan's hand-labelled golden set. It checks the top 20 rows in quadrant order
(7 strong fit likely to move, 13 strong fit less likely) against the Role Brain's must-haves,
using the accepted Stage-2 criterion outcomes. All 20 were scored in Stage 2 (3 Tier 1,
17 Tier 2).

- Title, location and seniority matched all 20; backend and infrastructure depth matched 19.
- No penalty criterion matched.
- 19 of 20 satisfy all four with no penalty: a proxy precision@20 of 0.95.

## Defects

Observed at `main` `87b9c39e`.

1. **The company cohort still returns no people.** PRO-203 now measures the narrowed request
   and releases an empty cohort, so the batch is full and the Run is not partial, but the
   route contributes no recently-left engineers.
   - The frozen person request ANDs the route template (one region `in` set and one
     `current.title` phrase), the nine hard current-title exclusions, and
     `past.company_id in [6]` with `employment_details.end_date` in the last 12 months. It
     counted 0.
   - PRO-203's synthetic canary counted 16 (narrow) and 54 (broad) on a three-company cohort,
     so the condition shape works. The cause is either that these six small competitors have
     no recent leavers in the index, or that the template excludes them.
   - The template can exclude them in two ways. A `current.title` include cannot match anyone
     between jobs. And `end_date` is not bound to the past-company entry, so a person's
     current role with no end date does not help.
   - Nothing split the count, so the cause is not proven.

   Suggested fix:
   - When the narrowed count is 0, spend one more `limit: 1` count (0.03 credits) on the
     cohort condition alone, and record the closed cause (`cohort_has_no_leavers` vs
     `template_excludes_cohort`).
   - For an `employment: recently_left` route, compile the title family as a past title of
     the same employment, or drop the current-title include and let criteria rank titles.
   - When a Company Brain names only a few small competitors, widen the cohort with its
     industries.

2. **One Stage-1 connection loss holds back enrichment and Stage 2 until a Member acts.**
   - One attempt ended as `provider_unavailable` / `provider_connection_lost` after 0.2 s
     with no usage.
   - PRO-204 deliberately never re-sends a connection lost after dispatch, so the Run became
     `partially_completed` with 98 of 99 scored.
   - `private.request_automatic_sourcing_enrichment` requires a `completed` Run, so top-60
     Person Enrich and Stage 2 waited until the product Retry missing (1 evaluation,
     176 milli-USD) completed the Run.
   - Unattended, the Run would have stopped with no enriched results.

   Suggested fix:
   - Let automatic top-K enrichment start for a `partially_completed` Crust Run over its
     succeeded Stage-1 results, or have reconciliation offer the enrichment request once the
     only failures are Stage-1 transport losses.
   - Separately, treat a connection lost before any response byte, with no usage and no
     response id, as not dispatched and retry it once.

3. **Stage-2 output-cap and deadline failures carry no sub-code and are not retried.**
   - Three attempts ended as `provider_incomplete` at exactly 4,000 output tokens, the
     `maximum_output_tokens` of cost policy v5, and one as `provider_timeout` at 30 s.
   - With 15 scored criteria and enriched profiles, Stage-2 output averaged about 2,430 tokens
     per attempt, so the cap is close.

   Suggested fix:
   - Record closed sub-codes (for example `provider_output_token_limit` and
     `provider_deadline_exceeded`).
   - Seed a Stage-2 cost policy with a larger output cap and deadline (8,000 tokens and 60 s
     would price at 224 milli-USD per attempt), or bound the per-criterion explanation for
     Stage 2.

4. **Stage-2 median coverage is structural and fell with more prose criteria.** 0.5667
   against Run 8's 0.6786; see the unknown rates above.

   Suggested fix:
   - Have the generation prompt keep positive prose criteria to facts an enriched profile
     states (merge applied AI and web data collection into backend depth).
   - Or version a coverage rule that leaves criteria the enriched profile structurally lacks
     out of the coverage denominator.

5. **Route shares are not expressed when routes × 25 fills the batch.** Four routes at a
   100-row batch give planned limits of 25/25/25/25 for shares 35/30/15/20.

   Suggested fix: let the generator propose at most `floor(batch / 25)` routes, or warn in the
   Run panel when shares cannot be honoured.

6. **`pnpm local:ai:prompts` does not allowlist generation v14 and agent v10.**

   Suggested fix: add the reviewed v14/v10 activation set (ids and hashes) to
   `scripts/local/ai-prompts.ts`, as v13/v9 are.

7. **The results summary still mixes stages and hides the released cohort.**
   `medianEvidenceCoverage` 0.3667 is one median over 46 Stage-1 and 53 Stage-2 accepted
   evaluations. `routePools` lists the released cohort route with no total, and
   `aggregatePoolSize` is null.

   Suggested fix: report per-stage medians, and show a released cohort's narrowed count (0)
   and release reason.

Also observed:

- The three Strategy generation AI runs still have no calculated cost (`cost_minor` 0).
- The first Run request for a new Strategy version needs the indexed-value preflight again.
  This is expected; the preflight took one action and cost nothing.

PRO-183 defects confirmed fixed:

- Employer facts no longer stop on a cumulative wait budget, and signals wait for them
  (PRO-205). Recovery closed the historical stranded requests without spend.
- A refused generation attempt keeps its sub-code, and the refinement continues past it
  (PRO-203).
- An empty company cohort no longer loses its share or makes the Run partial (PRO-203).
- Evidence and schema refusals carry sub-codes (PRO-204).
- The title criterion resolves on Search.
- The summary reports `enrichedProfileCount` and `stage2ScoredCount` separately (PRO-204).

## Spend and state left

- Crustdata: 89.70 credits for this ticket, against a 100-credit budget with a hard stop at 90. The free balance went from 229.35 to 139.65. Every paid call is in the shared spend log.

  | Category                                               | Credits   |
  | ------------------------------------------------------ | --------- |
  | Generation refinement pool probes (6 × 0.03)           | 0.18      |
  | Company cohort Company Search                          | 0.18      |
  | Cohort person-pool probe (total 0)                     | 0.00      |
  | Route Searches (1.08 + 1.05 + 0.87)                    | 3.00      |
  | Employer facts (Search 2.34 over 78, Enrich 12 × 2.00) | 26.34     |
  | Person Enrich (60 × 1.00)                              | 60.00     |
  | Signal probe, GitHub enrichment (gates off)            | 0         |
  | **Total**                                              | **89.70** |

  The five indexed-value autocomplete calls were free.

- OpenAI, about 6.5 USD in total:
  - Strategy generation made three calls (54,822 input / 22,987 output tokens). Their cost is
    not calculated in the database; at the pinned rate card it is about 0.39 USD.
  - Stage-1 scoring made 100 attempts (862,206 / 127,258 tokens): 3.297 USD measured, with the
    lost connection unmeasured.
  - Stage 2 made 60 attempts (540,652 / 145,808 tokens): 2.863 USD measured, with the timeout
    unmeasured.
- Run 9 is `completed` with 99 results, 99 signal evaluations, 60 loaded enrichments and two
  completion revisions (Stage 1, then Stage 2 with 30 qualified).
- Run 8 is `completed`; its 7 Enrich requests are `employer_facts_stalled`.
- Strategy v5 `042711ac-…` is approved.
- Active prompts: generation v14, agent v10, scorer v5 (cost policy v5), expansion v3,
  feedback review v3.
