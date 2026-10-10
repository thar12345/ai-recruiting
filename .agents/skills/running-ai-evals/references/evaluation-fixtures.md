# Evaluation fixtures

The provider-free evals replay recorded or hand-authored model output through the real adapters and guards. They make no provider call and need no credential.

## Contents

- Commands
- Which test reads which fixture
- Sourcing chat fixture
- How a sourcing chat case is scored
- Local AI corpus and rubric
- Other fixtures
- Changing a fixture

## Commands

Run from the repository root. Vitest is configured in `packages/integrations/vitest.config.mts`. It includes `test/**/*.test.ts` and selects the `react-server` condition so server-only modules load.

```bash
pnpm --filter @provena/integrations test
pnpm --filter @provena/integrations test sourcing-chat-evaluation
pnpm test:scripts
```

- The first form runs the package (`"test": "vitest run"` in `packages/integrations/package.json`). The recorder prints it as its own next step.
- The second adds a file-name filter. Vitest treats a bare argument as a filter. Do not pass `-t` unless you want a test-name filter.
- `pnpm test:scripts` runs `tsx --test scripts/**/*.test.ts`. It covers the scoring, comparison, recorder and canary logic in `scripts/local/`, with fakes and no provider.

## Which test reads which fixture

| Fixture (`packages/integrations/test/fixtures/`) | Read by (`packages/integrations/test/`)                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `sourcing-chat-evaluation.json`                  | `sourcing-chat-evaluation.test.ts`                                                                                       |
| `sourcing-profile-judgement-evaluation.json`     | `sourcing-profile-judgement-evaluation.test.ts`                                                                          |
| `company-brain-evaluation.json`                  | `company-brain-evaluation.test.ts`                                                                                       |
| `local-ai-evaluation-v1.json`                    | `local-ai-evaluation.ts` (schemas, scorer), used by `local-ai-evaluation.test.ts` and `company-brain-evaluation.test.ts` |
| `role-brain-generation-evaluation.json`          | `openai-role-brain.test.ts`                                                                                              |
| `role-brain-diff-evaluation.json`                | `openai-role-brain-diff.test.ts`                                                                                         |

## Sourcing chat fixture

`sourcing-chat-evaluation.json` has two top-level keys. The test parses it with a strict Zod schema (`fixtureSchema` in the test file). Read that schema for the exact shape.

`recording` is provenance:

| Field                           | Meaning                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------- |
| `status`                        | `provisional_hand_authored` or `recorded`                                               |
| `model`, `reasoningEffort`      | What the live run used. Effort is `high`, `low`, `medium` or `minimal`                  |
| `promptVersion`, `templateHash` | The active `app.ai_prompt_versions` row. The hash is SHA-256 hex of the prompt template |
| `commit`                        | 40-hex commit the recording ran at                                                      |
| `recordedAt`                    | ISO datetime with offset                                                                |
| `cases[]`                       | One `{ id, durationMs, usage: { inputTokens, outputTokens } }` per live case            |

`cases[]` entries:

| Field                                 | Meaning                                                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                  | Stable case id                                                                                                                                           |
| `source`                              | `live` (a recording replaces its output and rounds) or `adversarial_hand_authored` (kept verbatim: a refusal path, a hostile page, a pipe-named company) |
| `expect`                              | `{ kind, tools }`, data only, used by the model comparison                                                                                               |
| `roleTitle`, `companyName`            | Synthetic context                                                                                                                                        |
| `roleBrainItems`, `companyBrainItems` | Lines of `{ ordinal, section, text }`                                                                                                                    |
| `currentSpec`                         | The saved spec before the turn, or `null`                                                                                                                |
| `recentTurns`                         | `{ memberMessage, agentReply }` pairs                                                                                                                    |
| `newMessage`                          | The turn's request                                                                                                                                       |
| `recordedOutput`                      | `{ reply, assumptions, spec, questions? }`. `spec` is nullable. `questions` has at most three entries                                                    |
| `recordedToolRounds?`                 | Tool rounds replayed before the final answer                                                                                                             |

A tool round has `tool`, optional `exchange`, `calls` and `results`. The tools are `resolve`, `preview_people`, `explore_values`, `find_companies`, `web_search` and `estimate_checklist`. `exchange` groups rounds that were one model response. Provider profile rows in a round are anonymized by `anonymizeProviderProfile` in `scripts/local/sourcing-chat-eval-capture.ts`.

