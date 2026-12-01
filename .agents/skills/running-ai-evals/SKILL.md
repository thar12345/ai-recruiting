---
name: running-ai-evals
description: "Proves a prompt, model or reasoning-effort change in provena-os with the AI evaluation fixtures, the live sourcing chat recorder, model comparison, canaries and evidence files. Use when a change to an AI prompt, model, effort or provider account behaviour needs eval proof, or the user asks to run evals or canaries."
---

# Running AI evals

The user ran this skill by hand. That is not approval for a live run. Live runs spend OpenAI and Exa money and write evidence that later runs depend on. Provider-free tests are always allowed. Everything live needs the user's explicit, task-specific approval that names the budget (`AGENTS.md`, "Security and authority").

Local only. Never aim these scripts at a hosted database or account.

## Never

- Never start a live recording, comparison, canary or rehearsal without approval that names the command, the exact commit and the caps.
- Never raise a cap, edit a price, or skip a guard so a run can finish. Caps live in `scripts/local/sourcing-chat-eval-core.ts`, `scripts/local/agent-chat-eval-core.ts`, `scripts/local/judge-eval-core.ts`, `scripts/local/sourcing-canary-core.ts`, `scripts/local/exa-spend-ledger.ts` (the $5 Exa session cap), `scripts/local/ai-account-canary-core.ts`. Dated prices live in `packages/domain/src/ai-model-prices.ts`. The Exa cap moves only with an explicit `--exa-cap-usd <dollars>` flag the user typed or approved by value.
- Never retry past the built-in retry. A provider, credit or rate failure is a blocker: report it.
- Never print, paste, log or pass a credential on a command line. Never read `apps/workflows/.env.local`, and never look for `EXA_API_KEY`: the user exports it. Never run `pnpm local:ai:configure` yourself: it needs the user at a terminal.
- Never paste raw provider responses or candidate data into the conversation or a PR.
- Never hand-edit, reformat, move or delete an evidence file. Never delete one to reopen a one-shot guard.
- Never edit a recorded fixture output, or loosen a fixture assertion, to make a test pass.
- Never run on a dirty tree, or type a confirmation commit you did not read from `git rev-parse HEAD`.
- Never type the owner authorization words (`workspace-owner workflows-openai-project`) unless the user's message approved that exact run.

## Procedure

1. **Run the provider-free evals first.** They need no credential and cost nothing.
   - `pnpm --filter @provena/integrations test` runs the whole integrations package.
   - To run one file, add a name filter: `pnpm --filter @provena/integrations test sourcing-chat-evaluation`.
   - If you touched a `scripts/local/` eval or canary script, run `pnpm test:scripts`. That run includes the agent chat replay, `scripts/local/agent-chat-evaluation.test.ts`.
   - Fix real failures at the cause. Read `references/evaluation-fixtures.md` for case fields, scoring and which test reads which fixture.

2. **Decide whether a live run is needed.**

   | Change                                         | Live proof                         |
   | ---------------------------------------------- | ---------------------------------- |
   | Replay or test code only                       | None                               |
   | Fixture `expect` revised                       | None. Rescore stored runs (step 5) |
   | New fixture cases                              | Optional named-case run (step 4)   |
   | `sourcing_chat_turn` prompt text or schema     | Re-record the fixture (step 4)     |
   | `agent_chat_turn` prompt, tool or model change | Agent chat recorder (step 4)       |

| Fit judge or move read prompt, model or effort | `pnpm local:ai:fit-judge:record` or `pnpm local:ai:move-read:record` (step 4) |
| Model or reasoning effort | Comparison run (step 4) |
| Role or Company Brain prompt, or account behaviour | AI account canary (step 6) |
| Sourcing run, scan or judgement behaviour | Sourcing canary (step 6) |

When unsure, stop at provider-free proof and ask.

3. **Obtain approval, then preview.** Ask for approval that states the commands, the commit, and the Exa and OpenAI USD caps. Read the current caps from preview output, not memory. Preview is the default mode and makes no network or database call:
   - `pnpm local:ai:sourcing-chat:record`
   - `pnpm local:ai:agent-chat:record`
   - `pnpm local:ai:fit-judge:record` and `pnpm local:ai:move-read:record`
   - `pnpm local:sourcing:canary -- preview` and `pnpm local:ai:canary -- preview`

   Check the preview lists the cases you expect. Read `references/live-recording.md` before any live command.

4. **Record or compare live.** Only after approval, on a clean tree, with the commit read from `git rev-parse HEAD`:
   - Re-record the fixture on the active prompt: `pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat <sha>`.
   - Compare a model or effort, written to a scratch file only: add `--model <id> --effort <level> --out .provena-local-sourcing-eval/<name>.json`.
   - Try named cases on their own ledger: add `--cases <id,id,...> --out ...`.

   - Re-record the agent chat fixture: `pnpm local:ai:agent-chat:record -- --confirm-record-agent-chat <sha>`. Its flags and guards are in `references/live-recording.md`.
   - Re-record the fit judge or willingness fixture: `pnpm local:ai:fit-judge:record -- --confirm-record-fit-judge <sha>` or `pnpm local:ai:move-read:record -- --confirm-record-move-read <sha>`. Their caps are $8 and $2 a run. Flags and guards are in `references/live-recording.md`.

   The sourcing prompt row comes from the local database; the agent chat prompt comes from its seeding migration, checked against the reviewed pin, so that recorder needs no database. To change the prompt first, hand off to `shipping-a-prompt-version`. A recording that stops writes nothing to the fixture. Do not resume it: report it.

5. **Compare and rescore.** This is provider-free and read-only:
   - `pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/*.json`
   - Add `--rescore-from-fixture` to score stored turns against the fixture's current `expect`.

   Report pass rate, p50 and p95 latency, and cost per turn for each model and effort. After a re-recording, review the fixture diff for personal data and run step 1 again. Update the provenance literals the fixture test pins, and say why in the PR.

6. **Run a canary only when the change touches account, credential or pipeline behaviour.** Read `references/canaries.md`. Canaries are one-shot: a phase whose evidence file exists is blocked, and the Exa cohort's evidence chain starts at `execute` (attempt 1) under the `-v2` formats. The user owns credentials. Check readiness with `pnpm local:ai:status` (local, read-only). For cheap sourcing iteration use `rehearse`, which never writes evidence.

7. **Write and verify the evidence file.** A canary writes `scripts/local/canary-evidence/LOCAL_*_EVIDENCE.json` itself. Read `references/evidence-format.md`. Confirm the status, the commit, the prompt pins and the predecessor hash. Confirm the file holds identifiers and metrics only: no recruiter text, candidate names or message bodies. Leave the bytes untouched; `.prettierignore` excludes the whole directory because the chain pins exact bytes.

8. **Summarize for the PR Validation section.** Record exact commands and results, the approved caps and the observed spend, the commit, the compare table, the evidence path and status, and anything not run or blocked. Never claim a check that did not run. Hand off to `finishing-a-change`.

## References

- Read `references/evaluation-fixtures.md` when adding or reading a fixture case, or explaining a score.
- Read `references/live-recording.md` when running the recorder, a comparison, or the latency report.
- Read `references/canaries.md` when a change touches account, credential, run, scan or judgement behaviour.
- Read `references/evidence-format.md` when writing, reviewing or chaining evidence.
- For prompt migrations and activation, use `shipping-a-prompt-version`.
- For the full gate list, use `validating-a-change`.
