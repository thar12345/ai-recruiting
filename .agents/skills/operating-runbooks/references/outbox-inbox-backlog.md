# Runbook: outbox and inbox backlog

Hosted. Read `guardrails.md` first. To add or change a dispatcher use `adding-an-inngest-function`.

## Trigger

- The oldest `pending` outbox row is ageing past the objective (interactive start p95 under 2 minutes, normal path under 10 seconds).
- Dead letters appear, or leases do not expire.
- Webhook or Slack inbox rows stay unprocessed.

## Preconditions

- Lane identified. Three mutually exclusive one-minute dispatchers own the outbox rows:

  | Lane          | Function id                           | Source                                                          |
  | ------------- | ------------------------------------- | --------------------------------------------------------------- |
  | generic       | `dispatch-outbox-v1`                  | `apps/workflows/src/inngest/outbox-dispatcher.ts`               |
  | Role Brain    | `dispatch-a2-outbox-v1`               | `apps/workflows/src/inngest/a2-outbox-dispatcher.ts`            |
  | Company Brain | `dispatch-a3-company-brain-outbox-v1` | `apps/workflows/src/inngest/company-brain-outbox-dispatcher.ts` |

  Each uses `concurrency: 1`. The generic dispatcher claims batches of 50 under a 300-second lease with a bounded run budget. Logs carry only the outbox id, event name, outcome and error code.

- Inbox processors: `process-webhook-inbox-v1` and the Slack inbox processor (`apps/workflows/src/inngest/process-webhook-inbox.ts`, `process-slack-inbox.ts`).

## Steps

1. Identify lane, oldest row, counts, lease state, schema version, recent deploy, and Inngest and provider health. Use the protected read paths and the sanitized dispatch logs, not ad hoc table dumps. (approval: EXPLICIT, hosted read)
2. Pause bulk functions first. Preserve interactive and recovery capacity. To stop one lane, pause only its dispatcher in the Inngest dashboard for that environment. Rows stay pending and existing leases expire on their own. Resume from the same place. (approval: EXPLICIT, hosted)
3. If wakes are failing, invoke the affected dispatcher once from the Inngest dashboard (Functions, the function, Invoke). Do not mark rows published. The run output counts claimed, published, retried and dead-lettered. (approval: EXPLICIT, hosted)
4. Reclaim only expired leases through the protected functions. Never clear another live claim token. (approval: EXPLICIT)
5. Correct an unknown schema or event mapping by deploying compatible code (`adding-an-inngest-function`). Do not mutate payloads in place. A reviewed repair command may emit a replacement event while the original dead letter is preserved. (approval: EXPLICIT)
6. For provider outages or rate limits, lower concurrency and honor the reset time. Preserve ordering and idempotency (`provider-outage-or-revoked-credential.md`). (approval: EXPLICIT)
7. Before trusting a code fix, prove the path locally. (approval: none, local disposable)
   `pnpm test:worker-foundation` proves claim, publish and fail against the real roles. `pnpm test:integration` proves a row goes `pending` to `succeeded` through the real function. Run `pnpm local:setup` first and follow the ordering rules in `AGENTS.md`.

## Verification

Backlog age and count decline across at least two dispatcher cycles. Provider receipts and mappings agree with outbox state. Consistency checks pass. No row was edited by hand.

## Rollback

Resume any dispatcher you paused. A redundant manual invocation is safe: the claim token and lease fence duplicate work.

## Evidence to record

Lane, oldest-row age before and after, claimed, published, retried and dead-lettered counts, run ids, who paused and resumed what and when. No payloads.

## Drift notes

- changed: the old doc gave `inngest api invoke-function provena-workflows dispatch-outbox-v1 --data '{}'`. No file in the tree references that CLI form, so use the dashboard Invoke action. If you prefer the CLI, confirm its current syntax first and treat it as hosted.
- verified: all three function ids are registered (`scripts/local/verify-workflow-runtime.ts` holds the registry manifest).
