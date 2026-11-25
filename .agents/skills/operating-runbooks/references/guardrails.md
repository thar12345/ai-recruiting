# Guardrails shared by every runbook

Read this first for any runbook marked hosted. It restates the rules in `AGENTS.md` (Security and authority; Validation contract) as they apply to operations. If this file and `AGENTS.md` disagree, `AGENTS.md` wins.

Contents: authority tiers, the approval rule, confirmation flags, target verification, content-free failures, the standard incident sequence, evidence hygiene.

## Authority tiers

| Tier                 | Examples                                                                                                                                                                               | Rule                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Read                 | Read code, tests, migrations, workflow files; `gh run list` and `gh run view` for run metadata                                                                                         | Allowed unprompted                              |
| Local disposable     | Read local Supabase on `127.0.0.1:54322`; run a preview or dry-run mode                                                                                                                | Allowed unprompted                              |
| Local destructive    | `pnpm db:reset`, `pnpm local:setup`, `pnpm check:database:core`, `pnpm check:foundation`                                                                                               | Local only; serialize when a checkout is shared |
| Hosted read          | AWS, Inngest, Vercel, Supabase or provider consoles; SQL against staging or production                                                                                                 | Explicit approval (production data access)      |
| Hosted write or send | Anything with `--environment staging` or `production`, `pnpm db:hosted:provision`, `pnpm backup:*`, `gh workflow run`, gate changes, rotation, provider account changes, real outreach | Explicit approval naming the exact command      |

## The approval rule

Every hosted step stops. Before it, say in one message:

1. The exact command (or console action) you want to run, with placeholders resolved only by the operator.
2. The target: environment and the name of the config that holds the project ref (never the ref itself).
3. The effect, whether it can be undone, and the rollback.

Run it only after the user answers yes to that message. One approval covers one command. A code task does not authorize deployment, release dispatch, hosted database mutation, backup or restore, credential rotation, provider account changes, production data access, or real outreach.

## Confirmation flags

A flag is a second, explicit statement of intent. Never add one on the user's behalf to make a command pass.

