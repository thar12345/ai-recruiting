# Final end-state String AI acceptance (PRO-215, 2026-09-13)

Aggregate-only record of the final end-state acceptance run after PRO-207, PRO-208, PRO-210,
PRO-211, PRO-212, PRO-213 and PRO-216. It follows the
[PRO-206 re-run](../pro-206/end-state-string-ai-acceptance-rerun.md). It holds no names,
LinkedIn URLs, profile text, company names, member identifiers or request IDs.

## Environment

- The main checkout's local database, which holds the String AI Role, was fast-forwarded to
  `main` `b26f88e6` without a reset. 0600 backups were taken before each change.
- Migrations `20260912180100`, `20260913160000`, `20260913180000`, `20260913180100`,
  `20260913180200`, `20260913190000`, `20260913190100` and `20260913200000` were applied with
  `migration up --include-all --local`. The head is `20260913200000`, and
  `pnpm local:health` passed.
- Activated locally:
  - Generation v15 and agent v11, through `pnpm local:ai:prompts` (template and schema hashes
    verified).
  - Cost policy `openai-gpt-5.6-terra-2026-09-13-v6`, in one migration-owner transaction that
    retired v5 and confirmed readiness. Scorer prompt v5 stayed active.
- Kept active: signal policy v2, enrichment policy v1 (top-K 60), route policy v2, expansion v3
  and feedback review v3.
- Gates, set in the dev process only:
  - On: `A4_STRATEGY_POOL_PROBE_ENABLED`, `A5_RANKED_ROUTE_ENABLED`,
    `A5_COMPANY_COHORT_ROUTE_ENABLED`, `A5_EMPLOYER_FACTS_ENABLED` and
    `A5_PERSON_ENRICH_ENABLED`.
  - Unset: `A5_GITHUB_ENRICH_ENABLED` and `A5_SIGNAL_PROBE_ENABLED`.
- Every step used the protected application commands the Server Actions call, as the active
  Member.

## Steps

| Step            | Outcome                                                                                                                                                                                                                                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First request   | Job `dcda6724-…` dead-lettered as `automatic_retries_exhausted` after six deliveries, with no provider call. The v15 template (51,040 characters) exceeded the input loader's 50,000 bound, which PRO-216 fixed.                                                                                                  |
| Regenerate      | The product Retry created job `c50259d3-…`, which succeeded in 3 minutes: Strategy v6 `5b4ebae4-…`, with 0 refusals. The first call failed instantly as `provider_unavailable` with 0 tokens; a later iteration-0 candidate was superseded by the accepted iteration-1 candidate. Every route was `within_range`. |
| Inspect         | 4 routes (ranked, 2 filtered, recently-left company cohort) with shares 35/25/20/20; 2 hard `current_title` exclusions (9 in v14). 13 criteria (9 positive, 1 `hard_exclude`, 3 penalty); 3 resolve on Search under classifier v4.                                                                                |
| Preflight       | Three Member actions checked 5 + 5 + 2 indexed values in 33 s, with no cooldown wait and 0 credits. One action made before approval answered `stale`.                                                                                                                                                             |
| Approve, review | Approved; the no-change A5-13 review against Run 9 (0 eligible inputs) was accepted with no AI run.                                                                                                                                                                                                               |
| Run 10          | Run `bb643acb-…` (100 rows) was created on the first request. Search, cohort, employer facts, signals and Stage 1 ran without intervention, and automatic top-60 Person Enrich started with no Member action. Stage 2 never claimed (defect 1). The Run was left `evaluating` at completion revision 2.           |

## Routes

| Route | Kind                           | Share | Planned, effective limit      | Generation pool     | Receipt `total_count` | Returned           |
| ----- | ------------------------------ | ----- | ----------------------------- | ------------------- | --------------------- | ------------------ |
| 0     | ranked (7-word query)          | 35    | 35, 44 (`received_share`)     | 17,583              | 17,367                | 44 (1 quarantined) |
| 1     | filtered, `profile_updated`    | 25    | 25, 31 (`received_share`)     | 25,514              | 25,272                | 31 (4 quarantined) |
| 2     | filtered relocation            | 20    | 20, 25 (`received_share`)     | 17,319              | 17,139                | 25                 |
| 3     | `company_cohort`, left ≤ 12 mo | 20    | 20, 0 (`released_empty_pool`) | 286 (template only) | no Search             | 0                  |

Route policy v2 planned every route at its share (minimum 10 rows). The cohort resolved 6
companies (provider total 7). Its narrowed count was 0 and its cohort-only count 248, so the
allocation recorded `template_excludes_cohort`, as PRO-213 predicted for the NY/NJ/CT boundary.
The cohort route's 20 rows went to routes 0–2. Cross-route duplicates: 0 (95 references, 95
distinct people).

## PRO-215 expectations

