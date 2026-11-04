# Canaries

A canary drives the real provider adapters through the real application use cases, against in-memory ports. It writes nothing to PostgreSQL. Live, it spends money and writes a one-shot evidence file. Preview is safe and is the default.

## Contents

- Which canary, when
- Shared guards and blockers
- AI account canary
- Sourcing canary
- Credentials and readiness
- Reading the result

## Which canary, when

| Command                      | Covers                                                                                                                      | Source                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `pnpm local:ai:canary`       | Role Brain, Role Brain diff and Company Brain prompts through the provider adapters, then through the application workflows | `scripts/local/ai-account-canary.ts`, `-core.ts`, `-system.ts` |
| `pnpm local:sourcing:canary` | The sourcing chat turn, run, scan, rescore, find-more and judgement cohort, with two budgets: OpenAI USD and Exa USD        | `scripts/local/sourcing-canary.ts`, `-core.ts`, `-system.ts`   |

Both scripts use `node --conditions=react-server --import tsx` (see `live-recording.md` for why). Pass flags after `--`.

A prompt, model or effort change for the sourcing chat turn is usually proven by the recorder and comparison, not a canary. Use a canary when the change touches credentials, provider account behaviour, or the run, scan or judgement pipeline. Hand prompt migrations to `shipping-a-prompt-version`.

## Shared guards and blockers

Only `preview` runs without approval. A live mode needs all of:

- A confirmation flag for that mode.
- The exact reviewed commit, which must equal `git rev-parse HEAD`.
- Two authorization words: `workspace-owner` and `workflows-openai-project`. Anything else gives the blocker `authorization_missing`.

The authorization words and commit are the owner's go-ahead. Type them only for a run the user approved by name.

The preflight (`collectLocalAiCanaryPreflight`, `collectSourcingCanaryPreflight`) checks the local Supabase topology, that the web app (port 3001) and Inngest (port 8288) are stopped, that tracked files match the commit, and that no matching job or outbox row is pending. It reads credentials only after the other checks clear. The run returns blockers instead of starting:

| Blocker                                                                                 | Meaning                                                              |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `authorization_missing`                                                                 | Wrong or missing flag, commit or words                               |
| `target_unverified`                                                                     | Not a verified local stack, consumers still running, or a dirty tree |
| `commit_mismatch`                                                                       | HEAD is not the confirmed commit                                     |
| `ai_backlog_present`, `sourcing_backlog_present`                                        | Pending or processing jobs or outbox rows                            |
| `prompt_mismatch`                                                                       | Prompt rows differ from what the canary requires                     |
| `prompt_model_mismatch`                                                                 | Sourcing only: a pinned prompt's model is not priced in the cohort   |
| `credential_unavailable`, `openai_credential_unavailable`, `exa_credential_unavailable` | A key could not be read                                              |
| `predecessor_evidence_mismatch`                                                         | The chained predecessor is missing, altered or not `failed`          |
| `cohort_already_attempted`                                                              | This phase's evidence file already exists                            |
| `budget_exhausted`                                                                      | AI canary: the reservation is above the phase cap                    |
| `cohort_malformed`, `preflight_incomplete`                                              | Internal consistency failure                                         |
| `provider_composition_failed`                                                           | Adapters could not be built; written as `failed`                     |

A blocked result is printed and not written to disk. Do not retry a blocked run until the blocker is fixed. Report it.

A run stops at the first failing case. It never spends on after something is wrong, except the sourcing quality findings below. A sourcing case that was refused an Exa call by the session ledger counts as failing: see "Exa ledger".

## AI account canary

Usage (from the script):

```text
pnpm local:ai:canary -- preview
pnpm local:ai:canary -- execute --confirm-reviewed-a14 <commit> workspace-owner workflows-openai-project
pnpm local:ai:canary -- continue --confirm-reviewed-a14-continuation <commit> workspace-owner workflows-openai-project
pnpm local:ai:canary -- resolve --confirm-reviewed-a14-resolution <commit> workspace-owner workflows-openai-project
pnpm local:ai:canary -- accept-workflows --confirm-reviewed-a15 <commit> workspace-owner workflows-openai-project
```

