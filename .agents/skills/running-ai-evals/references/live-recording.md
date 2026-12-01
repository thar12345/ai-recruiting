# Live recording and comparison

Scripts: `scripts/local/sourcing-chat-eval-record.ts` (recorder), `scripts/local/sourcing-chat-eval-core.ts` (rules and caps), `scripts/local/sourcing-chat-eval-capture.ts` (wire to fixture rounds), `scripts/local/sourcing-chat-eval-compare.ts` (comparison). CI never runs the recorder.

## Contents

- Commands and why the Node form differs
- What each mode does
- Flags
- Guards, in order
- Credentials and prerequisites
- Caps and how they stop a run
- Retries and failure
- Outputs
- Compare
- Latency report
- After a recording

## Commands and why the Node form differs

These are the `package.json` scripts, verbatim:

```text
local:ai:sourcing-chat:record   node --conditions=react-server --import tsx scripts/local/sourcing-chat-eval-record.ts
local:ai:sourcing-chat:compare  tsx scripts/local/sourcing-chat-eval-compare.ts
local:sourcing:latency          tsx scripts/local/sourcing-latency-report.ts
```

The recorder loads provider adapters. Modules such as `@provena/integrations/*` and `@provena/config/exa-probe` start with `import "server-only"`, which throws outside the `react-server` condition. That is why the recorder and both canaries use `node --conditions=react-server --import tsx`. Compare and latency load no provider code, so plain `tsx` is enough. Do not rewrite the recorder script to plain `tsx`.

Pass flags after `--`. The parser strips a leading `--`.

## What each mode does

| Mode              | Command                                                                      | Effect                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Preview (default) | `pnpm local:ai:sourcing-chat:record`                                         | Prints live cases with their `expect`, the verbatim adversarial cases and the caps. No network or database call                             |
| Record            | `pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat <sha>` | Runs every `live` case once through the real production path on the active prompt row. Writes the fixture only if every live case completed |
| Comparison        | add `--model <id> --effort <level> --out <path>`                             | Same turns on another model or effort. Writes only the scratch file. Never touches the fixture                                              |
| Named cases       | add `--cases <id,id,...> --out <path>`                                       | Runs only those live cases, in fixture order. Never touches the fixture                                                                     |

A live case runs the real OpenAI adapter, the real Exa company lookup, the active prompt row (v26, envelope `schemaVersion` 6) and `runSourcingChatTurn` with the case's thread (job description, current persona, recent turns and answers). Adversarial cases are never re-recorded.

## Flags

| Flag                                   | Rule                                                                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `--confirm-record-sourcing-chat <sha>` | Required for any live run. Must equal `git rev-parse HEAD`                                                                               |
| `--model <id>`                         | Must be one of `sourcingEvalModels` in `scripts/local/sourcing-canary-core.ts`. Any other model is refused: there would be no cost bound |
| `--effort <level>`                     | `high`, `low`, `medium` or `minimal`                                                                                                     |
| `--cases <id,id,...>`                  | Non-empty, no duplicates, every id a `live` case, or nothing is called                                                                   |
| `--out <path>`                         | Must resolve under `.provena-local-sourcing-eval/` (gitignored). Required with `--model`, `--effort` or `--cases`                        |
| `--exa-cap-usd <dollars>`              | Optional. Replaces the $5 Exa session cap. The only way to change it                                                                     |

Each flag may appear once. Any other shape prints the usage line and exits 2.

## Guards, in order

`recordLive` refuses, before any provider call, when:

1. The confirmed commit is not the current commit.
2. Tracked files differ from that commit (`git diff --quiet <commit> -- . :(exclude)supabase/config.toml`, in `trackedCodeMatches`). Commit or discard first.
3. The model has no dated price.
4. A requested case is not a live case.

Between checks it reads the active prompt row and the credentials. Check 4 runs before the first turn.

## Credentials and prerequisites

- The local Supabase stack must be up. The recorder reads the single active `sourcing_chat_turn` row of `app.ai_prompt_versions` (activated, not retired) and refuses unless there is exactly one. Use `pnpm local:setup` for the stack. Prompt migrations and activation belong to `shipping-a-prompt-version`.
- The OpenAI key comes only from `readLocalAiCanaryCredential` in `scripts/local/ai-account-canary-system.ts`. It reads `OPENAI_API_KEY` from `apps/workflows/.env.local`, which must be a private regular file (mode 0600, one link, owned by the user). An ambient environment variable is never used. The user sets it with `pnpm local:ai:configure`.
- The Exa key is read from the process environment variable `EXA_API_KEY` through `loadExaProbeConfig` in `packages/config/src/exa-probe.ts`. The user exports it for the session from a secret location that is not the worker's env file, for example `read -rs EXA_API_KEY && export EXA_API_KEY` at a hidden prompt. `pnpm local:ai:configure` does not set it. Without it the recorder stops before the first turn. Do not put it in `apps/workflows/.env.local`: `next dev` loads that file and `EXA_API_KEY` alone selects the real Exa adapters, so a local worker would call Exa with no session ledger or $5 cap (see `canaries.md`). Never echo either value.

