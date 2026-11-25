# Architecture

These pages describe how Provena OS works: the components, where data comes from
and goes, what state is kept, which invariants hold, and which code owns each
part. They are not plans, runbooks, tickets, status reports, evidence or design
history. Procedures for changing the system live in `.agents/skills/`, and these
pages are maintained with the `maintaining-architecture-docs` skill.

## Reading order

| Page                                                                 | Covers                                                                                  |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [system-overview.md](system-overview.md)                             | Layout, dependency direction, runtime topology, request lifecycle, enforced principles. |
| [data-model.md](data-model.md)                                       | Entity map, state machines, conventions, domain invariants, personal data.              |
| [database-access.md](database-access.md)                             | Roles, doors, RLS, concurrency, client, schema revisions, migrations.                   |
| [background-jobs.md](background-jobs.md)                             | Outbox, Inngest runtime, leases, provider effects, webhook inbox.                       |
| [background-functions.md](background-functions.md)                   | Inventory of every Inngest function.                                                    |
| [roles-companies-and-brains.md](roles-companies-and-brains.md)       | Members, Companies, Roles, both Brains, tasks, settings, seed data.                     |
| [sourcing.md](sourcing.md)                                           | Sourcing flow, checklist model, strategy versions, data sources.                        |
| [sourcing-chat.md](sourcing-chat.md)                                 | Chat agent, tools, grounding, admission.                                                |
| [sourcing-runs.md](sourcing-runs.md)                                 | Scans, company facts, judgement, continuation, review.                                  |
| [ai-platform.md](ai-platform.md)                                     | Capabilities, prompt versioning, adapter pattern, cost, evaluation, gating.             |
| [agent-chat.md](agent-chat.md)                                       | Agent chat turn and limits, storage and retention, tools, approvals, audit trail.       |
| [outreach-and-sending.md](outreach-and-sending.md)                   | Ready pool to delivery, tables, policy, gates, suppression, enrichment.                 |
| [sending-authority.md](sending-authority.md)                         | Authority layers, scoped acceptance, provider execution, webhooks, observation.         |
| [triage.md](triage.md)                                               | Inbound reply to decision, thread model, classification, gates.                         |
| [triage-replies.md](triage-replies.md)                               | Reply drafting and the outbound reply send.                                             |
| [slack-client-approval.md](slack-client-approval.md)                 | Slack topology, ingress, fail-closed decisions, cards and threads.                      |
| [booking-sync.md](booking-sync.md)                                   | cal.com connections, secrets, webhook intake, the keep-or-drop rule, alerts and tasks.  |
| [web-application.md](web-application.md)                             | App Router, authentication, feature modules, design system, deploy.                     |
| [providers-and-integrations.md](providers-and-integrations.md)       | Provider inventory, ports and adapters, validation, credentials.                        |
| [operations-and-infrastructure.md](operations-and-infrastructure.md) | Hosting, CI, release, backups, observability, local stack.                              |
| [releases.md](releases.md)                                           | Batch state, staging observation, promotion, maintenance and rollback.                  |
| [testing-and-quality-gates.md](testing-and-quality-gates.md)         | Test layers, testkit, provider-free principle, command contract.                        |

## Where things live

| Subsystem                 | Web feature directory (`apps/web/src/features/`) | Packages                                                                                                        | Main tables                                                                                                                     | Inngest functions                                                                                                   |
| ------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Access and tenancy        | `settings`, `companies`                          | `packages/application/src/member-access.ts`, `packages/database/src/member-access-repository.ts`                | `members`, `companies`, `roles`                                                                                                 | None.                                                                                                               |
| Company Brain, Role Brain | `company-brain`, `roles/role-brain`              | `packages/domain`, `packages/integrations/src/company-brain`, `packages/integrations/src/role-brain`            | `company_brains`, `role_brains` and their versions and items                                                                    | `generate-company-brain-v1`, `generate-role-brain-v1`, `generate-role-brain-diff-v1`                                |
| Sourcing                  | `roles`                                          | `packages/application/src/sourcing-*`, `packages/integrations/src/crust`, `sourcing-chat`, `sourcing-judgement` | `strategies`, `sourcing_runs`, `sourcing_run_results`, `candidacies`, `company_facts`                                           | `respond-sourcing-chat-v1`, `execute-sourcing-scan-v1`, `evaluate-sourcing-run-v1`, `rescore-sourcing-run-v1`       |
| Agent chat                | `chat`                                           | `packages/agent-tools`, `packages/application/src/agent-*.ts`, `packages/integrations/src/agent-chat`           | `agent_conversations`, `agent_turns`, `agent_tool_calls`, `agent_proposed_actions`, `chat_pilot_members`, `chat_rollout_policy` | `redact-agent-transcripts-v1`                                                                                       |
| Outreach and sending      | `outreach`                                       | `packages/application/src/sending`, `packages/integrations/src/outreach`                                        | `campaigns`, `campaign_memberships`, `sequence_enrollments`, `send_release_batches`, `provider_campaigns`                       | `release-sends-v1`, `launch-campaign-v1`, `reconcile-sending-v1`, `process-webhook-inbox-v1`                        |
| Triage                    | `triage`                                         | `packages/application/src/triage`, `packages/domain/src/triage`                                                 | `conversations`, `replies`, `message_drafts`, `triage_reply_sends`                                                              | `accept-reply-v1`, `classify-reply-v1`, `generate-message-draft-v1`, `send-triage-reply-v1`                         |
| Slack client approval     | `companies`, `tasks`, `triage`                   | `packages/integrations/src/slack`, `packages/domain/src/slack`                                                  | `submissions`, `submission_decisions`, `slack_channels`, `operator_tasks`                                                       | `post-submission-card-v1`, `process-slack-inbox-v1`, `provision-slack-channel-v1`                                   |
| Booking sync              | `calcom`, `companies`                            | `packages/application/src/calcom-connection.ts`, `packages/integrations/src/calcom`                             | `calcom_connect_invitations`, `calcom_accounts`, `calcom_bookings`, `calcom_booking_alerts`, `candidacy_booking_refs`           | `setup-calcom-connection-v1`, `process-calcom-inbox-v1`, `reconcile-calcom-bookings-v1`, `notify-calcom-booking-v1` |
| Outbox and effects        | None.                                            | `packages/application/src/outbox-dispatch.ts`, `provider-effects.ts`                                            | `outbox_events`, `job_runs`, `idempotency_records`, `webhook_inbox`                                                             | `dispatch-outbox-v1`, `dispatch-a2-outbox-v1`, `dispatch-a3-company-brain-outbox-v1`                                |
| AI platform               | None.                                            | `packages/integrations/src`, `packages/contracts/src`                                                           | `ai_prompt_versions`, `ai_runs`, `ai_run_sources`                                                                               | See [ai-platform.md](ai-platform.md).                                                                               |
| Release orchestration     | None.                                            | `scripts/infrastructure/release-batches.ts`                                                                     | GitHub Deployments ledger; no product tables.                                                                                   | None.                                                                                                               |
| Operations                | None.                                            | `packages/config`, `packages/observability`                                                                     | `schema_revisions`                                                                                                              | `infrastructure-canary`                                                                                             |

Release orchestration keeps its operational ledger in GitHub Deployments. See
[releases.md](releases.md) for the state machine and authority boundary.
