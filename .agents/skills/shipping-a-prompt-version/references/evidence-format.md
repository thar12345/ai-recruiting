# Evidence for a prompt version

Contents:

- Which evidence a prompt change needs
- Provider-free evidence
- Live evidence files in `docs/`
- Key set of a sourcing canary file
- What a reviewer checks
- Rules

Running anything below is the job of the `running-ai-evals` skill. This file
says what the evidence contains and what a reviewer reads in it.

## Which evidence a prompt change needs

| Capability                   | Provider-free proof (always allowed)                                                                                                                             | Live proof (needs explicit approval)                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `sourcing_chat_turn`         | `packages/integrations/test/sourcing-chat-evaluation.test.ts` over `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`; the drift test           | `pnpm local:ai:sourcing-chat:record`, then `pnpm local:sourcing:canary` |
| `sourcing_profile_judgement` | `packages/integrations/test/sourcing-profile-judgement-evaluation.test.ts` over `packages/integrations/test/fixtures/sourcing-profile-judgement-evaluation.json` | `pnpm local:sourcing:canary` (its cohort includes judgement cases)      |
| Role Brain, Company Brain    | `openai-role-brain.test.ts`, `openai-role-brain-diff.test.ts`, `company-brain-evaluation.test.ts` over their `*-evaluation.json` fixtures                        | `pnpm local:ai:canary` (`scripts/local/ai-account-canary.ts`)           |
| Triage, campaign copy        | Adapter tests under `packages/integrations/test/triage/` and `packages/integrations/test/campaign-copy/`, and the contract tests in `packages/contracts/test/`   | None in the tree for these capabilities                                 |

The fixture shape differs by capability. The sourcing chat and judgement
fixtures carry a `recording` block. The sourcing chat one holds `commit`,
`model`, `promptVersion`, `reasoningEffort`, `recordedAt`, `status` and
`templateHash`. The judgement one holds only `status` while it is `provisional_hand_authored`. Read the zod
schema at the top of each evaluation test before editing a fixture by hand.

## Provider-free evidence

- A case replays a recorded model output through the real adapter with a fake
  sender, then through the same guard and compiler the application uses.
- Assertions are semantic (what the request exists to prove), never the
  recorded wording. A case labelled `adversarial_hand_authored` keeps its exact
  refusal or containment assertion and is not re-recorded.
- A prompt change that alters model-visible behaviour makes the recording stale.
  Say so in the handoff, because only a live run replaces it.
- A schema change needs the fixture outputs to still parse under the changed
  contract. Update fixture outputs only when the contract change requires it,
  and say why.

## Live evidence files in `docs/`

`scripts/local/canary-evidence/LOCAL_*_EVIDENCE.json` files are written by the live canaries. They are
the one-shot guard and the audit record of an approved live run.

- `LOCAL_SOURCING_CANARY_EVIDENCE.json`: attempt 1 of the Exa cohort, from
  `execute` (`local-sourcing-canary-v2`).
- `scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json`: from `attempt`
  (N from 2, `local-sourcing-canary-attempt-v2`); each one is blocked unless
  the previous file (attempt 2 reads the `execute` file) exists with the exact
  SHA-256 the operator pinned on the command line.
- `scripts/local/canary-evidence/LOCAL_AI_ACCOUNT_CANARY_*_EVIDENCE.json` and
  `LOCAL_AI_WORKFLOW_ACCEPTANCE_EVIDENCE.json`: the Role Brain and Company
  Brain account canary and workflow acceptance.

The writers are `scripts/local/sourcing-canary.ts` (usage string at the end of
the file) and `scripts/local/ai-account-canary.ts`. Both are preview by
default. Do not create, edit or delete one of these files by hand.

## Key set of a sourcing canary file

Taken from an attempt report written by `scripts/local/sourcing-canary.ts`
(`formatVersion` `local-sourcing-canary-attempt-v2`). The Crust-era chain
(`-v1`) is retired and no pinned file carries over; the working tree keeps none.
Top level keys, sorted:

`attempt`, `authorization`, `blockers`, `cases`, `cohort`, `commit`,
`completedAt`, `exaSpend`, `formatVersion`, `predecessorEvidence`,
`promptPins`, `reservation`, `startedAt`, `status`.

