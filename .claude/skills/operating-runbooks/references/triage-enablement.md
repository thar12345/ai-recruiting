# Runbook: Triage enablement and decisions

Hosted for staging and production. Read `guardrails.md` first. Triage is reply intake, classification, the Triage tab, Member decisions, optional reply send, and submission delivery. Every gate flip is an operator-owned release decision that this runbook does not authorize.

Contents: gates, local and CI evidence, phase 1 (order of gates), operator tasks a thread can show, phase 2 (decisions), reopening a dismissed reply, verification, rollback, evidence, drift. For a new gate use `adding-a-feature-gate`.

## Gates (`.env.example`)

| Variable                        | Where             | Meaning                                                                                                                                                                                        |
| ------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRIAGE_INBOX_ENABLED`          | web only          | Exact `1` opens the tab, sidebar badge and actions. Blank keeps the unavailable screen.                                                                                                        |
| `TRIAGE_CLASSIFIER_ENABLED`     | web and workflows | Exact `1` lets intake request a classification job (with `OPENAI_API_KEY`) and lets web offer Classify again. Blank accepts every reply and labels none.                                       |
| `TRIAGE_REPLY_SEND_ENABLED`     | web and workflows | Exact `1`, with `INSTANTLY_API_KEY` and `INSTANTLY_PROVIDER_EXECUTION_ENABLED` on workflows, selects the reply-send adapter. Real outreach: leave blank until the reply-send spike has passed. |
| `SLACK_CLIENT_APPROVAL_ENABLED` | both apps         | Submission delivery to the client over Slack (`slack-degradation.md`).                                                                                                                         |

Web reads each as exact `"1"` and treats unreadable configuration as closed (`apps/web/src/features/triage/triage-runtime-availability.server.ts`).

## Local and CI evidence (approval: none, local disposable)

`pnpm test:triage-acceptance` runs both phases against the disposable database with fake classifier, drafter and Instantly ports (`apps/workflows/testkit/verify-triage-phase1-acceptance.ts`, `verify-triage-phase2-acceptance.ts`). It carries `--database-port=54322 --confirm-disposable-local` in `package.json`. Prepare the stack with `pnpm local:setup` first. `pnpm triage:backfill` runs the sweep pass against a disposable local database only and requires `--database-port=<port> --confirm-disposable-local` (plus `--allow-alternate-local-port` for any port other than 54322, and `--classifier-enabled` to request paid classification, which is off by default). Hosted evidence is recorded by an operator; none is implied here.

## Phase 1: enable in this order (each hosted step needs approval)

1. Deploy the workflows app first with every gate off. `accept-reply-v1` runs whenever registered, so every reply handoff is accepted and acknowledged instead of ageing into `failed`. Confirm the Inngest app lists `accept-reply-v1` and `classify-reply-v1`. (approval: EXPLICIT, release)
2. Let the sweep catch up. Each five-minute `reconcile-sending-v1` run accepts at most fifty due handoffs through `private.list_reply_handoffs_due_for_triage`, one transaction per reply. It never calls `private.backfill_reply_classification_handoff`, so it spends none of Sending's backfill or dispatch budget. The completion log carries counts only: `triage_handoff_scanned_count`, `triage_handoff_accepted_count`, `triage_handoff_acknowledged_count`, `triage_handoff_accept_failure_count`, and `triage_handoff_already_accepted_count` (field names as asserted in `apps/workflows/src/inngest/reconcile-sending-triage.test.ts`). The sweep is complete when a run scans zero. (approval: EXPLICIT, hosted log read)
3. Enable the inbox: set `TRIAGE_INBOX_ENABLED=1` on web and release. Rollback is the gate off. The tab returns to unavailable, no badge read is made, intake keeps accepting. (approval: EXPLICIT)
4. Confirm the classifier prompt is active. Migration `20260917060000_activate_triage_reply_classification_prompt.sql` activates `reply_classification` v1. Read-only: (approval: EXPLICIT, hosted read)

   ```sql
   select id, version_number, model_default, activated_at, retired_at
   from app.ai_prompt_versions
   where capability = 'reply_classification';
   ```

   Require exactly one row, id `b7000000-0000-4000-8000-000000000001`, `activated_at` set, `retired_at` null. Anything else stops here: intake would record `prompt_unavailable` and request nothing. Never activate a row by hand (`shipping-a-prompt-version`).

5. Enable classification. Confirm the workflows environment holds `OPENAI_API_KEY`. Set `TRIAGE_CLASSIFIER_ENABLED=1` on workflows and release, and only then on web. The next reconcile runs request classification for replies accepted as `not_enabled`, at most fifty per run. Rollback is the gate off on both apps: new intake records `not_enabled`, queued jobs fail closed as `configuration_unavailable` without a provider call, Members label by hand. The prompt lifecycle is one-way and is not the switch. (approval: EXPLICIT)

A Triage rollback never reverts a migration.

## Operator tasks a thread can show

The thread read reports each as an open flag. Resolve the cause; never update `app.operator_tasks` directly.

| Flag                         | Dedupe key                                        | Meaning and action                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intakeFailedOpen`           | `triage_intake_failed:<message id>`               | `accept-reply-v1` exhausted retries on a database failure. The handoff stays pending and redelivers; the next delivery or sweep completes the task. Investigate if it recurs. |
| `handoffBudgetExhaustedOpen` | `reply_handoff:<message id>`                      | Sending failed the handoff after eight dispatch attempts. Fix publication (`outbox-inbox-backlog.md`). The sweep still accepts the reply.                                     |
| `acknowledgementRefusedOpen` | `triage_ack_refused:<message id>`                 | A failed handoff with no published generation was accepted. Run the backfill function below and require `queued`; `backfill_budget_exhausted` means open an incident.         |
| `unattributedInboundOpen`    | `sending_unattributed_inbound:<observation id>`   | An unmatched reply. A Member links or dismisses it in Triage, which completes the task.                                                                                       |
| `threadIdentityConflictOpen` | `reply_thread_identity_conflict:<observation id>` | Sending could not bind the provider thread. Follow Sending reconciliation. The reply stays on its own thread.                                                                 |
| `stopUnconfirmedOpen`        | `enrollment_stop_unconfirmed:<transition id>`     | A suppression's provider stop is unconfirmed (`suppression-or-unintended-send.md`). The thread shows the stop as pending.                                                     |

