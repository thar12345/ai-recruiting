# Autonomous sourcing fit judge

The fit judge reads one profile at a time against the whole picture of a Role. It runs inside the persona round
in [autonomous-sourcing-persona-cycle.md](autonomous-sourcing-persona-cycle.md) and judges the people the round
stored. The batch judge in [autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md) stays for the
per-company round and reads up to eight profiles a call.

A call carries one profile, the brief the round pinned (see
[autonomous-sourcing-brief.md](autonomous-sourcing-brief.md)), the persona that found the person as its objective
fields, and the Role's lessons. The model answers every must-have and nice-to-have with quotes, names the
anti-patterns it found, and gives a verdict, a reason, one line on what is still to check and a confidence. Code
decides what the answer is worth. Strong and maybe results become `queued` for review, a no is `hidden`.

## Flow

1. The round reads its gate, then runs `pin-fit-judge-prompt`. `private.pin_autonomous_sourcing_fit_judge_prompt`
   pins the one active `autonomous_sourcing_fit_judge` prompt row on the cycle. With none active it answers
   `unavailable`, and the round skips every stage and closes with `judge_prompt_unavailable`, having spent nothing.
2. After `hand-over-to-judging`, `judge-fit-<round>` calls `runAutonomousSourcingFitJudgeStep` in
   `packages/application/src/autonomous-sourcing/fit-judge.ts`. The first step claims the round and reads the
   candidates through `private.load_autonomous_sourcing_fit_judge_stage`.
3. The step ranks the candidates by how close their titles are to the titles of the persona that found them. Ties
   keep the order the door listed them in. It keeps the policy's judged-per-cycle limit of them.
4. `private.plan_autonomous_sourcing_fit_judgements` saves one single-result batch for each kept profile before any
   call is paid for. The plan is written once for a round, and a repeat answers `replayed`.
5. For each queued batch the step runs waves of profiles in parallel inside a time budget of the step. For each
   call, `private.begin_autonomous_sourcing_fit_judgement` checks both caps and the Role, writes the AI run and
   claims the batch. The adapter calls the model. `private.settle_autonomous_sourcing_fit_judgement` records it.
6. A step that runs out of time with profiles left answers `fit_yielded`, and the round runs another step. A
   rate-limited judge answers `fit_backoff` with a time, and the round sleeps until then in `fit-judge-backoff-<n>`.
7. `close-fit-judge-stage` calls `private.close_autonomous_sourcing_fit_judge_stage`, which settles batches still
   queued as not reached. Their results wait for the next round's plan.

## Attempts and turns

A profile gets two attempts. An attempt is the answer and, when code rejected part of it, one repair turn. The
AI run key of a call is `autonomous-sourcing-fit-judge:<batch>:<n>` with `n = (attempt - 1) * 2 + turn`, so one
key is never sent twice.

| Settle kind         | Meaning                                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| `answered`          | A usable answer. It writes the judgement and moves the result.                                              |
| `repair_requested`  | A first turn code could partly use. It keeps the rejection codes and ids, no text.                          |
| `provider_failed`   | The call failed. It writes no judgement and uses an attempt.                                                |
| `judge_unavailable` | A failure no later call can pass: configuration, authentication, credits or permission. It uses no attempt. |

A protected attribute in the reason, the still-to-check line or an inference makes an answer `invalid`. It is not
repaired and the next attempt starts again. A result still waiting after the second attempt becomes `not_judged`.
The first turn of a repair is never stored, because it quotes the profile. Only the rejections are, in
`fit_repair_json`.

## What the judge sees

`toAutonomousSourcingFitProfile` projects the profile as version 2 of the fit projection, a fit judgement stores
that version. The projection leaves out an employment entry's company id, the current employer's description and
school dates. The judge gets no name, link, photo, company growth, funding or headcount, employer stage or signal of
willingness to move. A separate step reads those after the verdict, see
[autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md). The persona has no label and no rationale. The brief items carry short ids (`m1`, `n1`, `a1`)
and the model never sees a person, result or Role Brain identifier. Past decisions are sent as examples when the
cycle pinned a lessons version that keeps any, see [autonomous-sourcing-persona-lessons.md](autonomous-sourcing-persona-lessons.md).

