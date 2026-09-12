# Phase 1 String AI acceptance (PRO-176, 2026-09-12)

Aggregate-only record of the Phase 1 acceptance run from
[the sourcing quality plan](../../../sourcing-quality-improvement.md#verification). It holds
no names, LinkedIn URLs, profile text, member identifiers or request IDs.

## Environment

- The main checkout's long-lived local database, which holds the String AI Role. Nothing
  was reset. The pending migrations were applied forward with the repository-pinned
  Supabase CLI (`migration up`). The head for this run was `20260912110000`, and the A5-18
  migrations `20260911170000`–`20260911172000` were not applied. They sort before that
  head, so a later `supabase migration up` needs `--include-all` to apply them.
- **Local repair (approved).** The first `migration up` stopped at `20260911120000`. The
  database held two leftover provider-free testkit prompt rows at `strategy_generation`
  v8 and `strategy_agent_response` v4. One transaction disabled only the prompt
  immutability trigger and moved those two rows to versions 1000008 and 1000004. It
  re-enabled the trigger and checked that every other prompt row was unchanged. Ids,
  hashes and references were kept, and two backups were taken first.
- Active prompts:
  - generation v9 and agent v5, through `pnpm local:ai:prompts`;
  - scorer v3 with cost policy `openai-gpt-5.6-terra-2026-09-11-v3`, and expansion v3
    and feedback review v3, through one hash-verified migration-owner transaction.
- `A4_STRATEGY_POOL_PROBE_ENABLED=1` was set in the local dev process only.
- Chrome could not reach the local servers (connection refused), so every step used the
  same protected application commands the Server Actions call, as an active Member.

## Steps and outcomes

| Step                                     | Outcome                                                                                                                                                                                                                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regenerate (PRO-178 `prompt_superseded`) | Succeeded: Strategy v2 `e24420ff-…`, prompt v9, Filters V3; 12,903 input / 4,390 output tokens                                                                                                                                                                                     |
| Inspect Strategy                         | New York, New Jersey and Connecticut region boundary on the only route; ten `current_title` IC families; hard exclusions only for Engineering Manager and Director of Engineering (current title and headline); no founder, CEO, CTO, VP or Head of exclusion; no relocation route |
| Pool size                                | Product probe returned 503 (see defect 1). Bounded `limit: 1` canary with the reviewed compiler v3 and probe adapter: `total_count` 81,146 (0.03 credits); the Run's receipt reported 81,145                                                                                       |
| Approve, A5-13 review                    | Approved; no-change review (0 eligible feedback events) accepted                                                                                                                                                                                                                   |
| Run 5 `440ea373-…`                       | Refused twice before commit (`account_stale`, then `value_check_required`); after the indexed-value checks it was created, but the worker ended `rate_wait` with no attempt (defects 2 and 3). Cancelled with 0 credits spent                                                      |
| Run 6 `6ea798f1-…`                       | Search succeeded: 3.000 credits, 100 returned, 0 quarantined, 100 eligible and net new. Scoring failed on every work item (defect 4); left `evaluating` with 100 pending items, no claim and no OpenAI call                                                                        |

## Metrics

Title classes use a regex over current titles and are approximate. Scoring metrics could
not be measured because no evaluation was written.

| Metric                                           | Baseline `e8ead61d-…`                             | Phase 1 `6ea798f1-…`                                | Target                                 | Result                               |
| ------------------------------------------------ | ------------------------------------------------- | --------------------------------------------------- | -------------------------------------- | ------------------------------------ |
| Tier 1 / Tier 2                                  | 0 / 0                                             | not scored                                          | > 0                                    | Fail (blocked)                       |
| Median evidence coverage                         | 0.08                                              | not scored                                          | ≥ 0.35                                 | Fail (blocked)                       |
| US-located                                       | 10/99                                             | 100/100 (all NY 73, NJ 16, CT 11)                   | —                                      | Improved                             |
| US IC engineering titles                         | 5/99 IC engineers overall (US split not recorded) | 95/100                                              | ≥ 60%                                  | Pass                                 |
| Founder, C-level, VP, Director or Head of titles | 76/99                                             | 2/100                                               | —                                      | Improved                             |
| Founders penalised                               | no                                                | not scored; 2 remain after exclusions               | yes                                    | Fail (blocked)                       |
| Location criterion resolved                      | 1/99                                              | no location criterion; boundary enforced in Filters | yes                                    | Not applicable                       |
| Criteria resolvable on Search (classifier v1)    | —                                                 | 0/10                                                | —                                      | Tier 1/2 unreachable by construction |
| Pool `total_count`                               | 7,400,151                                         | 81,145                                              | low thousands (warn outside 50–50,000) | Above warning                        |

## Defects

Observed while running at revision `40ebc454`. The status against `main` at `a5a3e566`
(after A5-22) is noted per defect.

1. **Pool probe rejects Filters V3 Strategies. Fixed on `main` by A5-22.** At `40ebc454`,
   `strategyPoolProbeBasisSchema` in `packages/contracts/src/strategy-pool-probe.ts`
   pinned `filtersSchemaVersion: 2` and the V2 mapping contract. `loadStrategyPoolProbeBasis`
   threw a ZodError for every V3 Strategy, and the route returned 503 without an attempt.
   On `a5a3e566` the basis requires the V3 pair.
2. **Account proof refresh races its cadence. Still present on `a5a3e566`.** `reconcile-provider-v1` runs every 15
   minutes, discovery enforces a 15-minute minimum interval, and the Search admission
   proof expires 15 minutes after observation. A tick a second early logs `waiting`, so
   the proof is stale for about half of each 30-minute cycle and Run requests fail as
   `account_stale`. Fix: let the proof outlive the cadence, or refresh before expiry.
   **Fixed by PRO-180:** proofs live forty-five minutes, are refreshed ahead of expiry once
   spacing allows, and stay consumable while a refresh is leased.
3. **A Run that hits `rate_wait` is stranded. Still present on `a5a3e566`.** A request made within the 60-second token
   cooldown left by indexed-value checks reached admission during that cooldown.
   `execute-sourcing-run-v1` returned `rate_wait` as a completed result, with no sleep or
   retry. Registration binds the job to the first Inngest run, so a rerun is `stale`, and
   `recover-a5-sourcing-v1` only resumes persisted receipts. The Run stays `queued` until a
   Member cancels it. Fix: sleep and re-enter admission on `rate_wait`, or let recovery
   re-drive never-claimed queued Runs. **Fixed by PRO-180:** the worker sleeps outside the
   sensitive step and re-enters admission up to eight backed-off times, and a scheduled
   proof refresh during that wait no longer invalidates the Run's pinned capability. A Run
   stranded before the fix still needs a Member to cancel it.
4. **Scoring rejects `hard_exclude` criteria. Still present on `a5a3e566`**, where the A5-22
   route prompts also emit linked hard exclusions. `private.load_sourcing_candidate_evaluation_input`
   returns the Strategy's `hard_exclude` criterion, which has no magnitude. The mapper in
   `packages/database/src/sourcing-evaluation-repository.ts` accepts only `positive` or
   `penalty` with magnitude 1–3 and throws "Invalid Candidate-scoring criterion result.". Every
   Run from a Strategy with a linked hard exclusion, as prompts v8 and v9 require, cannot
   be scored. Fix: leave `hard_exclude` criteria out of the scoring input (they are
   enforced in Filters), or accept them without a magnitude.
5. **Search-scope criteria are all unresolvable.** Classifier v1 marked all ten v9
   criteria `resolvable_on_search = false`, including `senior_ic_scope` (seniority, title
   and prose). Under scoring policy 2 that leaves no resolvable denominator, so even after
   defect 4 is fixed Tier 1/2 cannot occur without Person Enrich (A5-21) or criteria that
   resolve on title, seniority, tenure or location. The v9 Strategy also carries location
   only as a Filters boundary. The A5-18 relocation classifier (v2) and the scorer v4 pair
   are on `main` at `a5a3e566` but were not applied to this run's database.

## Spend and state left

- Crustdata: 3.03 credits for this ticket (0.03 pool canary, 3.00 Run 6 Search). The
  balance fell from 326.14 to 318.02 because another ticket spent 5.12 credits over the
  same window; every call is in the shared spend log.
- OpenAI: one Strategy generation (12,903 input / 4,390 output tokens); scoring made no
  call.
- Run 6 remains `evaluating`, with 100 pending work items and no claims. Once defect 4 is
  fixed it can be resumed or closed; cancelling would discard the paid Search results.