- Four phases, each with its own evidence file and cohort in `ai-account-canary-core.ts`. Each is one-shot: the first write uses `O_EXCL`, and an existing file gives `cohort_already_attempted`.
- Every phase after the first is chained. It needs the predecessor evidence file to match a SHA-256 hard-coded in `ai-account-canary-system.ts`.
- The three prompt rows are pinned there by literal id, template hash, schema hash and version (`promptExpectations`). Changing one of those prompts gives `prompt_mismatch`. Re-proving it needs a reviewed code change that adds or updates a phase and its pins. A flag cannot do it.
- Each case has token, request-byte and tool-call limits. The reservation is the per-case worst case, plus the same cases times the workflow attempts. It must fit the phase cap (`canaryCapUsd` and the other `*CapUsd` constants). Prices are in the same file.
- A case passes only with no error, schema accepted, semantic review accepted and usage inside its limits.

## Sourcing canary

Usage (from the script):

```text
pnpm local:sourcing:canary -- preview
pnpm local:sourcing:canary -- execute --confirm-reviewed-pro-490 <commit> workspace-owner workflows-openai-project [--exa-cap-usd <dollars>]
pnpm local:sourcing:canary -- attempt --confirm-reviewed-pro-490-attempt <N> <predecessor-sha256> <commit> workspace-owner workflows-openai-project [--exa-cap-usd <dollars>]
pnpm local:sourcing:canary -- rehearse --cases <case-id,case-id,...> --out <path-outside-canary-evidence>.json workspace-owner workflows-openai-project [--exa-cap-usd <dollars>]
```

A bare invocation is `preview`.

- **Prompt pins are read, not asserted.** The canary requires exactly one active, non-retired row for each of `sourcing_chat_turn` and `sourcing_profile_judgement`. It records that row's id, model, effort, schema hash, template hash and version in the evidence `promptPins`. A new prompt version needs no code edit here. The chat prompt must be the one that claims envelope `schemaVersion` 6 (v24 and later).
- **Budgets.** `sourcingCanaryOpenAiUsdCap` ($15) in `sourcing-canary-core.ts` and the Exa session cap ($5, `exa-spend-ledger.ts`), with a per-case worst case reserved before dispatch. The preview prints the reservation: `openAiUsdCap`, `openAiUsdWorstCase`, `exaUsdCap`, `exaUsdWorstCase`. Quote it in the approval request. The whole cohort's Exa worst case is $0.72: six turns of ten lookups at $0.007 and three scans held to a ten-cent run cap. The first live run measures what it really spends; until then quote the worst case.
- **Cohort, in order.** `plain_answer_turn` (an answer that uses `company_lookup`), `vague_web_search_turn` (an answer that uses `web_search`), `nyc_sdr_clarify_turn` (a clarify turn with one to three questions), `nyc_sdr_proposal_turn` (answers that bundle by policy, one answer in free text, and expects a proposal carrying a query plan), `nyc_sdr_scan` (the first two variants of the approved plan, `numResults` clamped to 10, a $0.10 run cap, at least one Match), `nyc_sdr_find_more` (continues from the next variant through `cursor_out`, at least five Matches across the lineage), `nyc_sdr_judgement` (every survivor judged), `nyc_sdr_rescore` (zero provider calls), then the SF engineers chain: `sf_engineers_turn` (one case: a direct proposal, or a bundle answered under the same policy in a second turn) and `sf_engineers_scan`. The single-shot run case is gone: an Exa run needs a query plan.
- **Dependencies.** Cases may name `dependsOn` cases. A dependent of a failed case is recorded `skipped` with `skipReason: dependency_failed`, and costs nothing. A find-more whose parent left no variant (`plan_exhausted`), exhausted the pool or already met the target is recorded as not applicable with no provider call.
- **Scan stop rules are the product's.** `scripts/local/sourcing-canary-exa-scan.ts` is an in-memory `SourcingRunScanPort` and `SourcingExaRunScanStore` driven through the real `runSourcingScanPage`. It stops on the variant-index semantics of `claim_sourcing_run_page_v2` as patched by migration `20261031000400` (target reached, previous variant exhausted the plan or found no new people, variant cap, dollar cap), not on a reimplementation.
- **Exa ledger.** One `exa-spend-ledger.ts` ledger covers the whole session: every company lookup and people search reserves its projected price (7,000 micro-USD for up to ten results, 1,000 more per further result; 7,000 for a lookup) and settles at the cost the provider reported, or at the projection when none was reported. A call the cap cannot cover is not sent: the port answers `provider_credits_exhausted` with `dispatched: false`, the case is recorded with `errorCode: exa_budget_exhausted` and category `credits`, and the run stops with no further provider call. The cap changes only with `--exa-cap-usd <dollars>`.
- **What stops the run.** A bound or cap exceeded, an Exa budget refusal, a provider, credential, rate or timeout failure, or a failed scan, judgement or rescore. A model that picks a different tool, a missed acceptance number, or a chat turn refused as `sourcing_chat_output_invalid` is a recorded finding and the cohort continues.
- **`passed`** needs every case run, no error, schema accepted, inside its bounds and semantically accepted. A tool-choice miss alone does not fail the run.
- **Chain.** `execute` is attempt 1 and one-shot. `attempt <N>` is the open-ended chain from 2: attempt 2 follows the `execute` file, attempt N follows N-1. You pass the predecessor's SHA-256 on the command line. A predecessor that is not `failed` never authorizes the next attempt. The earlier Crust-era chain and its hard-coded predecessor hash are gone; there is no `continue` mode.
- **Rehearsal** is the cheap iteration mode. It runs the named cases and their dependencies on any clean HEAD under the same caps, has no one-shot guard and no predecessor, and writes to the `--out` file. That path must end in `.json` and sit outside `scripts/local/canary-evidence/` (checked again on real paths). A rehearsal report is never evidence. It still spends real money, so it needs the same approval.

