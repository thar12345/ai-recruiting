# Runbook: Autonomous judge replay

Covers three kinds of replay: a judge prompt row, a learning prompt row on a time split (the section "Learning replay" below), and the fit judge on one Role's decisions (the section "Fit judge replay" below).

Mixed. Local steps are local-disposable. `staging` is hosted: read `guardrails.md` first and stop for approval. `production` runs only through `autonomous-judge-replay-production.yml`; a local shell cannot satisfy its guard. A `request` queues a worker that makes paid model calls with the worker's provider key, so it spends money. `estimate` and `report` spend nothing.

Contents: trigger, commands, request file, outcomes, local steps, hosted steps, reading the report, verification, rollback, evidence, drift.

## Trigger

An owner wants to know how a candidate autonomous sourcing judge prompt row would have judged the results Members already decided, before the row is activated. A replay of the active row is also valid and gives the run-to-run baseline. The design is in `docs/architecture/autonomous-sourcing-judge-replay.md`.

A replay never activates, retires or changes a prompt row, and it changes no verdict, decision or engine figure. Activation is a separate migration, see `shipping-a-prompt-version`.

## Commands in the tree

| Command                                                                                                   | Source                                         | Effect                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --silent ai:judge-replay estimate --environment <local\|staging\|production> --request-file <path>` | `scripts/operators/autonomous-judge-replay.ts` | Read-only transaction, rolled back. Answers what the request would select, skip and cost. No lock, no idempotency record, no event. The file still carries every request key, and the estimate ignores the idempotency key. |
| `pnpm --silent ai:judge-replay request --environment <local\|staging\|production> --request-file <path>`  | `scripts/operators/autonomous-judge-replay.ts` | Writes the replay, its results, a job run, an audit row and one outbox event. The worker then judges. Paid.                                                                                                                 |
| `pnpm --silent ai:judge-replay report --environment <local\|staging\|production> --request-file <path>`   | `scripts/operators/autonomous-judge-replay.ts` | Reads a replay as counts and scores in a read-only transaction.                                                                                                                                                             |
| `.github/workflows/autonomous-judge-replay-production.yml`                                                | `.github/workflows/`                           | The only production path (below).                                                                                                                                                                                           |

The command runs as `provena_release_operator` and reads no provider key. Output is one line of JSON with identifiers, counts and closed codes.

## Learning replay

An owner wants to know how a candidate `autonomous_sourcing_learning` prompt row would have rebuilt one Role's learnings from the decisions made before a cut-off, and how the Members' decisions made after it compare with a judge that read those learnings. The design is in `docs/architecture/autonomous-sourcing-learning-replay.md`. The row is read by id, may be inactive and never retired, and needs version 1's output schema. A learning replay writes nothing to the Role's learnings and never changes a prompt row.

The request file has the exact keys `kind` (`learning`), `actorMemberId`, `actorAuthUserId`, `learningPromptVersionId`, `roleId` (one Role, never null), `testCycleNumber` (a whole number, or null for the newest decided cycle), `maxDecisions`, `costCapMicroUsd` (450000 to 50000000: room for one learning call and one judge batch), `acceptedMaxModelCalls`, `idempotencyKey` and `correlationId`. `report` takes `replayId` alone, as before.

1. Run `estimate` first. It prints the test and training cycle numbers, the cut-off, the training and scored counts, the expected and most model calls and the most cost, and writes nothing. It ignores `acceptedMaxModelCalls`, which may be null.
2. Send `request` only with `acceptedMaxModelCalls` at least the printed most model calls. A lower number answers `estimate_exceeded` with the fresh figures and writes nothing; a request without one is refused before any database call. Use a new `idempotencyKey` for each request.
3. Read `report`. The `learning` block holds the cycle numbers, the cut-off, version numbers, attempts, cost, the training and scored counts, the lines kept and screened out, the lines and examples written and the drop counts. It never holds a line, an example or a note.

| Outcome                                                                                                             | Meaning                                                                                            | Exit |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---- |
| `estimated`, `requested`, `replayed`                                                                                | The estimate was read, the replay was queued, or the key was already used for it.                  | 0    |
| `estimate_exceeded`                                                                                                 | The accepted maximum is below the most model calls. Nothing was written.                           | 1    |
| `too_few_decided_cycles`                                                                                            | The Role has no decided cycle before its newest decided cycle. Decided is the policy's percent.    | 1    |
| `test_cycle_not_found`, `test_cycle_not_decided`                                                                    | The named cycle does not exist, or its Members decided too little of what it showed.               | 1    |
| `learning_prompt_not_found`, `_retired`, `_schema_unsupported`                                                      | The row is not a learning row, is retired, or has another output schema than version 1's.          | 1    |
| `judge_prompt_retired`                                                                                              | The judge prompt the test cycle pinned is retired.                                                 | 1    |
| `no_training_decisions`, `nothing_to_replay`                                                                        | No training decision or no scored decision is left after consent. Read the counts of the estimate. | 1    |
| `cost_cap_too_low`, `invalid_request`, `role_not_found`, `actor_forbidden`, `replay_active`, `idempotency_conflict` | As for a judge replay.                                                                             | 1    |

The learning step stops the replay, with no batch judged, as `learning_prompt_unavailable`, `learning_output_invalid`, `learning_agent_unavailable`, `learning_provider_failed`, `learning_completion_refused`, `consent_withdrawn` or `cost_cap_reached`; the replay then ends `completed` with that stop reason.

The learning call and the judge are samples. To read the effect of a candidate prompt, replay the active learning row on the same Role and the same test cycle too, and read the difference between the two agreement differences. Local steps are the same as below with `--environment local`; do not request locally unless a paid local run is intended.

## Fit judge replay

An owner wants to know how a candidate `autonomous_sourcing_fit_judge` prompt row would have judged one Role's decided profiles, one profile to a call with the Role's brief, before the row is switched on for that Role. The design is in `docs/architecture/autonomous-sourcing-fit-judge-replay.md`. The row is read by id, may be inactive, must not be retired and needs version 1's output schema. A fit replay writes nothing to a Role, a brief or a prompt row, and changes no verdict or decision. The worker builds, screens and pins the Role's brief for the replay, so the Role needs an approved Role Brain with a seniority band, a Company Brain and a client stage; without them the request answers `brief_not_ready`.

The request file has the exact keys `kind` (`fit`), `actorMemberId`, `actorAuthUserId`, `promptVersionId`, `roleId` (one Role, never null), `maxDecisions` (1 to 1000), `costCapMicroUsd` (200000 to 50000000), `acceptedMaxModelCalls`, `idempotencyKey` and `correlationId`. `report` takes `replayId`, and `compareWithReplayId` as well to cross the fit verdicts with a completed batch judge replay of the same Role.

1. Run `estimate` first. It prints the scoped, selected and skipped counts, the most model calls (four for each selected decision: one profile to a call, two attempts of up to two calls) and the most cost (the judge's reserve for each call), and writes nothing. It ignores `acceptedMaxModelCalls`, which may be null.
2. The owner approves the Role, the cost cap and the accepted maximum by name. Send `request` only with `acceptedMaxModelCalls` at least the printed most model calls. A lower number answers `estimate_exceeded` with the fresh figures and writes nothing; a request without one is refused before any database call. Use a new `idempotencyKey` for each request. The most cost is a ceiling the reserve sets, not a forecast: the replay stops at the cap, and `report` shows what it did cost.
3. Read `report` until the replay completes. A fit replay prints the batch judge report, then `fit` and `passMarks`. `fit` holds the pinned brief, how many results were decided under another Role Brain version, the repair rate, the invalid answers by reason, the inferred-reading figures, the strong-approval figures, the approvals the judge would have rejected, the cost per profile and what a round at the policy's limit would cost, and with a comparison the cross cube. It never holds a profile, a reason, a quote or a reading. A rate under 10 results reads `too_few`.
4. Record the pass marks beside the replay id: `approvals_rejected` (at most one in ten approved decisions the judge would not have shown, an invalid answer counted as rejected), `strong_over_maybe` (strong approved at least twice as often as maybe, and at least once) and `replay_decisions` (at least fifty). The fourth mark, no invalid answer on the injection fixtures, is read from the fit judge fixture evaluation (`scripts/local/fit-judge-evaluation.test.ts`, part of `pnpm test:scripts`), not from a replay. A mark that reads `too_few` has not passed.

Fit-only outcomes: `brief_not_ready` (the Role cannot yet have a brief), `prompt_schema_unsupported` (the row's output schema is not version 1's) and `estimate_exceeded`. The replay can stop as `brief_not_ready` after the request when the Role's brief could not be built from its current sources; no call is made then. The other outcomes and stop reasons are as for a judge replay. A fit replay and a judge replay share the one active replay rule.

## Request file

A file of at most 4096 bytes, one JSON object, never a command-line flag, because pnpm prints a script's arguments unless it runs with `--silent`. `estimate` and `request` take exactly these keys: `actorMemberId`, `actorAuthUserId`, `promptVersionId`, `roleId` (null for every Role), `maxDecisions` (1 to 1000), `costCapMicroUsd` (200000 to 50000000, millionths of a dollar), `idempotencyKey` and `correlationId`. `report` takes `replayId` alone. Use a new `idempotencyKey` for each request; the same key with the same values answers `replayed`, and with other values `idempotency_conflict`. Only `replay_active` and `nothing_to_replay` are stored with the key, because the door writes the key before it looks at the active replay and the selection; a retry with the same key keeps answering the stored one for 7 days, so use a new key to try again (see `replay_active` below). `actor_forbidden`, `invalid_request`, `cost_cap_too_low`, `prompt_not_found`, `prompt_retired` and `role_not_found` are answered before any record is written, so the same key can be sent again once the cause is fixed. An estimate stores nothing.

A replay over one Role is the default. A replay over every Role splits its cost by Role.

## Outcomes

| Outcome                               | Meaning                                                                                                                                                                                                                                                                                                  | Exit |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `estimated`, `requested`, `replayed`  | The estimate was read, the replay was queued, or the key was already used for it.                                                                                                                                                                                                                        | 0    |
| `replay_active`                       | Another replay is queued or judging. The answer carries no replay id; the active replay's id is in the receipt of the request that queued it. Retrying the same file keeps answering the stored `replay_active` for 7 days, so wait until that replay ends (`report`), then send a new `idempotencyKey`. | 1    |
| `prompt_retired`, `prompt_not_found`  | The row is retired, or is not an `autonomous_sourcing_judgement` row.                                                                                                                                                                                                                                    | 1    |
| `cost_cap_too_low`, `invalid_request` | The cap is under one batch reserve, or a number or id is out of range.                                                                                                                                                                                                                                   | 1    |
| `nothing_to_replay`                   | No decision is eligible. Read the skip counts of the estimate. The answer is stored with the key, so use a new key once there is something to replay.                                                                                                                                                    | 1    |
| `role_not_found`, `actor_forbidden`   | The Role does not exist, or the Member is not active.                                                                                                                                                                                                                                                    | 1    |
| `idempotency_conflict`                | The key was used for different values.                                                                                                                                                                                                                                                                   | 1    |

A usage error prints the usage text and exits 2. Any other failure prints `Autonomous judge replay command failed.` and exits 1.

## Local steps (approval: none, local disposable)

1. Run `pnpm local:setup`. The local database has the active judge row and no replay.
2. Estimate only: write a request file with the local Member ids and run `estimate --environment local` with `DIRECT_URL` set to the local owner URL on `127.0.0.1:54322`. Grant the role first if needed: `grant provena_release_operator to postgres with inherit false, set true`.
3. A `request` locally queues an event and, with the workflow service running and a provider key, spends. Do not request unless a paid local run is intended. Tests use injected fakes.
4. The race proof is `pnpm test:autonomous-sourcing-judge-replay-concurrency`.
5. Afterwards run `pnpm db:reset` and then `pnpm local:setup` so no replay row is left.

## Hosted steps (approval: EXPLICIT each)

| #   | Step                                                                                                                                               | Approval              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 0   | The change is released through the normal staging-to-production release and the schema head is the replay head or later (`/api/ready`).            | Release approval      |
| 1   | Staging rehearsal from a protected operator shell: `estimate`, then `request` with a small cost cap, then `report`. Verify the project ref first.  | EXPLICIT each         |
| 2   | Production estimate: dispatch the workflow with `action=estimate`.                                                                                 | EXPLICIT at that time |
| 3   | Production request: dispatch with `action=request`, a cost cap the owner approved and a new key. Then dispatch `action=report` until it completes. | EXPLICIT, spends      |

`gh workflow run autonomous-judge-replay-production.yml --ref production-release -f action=<estimate|request|report> -f request_json='<json object>' -f confirm_production_project_ref='<production-project-ref>'` (approval: EXPLICIT, hosted workflow dispatch)

The workflow runs in the `production` environment and checks the branch and SHA, the repository, that the refs are distinct 20-character values, that the typed ref equals production, and region `us-east-1`. Inputs reach the shell as environment variables and the request is written to a temporary file that is removed on exit. Inputs are visible in the run: they hold ids and numbers only.

## Reading the report

`report` prints the replay row, how its results ended and the scores of `scoreAutonomousJudgeReplay`. Read the human agreement of the replay beside the original, the missed good and the expected noise. A rate under 10 results reads too few. The `queue` and `sample` populations are shown separately. A replay with `stopReason` `cost_cap_reached`, `prompt_unavailable`, `judge_unavailable` or `rounds_exhausted` judged only part of what it selected; the rest are `not_reached`.

## Verification

- `estimate` and `request` agree on `selectedCount` for the same data.
- The replay reaches `completed` or `failed`. A large replay judges for many rounds, so `judging` for longer than an hour is normal while it makes progress. Only a replay nothing has touched for an hour is ended by the next request, as `run_lost`.
- The prompt row is unchanged: active, retired and digest columns as before.
- The replay spend shows on its own line of the outcome metrics and no cycle cost changed.

## Rollback

A replay cannot be undone and holds counts only. A stuck replay ends when the next request is made: as `dispatch_lost` when it was still `queued` an hour after it was written (its event was never delivered), or as `run_lost` when it was `judging` and nothing has claimed, released or finished it for an hour (a cancelled run or a rolled-back worker). It ends as `failed` with `workflow_retries_exhausted` when the worker's retries end. Do not edit a replay row by hand.

## Evidence to record

Environment, the command or workflow run id, the outcome line, the replay id, the prompt row id, the cap, the stop reason, the deployed SHA and the schema head. No Member email, ref or URL.

## Drift notes

- unverified: no hosted environment has run this command or workflow. Check the hosted schema head and the `production` environment before the first dispatch.
- A replay does not repeat a batch, so one sample of the model is the answer. Compare it with the expected noise figure.