## Rules code applies

`resolveAutonomousSourcingFitJudgeOutput` in `packages/contracts/src/autonomous-sourcing-fit-judge.ts` applies the
rules of `packages/domain/src/autonomous-sourcing/fit-verdict.ts`.

- A reading counts only with at least one quote that appears verbatim on the profile and passes the protected
  attribute screen. Otherwise it reads `cant_tell`.
- An inferred must-have needs its line, and a `not_met` that only states silence reads `cant_tell`.
- Any final `not_met` or verified anti-pattern is `no`. `strong` needs a must-have and every must-have `met`.
- A person outside the Role's seniority band is `no`. The final verdict is never higher than the model's.
- `fit_rank` counts the nice-to-haves finally `met` and never changes a verdict.

## Data

The judge stores into existing tables. No table is added.

| Table                                       | What the fit judge adds                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `app.autonomous_sourcing_judgements`        | Eleven nullable `fit_*` columns, the pinned `brief_id` and `role_persona_version_id`, and the repair record. |
| `app.autonomous_sourcing_judgement_batches` | One batch for each profile. The batch's AI run is the current call.                                          |
| `app.autonomous_sourcing_cycles`            | `judged_count` and `queued_count` rise in the settle transaction and never on a replay.                      |
| `app.ai_prompt_versions`                    | The inactive row `autonomous_sourcing_fit_judge` version 1.                                                  |

A fit row has `fit_schema_version = 1` and `projection_version = 2`, and keeps `must_have_readings_json` and
`anti_patterns_json` as empty lists so no reader of the old shape misreads it. The table's bound check is branched on
`fit_schema_version`: an old row meets the old rules, a fit row the fit rules. `private.autonomous_sourcing_fit_judgement_is_bounded`
is the SQL twin of the domain rules. The shared `packages/domain/src/autonomous-sourcing/fit-verdict.vectors.json` pins both.

Two foreign keys pin a fit row: `autonomous_sourcing_judgements_brief_fkey` on `(brief_id, role_id)` and
`autonomous_sourcing_judgements_persona_version_fkey`. The judge never touches the persona counters. They
belong to the persona statistics, which read these judgements as they read any other.

## Doors

Every door is worker only and checks the round's claim.

| Door                                                   | Outcomes                                                                                                          |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `private.pin_autonomous_sourcing_fit_judge_prompt`     | `pinned`, `replayed`, `unavailable`, `stale`, `not_found`                                                         |
| `private.load_autonomous_sourcing_fit_judge_stage`     | `loaded`, `prompt_unavailable`, `stale`, `not_found`, `invalid_request`                                           |
| `private.plan_autonomous_sourcing_fit_judgements`      | `planned`, `replayed`, `stale`, `not_found`, `invalid_request`                                                    |
| `private.begin_autonomous_sourcing_fit_judgement`      | `admitted`, `busy`, `already_settled`, `repair_unavailable`, `role_inactive`, `prompt_unavailable`, a cap, others |
| `private.load_autonomous_sourcing_fit_judge_examples`  | `loaded`, `stale`, `not_found`, `invalid_request`                                                                 |
| `private.settle_autonomous_sourcing_fit_judgement`     | `settled`, `replayed`, `stale`, `invalid_request`, `not_found`                                                    |
| `private.close_autonomous_sourcing_fit_judge_stage`    | `closed`, `replayed`, `invalid_state`, `stale`, `not_found`                                                       |
| `private.redact_expired_autonomous_reject_profiles_v2` | Wraps the v1 door and blanks the fit text of rows whose profile snapshot was blanked. The v3 door wraps it.       |

