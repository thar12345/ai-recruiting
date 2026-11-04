# Evidence files

Canary runs write JSON evidence files under `scripts/local/canary-evidence/`. They are the repository's record that a live run happened, at what commit, on which prompts, within what budget, with what result. They hold identifiers and metrics only.

## Contents

- Files, by pattern
- Top-level keys
- Case keys
- Statuses
- Write rules and the one-shot guard
- The hash-pinned chain
- Prompt pins
- Content rules
- What a reviewer checks
- Other records that are not evidence

## Files, by pattern

| Pattern in `scripts/local/canary-evidence/`          | Writer                          | `formatVersion`                           |
| ---------------------------------------------------- | ------------------------------- | ----------------------------------------- |
| `LOCAL_AI_ACCOUNT_CANARY_EVIDENCE.json`              | `local:ai:canary` execute       | `local-ai-account-canary-v1`              |
| `LOCAL_AI_ACCOUNT_CANARY_CONTINUATION_EVIDENCE.json` | continue                        | `local-ai-account-canary-continuation-v1` |
| `LOCAL_AI_ACCOUNT_CANARY_RESOLUTION_EVIDENCE.json`   | resolve                         | `local-ai-account-canary-resolution-v1`   |
| `LOCAL_AI_WORKFLOW_ACCEPTANCE_EVIDENCE.json`         | accept-workflows                | `local-ai-workflow-acceptance-v1`         |
| `LOCAL_SOURCING_CANARY_EVIDENCE.json`                | `local:sourcing:canary` execute | `local-sourcing-canary-v2`                |
| `LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json`    | attempt N (N from 2)            | `local-sourcing-canary-attempt-v2`        |

A rehearsal report (`local-sourcing-canary-rehearsal-v2`) is written to the operator's `--out` path outside `scripts/local/canary-evidence/` and is never evidence. The `-v2` formats start the chain again for the Exa cohort: no Crust-era file is a predecessor, and the sourcing canary has no `continue` phase.

Paths and writers are in `scripts/local/ai-account-canary-system.ts`, `scripts/local/sourcing-canary-system.ts` and the two `evidenceContents` functions in `ai-account-canary.ts` and `sourcing-canary.ts`.

## Top-level keys

Both families share: `authorization` (`operator`, `project`), `blockers`, `cases`, `cohort`, `commit`, `completedAt`, `formatVersion`, `promptPins`, `reservation`, `startedAt`, `status`.

| Key                        | Meaning                                                                                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `commit`                   | The 40-hex commit the run was confirmed against                                                                                                                                                                           |
| `startedAt`, `completedAt` | ISO times. `completedAt` is null while running                                                                                                                                                                            |
| `blockers`                 | Empty on a started run. `["provider_composition_failed"]` when adapters could not be built                                                                                                                                |
| `cohort`                   | The case plans: ids, limits, expected tool. No prompt or message text                                                                                                                                                     |
| `reservation`              | AI: `a14Usd`, `a15Usd`, `a15LogicalJobs`, `a15MaximumProviderExecutions`, `capUsd`, `totalUsd`, plus prior-spend fields on chained phases. Sourcing: `exaUsdCap`, `exaUsdWorstCase`, `openAiUsdCap`, `openAiUsdWorstCase` |
| `predecessorEvidence`      | `{ path, sha256 }`. Absent on the first file of a chain                                                                                                                                                                   |
| `promptPins`               | See "Prompt pins"                                                                                                                                                                                                         |
| `pricing`                  | AI only: the pricing page URLs used                                                                                                                                                                                       |
| `estimatedCostUsd`         | AI only: the sum over cases, or null if any case could not be priced                                                                                                                                                      |
| `attempt`                  | Sourcing attempt files only: the attempt number                                                                                                                                                                           |

## Case keys

AI case: `caseId`, `elapsedMs`, `errorCategory`, `estimatedCostUsd`, `schemaAccepted`, `semanticAccepted`, `usage` (`inputTokens`, `outputTokens`, `status` of `reported` or `unknown`, `toolCalls`).