## Credentials and readiness

Names only. Never print a value.

- `pnpm local:ai:configure` (`scripts/local/ai-config.ts`) prompts for the OpenAI key on a hidden terminal and writes `OPENAI_API_KEY` into `apps/workflows/.env.local` at mode 0600. It needs a TTY and fails otherwise. The user runs it. Restart owned workflows afterward.
- `readLocalAiCanaryCredential` (`ai-account-canary-system.ts`) is the only reader. It refuses a file that is not private, not a regular file, linked, oversized or changed while opened.
- The sourcing canary also needs `EXA_API_KEY` in the process environment, read through `loadExaProbeConfig` in `@provena/config/exa-probe`. The user exports it for the session from a secret location that is not the worker's env file, for example `read -rs EXA_API_KEY && export EXA_API_KEY` at a hidden prompt, or a password manager's CLI. `pnpm local:ai:configure` does not set it. Without it the run is blocked with `exa_credential_unavailable`.
- **Do not put `EXA_API_KEY` in `apps/workflows/.env.local`.** `pnpm dev` in `apps/workflows` is `next dev`, which loads that file, and `EXA_API_KEY` alone selects the real Exa adapters (`apps/workflows/src/lib/exa-sourcing-search.ts`). A local worker given the key would then run chat turns and scans against real Exa with no session ledger, no $5 cap and no `exa_budget_exhausted` stop, only the shared rate gate's pacing. Keep the key out of that file, and unset it in the shell when the session ends. If the file is the only place that works for you, say plainly in the approval request that local workers then spend uncapped.
- **What a pass does not prove.** The canary runs the real chat turn, scan page, evaluator and judgement code over in-memory ports. It does not exercise the database's Exa rate gate (`admit_exa_request`), suppression at the persist door, job leases or claim fences, the Inngest handoff, or the web UI. A passing canary says the prompt and the provider adapters behave. The `database` and `integration` lanes prove the doors.
- `pnpm local:ai:status` (`scripts/local/ai-status.ts`) is a local read-only JSON report: target, service reachability, credential state (`absent`, `blank`, `root_only` or `configured_restart_unknown`), prompt lifecycle and hash match, job and outbox counts, and blockers. It makes no provider call. It exits non-zero when blockers exist. Run it before asking for approval.
- `pnpm local:ai:prompts` previews and activates reviewed local prompts. Use it only through `shipping-a-prompt-version`.

## Reading the result

The canary prints its report as JSON. Exit 0 means `passed` or `preview`, 1 means anything else, 2 means a usage error. The same report is the evidence file. Read `evidence-format.md` for the keys, statuses and review checks. Report failures by their closed codes and case ids. Do not paste anything beyond those.