For `triage_ack_refused`, from the operator shell with the worker login (approval: EXPLICIT, hosted SQL write):
`select * from private.backfill_reply_classification_handoff('<message id>'::uuid, pg_catalog.transaction_timestamp(), '<new correlation uuid>'::uuid);`

## Phase 2: decisions

Phase 2 adds no gate of its own. Every decision is live wherever `TRIAGE_INBOX_ENABLED=1` is, so it reaches an environment with the migrations and a release of both apps. Rollback is the inbox gate off; decisions already taken, suppressions and held submissions stay.

Before releasing: phase 1 enabled; the database head is in the web runtime window (`/api/ready`, `schema-incompatibility.md`); and the submission note prompt is active. Read-only (approval: EXPLICIT, hosted read):

```sql
select id, version_number, model_default, activated_at, retired_at
from app.ai_prompt_versions
where capability = 'triage_submission_note';
```

Require exactly one row, id `b7000000-0000-4000-8000-000000000002`, activated and not retired (`20260917090000_activate_triage_submission_note_prompt.sql`). Otherwise note drafts are refused as `prompt_unavailable` and the note is written by hand. Release workflows, then web.

What each decision does:

- Decline closes the thread as `declined` with a Member-actored `triage_decline` feedback event. It suppresses nobody.
- Not interested closes as `not_interested`, records `candidate_not_interested` and, in the same transaction, suppresses the Person at the Company via `private.apply_company_suppression` with source `triage`. Each live enrollment gets a suppression hold and a queued stop, performed by `stop-enrollment-v1` and confirmed by reading the lead back. Until then the thread reads "Stopping at Instantly...". An unconfirmed stop raises `enrollment_stop_unconfirmed:<transition id>`. `already_suppressed` still closes the thread.
- Submit (`private.submit_from_triage`) closes the thread as `submitted` and writes the submission as `awaiting_delivery` with its note, a transcript of every message and the LinkedIn URL on file. Delivery to the client is then the Slack card flow (`post-submission-card-v1`) when `SLACK_CLIENT_APPROVAL_ENABLED` is on; withdraw and retry are product controls (`apps/web/src/features/triage/submission-delivery-actions.ts`). Never move a held submission by hand. A note is drafted only when the candidate has a stored profile snapshot, `TRIAGE_CLASSIFIER_ENABLED=1` and `OPENAI_API_KEY`; otherwise the job fails closed as `configuration_unavailable` and the Member writes the note.
- Link moves an unmatched reply onto a published candidate on the receiving mailbox's Role (`manually_matched`, candidacy `replied`, stop cascade for an active enrollment, classification requested, task completed). `provider_connection_mismatch` and `candidate_not_on_role` refusals are correct; do not relink by table edits.
- Not a candidate closes an unmatched reply as `dismissed` with the Member's note and completes its task. It suppresses nobody.
- Reply (send) is gated by `TRIAGE_REPLY_SEND_ENABLED` and is real outreach. Treat enabling it as `sending-release-authority.md` territory plus a separate approval.

