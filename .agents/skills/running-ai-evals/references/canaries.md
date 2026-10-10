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
| `pnpm local:sourcing:canary` | The sourcing chat turn, run, scan, rescore, find-more and judgement cohort, with two budgets: OpenAI USD and Crust credits  | `scripts/local/sourcing-canary.ts`, `-core.ts`, `-system.ts`   |

Both scripts use `node --conditions=react-server --import tsx` (see `live-recording.md` for why). Pass flags after `--`.

A prompt, model or effort change for the sourcing chat turn is usually proven by the recorder and comparison, not a canary. Use a canary when the change touches credentials, provider account behaviour, or the run, scan or judgement pipeline. Hand prompt migrations to `shipping-a-prompt-version`.

## Shared guards and blockers

Only `preview` runs without approval. A live mode needs all of:

- A confirmation flag for that mode.
- The exact reviewed commit, which must equal `git rev-parse HEAD`.
- Two authorization words: `workspace-owner` and `workflows-openai-project`. Anything else gives the blocker `authorization_missing`.

The authorization words and commit are the owner's go-ahead. Type them only for a run the user approved by name.

The preflight (`collectLocalAiCanaryPreflight`, `collectSourcingCanaryPreflight`) checks the local Supabase topology, that the web app (port 3001) and Inngest (port 8288) are stopped, that tracked files match the commit, and that no matching job or outbox row is pending. It reads credentials only after the other checks clear. The run returns blockers instead of starting:

| Blocker                                                                                   | Meaning                                                              |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `authorization_missing`                                                                   | Wrong or missing flag, commit or words                               |
| `target_unverified`                                                                       | Not a verified local stack, consumers still running, or a dirty tree |
| `commit_mismatch`                                                                         | HEAD is not the confirmed commit                                     |
| `ai_backlog_present`, `sourcing_backlog_present`                                          | Pending or processing jobs or outbox rows                            |
| `prompt_mismatch`                                                                         | Prompt rows differ from what the canary requires                     |
| `prompt_model_mismatch`                                                                   | Sourcing only: a pinned prompt's model is not priced in the cohort   |
| `credential_unavailable`, `openai_credential_unavailable`, `crust_credential_unavailable` | A key could not be read                                              |
| `predecessor_evidence_mismatch`                                                           | The chained predecessor is missing, altered or not `failed`          |
| `cohort_already_attempted`                                                                | This phase's evidence file already exists                            |
| `budget_exhausted`                                                                        | AI canary: the reservation is above the phase cap                    |
| `cohort_malformed`, `preflight_incomplete`                                                | Internal consistency failure                                         |
| `provider_composition_failed`                                                             | Adapters could not be built; written as `failed`                     |

A blocked result is printed and not written to disk. Do not retry a blocked run until the blocker is fixed. Report it.

A run stops at the first failing case. It never spends on after something is wrong, except the sourcing quality findings below.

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
pnpm local:sourcing:canary -- execute --confirm-reviewed-f14 <commit> workspace-owner workflows-openai-project
pnpm local:sourcing:canary -- continue --confirm-reviewed-s7-continuation <commit> workspace-owner workflows-openai-project
pnpm local:sourcing:canary -- attempt --confirm-reviewed-s7-attempt <N> <predecessor-sha256> <commit> workspace-owner workflows-openai-project
pnpm local:sourcing:canary -- rehearse --cases <case-id,case-id,...> --out <path-outside-docs>.json workspace-owner workflows-openai-project
```

A bare invocation is `preview`.

- **Prompt pins are read, not asserted.** The canary requires exactly one active, non-retired row for each of `sourcing_chat_turn` and `sourcing_profile_judgement`. It records that row's id, model, effort, schema hash, template hash and version in the evidence `promptPins`. A new prompt version needs no code edit here.
- **Budgets.** `sourcingCanaryOpenAiUsdCap` and `sourcingCanaryCrustCreditsCap` in `sourcing-canary-core.ts`, with a per-case worst case reserved before dispatch. The preview prints the reservation. Quote it in the approval request.
- **Cohort.** Cases may name `dependsOn` cases. A dependent of a failed case is recorded `skipped` with `skipReason: dependency_failed`, and costs nothing.
- **What stops the run.** A bound or cap exceeded, a provider, credential, rate or timeout failure, or a failed scan, judgement or rescore. A model that picks a different tool, a missed acceptance number, or a chat turn refused as `sourcing_chat_output_invalid` is a recorded finding and the cohort continues.
- **`passed`** needs every case run, no error, schema accepted, inside its bounds and semantically accepted. A tool-choice miss alone does not fail the run.
- **Chain.** `execute` and `continue` are one-shot. `attempt <N>` is the open-ended chain: attempt 3 follows the continuation file, attempt N follows N-1. You pass the predecessor's SHA-256 on the command line. A predecessor that is not `failed` never authorizes the next attempt.
- **Rehearsal** is the cheap iteration mode. It runs the named cases and their dependencies on any clean HEAD under the same caps, has no one-shot guard and no predecessor, and writes to the `--out` file. That path must end in `.json` and sit outside `docs/` (checked again on real paths). A rehearsal report is never evidence. It still spends real money, so it needs the same approval.

## Credentials and readiness

Names only. Never print a value.

- `pnpm local:ai:configure` (`scripts/local/ai-config.ts`) prompts for the OpenAI key on a hidden terminal and writes `OPENAI_API_KEY` into `apps/workflows/.env.local` at mode 0600. It needs a TTY and fails otherwise. The user runs it. Restart owned workflows afterward.
- `readLocalAiCanaryCredential` (`ai-account-canary-system.ts`) is the only reader. It refuses a file that is not private, not a regular file, linked, oversized or changed while opened.
- The sourcing canary also needs `CRUSTDATA_API_KEY` in the process environment.
- `pnpm local:ai:status` (`scripts/local/ai-status.ts`) is a local read-only JSON report: target, service reachability, credential state (`absent`, `blank`, `root_only` or `configured_restart_unknown`), prompt lifecycle and hash match, job and outbox counts, and blockers. It makes no provider call. It exits non-zero when blockers exist. Run it before asking for approval.
- `pnpm local:ai:prompts` previews and activates reviewed local prompts. Use it only through `shipping-a-prompt-version`.

## Reading the result

The canary prints its report as JSON. Exit 0 means `passed` or `preview`, 1 means anything else, 2 means a usage error. The same report is the evidence file. Read `evidence-format.md` for the keys, statuses and review checks. Report failures by their closed codes and case ids. Do not paste anything beyond those.
