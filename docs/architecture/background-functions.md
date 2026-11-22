# Background functions

Inngest functions registered by `apps/workflows/src/app/api/inngest/route.ts`.
The policy pattern, outbox and lease model are in
[background-jobs.md](background-jobs.md).

The registered ids and trigger counts are pinned by
`workflowRuntimeExpectedFunctions` in `scripts/local/verify-workflow-runtime.ts`,
mirrored in the deploy workflows. Source files are in
`apps/workflows/src/inngest/`. F marks a function with an `onFailure` handler.
Schedules are in each function definition.

## Platform and Brains

| Id                                       | Trigger                               | Purpose                                         |
| ---------------------------------------- | ------------------------------------- | ----------------------------------------------- |
| `dispatch-outbox-v1`                     | scan event, cron                      | Publish generic outbox rows.                    |
| `dispatch-a2-outbox-v1`                  | scan event, cron                      | Publish Role Brain rows.                        |
| `dispatch-a3-company-brain-outbox-v1`    | scan event, cron                      | Recover stale Company Brain jobs, then publish. |
| `infrastructure-canary`                  | none, invoked manually                | One `confirm-runtime` step for smoke tests.     |
| `generate-role-brain-v1` F               | `role-brain.generate.requested.v1`    | Extract a Role Brain from a transcript.         |
| `generate-role-brain-diff-v1` F          | `role-brain.diff.requested.v1`        | Weekly Role Brain diff.                         |
| `generate-company-brain-v1` F            | `company-brain.generate.requested.v1` | Research and persist a grounded Company Brain.  |
| `enqueue-due-company-brain-refreshes-v1` | cron                                  | Produce refresh intents through the outbox.     |

## Sourcing

| Id                                                | Trigger                                                   | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `respond-sourcing-chat-v1` F                      | `sourcing-chat.turn.requested.v1`                         | One AI chat turn with tools.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `execute-sourcing-run-v1` F                       | `sourcing-run.requested.v1`                               | Single-shot paid people search, retries 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `execute-sourcing-scan-v1` F                      | `sourcing-scan.requested.v1`                              | Checklist scan, one step per provider page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `import-linkedin-profiles-v1` F                   | `linkedin-import.requested.v1`                            | Import named LinkedIn profiles, one step per URL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `evaluate-sourcing-run-v1` F                      | `sourcing-run.evaluation.requested.v1`                    | AI judgement of survivors in batches.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `rescore-sourcing-run-v1` F                       | `sourcing-run.rescore.requested.v1`                       | Re-evaluate a parent run from stored data.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `run-autonomous-sourcing-cycle-v1` F              | `autonomous-sourcing-cycle.requested.v1`                  | Check the persona prompt and pin the judge prompt, build one cycle's target list (one Exa lookup per new company), write a persona per planned company, run one Exa search per persona (waiting while a normal search is active), judge the stored profiles in batches, finalize. See [autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md), [autonomous-sourcing-personas.md](autonomous-sourcing-personas.md), [autonomous-sourcing-searches.md](autonomous-sourcing-searches.md) and [autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md). |
| `confirm-autonomous-sourcing-target-company-v1` F | `autonomous-sourcing-target-company.confirm.requested.v1` | Confirm one company a Member added with one Exa lookup, retry only a 429 for two more rounds, and settle the job.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `advance-autonomous-sourcing-v1`                  | cron                                                      | Two steps. Queue one learning run for each Role that has enough new decisions or a decided cycle, and nothing while the learning prompt is not active. Then visit every switched-on Role once: pause it for a reason, clear a pause whose cause is gone, wait, or open its next cycle. See [autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md) and [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md).                                                                                                                      |
| `update-autonomous-sourcing-learnings-v1` F       | `autonomous-sourcing-learnings.update.requested.v1`       | Draft a Role's next learnings version with at most two agent calls, one step each, and write it only when the answer passes the code and database checks. See [autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md).                                                                                                                                                                                                                                                                                                                        |
| `build-autonomous-sourcing-target-list-v1` F      | `autonomous-sourcing-target-list.build.requested.v1`      | Propose companies for a Role with one agent call, confirm each recommended one with one Exa lookup, merge the confirmed into the list, and open the first cycle after a switch-on. See [autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).                                                                                                                                                                                                                                                                                         |
| `redact-filtered-profile-snapshots-v1`            | cron                                                      | Redact profile JSON referenced only by hidden rows, never one an autonomous result references. Then, through a second door, blank the profile and quotes of an autonomous judge rejection nobody reviewed in 30 days.                                                                                                                                                                                                                                                                                                                                                |
| `draw-sourcing-label-samples-v1`                  | cron                                                      | Draw a random calibration sample per completed run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## Enrichment and sending