Sourcing case adds: `exaCostMicroUsd` (the dollars the case spent at Exa, in micro-dollars; the session ledger's spend is the sum), `errorCode` (`exa_budget_exhausted` when the session ledger refused a call), `failureReason`, `failureIssues` (a list of `{ path, code }`), `ungroundedCompanyIdCount`, `matchCount`, `model`, `observations` (counts and closed labels such as `turnIntent`, `stopReason`, `questionCount`, `providerCalls`), `perRoundModelMs`, `perToolMs`, `tierHistogram`, `toolCounts`, `skipped`, `skipReason`, `toolExpectationMet` and `withinBounds`. The last two are absent from the earliest files.

## Statuses

`CanaryReport.status` and `SourcingCanaryReport.status` can be `blocked`, `failed`, `passed`, `preview` or `running`.

- On disk you will see `running`, `failed` or `passed`. `preview` and `blocked` are printed and never written.
- A file left at `running` means the process died mid-run. It still consumed the one-shot guard. Report it as an interrupted attempt, never as a pass.
- `failed` is a recorded result and the normal predecessor for the next attempt.
- A `passed` file does not authorize a later sourcing attempt: a predecessor must be `failed`.

## Write rules and the one-shot guard

`writeCanaryEvidenceFile` (`ai-account-canary.ts`) writes the first record with `O_EXCL`, so a repeated or concurrent run cannot overwrite it. Later updates write a sibling temp file, sync it, and rename it into place, so a reader never sees a partial file. The existence of a phase's own file is that phase's guard (`cohort_already_attempted`). Deleting a file to rerun it defeats the guard and the chain. Never do it.

## The hash-pinned chain

Each later phase checks that its predecessor's exact bytes still hash to a pinned SHA-256.

- AI canary: the three predecessor hashes are constants in `ai-account-canary-system.ts`. `evidenceMatches` requires a regular file, a single link, no symlink, at most 64 KiB and a matching hash.
- Sourcing canary: `execute` is the first link and has no predecessor. For `attempt <N>` (attempt 2 follows the `execute` file, N follows N-1) the operator passes the hash; no hash is a constant in code. `failedPredecessorEvidenceVerified` requires the same file checks (at most 256 KiB), a matching hash, the expected `formatVersion` (and `attempt` number), and `status` of `failed`. The new file records the pin in `predecessorEvidence`.

`.prettierignore` excludes `scripts/local/canary-evidence/`, where every evidence file lives, because the chain pins exact bytes. The canary's own formatting differs from Prettier's, so a reformat would change the bytes and break the next link. The AI files pass `prettier --check` as written but are chained the same way. Never run Prettier `--write`, an editor format-on-save, or a line-ending conversion on any of them. `pnpm format:check` must pass without touching them.

To read a hash for the next attempt: `sha256sum scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json`. Compare it to the next file's `predecessorEvidence.sha256`. A new AI phase needs its hash added to code in a reviewed change.

## Prompt pins

`promptPins` records which prompt rows a run used, tying evidence to `app.ai_prompt_versions`:

- Sourcing: `capability`, `id`, `model`, `reasoningEffort`, `schemaHash`, `templateHash`, `version`, read from the single active row of each capability. `templateHash` and `schemaHash` are SHA-256 of the stored template text and schema text.
- AI: the same keys plus `schemaJsonHash`, from fixed literals the canary also verifies against the database.
- The chat fixture's `recording.promptVersion` and `templateHash` use the same hash for `sourcing_chat_turn`.

A reviewer matches the pin's version and hash to the prompt migration under review. If the prompt changed after the run, the evidence is stale. Prompt rows, migrations and activation belong to `shipping-a-prompt-version`.

## Content rules

Evidence contains no recruiter text, candidate names, message bodies, candidate or company URLs, criterion text, raw provider errors or credentials. Allowed content is identifiers, hashes, counts, closed labels, durations, token counts, costs and the fixed pricing page URLs.

How the code keeps it so:

- Case outcomes are metadata only (`SourcingCanaryInvocation`).
- `sanitizeSourcingCanaryFailureDetail` keeps at most ten failure issues, each a schema `path` and `code`. Codes must match a closed pattern or become a redacted marker. Ungrounded company ids are only counted.
- Tests prove no synthetic canary input reaches a report (`sourcingCanarySyntheticInputs` in `sourcing-canary.test.ts`).

Before committing a new file, look for stray free text. This lists any string longer than 80 characters; expect no output:

```bash
node -e 'const walk=(v,p)=>{if(typeof v==="string"){if(v.length>80)console.log(p,v.length)}else if(v&&typeof v==="object")for(const k in v)walk(v[k],p+"."+k)};walk(require("./scripts/local/canary-evidence/<file>.json"),"")'
```

If a free-text field appears, stop. Do not commit the file. Report which key held it, not the value.

## What a reviewer checks

1. `status` is `passed`, or `failed` with the failure explained. Never `running`.
2. `commit` is a real, reviewed commit and matches the code under review.
3. `authorization` holds the two expected words and `blockers` is empty.
4. `promptPins` match the prompt migration under review.
5. `predecessorEvidence.sha256` equals `sha256sum` of the named predecessor file, and that file is untouched in the diff.
6. Spend is inside `reservation`. Every case's usage is inside its `cohort` limits.
7. Each case is `schemaAccepted` and `semanticAccepted` with `errorCategory` null, or its failure is explained by closed codes.
8. The key set matches the format version, with no extra free-text keys.
9. The diff adds the evidence file only. It does not modify an earlier link.

## Other records that are not evidence

- Scratch comparison files under `.provena-local-sourcing-eval/` are gitignored measurement. Quote their compare table in the PR. Do not commit them.
- The chat fixture's `recording` block is provenance for the recorded fixture, not canary evidence.
