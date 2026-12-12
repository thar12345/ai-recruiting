---
name: operating-runbooks
description: "Provides step-by-step operational runbooks as references, each step labelled with whether it needs explicit approval, for alarms, restores, backlogs, provider and credential incidents, sending authority, Member bootstrap, Triage enablement and failed releases. Use when a user names a runbook or reports an operational incident."
---

# Operating runbooks

Run only when the user invokes it (`/operating-runbooks backup-alarm`). One index here. One reference per procedure under `references/`, loaded only when named.

Requested: the text given after the skill name, a runbook name or `list`.

## How to use

1. If the argument is empty or `list`, print the index table below and stop. Do not open a reference.
2. If it matches a runbook name or a unique prefix (for example `backup-alarm`, `restore`, `triage`), read that one file under `references/`. Do not load the others.
3. If it matches nothing or matches several, print the index and ask which one. Never guess.
4. For any runbook marked hosted, read `references/guardrails.md` first.
5. Follow the file in order. Every step states its command and `approval: none` or `approval: EXPLICIT`. Stop at each EXPLICIT step, name the exact command, target config and effect, and wait for a yes. Tell the user when a command or path in a reference no longer matches the tree.

## Authority

`AGENTS.md` (Security and authority; Validation contract) is the rule source. This skill never widens it.

Allowed without asking:

- Read code, tests, migrations, workflow files and these references.
- Read local disposable state only (local Supabase at `127.0.0.1:54322`).
- Run preview or dry-run modes a script documents as providerless (see `references/guardrails.md`).
- Read CI run metadata with `gh run list` and `gh run view`.

Needs explicit approval, one command at a time:

- Anything with `--environment staging` or `--environment production`.
- Hosted provisioning (`pnpm db:hosted:provision`) and any hosted read or write of staging or production data.
- Workflow dispatch (`gh workflow run`), Inngest pause, resume, invoke or sync, and Vercel rollback.
- Backup create, publish, restore or cleanup (`pnpm backup:*`), and recovery drills.
- Training dataset login provisioning or revocation, a production export and a release check (`pnpm dataset:database:provision`, `pnpm dataset:production:export` without `--dry-run`, `pnpm dataset:production:verify` with `--check-release`).
- Credential rotation, secret changes, gate changes and provider account changes.
- Real outreach or any paid provider call.

Never read, print or paste secret values, project refs, bucket names, account ids or personal data. Use placeholders such as `<staging-project-ref>` and name the config that holds the real value.

## Index

All runbooks below are hosted. Each also names its local-safe steps (rehearsals and read-only checks) inside the file.

