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

The recorder loads provider adapters. Modules such as `@provena/integrations/*` and `@provena/config/crust-probe` start with `import "server-only"`, which throws outside the `react-server` condition. That is why the recorder and both canaries use `node --conditions=react-server --import tsx`. Compare and latency load no provider code, so plain `tsx` is enough. Do not rewrite the recorder script to plain `tsx`.

Pass flags after `--`. The parser strips a leading `--`.

## What each mode does

| Mode              | Command                                                                      | Effect                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Preview (default) | `pnpm local:ai:sourcing-chat:record`                                         | Prints live cases with their `expect`, the verbatim adversarial cases and the caps. No network or database call                             |
| Record            | `pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat <sha>` | Runs every `live` case once through the real production path on the active prompt row. Writes the fixture only if every live case completed |
| Comparison        | add `--model <id> --effort <level> --out <path>`                             | Same turns on another model or effort. Writes only the scratch file. Never touches the fixture                                              |
| Named cases       | add `--cases <id,id,...> --out <path>`                                       | Runs only those live cases, in fixture order. Never touches the fixture                                                                     |

A live case runs the real OpenAI adapter, the real Crust tools including `estimate_checklist`, the active prompt row and `runSourcingChatTurn`. Adversarial cases are never re-recorded.

## Flags

| Flag                                   | Rule                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `--confirm-record-sourcing-chat <sha>` | Required for any live run. Must equal `git rev-parse HEAD`                                                                                 |
| `--model <id>`                         | Must be a key of `openAiModelPrices` in `scripts/local/openai-model-prices.ts`. An unpriced model is refused: there would be no cost bound |
| `--effort <level>`                     | `high`, `low`, `medium` or `minimal`                                                                                                       |
| `--cases <id,id,...>`                  | Non-empty, no duplicates, every id a `live` case, or nothing is called                                                                     |
| `--out <path>`                         | Must resolve under `.provena-local-sourcing-eval/` (gitignored). Required with `--model`, `--effort` or `--cases`                          |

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
- The Crust key is read from the process environment variable `CRUSTDATA_API_KEY` through `loadCrustProbeConfig` in `packages/config/src/crust-probe.ts`. The user supplies it. Never echo either value.

The model and effort a recording uses come from the prompt row (`model_default`, `reasoning_effort`). A row with no stored effort runs at `low`, and the report records `low`.

## Caps and how they stop a run

Constants in `scripts/local/sourcing-chat-eval-core.ts`: `evalRunCrustCreditsCap` and `evalRunUsdCaps` (one USD cap per priced model). The preview prints the current values. Quote them in the approval request.

- Crust credits are a ledger. A paid tool call the ledger cannot cover is refused and the turn goes on without it. Running out of credits does not stop the run.
- USD is a gate. The run stops before any turn whose worst case could pass the cap. Worst case per turn is five requests at 20,000 input and 6,000 output tokens, plus two hosted searches, at the dated price. A turn with unreported usage is charged its worst case, never zero.
- Prices are dated planning figures, not a billing record.
- Never raise a cap to finish a run. Report the stop and ask.

## Retries and failure

- A recording retries a turn once for `invalid_output`, `provider_failure`, `rate_limit` or `timeout`. The first attempt is kept in `retried`; its spend still counts. Refusals, exhausted credits and missing configuration are never retried.
- A comparison or named-case run never retries. A failed turn is the finding.
- A recording fails closed. One failed turn aborts it with `Case "<id>" failed as <category>` and writes no fixture. A stopped run cannot be resumed.
- Failed turns log one content-free `Failure detail:` line: reason, schema paths and codes, an ungrounded-id count and hosted search statuses. Report that line. Do not rerun to get a better result.

## Outputs

Every run writes a scratch JSON. A recording writes `.provena-local-sourcing-eval/record-<timestamp>.json`. A comparison writes the `--out` path. After each case it is rewritten with `status: "aborted"`, then set to `completed` at the end, so a stopped run keeps what it paid for. Keys: `cases`, `commit`, `crustCreditsCap`, `model`, `promptVersion`, `reasoningEffort`, `recordedAt`, `retried`, `results`, `status`, `summary`, `templateHash`, `usdCap`.

`captured` (model output and tool rounds) is added only for a recording or a named-case run on the prompt row's own model and effort. A run on another model or effort is measurement only and never stores content.

A completed recording rewrites `sourcing-chat-evaluation.json` through `recordedFixtureFrom` and formats it with Prettier. Live cases get new `recordedOutput` and `recordedToolRounds`. Adversarial cases are kept. `recording` gets `status: "recorded"`, model, effort, prompt version, template hash, commit and time.

## Compare

```bash
pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/*.json
pnpm local:ai:sourcing-chat:compare -- --rescore-from-fixture .provena-local-sourcing-eval/*.json
```

- Provider-free and read-only. It recomputes every score from stored per-turn observations, not from a stored summary.
- Output is a Markdown table: model and effort, turns, pass rate, p50, p95, cost per turn, total, Crust credits per turn, kind misses, tool misses. A run that stopped early is marked. Unpriced turns are counted beside the cost. Each run's prompt version, short commit and template hash follow.
- By default a turn is scored against the `expect` stored with it. `--rescore-from-fixture` swaps in the fixture's current `expect` per case. It refuses a run with a case the fixture no longer has.
- A file that is not a run result stops the command with exit 1.

## Latency report

`pnpm local:sourcing:latency` is provider-free and read-only, but it reads the local database. Run `pnpm local:setup` first. It reports queue delay for the five sourcing jobs (dispatch, pickup, work, as median and p95) and the timing of the Sourcing tab's two reads. It contains identifiers and timestamps only. It is not model latency: use the compare table for that. An empty result is reported plainly.

## After a recording

1. Review the fixture diff for personal data. Rows are anonymized by `anonymizeProviderProfile`, but check anyway.
2. Run `pnpm --filter @provena/integrations test`.
3. Update the provenance literals the fixture test pins (model, effort, prompt version) in the same change. A semantic failure is a finding: report it, do not edit the recorded output.
4. Keep the scratch files out of git. They are ignored.