| Expectation                                              | Result                                                                                                                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unattended completion                                    | Fail. No manual step during the Run, but Stage 2 cannot claim under cost policy v6 (defect 1), so the Run stays `evaluating`.                               |
| Shares honoured                                          | Pass. Planned 35/25/20/20 equals the shares; the released cohort's rows were reallocated (44/31/25).                                                        |
| Cohort returns people or is released with a cause        | Pass (released). Cause `template_excludes_cohort`: narrowed count 0, cohort-only count 248.                                                                 |
| Employer facts settle before signals                     | Pass. The last fact settled at 20:23:22.989 and signals were written from 20:23:23.130. Search tier 68 loaded + 15 cached; Enrich tier 8 loaded + 7 cached. |
| Stage-2 failures only genuine, sub-coded, no cap/timeout | Not measurable. 0 Stage-2 attempts were created.                                                                                                            |
| Tier 1/2 > 0                                             | Fail. Stage 1 is capped at 0 / 0 / 95 because every result needs enriched evidence; Stage 2 did not run.                                                    |
| ≥ 3 Search-resolvable criteria                           | Pass. 3 of 13 under classifier v4 (location, seniority and title, title penalty).                                                                           |
| Per-stage coverage reported (≥ 0.7 stretch)              | Partial. Stage 1 median 0.2857 (range 0.1429–0.2857, 95 evaluations). No Stage-2 evaluation exists.                                                         |
| ≤ 90 credits                                             | Pass. 81.49 credits, under the 85-credit hard stop.                                                                                                         |

Also observed:

- Stage 1 scored 95 of 95 with no failure and no provider retry, so the lost-connection retry was
  not exercised.
- The Run completed Stage 1 fully, so enrichment after partial completion was not exercised.
- `enrichedProfileCount` is 60 and `stage2ScoredCount` is 0. The 7 GitHub items are
  `skipped_disabled`.
- Receptivity was scored for 95 of 95 results (median 35); signal coverage median 0.8333.

## Defects

Observed at `main` `b26f88e6`.

1. **Stage 2 cannot claim under cost policy v6.**
   - `app.sourcing_evaluation_attempts` keeps the check `sourcing_evaluation_attempts_reservation_check`
     from `20260909010000`: `reserved_cost_micro_usd = 176000 AND reserved_cost_milli_usd = 176`.
   - PRO-211 (`20260913190000`) makes the Stage-2 claim insert v6's Stage-2 reservation of
     224 milli-USD, so every Stage-2 claim raises a check violation.
   - The worker reports `sourcing_evaluation_unavailable`, and the 60 Stage-2 work items stay
     `pending` while delivery and recovery re-drive them. There were 274 rejections in about
     14 minutes, 0 attempts and no OpenAI call. The Stage-2 work items also carry an authorized
     amount of 176 milli-USD.

   Suggested fix:
   - Replace the check with one that accepts the pinned policy's Stage-1 or Stage-2 reservation
     (for example, milli equal to micro rounded up, and at most the policy's Stage-2
     reservation), and align the Stage-2 authorization.
   - Add a pgTAP case that claims a v6 Stage-2 attempt, and cover the Stage-2 claim in the
     provider-free integration journey with v6 active.
   - Once fixed, Run 10's pending Stage-2 items can complete for OpenAI cost only, unless they
     dead-letter first.

2. **The claim failure has no closed cause.** The worker catch turns a deterministic database
   refusal into a retryable `unavailable`, so the cause is visible only in the database log.

   Suggested fix: as PRO-216 did for Strategy input, fail a deterministic claim refusal with a
   closed code instead of retrying it.

## Spend and state left

- Crustdata: 81.49 credits for this ticket (hard stop 85, no cancel). The free balance went from
  139.23 to 57.74. Every paid call is in the shared spend log.

  | Category                                            | Credits   |
  | --------------------------------------------------- | --------- |
  | Generation refinement pool probes (8 × 0.03)        | 0.24      |
  | Company cohort Company Search                       | 0.18      |
  | Cohort person-pool probes (narrowed 0, cohort-only) | 0.03      |
  | Route Searches (3)                                  | 3.00      |
  | Employer facts (Company Search chunks, 8 Enrich)    | 18.04     |
  | Person Enrich (60 × 1.00)                           | 60.00     |
  | **Total**                                           | **81.49** |

  The twelve indexed-value autocomplete calls were free.

- OpenAI, about 3.23 USD:
  - Strategy generation: three calls, 37,736 input / 13,534 output tokens, 0.25 USD now
    recorded on the AI runs (PRO-210).
  - Stage 1: 95 attempts, 774,568 input / 114,816 output tokens, 2.977 USD.
  - Stage 2: none.
- State left:
  - Run 10 is `evaluating` at completion revision 2, with 95 Stage-1 results, 60 loaded
    enrichments and 60 pending Stage-2 items.
  - Strategy v6 `5b4ebae4-…` is approved. Runs 8 and 9 are unchanged.