| Runbook                               | Reference                                             | Trigger symptom                                                                  | Hosted |
| ------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------- | ------ |
| production-backup-alarm               | `references/production-backup-alarm.md`               | A `provena-production-backup-*` CloudWatch alarm email                           | yes    |
| postgres-restore (and Storage loss)   | `references/postgres-restore.md`                      | Data loss or corruption, missing or orphaned Storage objects, recovery rehearsal | yes    |
| schema-incompatibility                | `references/schema-incompatibility.md`                | `/api/ready` returns 503 `schema_incompatible`; claims stop after a deploy       | yes    |
| outbox-inbox-backlog                  | `references/outbox-inbox-backlog.md`                  | Oldest pending outbox row ageing, dead letters, undrained inbox                  | yes    |
| inngest-outage                        | `references/inngest-outage.md`                        | Inngest incident, `inngest_unavailable`, sync or canary failure                  | yes    |
| provider-outage-or-revoked-credential | `references/provider-outage-or-revoked-credential.md` | Connection degraded or disconnected, 401 or 403, `provider_*` safe codes         | yes    |
| leaked-credential                     | `references/leaked-credential.md`                     | A secret exposed in a log, commit, issue or artifact                             | yes    |
| slack-degradation                     | `references/slack-degradation.md`                     | Cards not posting, button actions failing, channel disconnected                  | yes    |
| suppression-or-unintended-send        | `references/suppression-or-unintended-send.md`        | Send after suppression, unapproved mailbox send, unintended domain order         | yes    |
| webhook-signature-failures            | `references/webhook-signature-failures.md`            | Valid webhooks rejected (401, 503); open webhook resume task                     | yes    |
| sending-release-authority             | `references/sending-release-authority.md`             | Record capability evidence, authorize or revoke a release                        | yes    |
| scoped-sending-health-and-adoption    | `references/scoped-sending-health-and-adoption.md`    | Scoped grant, campaign adoption, staging health refresh, local calendar          | yes    |
| staging-ready-pool-admission          | `references/staging-ready-pool-admission.md`          | Staging needs three candidates approved on a Role                                | yes    |
| member-bootstrap                      | `references/member-bootstrap.md`                      | First Member for an environment; local Members; hosted sign-in activation        | yes    |
| chat-rollout                          | `references/chat-rollout.md`                          | Enroll or withdraw a pilot Member; switch the chat to everyone; row counts       | yes    |
| autonomous-sourcing-policy            | `references/autonomous-sourcing-policy.md`            | Change a tuning number of the autonomous sourcing engine; read the settings      | yes    |
| autonomous-judge-replay               | `references/autonomous-judge-replay.md`               | Estimate, request or read a judge prompt replay against past Member decisions    | yes    |
| triage-enablement                     | `references/triage-enablement.md`                     | Enabling Triage gates, an open Triage task flag, reopening a dismissed reply     | yes    |
| batched-releases                      | `references/batched-releases.md`                      | Activate, pause or repair automatic staging-to-production batches                | yes    |
| failed-application-release            | `references/failed-application-release.md`            | A staging or production release run failed or was cancelled                      | yes    |
| training-dataset-export               | `references/training-dataset-export.md`               | A training dataset release is requested, or a Company withdraws training use     | yes    |

Shared: `references/guardrails.md` (confirmation flags, target verification, content-free failures, evidence hygiene).

## Standard incident sequence

1. Declare severity, lead, environment and a non-PII incident channel.
2. Preserve safety: pause outbound work if suppression, warmup, authorization or duplicate sends are uncertain.
3. Confirm impact from canonical PostgreSQL and provider receipts, not a dashboard alone.
4. Stabilize with the least-destructive reversible action (gate off, pause, previous deployment, lower concurrency).
5. Reconcile through protected commands. Never hand-edit canonical rows. Record correlation ids, never secrets.
6. Verify with a synthetic non-client path, then communicate, rotate exposed credentials and write the review.

The full eight-step form is in `references/guardrails.md`.

## Reference shape

Every reference has: Trigger, Preconditions, Steps (numbered, each with the exact command and its approval), Verification, Rollback, Evidence to record (sanitized), and Drift notes. Drift notes mark what changed or no longer exists in the tree. The deleted operations document is never cited as a source; the live scripts are.

## Hand-offs

- Planned release sequence: `preflighting-a-release`. Incident side stays in `failed-application-release`.
- Planned schema floor raise: `raising-the-schema-floor`. Incident side stays in `schema-incompatibility`.
- New migration or forward repair: `adding-a-migration`. New Inngest function: `adding-an-inngest-function`.
- Prompt activation or change: `shipping-a-prompt-version`. Paid evaluation runs: `running-ai-evals`.
- New gate: `adding-a-feature-gate`. New provider adapter: `adding-a-provider-adapter`.
- Reproduce and trace a failure first: `debugging-with-evidence`. After a fix: `validating-a-change`, `finishing-a-change`.

## Where the live procedures come from

- Operator CLIs: `scripts/operators/`, `scripts/outreach/admit-staging-ready-pool.ts`, `scripts/members/`, `scripts/backup/`, `scripts/dataset/`, `scripts/local/`.
- Workflows: `.github/workflows/` (backup, recovery, release, maintenance, bootstrap, scoped health).
- Release and AWS runbooks that still exist: `infrastructure/vercel/README.md`, `infrastructure/vercel/PRODUCTION_RELEASE.md`, `infrastructure/aws/README.md`.
- Registry manifest: `scripts/local/verify-workflow-runtime.ts`. Compatibility window: `packages/database/src/schema-compatibility.ts`.
- Environment names: `.env.example`.