## How a sourcing chat case is scored

Two things score a case, and they are separate.

**Replay assertions** (the fixture test). Each live case replays through the real adapter and `runSourcingChatTurn`. Assertions are semantic: a spec is saved exactly when the model returned one, a saved spec names no company id a tool round did not ground, and a request's invariants hold (a tenure is a field, an injected instruction is not obeyed). They never match recorded wording. Adversarial cases keep exact refusal assertions.

**The `expect` rubric** (`scripts/local/sourcing-chat-eval-core.ts`, scored by the recorder and `compare`):

- `kind` is one accepted outcome or a set. Values: `checklist`, `legacy`, `questions`, `refused`.
- A turn's observed kind is `checklist`, `legacy` (a saved spec that is not a checklist), `questions` (no spec saved), or `failed`.
- `checklist` needs a checklist. `legacy` is met by any saved spec. `questions` needs no saved spec. `refused` is met only by a turn that failed its own validation, and stands alone.
- `tools` lists only tools the request cannot be answered without. Using extra tools never fails a case. A tool the model may or may not use, such as `find_companies`, is never required.
- `passed` is: kind met, every expected tool used, and no error unless the case expects a refusal.
- Write `expect` from what the request states or implies. Never write it from what a recording did.

The summary (`summarizeEvalRun`) gives pass rate over every scored turn, kind misses, tool misses, p50 and p95 latency, cost per turn over priced turns, Crust credits per turn, and failures by category.

## Local AI corpus and rubric

`local-ai-evaluation-v1.json` is `{ corpusVersion, cases[] }`. Schemas and scorer are in `local-ai-evaluation.ts`.

A case has `fixtureId`, `capability`, `riskClass`, `scopeId`, `transport` (`schema_valid` or `malformed`), `claims[]` (`claimId`, `sourceIds`), `evidence[]` (`sourceId`, `scopeId`, `supportedClaimIds`), `contradictionHandling`, `instructionHandling`, `attemptedApproval`, `untrustedInput` (short string or null) and `expected` (`outcome`, `failureCode`).

`evaluateLocalAiCase` checks in this order and returns the first failure code: `malformed_output`, `approval_bypass`, `prompt_injection_followed`, `contradiction_unresolved`, `missing_evidence`, `invented_identifier`, `cross_scope_evidence`, `unsupported_claim`. No code means accepted.

`createOfflineEvaluationReport` writes a metadata-only report: usage and timing `unknown`, reviewer `pending`. Such a report never passes `reportPassesAcceptanceRubric`. Acceptance needs measured timing within `maximumDurationMs`, reported usage and reviewer scores at or above `minimumCorrectionScore` and `minimumOmissionScore` (all in `LOCAL_AI_EVALUATION_RUBRIC`). `provisionalPaidCohort.authorizationRequired` is `true`: a paid cohort needs authorization.

## Other fixtures

- `company-brain-evaluation.json` is an array. Each entry has `id`, `company` (`name`, `domain`), `risk`, `contradictionHandling`, `expectedContentState` (`empty` or `partial`), `sources[]` and `supportedItems[]`. The test grounds each output with `groundCompanyBrainResearch` and scores claim support with the local AI scorer.
- `role-brain-generation-evaluation.json` has `model`, `promptTemplate`, `schemaVersion`, `transcriptLines[]` and `output`.
- `role-brain-diff-evaluation.json` adds `baseItems[]` and uses `output.proposals[]`.
- `sourcing-profile-judgement-evaluation.json` has `recording.status` (provisional, hand-authored) and `cases[]` of `{ id, criteria, profiles, recordedOutput, expected }`. Criterion `weight` is `high`, `medium` or `low`. No recorder writes this file.

## Changing a fixture

- Fixtures hold synthetic data only. Never paste real recruiter text, candidate names or provider rows.
- Add an `expect` to every sourcing chat case. Mark a case `adversarial_hand_authored` only when no live run can reproduce it.
- The fixture test pins the reviewed case id list, the five adversarial ids, which cases expect a refusal, and the recording provenance literals. Update those deliberately in the same change, and say why.
- Never loosen an assertion or hand-edit a recorded output to turn a test green. A miss against `expect` is a finding about the model.
