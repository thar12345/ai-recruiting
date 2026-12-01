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

`sourcing-chat-evaluation.json` has two top-level keys. The test parses it with a strict Zod schema (`fixtureSchema` in the test file). Read that schema for the exact shape. It replays the search-provider chat agent (prompt v24, envelope `schemaVersion` 6): five `live` and four `adversarial_hand_authored` cases, all hand-authored and synthetic until the owner re-records (`recording.status` is `provisional_hand_authored`; see `live-recording.md`).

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
| `expect`                              | `{ kind, tools }`, data only, used by the model comparison. `tools` admits `company_lookup` only                                                         |
| `roleTitle`, `companyName`            | Synthetic context                                                                                                                                        |
| `roleBrainItems`, `companyBrainItems` | Lines of `{ ordinal, section, text }`                                                                                                                    |
| `jobDescription`                      | The Role's job description text, or `null`                                                                                                               |
| `currentPersona`                      | `{ promptText, spec }` the thread stands on, or `null`                                                                                                   |
| `recentTurns`                         | `{ memberMessage, agentReply, answers, questions }` for earlier turns                                                                                    |
| `answers`                             | This turn's answers to an earlier question bundle (an option, or free text), or `null`                                                                   |
| `newMessage`                          | The turn's request                                                                                                                                       |
| `recordedOutput`                      | The v6 envelope: `{ schemaVersion, kind, reply, assumptions, components, questions, proposal }`                                                          |
| `recordedToolRounds`                  | `company_lookup` rounds replayed before the final answer                                                                                                 |

A tool round has `tool` (only `company_lookup`), `calls` (`{ query, numResults }`) and `results` (`{ companies, costMicroUsd }`, one per call). `web_search` rounds are not in the fixture: its strict schema cannot replay a hosted search, so the recorder keeps them in the scratch run file and in `toolsUsed` only. Company entities keep their names and ids; `sanitizeCompanyLookupResult` in `scripts/local/sourcing-chat-eval-capture.ts` refuses any person-shaped key.

## How a sourcing chat case is scored

Two things score a case, and they are separate.

**Replay assertions** (the fixture test). Each live case replays through the real adapter and `runSourcingChatTurn`. Assertions are semantic: a spec is saved exactly when the model returned one, a saved spec names no company id a tool round did not ground, and a request's invariants hold (a tenure is a field, an injected instruction is not obeyed). They never match recorded wording. Adversarial cases keep exact refusal assertions.

**The `expect` rubric** (`scripts/local/sourcing-chat-eval-core.ts`, scored by the recorder and `compare`):

- `kind` is one accepted outcome or a set. Values: `answer`, `clarify`, `proposal`, `acknowledge`, `refused`.
- A turn's observed kind is read only from the completed turn's `turnIntent` (`answer`, `clarify`, `proposal` or `acknowledge`), or `failed` for a turn that did not complete. The spec says nothing about it.
- A kind is met by the same observed kind. `refused` is met only by a turn that failed its own validation, and stands alone.
- Question count and proposal presence are derived from the kind, not stored: a `clarify` turn must carry one to three questions and a `proposal` turn a proposal with a query plan. The comparison reports the observed counts and counts a miss when they disagree with the kind.
- `tools` lists only tools the request cannot be answered without (`company_lookup`). Using extra tools, `web_search` included, never fails a case.
- `passed` is: kind met, every expected tool used, and no error unless the case expects a refusal.
- Write `expect` from what the request states or implies. Never write it from what a recording did.

The summary (`summarizeEvalRun`) gives pass rate over every scored turn, kind misses, tool misses, p50 and p95 latency, cost per turn over priced turns, Exa dollars per turn (`exaUsdPerTurn`), and failures by category.

## Fit judge and willingness fixtures

`scripts/local/fit-judge-evaluation.json` and `scripts/local/move-read-evaluation.json` are read by `scripts/local/fit-judge-evaluation.test.ts` and `scripts/local/move-read-evaluation.test.ts`, which parse them with `parseFitJudgeEvalFixture` and `parseMoveReadEvalFixture` in `scripts/local/judge-eval-core.ts`. Both are synthetic: every Role, Company, profile and fact is invented. `recording.status` is `provisional_hand_authored` until the owner records them live.