| Id                                | Trigger                                    | Purpose                                                                                                              |
| --------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `enrich-publication-v1`           | `publication.enrich.requested.v1`          | Fan out per-member enrichment work.                                                                                  |
| `enrich-campaign-member-v1` F     | `campaign-member.enrich.requested.v1`      | Enrich one member under SQL admission. Not an outbox event; schema in `packages/contracts/src/enrichment-events.ts`. |
| `draft-campaign-copy-v1` F        | `campaign-copy.draft.requested.v1`         | AI sequence draft.                                                                                                   |
| `provision-role-sending-v1`       | `role-sending.setup` and `.mailbox` events | Order a done-for-you domain or mailbox.                                                                              |
| `connect-client-mailboxes-v1`     | cron                                       | Advance durable Google connection or disconnect intent, then observe newly connected accounts.                       |
| `launch-campaign-v1` F            | `provider-campaign.launch.requested.v1`    | Create inactive provider campaigns.                                                                                  |
| `join-ready-sending-mailboxes-v1` | cron                                       | Join ready mailboxes to campaigns.                                                                                   |
| `execute-provider-command-v1` F   | `provider-command.execute.requested.v1`    | Ordered campaign controls and day authorization.                                                                     |
| `renew-sending-days-v1`           | cron                                       | Renew current sending-day authorizations.                                                                            |
| `release-sends-v1`                | cron                                       | Recover open batches, then release new leads.                                                                        |
| `stop-enrollment-v1`              | `enrollment.stop` and `.resume` events     | Lead-level stop or resume at the provider.                                                                           |
| `recover-scoped-sending-stops-v1` | cron                                       | Recover scoped-sending stop obligations.                                                                             |
| `reconcile-provider-v1`           | `provider.reconcile.requested.v1`, cron    | Provider probes, mailbox observation and configuration alignment, enrichment recovery.                               |
| `reconcile-sending-v1`            | `sending.reconcile.requested.v1`, cron     | Full sending recovery owner, including triage sweeps.                                                                |
| `process-webhook-inbox-v1`        | `webhook.process.requested.v1`, cron       | Reduce Instantly deliveries from `app.webhook_inbox`.                                                                |
| `redact-webhook-payloads-v1`      | cron                                       | Redact expired webhook payloads and outbound evidence.                                                               |

## Triage and Slack

| Id                                 | Trigger                                      | Purpose                                                   |
| ---------------------------------- | -------------------------------------------- | --------------------------------------------------------- |
| `accept-reply-v1` F                | `reply.classify.requested.v1`                | Accept a reply handoff into Triage.                       |
| `classify-reply-v1` F              | `triage-classification.run.requested.v1`     | AI reply classification.                                  |
| `generate-message-draft-v1` F      | `message-draft.generate.requested.v1`        | AI reply draft or submission note.                        |
| `send-triage-reply-v1` F           | `triage-reply.send.requested.v1`             | Send a reply at most once as a provider effect.           |
| `process-slack-inbox-v1`           | `webhook.process.requested.v1`, cron         | Process Slack events from the inbox.                      |
| `provision-slack-channel-v1` F     | `slack-channel.provision.requested.v1`       | Create the Company channel.                               |
| `invite-slack-channel-member-v1` F | `slack-channel.invite.requested.v1`          | Invite by email or user id.                               |
| `check-slack-channels-v1`          | `slack-channel.check.requested.v1`, cron     | Token probe and channel observation.                      |
| `post-submission-card-v1`          | `submission.delivery.requested.v1`, cron     | Post the client decision card.                            |
| `notify-interested-reply-v1` F     | `interested-reply.notify.requested.v1`, cron | Alert the internal channel to an interested reply.        |
| `update-submission-card-v1`        | `submission.card.update.requested.v1`        | Rewrite the card after a decision or withdrawal.          |
| `sync-slack-threads-v1`            | cron                                         | Catch up Slack thread replies.                            |
| `raise-pending-client-chases-v1`   | cron                                         | Raise client chase tasks past the business-day threshold. |

## Agent chat

| Id                            | Trigger | Purpose                                                                                      |
| ----------------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `redact-agent-transcripts-v1` | cron    | Redact personal data in tool calls 12 months after they finish and clear old provider state. |

`redact-agent-transcripts-v1` calls `private.redact_expired_agent_transcripts`
in batches of 250, for at most 120 batches and 120 seconds a run. The door
redacts the proposals of the calls it redacts in the same statement, so a batch
counts calls only. Its result and its log line carry counts only. See
[data-model.md](data-model.md).

## Helper modules

The files `enrichment-connection-probe.ts`, `enrichment-delivery.ts`,
`enrichment-recovery.ts`, `provider-campaign-control.ts` and
`scoped-sending-stop.ts` define no function. Their callers are the functions
above. Subsystem docs give concurrency and retry detail:
[sourcing.md](sourcing.md), [outreach-and-sending.md](outreach-and-sending.md),
[triage.md](triage.md) and [slack-client-approval.md](slack-client-approval.md).