Two Members deciding on one thread never overwrite each other. A decision on a changed version is refused as a conflict naming who acted last; one after close is refused as closed. Neither writes anything.

## Reopen a dismissed unmatched reply (hosted write, EXPLICIT, verified target)

A dismissal is reversed only by an operator, never from the web.

1. Record the conversation id from the thread URL and confirm with a read that the conversation has `status = 'unmatched'`, `triage_state = 'handled'` and `close_outcome = 'dismissed'`. (approval: EXPLICIT, hosted read)
2. In an administrator session: (approval: EXPLICIT, hosted write, two-person)

   ```sql
   begin;
   set local role provena_migrator;
   select * from private.reopen_dismissed_unmatched_reply(
     '<conversation uuid>'::uuid, '<new correlation uuid>'::uuid);
   commit;
   ```

3. Require `reopened`. `not_dismissed` means it is not a dismissed unmatched thread and `not_found` means it is not a thread. Stop and re-inspect.
4. The thread is `unread` with `reopened_from_outcome = 'dismissed'`, the `sending_unattributed_inbound:` task is raised again, and the audit row is `triage.unmatched_reply_reopened`. A Member can now link it.

## Verification

Phase 1: a run scans zero; classification appears on a new synthetic reply; the tab and badge read correctly. Phase 2: one synthetic Decline, Not interested (on a candidate also enrolled on a second Role, with the stop reaching `done`), Submit, link, dismissal and a two-Member conflict, using synthetic replies only.

## Rollback

Gates off in reverse order: classifier (both apps), then inbox (web), then reply send. No migration is reverted.

## Evidence to record

Identifiers and outcomes only: thread, feedback event, suppression id, transition state, submission id and status, sweep counts, prompt row ids and activation flags. Never bodies or addresses.

## Drift notes

- changed: Submit no longer ends at `awaiting_delivery` with "delivery is a later slice". Slack delivery, withdraw and retry exist.
- changed: reply send (`TRIAGE_REPLY_SEND_ENABLED`) did not exist in the old procedure.
- removed: the fixed web minimum revision `20260917080000`. The window is `WEB_MIN_SCHEMA_REVISION` in `packages/database/src/schema-compatibility.ts`.
- unverified: `TRIAGE_REPLY_DRILL_SEND_ID` and `TRIAGE_REPLY_DRILL_EXPIRES_AT` appear in `packages/config/src/workflows.ts` with no documented procedure; read the code before using them.