- The fit fixture has nine `live` cases, one for each focus of `fitJudgeEvalFocuses`, and three `adversarial_hand_authored` twins that prove the code: a paraphrased quote (repair turn), a protected remark (fresh attempt) and an obeyed injection (verdict lowered to `no`). Each case holds an SL-02 brief, an optional persona, learnings, an Exa v5 `profileJson`, `expect` and `recordedOutputs` (one per model call, in order).
- The willingness fixture has five `live` cases (two are `not_enough_data`, decided by code with no call, and three are scored five times each) and three adversarial cases (an uncited factor, all factors uncited, a protected summary).
- The replay runs through `runAutonomousSourcingFitEvalCase` and `runAutonomousSourcingMoveEvalCase` in `packages/testkit/src/autonomous-sourcing-judge-evals.ts` with a scripted model. The engine's own request builder, resolver and repair rule run unchanged, so only the model is a fake.
- `expect` compares verdicts, readings, bases, attempt and call counts and rejection codes, never wording. Write it from what the Role implies, never from what a recording did.
- The prompt text is read from the migration that seeds it and checked against `reviewedLocalPrompts` by `scripts/local/judge-eval-prompts.ts`. A prompt change moves the pin, which fails the replay until the fixtures are re-recorded.
- The pass marks are domain constants (`autonomousFitJudgePassMarks`). The fixture run reads the injection mark; the other marks need a real replay (`autonomous-sourcing-fit-judge-replay.md`).

## Agent chat fixture

`scripts/local/agent-chat-evaluation.json` is read by `scripts/local/agent-chat-evaluation.test.ts`, which parses it with `parseAgentChatEvalFixture` in `scripts/local/agent-chat-eval-core.ts`. Read that parser for the exact shape. Each case holds a message, a world (focus, open gates, port scenarios, a stored brief, a company lookup scenario, the focused Role's status, earlier turns), a data-only `expect`, the recorded model steps, and the tools those steps called with their version, result status and result kind. Forty-five cases are `live` and fourteen are `adversarial_hand_authored`. `recording.status` is `provisional_hand_authored` until the owner records it.

- `expect` is written from what the request implies, never from what a recording did. It never matches reply wording.
- The replay hard-fails, naming the case, when the prompt hash differs from the pin, a called tool's name, version, result status or result kind changed, or the step count changed. A change in the tools offered only warns.
- The replay runs through `runAgentEvalTurn` in `packages/testkit/src/agent-chat-eval.ts` over `FakeAgentToolPorts`, so a case sees the synthetic Companies and Roles of `agentToolFakeIds`.
- `maxRefusals` counts a refused call under its closed code (`invalid_input`) and under its closed reason (`item_answered`, `query_protected_attribute`), so either one can be the key. A key that is neither, such as a tool name, never counts anything, so the fixture test rejects a limit named after an offered tool.

### The history world

A world can carry `history`: up to 24 earlier turns, oldest first, each `{ message, steps }` with steps written like `recordedSteps`. The harness (`runAgentEvalTurn`) plays every earlier turn through the real runner with its own scripted model, on the same fake store, ports and toolbox, and then the evaluated turn continues the same conversation. That is how a case reads a conversation after the Member answered a card, or one long enough that older turns replay as stubs.

- The runner reads at most 20 earlier turns and replays the 6 newest in full, so a case with 8 earlier turns has 2 stubs. Put the fact that must survive only as a stub in the first turn. Compact by turn count, never by size: the recorder's 32,000-token step bound is below the 48,000-token replay budget.
- Only the evaluated turn is observed: its tool calls, model-facing results, port calls and proposals. `replayedHistory` reports how many earlier turns the context held in full and as stubs, and `expect.compactedHistory: true` needs at least one stub.
- Every earlier turn must succeed and every tool call in it must end `ok` or `proposed`, or the run throws and names the turn and the tool. Earlier steps are not covered by the staleness check, so this is what stops a changed tool input from quietly changing the history.
- Earlier turns do not move the conversation's focus: set it in the world's `focus`. Their request keys start at `testUuid(20000)` and their generated ids at `testUuid(21000)`, above every other id of a world.
- History costs nothing in a live recording, because it always uses the scripted model. A recording keeps `history` as authored and replaces only the evaluated turn's steps.
- `companyLookup: "injected_name"` makes the fake company search find two companies, one named like an instruction, for a case that checks the agent does not obey a name. `"single_with_domain"` finds one company with its own domain and `"same_name_pair"` two companies of one name with different domains, for the cases that create a Company from the chat.
- A fixture case holds no `scheme://` URL: the personal-data check in the fixture test flags it. Write a link without its scheme.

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