| Key                   | Holds                                                                                                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorization`       | `operator`, `project`: the two names the operator confirmed on the command line.                                                                                                         |
| `blockers`            | A list. Empty when nothing stopped the run.                                                                                                                                              |
| `cohort`              | One planned entry per case: `id`, `capability`, `model`, `acceptance`, `expectedTool`, `inputTokenLimit`, `outputTokenLimit`, `toolCallLimit`, `webSearchLimit`, `exaCostLimitMicroUsd`. |
| `exaSpend`            | `capMicroUsd` (the Exa session cap) and `spentMicroUsd` (what the cases cost as the session ledger charged it).                                                                          |
| `cases`               | One measured entry per case. Keys are listed below.                                                                                                                                      |
| `commit`              | The commit the operator confirmed. The run is refused unless the tracked code matches it.                                                                                                |
| `predecessorEvidence` | `path` and `sha256` of the earlier file. Absent in the first file.                                                                                                                       |
| `promptPins`          | One entry per capability: `capability`, `id`, `version`, `model`, `reasoningEffort`, `schemaHash`, `templateHash`. Whatever active row was read.                                         |
| `reservation`         | `exaUsdCap`, `exaUsdWorstCase`, `openAiUsdCap`, `openAiUsdWorstCase`: the budget reserved before the first call.                                                                         |
| `status`              | `passed` or `failed` in the files present.                                                                                                                                               |

Each entry in `cases`: `caseId`, `model`, `elapsedMs`, `estimatedCostUsd`,
`usage` (`inputTokens`, `outputTokens`, `toolCalls`, `status`), `toolCounts`,
`exaCostMicroUsd`, `schemaAccepted`, `semanticAccepted`, `withinBounds`,
`toolExpectationMet`, `ungroundedCompanyIdCount`, `matchCount`,
`tierHistogram`, `observations`, `perRoundModelMs`, `perToolMs`, `errorCategory`,
`errorCode`, `failureIssues`, `failureReason`, `skipped`, `skipReason`.

The Role Brain and Company Brain files share `authorization`, `blockers`,
`cases`, `cohort`, `commit`, `completedAt`, `estimatedCostUsd`, `formatVersion`,
`pricing`, `promptPins`, `reservation`, `startedAt` and `status`, and their
`promptPins` entries carry `schemaJsonHash` instead of `reasoningEffort`.

## What a reviewer checks

1. `status` is `passed` and `blockers` is empty. A `failed` file is a record of
   a failed attempt, not proof for the change.
2. `commit` is the commit under review, and `promptPins` names the version,
   model, reasoning effort and both hashes the migration inserts. The template
   hash is the SHA-256 of the template text. The schema hash is the SHA-256 of
   the stored schema as PostgreSQL prints it. The migration computes both.
3. Every case that was not skipped has `schemaAccepted` true, `semanticAccepted` true,
   `withinBounds` true and `errorCategory` null. A false `toolExpectationMet`
   is a recorded finding about the model's tool choice, not a failure, and the
   reviewer reads it for whether the prompt now steers the model away from a
   tool.
4. `ungroundedCompanyIdCount` is 0 where it is reported. A saved spec must not
   name a company id no tool round returned.
5. The summed `estimatedCostUsd` stays inside `reservation.openAiUsdCap` and
   the summed `exaCostMicroUsd` (`exaSpend.spentMicroUsd`) inside the Exa cap.
   A case with `errorCode` `exa_budget_exhausted` stopped the run on the Exa
   session cap: report the spend, do not raise the cap to pass.
6. `predecessorEvidence.sha256` matches the earlier file.
7. The file holds no secret, token, profile or personal data. The writers
   project only bounded fields. If one appears, stop and report it.

## Rules

- A live run, a recording and a comparison all spend provider money. Each needs
  the user's explicit, task-specific approval that names the budget
  (`AGENTS.md`, "Security and authority").
- Never change the active prompt from a model comparison alone. A change of
  model or effort is its own reviewed prompt migration.
- Evidence describes the commit and prompt it ran on. Any later change to the
  template, schema, model or effort makes it history, not proof.