The model and effort a recording uses come from the prompt row (`model_default`, `reasoning_effort`). A row with no stored effort runs at `low`, and the report records `low`.

## Caps and how they stop a run

Constants in `scripts/local/sourcing-chat-eval-core.ts`: `evalRunExaUsdCap` ($5) and `evalRunUsdCaps` (one USD cap per priced model; `gpt-6-sol` is $20). The preview prints the current values. Quote them in the approval request.

- Exa dollars are a ledger (`scripts/local/exa-spend-ledger.ts`). A lookup the ledger cannot cover is not sent: the port answers `provider_credits_exhausted` with `dispatched: false`, the turn goes on without it, and the run reports `exa_budget_exhausted` on that case's failure line and aborts the recording. The cap changes only with `--exa-cap-usd <dollars>`.
- USD is a gate. The run stops before any turn whose worst case could pass the cap. Worst case per turn is five requests at 20,000 input and 6,000 output tokens, plus two hosted searches, at the dated price. A turn with unreported usage is charged its worst case, never zero.
- Prices are dated planning figures, not a billing record.
- Never raise a cap to finish a run. Report the stop and ask.

## Retries and failure

- A recording retries a turn once for `invalid_output`, `provider_failure`, `rate_limit` or `timeout`. The first attempt is kept in `retried`; its spend still counts. Refusals, exhausted credits and missing configuration are never retried.
- A comparison or named-case run never retries. A failed turn is the finding.
- A recording fails closed. One failed turn aborts it with `Case "<id>" failed as <category>` and writes no fixture. A stopped run cannot be resumed.
- Failed turns log one content-free `Failure detail:` line: reason, schema paths and codes, an ungrounded-id count and hosted search statuses. Report that line. Do not rerun to get a better result.

## Outputs

Every run writes a scratch JSON. A recording writes `.provena-local-sourcing-eval/record-<timestamp>.json`. A comparison writes the `--out` path. After each case it is rewritten with `status: "aborted"`, then set to `completed` at the end, so a stopped run keeps what it paid for. Keys: `cases`, `commit`, `exaUsdCap`, `model`, `promptVersion`, `reasoningEffort`, `recordedAt`, `retried`, `results`, `status`, `summary`, `templateHash`, `usdCap`.

`captured` (model output and tool rounds) is added only for a recording or a named-case run on the prompt row's own model and effort. A run on another model or effort is measurement only and never stores content.

A completed recording rewrites `sourcing-chat-evaluation.json` through `recordedFixtureFrom` and formats it with Prettier. Live cases get new `recordedOutput` and `recordedToolRounds`, which hold `company_lookup` rounds only: `web_search` rounds stay in the scratch run file and in `toolsUsed`, because the fixture schema cannot replay a hosted search. Adversarial cases are kept. `recording` gets `status: "recorded"`, model, effort, prompt version, template hash, commit and time.

## Compare

```bash
pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/*.json
pnpm local:ai:sourcing-chat:compare -- --rescore-from-fixture .provena-local-sourcing-eval/*.json
```

- Provider-free and read-only. It recomputes every score from stored per-turn observations, not from a stored summary.
- Output is a Markdown table: model and effort, turns, pass rate, p50, p95, cost per turn, total, Exa dollars per turn, kind misses, tool misses, question-count misses, proposal-presence misses. A run that stopped early is marked. Unpriced turns are counted beside the cost. Each run's prompt version, short commit and template hash follow.
- By default a turn is scored against the `expect` stored with it. `--rescore-from-fixture` swaps in the fixture's current `expect` per case. It refuses a run with a case the fixture no longer has.
- A file that is not a run result stops the command with exit 1. A Crust-era scratch file (one without `exaCostMicroUsd`) is refused the same way: re-run on the current recorder instead.

## Latency report

`pnpm local:sourcing:latency` is provider-free and read-only, but it reads the local database. Run `pnpm local:setup` first. It reports queue delay for the five sourcing jobs (dispatch, pickup, work, as median and p95) and the timing of the Sourcing tab's two reads. It contains identifiers and timestamps only. It is not model latency: use the compare table for that. An empty result is reported plainly.

## Re-recording the fixture (owner only)

The fixture is still `recording.status = provisional_hand_authored`: its cases were authored by hand against prompt v24, and no live recording has replaced them. Re-recording is the owner's call, after merge:

```bash
pnpm local:setup
pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$(git rev-parse HEAD)"
```

It runs the five `live` cases once on `gpt-6-sol`. Exa worst case is 5 cases x 10 lookups x $0.007 = $0.35; the first recording measures the real figure, and the ledger stops Exa at $5. OpenAI is held to the model's $20 cap, with the per-turn worst case the preview prints. Report the spend and the scratch file path. Afterwards update the fixture test's provenance pins (model, effort, prompt version, template hash) and run `pnpm --filter @provena/integrations test`.

## After a recording

1. Review the fixture diff for personal data. Company entities keep their names and ids and carry no people (`sanitizeCompanyLookupResult` refuses a person-shaped key), but check anyway.
2. Run `pnpm --filter @provena/integrations test`.
3. Update the provenance literals the fixture test pins (model, effort, prompt version) in the same change. A semantic failure is a finding: report it, do not edit the recorded output.
4. Keep the scratch files out of git. They are ignored.