`private.autonomous_sourcing_fit_judge_eligible` lists what a round may judge, at most 1,000: results waiting or
left not judged, with a readable profile of the same person, an employer not above the client or waiting for a
lookup, and a target company no rule excludes. The plan refuses a list of another size than the smaller of the
policy's limit and the eligible results.

## Caps and cost

`begin` checks the cycle cap and the monthly Role cap, counting every claimed batch at the in-flight reserve. A cap
or an inactive Role ends the stage with a stop reason. `settle` charges the calculated cost, or the reserve when
none is known, to the batch and the cycle. `private.autonomous_sourcing_cycle_spend` has an arm for the fit judge's
calls, so the two charged amounts still add up to `cycles.cost_micro_usd`.

| Stop reason                                                 | Cause                                                                                                           |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `judge_prompt_unavailable`                                  | No active prompt at the pin, or the pinned one was retired.                                                     |
| `judge_unavailable`                                         | A call failed with a code that no later call can pass: no configuration, authentication, credits or permission. |
| `judge_budget_exhausted`                                    | The sixty judge rounds of the function are used.                                                                |
| `cycle_cap_reached`, `monthly_cap_reached`, `role_inactive` | `begin` refused a call.                                                                                         |

## Gates and authority

| Gate or rule         | What it guards        | Fail-closed behaviour                                              |
| -------------------- | --------------------- | ------------------------------------------------------------------ |
| An active prompt row | The whole judge stage | The round skips every stage and closes `judge_prompt_unavailable`. |
| `OPENAI_API_KEY`     | The adapter           | A twin answers `configuration_unavailable` and the stage stops.    |
| Worker role only     | Every door above      | Execute is granted to `provena_worker` alone.                      |

## Components

| Layer       | File                                                                             |
| ----------- | -------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/fit-judge.ts`                           |
| Rules       | `packages/domain/src/autonomous-sourcing/fit-verdict.ts`                         |
| Contract    | `packages/contracts/src/autonomous-sourcing-fit-judge.ts`                        |
| Application | `packages/application/src/autonomous-sourcing/fit-judge.ts`                      |
| Adapter     | `packages/integrations/src/autonomous-sourcing/openai-fit-judge.ts`              |
| Repository  | `packages/database/src/autonomous-sourcing/fit-judge-repository.ts`              |
| Function    | `apps/workflows/src/inngest/run-autonomous-sourcing-persona-cycle.ts`            |
| Migration   | `supabase/migrations/20261130022912_autonomous_sourcing_fit_judge.sql`           |
| pgTAP       | `supabase/tests/371_autonomous_sourcing_fit_judge.test.sql`                      |
| Catalogue   | `scripts/database/autonomous-sourcing-fit-judge-catalogue.test.ts`               |
| Integration | `apps/workflows/testkit/verify-autonomous-sourcing-persona-cycle-integration.ts` |

The catalogue test fails when a door's outcomes or a closed list differs between SQL, the domain and the
application's failure codes.

## Invariants

- A call is never sent twice under one AI run key. A crash leaves the batch claimed, and the next claim settles it
  as interrupted and charged.
- Intent is saved before a call: the plan writes every batch and `begin` writes the AI run before the model is
  asked. No model call runs inside a database transaction.
- A step output and a log line carry ids, codes and counts. A reason, quote, inference, profile, persona or brief
  text never leaves a step.
- A replayed settle writes nothing and adds nothing to the counters.
- The prompt row is seeded inactive. Nothing activates it, and the local prompt tooling pins its digests in
  `scripts/local/ai-prompts.ts`. A candidate row is tried against past decisions with a fit replay, see
  [autonomous-sourcing-fit-judge-replay.md](autonomous-sourcing-fit-judge-replay.md), and against the fixtures in
  `scripts/local/fit-judge-evaluation.json`, before it is activated.

## Known gaps

- The fit replay sends no examples, see [autonomous-sourcing-fit-judge-replay.md](autonomous-sourcing-fit-judge-replay.md).