| Flag                                                    | Asserts                                                                                        | Enforced in                                                                                                                                                                                                        |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--confirm-disposable-local`                            | The database is a throwaway local one                                                          | `scripts/local/verify-*-concurrency.ts`, `scripts/local/triage-backfill-core.ts`, `scripts/local/slack-decision-concurrency.ts`, `pnpm test:triage-acceptance`                                                     |
| `--database-port=54322`                                 | The pinned local Supabase port                                                                 | Same scripts. Exactly one port is required.                                                                                                                                                                        |
| `--allow-alternate-local-port`                          | A different localhost port is intended                                                         | Triage and reply-handoff verifiers and `triage-backfill-core.ts`. Needed whenever the port is not 54322.                                                                                                           |
| `--ci-owned-database`                                   | A GitHub job owns the database on 54322                                                        | `scripts/local/slack-decision-concurrency.ts`. Without it that script accepts only its private rig port.                                                                                                           |
| `--confirm-reviewed-local`                              | The reviewed prompt set may be activated locally                                               | `scripts/local/ai-prompts.ts`. Must be the last argument of `activate`. `preview` refuses it.                                                                                                                      |
| `--confirm-record-sourcing-chat <commit>`               | The tree is clean and `<commit>` is the exact current commit                                   | `scripts/local/sourcing-chat-eval-record.ts`. Paid provider calls follow. `preview` is the default.                                                                                                                |
| `--confirm-reviewed-s7-attempt <N> <sha256> <commit> …` | A reviewed paid canary attempt, bound to its predecessor digest and commit                     | `scripts/local/sourcing-canary.ts`. Not a runbook here; route to `running-ai-evals`.                                                                                                                               |
| `--confirm-staging-project-ref <ref>`                   | The operator typed the staging project ref and it equals the configured one                    | `scripts/outreach/admit-staging-ready-pool.ts`                                                                                                                                                                     |
| `--confirm-project-ref <ref>` with `--confirm-export`   | The operator typed the production project ref and intends a production training dataset export | `scripts/dataset/export-training-dataset.ts`                                                                                                                                                                       |
| `confirm_*_project_ref` workflow inputs                 | The operator typed the target ref at dispatch                                                  | `bootstrap-production-member.yml`, `chat-rollout-production.yml`, `autonomous-judge-replay-production.yml`, `autonomous-sourcing-policy-production.yml`, `recovery-drills.yml`, `recovery-cleanup.yml`             |
| `--dry-run`, `preview`                                  | Read-only rehearsal. Preview is the default where a script offers it.                          | `scripts/providers/crustdata-probe.ts --dry-run`; `pnpm local:ai:prompts -- preview`; `pnpm local:ai:sourcing-chat:record -- preview`; `pnpm local:sourcing:canary -- preview`; `pnpm local:outreach-live:preview` |

Read a script's header before running even a preview. A preview must say whether it contacts a provider; if it does not say, treat it as a provider call and ask.

## Target verification

Before any hosted step, prove the target is the one intended. The operator CLIs fail closed on these checks, and you should check them first so the command does not fail on a mismatch.

- Project ref equality. `STAGING_SUPABASE_PROJECT_REF` and `PRODUCTION_SUPABASE_PROJECT_REF` must be 20 lowercase alphanumerics, must differ, and `SUPABASE_PROJECT_REF` must equal the one for the named environment. See `scripts/outreach/admit-staging-ready-pool.ts`, `scripts/operators/sending-release-authority.ts` and `scripts/members/bootstrap.ts`.
- Region `us-east-1`. The owner `DIRECT_URL` must use port 5432, database `postgres`, and `sslmode` of `require`, `verify-ca` or `verify-full`. Its host or pooler username must contain the same project ref.
- Local mode accepts only `127.0.0.1:54322` with user `postgres`.
- Production runs only from GitHub: `sending-release-authority.ts` requires `workflow_dispatch` on `main` in the `production` environment. `scripts/members/bootstrap.ts` requires `production-release`. A local shell cannot satisfy either.
- The recovery workflows compare the typed ref with the recovery project. The production and staging refs are loaded only as forbidden targets (`packages/config/src/backup.ts`).
- Where the ref lives: GitHub environment variables and secrets (`vars.SUPABASE_PROJECT_REF`, `secrets.DIRECT_URL`). Never paste a ref, account id, bucket name or URL with an id into a report. Use `<staging-project-ref>` style placeholders.

## Content-free failures

Operator CLIs print one fixed line and nothing else, by design. Do not try to extract more detail from the database or the submitted values.

- Usage error exits 2 and prints usage. Any other failure exits 1.
- Fixed lines include: `Sending release authority operation failed.`, `Staging ready-pool admission failed.`, `Member allowlist bootstrap failed.`, `Scoped sending authority operation failed.`, `Scoped sending adoption failed.`, `Scoped staging health probe failed.`
- Local runtime checks print `Workflow runtime check failed: check=… reason=…` naming only the refusing check (`scripts/local/workflow-runtime-diagnostics.ts`).
- `Local tests require zero active Members. Run pnpm local:setup, then retry.` means run `pnpm local:setup`, not edit Members.
- Diagnose by walking the preconditions (environment variables, target match, state), then reading the narrow test for that script, not by printing the failure's inputs.

## Standard incident sequence

1. Declare severity, incident lead, timestamp, affected environment and surface, and a non-PII incident channel.
2. Preserve safety first: pause affected outbound claims or connections if suppression, warmup, authorization or duplicate-send correctness is uncertain.
3. Confirm impact from canonical PostgreSQL and provider receipts, not from a dashboard projection alone.
4. Stabilize with the least-destructive reversible action: gate off, connection pause, previous deployment, lower concurrency, or provider circuit break.
5. Record correlation IDs, deploy and schema revisions, provider status, actions and decisions. No secrets, no raw candidate content.
6. Reconcile through protected commands. Do not hand-edit canonical rows. High-risk manual database changes need two-person review and a forward migration or command (`adding-a-migration`).
7. Verify with health, consistency queries and a synthetic non-client path.
8. Communicate client and CPL impact, close alerts, rotate exposed credentials, and write a blameless review for critical incidents.

## Evidence hygiene

Record identifiers, outcomes, counts, timestamps, run IDs and revision numbers. Never record emails, names, message bodies, transcripts, profile content, credentials, database URLs, project refs, bucket names, account ids or provider response bodies. Logs must stay content-free, as `@provena/observability` redaction assumes.

## Local validation after a hosted-adjacent change

Use `validating-a-change` for the full gate list. The operating rules from `AGENTS.md`: `pnpm db:reset` does not provision local logins, so run `pnpm local:setup` after it and before `pnpm test:e2e`; run `pnpm backup:recovery:smoke` before `pnpm test:integration` or `pnpm test:e2e`; `pnpm test:integration` refuses a database with an active Member.