## Agent chat recorder

Scripts: `scripts/local/agent-chat-eval-record.ts` (recorder), `scripts/local/agent-chat-eval-core.ts` (fixture schema, staleness guards, caps), `scripts/local/agent-chat-prompt-template.ts` (template and pin), `packages/testkit/src/agent-chat-eval.ts` (the turn harness). The fixture is `scripts/local/agent-chat-evaluation.json`. CI never runs the recorder.

```text
local:ai:agent-chat:record   node --conditions=react-server --import tsx scripts/local/agent-chat-eval-record.ts
```

- Preview is the default: `pnpm local:ai:agent-chat:record` prints the cases, the caps and the worst case of a turn. It makes no network or database call and never loads the provider adapter.
- Record: `-- --confirm-record-agent-chat <sha>`. The guards run in order: the commit equals `git rev-parse HEAD`; tracked files match it; the template in the seeding migration hashes to the reviewed pin; the model has a cap and a dated price; every `--cases` id is a `live` case. Only then is the key read, through `readLocalAiCanaryCredential`, never the shell.
- `--model` accepts only the models in `agentChatEvalUsdCaps` in `scripts/local/agent-chat-eval-core.ts`. `--effort`, `--cases` and `--out` follow the sourcing rules, and `--out` must resolve under `.provena-local-agent-eval/`. A run with any of them never writes the fixture.
- A live case runs the real AI SDK adapter, the reviewed prompt, the real runner and the real tool catalogue over the testkit fakes. It reaches no Exa and no database: `sourcing_propose_search`, `sourcing_find_more`, `sourcing_propose_decisions` and `companies_create` only write a fake proposal, and `company_lookup` answers from a fake search.
- A case with `world.history` first replays its earlier turns through the scripted model, so they cost nothing and are never re-recorded. Preview marks them ("after N scripted earlier turns, not paid"). Only the evaluated turn calls the provider and counts against the cap, but its context holds the history, so a long history must stay under the 32,000-token step bound or the run stops with `worst_case_exceeded`.
- The run stops before a turn whose worst case, eight steps at the planning bound priced from `packages/domain/src/ai-model-prices.ts`, would pass the model's cap. A step past the bound ends it with `worst_case_exceeded`. A turn that reported no usage is charged its worst case.
- There is no retry. A turn that does not succeed ends the run and writes no fixture. Provider state is never stored.
- The fixture is rewritten only when every live case completed on the prompt's own model and effort. Read the misses the run prints: a written fixture whose cases miss their checks fails the replay until the cases or the prompt are reviewed.
- Scratch results go to `.provena-local-agent-eval/record-<time>.json`, saved after each case. After a recording, review the fixture diff for personal data and run `pnpm test:scripts`.
- A compare or rescore command for agent runs does not exist yet; read the scratch summary.

## Judge eval recorders

Scripts: `scripts/local/fit-judge-eval-record.ts` and `scripts/local/move-read-eval-record.ts` (recorders), `scripts/local/judge-eval-record-core.ts` (argument grammar, per-call budget gate), `scripts/local/judge-eval-core.ts` (fixture schemas, scoring, caps), `scripts/local/judge-eval-prompts.ts` (templates and pins). CI never runs them.

```text
local:ai:fit-judge:record   node --conditions=react-server --import tsx scripts/local/fit-judge-eval-record.ts
local:ai:move-read:record   node --conditions=react-server --import tsx scripts/local/move-read-eval-record.ts
```

- Preview is the default and makes no network or database call. It prints every case with its expectation, the cap and the worst case of a call.
- Record: `-- --confirm-record-fit-judge <sha>` or `-- --confirm-record-move-read <sha>`. The guards run in order: the commit equals `git rev-parse HEAD`; tracked files match it; the template in the seeding migration hashes to the reviewed pin; the model has a dated price; every `--cases` id is a `live` case. Only then is the key read, through `readLocalAiCanaryCredential`. No prompt row is read from or written to a database and nothing is activated.
- Caps: `fitJudgeEvalUsdCap` ($8) and `moveReadEvalUsdCap` ($2) in `scripts/local/judge-eval-core.ts`, with `moveReadEvalRepeats` (5) runs of each live willingness case. Every model call is refused before it starts when its worst case, priced from `packages/domain/src/ai-model-prices.ts` at the adapter's output ceiling, could pass the cap. A profile takes at most four calls.
- A provider-side failure is retried once and no further. A case that ends in a provider failure ends the run and writes no fixture.
- `--model`, `--effort`, `--cases` and `--out` follow the sourcing rules; `--out` must resolve under `.provena-local-judge-eval/`, and a run with any of them never writes the fixture. The fixture is rewritten only when every live case completed on the prompt's own model and effort.
- The fit recorder prints the pass rate, repair and inferred rates, invalid count, p50 and p95 latency, average and p90 cost a profile and the injection pass mark as pass, fail or too few. After a recording, review the fixture diff and run `pnpm test:scripts`.
